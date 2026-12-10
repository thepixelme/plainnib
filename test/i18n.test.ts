// Translated content: the `i18n` setting, files in each language with either layout, their
// addresses and sidebars, copies of pages not yet translated, and links that stay in a language.

import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildSite, type PagesFile, type SiteBuild } from '../src/build.ts';
import { loadConfig } from '../src/config.ts';
import { addUntranslatedPages, Languages } from '../src/content/i18n.ts';
import { loadContent } from '../src/content/load.ts';
import { buildTree, type TreeFolder } from '../src/content/tree.ts';
import { MarkdownRenderer } from '../src/markdown/render.ts';

const DOT = fileURLToPath(new URL('./fixtures/i18n-dot', import.meta.url));
const DIR = fileURLToPath(new URL('./fixtures/i18n-dir', import.meta.url));

let scratch: string;
let dot: SiteBuild;
let dir: SiteBuild;
// One renderer for every build, so code highlighting starts once.
const renderer = new MarkdownRenderer();

before(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'plainnib-i18n-'));
  dot = await buildSite(DOT, { renderer });
  dir = await buildSite(DIR, { renderer });
});
after(async () => {
  await renderer.dispose();
  await rm(scratch, { recursive: true, force: true });
});

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;
const text = (build: SiteBuild, path: string) => {
  const data = build.files.get(path)?.data;
  assert.ok(data !== undefined, `the build has ${path}`);
  return typeof data === 'string' ? data : Buffer.from(data).toString('utf8');
};
const pagesOf = (build: SiteBuild) => (JSON.parse(text(build, '_plainnib/pages.json')) as PagesFile).pages;
/** The page's own content, between the title and the end of the article. */
const prose = (html: string) => /<div class="prose"[^>]*>([^]*?)<\/article>/.exec(html)?.[1] ?? '';
/** The build's warnings, less the one for each language when the site gives no strings in it. */
const warningsOf = (build: SiteBuild) => build.warnings.filter((warning) => !warning.startsWith('plainnib.json: "i18n" has no "text"'));
const links = (html: string) => [...prose(html).matchAll(/<a href="([^"]*)"/g)].map((match) => match[1]);
const head = (html: string, pattern: RegExp) => pattern.exec(html)?.[1];

const I18N = { defaultLanguage: 'en', languages: ['en', 'vi', 'ja'] };

/** Writes a content folder in a folder of its own, with the `i18n` setting given, or none for `null`. */
async function writeSite(files: Record<string, string>, i18n: unknown = I18N): Promise<string> {
  const folder = await mkdtemp(join(scratch, 'site-'));
  const all = { 'plainnib.json': json({ title: 'Docs', ...(i18n === null ? {} : { i18n }) }), ...files };
  for (const [path, data] of Object.entries(all)) {
    await mkdir(dirname(join(folder, path)), { recursive: true });
    await writeFile(join(folder, path), data);
  }
  return folder;
}

/** Each sidebar entry as a line: pages as `title /path`, folders as `[title]`, indented by depth. */
function outline(folder: TreeFolder, depth = 0): string[] {
  const pad = '  '.repeat(depth);
  return folder.children.flatMap((node) => {
    if (node.type === 'page') return [`${pad}${node.page.title} /${node.page.path}`];
    if (node.type !== 'folder') return [`${pad}${node.type}`];
    const own = node.index ? ` /${node.index.path}` : '';
    return [`${pad}[${node.title}]${own}`, ...outline(node, depth + 1)];
  });
}

async function treesOf(folder: string) {
  const config = await loadConfig(folder);
  const content = await loadContent(folder, { i18n: new Languages(config.i18n as NonNullable<typeof config.i18n>) });
  addUntranslatedPages(content);
  return { content, tree: (language: string) => outline(buildTree(content, language)) };
}

// ---- The setting --------------------------------------------------------------------------------

test('the i18n setting is read, with "dot" and no names unless given', async () => {
  const folder = await writeSite({ 'index.md': '# Home\n' }, { defaultLanguage: 'vi', languages: ['en', 'vi', 'pt-BR', 'zh-Hans', 'zh-Hant-TW', 'es-419'] });
  const config = await loadConfig(folder);
  assert.deepEqual(config.i18n, {
    defaultLanguage: 'vi',
    languages: ['en', 'vi', 'pt-BR', 'zh-Hans', 'zh-Hant-TW', 'es-419'],
    parser: 'dot',
    names: {},
  });
  const plain = await loadConfig(await writeSite({}, null));
  assert.equal(plain.i18n, undefined);
});

test('a wrong i18n setting stops the build, saying what to write', async () => {
  const cases: [unknown, string][] = [
    ['en', '"i18n" must be an object, such as {"defaultLanguage": "en", "languages": ["en", "vi"]}.'],
    [{ ...I18N, fallback: 'en' }, '"i18n" has "fallback", which isn\'t one of its settings: "defaultLanguage", "languages", "parser", "names", "text".'],
    [{ defaultLanguage: 'en', languages: [] }, '"i18n.languages" must be a list of language codes, the default language\'s included, such as ["en", "vi"].'],
    [
      { defaultLanguage: 'en', languages: ['en', 'VI'] },
      '"i18n.languages" has "VI", which isn\'t a language code. Codes become part of page addresses, so each is a language in 2 or 3 small letters, ' +
        'then optionally a script and a region: "vi", "pt-BR", "zh-Hans", "zh-Hant-TW".',
    ],
    [{ defaultLanguage: 'en', languages: ['en', 'pt-br'] }, '"i18n.languages" has "pt-br", which isn\'t a language code.'],
    [{ defaultLanguage: 'en', languages: ['en', '../x'] }, '"i18n.languages" has "../x", which isn\'t a language code.'],
    [{ defaultLanguage: 'en', languages: ['en', 'vi', 'vi'] }, '"i18n.languages" has "vi" twice. List each language once.'],
    [{ languages: ['en', 'vi'] }, '"i18n" needs "defaultLanguage", the language of files that don\'t name one: one of "en", "vi".'],
    [{ defaultLanguage: 'fr', languages: ['en', 'vi'] }, '"i18n.defaultLanguage" must be one of the codes in "i18n.languages" ("en", "vi"), not "fr".'],
    [
      { ...I18N, parser: 'folder' },
      '"i18n.parser" must be "dot", for translations beside their pages (install.vi.md beside install.md), or "dir", for a folder per language (en/install.md and vi/install.md), not "folder".',
    ],
    [{ ...I18N, names: { fr: 'Français' } }, '"i18n.names" names "fr", which isn\'t one of the codes in "i18n.languages" ("en", "vi", "ja").'],
    [{ ...I18N, names: { vi: '' } }, '"i18n.names"."vi" must be the language\'s name, such as "Tiếng Việt".'],
  ];
  for (const [i18n, message] of cases) {
    const folder = await writeSite({ 'index.md': '# Home\n' }, i18n);
    await assert.rejects(buildSite(folder, { renderer }), (error: Error) => {
      assert.ok(error.message.startsWith(`plainnib.json: ${message}`), `${error.message}\n  should start with\nplainnib.json: ${message}`);
      return true;
    });
  }
});

// ---- Both layouts -------------------------------------------------------------------------------

for (const [layout, build] of [['dot', () => dot], ['dir', () => dir]] as const) {
  test(`${layout}: both fixtures build with one warning, for the string missing on purpose from the Japanese strings`, () => {
    assert.deepEqual(build().warnings, ['i18n/text.json: "ja" has no string for "feedback.thanks", so it is shown in English.']);
  });

  test(`${layout}: the default language has no prefix, the others have their code, and translations take the original's address`, () => {
    const pages = pagesOf(build()).map((page) => `${page.language} /${page.path}`);
    const notes = layout === 'dot' ? ['en /notes.v2'] : [];
    // Each language in its sidebar's order. Copies of untranslated pages aren't listed.
    assert.deepEqual(pages, ['en /', 'en /guides/installing', 'en /guides/setup', 'en /about', ...notes, 'vi /vi', 'vi /vi/guides/installing', 'vi /vi/guides/meo', 'ja /ja/guides/installing']);
    // Every default-language page has a page in each language, the home page included.
    const copies = ['vi/about', 'vi/guides/setup', 'ja', 'ja/about', 'ja/guides/setup', ...(layout === 'dot' ? ['vi/notes.v2', 'ja/notes.v2'] : [])];
    for (const path of copies) assert.ok(build().files.has(`${path}/index.html`), `/${path}/ is built`);
  });

  test(`${layout}: each language has its own sidebar, labelled and ordered by its _meta, with each page's own title`, async () => {
    const { tree } = await treesOf(layout === 'dot' ? DOT : DIR);
    const notes = (code: string) => (layout === 'dot' ? [`Notes v2 /${code}notes.v2`] : []);
    assert.deepEqual(tree('en'), ['Welcome /', '[Guides]', '  Install /guides/installing', '  Setup /guides/setup', 'About /about', ...notes('')]);
    // The top folder's order is Vietnamese; the guides' title is, and their order falls back to English. "Mẹo" is only in Vietnamese.
    assert.deepEqual(tree('vi'), [
      'Chào mừng /vi',
      'About /vi/about',
      '[Hướng dẫn]',
      '  Cài đặt /vi/guides/installing',
      '  Setup /vi/guides/setup',
      '  Mẹo /vi/guides/meo',
      ...notes('vi/'),
    ]);
    // Japanese has no _meta files, so it has English's.
    assert.deepEqual(tree('ja'), ['Welcome /ja', '[Guides]', '  インストール /ja/guides/installing', '  Setup /ja/guides/setup', 'About /ja/about', ...notes('ja/')]);
  });

  test(`${layout}: a page shows its language's sidebar, and <html lang> is its language`, () => {
    const vi = text(build(), 'vi/guides/installing/index.html');
    assert.match(vi, /<html lang="vi"/);
    assert.match(vi, /<a class="brand" href="\/docs\/vi\/">/);
    // The sidebar's pages, before the links and the language menu kept for phones.
    const sidebar = /<nav aria-label="Các trang">([^]*?)(?:<ul class="sidebar-extra">|<\/nav>)/.exec(vi)?.[1] ?? '';
    assert.deepEqual([...sidebar.matchAll(/href="([^"]*)"/g)].map((match) => match[1]), [
      '/docs/vi/',
      '/docs/vi/about/',
      '/docs/vi/guides/installing/',
      '/docs/vi/guides/setup/',
      '/docs/vi/guides/meo/',
      ...(layout === 'dot' ? ['/docs/vi/notes.v2/'] : []),
    ]);
    assert.match(text(build(), 'ja/index.html'), /<html lang="ja"/);
    assert.match(text(build(), 'index.html'), /<html lang="en"/);
    assert.match(text(build(), '404.html'), /<html lang="en"/);
    // The previous and next links stay in the language.
    assert.match(vi, /<a class="prev" rel="prev" href="\/docs\/vi\/about\/">/);
    assert.match(vi, /<a class="next" rel="next" href="\/docs\/vi\/guides\/setup\/">/);
  });

  test(`${layout}: a page not yet translated shows the original with a notice, and points search engines at the original`, () => {
    const setup = text(build(), 'vi/guides/setup/index.html');
    // The notice is in the page's language; the content after it is in the original's.
    assert.match(setup, /<div class="prose" lang="en"><div class="callout callout-info untranslated" role="note" lang="vi">/);
    assert.match(prose(setup), /<p>Trang này chưa được dịch sang Tiếng Việt, nên đang hiển thị bản English\.<\/p>/);
    assert.match(prose(setup), /<p>Go back to <a href=/);
    assert.match(setup, /<h1 lang="en">Setup<\/h1>/);
    assert.equal(head(setup, /<link rel="canonical" href="([^"]*)">/), 'https://example.com/docs/guides/setup/');
    assert.equal(head(setup, /<meta property="og:url" content="([^"]*)">/), 'https://example.com/docs/guides/setup/');
    assert.equal(head(setup, /<link rel="alternate" type="text\/markdown" href="([^"]*)">/), '/docs/guides/setup.md');
    assert.equal(head(setup, /data-copy-markdown="([^"]*)"/), '/docs/guides/setup.md');
    // A language without a name in "names" is called by its own name for itself. The home page has a copy too.
    assert.match(prose(text(build(), 'ja/index.html')), /<p>このページはまだ日本語に翻訳されていないため、English版を表示しています。<\/p>/);
    assert.equal(head(text(build(), 'ja/index.html'), /<link rel="canonical" href="([^"]*)">/), 'https://example.com/docs/');
    // A translation is its own page.
    const install = text(build(), 'vi/guides/installing/index.html');
    assert.doesNotMatch(install, /untranslated/);
    assert.equal(head(install, /<link rel="canonical" href="([^"]*)">/), 'https://example.com/docs/vi/guides/installing/');
  });

  test(`${layout}: copies are left out of search, the llms files, the Markdown copies and pages.json`, () => {
    const site = build();
    // Each language has its own search index.
    const paths = (file: string) => [...new Set([...text(site, file).matchAll(/"path":"([^"]*)"/g)].map((match) => match[1]))].sort();
    assert.deepEqual(paths('_plainnib/search.json'), ['', 'about', 'guides/installing', 'guides/setup', ...(layout === 'dot' ? ['notes.v2'] : [])]);
    assert.deepEqual(paths('_plainnib/search.vi.json'), ['vi', 'vi/guides/installing', 'vi/guides/meo']);
    assert.deepEqual(paths('_plainnib/search.ja.json'), ['ja/guides/installing']);
    for (const file of ['llms.txt', 'llms-full.txt', 'guides/llms-full.txt', 'vi/llms.txt', 'vi/llms-full.txt', 'vi/guides/llms-full.txt', 'ja/llms.txt', 'ja/llms-full.txt']) {
      assert.doesNotMatch(text(site, file), /vi\/guides\/setup|ja\/about|docs\/ja\.md|vi\/about/, file);
    }
    assert.match(text(site, 'vi/llms.txt'), /\[Cài đặt\]\(https:\/\/example\.com\/docs\/vi\/guides\/installing\.md\)/);
    for (const path of ['vi/guides/setup.md', 'vi/about.md', 'ja.md', 'ja/about.md', 'ja/guides/setup.md']) assert.equal(site.files.has(path), false, path);
    for (const path of ['vi.md', 'vi/guides/installing.md', 'vi/guides/meo.md', 'ja/guides/installing.md']) assert.equal(site.files.has(path), true, path);
    assert.equal(site.pages.some((page) => page.path === 'vi/guides/setup'), false);
    // A link written once is checked once, not again for each copy of its page.
    assert.equal(site.externalLinks.filter((link) => link.url === 'https://example.org/project').length, 1);
  });

  test(`${layout}: links stay in the page's language, unless they name another`, () => {
    const site = build();
    // A translation links to its language's pages, translated or not, and to a page only in its language. A link to Japanese stays Japanese.
    assert.deepEqual(links(text(site, 'vi/guides/installing/index.html')), ['/docs/vi/guides/setup/', '/docs/vi/guides/meo/', '/docs/ja/guides/installing/']);
    assert.deepEqual(links(text(site, 'vi/guides/meo/index.html')), ['/docs/vi/guides/installing/']);
    assert.deepEqual(links(text(site, 'vi/index.html')), ['/docs/vi/guides/installing/']);
    // A copy's links, by file and by address, go to the language's pages. A `#` part the translation
    // lacks goes to the original instead: the Vietnamese install page has #steps but not #requirements.
    assert.deepEqual(links(text(site, 'vi/guides/setup/index.html')), ['/docs/guides/installing/#requirements', '/docs/vi/guides/installing/#steps']);
    assert.deepEqual(links(text(site, 'ja/guides/setup/index.html')), ['/docs/ja/guides/installing/#requirements', '/docs/guides/installing/#steps']);
    assert.deepEqual(links(text(site, 'vi/about/index.html')), ['/docs/vi/guides/setup/', '/docs/guides/installing/#requirements', 'https://example.org/project']);
    assert.deepEqual(links(text(site, 'ja/index.html')).at(-1), '/docs/ja/guides/installing/');
    // The default language's pages are as they were.
    assert.deepEqual(links(text(site, 'guides/setup/index.html')), ['/docs/guides/installing/#requirements', '/docs/guides/installing/#steps']);
    // A translation's Markdown copy links to the original's Markdown copy where the language has none.
    assert.match(text(site, 'vi/guides/installing.md'), /\[thiết lập\]\(https:\/\/example\.com\/docs\/guides\/setup\.md\)/);
  });
}

test('dot: an image beside a page is shared by its translations', () => {
  assert.match(prose(text(dot, 'vi/guides/installing/index.html')), /<img src="\/docs\/guides\/diagram\.svg" alt="Sơ đồ"/);
  assert.deepEqual([...dot.files.keys()].filter((path) => path.endsWith('.svg')), ['guides/diagram.svg']);
  // `notes.v2.md` is a page named "notes.v2": "v2" isn't a language.
  assert.ok(dot.files.has('notes.v2/index.html'));
});

test('dir: files move with their language folder, and files outside the language folders stay where they are', () => {
  assert.match(prose(text(dir, 'vi/guides/installing/index.html')), /<img src="\/docs\/vi\/guides\/diagram\.svg" alt="Sơ đồ"/);
  assert.match(prose(text(dir, 'guides/installing/index.html')), /<img src="\/docs\/guides\/diagram\.svg" alt="Diagram"/);
  assert.match(prose(text(dir, 'index.html')), /<img src="\/docs\/logo\.svg" alt="Logo"/);
  // A copy shows its original's pictures.
  assert.match(prose(text(dir, 'ja/index.html')), /<img src="\/docs\/logo\.svg" alt="Logo"/);
  const svgs = [...dir.files.entries()].filter(([path]) => path.endsWith('.svg')).map(([path, file]) => [path, file.source?.slice(DIR.length + 1)]);
  assert.deepEqual(svgs.sort(), [
    ['guides/diagram.svg', 'en/guides/diagram.svg'],
    ['logo.svg', 'logo.svg'],
    ['vi/guides/diagram.svg', 'vi/guides/diagram.svg'],
  ]);
});

// ---- Without the setting ------------------------------------------------------------------------

test('without i18n, every page is "en", and files named like translations are pages of their own', async () => {
  const folder = await writeSite({ 'index.md': '# Home\n', 'install.vi.md': '# Cài đặt\n', 'vi/start.md': '# Start\n' }, null);
  const site = await buildSite(folder, { renderer });
  assert.deepEqual(pagesOf(site).map((page) => `${page.language} /${page.path}`), ['en /', 'en /install.vi', 'en /vi/start']);
  assert.match(text(site, 'index.html'), /<html lang="en"/);
});

// ---- Problems -----------------------------------------------------------------------------------

async function fails(files: Record<string, string>, message: string, i18n: unknown = I18N): Promise<void> {
  const folder = await writeSite(files, i18n);
  await assert.rejects(buildSite(folder, { renderer }), (error: Error) => {
    assert.equal(error.message, message);
    return true;
  });
}
const DIR_I18N = { ...I18N, parser: 'dir' };

test('a page and its copy in the default language with the language in its name stop the build', () =>
  fails(
    { 'index.md': '# Home\n', 'guides/install.md': '# Install\n', 'guides/install.en.md': '# Install\n' },
    'guides/install.en.md and guides/install.md would both be the page at /guides/install/, since a file without a language in its name is in the default language, "en". Keep one of them.',
  ));

test('a file with the default language in its name is that language\'s page', async () => {
  const folder = await writeSite({ 'index.md': '# Home\n', 'install.en.md': '# Install\n', 'install.vi.md': '# Cài đặt\n\n[Back](./index.md)\n' });
  const site = await buildSite(folder, { renderer });
  assert.deepEqual(pagesOf(site).map((page) => `${page.language} /${page.path}`), ['en /', 'en /install', 'vi /vi/install']);
});

test('"slug" in a translation stops the build: its address follows the original\'s', () =>
  fails(
    { 'index.md': '# Home\n', 'guides/install.md': '---\nslug: installing\n---\n', 'guides/install.vi.md': '---\ntitle: Cài đặt\nslug: cai-dat\n---\n' },
    'guides/install.vi.md:3: "slug" can\'t be set in a translation, because its address follows the original\'s: guides/install.md is at /guides/installing/, ' +
      'so this page is at /vi/guides/installing/. To change both, set "slug" in guides/install.md.',
  ));

test('a page only in one language can set "slug"', async () => {
  const folder = await writeSite({ 'en/index.md': '# Home\n', 'vi/tips.md': '---\ntitle: Mẹo\nslug: meo\n---\n' }, DIR_I18N);
  assert.deepEqual(pagesOf(await buildSite(folder, { renderer })).map((page) => page.path), ['', 'vi/meo']);
});

test('a default-language folder or page named like a language stops the build', async () => {
  await fails(
    { 'index.md': '# Home\n', 'vi/start.md': '# Start\n' },
    'vi/start.md: its address /vi/start/ would start with /vi/, where the "vi" pages are. Rename the folder "vi". ' +
      'A translation goes beside its page, with the language in its name, such as install.vi.md beside install.md.',
  );
  await fails({ 'index.md': '# Home\n', 'JA.md': '# Ja\n' }, 'JA.md: its address /JA/ would be the address of the "ja" home page. Rename the file.');
  await fails({ 'index.md': '# Home\n', 'about.md': '---\nslug: vi\n---\n' }, 'about.md: its address /vi/ would be the address of the "vi" home page. Change its "slug".');
  await fails({ 'index.md': '# Home\n', 'vi/a.png': 'png' }, 'vi/a.png: it would be served at /vi/a.png, among the "vi" pages. Rename the folder "vi".');
  await fails({ 'en/index.md': '# Home\n', 'en/ja/start.md': '# Start\n' }, 'en/ja/start.md: its address /ja/start/ would start with /ja/, where the "ja" pages are. Rename the folder "ja".', DIR_I18N);
});

test('dir: a page outside the language folders stops the build', () =>
  fails(
    { 'en/index.md': '# Home\n', 'notes.md': '# Notes\n' },
    'notes.md isn\'t in a language\'s folder. With "parser": "dir" in the "i18n" setting, each page goes in the folder of its language, such as en/notes.md or vi/notes.md.',
    DIR_I18N,
  ));

test('dir: two files served at one address stop the build', () =>
  fails({ 'en/index.md': '# Home\n', 'en/img/a.png': 'one', 'img/a.png': 'two' }, 'en/img/a.png and img/a.png would both be served at /img/a.png. Rename or remove one of them.', DIR_I18N));

test('dir: a _meta.json outside the language folders is ignored, with a warning', async () => {
  const folder = await writeSite({ 'en/index.md': '# Home\n', '_meta.json': '{"pages": ["index"]}' }, DIR_I18N);
  const site = await buildSite(folder, { renderer });
  assert.deepEqual(warningsOf(site), [
    '_meta.json isn\'t in a language\'s folder, so it is ignored. With "parser": "dir" in the "i18n" setting, each language\'s _meta.json files go in its folder, such as en/_meta.json.',
  ]);
});

test('_meta.json and _meta.en.json for the same folder stop the build', () =>
  fails({ 'index.md': '# Home\n', '_meta.json': '{}', '_meta.en.json': '{}' }, '_meta.en.json and _meta.json would both order the top folder in "en", the default language. Keep one of them.'));

test('a page only in one language can\'t take the address where an untranslated page is shown', () =>
  fails(
    { 'index.md': '# Home\n', '(more)/about.md': '# About\n', 'about.vi.md': '# Giới thiệu\n' },
    'about.vi.md would be the page at /vi/about/, where (more)/about.md is shown until it is translated into "vi". ' +
      'If it is that translation, name it (more)/about.vi.md; if not, rename it or change its "slug".',
  ));

test('two translations of one page into one language stop the build', async () => {
  await fails(
    { 'index.md': '# Home\n', 'install.md': '# Install\n', 'install.vi.md': '# A\n', 'install.vi.mdx': '# B\n' },
    'install.vi.md and install.vi.mdx would both be the page at /vi/install. Rename one of them.',
  );
  await fails(
    { 'en/index.md': '# Home\n', 'en/install.md': '# A\n', 'en/install.mdx': '# B\n' },
    'en/install.md and en/install.mdx would both be the page at /install. Rename one of them.',
    DIR_I18N,
  );
});

// ---- Pages made in memory -----------------------------------------------------------------------

const SHOP = [
  'openapi: 3.1.0',
  'info: { title: Shop, version: "1" }',
  'paths:',
  '  /orders:',
  '    get:',
  '      tags: [orders]',
  '      summary: List orders',
  '      responses: { "200": { description: OK } }',
  '',
].join('\n');

test('API pages are shown untranslated in each language, and can be translated', async () => {
  const folder = await writeSite({
    'plainnib.json': json({ title: 'Docs', i18n: I18N, openapi: [{ file: 'api.yaml', folder: 'api' }] }),
    'api.yaml': SHOP,
    'index.md': '# Home\n',
    'api/orders.vi.md': '# Đơn hàng\n',
  });
  const site = await buildSite(folder, { renderer });
  assert.deepEqual(warningsOf(site), []);
  assert.deepEqual(pagesOf(site).map((page) => `${page.language} /${page.path}`), ['en /', 'en /api', 'en /api/orders', 'vi /vi/api/orders']);
  for (const path of ['vi/api', 'ja/api', 'ja/api/orders']) assert.ok(site.files.has(`${path}/index.html`), path);
  // The overview's links go to each language's pages; in a copy, a `#` part the translation lacks goes to the original.
  assert.deepEqual(links(text(site, 'vi/api/index.html')).filter((href) => href.includes('orders')), ['/vi/api/orders/', '/api/orders/#get-orders']);
  assert.deepEqual(links(text(site, 'ja/api/index.html')).filter((href) => href.includes('orders')), ['/ja/api/orders/', '/ja/api/orders/#get-orders']);
  // Without strings in Japanese, the notice is in English, and names the language as Japanese does.
  assert.match(prose(text(site, 'ja/api/orders/index.html')), /translated into 日本語 yet/);
});

test('dir: API pages are made in the default language\'s folder', async () => {
  const files = { 'api.yaml': SHOP, 'en/index.md': '# Home\n' };
  await fails(
    { ...files, 'plainnib.json': json({ i18n: DIR_I18N, openapi: [{ file: 'api.yaml', folder: 'api' }] }) },
    'plainnib.json: the "openapi" entry for api.yaml makes its pages in api, outside the "en" folder. ' +
      'With "parser": "dir" in the "i18n" setting, API pages go in the default language\'s folder, such as "en/api".',
  );
  const folder = await writeSite({ ...files, 'plainnib.json': json({ i18n: DIR_I18N, openapi: [{ file: 'api.yaml', folder: 'en/api' }] }) });
  const site = await buildSite(folder, { renderer });
  assert.deepEqual(pagesOf(site).map((page) => `${page.language} /${page.path}`), ['en /', 'en /api', 'en /api/orders']);
  assert.ok(site.files.has('vi/api/orders/index.html'));
});
