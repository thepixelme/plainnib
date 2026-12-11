// Search per language: an index per language, accents ignored, and scripts written without spaces
// split into pairs of characters, the same in the browser, the search endpoint and the MCP server.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import MiniSearch from 'minisearch';
import { buildSite, writeSite, type SiteBuild } from '../src/build.ts';
import { createDocsMcpHandler, type DocsMcpHandler } from '../src/mcp/http.ts';
import { buildSource, folderSource, urlSource, type DocsSource } from '../src/mcp/source.ts';
import { MarkdownRenderer } from '../src/markdown/render.ts';
import * as node from '../src/search/index.ts';
import { foldText, loadSearchFile, searchTerms, SHOWN_RESULTS, termSpans, type SearchDoc, type SearchFile } from '../src/search/index.ts';
import { createDocsSearchHandler, type DocsSearchHandler } from '../src/search/server.ts';
import { startDev } from '../src/server/dev.ts';
import { startServe } from '../src/server/serve.ts';
import { folderFiles, listen, serveStatic } from '../src/server/static.ts';
import { APP_JS, bare, browser, browserIndex, constantText, functionText, SHARED_CONSTANTS, SHARED_FUNCTIONS, type Shown } from './browser-search.ts';
import { within } from './time.ts';

/** The only port these tests start servers on; `listen` moves up from it if it is taken. */
const PORT = 4181;

const CONFIG = {
  title: 'Docs',
  url: 'https://example.com/docs/',
  search: { server: true },
  i18n: { defaultLanguage: 'en', languages: ['en', 'vi', 'ja'] },
};

/** A site in English, Vietnamese and Japanese, with translations beside their pages. */
const PAGES: Record<string, string> = {
  'index.md': '# Home\n\nWelcome. Install the tool, then pick a road.',
  'index.vi.md': '# Trang chủ\n\nChào mừng. Cài đặt công cụ, rồi chọn một đường đi.',
  'guides/install.md': '# Install\n\nInstall Node.js first, then the tool.\n\n## Requirements\n\nNode 24 or later.',
  'guides/install.vi.md': '# Cài đặt\n\nCài đặt Node.js trước, rồi đến công cụ.\n\n## Yêu cầu\n\nNode 24 trở lên. Đường dẫn của thư mục cài đặt.',
  'guides/install.ja.md': '# インストール\n\nまずNode.jsをインストールしてください。\n\n## 必要なもの\n\nNode 24 以上が必要です。',
  // Only in Japanese: words inside a longer run of kana and kanji.
  'guides/settings.ja.md': '# 設定\n\n設定ファイルを変更します。キャッシュを有効にするには、サーバーを再起動してください。',
  // Only in Vietnamese.
  'guides/tips.vi.md': '# Mẹo\n\nĐường đi ngắn nhất đến trang cài đặt.',
  // Only in English, with letters that aren't accented forms of another.
  'guides/places.md': '# Places\n\nThe team met in Łódź, sailed the Øresund, walked down a Straße, saw Ærø and Þingvellir, and read the Œuvres.',
  // Not translated: its copies in Vietnamese and Japanese are in no index.
  'guides/setup.md': '# Setup\n\nSet up the server and the cache.',
};

let scratch: string;
let content: string;
let build: SiteBuild;
let dist: string;
let server: Server;
/** Where `server` serves `dist`, under the sub-path the site's address has. */
let origin: string;
const renderer = new MarkdownRenderer();

async function writeContent(dir: string, config: object, pages: Record<string, string>): Promise<void> {
  for (const [path, data] of Object.entries({ 'plainnib.json': JSON.stringify(config), ...pages })) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), data);
  }
}

before(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'plainnib-search-languages-'));
  content = join(scratch, 'content');
  await writeContent(content, CONFIG, PAGES);
  build = await buildSite(content, { renderer });
  // Only the warnings that the interface isn't translated.
  assert.deepEqual(build.warnings.filter((warning) => !warning.includes('has no "text"')), []);
  dist = join(scratch, 'dist');
  await writeSite(build, dist);
  const files = folderFiles(dist);
  server = createServer((req, res) => void serveStatic(req, res, { base: '/docs/', source: files }));
  origin = `http://127.0.0.1:${await listen(server, PORT, '127.0.0.1')}`;
});
after(async () => {
  // `before` may have failed before the server started.
  if (server?.listening) {
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
  }
  await renderer.dispose();
  await rm(scratch, { recursive: true, force: true });
});

const indexFile = (code: string) => node.searchFilePath(code === 'en' ? undefined : code);
const fileOf = (code: string) => JSON.parse(String(build.files.get(indexFile(code))?.data)) as SearchFile;
const pathsIn = (file: SearchFile) => [...new Set(Object.values(file.index.storedFields).map((fields) => String((fields as SearchDoc).path)))].sort();

const ask = (handler: DocsSearchHandler, query: string) => handler.fetch(new Request(`http://localhost/docs/_plainnib/search${query}`));
async function results(response: Response): Promise<Shown[]> {
  assert.equal(response.status, 200);
  return ((await response.json()) as { results: Shown[] }).results;
}
const shown = (hits: Shown[]): Shown[] => hits.map(({ title, heading, url, snippet, terms }) => ({ title, heading, url, snippet, terms }));
const urls = (hits: Shown[]) => [...new Set(hits.map((hit) => hit.url.replace(/#.*$/, '')))];
/** The words a result's snippet marks, as the browser marks them. */
const marked = (hit: Shown) => termSpans(hit.snippet, hit.terms).map(([start, end]) => hit.snippet.slice(start, end));

/** Searches through the endpoint, in a language: `en` searches without `lang`. */
async function endpoint(code: string, query: string, section = ''): Promise<Shown[]> {
  const params = new URLSearchParams({ q: query });
  if (code !== 'en') params.set('lang', code);
  if (section) params.set('section', section);
  return results(await ask(createDocsSearchHandler({ site: dist }), `?${params}`));
}

test('each language has its own index file, of its real translations only', () => {
  const files = [...build.files.keys()].filter((path) => /^_plainnib\/search[^/]*\.json$/.test(path)).sort();
  assert.deepEqual(files, ['_plainnib/search.ja.json', '_plainnib/search.json', '_plainnib/search.vi.json']);
  for (const code of ['en', 'vi', 'ja']) assert.equal(fileOf(code).version, 3, code);
  assert.deepEqual(pathsIn(fileOf('en')), ['', 'guides/install', 'guides/places', 'guides/setup']);
  assert.deepEqual(pathsIn(fileOf('vi')), ['vi', 'vi/guides/install', 'vi/guides/tips']);
  assert.deepEqual(pathsIn(fileOf('ja')), ['ja/guides/install', 'ja/guides/settings']);
});

test('each language finds only its own pages, through the endpoint and in the browser', async () => {
  const search = browser();
  const expected: [string, string, string[]][] = [
    ['en', 'node', ['/docs/guides/install/']],
    ['vi', 'node', ['/docs/vi/guides/install/']],
    ['ja', 'node', ['/docs/ja/guides/install/']],
    // A page not yet translated is searched in the default language only.
    ['en', 'setup', ['/docs/guides/setup/']],
    ['vi', 'setup', []],
    ['ja', 'setup cache', []],
    ['vi', 'mẹo', ['/docs/vi/guides/tips/']],
    ['vi', 'chào mừng', ['/docs/vi/']],
    ['en', 'chào mừng', []],
    ['ja', 'chào mừng', []],
  ];
  for (const [code, query, pages] of expected) {
    const hits = await endpoint(code, query);
    assert.deepEqual(urls(hits), pages, `${query} in ${code}`);
    assert.deepEqual(shown(hits), search.searchHere(browserIndex(fileOf(code), search), query, '', SHOWN_RESULTS), `${query} in ${code}, in the browser`);
  }
  // The section filter works within a language.
  assert.deepEqual(urls(await endpoint('vi', 'node', 'guides')), ['/docs/vi/guides/install/']);
  assert.deepEqual(await endpoint('vi', 'chào', 'guides'), []);
});

test('Japanese is found by its pairs of characters: whole words, words inside longer runs, and mixed with Latin', async () => {
  const find = async (query: string) => urls(await endpoint('ja', query));
  assert.deepEqual(searchTerms('インストール'), ['イン', 'ンス', 'スト', 'トー', 'ール']);
  assert.deepEqual(searchTerms('Node.jsをインストール'), ['node', 'js', 'をイ', 'イン', 'ンス', 'スト', 'トー', 'ール']);
  assert.deepEqual(searchTerms('iPhone用'), ['iphone', '用'], 'a run of one character stays one');
  assert.deepEqual(await find('インストール'), ['/docs/ja/guides/install/']);
  assert.deepEqual(await find('キャッシュ'), ['/docs/ja/guides/settings/'], 'a word inside a longer run');
  assert.deepEqual(await find('有効'), ['/docs/ja/guides/settings/']);
  assert.deepEqual(await find('再起動'), ['/docs/ja/guides/settings/']);
  assert.deepEqual(await find('Node.jsをインストール'), ['/docs/ja/guides/install/'], 'Latin and Japanese together');
  assert.deepEqual(await find('ＮＯＤＥ'), ['/docs/ja/guides/install/'], 'full-width letters are the same letters');
  assert.deepEqual(await find('ｲﾝｽﾄｰﾙ'), ['/docs/ja/guides/install/'], 'half-width katakana too');
  assert.equal((await find('設定'))[0], '/docs/ja/guides/settings/');
  assert.deepEqual(await find('設'), ['/docs/ja/guides/settings/'], 'one character being typed starts its pairs');
  // A word's pairs must all match: the word as a whole, not the pairs it shares.
  assert.deepEqual(await find('インスール'), []);
  assert.deepEqual(await find('キャッシュ 再起動'), ['/docs/ja/guides/settings/'], 'every word matches');
  assert.deepEqual((await find('キャッシュ インストール')).sort(), ['/docs/ja/guides/install/', '/docs/ja/guides/settings/'], 'or any word may');
  // The snippet marks the whole word.
  const [hit] = await endpoint('ja', 'キャッシュ');
  assert.ok(hit);
  assert.deepEqual(marked(hit), ['キャッシュ']);
  // Voiced marks are part of their letter, not accents.
  assert.notEqual(foldText('バス'), foldText('パス'));
  assert.notEqual(foldText('ガイド'), foldText('カイト'));
});

test('accents and letters that are not accented forms are ignored, in the index and in queries', async () => {
  const letters: [string, string][] = [
    ['đ Đ', 'd d'],
    ['ð Ð', 'd d'],
    ['ø Ø', 'o o'],
    ['ł Ł', 'l l'],
    ['æ Æ', 'ae ae'],
    ['œ Œ', 'oe oe'],
    ['ß ẞ', 'ss ss'],
    ['þ Þ', 'th th'],
    ['ı I İ', 'i i i'],
    ['Đường cài đặt', 'duong cai dat'],
    ['Łódź', 'lodz'],
    ['Crème BRÛLÉE', 'creme brulee'],
    ['Ελληνικά', 'ελληνικα'],
    ['Ёлка', 'елка'],
    // Text written with its accents apart, and full-width letters.
    ['cafe\u0301', 'cafe'],
    ['Ｎｏｄｅ', 'node'],
  ];
  for (const [text, folded] of letters) assert.equal(foldText(text), folded, text);
  // Marks that are part of their letter in other scripts stay.
  assert.equal(foldText('ภาษาไทย ที่'), 'ภาษาไทย ที่');
  assert.equal(foldText('हिन्दी'), 'हिन्दी');

  const find = async (code: string, query: string) => urls(await endpoint(code, query));
  for (const query of ['duong', 'đường', 'ĐƯỜNG', 'Duong']) {
    assert.deepEqual((await find('vi', query)).sort(), ['/docs/vi/', '/docs/vi/guides/install/', '/docs/vi/guides/tips/'], query);
  }
  for (const query of ['cai dat', 'cài đặt', 'CÀI ĐẶT', 'cai đat']) {
    assert.equal((await find('vi', query))[0], '/docs/vi/guides/install/', query);
  }
  for (const query of ['lodz', 'Łódź', 'oresund', 'øresund', 'strasse', 'aero', 'thingvellir', 'oeuvres']) {
    assert.deepEqual(await find('en', query), ['/docs/guides/places/'], query);
  }
  // The snippet marks the words as written.
  const [tips] = await endpoint('vi', 'duong ngan');
  assert.ok(tips);
  assert.deepEqual(marked(tips), ['Đường', 'ngắn']);
  const [places] = await endpoint('en', 'lodz oresund');
  assert.ok(places);
  assert.deepEqual(marked(places), ['Łódź', 'Øresund']);
});

test('the endpoint and the browser give the same results for the same queries in each language', async () => {
  const search = browser();
  const queries: Record<string, string[]> = {
    en: ['install', 'node', 'lodz', 'Łódź', 'the', 'i', 'install n', 'nothing here', 'instal', 'road'],
    vi: ['cai dat', 'cài đặt', 'đường', 'duong', 'node yeu cau', 'meo', 'c', 'trang chu', 'zzz duong'],
    ja: ['インストール', 'キャッシュ', 'Node.jsをインストール', '設', '設定 ファイル', 'インスール', 'キャッシュ インストール', 'node', 'ｲﾝｽﾄｰﾙ'],
  };
  for (const [code, list] of Object.entries(queries)) {
    const index = browserIndex(fileOf(code), search);
    for (const query of list) {
      assert.deepEqual(shown(await endpoint(code, query)), search.searchHere(index, query, '', SHOWN_RESULTS), `${query} in ${code}`);
    }
  }
});

test('the endpoint takes lang: the default language without it, and a clear error for one it does not know', async () => {
  const handler = createDocsSearchHandler({ site: dist });
  const refused = async (query: string, error: string) => {
    const response = await ask(handler, query);
    assert.equal(response.status, 400, query);
    assert.deepEqual(await response.json(), { error }, query);
  };
  assert.deepEqual(urls(await results(await ask(handler, '?q=node'))), ['/docs/guides/install/']);
  assert.deepEqual(urls(await results(await ask(handler, '?q=node&lang='))), ['/docs/guides/install/'], 'an empty lang is the default');
  assert.deepEqual(urls(await results(await ask(handler, '?q=node&lang=en'))), ['/docs/guides/install/']);
  assert.deepEqual(urls(await results(await ask(handler, '?q=node&lang=vi'))), ['/docs/vi/guides/install/']);
  assert.deepEqual(urls(await results(await ask(handler, '?q=node&lang=JA'))), ['/docs/ja/guides/install/'], 'without regard to capitals');
  await refused('?q=node&lang=fr', 'There is no language "fr". Give "lang" as one of "en", "vi", "ja", or leave it out to search the default language, "en".');
  await refused('?q=node&lang=vi&lang=ja', 'Give "lang" once.');
  await refused(`?q=node&lang=${'x'.repeat(201)}`, '"lang" is the code of one of the site\'s languages, such as "vi", at most 200 characters long.');

  // A site in one language takes its own code, and no other.
  const plain = join(scratch, 'plain');
  await writeContent(plain, { title: 'Plain' }, { 'index.md': '# Home\n\nInstall it.' });
  const one = createDocsSearchHandler({ site: buildSource(await buildSite(plain, { renderer })) });
  assert.equal((await results(await ask(one, '?q=install&lang=en'))).length, 1);
  const other = await ask(one, '?q=install&lang=vi');
  assert.equal(other.status, 400);
  assert.deepEqual(await other.json(), { error: 'There is no language "vi". These docs are in one language, "en", so leave out "lang".' });

  // A language whose index can't be read is a server error, in plain words.
  const docs = await folderSource(dist).load();
  const broken: DocsSource = { label: 'broken', load: async () => ({ ...docs, languageSearch: () => Promise.reject(new Error('/secret/path')) }) };
  const failed = await ask(createDocsSearchHandler({ site: broken }), '?q=node&lang=vi');
  assert.equal(failed.status, 500);
  assert.deepEqual(await failed.json(), { error: "The site's search index couldn't be loaded, so search isn't available here." });
});

test('serve and dev answer for each language', async () => {
  const served = await startServe(dist, { port: PORT, host: '127.0.0.1', log: () => {} });
  try {
    for (const [code, url] of [['', '/docs/guides/install/'], ['vi', '/docs/vi/guides/install/'], ['ja', '/docs/ja/guides/install/']]) {
      const hits = await results(await fetch(`${served.searchUrl}?q=node${code ? `&lang=${code}` : ''}`));
      assert.deepEqual(urls(hits), [url], code);
    }
    assert.equal((await fetch(`${served.searchUrl}?q=node&lang=de`)).status, 400);
    assert.equal((await fetch(`${served.url}_plainnib/search.vi.json`)).status, 200, 'the index files are served as they are');
  } finally {
    await served.close();
  }
  const dev = await startDev(content, { port: PORT, host: '127.0.0.1', log: () => {} });
  try {
    assert.deepEqual(urls(await results(await fetch(`${dev.url}_plainnib/search?q=キャッシュ&lang=ja`))), ['/docs/ja/guides/settings/']);
    assert.deepEqual(urls(await results(await fetch(`${dev.url}_plainnib/search?q=duong&lang=vi`))).length, 3);
  } finally {
    await dev.close();
  }
});

// ---- MCP ----------------------------------------------------------------------------------------

let nextId = 1;
async function call(handler: DocsMcpHandler, name: string, args: object): Promise<{ text: string; isError: boolean }> {
  const response = await handler.fetch(
    new Request('http://localhost/mcp', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18' },
      body: JSON.stringify({ jsonrpc: '2.0', id: nextId++, method: 'tools/call', params: { name, arguments: args } }),
    }),
  );
  const body = await response.text();
  const json = body.startsWith('{') ? body : (/^data: (.*)$/m.exec(body)?.[1] ?? 'null');
  const { result } = JSON.parse(json) as { result?: { content?: { text: string }[]; isError?: boolean } };
  return { text: result?.content?.[0]?.text ?? '', isError: result?.isError === true };
}

const loaders: [string, () => DocsSource][] = [
  ['a build in memory', () => buildSource(build)],
  ['a built folder', () => folderSource(dist)],
  ['a site on the web', () => urlSource(`${origin}/docs/`)],
];

for (const [name, source] of loaders) {
  test(`MCP from ${name}: search_docs searches each language's own index`, async () => {
    const handler = createDocsMcpHandler({ site: source() });
    const search = async (args: object) => (await call(handler, 'search_docs', args)).text;
    const pages = (text: string) => [...new Set([...text.matchAll(/^ {3}(https:\S+)$/gm)].map((match) => match[1]?.replace(/#.*$/, '')))];
    try {
      assert.deepEqual(pages(await search({ query: 'node' })), ['https://example.com/docs/guides/install/']);
      assert.deepEqual(pages(await search({ query: 'node', language: 'vi' })), ['https://example.com/docs/vi/guides/install/']);
      assert.deepEqual(pages(await search({ query: 'node', language: 'ja' })), ['https://example.com/docs/ja/guides/install/']);
      assert.match(await search({ query: 'キャッシュ', language: 'ja' }), /^Results in 日本語 \(`ja`\):\n\n1\. 設定\n {3}https:\/\/example\.com\/docs\/ja\/guides\/settings\/\n {3}設定ファイルを変更します。キャッシュを/);
      assert.match(await search({ query: 'duong ngan', language: 'vi' }), /^Results in Tiếng Việt \(`vi`\):\n\n1\. Mẹo\n/);
      assert.match(await search({ query: 'lodz' }), /^Results in English \(`en`\):\n\n1\. Places\n/);
      // When no page in the language has every word, any word may match, still in that language:
      // English has a page with both, which once kept the Vietnamese search from falling back.
      assert.deepEqual(pages(await search({ query: 'node requirements' })), ['https://example.com/docs/guides/install/']);
      assert.deepEqual(pages(await search({ query: 'node requirements', language: 'vi' })), ['https://example.com/docs/vi/guides/install/']);
      assert.match(await search({ query: 'setup', language: 'ja' }), /^No results for "setup" in 日本語 \(`ja`\)\./);
    } finally {
      await handler.close();
    }
  });
}

test('MCP still reads an index in the old format, as a site built by an older plainnib has', async () => {
  // A version 2 file, made as plainnib made them: MiniSearch's own way of splitting words.
  const old = join(scratch, 'old');
  await writeSite(build, old);
  const current = fileOf('en');
  const docs = Object.values(current.index.storedFields).map((fields, id) => ({ id, ...(fields as Omit<SearchDoc, 'id'>) }));
  const search = new MiniSearch<SearchDoc>(current.options);
  search.addAll(docs);
  const file: SearchFile = { version: 2, options: current.options, searchOptions: current.searchOptions, index: search.toJSON() };
  await writeFile(join(old, '_plainnib', 'search.json'), JSON.stringify(file));

  const index = loadSearchFile(file);
  assert.equal(index.sections, true);
  assert.equal(index.search('install', 1)[0]?.path, 'guides/install');
  // Its words keep their accents, as they were written.
  assert.equal(index.search('łódź', 1)[0]?.path, 'guides/places');
  assert.deepEqual(index.search('lodz', 1), []);
  const [hit] = index.search('łódź', 1);
  assert.deepEqual(termSpans(hit?.snippet ?? '', hit?.terms ?? []).map(([start, end]) => hit?.snippet.slice(start, end)), ['Łódź']);

  const handler = createDocsMcpHandler({ site: folderSource(old) });
  try {
    assert.match((await call(handler, 'search_docs', { query: 'install' })).text, /^Results in English \(`en`\):\n\n1\. Install\n/);
    assert.match((await call(handler, 'search_docs', { query: 'node', language: 'ja' })).text, /^Results in 日本語 \(`ja`\):\n\n1\. インストール/);
  } finally {
    await handler.close();
  }
  assert.throws(() => loadSearchFile({ ...file, version: 4 as never }), /made by a different version of plainnib/);
});

// ---- The browser's copies -----------------------------------------------------------------------

test('the browser and Node copies of the search functions are written the same, with the same constants', async () => {
  const app = readFileSync(APP_JS, 'utf8');
  for (const name of SHARED_FUNCTIONS) {
    assert.equal(bare(functionText(app, name)), bare(String(node[name])), `${name} is the same in assets/app.js and src/search/index.ts`);
  }
  const source = readFileSync(new URL('../src/search/index.ts', import.meta.url), 'utf8');
  const nodeConstants = new Function(`${SHARED_CONSTANTS.map((name) => constantText(source, name)).join('\n')}\nreturn { ${SHARED_CONSTANTS.join(', ')} };`)() as Record<string, unknown>;
  const { constants } = browser();
  const value = (constant: unknown) => (constant instanceof RegExp ? `/${constant.source}/${constant.flags}` : constant);
  for (const name of SHARED_CONSTANTS) assert.deepEqual(value(constants[name]), value(nodeConstants[name]), name);
  assert.deepEqual(nodeConstants.LETTERS, node.LETTERS);
  // SPECIAL finds exactly the letters LETTERS has.
  assert.equal(String(nodeConstants.SPECIAL), `/[${Object.keys(node.LETTERS).join('')}]/g`);
});

test('the browser and Node copies give the same answers', () => {
  const search = browser();
  const texts = [
    '',
    'Install the tool',
    'Đường cài đặt, ĐƯỜNG!',
    'Łódź Øresund Straße Ærø Þingvellir Œuvres ı İ ẞ',
    'cafe\u0301 Crème',
    'Node.jsをインストールしてください。設定を変更',
    'ｲﾝｽﾄｰﾙ ｶﾞｲﾄﾞ Ｎｏｄｅ．ｊｓ',
    'ภาษาไทย ที่ตั้ง ພາສາລາວ ភាសាខ្មែរ မြန်မာ',
    '中文搜索 测试 한국어 العربية עברית हिन्दी',
    'iPhone用 3つ 々 〇',
    '😀 emoji 𠮷野家',
  ];
  for (const text of texts) {
    assert.equal(search.foldText(text), foldText(text), text);
    assert.deepEqual(search.searchTerms(text), searchTerms(text), text);
    assert.deepEqual(search.queryWords(text), node.queryWords(text), text);
    const terms = searchTerms(text).slice(0, 4);
    assert.deepEqual(search.termSpans(text, terms), termSpans(text, terms), text);
    assert.equal(search.makeSnippet(text.repeat(20), terms, 60), node.makeSnippet(text.repeat(20), terms, 60), text);
  }
});

test('the browser searches the index of its page\'s language', () => {
  const { searchLanguage } = browser();
  const pages = [...build.files.keys()].filter((path) => path.endsWith('.html'));
  assert.ok(pages.length > 10);
  for (const file of pages) {
    const lang = /<html lang="([^"]*)"/.exec(String(build.files.get(file)?.data))?.[1] ?? '';
    const path = file.replace(/index\.html$/, '');
    const language = searchLanguage(lang, path);
    // Every page, a copy of a page not yet translated too, searches its own language.
    assert.equal(language, lang === 'en' ? '' : lang, file);
    assert.ok(build.files.has(`_plainnib/search${language ? `.${language}` : ''}.json`), file);
  }
  // The "not found" page, in the default language, may be shown at any address.
  assert.equal(searchLanguage('en', 'vi/missing/'), '');
  assert.equal(searchLanguage('vi', 'VI/guides/'), 'vi');
  // A site without translations whose folder has a language's name asks for a file it doesn't
  // have, and then the browser falls back to search.json.
  assert.equal(searchLanguage('en', 'en/guide/'), 'en');
});

// ---- Speed --------------------------------------------------------------------------------------

test('a 1,000-page site in Japanese answers each search in under 100 ms, a 20-pair search too', async (t) => {
  // Pages read like real Japanese docs: everyday words and the docs' own words in kanji and
  // katakana, joined by particles and verb endings, then a long tail of rarer words, each used
  // about 1/n as often as the most used, as words in real text are.
  const KANJI_WORDS = (
    '設定 検索 構築 配置 更新 削除 追加 確認 変更 使用 機能 画面 文書 項目 表示 入力 出力 実行 環境 変数 関数 名前 場合 方法 ' +
    '手順 説明 値 型 接続 認証 権限 管理 運用 開発 本番 記事 目次 見出し 段落 図 表 一覧 詳細 概要 注意 警告 情報 履歴 版'
  ).split(' ');
  const KATAKANA_WORDS = (
    'インストール サーバー クライアント キャッシュ ページ ファイル フォルダー テーマ リンク ボタン エラー バージョン コマンド ' +
    'オプション データ ユーザー アカウント トークン リクエスト レスポンス ヘッダー クエリ セクション テーブル リスト レイアウト ' +
    'サイドバー フッター バナー フィード リリース ブランチ ネットワーク タイムアウト キュー ワーカー タスク ジョブ イベント ' +
    'メッセージ チャンネル ストリーム モジュール パッケージ スクリプト スタイル フォント アイコン フォーム フィルター ログ'
  ).split(' ');
  const PARTICLES = ['は', 'が', 'を', 'に', 'で', 'と', 'の', 'も', 'から', 'まで', 'へ', 'や'];
  const ENDINGS = ['します', 'しました', 'できます', 'されます', 'です', 'してください', 'する', 'した', 'ありません', 'あります', 'います'];
  // Common kanji and katakana, from which the rarer words are made.
  const KANJI =
    '日一国会人年大十二本中長出三同時政事自行社見月分議後前民生連五発間対上部東者党地合市業内相方四定今回新場金員九入選立開手米力学問高代明実円関決子動京全目表戦経通外最言氏現理調体化田当八六約主題下首意法不来作性的要用制治度務強気小七成期公持野協取都和統以機平総加山思家話世受区領多県続進正安設保改数記院女初北午指権心界支第産結百派点教報済書府活原先共得解名交資予川向際査勝面委告軍文反元重近千考判認画海参売利組知案道信策集在件団別物側任引使求所次水半品昨論計死官増係感特情投示変打男基私各始島直両朝革価式確村提運終挙果西勢減台広容必応演電歳住争談能無再位置企真流格有疑口過局少放税検藤町常校料沢裁状工建語球営空職証土与急止送援供可役構木割聞身費付施切由説転食比難防補車優夫研収断井何南石足違消境神番規術護展態導鮮備宅害配副算視条幹独警宮究育席輸訪楽起万着乗店述残想線率病農州武声質念待試族象銀域助労例衛然早張映限親額監環験追審商葉義伝働形景落欧担好退準賞訴辺造英被株頭技低毎医復仕去姿味負閣韓渡失移差衆個門写評課末守若脳極種美岡影命含福蔵量望松非撃佐核観察整段横融型白深字答夜製票況音申様財港識注呼渉達良響阪帰針専推妻請座';
  const KANA = 'アイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワン';
  let seed = 11;
  /** A number from 0 to 1, the same ones on every run. */
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const pick = (list: string[] | string) => list[Math.floor(random() * list.length)] ?? '';
  const vocabulary = new Set([...KANJI_WORDS, ...KATAKANA_WORDS]);
  while (vocabulary.size < 2000) {
    vocabulary.add(
      random() < 0.6
        ? Array.from({ length: 2 + Math.floor(random() * 2) }, () => pick(KANJI)).join('')
        : Array.from({ length: 3 + Math.floor(random() * 4) }, () => pick(KANA)).join(''),
    );
  }
  const VOCABULARY = [...vocabulary];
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
  /** About `count` words in sentences: words joined by particles, every fourth ending a sentence. */
  const sentences = (count: number) => {
    let text = '';
    for (let i = 0; i < count; i++) text += word() + (i % 4 === 3 ? `${pick(ENDINGS)}。` : pick(PARTICLES));
    return `${text}${pick(ENDINGS)}。`;
  };
  const big = join(scratch, 'big-ja');
  const pages: Record<string, string> = { 'index.md': '# Home\n\nA generated site of a thousand pages in Japanese.' };
  for (let folder = 0; folder < 10; folder++) {
    for (let page = 0; page < 100; page++) {
      const parts = [`# トピック ${folder}-${page} ${word()}`, '', `${sentences(40)}目印${folder * 100 + page}。`];
      for (let heading = 0; heading < 5; heading++) parts.push('', `## ${word()}${word()} ${heading}`, '', sentences(80), '', sentences(60), '', sentences(40));
      pages[`area-${folder}/page-${page}.ja.md`] = parts.join('\n');
    }
  }
  await writeContent(big, { title: 'Big', search: { server: true }, i18n: { defaultLanguage: 'en', languages: ['en', 'ja'] } }, pages);
  const started = performance.now();
  const site = await buildSite(big, { renderer });
  assert.equal(site.pages.length, 1001);
  const bigDist = join(scratch, 'big-ja-dist');
  await writeSite(site, bigDist);
  const megabytes = (String(site.files.get(indexFile('ja'))?.data).length / 1e6).toFixed(1);
  t.diagnostic(`built 1,001 pages in ${Math.round(performance.now() - started)} ms; search.ja.json has ${megabytes} million characters`);

  // Twenty-one characters of a sentence of one section of one page: twenty pairs, which must all match.
  const page517 = pages['area-5/page-17.ja.md'] ?? '';
  const phrase = /[^。\s\w#-]{21}/u.exec(page517.slice(page517.indexOf('\n## ')))?.[0] ?? '';
  assert.deepEqual(node.queryWords(phrase).length, 1, 'the phrase is one run, without punctuation');
  assert.equal(searchTerms(phrase).length, 20, phrase);
  const japanese = page517.replace(/[^\p{scx=Han}\p{scx=Katakana}\p{scx=Hiragana}]/gu, '');
  const asked = (q: string, more: Record<string, string> = {}) => new URLSearchParams({ q, lang: 'ja', ...more }).toString();
  const queries = [
    asked(phrase),
    asked('目印517'),
    asked('インストール'),
    asked('設定'),
    asked('設'),
    asked('キャッシュ サーバー'),
    asked('キャッシュを有効にするにはサーバーを再起動'),
    asked('インストールの手順を確認してから、サーバーの設定を変更します'),
    // Twenty words; a long run of kanji whose pairs are rare; Latin and Japanese.
    asked('設定 検索 構築 配置 更新 削除 追加 確認 変更 使用 機能 画面 文書 項目 表示 入力 出力 実行 環境 変数'),
    asked('鮮備宅害配副算視条幹独警宮究育席輸訪楽起万'),
    asked('node インストール'),
    asked('キャッシュ', { section: 'area-3' }),
    asked('設定', { limit: '20' }),
    // A long pasted passage: only its first twenty pairs count.
    asked(japanese.slice(300, 500)),
    asked(japanese.slice(300, 500).replaceAll('の', 'x')),
  ];

  /** Times each query once warm: the best of three runs, so other tests running can't make one look slow. */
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
      assert.ok(took < within(100), `${label}: ${new URLSearchParams(query).get('q')} took ${Math.round(took)} ms`);
      if (query === asked(phrase) || query === asked('目印517')) assert.equal(hits[0]?.url.replace(/#.*$/, ''), '/ja/area-5/page-17/', 'the right page comes first');
    }
    t.diagnostic(`${label}: slowest of ${queries.length} searches took ${slowest.toFixed(1)} ms`);
  };

  const handler = createDocsSearchHandler({ site: bigDist });
  await time('createDocsSearchHandler', (query) => ask(handler, `?${query}`));
  const served = await startServe(bigDist, { port: PORT, host: '127.0.0.1', log: () => {} });
  try {
    await time('serve', (query) => fetch(`${served.searchUrl}?${query}`));
  } finally {
    await served.close();
  }

  // The browser gives the same results.
  const search = browser();
  const index = browserIndex(JSON.parse(String(site.files.get(indexFile('ja'))?.data)) as SearchFile, search);
  for (const query of queries) {
    const params = new URLSearchParams(query);
    const expected = search.searchHere(index, params.get('q') ?? '', params.get('section') ?? '', Number(params.get('limit') ?? SHOWN_RESULTS));
    assert.deepEqual(shown(await results(await ask(handler, `?${query}`))), expected, params.get('q') ?? '');
  }
});
