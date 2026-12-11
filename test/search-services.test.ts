import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { buildSite, writeSite, type PagesFile, type SiteBuild } from '../src/build.ts';
import { loadConfig } from '../src/config.ts';
import { createDocsMcpHandler, handleNodeRequest } from '../src/mcp/http.ts';
import { buildSource } from '../src/mcp/source.ts';
import { serviceScript, type SearchFile } from '../src/search/index.ts';
import { readSearchRecords, recordsOf } from '../src/search/records.ts';
import { checkSearchAnswer, checkSearchEndpoint, createDocsSearchHandler } from '../src/search/server.ts';
import { batches, hider, ServiceApi } from '../src/search/services/api.ts';
import { uploadSearch, writeKeyFrom, type UploadOptions } from '../src/search/upload.ts';
import { ASSETS_DIR } from '../src/util.ts';
import { algoliaStandIn, losing, meilisearchStandIn, searchedDuring, typesenseStandIn, type Intercept, type Snapshot, type StandIn } from './search-stand-ins.ts';

/*
 * Search services and custom search: the settings, what pages carry, the records read back from a
 * built site, `plainnib search upload` against stand-ins for Meilisearch, Typesense and Algolia,
 * the write key kept out of everything, `allowOrigins`, and the check of an endpoint's answers.
 */

/** The key that can write, planted to check it shows up nowhere. */
const WRITE_KEY = 'PLAINNIB_TEST_WRITE_KEY_7f3a';
const SEARCH_KEY = 'search-only-key-1234';
const KEY_ENV = 'PLAINNIB_TEST_UPLOAD_KEY';
const ENV = { [KEY_ENV]: WRITE_KEY };
const CLI = new URL('../src/cli/main.ts', import.meta.url).pathname;
const VERSIONS = new URL('./fixtures/versions/', import.meta.url).pathname;
const SAMPLE = new URL('./fixtures/sample/', import.meta.url).pathname;

let tmp: string;
before(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'plainnib-search-services-'));
});
after(() => rm(tmp, { recursive: true, force: true }));

/** A copy of a fixture with `search` set, and extra pages. */
async function contentWith(search: object | undefined, from = VERSIONS, pages: Record<string, string> = {}): Promise<string> {
  const dir = await mkdtemp(join(tmp, 'content-'));
  await cp(from, dir, { recursive: true });
  const config = JSON.parse(await readFile(join(dir, 'plainnib.json'), 'utf8')) as Record<string, unknown>;
  if (search === undefined) delete config.search;
  else config.search = search;
  await writeFile(join(dir, 'plainnib.json'), JSON.stringify(config));
  for (const [path, text] of Object.entries(pages)) {
    await mkdir(join(dir, path, '..'), { recursive: true });
    await writeFile(join(dir, path), text);
  }
  return dir;
}

/**
 * Writes a build. The script that asks a service comes from assets/search/, which the browser's
 * side of search provides; until it is there, the build is written without it.
 */
async function writeBuilt(build: SiteBuild, dist: string): Promise<void> {
  for (const [path, file] of build.files) {
    if (path.startsWith('_plainnib/search/') && file.source && !existsSync(file.source)) build.files.delete(path);
  }
  await writeSite(build, dist);
}

/** Builds a fixture with `search` set, into a folder of its own. */
async function builtWith(search: object | undefined, from = VERSIONS, pages: Record<string, string> = {}): Promise<{ build: SiteBuild; dist: string }> {
  const build = await buildSite(await contentWith(search, from, pages));
  const dist = await mkdtemp(join(tmp, 'dist-'));
  await writeBuilt(build, dist);
  return { build, dist };
}

const meili = (host: string, index = 'docs') => ({ service: { name: 'meilisearch', host, index, searchKey: SEARCH_KEY } });
const typesense = (host: string, collection = 'docs') => ({ service: { name: 'typesense', host, collection, searchKey: SEARCH_KEY } });
const algolia = (app = 'TESTAPP', index = 'docs') => ({ service: { name: 'algolia', app, index, searchKey: SEARCH_KEY } });

const text = (build: SiteBuild, path: string) => {
  const data = build.files.get(path)?.data;
  assert.ok(data !== undefined, `the build has ${path}`);
  return typeof data === 'string' ? data : Buffer.from(data).toString('utf8');
};

// ---- The settings ------------------------------------------------------------------------------

test('search.service and search.server: what is read, and a clear message for each mistake', async () => {
  const configOf = async (search: unknown) => {
    const dir = await mkdtemp(join(tmp, 'config-'));
    await writeFile(join(dir, 'plainnib.json'), JSON.stringify({ search }));
    return loadConfig(dir);
  };
  assert.deepEqual((await configOf(undefined)).search, { server: false });
  assert.deepEqual((await configOf({ server: true })).search, { server: true });
  assert.deepEqual((await configOf({ server: 'https://search.example.com/docs' })).search, { server: 'https://search.example.com/docs' });
  assert.deepEqual((await configOf({ server: 'http://localhost:4182/search' })).search, { server: 'http://localhost:4182/search' });
  assert.deepEqual((await configOf({ server: 'http://127.0.0.1:4182' })).search, { server: 'http://127.0.0.1:4182/' });
  assert.deepEqual((await configOf({ service: { name: 'meilisearch', host: ' https://ms.example.com/ ', index: 'docs', searchKey: 'abc' } })).search, {
    server: false,
    service: { name: 'meilisearch', host: 'https://ms.example.com', index: 'docs', searchKey: 'abc' },
  });
  assert.deepEqual((await configOf({ server: true, service: { name: 'typesense', host: 'https://ts.example.com/api/', collection: 'docs.v2', searchKey: 'abc' } })).search, {
    server: true,
    service: { name: 'typesense', host: 'https://ts.example.com/api', collection: 'docs.v2', searchKey: 'abc' },
  });
  assert.deepEqual((await configOf({ service: { searchKey: 'k', index: 'docs', app: 'LATIN1', name: 'algolia' } })).search.service, {
    name: 'algolia',
    app: 'LATIN1',
    index: 'docs',
    searchKey: 'k',
  });

  const refused = async (search: unknown, pattern: RegExp) => {
    await assert.rejects(configOf(search), (error: Error) => {
      assert.match(error.message, /^plainnib\.json: /);
      assert.match(error.message, pattern);
      return true;
    }, JSON.stringify(search));
  };
  const ms = { name: 'meilisearch', host: 'https://ms.example.com', index: 'docs', searchKey: 'abc' };
  await refused('yes', /"search" must be an object, such as \{"server": true\}/);
  await refused({ servers: true }, /"search" has "servers", which isn't one of its settings: "server", "service"/);
  await refused({ server: 'yes' }, /"search\.server" must be true, false, or the full https:\/\/ address of a search endpoint .* not "yes"/);
  await refused({ server: 1 }, /"search\.server" must be true, false/);
  await refused({ server: 'http://search.example.com' }, /or http:\/\/localhost for testing, not "http:\/\/search\.example\.com"/);
  await refused({ server: 'ftp://search.example.com' }, /"search\.server" must be/);
  await refused({ server: 'https://user:pw@search.example.com' }, /"search\.server" has a user name or password in it/);
  await refused({ server: 'https://search.example.com/docs?site=1' }, /without "\?" or "#": the browser adds the query/);
  await refused({ server: 'https://search.example.com/docs', service: ms }, /"search" has both "server": "https:\/\/search\.example\.com\/docs" and "service": Meilisearch, but pages ask only one/);
  await refused({ service: 'meilisearch' }, /"search\.service" must be an object, such as \{"name": "meilisearch"/);
  await refused({ service: { host: 'https://x.example.com' } }, /"search\.service\.name" must be "algolia", "meilisearch" or "typesense"; it has none/);
  await refused({ service: { ...ms, name: 'elastic' } }, /must be "algolia", "meilisearch" or "typesense"; not "elastic"/);
  await refused({ service: { ...ms, app: 'X' } }, /"search\.service" for Meilisearch has "app", which isn't one of its settings: "name", "host", "index", "searchKey"/);
  await refused({ service: { ...ms, index: undefined } }, /"search\.service" for Meilisearch needs "index": the uid of the index/);
  await refused({ service: { ...ms, searchKey: '' } }, /needs "searchKey": a key that can only search the index/);
  await refused({ service: { ...ms, searchKey: 'two words' } }, /"search\.service\.searchKey" has a space, a line break/);
  for (const key of ['adminKey', 'writeKey', 'apiKey', 'masterKey', 'token']) {
    await refused({ service: { ...ms, [key]: 'secret' } }, /The key that can write never goes in plainnib\.json, since every page carries "search\.service": plainnib search upload reads it from an environment variable named with --key-env/);
  }
  await refused({ service: { ...ms, host: 'ms.example.com' } }, /"search\.service\.host" must be the full https:\/\/ address of the Meilisearch server/);
  await refused({ service: { ...ms, host: 'http://ms.example.com' } }, /or http:\/\/localhost for testing, not "http:\/\/ms\.example\.com"/);
  await refused({ service: { ...ms, host: 'https://key:secret@ms.example.com' } }, /"search\.service\.host" has a user name or password in it/);
  await refused({ service: { ...ms, host: 'https://ms.example.com/?a=1' } }, /"search\.service\.host" must be the server's address alone/);
  await refused({ service: { ...ms, index: 'docs.v2' } }, /"search\.service\.index" must be made of letters, digits, "-" and "_", at most 100 of them, such as "docs", not "docs\.v2"/);
  await refused({ service: { ...ms, index: 'x'.repeat(101) } }, /at most 100 of them/);
  await refused({ service: { name: 'typesense', host: 'https://ts.example.com', index: 'docs', searchKey: 'k' } }, /"search\.service" for Typesense has "index", which isn't one of its settings: "name", "host", "collection", "searchKey"/);
  await refused({ service: { name: 'typesense', host: 'https://ts.example.com', collection: 'a/b', searchKey: 'k' } }, /"search\.service\.collection" must be made of letters, digits, "-", "_" and "\."/);
  await refused({ service: { name: 'algolia', app: 'LATIN1', index: 'docs' } }, /"search\.service" for Algolia needs "searchKey": the search-only API key/);
  await refused({ service: { name: 'algolia', app: 'evil.example.com/x', index: 'docs', searchKey: 'k' } }, /"search\.service\.app" must be Algolia's application ID, letters and digits such as "LATIN1"/);
  await refused({ service: { name: 'algolia', index: 'docs', searchKey: 'k' } }, /for Algolia needs "app": the application ID/);
});

// ---- What pages carry --------------------------------------------------------------------------

test('pages carry the service as JSON and the script for it is copied; an address is carried as written', async () => {
  const setting = { name: 'meilisearch', host: 'https://ms.example.com', index: 'docs', searchKey: 'k"<&' };
  const on = await buildSite(await contentWith({ service: setting }, SAMPLE));
  const off = await buildSite(await contentWith(undefined, SAMPLE));
  const page = text(on, 'index.html');
  const attribute = /<html [^>]*data-search-service="([^"]*)"/.exec(page)?.[1] ?? '';
  const unescaped = attribute.replaceAll('&quot;', '"').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&#39;', "'").replaceAll('&amp;', '&');
  assert.deepEqual(JSON.parse(unescaped), setting, 'the attribute holds the setting, escaped for HTML');
  assert.doesNotMatch(page, /data-search-server/);
  assert.match(text(on, '404.html'), /<html [^>]*data-search-service="/);
  // Nothing else in the pages changes.
  for (const path of ['index.html', 'guides/getting-started/index.html', '404.html']) {
    if (!on.files.has(path)) continue;
    assert.equal(text(on, path).replace(/ data-search-service="[^"]*"/, ''), text(off, path), path);
  }
  assert.equal(text(on, '_plainnib/search.json'), text(off, '_plainnib/search.json'), 'the index is built either way');
  // The script for the service set, and only that one, comes from assets/search/.
  assert.equal(on.files.get(serviceScript('meilisearch'))?.source, join(ASSETS_DIR, 'search', 'meilisearch.js'));
  assert.equal([...on.files.keys()].filter((path) => path.startsWith('_plainnib/search/')).length, 1);
  assert.equal([...off.files.keys()].filter((path) => path.startsWith('_plainnib/search/')).length, 0);
  // pages.json names the service, for the upload, and not the endpoint.
  const pages = JSON.parse(text(on, '_plainnib/pages.json')) as PagesFile;
  assert.deepEqual(pages.searchService, setting);
  assert.equal('searchServer' in pages, false);
  const { searchService: _, ...rest } = pages;
  assert.deepEqual(rest, JSON.parse(text(off, '_plainnib/pages.json')));

  for (const name of ['algolia', 'typesense'] as const) {
    const service = name === 'algolia' ? algolia().service : typesense('https://ts.example.com').service;
    const build = await buildSite(await contentWith({ server: true, service }, SAMPLE));
    assert.match(text(build, 'index.html'), / data-search-server data-search-service="/, 'the endpoint stays the fallback');
    assert.equal(build.files.get(serviceScript(name))?.source, join(ASSETS_DIR, 'search', `${name}.js`));
    assert.equal((JSON.parse(text(build, '_plainnib/pages.json')) as PagesFile).searchServer, true);
  }

  // When the script is there, a written site has it as it is.
  const { dist } = await builtWith({ service: setting }, SAMPLE);
  const script = join(ASSETS_DIR, 'search', 'meilisearch.js');
  if (existsSync(script)) assert.deepEqual(await readFile(join(dist, '_plainnib', 'search', 'meilisearch.js')), await readFile(script));

  const address = await buildSite(await contentWith({ server: 'https://search.example.com/docs' }, SAMPLE));
  const withAddress = text(address, 'index.html');
  assert.match(withAddress, /<html lang="en" data-base="\/docs\/" data-search-server="https:\/\/search\.example\.com\/docs">/);
  assert.equal(withAddress.replace(' data-search-server="https://search.example.com/docs"', ''), text(off, 'index.html'));
  // `serve` and WebMCP ask the site's own endpoint only when it has one.
  assert.equal('searchServer' in (JSON.parse(text(address, '_plainnib/pages.json')) as PagesFile), false);
});

// ---- Records -----------------------------------------------------------------------------------

test('records are read back from every language and version, as the site indexed them', async () => {
  const { dist } = await builtWith(meili('https://ms.example.com'));
  const { service, records, parts } = await readSearchRecords(dist);
  assert.deepEqual(service, meili('https://ms.example.com').service);
  // The version on a site of its own has no index here.
  assert.deepEqual(
    parts.map((part) => `${part.version} ${part.lang} ${part.file}`),
    [
      'next en _plainnib/versions/next/search.json',
      'next vi _plainnib/versions/next/search.vi.json',
      '2.0 en _plainnib/search.json',
      '2.0 vi _plainnib/search.vi.json',
      '1.x en _plainnib/versions/1.x/search.json',
      '1.x vi _plainnib/versions/1.x/search.vi.json',
    ],
  );
  assert.equal(records.length, parts.reduce((sum, part) => sum + part.count, 0));
  assert.ok(parts.every((part) => part.lang === 'vi' || part.count > 0));
  let at = 0;
  for (const part of parts) {
    const file = JSON.parse(await readFile(join(dist, part.file), 'utf8')) as SearchFile;
    const stored = Object.values(file.index.storedFields as Record<string, Record<string, string>>);
    const own = records.slice(at, at + part.count);
    at += part.count;
    assert.equal(own.length, stored.length);
    own.forEach((record, i) => {
      const { id, lang, version, ...fields } = record;
      assert.deepEqual(fields, stored[i], `${part.file} ${i}`);
      assert.equal(lang, part.lang);
      assert.equal(version, part.version);
      assert.match(id, /^[a-f\d]{32}$/);
    });
  }
  assert.equal(new Set(records.map((record) => record.id)).size, records.length, 'each record has an id of its own');
  assert.ok(records.every((record) => record.url.startsWith('/docs/')), 'links are paths from the domain root');
  assert.deepEqual(Object.keys(records[0] ?? {}), ['id', 'path', 'anchor', 'title', 'heading', 'url', 'section', 'text', 'lang', 'version']);
  assert.ok(records.some((record) => record.section !== ''), 'sections are kept, for the tab filter');
  // The same site gives the same ids.
  const again = await readSearchRecords((await builtWith(meili('https://ms.example.com'))).dist);
  assert.deepEqual(again.records.map((record) => record.id), records.map((record) => record.id));

  // A site without versions or languages: one index, version "".
  const plain = await readSearchRecords((await builtWith(meili('https://ms.example.com'), SAMPLE)).dist);
  assert.deepEqual(plain.parts.map((part) => [part.lang, part.version, part.file]), [['en', '', '_plainnib/search.json']]);
  assert.ok(plain.records.every((record) => record.lang === 'en' && record.version === ''));

  // Files from before sections were kept give "" as each record's section.
  const file = JSON.parse(await readFile(join(dist, '_plainnib', 'search.json'), 'utf8')) as SearchFile;
  const fields = file.index.storedFields as Record<string, Record<string, unknown>>;
  for (const each of Object.values(fields)) delete each.section;
  assert.ok(recordsOf({ ...file, version: 1 }, 'old', 'en', '').every((record) => record.section === ''));
  assert.throws(() => recordsOf({ version: 9 } as unknown as SearchFile, 'x.json', 'en', ''), /^Error: x\.json was made by a different version of plainnib\. Rebuild the site\.$/);
  await assert.rejects(readSearchRecords(join(tmp, 'nowhere')), /is not a built site: it has no readable _plainnib\/pages\.json\. Run plainnib build first/);
  assert.deepEqual(batches([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
});

// ---- Uploads -----------------------------------------------------------------------------------

/** What the upload needs: the key in the environment, and the lines it says kept for the test. */
function uploadOptions(extra: UploadOptions = {}): UploadOptions & { lines: string[] } {
  const lines: string[] = [];
  return { keyEnv: KEY_ENV, env: ENV, log: (line) => lines.push(line), lines, ...extra };
}

const NEW_PAGE = { 'guides/brand-new.md': '# Brand new\n\nA page added after the first upload.\n\n## More\n\nAnd a section.' };

test('Meilisearch: a first upload names the new index, a second swaps it in at once', async () => {
  const stand = await meilisearchStandIn({ writeKey: WRITE_KEY, searchKey: SEARCH_KEY, delay: 15 });
  try {
    const first = await builtWith(meili(stand.url));
    const options = uploadOptions();
    const result = await uploadSearch(first.dist, options);
    const { records } = await readSearchRecords(first.dist);
    assert.equal(result.count, records.length);
    assert.match(result.summary, new RegExp(`^Replaced Meilisearch index "docs" at http://127\\.0\\.0\\.1:\\d+ with ${records.length} records, swapped in at once, in \\d+\\.\\d s\\.$`));
    assert.deepEqual([...stand.indexes.keys()], ['docs'], 'only the live index is left');
    const live = stand.indexes.get('docs');
    assert.equal(live?.primaryKey, 'id');
    assert.deepEqual(live?.settings, { searchableAttributes: ['title', 'heading', 'text'], filterableAttributes: ['lang', 'version', 'section'] });
    assert.deepEqual([...(live?.docs.values() ?? [])], records);
    assert.ok(stand.tasks.every((task) => task.status === 'succeeded'), 'every task was waited for');
    const swap = stand.seen.find((seen) => seen.path === '/swap-indexes');
    assert.ok(swap && stand.seen.every((seen) => seen.key === WRITE_KEY), 'every request sends the key that can write');
    assert.match(options.lines[0] ?? '', /^Read \d+ records from .*: next en \d+, next vi \d+, 2\.0 en \d+, 2\.0 vi \d+, 1\.x en \d+, 1\.x vi \d+\.$/);
    assert.ok(options.lines.some((line) => /^Naming "docs-plainnib-\d{8}t\d{9}" "docs"…$/.test(line)), options.lines.join('\n'));

    // The second upload: the live index is searched all through it.
    const second = await builtWith(meili(stand.url), VERSIONS, NEW_PAGE);
    const next = (await readSearchRecords(second.dist)).records;
    const snapshot: Snapshot = async () => {
      const response = await fetch(`${stand.url}/indexes/docs/search`, { method: 'POST', headers: { authorization: `Bearer ${SEARCH_KEY}`, 'content-type': 'application/json' }, body: JSON.stringify({ q: '' }) });
      return ((await response.json()) as { hits: { id: string }[] }).hits.map((hit) => hit.id);
    };
    const again = uploadOptions();
    await searchedDuring(uploadSearch(second.dist, again), snapshot, records.map((record) => record.id), next.map((record) => record.id));
    assert.ok(again.lines.some((line) => /^Swapping "docs-plainnib-\d+t\d+" with "docs"…$/.test(line)), again.lines.join('\n'));
    assert.deepEqual([...stand.indexes.keys()], ['docs'], 'the old records, swapped into the new index, were deleted');
    assert.ok(stand.tasks.every((task) => task.status === 'succeeded'));
  } finally {
    await stand.close();
  }
});

test('Typesense: each upload makes a collection, points the alias at it and removes the old one', async () => {
  const stand = await typesenseStandIn({ writeKey: WRITE_KEY, searchKey: SEARCH_KEY, delay: 15 });
  try {
    const first = await builtWith(typesense(stand.url));
    const result = await uploadSearch(first.dist, uploadOptions());
    const { records } = await readSearchRecords(first.dist);
    assert.match(result.summary, new RegExp(`^Pointed Typesense alias "docs" at http://127\\.0\\.0\\.1:\\d+ to the new collection "docs-plainnib-\\d+t\\d+" with ${records.length} records, in \\d+\\.\\d s\\.$`));
    const name = stand.aliases.get('docs') ?? '';
    assert.match(name, /^docs-plainnib-\d{8}t\d{9}$/);
    assert.deepEqual([...stand.collections.keys()], [name]);
    const collection = stand.collections.get(name);
    assert.deepEqual(collection?.fields, [
      { name: 'title', type: 'string' },
      { name: 'heading', type: 'string' },
      { name: 'text', type: 'string' },
      { name: 'lang', type: 'string', facet: true },
      { name: 'version', type: 'string', facet: true },
      { name: 'section', type: 'string', facet: true },
    ]);
    assert.deepEqual([...(collection?.docs.values() ?? [])], records);

    const second = await builtWith(typesense(stand.url), VERSIONS, NEW_PAGE);
    const next = (await readSearchRecords(second.dist)).records;
    const snapshot: Snapshot = async () => {
      const response = await fetch(`${stand.url}/collections/docs/documents/search?q=&query_by=title,heading,text`, { headers: { 'x-typesense-api-key': SEARCH_KEY } });
      return ((await response.json()) as { hits: { document: { id: string } }[] }).hits.map((hit) => hit.document.id);
    };
    const done = uploadSearch(second.dist, uploadOptions());
    await searchedDuring(done, snapshot, records.map((record) => record.id), next.map((record) => record.id));
    assert.match((await done).summary, new RegExp(`, and removed the old collection "${name}", in `));
    const now = stand.aliases.get('docs') ?? '';
    assert.notEqual(now, name);
    assert.deepEqual([...stand.collections.keys()], [now], 'the old collection was removed');

    // A collection, rather than an alias, with the name is left alone.
    const other = await builtWith(typesense(stand.url, 'plain'));
    stand.collections.set('plain', { fields: [], docs: new Map() });
    await assert.rejects(uploadSearch(other.dist, uploadOptions()), /^Error: Typesense has a collection named "plain", not an alias\. Each upload makes a new collection and points an alias at it/);
    assert.deepEqual([...stand.collections.keys()].sort(), [now, 'plain'].sort());

    // A record Typesense refuses stops the upload, and the alias stays as it was.
    const refusing = await typesenseStandIn({
      writeKey: WRITE_KEY,
      searchKey: SEARCH_KEY,
      intercept: (seen) => (seen.path.endsWith('/import') ? { status: 200, body: undefined, raw: '{"success":true}\n{"success":false,"error":"Bad JSON.","document":"x"}' } as never : undefined),
    });
    try {
      const site = await builtWith(typesense(refusing.url));
      await assert.rejects(uploadSearch(site.dist, uploadOptions()), /^Error: Typesense couldn't import the records into "docs-plainnib-\d+t\d+": 1 record of \d+ didn't go in, the first because: Bad JSON\. The alias "docs" is as it was\.$/);
      assert.deepEqual([...refusing.collections.keys()], [], 'the new collection was removed');
      assert.equal(refusing.aliases.size, 0);
    } finally {
      await refusing.close();
    }
  } finally {
    await stand.close();
  }
});

test("Algolia: records go into a temporary index with the live one's settings, which then moves onto it", async () => {
  const stand = await algoliaStandIn({ app: 'TESTAPP', writeKey: WRITE_KEY, searchKey: SEARCH_KEY, delay: 15 });
  try {
    const first = await builtWith(algolia());
    const result = await uploadSearch(first.dist, uploadOptions({ fetch: stand.fetch }));
    const { records } = await readSearchRecords(first.dist);
    assert.match(result.summary, new RegExp(`^Replaced Algolia index "docs" in application TESTAPP with ${records.length} records, moved in at once, in \\d+\\.\\d s\\.$`));
    assert.deepEqual([...stand.indexes.keys()], ['docs']);
    const live = stand.indexes.get('docs');
    assert.deepEqual(live?.settings, { searchableAttributes: ['title', 'heading', 'text'], attributesForFaceting: ['filterOnly(lang)', 'filterOnly(version)', 'filterOnly(section)'] });
    assert.deepEqual(
      [...(live?.objects.values() ?? [])],
      records.map(({ id, ...record }) => ({ objectID: id, ...record })),
    );
    assert.equal(stand.seen.some((seen) => seen.path.endsWith('/operation') && seen.path.startsWith('/1/indexes/docs/')), false, 'with no live index, nothing is copied');

    // What was set in the dashboard is kept: the temporary index starts as a copy of the live one's settings, synonyms and rules.
    Object.assign(live?.settings ?? {}, { customRanking: ['desc(popularity)'] });
    live?.synonyms.push({ objectID: 'syn', type: 'synonym', synonyms: ['setup', 'install'] });
    const second = await builtWith(algolia(), VERSIONS, NEW_PAGE);
    const next = (await readSearchRecords(second.dist)).records;
    const snapshot: Snapshot = async () => {
      const response = await stand.fetch('https://TESTAPP.algolia.net/1/indexes/docs/query', {
        method: 'POST',
        headers: { 'x-algolia-application-id': 'TESTAPP', 'x-algolia-api-key': SEARCH_KEY, 'content-type': 'application/json' },
        body: JSON.stringify({ query: '' }),
      });
      return ((await response.json()) as { hits: { objectID: string }[] }).hits.map((hit) => hit.objectID);
    };
    await searchedDuring(uploadSearch(second.dist, uploadOptions({ fetch: stand.fetch })), snapshot, records.map((record) => record.id), next.map((record) => record.id));
    assert.deepEqual([...stand.indexes.keys()], ['docs'], 'the temporary index moved onto the live one');
    const now = stand.indexes.get('docs');
    assert.deepEqual(now?.settings.customRanking, ['desc(popularity)']);
    assert.deepEqual(now?.settings.searchableAttributes, ['title', 'heading', 'text']);
    assert.deepEqual(now?.synonyms, [{ objectID: 'syn', type: 'synonym', synonyms: ['setup', 'install'] }]);
    const copy = stand.seen.find((seen) => seen.path === '/1/indexes/docs/operation');
    assert.ok(copy, 'the live index was copied');
    assert.ok(stand.seen.some((seen) => /^\/1\/indexes\/docs_tmp_\d+t\d+\/operation$/.test(seen.path)), 'then the temporary index moved');
  } finally {
    await stand.close();
  }
});

test('a task that fails or never finishes stops the upload in plain words, and the live index is kept', async () => {
  // Meilisearch fails the task that adds records: the new index is deleted, the live one untouched.
  const failing = await meilisearchStandIn({ writeKey: WRITE_KEY, searchKey: SEARCH_KEY });
  try {
    const site = await builtWith(meili(failing.url));
    await uploadSearch(site.dist, uploadOptions());
    const before = [...(failing.indexes.get('docs')?.docs.keys() ?? [])];
    // A batch with an id Meilisearch refuses: its task fails.
    const realFetch = fetch;
    const breaking: typeof fetch = (input, init) => {
      if (String(input).endsWith('/documents') && typeof init?.body === 'string') {
        const docs = JSON.parse(init.body) as Record<string, unknown>[];
        if (docs[0]) docs[0].id = 'not.valid';
        return realFetch(input, { ...init, body: JSON.stringify(docs) });
      }
      return realFetch(input, init);
    };
    await assert.rejects(
      uploadSearch(site.dist, uploadOptions({ fetch: breaking })),
      /^Error: Meilisearch couldn't add records to "docs-plainnib-\d+t\d+": Document identifier `"not\.valid"` is invalid\. The index "docs" is as it was\.$/,
    );
    assert.deepEqual([...failing.indexes.keys()], ['docs'], 'the new index was deleted');
    assert.deepEqual([...(failing.indexes.get('docs')?.docs.keys() ?? [])], before);

    // A task that never finishes: the wait runs out.
    failing.hold();
    await assert.rejects(
      uploadSearch(site.dist, uploadOptions({ taskTimeout: 300 })),
      /^Error: Meilisearch hasn't finished its task to make the index "docs-plainnib-\d+t\d+" \(task \d+\) after 0\.3 s\. It may still finish: see GET \/tasks\/\d+ on the server, then run the upload again\. The index "docs-plainnib-\d+t\d+" may be left on the server: delete it by hand\. The index "docs" is as it was\.$/,
    );
  } finally {
    await failing.close();
  }

  // Algolia's task that never publishes.
  const slow = await algoliaStandIn({ app: 'TESTAPP', writeKey: WRITE_KEY, searchKey: SEARCH_KEY, delay: 60_000 });
  try {
    const site = await builtWith(algolia());
    await assert.rejects(
      uploadSearch(site.dist, uploadOptions({ fetch: slow.fetch, taskTimeout: 200 })),
      /^Error: Algolia hasn't finished its task to set the searchable and filterable fields of "docs_tmp_\d+t\d+" \(task \d+\) after 0\.2 s\. It may still finish/,
    );
  } finally {
    await slow.close();
  }

  // A service that can't be reached.
  const site = await builtWith(meili('http://127.0.0.1:9'));
  await assert.rejects(uploadSearch(site.dist, uploadOptions()), /^Error: Couldn't reach Meilisearch at http:\/\/127\.0\.0\.1:9: .*\. The index "docs" is as it was\.$/);
});

// ---- Lost answers and leftovers ----------------------------------------------------------------

/** Text to match as it is, in a regular expression. */
const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** The time stamp an upload `minutes` ago gave its new index, as `stampOf` in upload.ts writes it. */
const stampAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString().replace(/[-:.Z]/g, '').toLowerCase();
/** A request that fails without reaching the service, as when the connection drops first. */
const unreached = (cause = 'other side closed') => Promise.reject(new TypeError('fetch failed', { cause: new Error(cause) }));
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

test('Typesense: when the answer to the alias update is lost, the alias is read again before anything is removed', async () => {
  const stand = await typesenseStandIn({ writeKey: WRITE_KEY, searchKey: SEARCH_KEY });
  try {
    const site = await builtWith(typesense(stand.url), SAMPLE);
    await uploadSearch(site.dist, uploadOptions());
    const old = stand.aliases.get('docs') ?? '';
    const isPut = (method: string, url: string) => method === 'PUT' && url.endsWith('/aliases/docs');
    const reach = `Couldn't reach Typesense at ${literal(stand.url)}`;

    // Carried out, its answer lost: the alias points at the new collection, so the upload went through.
    const done = await uploadSearch(site.dist, uploadOptions({ fetch: losing(isPut) }));
    const now = stand.aliases.get('docs') ?? '';
    assert.notEqual(now, old);
    assert.match(done.summary, new RegExp(`to the new collection "${now}" with \\d+ records, and removed the old collection "${old}", in `));
    assert.deepEqual(done.notes, [`Typesense's answer to the alias update was lost (Couldn't reach Typesense at ${stand.url}: other side closed), but the alias "docs" points at "${now}", so the upload went through.`]);
    assert.deepEqual([...stand.collections.keys()], [now]);

    // Never carried out: the alias is as it was, and the new collection is removed.
    const dropping: typeof fetch = (input, init) => (isPut(init?.method ?? 'GET', String(input)) ? unreached() : fetch(input, init));
    await assert.rejects(uploadSearch(site.dist, uploadOptions({ fetch: dropping })), new RegExp(`^Error: ${reach}: other side closed\\. The alias "docs" is as it was\\.$`));
    assert.equal(stand.aliases.get('docs'), now);
    assert.deepEqual([...stand.collections.keys()], [now]);

    // Another upload pointed it elsewhere meanwhile: the message says where, and only this upload's collection is removed.
    stand.collections.set('docs-elsewhere', { fields: [], docs: new Map() });
    const moving: typeof fetch = (input, init) => {
      if (!isPut(init?.method ?? 'GET', String(input))) return fetch(input, init);
      stand.aliases.set('docs', 'docs-elsewhere');
      return unreached();
    };
    await assert.rejects(uploadSearch(site.dist, uploadOptions({ fetch: moving })), new RegExp(`^Error: ${reach}: other side closed\\. The alias "docs" points at "docs-elsewhere", as another upload set it\\.$`));
    assert.deepEqual([...stand.collections.keys()].sort(), [now, 'docs-elsewhere'].sort());
    stand.aliases.set('docs', now);
    stand.collections.delete('docs-elsewhere');

    // Carried out, and then the alias can't be read: nothing is removed, and the message says what to check.
    let broken = false;
    const blind = losing(isPut, () => (broken = true), (input, init) => (broken && String(input).endsWith('/aliases/docs') ? unreached('connection reset') : fetch(input, init)));
    await assert.rejects(uploadSearch(site.dist, uploadOptions({ fetch: blind })), (error: Error) => {
      const next = stand.aliases.get('docs') ?? '';
      assert.equal(
        error.message,
        `Couldn't reach Typesense at ${stand.url}: other side closed. Reading the alias "docs" again failed too: Couldn't reach Typesense at ${stand.url}: connection reset. ` +
          `So it may point at the new collection "${next}", or still point at "${now}". Nothing was removed: check it with GET /aliases/docs. ` +
          `If it points at "${next}", the upload went through, and "${now}" can be removed; if not, remove "${next}".`,
      );
      return true;
    });
    assert.equal(stand.collections.size, 2, 'both collections are left');
  } finally {
    await stand.close();
  }
});

test('Typesense: a later upload removes the collections earlier ones left, by their names and times, and no others', async () => {
  const stand = await typesenseStandIn({ writeKey: WRITE_KEY, searchKey: SEARCH_KEY, delay: 5 });
  try {
    const site = await builtWith(typesense(stand.url), SAMPLE);
    await uploadSearch(site.dist, uploadOptions());

    // Two uploads at once, as from two deploy jobs: the one that started first points the alias first, so its collection is left behind.
    let started!: () => void;
    const first = new Promise<void>((done) => (started = done));
    const a = uploadSearch(site.dist, uploadOptions({ fetch: (input, init) => (init?.method === 'POST' && String(input).endsWith('/collections') && started(), fetch(input, init)) }));
    await first;
    await pause(5);
    const b = uploadSearch(site.dist, uploadOptions({ fetch: async (input, init) => (init?.method === 'PUT' && (await a.catch(() => {})), fetch(input, init)) }));
    await Promise.all([a, b]);
    const orphan = [...stand.collections.keys()].find((name) => name !== stand.aliases.get('docs')) ?? '';
    assert.equal(stand.collections.size, 2, 'the first upload’s collection is left');

    // The next upload removes it, with the one the alias pointed at, and says so.
    const live = stand.aliases.get('docs') ?? '';
    const later = await uploadSearch(site.dist, uploadOptions());
    assert.match(later.summary, new RegExp(`, and removed the old collections "${live}" and "${orphan}", in `));
    assert.deepEqual([...stand.collections.keys()], [stand.aliases.get('docs')]);

    // By name and time: one left a day ago goes; one newer than the live collection may be an upload still running, and stays;
    // so do names not made as uploads make them.
    const current = stand.aliases.get('docs') ?? '';
    await pause(5);
    const running = `docs-plainnib-${stampAgo(0)}`;
    const dayOld = `docs-plainnib-${stampAgo(24 * 60)}`;
    const others = ['docs-by-hand', 'docs-plainnib-latest', 'docs-plainnib-20200101t000000000-copy', 'other-plainnib-20200101t000000000', running];
    for (const name of [dayOld, ...others]) stand.collections.set(name, { fields: [], docs: new Map() });
    await pause(5);
    const result = await uploadSearch(site.dist, uploadOptions());
    assert.match(result.summary, new RegExp(`, and removed the old collections "${current}" and "${dayOld}", in `));
    assert.deepEqual([...stand.collections.keys()].sort(), [stand.aliases.get('docs'), ...others].sort());
  } finally {
    await stand.close();
  }

  // A key that may not list collections: the old one is still removed, and a note says what the key needs.
  const unlisted = await typesenseStandIn({ writeKey: WRITE_KEY, searchKey: SEARCH_KEY, intercept: (seen) => (seen.method === 'GET' && seen.path === '/collections' ? { status: 401, body: { message: 'Forbidden - a valid `x-typesense-api-key` header must be sent.' } } : undefined) });
  try {
    const site = await builtWith(typesense(unlisted.url), SAMPLE);
    await uploadSearch(site.dist, uploadOptions());
    const old = unlisted.aliases.get('docs') ?? '';
    const result = await uploadSearch(site.dist, uploadOptions());
    assert.match(result.summary, new RegExp(`, and removed the old collection "${old}", in `));
    assert.equal(result.notes.length, 1);
    assert.match(result.notes[0] ?? '', /^Couldn't list the collections to look for ones earlier uploads left, named "docs-plainnib-" and a time: Typesense refused the key in PLAINNIB_TEST_UPLOAD_KEY \(HTTP 401\) for GET \/collections\?exclude_fields=fields: .* The key needs the action "collections:list", as the search guide lists\.$/);
  } finally {
    await unlisted.close();
  }
});

test('Meilisearch: a lost answer or a late task is checked before the live index is said to be as it was', async () => {
  const stand = await meilisearchStandIn({ writeKey: WRITE_KEY, searchKey: SEARCH_KEY });
  try {
    const site = await builtWith(meili(stand.url), SAMPLE);
    const isSwap = (method: string, url: string) => method === 'POST' && url.endsWith('/swap-indexes');
    const reach = `Couldn't reach Meilisearch at ${literal(stand.url)}`;

    // The first upload's renaming, then a swap, each carried out with its answer lost: its task is found and waited for.
    const first = await uploadSearch(site.dist, uploadOptions({ fetch: losing(isSwap) }));
    assert.match(first.notes[0] ?? '', new RegExp(`^Meilisearch's answer when asked to name "docs-plainnib-\\d+t\\d+" "docs" was lost \\(${reach}: other side closed\\), but its task, task \\d+, was queued all the same, and succeeded\\.$`));
    const second = await uploadSearch(site.dist, uploadOptions({ fetch: losing(isSwap) }));
    assert.match(second.notes[0] ?? '', new RegExp(`^Meilisearch's answer when asked to swap "docs-plainnib-\\d+t\\d+" with "docs" was lost \\(${reach}: other side closed\\), but its task, task \\d+, was queued all the same, and succeeded\\.$`));
    assert.deepEqual([...stand.indexes.keys()], ['docs'], 'the old records were deleted');
    const kept = [...(stand.indexes.get('docs')?.docs.keys() ?? [])];

    // Never carried out: no task is found, so the new index is deleted and the live one is as it was.
    const dropping: typeof fetch = (input, init) => (isSwap(init?.method ?? 'GET', String(input)) ? unreached() : fetch(input, init));
    await assert.rejects(uploadSearch(site.dist, uploadOptions({ fetch: dropping })), new RegExp(`^Error: ${reach}: other side closed\\. The index "docs" is as it was\\.$`));
    assert.deepEqual([...stand.indexes.keys()], ['docs']);
    assert.deepEqual([...(stand.indexes.get('docs')?.docs.keys() ?? [])], kept);

    // Carried out, and then the tasks can't be read: nothing is said of the live index, nothing is deleted, and the message says what to check.
    let broken = false;
    const blind = losing(isSwap, () => (broken = true), (input, init) => (broken && String(input).includes('/tasks?') ? unreached('connection reset') : fetch(input, init)));
    const deletes = () => stand.seen.filter((seen) => seen.method === 'DELETE').length;
    const before = deletes();
    await assert.rejects(
      uploadSearch(site.dist, uploadOptions({ fetch: blind })),
      new RegExp(
        `^Error: ${reach}: other side closed\\. Looking for its task failed too: ${reach}: connection reset\\. So it may have been queued, and nothing was deleted\\. ` +
          'See GET /tasks\\?types=indexSwap on the server, with the master key\\. If a task to swap "(docs-plainnib-\\d+t\\d+)" with "docs" is there and succeeds, "docs" has the new records, and "\\1" the old ones: delete "\\1" by hand\\. ' +
          'If there is none, or it fails, "docs" is as it was: delete "\\1" by hand\\.$',
      ),
    );
    assert.equal(deletes(), before, 'nothing was deleted');
    await pause(50);
    for (const name of stand.indexes.keys()) if (name !== 'docs') stand.indexes.delete(name);

    // The swap's task is still waiting when the wait runs out: the message says what happens either way.
    const holding: typeof fetch = (input, init) => {
      if (isSwap(init?.method ?? 'GET', String(input))) stand.hold();
      return fetch(input, init);
    };
    await assert.rejects(
      uploadSearch(site.dist, uploadOptions({ fetch: holding, taskTimeout: 300 })),
      /^Error: Meilisearch hasn't finished its task to swap "(docs-plainnib-\d+t\d+)" with "docs" \(task (\d+)\) after 0\.3 s\. It may still finish: see GET \/tasks\/\2 on the server, then run the upload again\. Until task \2 is done, "docs" keeps the old records\. If it succeeds, "docs" has the new ones, and "\1" the old ones: delete "\1" by hand\. If it fails, "docs" is as it was: delete "\1" by hand\.$/,
    );
    assert.equal(stand.indexes.size, 2, 'nothing was deleted');
  } finally {
    await stand.close();
  }
});

test('Meilisearch before 1.18, which has no "rename": the first upload says what to do instead', async () => {
  const stand = await meilisearchStandIn({ writeKey: WRITE_KEY, searchKey: SEARCH_KEY, beforeRename: true });
  try {
    const site = await builtWith(meili(stand.url), SAMPLE);
    await assert.rejects(
      uploadSearch(site.dist, uploadOptions()),
      /^Error: Meilisearch at http:\/\/127\.0\.0\.1:\d+ doesn't know "rename", which the first upload needs to name "docs-plainnib-\d+t\d+" "docs": it came in Meilisearch 1\.18\. Update the server, or make an empty index "docs" first, so that the upload swaps the new one in\. The index "docs" is as it was\.$/,
    );
    assert.deepEqual([...stand.indexes.keys()], [], 'the new index was deleted');
    // With an empty index made first, the upload swaps, which older servers know.
    stand.add('docs');
    const result = await uploadSearch(site.dist, uploadOptions());
    assert.match(result.summary, /^Replaced Meilisearch index "docs" at /);
    assert.deepEqual([...stand.indexes.keys()], ['docs']);
    assert.ok((stand.indexes.get('docs')?.docs.size ?? 0) > 0);
  } finally {
    await stand.close();
  }
});

test("Meilisearch with the guide's key, which can't see swaps: the live index's creation time shows the swap is done", async () => {
  // As the search guide makes it: limited to the live index and the upload's own.
  const limited = { writeKey: WRITE_KEY, searchKey: SEARCH_KEY, writeIndexes: ['docs', 'docs-plainnib-*'] };
  const stand = await meilisearchStandIn({ ...limited, delay: 15 });
  try {
    const site = await builtWith(meili(stand.url), SAMPLE);
    const { records } = await readSearchRecords(site.dist);
    const ids = (list: { id: string }[]) => list.map((record) => record.id).sort();
    const isSwap = (method: string, url: string) => method === 'POST' && url.endsWith('/swap-indexes');
    const reach = `Couldn't reach Meilisearch at ${literal(stand.url)}`;
    /** The last swap's task, which the key that can write is told isn't there, as Meilisearch tells it. */
    const lastSwap = async () => {
      const swap = stand.tasks.filter((task) => task.type === 'indexSwap').at(-1);
      assert.ok(swap);
      const asked = await fetch(`${stand.url}/tasks/${swap.uid}`, { headers: { authorization: `Bearer ${WRITE_KEY}` } });
      assert.equal(asked.status, 404);
      return swap;
    };
    const clear = async () => {
      await pause(50);
      for (const name of stand.indexes.keys()) if (name !== 'docs') stand.indexes.delete(name);
    };

    // The first upload names the new index "docs", and says nothing more.
    const first = await uploadSearch(site.dist, uploadOptions());
    assert.match(first.summary, /^Replaced Meilisearch index "docs" at http:\/\/127\.0\.0\.1:\d+ with \d+ records, swapped in at once, in \d+\.\d s\.$/);
    assert.deepEqual(first.notes, []);
    assert.deepEqual([...stand.indexes.keys()], ['docs']);
    assert.deepEqual([...(stand.indexes.get('docs')?.docs.keys() ?? [])].sort(), ids(records));
    assert.equal((await lastSwap()).status, 'succeeded');

    // A later upload swaps the new index in at once, with the live index searched all through it, then deletes the old records.
    const second = await builtWith(meili(stand.url), SAMPLE, NEW_PAGE);
    const next = (await readSearchRecords(second.dist)).records;
    const snapshot: Snapshot = async () => {
      const response = await fetch(`${stand.url}/indexes/docs/search`, { method: 'POST', headers: { authorization: `Bearer ${SEARCH_KEY}`, 'content-type': 'application/json' }, body: JSON.stringify({ q: '' }) });
      return ((await response.json()) as { hits: { id: string }[] }).hits.map((hit) => hit.id);
    };
    const later = uploadSearch(second.dist, uploadOptions());
    await searchedDuring(later, snapshot, ids(records), ids(next));
    assert.deepEqual((await later).notes, []);
    assert.deepEqual([...stand.indexes.keys()], ['docs'], 'the old records were deleted');
    assert.equal((await lastSwap()).status, 'succeeded');
    assert.ok(stand.tasks.every((task) => task.status === 'succeeded'));

    // The swap carried out, its answer lost: the key sees no swaps at all, so the live index tells.
    const lost = await uploadSearch(site.dist, uploadOptions({ fetch: losing(isSwap) }));
    assert.match(
      lost.notes[0] ?? '',
      new RegExp(`^Meilisearch's answer when asked to swap "docs-plainnib-\\d+t\\d+" with "docs" was lost \\(${reach}: other side closed\\), but "docs" has the new records now, as its creation time shows, so it was carried out all the same\\.$`),
    );
    assert.deepEqual([...stand.indexes.keys()], ['docs']);
    const kept = [...(stand.indexes.get('docs')?.docs.keys() ?? [])];

    // Never carried out: "docs" doesn't change before the wait runs out, and nothing is deleted, as the swap may still be waiting.
    const dropping: typeof fetch = (input, init) => (isSwap(init?.method ?? 'GET', String(input)) ? unreached() : fetch(input, init));
    const deletes = () => stand.seen.filter((seen) => seen.method === 'DELETE').length;
    let before = deletes();
    const notQueued = await uploadSearch(site.dist, uploadOptions({ fetch: dropping, taskTimeout: 300 })).then(
      () => assert.fail('the upload goes through'),
      (error: Error) => error.message,
    );
    const said = new RegExp(
      `^${reach}: other side closed\\. The key sees no task to swap "(docs-plainnib-\\d+t\\d+)" with "docs", but Meilisearch shows tasks that swap indexes only to keys that may reach every index, ` +
        'and after 0\\.3 s "docs" doesn\'t have the new records\\. So it may not have been queued, or may still be waiting, and nothing was deleted\\. ' +
        'If GET /indexes/docs shows "createdAt": "([^"]+)" later, the time "\\1" was made, "docs" has the new records, and "\\1" the old ones: delete "\\1" by hand\\. ' +
        'If it doesn\'t, "docs" is as it was: delete "\\1" by hand\\.$',
    ).exec(notQueued);
    assert.ok(said, notQueued);
    assert.equal(stand.indexes.get(said[1] ?? '')?.createdAt, said[2], 'the message gives the time the new index was made');
    assert.equal(deletes(), before, 'nothing was deleted');
    assert.deepEqual([...(stand.indexes.get('docs')?.docs.keys() ?? [])], kept);
    await clear();

    // Carried out, and then "docs" can't be read: nothing is deleted, and the message says what to check.
    let broken = false;
    const blind = losing(isSwap, () => (broken = true), (input, init) => (broken && String(input).endsWith('/indexes/docs') ? unreached('connection reset') : fetch(input, init)));
    before = deletes();
    await assert.rejects(
      uploadSearch(site.dist, uploadOptions({ fetch: blind })),
      new RegExp(
        `^Error: ${reach}: other side closed\\. Checking "docs" failed too: ${reach}: connection reset\\. So it may have been queued, and nothing was deleted\\. ` +
          'If GET /indexes/docs shows "createdAt": "[^"]+" later, the time "(docs-plainnib-\\d+t\\d+)" was made, "docs" has the new records, and "\\1" the old ones: delete "\\1" by hand\\. ' +
          'If it doesn\'t, "docs" is as it was: delete "\\1" by hand\\.$',
      ),
    );
    assert.equal(deletes(), before, 'nothing was deleted');
    await clear();

    // The swap never happens: the wait runs out, and the message says what happens either way.
    const holding: typeof fetch = (input, init) => {
      if (isSwap(init?.method ?? 'GET', String(input))) stand.hold();
      return fetch(input, init);
    };
    await assert.rejects(
      uploadSearch(site.dist, uploadOptions({ fetch: holding, taskTimeout: 300 })),
      /^Error: Meilisearch hasn't finished its task to swap "(docs-plainnib-\d+t\d+)" with "docs" \(task (\d+)\) after 0\.3 s, as "docs" shows: the key can't see the task itself, since Meilisearch shows tasks that swap indexes only to keys that may reach every index\. It may still finish: see GET \/tasks\/\2 on the server with the master key, then run the upload again\. Until task \2 is done, "docs" keeps the old records\. If it succeeds, "docs" has the new ones, and "\1" the old ones: delete "\1" by hand\. If it fails, "docs" is as it was: delete "\1" by hand\.$/,
    );
    assert.equal(stand.indexes.size, 2, 'nothing was deleted');
  } finally {
    await stand.close();
  }

  // The first upload's renaming, its answer lost, then one that never happens.
  const fresh = await meilisearchStandIn(limited);
  try {
    const site = await builtWith(meili(fresh.url), SAMPLE);
    const isSwap = (method: string, url: string) => method === 'POST' && url.endsWith('/swap-indexes');
    const lost = await uploadSearch(site.dist, uploadOptions({ fetch: losing(isSwap) }));
    assert.match(lost.notes[0] ?? '', /^Meilisearch's answer when asked to name "docs-plainnib-\d+t\d+" "docs" was lost \(.*\), but "docs" has the new records now, as its creation time shows, so it was carried out all the same\.$/);
    assert.deepEqual([...fresh.indexes.keys()], ['docs']);

    fresh.indexes.delete('docs');
    const holding: typeof fetch = (input, init) => {
      if (isSwap(init?.method ?? 'GET', String(input))) fresh.hold();
      return fetch(input, init);
    };
    await assert.rejects(
      uploadSearch(site.dist, uploadOptions({ fetch: holding, taskTimeout: 300 })),
      /^Error: Meilisearch hasn't finished its task to name "(docs-plainnib-\d+t\d+)" "docs" \(task (\d+)\) after 0\.3 s, as "docs" shows: the key can't see the task itself, since Meilisearch shows tasks that swap indexes only to keys that may reach every index\. It may still finish: see GET \/tasks\/\2 on the server with the master key, then run the upload again\. Until task \2 is done, there is no index "docs"\. If it succeeds, "docs" has the new records\. If it fails, delete "\1" by hand\.$/,
    );
    assert.deepEqual([...fresh.indexes.keys()].filter((name) => name === 'docs'), [], 'there is still no index "docs"');
  } finally {
    await fresh.close();
  }
});

test('Algolia: a lost answer or a late task is checked before the live index is said to be as it was', async () => {
  const stand = await algoliaStandIn({ app: 'TESTAPP', writeKey: WRITE_KEY, searchKey: SEARCH_KEY });
  try {
    const site = await builtWith(algolia(), SAMPLE);
    await uploadSearch(site.dist, uploadOptions({ fetch: stand.fetch }));
    const isMove = (method: string, url: string) => method === 'POST' && /_tmp_\d+t\d+\/operation$/.test(url);
    const reach = "Couldn't reach Algolia at https://TESTAPP\\.algolia\\.net";
    const answer = (status: number, body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
    const clear = () => {
      for (const name of stand.indexes.keys()) if (name !== 'docs') stand.indexes.delete(name);
    };

    // Carried out, its answer lost: the temporary index is gone, so it moved.
    const moved = await uploadSearch(site.dist, uploadOptions({ fetch: losing(isMove, undefined, stand.fetch) }));
    assert.match(moved.notes[0] ?? '', new RegExp(`^Algolia's answer when asked to move "(docs_tmp_\\d+t\\d+)" onto "docs" was lost \\(${reach}: other side closed\\), but "\\1" is gone, so it moved\\.$`));
    assert.deepEqual([...stand.indexes.keys()], ['docs']);

    // Never carried out: the temporary index is still there after a wait, so nothing is deleted, and the message says what to look for.
    const dropping: typeof fetch = (input, init) => (isMove(init?.method ?? 'GET', String(input)) ? unreached() : stand.fetch(input, init));
    await assert.rejects(
      uploadSearch(site.dist, uploadOptions({ fetch: dropping, taskTimeout: 300 })),
      new RegExp(
        `^Error: ${reach}: other side closed\\. "(docs_tmp_\\d+t\\d+)" is still there after 0\\.3 s, so the move hasn't happened, or is still waiting, and nothing was deleted\\. ` +
          `If "\\1" is gone later, "docs" has the new records; if it stays, "docs" is as it was: delete "\\1" in Algolia's dashboard\\.$`,
      ),
    );
    assert.equal(stand.indexes.size, 2);
    clear();

    // Algolia says no: nothing moved, so the temporary index is deleted.
    const refusing: typeof fetch = (input, init) => (isMove(init?.method ?? 'GET', String(input)) ? answer(400, { message: 'Index is locked', status: 400 }) : stand.fetch(input, init));
    await assert.rejects(uploadSearch(site.dist, uploadOptions({ fetch: refusing })), /^Error: Algolia answered POST \/1\/indexes\/docs_tmp_\d+t\d+\/operation with HTTP 400: Index is locked\. The index "docs" is as it was\.$/);
    assert.deepEqual([...stand.indexes.keys()], ['docs']);

    // The move's task never publishes: nothing is deleted, and the message says what to look for.
    const late: typeof fetch = (input, init) => {
      if (isMove(init?.method ?? 'GET', String(input))) return answer(200, { taskID: 999999, updatedAt: new Date().toISOString() });
      if (String(input).endsWith('/task/999999')) return answer(200, { status: 'notPublished', pendingTask: true });
      return stand.fetch(input, init);
    };
    await assert.rejects(
      uploadSearch(site.dist, uploadOptions({ fetch: late, taskTimeout: 300 })),
      /^Error: Algolia hasn't finished its task to move "(docs_tmp_\d+t\d+)" onto "docs" \(task 999999\) after 0\.3 s\. It may still finish: see the index in Algolia's dashboard, then run the upload again\. Nothing was deleted\. If "\1" is gone later, "docs" has the new records; if it stays, "docs" is as it was: delete "\1" in Algolia's dashboard\.$/,
    );
    assert.equal(stand.indexes.size, 2);
  } finally {
    await stand.close();
  }
});

test('Meilisearch and Algolia: an upload deletes indexes uploads left more than an hour before, and no others', async () => {
  const ago = { long: stampAgo(2 * 60), recent: stampAgo(5) };
  const meiliStand = await meilisearchStandIn({ writeKey: WRITE_KEY, searchKey: SEARCH_KEY });
  try {
    const site = await builtWith(meili(meiliStand.url), SAMPLE);
    await uploadSearch(site.dist, uploadOptions());
    const left = `docs-plainnib-${ago.long}`;
    // One from five minutes ago may belong to an upload still running.
    const others = [`docs-plainnib-${ago.recent}`, 'docs-by-hand', 'docs-plainnib-latest', `other-plainnib-${ago.long}`];
    for (const name of [left, ...others]) meiliStand.add(name);
    const result = await uploadSearch(site.dist, uploadOptions());
    assert.match(result.summary, new RegExp(`swapped in at once, and deleted "${left}", left by an earlier upload, in `));
    assert.deepEqual([...meiliStand.indexes.keys()].sort(), ['docs', ...others].sort());
    assert.deepEqual(result.notes, []);
  } finally {
    await meiliStand.close();
  }

  const listing = { refused: false };
  const algoliaStand = await algoliaStandIn({
    app: 'TESTAPP',
    writeKey: WRITE_KEY,
    searchKey: SEARCH_KEY,
    intercept: (seen) => (listing.refused && seen.method === 'GET' && seen.path === '/1/indexes' ? { status: 403, body: { message: 'Method not allowed with this API key', status: 403 } } : undefined),
  });
  try {
    const site = await builtWith(algolia(), SAMPLE);
    await uploadSearch(site.dist, uploadOptions({ fetch: algoliaStand.fetch }));
    const left = `docs_tmp_${ago.long}`;
    // Algolia's own temporary names end in a number, not a time, and are left alone.
    const others = [`docs_tmp_${ago.recent}`, 'docs_tmp_1234567', 'docs_staging', `other_tmp_${ago.long}`];
    for (const name of [left, ...others]) algoliaStand.indexes.set(name, { settings: {}, synonyms: [], rules: [], objects: new Map() });
    const result = await uploadSearch(site.dist, uploadOptions({ fetch: algoliaStand.fetch }));
    assert.match(result.summary, new RegExp(`moved in at once, and deleted "${left}", left by an earlier upload, in `));
    assert.deepEqual([...algoliaStand.indexes.keys()].sort(), ['docs', ...others].sort());

    // A key without "listIndexes": the upload goes through, and a note says what the key needs.
    listing.refused = true;
    const unlisted = await uploadSearch(site.dist, uploadOptions({ fetch: algoliaStand.fetch }));
    assert.match(unlisted.summary, /moved in at once, in /);
    assert.deepEqual(unlisted.notes, [
      `Couldn't list the indexes to look for ones earlier uploads left, named "docs_tmp_" and a time: Algolia refused the key in PLAINNIB_TEST_UPLOAD_KEY (HTTP 403) for GET /1/indexes?page=0&hitsPerPage=100: Method not allowed with this API key. Check that it is the key that can write, and that it may do what the search guide lists. The key needs the ACL "listIndexes", as the search guide lists.`,
    ]);
  } finally {
    await algoliaStand.close();
  }
});

// ---- The write key -----------------------------------------------------------------------------

test('the key is read from the environment only, and checked without being shown', async () => {
  assert.equal(writeKeyFrom('KEY', { KEY: ' abc ' }), 'abc');
  assert.throws(() => writeKeyFrom(undefined, {}), /^Error: Give the name of the environment variable that holds the service's key that can write, with --key-env, such as MEILISEARCH_WRITE_KEY\.$/);
  assert.throws(() => writeKeyFrom('MEILI_KEY', {}), /^Error: MEILI_KEY is not set\. Put the service's key that can write in it/);
  // A key given in place of a name isn't repeated.
  for (const typed of ['a1b2c3d4e5f6a7b8c9d0', 'sk-live/abc==', 'abc def']) {
    assert.throws(() => writeKeyFrom(typed, {}), (error: Error) => !error.message.includes(typed) && /--key-env takes the|is not set/.test(error.message));
  }
  assert.throws(() => writeKeyFrom('KEY', { KEY: 'a b' }), /^Error: The value of KEY has a space, a line break or another character a key can't hold\.$/);

  const { dist } = await builtWith(meili('http://127.0.0.1:9'), SAMPLE);
  await assert.rejects(uploadSearch(dist, { keyEnv: 'KEY', env: { KEY: SEARCH_KEY } }), /^Error: The key in KEY is the same as "search\.service\.searchKey", which every page carries\./);
  const plain = await builtWith(undefined, SAMPLE);
  await assert.rejects(uploadSearch(plain.dist, { keyEnv: KEY_ENV, env: ENV }), /was built without "search": \{"service": …\} in plainnib\.json, so there is no service to upload to/);
  assert.equal(hider('a"b/c')('x a"b/c y a\\"b/c z a%22b%2Fc'), 'x [the key] y [the key] z [the key]');
});

test("--key-env reads only the environment's own variables, so a name every object answers to is just not set", async () => {
  for (const name of ['toString', 'constructor', '__proto__', 'hasOwnProperty', 'valueOf']) {
    for (const env of [{}, process.env, Object.create(null) as NodeJS.ProcessEnv]) {
      assert.throws(() => writeKeyFrom(name, env), /^Error: The variable named with --key-env is not set\. Put the service's key that can write in it, then run the upload again\./, name);
    }
  }
  // Set as a variable of its own, it is read as any other.
  assert.equal(writeKeyFrom('toString', { toString: 'abc' } as unknown as NodeJS.ProcessEnv), 'abc');
  const run = await runCli(['search', 'upload', join(tmp, 'nowhere'), '--key-env', 'toString'], {});
  assert.doesNotMatch(run.stderr, /is not a function/);
});

test('the key is hidden in every form a service may echo it in, and its words are cut short without header lines', () => {
  const key = 'k3y/Pa+ss=w"rd&<x>\'1Z';
  const hide = hider(key);
  const b64 = (text: string) => Buffer.from(text).toString('base64');
  const urlSafe = (text: string) => text.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const html = (text: string, each: (char: string) => string) => [...text].map(each).join('');
  const forms: Record<string, string> = {
    'as it is': key,
    JSON: JSON.stringify(key).slice(1, -1),
    'JSON with \\/': JSON.stringify(key).slice(1, -1).replace(/\//g, '\\/'),
    'JSON with \\u': html(key, (char) => (/[a-z0-9]/i.test(char) ? char : `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`)),
    'JSON with \\U capitals': html(key, (char) => (/[a-z0-9]/i.test(char) ? char : `\\u${char.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}`)),
    'percent-encoded, capitals': encodeURIComponent(key),
    'percent-encoded, small letters': encodeURIComponent(key).replace(/%[0-9A-F]{2}/g, (code) => code.toLowerCase()),
    'percent-encoded, every character': html(key, (char) => `%${char.charCodeAt(0).toString(16)}`),
    'form-encoded': new URLSearchParams({ key }).toString().slice(4),
    'HTML, named': key.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;'),
    'HTML, numbers': html(key, (char) => `&#${char.charCodeAt(0)};`),
    'HTML, hex numbers': html(key, (char) => `&#x${char.charCodeAt(0).toString(16).toUpperCase()};`),
    'HTML, &#39;': key.replace(/'/g, '&#39;').replace(/"/g, '&#34;').replace(/&(?!#)/g, '&#38;'),
    base64: b64(key),
    'base64 without padding': b64(key).replace(/=+$/, ''),
    'base64, URL-safe': urlSafe(b64(key)),
    'Basic header': `Basic ${b64(`user:${key}`)}`,
    'Basic header, no user': `Basic ${b64(`:${key}`)}`,
    'Bearer header, base64': `Bearer ${b64(key)}`,
    'base64, two bytes in': b64(`xy${key}`),
    hex: Buffer.from(key).toString('hex'),
    'hex, capitals': Buffer.from(key).toString('hex').toUpperCase(),
  };
  for (const [form, text] of Object.entries(forms)) {
    const shown = hide(`before ${text} after`);
    assert.doesNotMatch(shown, /k3y|Pa\+ss|rd&/, `${form}: ${shown}`);
    assert.ok(shown.includes('[the key]'), `${form}: ${shown}`);
    // What is left of an encoded key is too little to tell it: a few characters at each end, from bytes shared with what is around it.
    const left = shown.replace(/^before (?:Basic |Bearer )?/, '').replace(/ after$/, '').replace('[the key]', '');
    assert.ok(left.length <= 10, `${form}: ${shown}`);
  }
  assert.equal(hide('nothing to hide: k3y'), 'nothing to hide: k3y');

  // A service's words: header lines dropped, on one line, cut short.
  const api = new ServiceApi('Meilisearch', 'http://127.0.0.1:9', {}, fetch, hide, 'the key in KEY');
  assert.equal(api.shown(`Bad request\nAuthorization: Bearer ${key}\nX-Meili-Api-Key: ${b64(key)}\ncookie: a=b\r\nset-cookie: c=d\nTry again.`), 'Bad request Try again.');
  const long = api.shown('word '.repeat(100));
  assert.equal(long.length, 200);
  assert.ok(long.endsWith('…'));
  assert.equal(api.said({ data: { message: `${'x'.repeat(500)} ${key}` }, text: '' }).length, 200);
});

test('a dry run says what it would upload, without a key or the service', async () => {
  const { dist } = await builtWith(meili('http://127.0.0.1:9'));
  const { records } = await readSearchRecords(dist);
  let asked = false;
  const result = await uploadSearch(dist, {
    dryRun: true,
    env: {},
    fetch: (async () => {
      asked = true;
      throw new Error('asked');
    }) as typeof fetch,
  });
  assert.equal(asked, false);
  assert.equal(result.count, records.length);
  assert.match(
    result.summary,
    /^Would replace Meilisearch index "docs" at http:\/\/127\.0\.0\.1:9 with \d+ records: next en \d+, next vi \d+, 2\.0 en \d+, 2\.0 vi \d+, 1\.x en \d+, 1\.x vi \d+\. Searchable: title, heading, text\. Filterable: lang, version, section\.$/,
  );
});

/** Runs `plainnib` with the key in its environment, and collects what it prints. */
function runCli(args: string[], env: Record<string, string> = ENV): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, [CLI, ...args], { env: { ...process.env, ...env } });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => (stdout += chunk));
    child.stderr.on('data', (chunk: Buffer) => (stderr += chunk));
    child.on('error', fail);
    child.on('close', (code) => done({ code, stdout, stderr }));
  });
}

/** Every file in a folder, read. */
async function allFiles(dir: string): Promise<Buffer[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  return Promise.all(entries.filter((entry) => entry.isFile()).map((entry) => readFile(join(entry.parentPath, entry.name))));
}

test('the planted write key is nowhere: not in the site, the output or the errors, even when a service echoes it', async () => {
  // Each service echoes the key it was sent in an error.
  const echo: Intercept = (seen) => (/swap-indexes|\/aliases\/docs$|\/operation$/.test(seen.path) && seen.method !== 'GET' ? { status: 400, body: { message: `Refused the key ${seen.key} for ${seen.path}.`, code: 'invalid_swap_indexes' } } : undefined);
  const stands: StandIn[] = [];
  try {
    const ms = await meilisearchStandIn({ writeKey: WRITE_KEY, searchKey: SEARCH_KEY });
    const ts = await typesenseStandIn({ writeKey: WRITE_KEY, searchKey: SEARCH_KEY, intercept: echo });
    const al = await algoliaStandIn({ app: 'TESTAPP', writeKey: WRITE_KEY, searchKey: SEARCH_KEY, intercept: echo });
    stands.push(ms, ts, al);
    // The build runs with the key in its environment, as a deploy job would.
    process.env[KEY_ENV] = WRITE_KEY;
    let site;
    try {
      site = await builtWith(meili(ms.url));
    } finally {
      delete process.env[KEY_ENV];
    }
    for (const file of await allFiles(site.dist)) assert.equal(file.includes(WRITE_KEY), false, 'the built site has no write key');

    // From the command line: a good upload, then one the service refuses, echoing the key.
    const good = await runCli(['search', 'upload', site.dist, '--key-env', KEY_ENV]);
    assert.equal(good.code, 0, good.stderr);
    assert.match(good.stdout, /^Read \d+ records from .*\nMaking the index "docs-plainnib-\d+t\d+" for the new records…\n/);
    assert.match(good.stdout, /\nReplaced Meilisearch index "docs" at http:\/\/127\.0\.0\.1:\d+ with \d+ records, swapped in at once, in \d+\.\d s\.\n$/);
    const refusing = await meilisearchStandIn({ writeKey: WRITE_KEY, searchKey: SEARCH_KEY, intercept: (seen) => (seen.path === '/swap-indexes' ? { status: 400, body: { message: `Bad swap with Bearer ${seen.key}`, code: 'invalid_swap_indexes' } } : undefined) });
    stands.push(refusing);
    const refusedSite = await builtWith(meili(refusing.url), SAMPLE);
    const bad = await runCli(['search', 'upload', refusedSite.dist, '--key-env', KEY_ENV]);
    assert.equal(bad.code, 1);
    assert.match(bad.stderr, /^error: Meilisearch answered POST \/swap-indexes with HTTP 400: Bad swap with Bearer \[the key\]\. The index "docs" is as it was\.\n$/);
    const dry = await runCli(['search', 'upload', site.dist, '--dry-run'], {});
    assert.equal(dry.code, 0, dry.stderr);
    assert.match(dry.stdout, /^Would replace Meilisearch index "docs"/);
    const wrongKey = await runCli(['search', 'upload', site.dist, '--key-env', KEY_ENV], { [KEY_ENV]: `${WRITE_KEY}-old` });
    assert.match(wrongKey.stderr, /^error: Meilisearch refused the key in PLAINNIB_TEST_UPLOAD_KEY \(HTTP 403\) for POST \/indexes: The provided API key is invalid\. Check that it is the key that can write/);
    const typed = await runCli(['search', 'upload', site.dist, '--key-env', WRITE_KEY], {});
    assert.match(typed.stderr, /^error: The variable named with --key-env is not set\./);
    for (const run of [good, bad, dry, wrongKey, typed]) {
      assert.equal(`${run.stdout}${run.stderr}`.includes(WRITE_KEY), false, 'the command prints no key');
    }

    // Every service, through the function: the thrown messages and the lines said hold no key.
    for (const [stand, setting, extra] of [
      [ts, typesense(ts.url), {}],
      [al, algolia(), { fetch: (al as Awaited<ReturnType<typeof algoliaStandIn>>).fetch }],
    ] as const) {
      const built = await builtWith(setting, SAMPLE);
      const options = uploadOptions(extra);
      await assert.rejects(uploadSearch(built.dist, options), (error: Error) => {
        assert.match(error.message, /Refused the key \[the key\] for /);
        assert.equal(error.message.includes(WRITE_KEY), false);
        return true;
      });
      assert.equal(options.lines.join('\n').includes(WRITE_KEY), false);
      assert.ok(stand.seen.some((seen) => seen.key === WRITE_KEY), 'the key was sent, in a header');
    }
    for (const stand of stands) assert.equal(stand.seen.some((seen) => seen.path.includes(WRITE_KEY)), false, 'no address holds the key');
  } finally {
    for (const stand of stands) await stand.close();
  }
});

test('plainnib search gives plain errors from the command line', async () => {
  const cases: [string[], RegExp][] = [
    [['search'], /^error: Give what to do with search, as in plainnib search upload dist --key-env MEILISEARCH_WRITE_KEY\n$/],
    [['search', 'download'], /^error: Give what to do with search/],
    [['search', 'upload', join(tmp, 'nowhere')], /^error: .*nowhere is not a built site/],
    [['search', 'upload', 'a', 'b'], /^error: Unexpected arguments: b\n$/],
    [['build', '--key-env', 'X'], /^error: --key-env is for plainnib search upload\.\n$/],
    [['serve', '--dry-run'], /^error: --dry-run is for plainnib search upload\.\n$/],
  ];
  for (const [args, pattern] of cases) {
    const run = await runCli(args, {});
    assert.equal(run.code, 1, args.join(' '));
    assert.match(run.stderr, pattern, args.join(' '));
  }
  const help = await runCli(['--help'], {});
  assert.match(help.stdout, /plainnib search upload \[dist\] --key-env <VAR>/);
  assert.match(help.stdout, /--dry-run {6}For search upload/);
});

// ---- Custom search -----------------------------------------------------------------------------

test('allowOrigins: the docs site gets CORS headers and answers; other sites are still refused', async () => {
  const { dist } = await builtWith(undefined, SAMPLE);
  const handler = createDocsSearchHandler({ site: dist, allowOrigins: ['https://docs.example.com', 'http://localhost:4180/'] });
  const ask = (headers: Record<string, string>, method = 'GET') => handler.fetch(new Request('https://search.example.com/?q=install', { method, headers }));
  const allowed = await ask({ origin: 'https://docs.example.com', 'sec-fetch-site': 'cross-site' });
  assert.equal(allowed.status, 200);
  assert.equal(allowed.headers.get('access-control-allow-origin'), 'https://docs.example.com');
  assert.equal(allowed.headers.get('vary'), 'origin');
  assert.ok(((await allowed.json()) as { results: unknown[] }).results.length > 0);
  assert.equal((await ask({ origin: 'http://localhost:4180', 'sec-fetch-site': 'same-site' })).headers.get('access-control-allow-origin'), 'http://localhost:4180');
  // Errors carry the headers too, so the page can read them.
  const bad = await handler.fetch(new Request('https://search.example.com/?q=', { headers: { origin: 'https://docs.example.com', 'sec-fetch-site': 'cross-site' } }));
  assert.equal(bad.status, 400);
  assert.equal(bad.headers.get('access-control-allow-origin'), 'https://docs.example.com');
  // Another site, or a near miss.
  for (const origin of ['https://evil.example.com', 'https://docs.example.com.evil.com', 'http://docs.example.com', 'null']) {
    const refused = await ask({ origin, 'sec-fetch-site': 'cross-site' });
    assert.equal(refused.status, 403, origin);
    assert.equal(refused.headers.get('access-control-allow-origin'), null, origin);
    assert.equal(refused.headers.get('vary'), 'origin');
  }
  // The check a browser may make first.
  const preflight = await ask({ origin: 'https://docs.example.com', 'sec-fetch-site': 'cross-site', 'access-control-request-method': 'GET' }, 'OPTIONS');
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-origin'), 'https://docs.example.com');
  assert.equal(preflight.headers.get('access-control-allow-methods'), 'GET, HEAD');
  assert.equal((await ask({ origin: 'https://evil.example.com' }, 'OPTIONS')).status, 405);
  assert.equal((await ask({ origin: 'https://docs.example.com' }, 'POST')).status, 405);
  // Without the option, nothing changes: no CORS headers, and pages from other sites are refused.
  const own = createDocsSearchHandler({ site: dist });
  const plain = await own.fetch(new Request('https://search.example.com/?q=install', { headers: { origin: 'https://docs.example.com', 'sec-fetch-site': 'cross-site' } }));
  assert.equal(plain.status, 403);
  assert.equal(plain.headers.get('access-control-allow-origin'), null);
  assert.equal(plain.headers.get('vary'), null);
  // Origins are checked when the handler is made.
  for (const origin of ['https://docs.example.com/docs', 'docs.example.com', '*', 'ftp://docs.example.com', 'https://docs.example.com?x', 42]) {
    assert.throws(() => createDocsSearchHandler({ site: dist, allowOrigins: [origin as string] }), /^Error: allowOrigins has .*, which isn't an origin\. Give each docs site as a browser names it, its scheme and host only, such as "https:\/\/docs\.example\.com"\./);
  }
  assert.throws(() => createDocsSearchHandler({ site: dist, allowOrigins: ['*'] }), /"\*" isn't taken, so that other sites' pages still can't use the endpoint/);
  const upper = createDocsSearchHandler({ site: dist, allowOrigins: ['HTTPS://Docs.Example.com:443'] });
  const matched = await upper.fetch(new Request('https://s.example.com/?q=install', { headers: { origin: 'https://docs.example.com', 'sec-fetch-site': 'cross-site' } }));
  assert.equal(matched.headers.get('access-control-allow-origin'), 'https://docs.example.com');
});

test("an endpoint's answers are checked against the contract: plainnib's own handler passes", async () => {
  const { dist } = await builtWith(undefined, SAMPLE);
  const handler = createDocsSearchHandler({ site: dist, allowOrigins: ['https://docs.example.com'] });
  const through = (url: string, init: RequestInit) => handler.fetch(new Request(url, init));
  assert.deepEqual(await checkSearchEndpoint('https://search.example.com/docs', { fetch: through, query: 'page' }), []);
  assert.deepEqual(await checkSearchEndpoint('https://search.example.com/docs', { fetch: through, query: 'page', origin: 'https://docs.example.com' }), []);
  const others = await checkSearchEndpoint('https://search.example.com/docs', { fetch: through, query: 'page', origin: 'https://evil.example.com' });
  assert.ok(others.some((problem) => /doesn't allow pages from https:\/\/evil\.example\.com: it needs the header Access-Control-Allow-Origin/.test(problem)), others.join('\n'));

  // Over HTTP, as a site's own server would run it, on port 0.
  const server = createServer((req, res) => void handleNodeRequest(handler, req, res));
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const port = (server.address() as { port: number }).port;
  try {
    assert.deepEqual(await checkSearchEndpoint(`http://127.0.0.1:${port}/search`, { query: 'page', origin: 'https://docs.example.com' }), []);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((done) => server.close(() => done()));
  }

  // An endpoint that answers otherwise.
  const answering = (status: number, body: unknown, headers: Record<string, string> = { 'content-type': 'application/json' }) =>
    (async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers })) as (url: string, init: RequestInit) => Promise<Response>;
  const problems = await checkSearchEndpoint('https://s.example.com/', { fetch: answering(200, { hits: [] }) });
  assert.ok(problems.includes('?q=install: The answer must be a JSON object with "results", a list of results, such as {"results": []}.'), problems.join('\n'));
  const html = await checkSearchEndpoint('https://s.example.com/', { fetch: answering(200, '<html>', { 'content-type': 'text/html' }) });
  assert.ok(html.some((problem) => /the answer must be JSON, with Content-Type: application\/json, not "text\/html"/.test(problem)));
  assert.ok(html.some((problem) => /the answer isn't JSON/.test(problem)));
  const offline = await checkSearchEndpoint('https://s.example.com/', {
    fetch: async () => {
      throw new Error('connection refused');
    },
  });
  assert.ok(offline.every((problem) => /couldn't reach the endpoint: connection refused/.test(problem)));

  const hit = { path: 'a', anchor: '', section: 'guides', title: 'A', heading: '', url: '/a/', snippet: 'A page', terms: ['page'] };
  assert.deepEqual(checkSearchAnswer({ results: [hit], took: 3 }), [], 'other fields are allowed');
  assert.deepEqual(checkSearchAnswer({ results: [] }), []);
  assert.deepEqual(checkSearchAnswer({ results: [hit, hit, hit] }, 2), ['"results" has 3 results, but the search asked for at most 2 ("limit").']);
  assert.deepEqual(checkSearchAnswer({ results: [{ ...hit, title: 1, heading: undefined }] }), ['"results[0]" must have "title", "heading" as strings.']);
  const { path: _p, anchor: _a, section: _s, ...shown } = hit;
  assert.deepEqual(checkSearchAnswer({ results: [shown] }), [], 'path, anchor and section may be left out');
  assert.deepEqual(checkSearchAnswer({ results: [{ ...hit, section: 3 }] }), ['"results[0]" must have "section" as a string.']);
  for (const url of ['', 'https://evil.example.com/', '//evil.example.com/', 'guides/a/']) {
    assert.deepEqual(checkSearchAnswer({ results: [{ ...hit, url }] }), [`"results[0]".url must be a path on the docs site, starting with "/", such as "/guides/install/#setup", not ${JSON.stringify(url)}: the search dialog leads only to its own site's pages.`], url);
  }
  // A tab, a line break or a backslash, which a browser drops or reads as a slash: "/<tab>/evil.example" leads to "//evil.example".
  for (const url of ['/\t/evil.example/x', '/\n/evil.example/x', '/\r/evil.example/x', '/\\evil.example/', '/guides/\u0000x/', '/a\\b/']) {
    assert.deepEqual(
      checkSearchAnswer({ results: [{ ...hit, url }] }),
      [`"results[0]".url must be a path on the docs site, starting with "/", without tabs, line breaks or other control characters, or backslashes, which browsers read in ways that can lead to another site, such as "/guides/install/#setup", not ${JSON.stringify(url)}: the search dialog leads only to its own site's pages.`],
      JSON.stringify(url),
    );
  }
  for (const url of ['/guides/a/?x=//y#z', '/a%09b/', '/docs/a b/']) assert.deepEqual(checkSearchAnswer({ results: [{ ...hit, url }] }), [], url);
  assert.deepEqual(checkSearchAnswer({ results: [{ ...hit, terms: 'page' }] }), ['"results[0]".terms must be a list of the words that matched, as strings, such as ["install"]; it may be empty.']);
  assert.deepEqual(checkSearchAnswer({ results: ['x'] }), ['"results[0]" must be an object.']);
  assert.equal(checkSearchAnswer([]).length, 1);
  assert.equal(checkSearchAnswer(null).length, 1);
});

test('an endpoint is checked for what the search guide asks, and nothing more: a search without "q" is never sent', async () => {
  // As the guide's "Your own search address" asks: status 200, JSON, at most "limit" results, and
  // with "section" only results in that tab. What it answers without "q" isn't asked.
  const asked: string[] = [];
  const hit = { title: 'Install', heading: '', url: '/guides/install/', snippet: 'Install it.', terms: ['install'], section: 'guides' };
  const following = async (url: string) => {
    asked.push(url);
    const query = new URL(url).searchParams;
    const results = query.get('q') ? [hit].filter((each) => !query.get('section') || each.section === query.get('section')) : [];
    return new Response(JSON.stringify({ results }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  assert.deepEqual(await checkSearchEndpoint('https://s.example.com/search', { fetch: following }), []);
  assert.ok(asked.length > 0 && asked.every((url) => new URL(url).searchParams.has('q')), asked.join('\n'));
  // One that ignores "section" is still told so.
  const ignoring = async () => new Response(JSON.stringify({ results: [hit, { ...hit, section: 'other' }] }), { status: 200, headers: { 'content-type': 'application/json' } });
  assert.deepEqual(await checkSearchEndpoint('https://s.example.com/search', { fetch: ignoring }), ['?section=guides: 1 of the results are in other sections, but only results in "guides" were asked for.']);
});

// ---- Agents ------------------------------------------------------------------------------------

test("agents' search is the same with a service set: the MCP tools and the endpoint use the site's own index", async () => {
  const withService = await buildSite(await contentWith({ server: true, ...meili('https://ms.example.com') }));
  const without = await buildSite(await contentWith({ server: true }));
  for (const path of [...without.files.keys()].filter((each) => /search(\.vi)?\.json$/.test(each))) {
    assert.equal(text(withService, path), text(without, path), path);
  }
  const call = async (build: SiteBuild, name: string, args: object) => {
    const mcp = createDocsMcpHandler({ site: buildSource(build) });
    try {
      const response = await mcp.fetch(
        new Request('http://localhost/mcp', {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
        }),
      );
      const body = await response.text();
      const message = JSON.parse(body.startsWith('{') ? body : (/^data: (.*)$/m.exec(body)?.[1] ?? 'null')) as { result?: { content: { text: string }[] } };
      return message.result?.content[0]?.text ?? '';
    } finally {
      await mcp.close();
    }
  };
  for (const args of [{ query: 'install' }, { query: 'install', version: '1.x' }, { query: 'cài đặt', language: 'vi' }]) {
    const answer = await call(withService, 'search_docs', args);
    assert.ok(answer.length > 0);
    assert.equal(answer, await call(without, 'search_docs', args), JSON.stringify(args));
  }
  for (const query of ['?q=install', '?q=install&version=1.x', '?q=install&lang=vi']) {
    const answers = await Promise.all(
      [withService, without].map(async (build) => (await createDocsSearchHandler({ site: buildSource(build) }).fetch(new Request(`http://localhost/_plainnib/search${query}`))).text()),
    );
    assert.equal(answers[0], answers[1], query);
  }
});

