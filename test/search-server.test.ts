import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { buildSite, writeSite } from '../src/build.ts';
import { loadConfig } from '../src/config.ts';
import { buildSource, folderSource, type DocsSource } from '../src/mcp/source.ts';
import { loadSearchFile, MAX_QUERY, MAX_TERMS, OLD_SEARCH_FILE, SHOWN_RESULTS, type SearchFile } from '../src/search/index.ts';
import { createDocsSearchHandler, type DocsSearchHandler } from '../src/search/server.ts';
import { startDev } from '../src/server/dev.ts';
import { startServe } from '../src/server/serve.ts';
import { APP_JS, browser, browserIndex as loadBrowserIndex, type Shown } from './browser-search.ts';
import { liveReload } from './dev-reload.ts';
import { within } from './time.ts';

/** The only port these tests start servers on; `listen` moves up from it if it is taken. */
const PORT = 4181;

let tmp: string;
/** The small site's content, and its builds with the setting on and off. */
let content: string;
let distOn: string;
let distOff: string;

const PAGES: Record<string, string> = {
  'index.md': '# Home\n\nWelcome to the search test. Install the tool, then configure it.',
  'guides/install.md':
    '# Install\n\nInstall the package with npm.\n\n## Requirements\n\nNode 24 or later is needed to install it.\n\n## Upgrade\n\nTo upgrade, install the latest version.',
  'guides/configure.md':
    '# Configure\n\nConfigure the site in plainnib.json.\n\n## Search\n\nTurn on the search server to answer searches on the server.\n\n## Theme\n\nPick an accent colour for the theme.',
  'reference/cli.md':
    '# Command line\n\nThe build command builds the site.\n\n## serve\n\nThe serve command serves a built site and answers search.\n\n## dev\n\nThe dev command rebuilds on every save.',
  'reference/settings.md':
    '# Settings reference\n\nEvery setting in plainnib.json.\n\n## search.server\n\nWhen true, pages ask the server to search.',
};
// Enough matches for one word that the browser's ten and the endpoint's limit both cut the list.
for (let i = 0; i < 15; i++) {
  PAGES[`guides/widget-${i}.md`] = `# Widget ${i}\n\nThe widget number ${i} ${'and its gadget '.repeat(i)}does one thing.`;
}

async function writeContent(dir: string, config: object, pages: Record<string, string>): Promise<void> {
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'plainnib.json'), JSON.stringify(config));
  for (const [path, text] of Object.entries(pages)) {
    await mkdir(join(dir, path, '..'), { recursive: true });
    await writeFile(join(dir, path), text);
  }
}

before(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'plainnib-search-'));
  content = join(tmp, 'content');
  await writeContent(content, { title: 'Search test', url: 'https://example.com/docs/', search: { server: true } }, PAGES);
  distOn = join(tmp, 'dist-on');
  await writeSite(await buildSite(content), distOn);
  const plain = join(tmp, 'content-off');
  await writeContent(plain, { title: 'Search test', url: 'https://example.com/docs/' }, PAGES);
  distOff = join(tmp, 'dist-off');
  await writeSite(await buildSite(plain), distOff);
});
after(async () => {
  await rm(tmp, { recursive: true, force: true });
});

const ask = (handler: DocsSearchHandler, query: string, init?: RequestInit) =>
  handler.fetch(new Request(`http://localhost/docs/_plainnib/search${query}`, init));

/** What a reader sees of each result: the fields the browser shows. */
const shown = (hits: Shown[]): Shown[] =>
  hits.map(({ title, heading, url, snippet, terms }) => ({ title, heading, url, snippet, terms }));

async function results(response: Response): Promise<Shown[]> {
  assert.equal(response.status, 200);
  const body = (await response.json()) as { results: Shown[] };
  assert.ok(Array.isArray(body.results));
  return body.results;
}

/** Loads a built site's index as the browser does. */
async function browserIndex(dist: string): Promise<unknown> {
  return loadBrowserIndex(JSON.parse(await readFile(join(dist, '_plainnib', 'search.json'), 'utf8')) as SearchFile);
}

test('the search setting is off by default, and takes {"server": true} or false', async () => {
  const dir = join(tmp, 'config');
  await mkdir(dir, { recursive: true });
  const read = async (search: unknown) => {
    await writeFile(join(dir, 'plainnib.json'), JSON.stringify(search === undefined ? {} : { search }));
    return loadConfig(dir);
  };
  assert.deepEqual((await read(undefined)).search, { server: false });
  assert.deepEqual((await read({})).search, { server: false });
  assert.deepEqual((await read({ server: true })).search, { server: true });
  assert.deepEqual((await read({ server: false })).search, { server: false });
  await assert.rejects(read({ server: 'yes' }), /"search\.server" must be true, false, or the full https:\/\/ address of a search endpoint/);
  await assert.rejects(read({ server: true, port: 1 }), /"search" has "port", which isn't one of its settings: "server", "service"/);
  await assert.rejects(read(true), /"search" must be an object, such as \{"server": true\}/);
  await assert.rejects(read([]), /"search" must be an object/);
});

test('pages built with the setting say so on <html>; without it, nothing changes', async () => {
  const on = await readFile(join(distOn, 'guides', 'install', 'index.html'), 'utf8');
  const off = await readFile(join(distOff, 'guides', 'install', 'index.html'), 'utf8');
  assert.match(on, /<html lang="en" data-base="\/docs\/" data-search-server>/);
  assert.match(await readFile(join(distOn, '404.html'), 'utf8'), /<html [^>]*data-search-server>/);
  assert.doesNotMatch(off, /data-search-server/);
  assert.equal(on.replace(' data-search-server', ''), off, 'the setting changes nothing else in the page');
  // The index file is always built.
  assert.deepEqual(await readFile(join(distOn, '_plainnib', 'search.json')), await readFile(join(distOff, '_plainnib', 'search.json')));
  // pages.json tells `serve` to answer the endpoint.
  const pagesOf = async (dist: string) => JSON.parse(await readFile(join(dist, '_plainnib', 'pages.json'), 'utf8')) as Record<string, unknown>;
  assert.equal((await pagesOf(distOn)).searchServer, true);
  assert.equal('searchServer' in (await pagesOf(distOff)), false);
});

test('a built folder: JSON results, best first, with no CORS headers and no caching', async () => {
  const handler = createDocsSearchHandler({ site: distOn });
  const response = await ask(handler, '?q=install');
  assert.equal(response.headers.get('content-type'), 'application/json; charset=utf-8');
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('access-control-allow-origin'), null);
  const body = (await response.json()) as { results: Record<string, unknown>[] };
  assert.equal(body.results[0]?.path, 'guides/install');
  assert.deepEqual(Object.keys(body.results[0] ?? {}), ['path', 'anchor', 'section', 'title', 'heading', 'url', 'snippet', 'terms']);
  assert.equal(body.results[0]?.section, 'guides');
  assert.ok(String(body.results[0]?.url).startsWith('/docs/guides/install/'));
  assert.ok(body.results.some((hit) => hit.path === ''), 'the home page mentions it too');
});

test('a DocsSource, a content folder and a site address each answer the same', async () => {
  const expected = await results(await ask(createDocsSearchHandler({ site: distOn }), '?q=serve+search'));
  assert.ok(expected.length > 0);
  const fromSource = createDocsSearchHandler({ site: folderSource(distOn) });
  assert.deepEqual(await results(await ask(fromSource, '?q=serve+search')), expected);
  const fromBuild = createDocsSearchHandler({ site: buildSource(await buildSite(content)) });
  assert.deepEqual(await results(await ask(fromBuild, '?q=serve+search')), expected);
  // A content folder is built in memory first, as the MCP handler does.
  const fromContent = createDocsSearchHandler({ site: content });
  assert.deepEqual(await results(await ask(fromContent, '?q=serve+search')), expected);

  const server = await startServe(distOn, { port: PORT, host: '127.0.0.1', log: () => {} });
  try {
    const fromUrl = createDocsSearchHandler({ site: server.url });
    assert.deepEqual(await results(await ask(fromUrl, '?q=serve+search')), expected);
  } finally {
    await server.close();
  }

  // A site that can't be read, and one built before sections, answer in plain words.
  const broken: DocsSource = { label: 'broken', load: () => Promise.reject(new Error('/secret/path is missing')) };
  const failed = await ask(createDocsSearchHandler({ site: broken }), '?q=install');
  assert.equal(failed.status, 500);
  const error = ((await failed.json()) as { error: string }).error;
  assert.match(error, /search index couldn't be loaded/);
  assert.doesNotMatch(error, /secret/, 'no details from the server reach the reader');
  const docs = await folderSource(distOn).load();
  const oldFile = JSON.parse(await readFile(join(distOn, '_plainnib', 'search.json'), 'utf8')) as SearchFile;
  const old: DocsSource = { label: 'old', load: async () => ({ ...docs, search: loadSearchFile({ ...oldFile, version: 1 }) }) };
  const oldSite = createDocsSearchHandler({ site: old });
  assert.equal((await ask(oldSite, '?q=install')).status, 200);
  const sectioned = await ask(oldSite, '?q=install&section=guides');
  assert.equal(sectioned.status, 500);
  assert.deepEqual(await sectioned.json(), { error: OLD_SEARCH_FILE });
});

test('q, limit and section are checked, with errors in plain words', async () => {
  const handler = createDocsSearchHandler({ site: distOn });
  const refused = async (query: string, pattern: RegExp) => {
    const response = await ask(handler, query);
    assert.equal(response.status, 400, query);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const body = (await response.json()) as { error: string };
    assert.deepEqual(Object.keys(body), ['error']);
    assert.match(body.error, pattern, query);
  };
  await refused('', /Give "q", the words to search for/);
  await refused('?q=', /Give "q"/);
  await refused('?q=%20%20', /Give "q"/);
  await refused(`?q=${'a'.repeat(MAX_QUERY + 1)}`, /"q" is 201 characters long; search for at most 200/);
  await refused('?q=install&q=again', /Give "q" once/);
  await refused('?q=install&limit=0', /"limit" must be a whole number from 1 to 20, not "0"/);
  await refused('?q=install&limit=21', /not "21"/);
  await refused('?q=install&limit=abc', /not "abc"/);
  await refused('?q=install&limit=2.5', /not "2.5"/);
  await refused('?q=install&limit=-1', /not "-1"/);
  await refused('?q=install&limit=', /not ""/);
  await refused('?q=install&limit=1&limit=2', /Give "limit" once/);
  await refused(`?q=install&section=${'x'.repeat(MAX_QUERY + 1)}`, /"section" is the name of a top-level folder/);

  assert.equal((await results(await ask(handler, `?q=${'a'.repeat(MAX_QUERY)}`))).length, 0, '200 characters are fine');
  assert.equal((await results(await ask(handler, '?q=widget'))).length, SHOWN_RESULTS, 'the default is what the browser shows');
  assert.equal((await results(await ask(handler, '?q=widget&limit=1'))).length, 1);
  assert.equal((await results(await ask(handler, '?q=widget&limit=20'))).length, 15);
  // The section filter runs inside the search, so the limit counts only results in the section.
  const inReference = await results(await ask(handler, '?q=search&section=reference&limit=20'));
  assert.ok(inReference.length > 0 && inReference.every((hit) => hit.url.startsWith('/docs/reference/')));
  assert.ok((await results(await ask(handler, '?q=search&section='))).some((hit) => hit.url.startsWith('/docs/guides/')), 'an empty section searches them all');
  assert.deepEqual(await results(await ask(handler, '?q=search&section=nowhere')), []);
  assert.equal((await results(await ask(handler, '?q=install&other=1'))).length > 0, true, 'other parameters are left alone');
});

test('only GET and HEAD are answered', async () => {
  const handler = createDocsSearchHandler({ site: distOn });
  for (const method of ['POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS']) {
    const response = await ask(handler, '?q=install', { method });
    assert.equal(response.status, 405, method);
    assert.equal(response.headers.get('allow'), 'GET, HEAD');
    assert.match(((await response.json()) as { error: string }).error, /GET and HEAD requests only/);
  }
  const head = await ask(handler, '?q=install', { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get('content-type'), 'application/json; charset=utf-8');
  assert.equal(await head.text(), '');
  assert.equal((await ask(handler, '', { method: 'HEAD' })).status, 400);
});

test("other sites' pages can't call it from a reader's browser", async () => {
  const handler = createDocsSearchHandler({ site: distOn });
  const from = (site: string) => ask(handler, '?q=install', { headers: { 'sec-fetch-site': site } });
  const refused = await from('cross-site');
  assert.equal(refused.status, 403);
  assert.equal(refused.headers.get('access-control-allow-origin'), null);
  assert.match(((await refused.json()) as { error: string }).error, /this site's own pages only/);
  assert.equal((await ask(handler, '?q=install', { method: 'POST', headers: { 'sec-fetch-site': 'cross-site' } })).status, 403);
  for (const site of ['same-origin', 'same-site', 'none']) assert.equal((await from(site)).status, 200, site);
});

test("the browser's search and the endpoint give the same results", async () => {
  const source = readFileSync(APP_JS, 'utf8');
  assert.equal(Number(/^const SHOWN = (\d+);$/m.exec(source)?.[1]), SHOWN_RESULTS, 'the endpoint shows as many as the browser');
  assert.equal(Number(/^const MAX_QUERY = (\d+);$/m.exec(source)?.[1]), MAX_QUERY);
    const { searchHere, isHitList } = browser();
  const index = await browserIndex(distOn);
  const handler = createDocsSearchHandler({ site: distOn });
  const queries: [string, string][] = [
    ['install', ''],
    ['Install', ''],
    ['install npm', ''], // every word matches one section
    ['install zzzz', ''], // no section has both, so any word may match
    ['conf', ''], // a prefix
    ['i', ''], // one letter, the start of a word still being typed
    ['install n', ''],
    ['n install', ''], // one letter before the last is a word of its own
    ['confgure', ''], // a typo
    ['widget', ''], // more matches than are shown
    ['widget gadget', ''],
    ['search', 'reference'],
    ['search', 'guides'],
    ['search server', 'reference'],
    ['install', 'reference'],
    ['plainnib.json', ''],
    ['search.server', ''],
    ['"serve" command?', ''],
    ['nothing matches this', ''],
    // Past 20 words, the rest are left out.
    [`${'zz '.repeat(20)}install`, ''],
  ];
  for (const [query, section] of queries) {
    const params = new URLSearchParams({ q: query });
    if (section) params.set('section', section);
    const server = shown(await results(await ask(handler, `?${params}`)));
    assert.deepEqual(server, searchHere(index, query, section, SHOWN_RESULTS), `${query} in ${section || 'every section'}`);
  }
  // Some of them do find something.
  assert.equal(searchHere(index, 'widget', '', SHOWN_RESULTS).length, SHOWN_RESULTS);
  assert.ok(searchHere(index, 'install zzzz', '', SHOWN_RESULTS).length > 0);

  // The browser takes the endpoint's answers, and falls back to the index for anything else.
  const answer = (await (await ask(handler, '?q=widget')).json()) as { results: unknown[] };
  const home = new URL('https://example.com/docs/');
  assert.ok(isHitList(answer.results, home));
  assert.ok(isHitList([], home));
  const hit = answer.results[0] as Shown;
  for (const wrong of [undefined, null, {}, 'results', [null], [{ ...hit, title: 1 }], [{ ...hit, terms: 'widget' }]]) {
    assert.equal(isHitList(wrong, home), false, JSON.stringify(wrong));
  }
  for (const url of ['https://elsewhere.example/', '//elsewhere.example/', '/\\elsewhere.example/', 'javascript:alert(1)', 'page/']) {
    assert.equal(isHitList([{ ...hit, url }], home), false, url);
  }
  // Tabs, line breaks, other control characters and backslashes, which browsers drop or read as
  // slashes, never pass, wherever they are; nor does a path that leaves the site's base.
  for (const url of ['/\t/evil.example/x', '/\n/evil.example/x', '/\r/evil.example/x', '/\u0000/evil.example/', '/docs/x\u007f', '/docs/a\\b/', '/other/page/', '/docs/../admin/', '/docs']) {
    assert.equal(isHitList([{ ...hit, url }], home), false, JSON.stringify(url));
  }
  // As a browser reads them, the first of those lead to another site.
  assert.equal(new URL('/\t/evil.example/x', home).href, 'https://evil.example/x');
  for (const url of ['/docs/guides/install/#setup', '/docs/a%20b/', '/docs/', '/docs/guides/?q=a/b']) assert.ok(isHitList([{ ...hit, url }], home), url);
  assert.equal(isHitList([hit], new URL('https://example.com/elsewhere/')), false, 'a site under another base refuses it');
});

test('serve answers the endpoint with the setting on, and 404 without it', async () => {
  const on = await startServe(distOn, { port: PORT, host: '127.0.0.1', log: () => {} });
  try {
    assert.equal(on.searchUrl, `${on.url}_plainnib/search`);
    const response = await fetch(`${on.url}_plainnib/search?q=install&limit=3`);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const hits = await results(response);
    assert.equal(hits.length, 3);
    assert.equal(hits[0]?.title, 'Install');
    assert.equal((await fetch(`${on.url}_plainnib/search?q=install`, { headers: { 'sec-fetch-site': 'cross-site' } })).status, 403);
    assert.equal((await fetch(`${on.url}_plainnib/search?q=install`, { method: 'POST' })).status, 405);
    assert.equal((await fetch(`${on.url}_plainnib/search?limit=50`)).status, 400);
    const head = await fetch(`${on.url}_plainnib/search?q=install`, { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.equal(await head.text(), '');
    assert.equal((await fetch(`${on.url}_plainnib/search.json`)).status, 200, 'the index file is still there');
  } finally {
    await on.close();
  }
  const off = await startServe(distOff, { port: PORT, host: '127.0.0.1', log: () => {} });
  try {
    assert.equal(off.searchUrl, undefined);
    assert.equal((await fetch(`${off.url}_plainnib/search?q=install`)).status, 404);
  } finally {
    await off.close();
  }
});

test('dev answers the endpoint from the latest build', async () => {
  const dir = join(tmp, 'dev');
  await writeContent(dir, { title: 'Dev', search: { server: true } }, { 'index.md': '# First\n\nThe alpha page.' });
  const dev = await startDev(dir, { port: PORT, host: '127.0.0.1', log: () => {} });
  const search = async (query: string) => fetch(`${dev.url}_plainnib/search?q=${query}`);
  try {
    assert.equal((await results(await search('alpha')))[0]?.title, 'First');
    const live = await liveReload(dev.url);
    await live.after(
      () => writeFile(join(dir, 'index.md'), '# Second\n\nThe bravo page.'),
      async () => (await results(await search('bravo')))[0]?.title === 'Second',
    );
    assert.deepEqual(await results(await search('alpha')), []);
    // Turned off, the endpoint is gone after the next build.
    await live.after(
      () => writeFile(join(dir, 'plainnib.json'), JSON.stringify({ title: 'Dev' })),
      async () => (await search('bravo')).status === 404,
    );
    await live.close();
  } finally {
    await dev.close();
  }
});

test('a 1,000-page site answers each search in under 100 ms, through the handler and through serve', async (t) => {
  // The pages read like real ones: everyday words, the docs' own words, then a long tail of rarer
  // words made from syllables, each used about 1/n as often as the most used, as words in real text are.
  const EVERYDAY = (
    'the a to of and in is for it you that this be with on can as are or by an if your from not will ' +
    'when use at each one all its has have more which then also only new any how see so but do no set'
  ).split(' ');
  const DOCS = (
    'install configure deploy server client token cache route page index search build folder setting option ' +
    'value error warning request response header body query section heading table list image link theme colour ' +
    'layout sidebar footer banner feed release version update history change author commit branch remote origin ' +
    'network timeout retry limit queue worker task job schedule event message channel stream buffer file path ' +
    'module package script style asset font icon button form field input output select filter sort order group ' +
    'key secret account user role permission policy rule check test debug log trace metric alert monitor report'
  ).split(' ');
  let seed = 7;
  /** A number from 0 to 1, the same ones on every run. */
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const pick = (list: string[]) => list[Math.floor(random() * list.length)] ?? '';
  const ONSETS = ['', 'b', 'c', 'd', 'f', 'g', 'h', 'l', 'm', 'n', 'p', 'r', 's', 't', 'v', 'w', 'br', 'ch', 'cl', 'cr', 'dr', 'fl', 'gr', 'pl', 'pr', 'sh', 'sp', 'st', 'str', 'th', 'tr'];
  const VOWELS = ['a', 'e', 'i', 'o', 'u', 'ai', 'ea', 'ee', 'io', 'ou'];
  const CODAS = ['', 'n', 'r', 's', 't', 'l', 'm', 'nd', 'nt', 'st', 'ng', 'ck', 'x'];
  const vocabulary = new Set([...EVERYDAY, ...DOCS]);
  while (vocabulary.size < 2000) {
    vocabulary.add(Array.from({ length: 2 + Math.floor(random() * 2) }, () => pick(ONSETS) + pick(VOWELS) + pick(CODAS)).join(''));
  }
  const VOCABULARY = [...vocabulary];
  // How far along the list each word reaches, for picking the nth word about 1/n as often as the first.
  const reach: number[] = [];
  let total = 0;
  for (let n = 1; n <= VOCABULARY.length; n++) reach.push((total += 1 / n));
  const word = () => {
    const at = random() * total;
    let low = 0;
    let high = reach.length - 1;
    while (low < high) {
      const middle = (low + high) >> 1;
      if ((reach[middle] ?? 0) < at) low = middle + 1;
      else high = middle;
    }
    return VOCABULARY[low] ?? '';
  };
  const words = (count: number) => Array.from({ length: count }, word).join(' ');
  const big = join(tmp, 'big');
  const pages: Record<string, string> = { 'index.md': '# Home\n\nA generated site of a thousand pages.' };
  for (let folder = 0; folder < 10; folder++) {
    for (let page = 0; page < 100; page++) {
      const parts = [`# Topic ${folder}-${page} ${word()}`, '', `${words(40)} marker${folder * 100 + page}.`];
      for (let heading = 0; heading < 5; heading++) parts.push('', `## ${word()} ${word()} ${heading}`, '', words(80), '', words(60), '', words(40));
      pages[`area-${folder}/page-${page}.md`] = parts.join('\n');
    }
  }
  await writeContent(big, { title: 'Big', search: { server: true } }, pages);
  const dist = join(tmp, 'big-dist');
  const started = performance.now();
  const build = await buildSite(big);
  assert.equal(build.pages.length, 1001);
  await writeSite(build, dist);
  t.diagnostic(`built 1,001 pages in ${Math.round(performance.now() - started)} ms`);

  const queries = [
    'install',
    'configure deploy',
    'conf',
    'confgure',
    'marker517',
    'nothing like this zzz',
    'retry the request when the network times out',
    'how do I configure the server cache and retry a request when the network times out after a deploy',
    'role permission policy',
    // Each one-letter word starts many words of the index, so only the last one is looked for as a
    // start; and only the first 20 words are looked for.
    'a b c d e f g h i j k l m n o p q r s t u v w x y z a b c d e f g h i j k l m n o p q r s t u v w x y z',
    'a.b.c.d.e.f.g.h.i.j.k.l.m.n.o.p.q.r.s.t.u.v.w.x.y.z.a.b.c.d.e.f.g.h.i.j.k.l.m.n.o.p.q.r.s.t.u.v.w.x.y.z',
    // Twenty one-letter words: the letters most English words start with.
    't a s c p i o w b d f m r e h l n u g v',
  ].map((q) => new URLSearchParams({ q }).toString());
  queries.push('q=queue+worker&section=area-3', 'q=search&limit=20');

  /**
   * Times each query once warm, and checks each answered in under 100 ms: the best of three runs,
   * so other tests running at the same time can't make one search look slow.
   */
  const time = async (label: string, run: (query: string) => Promise<Response>) => {
    for (const query of queries) await results(await run(query));
    let slowest = 0;
    for (const query of queries) {
      let took = Infinity;
      let hits: Shown[] = [];
      for (let attempt = 0; attempt < 3; attempt++) {
        const start = performance.now();
        hits = await results(await run(query));
        took = Math.min(took, performance.now() - start);
      }
      slowest = Math.max(slowest, took);
      assert.ok(took < within(100), `${label}: ${query} took ${Math.round(took)} ms`);
      if (query.startsWith('q=marker517')) assert.equal(hits[0]?.url, '/area-5/page-17/', 'the right page comes first');
    }
    t.diagnostic(`${label}: slowest of ${queries.length} searches took ${slowest.toFixed(1)} ms`);
  };

  const handler = createDocsSearchHandler({ site: dist });
  await time('createDocsSearchHandler', (query) => ask(handler, `?${query}`));
  const server = await startServe(dist, { port: PORT, host: '127.0.0.1', log: () => {} });
  try {
    await time('serve', (query) => fetch(`${server.url}_plainnib/search?${query}`));
  } finally {
    await server.close();
  }

  // The browser gives the same results on a large site too.
  const { searchHere } = browser();
  const index = await browserIndex(dist);
  for (const query of queries) {
    const params = new URLSearchParams(query);
    const limit = Number(params.get('limit') ?? SHOWN_RESULTS);
    const expected = searchHere(index, params.get('q') ?? '', params.get('section') ?? '', limit);
    assert.deepEqual(shown(await results(await ask(handler, `?${query}`))), expected, query);
  }
});

test('a search looks for its first 20 terms only, in words split as MiniSearch splits them', async () => {
  const { queryWords } = await import('../src/search/index.ts');
  assert.deepEqual(queryWords('install npm'), [['install'], ['npm']]);
  assert.deepEqual(queryWords('  "Serve" command? '), [['serve'], ['command']]);
  const many = Array.from({ length: 25 }, (_, i) => `w${i}`);
  assert.deepEqual(queryWords(many.join(' ')), many.slice(0, MAX_TERMS).map((word) => [word]));
  assert.deepEqual(queryWords(many.join('.')), many.slice(0, MAX_TERMS).map((word) => [word]));
  // Text written without spaces counts each of its pairs of characters.
  assert.deepEqual(queryWords('node インストール'), [['node'], ['イン', 'ンス', 'スト', 'トー', 'ール']]);
  const long = 'あいうえおかきくけこさしすせそたちつてとなにぬねの';
  const pairs = [...long].slice(1).map((letter, i) => `${long[i]}${letter}`);
  assert.deepEqual(queryWords(`node ${long}`), [['node'], pairs.slice(0, MAX_TERMS - 1)]);
});

test('a one-letter word matches the start of longer words only as the last word, the one being typed', async () => {
  const { startsWords } = await import('../src/search/index.ts');
  assert.deepEqual(['n', 'install', 'n'].map((word, i, words) => startsWords(word, i, words)), [false, true, true]);
  assert.equal(startsWords('in', 0, ['in', 'npm']), true);
  const handler = createDocsSearchHandler({ site: distOn });
  const typing = await results(await ask(handler, '?q=install+n'));
  assert.ok(typing.some((hit) => hit.terms.includes('npm')), 'the last word, still being typed, finds "npm"');
  const before = await results(await ask(handler, '?q=n+install'));
  assert.ok(before.length > 0);
  assert.ok(before.every((hit) => !hit.terms.includes('npm')), 'a one-letter word before the last is a word of its own');
});
