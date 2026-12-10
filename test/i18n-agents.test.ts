// Translations for agents: llms files and Markdown copies per language, the languages in
// pages.json, and the MCP tools' `language`, through each way the MCP server loads a site.

import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildSite, writeSite, type PagesFile, type SiteBuild } from '../src/build.ts';
import { createDocsMcpHandler, type DocsMcpHandler } from '../src/mcp/http.ts';
import { buildSource, folderSource, urlSource, type DocsSource } from '../src/mcp/source.ts';
import { MarkdownRenderer } from '../src/markdown/render.ts';
import { folderFiles, listen, serveStatic } from '../src/server/static.ts';

const DOT = fileURLToPath(new URL('./fixtures/i18n-dot', import.meta.url));
const DIR = fileURLToPath(new URL('./fixtures/i18n-dir', import.meta.url));
/** The only port these tests start a server on; `listen` moves up from it if it is taken. */
const PORT = 4181;

let scratch: string;
let dot: SiteBuild;
let dir: SiteBuild;
/** The dot fixture's build, written to a folder. */
let dist: string;
let server: Server;
/** Where `server` serves `dist`, under a sub-path as the site's address has. */
let origin: string;
const renderer = new MarkdownRenderer();

before(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'plainnib-i18n-agents-'));
  dot = await buildSite(DOT, { renderer });
  dir = await buildSite(DIR, { renderer });
  dist = join(scratch, 'dist');
  await writeSite(dot, dist);
  const files = folderFiles(dist);
  server = createServer((req, res) => void serveStatic(req, res, { base: '/docs/', source: files }));
  origin = `http://127.0.0.1:${await listen(server, PORT, '127.0.0.1')}`;
});
after(async () => {
  server.closeAllConnections();
  await new Promise((done) => server.close(done));
  await renderer.dispose();
  await rm(scratch, { recursive: true, force: true });
});

const text = (build: SiteBuild, path: string) => {
  const data = build.files.get(path)?.data;
  assert.ok(data !== undefined, `the build has ${path}`);
  return typeof data === 'string' ? data : Buffer.from(data).toString('utf8');
};
const pagesFile = (build: SiteBuild) => JSON.parse(text(build, '_plainnib/pages.json')) as PagesFile;

/** Writes a content folder of its own, with a `plainnib.json` made from `config`. */
async function content(config: object, files: Record<string, string>): Promise<string> {
  const folder = await mkdtemp(join(scratch, 'site-'));
  for (const [path, data] of Object.entries({ 'plainnib.json': JSON.stringify(config), ...files })) {
    await mkdir(dirname(join(folder, path)), { recursive: true });
    await writeFile(join(folder, path), data);
  }
  return folder;
}

// ---- llms files ---------------------------------------------------------------------------------

for (const [layout, build] of [['dot', () => dot], ['dir', () => dir]] as const) {
  test(`${layout}: each language has its own llms files, and only those`, () => {
    const files = [...build().files.keys()].filter((path) => /(^|\/)llms(-full)?\.txt$/.test(path)).sort();
    assert.deepEqual(files, [
      'guides/llms-full.txt',
      'ja/guides/llms-full.txt',
      'ja/llms-full.txt',
      'ja/llms.txt',
      'llms-full.txt',
      'llms.txt',
      'vi/guides/llms-full.txt',
      'vi/llms-full.txt',
      'vi/llms.txt',
    ]);
  });

  test(`${layout}: llms.txt holds the default language's pages, and names the other languages' lists`, () => {
    const notes = layout === 'dot' ? ['- [Notes v2](https://example.com/docs/notes.v2.md)'] : [];
    assert.equal(
      text(build(), 'llms.txt'),
      [
        '# Docs',
        '',
        'These are the pages in English. Other languages have their own list: [Tiếng Việt](https://example.com/docs/vi/llms.txt), [日本語](https://example.com/docs/ja/llms.txt).',
        '',
        '## Docs',
        '',
        '- [Welcome](https://example.com/docs/index.md): Docs in three languages.',
        '- [About](https://example.com/docs/about.md)',
        ...notes,
        '',
        '## Guides',
        '',
        '- [Guides, every page in one file](https://example.com/docs/guides/llms-full.txt): the whole section as Markdown',
        '- [Install](https://example.com/docs/guides/installing.md)',
        '- [Setup](https://example.com/docs/guides/setup.md)',
        '',
      ].join('\n'),
    );
  });

  test(`${layout}: another language's llms.txt holds its translations, with its addresses, section titles and files`, () => {
    assert.equal(
      text(build(), 'vi/llms.txt'),
      [
        '# Docs',
        '',
        'These are the pages in Tiếng Việt. Other languages have their own list: [English](https://example.com/docs/llms.txt), [日本語](https://example.com/docs/ja/llms.txt).',
        '',
        '## Docs',
        '',
        '- [Chào mừng](https://example.com/docs/vi.md)',
        '',
        '## Hướng dẫn',
        '',
        '- [Hướng dẫn, every page in one file](https://example.com/docs/vi/guides/llms-full.txt): the whole section as Markdown',
        '- [Cài đặt](https://example.com/docs/vi/guides/installing.md)',
        '- [Mẹo](https://example.com/docs/vi/guides/meo.md)',
        '',
      ].join('\n'),
    );
    // Japanese has one translated page, and no _meta of its own, so its section keeps the English title.
    assert.match(text(build(), 'ja/llms.txt'), /^# Docs\n\nThese are the pages in 日本語\. Other languages have their own list: \[English\]\(https:\/\/example\.com\/docs\/llms\.txt\), \[Tiếng Việt\]\(https:\/\/example\.com\/docs\/vi\/llms\.txt\)\.\n\n## Guides\n\n/);
    assert.match(text(build(), 'ja/llms.txt'), /- \[インストール\]\(https:\/\/example\.com\/docs\/ja\/guides\/installing\.md\)\n$/);
  });

  test(`${layout}: llms-full.txt and the section files hold one language's pages, under its home page`, () => {
    const urlsIn = (file: string) => [...text(build(), file).matchAll(/^URL: (.*)$/gm)].map((match) => match[1]);
    const notes = layout === 'dot' ? ['https://example.com/docs/notes.v2/'] : [];
    assert.deepEqual(urlsIn('llms-full.txt'), [
      'https://example.com/docs/',
      'https://example.com/docs/guides/installing/',
      'https://example.com/docs/guides/setup/',
      'https://example.com/docs/about/',
      ...notes,
    ]);
    assert.deepEqual(urlsIn('vi/llms-full.txt'), ['https://example.com/docs/vi/', 'https://example.com/docs/vi/guides/installing/', 'https://example.com/docs/vi/guides/meo/']);
    assert.deepEqual(urlsIn('ja/llms-full.txt'), ['https://example.com/docs/ja/guides/installing/']);
    assert.deepEqual(urlsIn('guides/llms-full.txt'), ['https://example.com/docs/guides/installing/', 'https://example.com/docs/guides/setup/']);
    assert.deepEqual(urlsIn('vi/guides/llms-full.txt'), ['https://example.com/docs/vi/guides/installing/', 'https://example.com/docs/vi/guides/meo/']);
    assert.ok(text(build(), 'llms-full.txt').startsWith('# Docs\n\nEvery page of https://example.com/docs/, one after another.\n\n# Welcome\n'));
    assert.ok(text(build(), 'vi/llms-full.txt').startsWith('# Docs\n\nEvery page of https://example.com/docs/vi/, one after another.\n\n# Chào mừng\n'));
    assert.ok(text(build(), 'vi/guides/llms-full.txt').startsWith('# Docs: Hướng dẫn\n\nEvery page of the "Hướng dẫn" section of https://example.com/docs/vi/, one after another.\n\n# Cài đặt\n'));
  });
}

test('a language with nothing translated yet still has its llms files, and names are written as text', async () => {
  const folder = await content(
    { title: 'Docs', i18n: { defaultLanguage: 'en', languages: ['en', 'fr'], names: { fr: 'Fr [*x*](javascript:y)' } } },
    { 'index.md': '# Home\n', 'guides/a.md': '# A\n' },
  );
  const site = await buildSite(folder, { renderer });
  // The only warning is that "fr" has no interface strings.
  assert.deepEqual(site.warnings.length, 1);
  assert.match(site.warnings[0] ?? '', /"i18n" has no "text", so the pages in "fr"/);
  // Without "url", the files use paths.
  assert.equal(
    text(site, 'llms.txt'),
    '# Docs\n\nThese are the pages in English. Other languages have their own list: [Fr \\[\\*x\\*\\](javascript:y)](/fr/llms.txt).\n\n## Docs\n\n- [Home](/index.md)\n\n## Guides\n\n- [Guides, every page in one file](/guides/llms-full.txt): the whole section as Markdown\n- [A](/guides/a.md)\n',
  );
  assert.equal(text(site, 'fr/llms.txt'), '# Docs\n\nThese are the pages in Fr \\[\\*x\\*]\\(javascript:y). Other languages have their own list: [English](/llms.txt).\n');
  assert.equal(text(site, 'fr/llms-full.txt'), '# Docs\n\nEvery page of /fr/, one after another.\n\n');
  assert.equal(site.files.has('fr/guides/llms-full.txt'), false);
});

test('without i18n, llms.txt names no languages and pages.json lists none', async () => {
  const site = await buildSite(await content({ title: 'Docs' }, { 'index.md': '# Home\n', 'vi/a.md': '# A\n' }), { renderer });
  assert.equal(text(site, 'llms.txt'), '# Docs\n\n## Docs\n\n- [Home](/index.md)\n\n## Vi\n\n- [Vi, every page in one file](/vi/llms-full.txt): the whole section as Markdown\n- [A](/vi/a.md)\n');
  assert.equal(site.files.has('vi/llms.txt'), false);
  assert.equal('languages' in pagesFile(site), false);
});

// ---- Markdown copies ----------------------------------------------------------------------------

for (const [layout, build] of [['dot', () => dot], ['dir', () => dir]] as const) {
  test(`${layout}: each translation has its Markdown copy at its address, and copies of untranslated pages have none`, () => {
    const site = build();
    const copies = [...site.files.keys()].filter((path) => path.endsWith('.md')).sort();
    const notes = layout === 'dot' ? ['notes.v2.md'] : [];
    assert.deepEqual(copies, ['about.md', 'guides/installing.md', 'guides/setup.md', 'index.md', 'ja/guides/installing.md', ...notes, 'vi.md', 'vi/guides/installing.md', 'vi/guides/meo.md']);
    // pages.json names each page's own copy.
    for (const page of pagesFile(site).pages) assert.ok(site.files.has(page.markdown), page.markdown);
    // Every link to a Markdown copy, in the copies and the llms files, goes to one that was made.
    for (const [path, file] of site.files) {
      if (!/\.(md|txt)$/.test(path)) continue;
      for (const [, target] of String(file.data).matchAll(/\(https:\/\/example\.com\/docs\/([^)#]*\.(?:md|txt))/g)) {
        assert.ok(site.files.has(target as string), `${path} links to ${target}`);
      }
    }
  });

  test(`${layout}: a translation's Markdown copy links to its language's copies, and to the original's where there is none`, () => {
    const links = (path: string) => [...text(build(), path).matchAll(/\]\((https:\/\/example\.com\/docs\/[^)]*)\)/g)].map((match) => match[1]);
    const image = layout === 'dot' ? 'https://example.com/docs/guides/diagram.svg' : 'https://example.com/docs/vi/guides/diagram.svg';
    assert.deepEqual(links('vi/guides/installing.md'), [
      image,
      'https://example.com/docs/guides/setup.md',
      'https://example.com/docs/vi/guides/meo.md',
      'https://example.com/docs/ja/guides/installing.md',
    ]);
    assert.deepEqual(links('vi.md'), ['https://example.com/docs/vi/guides/installing.md']);
    assert.deepEqual(links('vi/guides/meo.md'), ['https://example.com/docs/vi/guides/installing.md']);
  });
}

// ---- pages.json ---------------------------------------------------------------------------------

test('pages.json lists the languages, the default first and marked', () => {
  const languages = [{ code: 'en', name: 'English', default: true }, { code: 'vi', name: 'Tiếng Việt' }, { code: 'ja', name: '日本語' }];
  for (const build of [dot, dir]) {
    const file = pagesFile(build);
    assert.equal(file.version, 1);
    assert.deepEqual(file.languages, languages);
    assert.deepEqual(Object.keys(file), ['version', 'title', 'description', 'url', 'languages', 'pages']);
  }
});

// ---- MCP ----------------------------------------------------------------------------------------

let nextId = 1;
async function rpc(handler: DocsMcpHandler, method: string, params: object) {
  const response = await handler.fetch(
    new Request('http://localhost/mcp', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18' },
      body: JSON.stringify({ jsonrpc: '2.0', id: nextId++, method, params }),
    }),
  );
  const body = await response.text();
  const json = body.startsWith('{') ? body : (/^data: (.*)$/m.exec(body)?.[1] ?? 'null');
  return JSON.parse(json) as {
    result?: {
      content?: { text: string }[];
      isError?: boolean;
      tools?: { name: string; description: string; inputSchema: { properties: Record<string, { description?: string }> } }[];
    };
  };
}
const call = async (handler: DocsMcpHandler, name: string, args: object) => {
  const { result } = await rpc(handler, 'tools/call', { name, arguments: args });
  return { text: result?.content?.[0]?.text ?? '', isError: result?.isError === true };
};

const LANGUAGES = 'Languages: English (`en`, the default), Tiếng Việt (`vi`), 日本語 (`ja`).';

const loaders: [string, () => DocsSource][] = [
  ['a build in memory', () => buildSource(dot)],
  ['a built folder', () => folderSource(dist)],
  ['a site on the web', () => urlSource(`${origin}/docs/`)],
];

for (const [name, source] of loaders) {
  test(`MCP from ${name}: the tools name the languages, and list_pages lists one language at a time`, async () => {
    const handler = createDocsMcpHandler({ site: source() });
    try {
      const tools = (await rpc(handler, 'tools/list', {})).result?.tools ?? [];
      assert.deepEqual(tools.map((tool) => tool.name), ['list_pages', 'read_page', 'search_docs']);
      for (const tool of tools) {
        assert.equal(
          tool.inputSchema.properties.language?.description,
          'The language of the docs to use. One of: en (English, the default), vi (Tiếng Việt), ja (日本語). Without it, the default language',
          tool.name,
        );
      }

      const english = await call(handler, 'list_pages', {});
      assert.ok(english.text.startsWith(`Docs: 5 pages in English (\`en\`).\n${LANGUAGES} Pass language to list another.\n\n## Docs\n- Welcome: https://example.com/docs/\n`), english.text);
      assert.doesNotMatch(english.text, /\/vi\/|\/ja\//);
      assert.equal(
        (await call(handler, 'list_pages', { language: 'vi' })).text,
        [
          'Docs: 3 pages in Tiếng Việt (`vi`). Pages not yet translated are listed in the default language only.',
          `${LANGUAGES} Pass language to list another.`,
          '',
          '## Docs',
          '- Chào mừng: https://example.com/docs/vi/',
          '',
          '## Hướng dẫn (`guides`)',
          '- Cài đặt: https://example.com/docs/vi/guides/installing/',
          '- Mẹo: https://example.com/docs/vi/guides/meo/',
        ].join('\n'),
      );
      // Codes are matched without regard to capitals.
      assert.match((await call(handler, 'list_pages', { language: 'JA' })).text, /^Docs: 1 page in 日本語 \(`ja`\)\.[^]*\n## Guides \(`guides`\)\n- インストール: https:\/\/example\.com\/docs\/ja\/guides\/installing\/$/);
      const unknown = await call(handler, 'list_pages', { language: 'fr' });
      assert.equal(unknown.isError, true);
      assert.equal(unknown.text, `There is no language "fr". ${LANGUAGES}`);
    } finally {
      await handler.close();
    }
  });

  test(`MCP from ${name}: read_page finds a page's version in a language, and names its other languages`, async () => {
    const handler = createDocsMcpHandler({ site: source() });
    const read = (args: object) => call(handler, 'read_page', args);
    try {
      // Without language, an address finds its page, in whichever language it is.
      const install = await read({ url: '/docs/guides/installing/' });
      assert.ok(install.text.startsWith('# Install\n\nURL: https://example.com/docs/guides/installing/\nLanguage: English (`en`). Also in Tiếng Việt (`vi`) and 日本語 (`ja`): pass language to read one.\n\n![Diagram]'), install.text);
      assert.match((await read({ url: 'https://example.com/docs/vi/guides/installing/' })).text, /^# Cài đặt\n\nURL: https:\/\/example\.com\/docs\/vi\/guides\/installing\/\nLanguage: Tiếng Việt \(`vi`\)\. Also in English \(`en`\) and 日本語 \(`ja`\)/);

      // With language, the address may leave out the language, or name another one.
      for (const url of ['guides/installing', '/docs/guides/installing/', 'https://example.com/docs/ja/guides/installing/', 'vi/guides/installing.md']) {
        const page = await read({ url, language: 'vi' });
        assert.ok(page.text.startsWith('# Cài đặt\n\nURL: https://example.com/docs/vi/guides/installing/\n'), url);
      }
      assert.equal(
        (await read({ url: '/', language: 'vi' })).text,
        '# Chào mừng\n\nURL: https://example.com/docs/vi/\nLanguage: Tiếng Việt (`vi`). Also in English (`en`): pass language to read one.\n\nBắt đầu với [hướng dẫn cài đặt](https://example.com/docs/vi/guides/installing.md).\n',
      );
      assert.equal(
        (await read({ url: 'guides/meo', language: 'vi' })).text,
        '# Mẹo\n\nURL: https://example.com/docs/vi/guides/meo/\nLanguage: Tiếng Việt (`vi`). Only in this language.\n\nMột trang chỉ có tiếng Việt. Quay lại [cài đặt](https://example.com/docs/vi/guides/installing.md).\n',
      );

      // A page not yet translated gives the original, saying so.
      assert.ok(
        (await read({ url: 'guides/setup', language: 'vi' })).text.startsWith(
          '# Setup\n\nURL: https://example.com/docs/guides/setup/\nLanguage: English (`en`), as this page isn\'t translated into Tiếng Việt (`vi`) yet.\n\nGo back to',
        ),
      );
      const welcome = /^# Welcome\n\nURL: https:\/\/example\.com\/docs\/\nLanguage: English \(`en`\), as this page isn't translated into 日本語 \(`ja`\) yet\. Also in Tiếng Việt \(`vi`\): pass language to read one\.\n/;
      assert.match((await read({ url: '/', language: 'ja' })).text, welcome);
      // The address where the site shows a page not yet translated finds the original too, with or without language.
      assert.match((await read({ url: '/ja/', language: 'ja' })).text, welcome);
      assert.match((await read({ url: 'https://example.com/docs/ja/' })).text, welcome);
      assert.match((await read({ url: '/docs/VI/guides/setup/' })).text, /^# Setup\n\nURL: https:\/\/example\.com\/docs\/guides\/setup\/\nLanguage: English \(`en`\), as this page isn't translated into Tiếng Việt \(`vi`\) yet\.\n/);
      assert.match((await read({ url: 'vi/guides/setup', language: 'ja' })).text, /^# Setup\n\nURL: https:\/\/example\.com\/docs\/guides\/setup\/\nLanguage: English \(`en`\), as this page isn't translated into 日本語 \(`ja`\) yet\.\n/);

      // A page only in another language, or in none, is an error that says where to look.
      const onlyVi = await read({ url: 'vi/guides/meo', language: 'en' });
      assert.equal(onlyVi.isError, true);
      assert.equal(onlyVi.text, 'The page at "vi/guides/meo" isn\'t in English (`en`). It is in Tiếng Việt (`vi`).');
      assert.equal((await read({ url: 'guides/meo', language: 'ja' })).text, 'The page at "guides/meo" isn\'t in 日本語 (`ja`). It is in Tiếng Việt (`vi`).');
      const missing = await read({ url: 'guides/meo' });
      assert.equal(missing.isError, true);
      assert.match(missing.text, /^There is no page at "guides\/meo"\. Close matches:\n- Mẹo: https:\/\/example\.com\/docs\/vi\/guides\/meo\//);
      const nowhere = await read({ url: 'guides/nothing-here', language: 'ja' });
      assert.equal(nowhere.isError, true);
      assert.match(nowhere.text, /^There is no page at "guides\/nothing-here" in 日本語 \(`ja`\)\./);
      assert.doesNotMatch(nowhere.text, /\/vi\//, 'close matches are in the language asked for, or the default one');
      // Close matches found by words are searched in the language asked for: these are only in Vietnamese.
      const tips = await read({ url: 'mẹo-tiếng-việt', language: 'vi' });
      assert.equal(tips.isError, true);
      assert.equal(tips.text, 'There is no page at "mẹo-tiếng-việt" in Tiếng Việt (`vi`). Close matches:\n- Mẹo: https://example.com/docs/vi/guides/meo/');
      assert.equal((await read({ url: 'guides/installing', language: 'de' })).text, `There is no language "de". ${LANGUAGES}`);
    } finally {
      await handler.close();
    }
  });

  test(`MCP from ${name}: search_docs searches one language, the default unless asked, and counts the limit after`, async () => {
    const handler = createDocsMcpHandler({ site: source() });
    const search = (args: object) => call(handler, 'search_docs', args);
    try {
      // "Node" is on the install page in every language.
      assert.equal(
        (await search({ query: 'node' })).text,
        `Results in English (\`en\`):\n\n1. Install › Requirements\n   https://example.com/docs/guides/installing/#requirements\n   You need Node.\n\n${LANGUAGES} Pass language to search another.`,
      );
      const vi = await search({ query: 'node', language: 'vi', limit: 1 });
      assert.match(vi.text, /^Results in Tiếng Việt \(`vi`\):\n\n1\. Cài đặt › Yêu cầu\n {3}https:\/\/example\.com\/docs\/vi\/guides\/installing\/#/);
      assert.ok(vi.text.endsWith(`\n\n${LANGUAGES} Pass language to search another. Pages not yet translated are searched in the default language only.`), vi.text);
      assert.match((await search({ query: 'node', language: 'ja', section: 'guides' })).text, /^Results in 日本語 \(`ja`\):\n\n1\. インストール › 必要なもの\n {3}https:\/\/example\.com\/docs\/ja\/guides\/installing\/#requirements\n/);
      // "Mẹo" is only in Vietnamese; "Setup" isn't translated.
      assert.match((await search({ query: 'mẹo' })).text, /^No results for "mẹo" in English \(`en`\)\.\n\nLanguages: /);
      assert.match((await search({ query: 'mẹo', language: 'vi' })).text, /^Results in Tiếng Việt \(`vi`\):\n\n1\. Mẹo\n/);
      assert.match((await search({ query: 'setup', language: 'vi', section: 'guides' })).text, /^No results for "setup" in Tiếng Việt \(`vi`\) in the "guides" section\.\n\n/);
      const unknown = await search({ query: 'node', language: 'pt-BR' });
      assert.equal(unknown.isError, true);
      assert.equal(unknown.text, `There is no language "pt-BR". ${LANGUAGES}`);
    } finally {
      await handler.close();
    }
  });
}

test('MCP from a site built before languages were listed: one language, with every page, as before', async () => {
  const old = join(scratch, 'old');
  await writeSite(dot, old);
  const file = JSON.parse(await readFile(join(old, '_plainnib', 'pages.json'), 'utf8')) as PagesFile;
  // Before pages.json listed languages; and before pages had one.
  delete file.languages;
  file.pages = file.pages.map(({ language: _, ...page }) => page as never);
  await writeFile(join(old, '_plainnib', 'pages.json'), JSON.stringify(file));
  const handler = createDocsMcpHandler({ site: folderSource(old) });
  try {
    const tools = (await rpc(handler, 'tools/list', {})).result?.tools ?? [];
    assert.equal(tools.some((tool) => 'language' in (tool.inputSchema.properties ?? {})), false, 'docs in one language take no language');
    const list = await call(handler, 'list_pages', {});
    assert.match(list.text, /^Docs: 9 pages\.\n\n## Docs\n- Welcome: /);
    assert.match(list.text, /- Mẹo: https:\/\/example\.com\/docs\/vi\/guides\/meo\//);
    assert.match((await call(handler, 'read_page', { url: 'vi/guides/meo' })).text, /^# Mẹo\n\nURL: https:\/\/example\.com\/docs\/vi\/guides\/meo\/\n\nMột/);
    assert.match((await call(handler, 'search_docs', { query: 'node', limit: 3 })).text, /^1\. /);
  } finally {
    await handler.close();
  }
});

test('MCP without i18n: the tools take no language, and one passed anyway changes nothing', async () => {
  const site = await buildSite(await content({ title: 'Docs', url: 'https://example.com/' }, { 'index.md': '# Home\n\nInstall it.\n', 'a.md': '# A\n\nInstall more.\n' }), { renderer });
  const handler = createDocsMcpHandler({ site: buildSource(site) });
  try {
    const tools = (await rpc(handler, 'tools/list', {})).result?.tools ?? [];
    assert.equal(tools.some((tool) => 'language' in (tool.inputSchema.properties ?? {})), false);
    assert.doesNotMatch(tools.map((tool) => tool.description).join('\n'), /language/);
    for (const [name, args] of [['list_pages', {}], ['read_page', { url: 'a' }], ['search_docs', { query: 'install' }]] as const) {
      const plain = await call(handler, name, args);
      assert.deepEqual(await call(handler, name, { ...args, language: 'vi' }), plain, name);
      assert.doesNotMatch(plain.text, /Language|languages/, name);
    }
  } finally {
    await handler.close();
  }
});

test('a page list whose languages are not a list of codes and names is refused', async () => {
  const bad = join(scratch, 'bad');
  await writeSite(dot, bad);
  const file = JSON.parse(await readFile(join(bad, '_plainnib', 'pages.json'), 'utf8')) as Record<string, unknown>;
  await writeFile(join(bad, '_plainnib', 'pages.json'), JSON.stringify({ ...file, languages: [{ code: 'en' }] }));
  await assert.rejects(folderSource(bad).load(), /is not a plainnib page list, or was made by a different version\. Rebuild the site\./);
});
