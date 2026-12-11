// Docs versions, part two: search in the browser and through the endpoint, the llms files and the
// Markdown copies, and the agents' tools, each in one version at a time. On the versions fixture:
// the current docs as `next`, 2.0 the default, 1.x, and 0.9 on a site of its own, in English and
// Vietnamese. WebMCP's tools, beside the MCP server's, are in webmcp.test.ts.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildSite, writeSite, type SiteBuild } from '../src/build.ts';
import { MarkdownRenderer } from '../src/markdown/render.ts';
import { createDocsMcpHandler, type DocsMcpHandler } from '../src/mcp/http.ts';
import { buildSource, urlSource } from '../src/mcp/source.ts';
import { searchFilePath, SHOWN_RESULTS, type SearchDoc, type SearchFile } from '../src/search/index.ts';
import { createDocsSearchHandler, type DocsSearchHandler } from '../src/search/server.ts';
import { startDev } from '../src/server/dev.ts';
import { folderFiles, listen, serveStatic } from '../src/server/static.ts';
import { APP_JS, browser, browserIndex, functionText, type Shown } from './browser-search.ts';

const FIXTURE = fileURLToPath(new URL('./fixtures/versions', import.meta.url));
/** The only port these tests start a server on; `listen` moves up from it if it is taken. */
const PORT = 4181;

let scratch: string;
let site: SiteBuild;
/** The fixture's build, written out, as `plainnib build` writes it. */
let dist: string;
let mcp: DocsMcpHandler;
let search: DocsSearchHandler;
const renderer = new MarkdownRenderer();

before(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'plainnib-versions-search-'));
  site = await buildSite(FIXTURE, { renderer });
  dist = join(scratch, 'dist');
  await writeSite(site, dist);
  mcp = createDocsMcpHandler({ site: dist });
  search = createDocsSearchHandler({ site: dist });
});
after(async () => {
  await mcp?.close();
  await renderer.dispose();
  await rm(scratch, { recursive: true, force: true });
});

const text = (build: SiteBuild, path: string) => {
  const data = build.files.get(path)?.data;
  assert.ok(data !== undefined, `the build has ${path}`);
  return typeof data === 'string' ? data : Buffer.from(data).toString('utf8');
};
const indexOf = (build: SiteBuild, path: string) => JSON.parse(text(build, path)) as SearchFile;
const pathsIn = (file: SearchFile) => [...new Set(Object.values(file.index.storedFields).map((fields) => String((fields as SearchDoc).path)))].sort();
const urls = (hits: Shown[]) => [...new Set(hits.map((hit) => hit.url.replace(/#.*$/, '')))];

/** Writes a content folder in a folder of its own. */
async function writeContent(files: Record<string, string>, config: Record<string, unknown>): Promise<string> {
  const folder = await mkdtemp(join(scratch, 'site-'));
  for (const [path, data] of Object.entries({ 'plainnib.json': JSON.stringify({ title: 'Docs', ...config }), ...files })) {
    await mkdir(dirname(join(folder, path)), { recursive: true });
    await writeFile(join(folder, path), data);
  }
  return folder;
}

/** Asks the search endpoint, as the browser does. */
async function endpoint(handler: DocsSearchHandler, query: Record<string, string>): Promise<{ status: number; body: { results?: Shown[]; error?: string } }> {
  const response = await handler.fetch(new Request(`http://localhost/docs/_plainnib/search?${new URLSearchParams(query)}`));
  return { status: response.status, body: (await response.json()) as { results?: Shown[]; error?: string } };
}

let nextId = 1;
/** Sends one JSON-RPC request to the MCP server, as a stateless HTTP client does. */
async function rpc(handler: DocsMcpHandler, method: string, params: object): Promise<Record<string, unknown>> {
  const response = await handler.fetch(
    new Request('http://localhost/mcp', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18' },
      body: JSON.stringify({ jsonrpc: '2.0', id: nextId++, method, params }),
    }),
  );
  const body = await response.text();
  return (JSON.parse(body.startsWith('{') ? body : (/^data: (.*)$/m.exec(body)?.[1] ?? 'null')) as { result: Record<string, unknown> }).result;
}
async function call(handler: DocsMcpHandler, name: string, args: object): Promise<{ text: string; isError: boolean }> {
  const result = (await rpc(handler, 'tools/call', { name, arguments: args })) as { content: { text: string }[]; isError?: boolean };
  return { text: result.content[0]?.text ?? '', isError: result.isError === true };
}
type Listed = { name: string; description: string; inputSchema: { properties: Record<string, { description?: string }> } }[];
const toolsOf = async (handler: DocsMcpHandler) => ((await rpc(handler, 'tools/list', {})) as { tools: Listed }).tools;

const VERSIONS_LINE = 'Versions: Next (`next`), `2.0` (the default), `1.x`, `0.9` (on its own site, https://v0-9.example.com/).';

test('each version has its own search index in each language, the default version\'s where a site without versions has them', () => {
  const files = [...site.files.keys()].filter((path) => /^_plainnib\/(versions\/[^/]+\/)?search[^/]*\.json$/.test(path)).sort();
  assert.deepEqual(files, [
    '_plainnib/search.json',
    '_plainnib/search.vi.json',
    '_plainnib/versions/1.x/search.json',
    '_plainnib/versions/1.x/search.vi.json',
    '_plainnib/versions/next/search.json',
    '_plainnib/versions/next/search.vi.json',
  ]);
  assert.equal(searchFilePath('vi', '1.x'), '_plainnib/versions/1.x/search.vi.json');
  assert.deepEqual(pathsIn(indexOf(site, '_plainnib/search.json')), ['', 'guides/install', 'guides/setup', 'reference/api', 'reference/api/orders']);
  assert.deepEqual(pathsIn(indexOf(site, '_plainnib/search.vi.json')), ['vi', 'vi/guides/install']);
  assert.deepEqual(pathsIn(indexOf(site, '_plainnib/versions/next/search.json')), ['next', 'next/guides/install', 'next/guides/setup', 'next/guides/streaming']);
  assert.deepEqual(pathsIn(indexOf(site, '_plainnib/versions/next/search.vi.json')), ['vi/next', 'vi/next/guides/install']);
  assert.deepEqual(pathsIn(indexOf(site, '_plainnib/versions/1.x/search.json')), ['1.x', '1.x/guides/install', '1.x/guides/legacy-setup']);
  // Nothing in 1.x is translated yet, so its Vietnamese index is empty, as a language's is when nothing in it is.
  assert.deepEqual(pathsIn(indexOf(site, '_plainnib/versions/1.x/search.vi.json')), []);
});

test('the browser searches the version being read: a word only in 1.x isn\'t found on a 2.0 page', () => {
  const search = browser();
  const found = (path: string, query: string) => urls(search.searchHere(browserIndex(indexOf(site, path), search), query, '', SHOWN_RESULTS));
  // "archive" is only in 1.x, "streaming" only in next.
  assert.deepEqual(found('_plainnib/search.json', 'archive'), []);
  assert.deepEqual(found('_plainnib/versions/1.x/search.json', 'archive'), ['/docs/1.x/guides/install/']);
  assert.deepEqual(found('_plainnib/versions/next/search.json', 'archive'), []);
  assert.deepEqual(found('_plainnib/search.json', 'streaming'), []);
  assert.deepEqual(found('_plainnib/versions/next/search.json', 'streaming'), ['/docs/next/guides/streaming/', '/docs/next/guides/install/']);
  assert.deepEqual(found('_plainnib/versions/next/search.vi.json', 'cài đặt'), ['/docs/vi/next/guides/install/', '/docs/vi/next/']);
  // A page picks its index by its language and version, as its address and <html> give them.
  const source = readFileSync(APP_JS, 'utf8');
  const pick = new Function(`${functionText(source, 'searchLanguage')}\n${functionText(source, 'searchVersion')}\nreturn (lang, version, path) => {
    const language = searchLanguage(lang, path);
    return [language, searchVersion(version, language ? path.slice(language.length + 1) : path)];
  };`)() as (lang: string, version: string, path: string) => [string, string];
  assert.deepEqual(pick('en', '2.0', 'guides/install/'), ['', '']);
  assert.deepEqual(pick('en', '2.0', ''), ['', '']);
  assert.deepEqual(pick('en', '1.x', '1.x/guides/install/'), ['', '1.x']);
  assert.deepEqual(pick('en', 'next', 'next/'), ['', 'next']);
  assert.deepEqual(pick('vi', 'next', 'vi/next/guides/install/'), ['vi', 'next']);
  assert.deepEqual(pick('vi', '2.0', 'vi/guides/install/'), ['vi', '']);
  // Every page says which version it is in.
  assert.match(text(site, 'vi/next/guides/install/index.html'), /<html lang="vi"[^>]* data-version="next">/);
  assert.match(text(site, 'guides/install/index.html'), /<html lang="en"[^>]* data-version="2.0">/);
});

test('the search endpoint searches the version asked for, the default one without version, in the language asked for', async () => {
  const searchUi = browser();
  const cases: [Record<string, string>, string, string[]][] = [
    [{ q: 'archive' }, '_plainnib/search.json', []],
    [{ q: 'archive', version: '1.x' }, '_plainnib/versions/1.x/search.json', ['/docs/1.x/guides/install/']],
    [{ q: 'archive', version: '1.X' }, '_plainnib/versions/1.x/search.json', ['/docs/1.x/guides/install/']],
    // The default version's name is the same as none, as the browser sends it from its pages.
    [{ q: 'installer', version: '2.0' }, '_plainnib/search.json', ['/docs/guides/install/']],
    [{ q: 'installer' }, '_plainnib/search.json', ['/docs/guides/install/']],
    [{ q: 'stream', version: 'next' }, '_plainnib/versions/next/search.json', ['/docs/next/guides/streaming/', '/docs/next/guides/install/']],
    [{ q: 'cai dat', version: 'next', lang: 'vi' }, '_plainnib/versions/next/search.vi.json', ['/docs/vi/next/guides/install/', '/docs/vi/next/']],
    [{ q: 'setup', version: '1.x', section: 'guides' }, '_plainnib/versions/1.x/search.json', ['/docs/1.x/guides/legacy-setup/', '/docs/1.x/guides/install/']],
  ];
  for (const [query, file, pages] of cases) {
    const { status, body } = await endpoint(search, query);
    assert.equal(status, 200, JSON.stringify(query));
    const hits = body.results ?? [];
    assert.deepEqual(urls(hits), pages, JSON.stringify(query));
    // The same results as the browser's search in the same index.
    const shown = hits.map(({ title, heading, url, snippet, terms }) => ({ title, heading, url, snippet, terms }));
    assert.deepEqual(shown, searchUi.searchHere(browserIndex(indexOf(site, file), searchUi), query.q ?? '', query.section ?? '', SHOWN_RESULTS), JSON.stringify(query));
  }
  // A version the site doesn't have, or doesn't host, is refused, saying what to give instead.
  assert.deepEqual(await endpoint(search, { q: 'install', version: '3.0' }), {
    status: 400,
    body: { error: 'There is no version "3.0". Give "version" as one of "next", "2.0", "1.x", or leave it out to search the default version, "2.0".' },
  });
  assert.deepEqual(await endpoint(search, { q: 'install', version: '0.9' }), {
    status: 400,
    body: { error: 'The version "0.9" is on a site of its own, https://v0-9.example.com/, so search it there.' },
  });
  const twice = await search.fetch(new Request('http://localhost/docs/_plainnib/search?q=install&version=1.x&version=2.0'));
  assert.deepEqual([twice.status, await twice.json()], [400, { error: 'Give "version" once.' }]);
  // Docs without versions take none.
  const plain = createDocsSearchHandler({ site: buildSource(await buildSite(await writeContent({ 'index.md': '# Home\n\nInstall it.\n' }, {}), { renderer })) });
  assert.deepEqual(await endpoint(plain, { q: 'install', version: '1.x' }), { status: 400, body: { error: 'These docs have no versions, so leave out "version".' } });
  assert.equal((await endpoint(plain, { q: 'install' })).status, 200);
});

test('with dev --only-version, the search endpoint searches that version, with or without version, and no other built with the site', async () => {
  const folder = join(scratch, 'only-version');
  await cp(FIXTURE, folder, { recursive: true });
  const config = JSON.parse(await readFile(join(folder, 'plainnib.json'), 'utf8')) as Record<string, unknown>;
  await writeFile(join(folder, 'plainnib.json'), JSON.stringify({ ...config, search: { server: true } }));
  const ask = async (base: string, query: Record<string, string>) => {
    const response = await fetch(new URL(`_plainnib/search?${new URLSearchParams(query)}`, base), { headers: { accept: 'application/json' } });
    const body = (await response.json()) as { results?: Shown[]; error?: string };
    return body.results ? { status: response.status, urls: urls(body.results) } : { status: response.status, error: body.error };
  };
  const old = await startDev(folder, { port: PORT, host: '127.0.0.1', log: () => {}, onlyVersion: '1.x' });
  try {
    // The dev server's address starts at the version's home page; the site's own is above it.
    const base = new URL('..', old.url).href;
    const found = { status: 200, urls: ['/docs/1.x/guides/install/'] };
    assert.deepEqual(await ask(base, { q: 'archive' }), found);
    assert.deepEqual(await ask(base, { q: 'archive', version: '1.x' }), found);
    assert.deepEqual(await ask(base, { q: 'archive', version: '1.X' }), found);
    assert.deepEqual(await ask(base, { q: 'archive', lang: 'vi' }), { status: 200, urls: [] });
    // The other versions built with the site aren't built here, so they are refused as unknown ones are.
    assert.deepEqual(await ask(base, { q: 'installer', version: '2.0' }), {
      status: 400,
      error: 'There is no version "2.0". Give "version" as one of "1.x", or leave it out to search the default version, "1.x".',
    });
    assert.deepEqual(await ask(base, { q: 'installer', version: '0.9' }), { status: 400, error: 'The version "0.9" is on a site of its own, https://v0-9.example.com/, so search it there.' });
  } finally {
    await old.close();
  }
  // The default version alone is searched as it is with the others.
  const main = await startDev(folder, { port: PORT, host: '127.0.0.1', log: () => {}, onlyVersion: '2.0' });
  try {
    assert.deepEqual(await ask(main.url, { q: 'installer' }), { status: 200, urls: ['/docs/guides/install/'] });
    assert.deepEqual(await ask(main.url, { q: 'installer', version: '2.0' }), { status: 200, urls: ['/docs/guides/install/'] });
    assert.equal((await ask(main.url, { q: 'archive', version: '1.x' })).status, 400);
  } finally {
    await main.close();
  }
});

test('each version has its own llms.txt and llms-full.txt in each language, and names the others\'', () => {
  const files = [...site.files.keys()].filter((path) => /(^|\/)llms(-full)?\.txt$/.test(path)).sort();
  assert.deepEqual(files, [
    '1.x/guides/llms-full.txt',
    '1.x/llms-full.txt',
    '1.x/llms.txt',
    'guides/llms-full.txt',
    'llms-full.txt',
    'llms.txt',
    'next/guides/llms-full.txt',
    'next/llms-full.txt',
    'next/llms.txt',
    'reference/llms-full.txt',
    'vi/1.x/llms-full.txt',
    'vi/1.x/llms.txt',
    'vi/guides/llms-full.txt',
    'vi/llms-full.txt',
    'vi/llms.txt',
    'vi/next/guides/llms-full.txt',
    'vi/next/llms-full.txt',
    'vi/next/llms.txt',
  ]);
  const listed = (path: string) => [...text(site, path).matchAll(/^- \[([^\]]*)\]\(([^)]*)\)/gm)].map((match) => `${match[1]} ${match[2]}`);
  // The default version's stay where they are, with its pages only.
  const top = text(site, 'llms.txt');
  assert.ok(
    top.includes(
      'These are the pages of version 2.0 (the default). Other versions have their own list: [Next](https://example.com/docs/next/llms.txt), [1.x](https://example.com/docs/1.x/llms.txt). ' +
        'On sites of their own: [0.9](https://v0-9.example.com/).\n',
    ),
    top,
  );
  assert.doesNotMatch(top, /\/(next|1\.x)\/guides\//);
  assert.deepEqual(listed('1.x/llms.txt'), [
    'Acme https://example.com/docs/1.x.md',
    'Guides, every page in one file https://example.com/docs/1.x/guides/llms-full.txt',
    'Install https://example.com/docs/1.x/guides/install.md',
    'Legacy setup https://example.com/docs/1.x/guides/legacy-setup.md',
  ]);
  assert.match(text(site, '1.x/llms.txt'), /These are the pages of version 1\.x\. Other versions have their own list: \[Next\]\(https:\/\/example\.com\/docs\/next\/llms\.txt\), \[2\.0 \(the default\)\]\(https:\/\/example\.com\/docs\/llms\.txt\)\./);
  // In another language, the links stay in it, with the versions' labels in it, and the other languages' in the version.
  const vi = text(site, 'vi/next/llms.txt');
  assert.match(vi, /These are the pages in Tiếng Việt\. Other languages have their own list: \[English\]\(https:\/\/example\.com\/docs\/next\/llms\.txt\)\./);
  assert.match(vi, /These are the pages of version Bản kế tiếp\. Other versions have their own list: \[2\.0 \(the default\)\]\(https:\/\/example\.com\/docs\/vi\/llms\.txt\), \[1\.x\]\(https:\/\/example\.com\/docs\/vi\/1\.x\/llms\.txt\)\./);
  assert.deepEqual(listed('vi/next/llms.txt'), [
    'Acme https://example.com/docs/vi/next.md',
    'Guides, every page in one file https://example.com/docs/vi/next/guides/llms-full.txt',
    'Cài đặt https://example.com/docs/vi/next/guides/install.md',
  ]);
  // llms-full.txt holds the version's pages, under its home page.
  const full = text(site, '1.x/llms-full.txt');
  assert.match(full, /^# Acme\n\n> Docs for Acme, in every version\.\n\nEvery page of https:\/\/example\.com\/docs\/1\.x\/, one after another\.\n/);
  assert.match(full, /Download the archive/);
  assert.doesNotMatch(full, /Run the installer/);
  assert.match(text(site, 'next/guides/llms-full.txt'), /Every page of the "Guides" section of https:\/\/example\.com\/docs\/next\/, one after another\.[^]*Stream results as they come\./);
  assert.doesNotMatch(text(site, 'llms-full.txt'), /Download the archive|Stream results/);
});

test('Markdown copies stay one per page, with their links inside their version', () => {
  for (const page of site.pages) assert.ok(site.files.has(page.markdown), page.markdown);
  assert.match(text(site, '1.x/guides/install.md'), /\[the old setup\]\(https:\/\/example\.com\/docs\/1\.x\/guides\/legacy-setup\/\)/);
  assert.match(text(site, '1.x/guides/legacy-setup.md'), /\[installing\]\(https:\/\/example\.com\/docs\/1\.x\/guides\/install\.md\)/);
  assert.match(text(site, 'next/guides/install.md'), /\[streaming\]\(https:\/\/example\.com\/docs\/next\/guides\/streaming\.md\)/);
  assert.match(text(site, 'guides/setup.md'), /\[installing\]\(https:\/\/example\.com\/docs\/guides\/install\/#get-it\)/);
});

test('the MCP tools take a version, naming the versions, only when the site has versions', async () => {
  const tools = await toolsOf(mcp);
  const help =
    'The version of the docs to use. One of: next (Next), 2.0 (the default), 1.x. ' +
    "On sites of their own, which these tools can't read: 0.9 at https://v0-9.example.com/. Without it, the default version";
  for (const tool of tools) assert.equal(tool.inputSchema.properties.version?.description, help, tool.name);
  assert.match(tools[0]?.description ?? '', /Docs with several versions are listed one version at a time\.$/);
  assert.match(tools[1]?.description ?? '', /With version, gives the page as that version of the docs has it, and the path may leave out the version\./);
  assert.match(tools[2]?.description ?? '', /Searches one version of the docs at a time: the default one unless version names another\.$/);
  // Docs without versions, in one language or several, take none, and their tools say nothing of versions.
  for (const fixture of ['sample', 'i18n-dot']) {
    const handler = createDocsMcpHandler({ site: buildSource(await buildSite(fileURLToPath(new URL(`./fixtures/${fixture}`, import.meta.url)), { renderer })) });
    try {
      for (const tool of await toolsOf(handler)) {
        assert.equal(tool.inputSchema.properties.version, undefined, `${fixture} ${tool.name}`);
        assert.doesNotMatch(tool.description, /versions|version of the docs|one version/i, `${fixture} ${tool.name}`);
      }
    } finally {
      await handler.close();
    }
  }
});

test('an agent reads 1.x when it asks for 1.x, and the default version when it doesn\'t', async () => {
  const cases: [string, object, RegExp][] = [
    // list_pages lists one version.
    ['list_pages', {}, /^Acme: 5 pages in English \(`en`\), version `2\.0` \(the default\)\.\nLanguages: [^\n]*\nVersions: [^\n]* Pass version to list another\.\n[^]*- Orders: https:\/\/example\.com\/docs\/reference\/api\/orders\//],
    ['list_pages', { version: '1.x' }, /^Acme: 3 pages in English \(`en`\), version `1\.x`\.\n[^]*- Legacy setup: https:\/\/example\.com\/docs\/1\.x\/guides\/legacy-setup\/\n {2}Only in 1\.x\.$/],
    ['list_pages', { version: 'next', language: 'vi' }, /^Acme: 2 pages in Tiếng Việt \(`vi`\), version Next \(`next`\)\. Pages not yet translated/],
    // read_page: by path in the version asked for, or the one the address names, or the default one.
    ['read_page', { url: 'guides/install' }, /^# Install\n\nURL: https:\/\/example\.com\/docs\/guides\/install\/\nLanguage: [^\n]*\nVersion: `2\.0` \(the default\)\. Also in Next \(`next`\) and `1\.x`: pass version to read one\.\n\n<span class="badge">Version 2\.0<\/span>/],
    ['read_page', { url: 'guides/install', version: '1.x' }, /^# Install\n\nURL: https:\/\/example\.com\/docs\/1\.x\/guides\/install\/\n[^]*Version: `1\.x`\.[^]*Download the archive/],
    ['read_page', { url: '/docs/1.x/guides/install/' }, /^# Install\n\nURL: https:\/\/example\.com\/docs\/1\.x\/guides\/install\//],
    ['read_page', { url: 'https://example.com/docs/1.x/guides/install/', version: '2.0' }, /^# Install\n\nURL: https:\/\/example\.com\/docs\/guides\/install\//],
    ['read_page', { url: 'next/guides/install', version: '1.x' }, /^# Install\n\nURL: https:\/\/example\.com\/docs\/1\.x\/guides\/install\//],
    ['read_page', { url: 'guides/legacy-setup', version: '1.X' }, /^# Legacy setup\n\nURL: https:\/\/example\.com\/docs\/1\.x\/guides\/legacy-setup\/\nLanguage: English \(`en`\)\. Only in this language\.\nVersion: `1\.x`\. Only in this version\.\n/],
    ['read_page', { url: 'guides/install', version: 'next', language: 'vi' }, /^# Cài đặt\n\nURL: https:\/\/example\.com\/docs\/vi\/next\/guides\/install\/\n[^]*Version: Next \(`next`\)\. Also in `2\.0` \(the default\): pass version to read one\./],
    ['read_page', { url: 'vi/1.x/guides/install' }, /^# Install\n\nURL: https:\/\/example\.com\/docs\/1\.x\/guides\/install\/\nLanguage: English \(`en`\), as this page isn't translated into Tiếng Việt \(`vi`\) yet\.\nVersion: `1\.x`\./],
    ['read_page', { url: '/1.x/' }, /^# Acme\n\nURL: https:\/\/example\.com\/docs\/1\.x\/\n/],
    // search_docs searches one version.
    ['search_docs', { query: 'archive' }, /^No results for "archive" in English \(`en`\), version `2\.0` \(the default\)\.\n\nLanguages: [^\n]*\nVersions: [^\n]* Pass version to search another\.$/],
    ['search_docs', { query: 'archive', version: '1.x' }, /^Results in English \(`en`\), version `1\.x`:\n\n1\. Install › Get it\n {3}https:\/\/example\.com\/docs\/1\.x\/guides\/install\/#get-it\n/],
    ['search_docs', { query: 'stream', version: 'next' }, /^Results in English \(`en`\), version Next \(`next`\):\n\n1\. Streaming\n {3}https:\/\/example\.com\/docs\/next\/guides\/streaming\/\n/],
    ['search_docs', { query: 'cài đặt', version: 'next', language: 'vi' }, /^Results in Tiếng Việt \(`vi`\), version Next \(`next`\):\n\n1\. Cài đặt › Tải về\n {3}https:\/\/example\.com\/docs\/vi\/next\/guides\/install\/#tải-về\n/],
    ['search_docs', { query: 'orders', section: 'reference' }, /^Results in English \(`en`\), version `2\.0` \(the default\):\n\n1\. Orders › List orders\n/],
  ];
  for (const [name, args, expected] of cases) {
    const answer = await call(mcp, name, args);
    assert.equal(answer.isError, false, `${name} ${JSON.stringify(args)}: ${answer.text}`);
    assert.match(answer.text, expected, `${name} ${JSON.stringify(args)}`);
  }
  // A build in memory and a site on the web read the versions' indexes too.
  const memory = createDocsMcpHandler({ site: buildSource(site) });
  const files = folderFiles(dist);
  const server = createServer((req, res) => void serveStatic(req, res, { base: '/docs/', source: files }));
  const origin = `http://127.0.0.1:${await listen(server, PORT, '127.0.0.1')}`;
  try {
    assert.match((await call(memory, 'search_docs', { query: 'archive', version: '1.x' })).text, /^Results in English \(`en`\), version `1\.x`:/);
    const docs = await urlSource(`${origin}/docs/`).load();
    assert.deepEqual(
      (await docs.languageSearch('vi', 'next')).search('cai dat', 5).map((hit) => hit.path),
      ['vi/next/guides/install', 'vi/next'],
    );
    await assert.rejects(docs.languageSearch('en', '0.9'), /These docs have no version "0.9" built with them/);
  } finally {
    await memory.close();
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
  }
});

test('an unknown version lists the versions, a version on its own site says where it is, and a page in another version says which', async () => {
  const errors: [string, object, string][] = [
    ['list_pages', { version: '3.0' }, `There is no version "3.0". ${VERSIONS_LINE}`],
    ['search_docs', { query: 'install', version: '3.0' }, `There is no version "3.0". ${VERSIONS_LINE}`],
    ['read_page', { url: 'guides/install', version: '0.9' }, `The version \`0.9\` isn't part of these docs: it is on a site of its own, at https://v0-9.example.com/. ${VERSIONS_LINE}`],
    ['search_docs', { query: 'install', version: '0.9' }, `The version \`0.9\` isn't part of these docs: it is on a site of its own, at https://v0-9.example.com/. ${VERSIONS_LINE}`],
    ['read_page', { url: '/0.9/guides/install/' }, `The version \`0.9\` isn't part of these docs: it is on a site of its own, at https://v0-9.example.com/. ${VERSIONS_LINE}`],
    ['read_page', { url: 'guides/legacy-setup' }, 'The page at "guides/legacy-setup" isn\'t in version `2.0` (the default). It is in `1.x`: pass version to read it there.'],
    ['read_page', { url: 'guides/streaming', version: '1.x' }, 'The page at "guides/streaming" isn\'t in version `1.x`. It is in Next (`next`): pass version to read it there.'],
    ['read_page', { url: 'vi/guides/legacy-setup' }, 'The page at "vi/guides/legacy-setup" isn\'t in version `2.0` (the default). It is in `1.x`: pass version to read it there.'],
    ['search_docs', { query: 'orders', section: 'reference', version: '1.x' }, 'There is no section "reference" in version `1.x`. The sections are: Guides (`guides`).'],
  ];
  for (const [name, args, expected] of errors) {
    const answer = await call(mcp, name, args);
    assert.deepEqual(answer, { text: expected, isError: true }, `${name} ${JSON.stringify(args)}`);
  }
  // A page no version has gets close matches in the version looked in.
  const missing = await call(mcp, 'read_page', { url: 'guides/legacy-setp', version: '1.x' });
  assert.ok(missing.isError);
  assert.match(missing.text, /^There is no page at "guides\/legacy-setp" in version `1\.x`\. Close matches:\n- Legacy setup: https:\/\/example\.com\/docs\/1\.x\/guides\/legacy-setup\//);
});

test('a page\'s image starting with / is read from its version\'s top, as its links are', async () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg"/>';
  const folder = await writeContent(
    {
      'index.md': '---\ntitle: Home\nimage: /img/cover.svg\n---\n\nNow.\n',
      'img/cover.svg': svg,
      'versions/1.x/index.md': '---\ntitle: Home 1\nimage: /img/cover.svg\n---\n\nThen.\n',
      'versions/1.x/img/cover.svg': svg,
      // A path into the content folder's `versions/` is read from its top, as a link's is.
      'versions/1.x/a.md': '---\ntitle: A\nimage: /versions/1.x/img/cover.svg\n---\n\nA.\n',
      'versions/1.x/b.md': '---\ntitle: B\nimage: ../1.x/img/cover.svg\n---\n\nB.\n',
      'versions/1.x/c.md': '---\ntitle: C\nimage: /img/missing.svg\n---\n\nC.\n',
      // As in a link, `..` can't go above the version's folder: these are /img/new.svg and /img/cover.svg in 1.x.
      'img/new.svg': svg,
      'versions/1.x/d.md': '---\ntitle: D\nimage: /../../img/new.svg\n---\n\n[D](/../../img/new.svg)\n',
      'versions/1.x/e.md': '---\ntitle: E\nimage: /../img/cover.svg\n---\n\nE.\n',
    },
    { url: 'https://example.com/', versions: [{ name: '2.0' }, { name: '1.x' }] },
  );
  const build = await buildSite(folder, { renderer });
  const image = (path: string) => /<meta property="og:image" content="([^"]*)">/.exec(text(build, path))?.[1];
  assert.equal(image('index.html'), 'https://example.com/img/cover.svg');
  assert.equal(image('1.x/index.html'), 'https://example.com/1.x/img/cover.svg');
  assert.equal(image('1.x/a/index.html'), 'https://example.com/1.x/img/cover.svg');
  assert.equal(image('1.x/b/index.html'), 'https://example.com/1.x/img/cover.svg');
  assert.equal(image('1.x/c/index.html'), undefined);
  assert.equal(image('1.x/d/index.html'), undefined);
  assert.match(text(build, '1.x/d/index.html'), /<a href="\/1\.x\/img\/new\.svg">D<\/a>/);
  assert.equal(image('1.x/e/index.html'), 'https://example.com/1.x/img/cover.svg');
  assert.deepEqual(build.warnings, [
    'versions/1.x/c.md:3: the image /img/missing.svg isn\'t a file in versions/1.x/, the folder of its version, which paths starting with / are read from.',
    'versions/1.x/d.md:3: the image /../../img/new.svg isn\'t a file in versions/1.x/, the folder of its version, which paths starting with / are read from.',
  ]);
});
