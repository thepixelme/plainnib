import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { buildSite, writeSite } from '../../src/build.ts';
import { readSearchRecords } from '../../src/search/records.ts';
import { uploadSearch } from '../../src/search/upload.ts';
import { searchedDuring, type Snapshot } from '../search-stand-ins.ts';

/*
 * `plainnib search upload` against a real Meilisearch and a real Typesense, each skipped unless
 * its address and a key that can write are in the environment:
 *
 *   PLAINNIB_MEILISEARCH_URL=http://127.0.0.1:4183 PLAINNIB_MEILISEARCH_KEY=<master key> \
 *   PLAINNIB_TYPESENSE_URL=http://127.0.0.1:4184 PLAINNIB_TYPESENSE_KEY=<admin key> \
 *   node --test test/extras/search-services.extras.ts
 *
 * Each test makes a key that can only search, as the search guide says to, uploads the sample
 * site twice, searching the live index all through the second upload, checks that the search key
 * finds records, filters them and can't write, then deletes everything it made. The Meilisearch
 * test also uploads with a key it makes as the guide does, limited to its index and the upload's
 * own: Meilisearch never shows such a key the task that swaps them, so the upload has to check
 * the swap by the index itself.
 */

const SAMPLE = new URL('../fixtures/sample/', import.meta.url).pathname;
const MEILI_URL = process.env.PLAINNIB_MEILISEARCH_URL;
const MEILI_KEY = process.env.PLAINNIB_MEILISEARCH_KEY;
const TYPESENSE_URL = process.env.PLAINNIB_TYPESENSE_URL;
const TYPESENSE_KEY = process.env.PLAINNIB_TYPESENSE_KEY;
/** A name of this run's own, so nothing already on the server is touched. */
const NAME = `plainnib-test-${Date.now().toString(36)}`;

let tmp: string;
before(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'plainnib-search-extras-'));
});
after(() => rm(tmp, { recursive: true, force: true }));

/** Builds the sample site with a service, and extra pages, into a folder of its own. */
async function built(service: object, pages: Record<string, string> = {}): Promise<string> {
  const content = await mkdtemp(join(tmp, 'content-'));
  await cp(SAMPLE, content, { recursive: true });
  const config = JSON.parse(await readFile(join(content, 'plainnib.json'), 'utf8')) as Record<string, unknown>;
  await writeFile(join(content, 'plainnib.json'), JSON.stringify({ ...config, search: { service } }));
  for (const [path, text] of Object.entries(pages)) {
    await mkdir(join(content, path, '..'), { recursive: true });
    await writeFile(join(content, path), text);
  }
  const build = await buildSite(content);
  // The script that asks the service comes from assets/search/; a build without it is still read the same.
  for (const [path, file] of build.files) if (path.startsWith('_plainnib/search/') && file.source && !existsSync(file.source)) build.files.delete(path);
  const dist = await mkdtemp(join(tmp, 'dist-'));
  await writeSite(build, dist);
  return dist;
}

const NEW_PAGE = { 'guides/brand-new.md': '# Brand new\n\nA page added after the first upload, about installing.' };

async function call(base: string, path: string, init: RequestInit & { headers: Record<string, string> }): Promise<{ status: number; body: unknown }> {
  const response = await fetch(`${base}${path}`, { ...init, headers: { 'content-type': 'application/json', ...init.headers } });
  const text = await response.text();
  return { status: response.status, body: text ? (JSON.parse(text) as unknown) : undefined };
}

test('Meilisearch: upload, search with a search-only key, upload again in one swap', { skip: !MEILI_URL || !MEILI_KEY ? 'PLAINNIB_MEILISEARCH_URL and PLAINNIB_MEILISEARCH_KEY are not set' : false }, async () => {
  const base = (MEILI_URL ?? '').replace(/\/+$/, '');
  const admin = { authorization: `Bearer ${MEILI_KEY}` };
  const made = await call(base, '/keys', { method: 'POST', headers: admin, body: JSON.stringify({ description: `${NAME} search`, actions: ['search'], indexes: [NAME], expiresAt: null }) });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const { key: searchKey, uid } = made.body as { key: string; uid: string };
  const asReader = { authorization: `Bearer ${searchKey}` };
  let writerUid: string | undefined;
  try {
    // The key that can write, made as the search guide makes it.
    const writer = await call(base, '/keys', {
      method: 'POST',
      headers: admin,
      body: JSON.stringify({
        description: `${NAME} upload`,
        actions: ['indexes.create', 'indexes.get', 'indexes.delete', 'indexes.swap', 'settings.update', 'documents.add', 'tasks.get'],
        indexes: [NAME, `${NAME}-plainnib-*`],
        expiresAt: null,
      }),
    });
    assert.equal(writer.status, 201, JSON.stringify(writer.body));
    const { key: writeKey } = writer.body as { key: string };
    writerUid = (writer.body as { uid: string }).uid;
    const service = { name: 'meilisearch', host: base, index: NAME, searchKey };
    const env = { PLAINNIB_EXTRAS_KEY: writeKey };
    const first = await built(service);
    const result = await uploadSearch(first, { keyEnv: 'PLAINNIB_EXTRAS_KEY', env });
    assert.match(result.summary, /^Replaced Meilisearch index /);
    assert.deepEqual(result.notes, []);
    const { records } = await readSearchRecords(first);

    // The sample's pages sit outside any section, so the first upload is searched by language only.
    const found = await call(base, `/indexes/${NAME}/search`, { method: 'POST', headers: asReader, body: JSON.stringify({ q: 'install', filter: 'lang = "en"' }) });
    assert.equal(found.status, 200, JSON.stringify(found.body));
    const hits = (found.body as { hits: Record<string, unknown>[] }).hits;
    assert.ok(hits.length > 0);
    assert.ok(hits.every((hit) => hit.lang === 'en' && String(hit.url).startsWith('/')));
    const settings = await call(base, `/indexes/${NAME}/settings`, { method: 'GET', headers: admin });
    assert.deepEqual((settings.body as { searchableAttributes: string[] }).searchableAttributes, ['title', 'heading', 'text']);
    assert.deepEqual([...(settings.body as { filterableAttributes: string[] }).filterableAttributes].sort(), ['lang', 'section', 'version']);
    // The search key can't write.
    const write = await call(base, `/indexes/${NAME}/documents`, { method: 'POST', headers: asReader, body: '[]' });
    assert.ok(write.status === 401 || write.status === 403, String(write.status));

    const second = await built(service, NEW_PAGE);
    const next = (await readSearchRecords(second)).records;
    const snapshot: Snapshot = async () => {
      const all = await call(base, `/indexes/${NAME}/search`, { method: 'POST', headers: asReader, body: JSON.stringify({ q: '', limit: 1000, attributesToRetrieve: ['id'] }) });
      return (all.body as { hits: { id: string }[] }).hits.map((hit) => hit.id);
    };
    const again = uploadSearch(second, { keyEnv: 'PLAINNIB_EXTRAS_KEY', env });
    await searchedDuring(again, snapshot, records.map((record) => record.id), next.map((record) => record.id));
    assert.deepEqual((await again).notes, []);
    const indexes = await call(base, '/indexes?limit=1000', { method: 'GET', headers: admin });
    const names = (indexes.body as { results: { uid: string }[] }).results.map((index) => index.uid).filter((name) => name.startsWith(NAME));
    assert.deepEqual(names, [NAME], 'only the live index is left');
    // The second upload's new page is in the section "guides", which the tab filter asks for.
    const inGuides = await call(base, `/indexes/${NAME}/search`, { method: 'POST', headers: asReader, body: JSON.stringify({ q: 'installing', filter: 'lang = "en" AND section = "guides"' }) });
    const guideHits = (inGuides.body as { hits: Record<string, unknown>[] }).hits;
    assert.ok(guideHits.length > 0);
    assert.ok(guideHits.every((hit) => hit.section === 'guides'));
  } finally {
    // The live index, and any an upload that failed left.
    const indexes = await call(base, '/indexes?limit=1000', { method: 'GET', headers: admin });
    const names = ((indexes.body as { results?: { uid: string }[] } | undefined)?.results ?? []).map((index) => index.uid).filter((name) => name === NAME || name.startsWith(`${NAME}-plainnib-`));
    for (const name of names) await call(base, `/indexes/${name}`, { method: 'DELETE', headers: admin });
    await call(base, `/keys/${uid}`, { method: 'DELETE', headers: admin });
    if (writerUid) await call(base, `/keys/${writerUid}`, { method: 'DELETE', headers: admin });
  }
});

test('Typesense: upload, search with a search-only key, upload again by moving the alias', { skip: !TYPESENSE_URL || !TYPESENSE_KEY ? 'PLAINNIB_TYPESENSE_URL and PLAINNIB_TYPESENSE_KEY are not set' : false }, async () => {
  const base = (TYPESENSE_URL ?? '').replace(/\/+$/, '');
  const admin = { 'x-typesense-api-key': TYPESENSE_KEY ?? '' };
  const made = await call(base, '/keys', { method: 'POST', headers: admin, body: JSON.stringify({ description: `${NAME} search`, actions: ['documents:search'], collections: [`${NAME}.*`] }) });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const { value: searchKey, id } = made.body as { value: string; id: number };
  const asReader = { 'x-typesense-api-key': searchKey };
  const search = (query: string, filter = '') =>
    call(base, `/collections/${NAME}/documents/search?q=${encodeURIComponent(query)}&query_by=title,heading,text&per_page=250${filter ? `&filter_by=${encodeURIComponent(filter)}` : ''}`, { method: 'GET', headers: asReader });
  try {
    const service = { name: 'typesense', host: base, collection: NAME, searchKey };
    const env = { PLAINNIB_EXTRAS_KEY: TYPESENSE_KEY };
    const first = await built(service);
    const result = await uploadSearch(first, { keyEnv: 'PLAINNIB_EXTRAS_KEY', env });
    assert.match(result.summary, /^Pointed Typesense alias /);
    const { records } = await readSearchRecords(first);

    // The sample's pages sit outside any section, so the first upload is searched by language only.
    const found = await search('install', 'lang:=en');
    assert.equal(found.status, 200, JSON.stringify(found.body));
    const hits = (found.body as { hits: { document: Record<string, unknown> }[] }).hits;
    assert.ok(hits.length > 0);
    assert.ok(hits.every(({ document }) => document.lang === 'en' && String(document.url).startsWith('/') && typeof document.path === 'string'));
    const write = await call(base, `/collections/${NAME}/documents`, { method: 'POST', headers: asReader, body: JSON.stringify({ id: 'x', title: 'x', heading: '', text: '', lang: 'en', version: '', section: '' }) });
    assert.ok(write.status === 401 || write.status === 403, String(write.status));

    const second = await built(service, NEW_PAGE);
    const next = (await readSearchRecords(second)).records;
    const snapshot: Snapshot = async () => ((await search('*')).body as { hits: { document: { id: string } }[] }).hits.map((hit) => hit.document.id);
    const firstCollection = ((await call(base, `/aliases/${NAME}`, { method: 'GET', headers: admin })).body as { collection_name: string }).collection_name;
    await searchedDuring(uploadSearch(second, { keyEnv: 'PLAINNIB_EXTRAS_KEY', env }), snapshot, records.map((record) => record.id), next.map((record) => record.id));
    assert.equal((await call(base, `/collections/${firstCollection}`, { method: 'GET', headers: admin })).status, 404, 'the old collection was removed');
    // The second upload's new page is in the section "guides", which the tab filter asks for.
    const inGuides = await search('installing', 'lang:=en && section:=guides');
    const guideHits = (inGuides.body as { hits: { document: Record<string, unknown> }[] }).hits;
    assert.ok(guideHits.length > 0);
    assert.ok(guideHits.every(({ document }) => document.section === 'guides'));
  } finally {
    const alias = await call(base, `/aliases/${NAME}`, { method: 'GET', headers: admin });
    const collection = (alias.body as { collection_name?: string } | undefined)?.collection_name;
    await call(base, `/aliases/${NAME}`, { method: 'DELETE', headers: admin });
    if (collection) await call(base, `/collections/${collection}`, { method: 'DELETE', headers: admin });
    await call(base, `/keys/${id}`, { method: 'DELETE', headers: admin });
  }
});
