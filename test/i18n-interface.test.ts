// The interface in each language: the strings table and the `text` setting, the strings the browser
// script reads from the page, dates and names in a language, the language menu, and the links that
// tell search engines about translations.

import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildSite, type SiteBuild } from '../src/build.ts';
import { loadConfig, siteUrls } from '../src/config.ts';
import { addUntranslatedPages, languageName, Languages } from '../src/content/i18n.ts';
import { formatDay } from '../src/content/git.ts';
import { loadContent } from '../src/content/load.ts';
import { buildTree } from '../src/content/tree.ts';
import { MarkdownRenderer } from '../src/markdown/render.ts';
import { renderPage } from '../src/theme/page.ts';
import { DataFiles } from '../src/schema/files.ts';
import { ENGLISH, FEATURE_TEXT, fill, fillHtml, listOf, readSiteText, SCRIPT_KEYS, scriptText, wantedKeys } from '../src/theme/text.ts';

const DOT = fileURLToPath(new URL('./fixtures/i18n-dot', import.meta.url));
const SITE_3A = fileURLToPath(new URL('./fixtures/site-3a', import.meta.url));

let scratch: string;
let dot: SiteBuild;
// One renderer for every build, so code highlighting starts once.
const renderer = new MarkdownRenderer();
/** The fixture's strings in Vietnamese and Japanese. */
let fixtureText: Record<string, Record<string, string>>;

before(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'plainnib-i18n-interface-'));
  dot = await buildSite(DOT, { renderer });
  fixtureText = JSON.parse(await readFile(join(DOT, 'i18n/text.json'), 'utf8'));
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
const head = (html: string) => /<head>([^]*?)<\/head>/.exec(html)?.[1] ?? '';
/** The header's language menu: each link as `code href`, the current one marked with `*`. */
const menu = (html: string) => {
  const list = /<header class="topbar">[^]*?<details class="language-menu">([^]*?)<\/details>/.exec(html)?.[1] ?? '';
  return [...list.matchAll(/<a href="([^"]*)" hreflang="([^"]*)" lang="([^"]*)"( aria-current="page")?>/g)].map(
    ([, href, hreflang, lang, current]) => `${hreflang === lang ? hreflang : `${hreflang}≠${lang}`} ${href}${current ? ' *' : ''}`,
  );
};
const alternates = (html: string) => [...head(html).matchAll(/<link rel="alternate" hreflang="([^"]*)" href="([^"]*)">/g)].map(([, code, href]) => `${code} ${href}`);
const scriptStrings = (html: string) => {
  const found = /<script type="application\/json" id="plainnib-text">([^<]*)<\/script>/.exec(html)?.[1];
  return found === undefined ? undefined : (JSON.parse(found) as Record<string, string>);
};

const I18N = { defaultLanguage: 'en', languages: ['en', 'vi', 'ja'] };

/** Writes a content folder in a folder of its own, with these settings. */
async function writeSite(files: Record<string, string>, settings: Record<string, unknown> = { i18n: I18N }): Promise<string> {
  const folder = await mkdtemp(join(scratch, 'site-'));
  const all = { 'plainnib.json': json({ title: 'Docs', ...settings }), ...files };
  for (const [path, data] of Object.entries(all)) {
    await mkdir(dirname(join(folder, path)), { recursive: true });
    await writeFile(join(folder, path), data);
  }
  return folder;
}

async function fails(files: Record<string, string>, settings: Record<string, unknown>, message: string): Promise<void> {
  const folder = await writeSite(files, settings);
  await assert.rejects(buildSite(folder, { renderer }), (error: Error) => {
    assert.equal(error.message, message);
    return true;
  });
}

// ---- The strings table --------------------------------------------------------------------------

test('a string fills in its {name} places, and in HTML only its own words are escaped', () => {
  assert.equal(fill(ENGLISH['search.noResultsIn'], { query: 'a<b', section: 'API' }), 'No results for “a<b” in API');
  // A place nothing fills in stays as written.
  assert.equal(fill('Hello {name}, {other}', { name: 'Ann' }), 'Hello Ann, {other}');
  assert.equal(fillHtml("It's {home} & more", { home: '<a href="/">home</a>' }), 'It&#39;s <a href="/">home</a> &amp; more');
});

test('the browser script has the same English strings as the table, and the page carries the others', async () => {
  const source = await readFile(new URL('../assets/app.js', import.meta.url), 'utf8');
  const start = source.indexOf('\nconst ENGLISH = {');
  assert.notEqual(start, -1, 'app.js has its English strings');
  const literal = source.slice(start + '\nconst ENGLISH = '.length, source.indexOf('\n};\n', start) + 2);
  const own = new Function(`return ${literal};`)() as Record<string, string>;
  assert.deepEqual(own, Object.fromEntries(SCRIPT_KEYS.map((key) => [key, ENGLISH[key]])));
  // Every key the script asks for is one it has in English.
  for (const [, key] of source.matchAll(/\bt\('([^']+)'/g)) assert.ok(key in own, `app.js has "${key}" in English`);
});

test('the browser script reads the page\'s strings once, and falls back to English', async () => {
  const source = await readFile(new URL('../assets/app.js', import.meta.url), 'utf8');
  const part = (name: string, opening: string) => {
    const start = source.indexOf(`\n${opening}`);
    assert.notEqual(start, -1, `app.js has ${name}`);
    return source.slice(start, source.indexOf(opening.startsWith('const') ? '\n};\n' : '\n}\n', start) + 3);
  };
  const code = [part('ENGLISH', 'const ENGLISH = {'), part('readPageText', 'function readPageText('), part('t', 'function t(')].join('\n');
  const run = (content: string | undefined) => {
    const document = { getElementById: (id: string) => (id === 'plainnib-text' && content !== undefined ? { textContent: content } : null) };
    return new Function('document', `${code}\nconst pageText = readPageText();\nreturn t;`)(document) as (key: string, values?: Record<string, string>) => string;
  };
  const vi = run(JSON.stringify({ 'copy.done': 'Đã sao chép', 'search.noResults': 'Không có kết quả cho “{query}”' }));
  assert.equal(vi('copy.done'), 'Đã sao chép');
  assert.equal(vi('search.noResults', { query: 'xyz' }), 'Không có kết quả cho “xyz”');
  // A string the page doesn't carry is in English.
  assert.equal(vi('zoom.close'), 'Close');
  // No strings, or strings that can't be read, leave English.
  assert.equal(run(undefined)('copy.failed'), "Couldn't copy");
  assert.equal(run('{not json')('copy.failed'), "Couldn't copy");
  assert.equal(run('{"copy.failed": 3}')('copy.failed'), "Couldn't copy");
});

test('the page carries the script\'s strings only when they aren\'t English, and safely', () => {
  assert.equal(scriptText(ENGLISH), undefined);
  const carried = scriptText({ ...ENGLISH, 'copy.done': '</script><b>' });
  assert.ok(carried !== undefined && !carried.includes('<'));
  assert.equal((JSON.parse(carried) as Record<string, string>)['copy.done'], '</script><b>');
});

// ---- Pages in a language ------------------------------------------------------------------------

test('a translated page shows its labels in its language', () => {
  const vi = text(dot, 'vi/guides/installing/index.html');
  for (const piece of [
    '<a class="skip" href="#content">Chuyển đến nội dung</a>',
    'aria-label="Mở menu"',
    '<span>Tìm kiếm</span>',
    '<div class="theme-switch" role="group" aria-label="Giao diện màu">',
    'aria-label="Theo hệ thống" title="Theo hệ thống"',
    '<nav aria-label="Các trang">',
    '<nav class="breadcrumbs" aria-label="Đường dẫn">',
    '<span>Sao chép Markdown</span>',
    '<span>Mở trong Claude</span>',
    '<details class="toc-inline"><summary>Trên trang này</summary>',
    '<aside class="toc" aria-label="Trên trang này"><p class="toc-title">Trên trang này</p>',
    'aria-label="Liên kết đến mục này"',
    '<nav class="pager" aria-label="Trang trước và trang sau"><a class="prev" rel="prev" href="/docs/vi/about/"><small>Trước</small>',
    '<small>Tiếp</small>',
    '<footer class="footer">Làm bằng <a href="https://github.com/thepixelme/plainnib">plainnib</a></footer>',
    '<dialog class="search" aria-label="Tìm trong tài liệu">',
    'placeholder="Tìm trong tài liệu"',
    'data-search-close aria-label="Đóng tìm kiếm"',
    'aria-label="Kết quả"',
  ]) {
    assert.ok(vi.includes(piece), `the Vietnamese page has ${piece}`);
  }
  assert.doesNotMatch(vi, /On this page|Skip to content|Copy Markdown|Previous and next/);
  // The English page is as it always was.
  const en = text(dot, 'guides/installing/index.html');
  assert.match(en, /<details class="toc-inline"><summary>On this page<\/summary>/);
  assert.match(en, /<a class="skip" href="#content">Skip to content<\/a>/);
});

test('a page carries the browser script\'s strings in its language; an English page carries none', () => {
  const vi = scriptStrings(text(dot, 'vi/guides/installing/index.html'));
  assert.deepEqual(vi, Object.fromEntries(SCRIPT_KEYS.map((key) => [key, fixtureText.vi?.[key]])));
  // The string missing from Japanese is carried in English.
  const ja = scriptStrings(text(dot, 'ja/guides/installing/index.html'));
  assert.equal(ja?.['copy.done'], 'コピーしました');
  assert.equal(ja?.['feedback.thanks'], 'Thank you for your feedback.');
  assert.equal(scriptStrings(text(dot, 'guides/installing/index.html')), undefined);
});

test('the frame of a copy is in its language; its content, built-in words included, is in its original\'s', async () => {
  const note = '> [!NOTE]\n> Read this.\n\n## Part\n';
  const folder = await writeSite({ 'index.md': '# Home\n', 'guide.md': `# Guide\n\n${note}`, 'guide.vi.md': `# Hướng dẫn\n\n${note}` }, { i18n: { ...I18N, text: fixtureText } });
  const site = await buildSite(folder, { renderer });
  // A translation: everything in Vietnamese.
  const vi = text(site, 'vi/guide/index.html');
  assert.match(vi, /<p class="callout-title">Ghi chú<\/p>|>Ghi chú</);
  assert.match(vi, /aria-label="Liên kết đến mục này"/);
  // A copy: the notice and the frame in Japanese, the content in English.
  const ja = text(site, 'ja/guide/index.html');
  assert.match(ja, />Note</);
  assert.doesNotMatch(ja, />注記</);
  assert.match(ja, /aria-label="Link to this section"/);
  assert.match(ja, /<p class="toc-title">このページの内容<\/p>/);
  assert.match(ja, /<h1 lang="en">Guide<\/h1>/);
  assert.match(ja, /<div class="prose" lang="en"><div class="callout callout-info untranslated" role="note" lang="ja">/);
});

test('the feedback form, the edit link, last updated and history are in the page\'s language', async () => {
  const folder = await writeSite(
    { 'index.md': '# Home\n', 'guide.md': '# Guide\n', 'guide.vi.md': '# Hướng dẫn\n' },
    { url: 'https://example.com/', github: { repo: 'acme/docs', edit: true, stars: false }, feedback: { github: true }, i18n: { ...I18N, text: fixtureText } },
  );
  const config = await loadConfig(folder);
  const languages = new Languages(config.i18n as NonNullable<typeof config.i18n>);
  const content = await loadContent(folder, { i18n: languages });
  addUntranslatedPages(content);
  const page = content.pages.find((each) => each.path === 'vi/guide');
  assert.ok(page);
  const html = renderPage({
    config,
    urls: siteUrls(config),
    tree: buildTree(content, 'vi'),
    page,
    html: '<p>Nội dung</p>',
    toc: [],
    lastUpdated: '2026-12-01',
    editUrl: 'https://github.com/acme/docs/edit/main/guide.vi.md',
    history: {
      people: ['Ann', 'Bob', 'Cy'],
      changes: [{ hash: 'a'.repeat(40), day: '2026-11-30', subject: 'Sửa lỗi', author: 'Ann' }],
    },
    text: { ...ENGLISH, ...(fixtureText.vi as object) },
  });
  for (const piece of [
    '<legend>Trang này có hữu ích không?</legend>',
    'data-helpful="yes" aria-pressed="false">Có</button>',
    '<span>Bạn muốn nói thêm gì không? <span class="feedback-optional">(không bắt buộc)</span></span>',
    'Mở một issue trên GitHub<span class="sr-only"> (mở trong thẻ mới)</span></a>',
    '<span>Sửa trang này trên GitHub</span>',
    '<p class="last-updated">Cập nhật lần cuối <time datetime="2026-12-01">1 tháng 12, 2026</time></p>',
    '<summary>Lịch sử</summary><p class="history-people">Người sửa: Ann, Bob và Cy.</p>',
    '<time datetime="2026-11-30">30 tháng 11, 2026</time>',
    '<span class="history-author">bởi Ann</span>',
  ]) {
    assert.ok(html.includes(piece), `the page has ${piece}`);
  }
});

test('dates are written as the page\'s language writes them, by the UTC day', () => {
  assert.equal(formatDay('2026-12-01'), '1 December 2026');
  assert.equal(formatDay('2026-12-01', 'en'), '1 December 2026');
  assert.equal(formatDay('2026-12-01', 'vi'), '1 tháng 12, 2026');
  assert.equal(formatDay('2026-12-01', 'ja'), '2026年12月1日');
  // The last day of a month stays that day wherever the build runs.
  assert.equal(formatDay('2027-01-31', 'ja'), '2027年1月31日');
  assert.equal(formatDay('2027-01-31', 'vi'), '31 tháng 1, 2027');
});

test('a changelog in Vietnamese or Japanese dates its entries in that language', async () => {
  const log = '## 1.0.0 (2026-12-01)\n\nFirst.\n';
  const folder = await writeSite(
    { 'index.md': '# Home\n', 'news.md': `---\nlayout: changelog\n---\n\n${log}`, 'news.vi.md': `---\ntitle: Tin\nlayout: changelog\n---\n\n${log}`, 'news.ja.md': `---\ntitle: お知らせ\nlayout: changelog\n---\n\n${log}` },
    { i18n: { ...I18N, text: fixtureText } },
  );
  const site = await buildSite(folder, { renderer });
  assert.match(text(site, 'news/index.html'), /<time datetime="2026-12-01">1 December 2026<\/time>/);
  assert.match(text(site, 'vi/news/index.html'), /<time datetime="2026-12-01">1 tháng 12, 2026<\/time>/);
  assert.match(text(site, 'ja/news/index.html'), /<time datetime="2026-12-01">2026年12月1日<\/time>/);
});

test('names are listed as the language lists them', () => {
  assert.equal(listOf(['Ann', 'Bob', 'Cy'], 'en'), 'Ann, Bob and Cy');
  assert.equal(listOf(['Ann', 'Bob', 'Cy'], 'vi'), 'Ann, Bob và Cy');
  assert.equal(listOf(['Ann', 'Bob', 'Cy'], 'ja'), 'Ann、Bob、Cy');
  assert.equal(listOf(['Ann'], 'vi'), 'Ann');
});

test('a language is called by its name in "names", else its own name for itself, else its code', () => {
  assert.equal(languageName(undefined, 'vi'), 'Tiếng Việt');
  assert.equal(languageName(undefined, 'ja'), '日本語');
  assert.equal(languageName(undefined, 'fr'), 'Français');
  assert.equal(languageName(undefined, 'pt-BR'), 'Português (Brasil)');
  assert.equal(languageName(undefined, 'qq'), 'qq');
  assert.equal(languageName({ defaultLanguage: 'en', languages: ['en', 'vi'], parser: 'dot', names: { vi: 'Vietnamese' } }, 'vi'), 'Vietnamese');
});

// ---- The language menu and the links for search engines -----------------------------------------

test('the language menu links to the page in each language, marks this one, and needs no script', () => {
  const vi = text(dot, 'vi/guides/installing/index.html');
  assert.deepEqual(menu(vi), ['en /docs/guides/installing/', 'vi /docs/vi/guides/installing/ *', 'ja /docs/ja/guides/installing/']);
  // A <details> with plain links opens and works without JavaScript; each language is named in itself.
  assert.match(vi, /<details class="language-menu"><summary aria-label="Ngôn ngữ: Tiếng Việt"><span><svg[^]*?<\/svg>Tiếng Việt<\/span><\/summary><ul><li><a [^>]*>English<\/a><\/li><li><a [^>]*>Tiếng Việt<\/a><\/li><li><a [^>]*>日本語<\/a><\/li><\/ul><\/details>/);
  // The same menu is in the phone menu.
  assert.match(vi, /<ul class="sidebar-extra"><li class="sidebar-languages"><details class="language-menu">/);
  // A copy links the same way; a page only in Vietnamese links to the other languages' home pages.
  assert.deepEqual(menu(text(dot, 'ja/about/index.html')), ['en /docs/about/', 'vi /docs/vi/about/', 'ja /docs/ja/about/ *']);
  assert.deepEqual(menu(text(dot, 'vi/guides/meo/index.html')), ['en /docs/', 'vi /docs/vi/guides/meo/ *', 'ja /docs/ja/']);
  assert.deepEqual(menu(text(dot, 'index.html')), ['en /docs/ *', 'vi /docs/vi/', 'ja /docs/ja/']);
  // The "not found" page has none.
  assert.doesNotMatch(text(dot, '404.html'), /language-menu/);
});

test('a page lists its translations for search engines, with the default language\'s as x-default', async () => {
  assert.deepEqual(alternates(text(dot, 'vi/guides/installing/index.html')), [
    'en https://example.com/docs/guides/installing/',
    'vi https://example.com/docs/vi/guides/installing/',
    'ja https://example.com/docs/ja/guides/installing/',
    'x-default https://example.com/docs/guides/installing/',
  ]);
  assert.deepEqual(alternates(text(dot, 'guides/installing/index.html')), alternates(text(dot, 'ja/guides/installing/index.html')));
  // The home page is translated into Vietnamese only, and its Japanese copy isn't a translation.
  assert.deepEqual(alternates(text(dot, 'index.html')), ['en https://example.com/docs/', 'vi https://example.com/docs/vi/', 'x-default https://example.com/docs/']);
  assert.deepEqual(alternates(text(dot, 'ja/index.html')), []);
  // A page in one language only, and a page with only copies, have none.
  assert.deepEqual(alternates(text(dot, 'vi/guides/meo/index.html')), []);
  assert.deepEqual(alternates(text(dot, 'about/index.html')), []);
  // Without "url", the links are paths from the site's root.
  const folder = await writeSite({ 'index.md': '# Home\n', 'index.vi.md': '# Trang chủ\n' }, { i18n: { defaultLanguage: 'en', languages: ['en', 'vi'], text: { vi: fixtureText.vi } } });
  const site = await buildSite(folder, { renderer });
  assert.deepEqual(alternates(text(site, 'vi/index.html')), ['en /', 'vi /vi/', 'x-default /']);
});

// ---- The `text` setting -------------------------------------------------------------------------

test('a missing, unknown or misspelt string is warned about once per language', async () => {
  const folder = await writeSite(
    { 'index.md': '# Home\n' },
    {
      i18n: {
        ...I18N,
        text: {
          vi: { ...fixtureText.vi, 'toc.titel': 'Sai', 'search.noResults': 'Không có “{qeury}”' },
          ja: { 'toc.title': '目次' },
          fr: { 'toc.title': 'Sur cette page' },
        },
      },
    },
  );
  const site = await buildSite(folder, { renderer });
  // The strings of features the site doesn't turn on, such as diagrams, aren't asked for.
  const ja = wantedKeys({}).filter((key) => key !== 'toc.title');
  assert.ok(!ja.includes('diagram.failed'));
  assert.deepEqual(site.warnings, [
    'plainnib.json: "i18n.text" has strings for "fr", which isn\'t one of the codes in "i18n.languages", so they are ignored.',
    'plainnib.json: "i18n.text"."vi" has "toc.titel", which isn\'t a string plainnib shows, so it is ignored. Check its spelling.',
    'plainnib.json: "i18n.text"."vi"."search.noResults" has {qeury}, which nothing fills in. It can use {query}.',
    `plainnib.json: "i18n.text"."ja" has no string for ${ja.map((key) => `"${key}"`).join(', ')}, so they are shown in English.`,
  ]);
  assert.match(text(site, 'ja/index.html'), /<p class="toc-title">目次<\/p>|<summary>目次<\/summary>|aria-label="目次"/);
});

test("a feature's own strings are asked of each language only when the feature is on", async () => {
  // Every feature's strings are in the one list, and every key in it is a string plainnib shows.
  assert.deepEqual(FEATURE_TEXT, {
    mermaid: ['diagram.failed'],
    ts2js: ['code.typescript', 'code.javascript'],
    twoslash: ['code.type', 'code.error'],
    graph: ['graph.label', 'graph.list', 'graph.tooLarge', 'graph.skip'],
    headerTabs: ['sections.label'],
    versions: ['version.menu', 'version.unreleased', 'version.unmaintained'],
  });
  assert.deepEqual(wantedKeys({ mermaid: true, ts2js: true, twoslash: true, graph: true, headerTabs: true, versions: true }), Object.keys(ENGLISH));
  assert.deepEqual(
    wantedKeys({ mermaid: false, ts2js: true }),
    Object.keys(ENGLISH).filter(
      (key) =>
        ![
          'diagram.failed',
          'code.type',
          'code.error',
          'graph.label',
          'graph.list',
          'graph.tooLarge',
          'graph.skip',
          'sections.label',
          'version.menu',
          'version.unreleased',
          'version.unmaintained',
        ].includes(key),
    ),
  );
  // A site translated before diagrams came, that doesn't use them, still builds with --strict.
  const { 'diagram.failed': note, ...vi } = fixtureText.vi as Record<string, string>;
  assert.ok(note);
  const i18n = { defaultLanguage: 'en', languages: ['en', 'vi'], text: { vi } };
  const folder = await writeSite({ 'index.md': '# Home\n' }, { i18n });
  assert.deepEqual((await buildSite(folder, { renderer })).warnings, []);
  // With diagrams on, the note is asked for.
  const warnings: string[] = [];
  const textIn = readSiteText(i18n, new DataFiles(folder), (message) => warnings.push(message), { mermaid: true });
  assert.deepEqual(warnings, ['plainnib.json: "i18n.text"."vi" has no string for "diagram.failed", so it is shown in English.']);
  assert.equal(textIn('vi')['diagram.failed'], ENGLISH['diagram.failed']);
  assert.equal(textIn('vi')['toc.title'], fixtureText.vi?.['toc.title']);
});

test('the name of the row of tabs in the header is asked of each language only when the header has the tabs', async () => {
  const vi = fixtureText.vi as Record<string, string>;
  assert.equal(vi['sections.label'], undefined);
  const i18n = { defaultLanguage: 'en', languages: ['en', 'vi'], text: { vi } };
  // Two sections that are tabs.
  const files = {
    'index.md': '# Home\n',
    'index.vi.md': '# Trang chủ\n',
    'guides/_meta.json': json({ root: true }),
    'guides/a.md': '# A\n',
    'reference/_meta.json': json({ root: true }),
    'reference/b.md': '# B\n',
  };
  const header = { name: 'notebook', tabs: 'header' };
  const missing = ['plainnib.json: "i18n.text"."vi" has no string for "sections.label", so it is shown in English.'];
  // With the tabs in the sidebar, it isn't asked for.
  assert.deepEqual((await buildSite(await writeSite(files, { i18n, frame: { name: 'docs', tabs: 'sidebar' } }), { renderer })).warnings, []);
  assert.deepEqual((await buildSite(await writeSite(files, { i18n, frame: 'notebook' }), { renderer })).warnings, []);
  // Nor on a site without tabs, though docs has them in the header by default.
  assert.deepEqual((await buildSite(await writeSite({ 'index.md': '# Home\n', 'index.vi.md': '# Trang chủ\n', 'a.md': '# A\n' }, { i18n }), { renderer })).warnings, []);
  // With them in the header, it is: in docs, by default, and in notebook's row.
  const docs = await buildSite(await writeSite(files, { i18n }), { renderer });
  assert.deepEqual(docs.warnings, missing);
  assert.match(text(docs, 'vi/guides/a/index.html'), /<nav class="nav-sections" aria-label="Sections">/);
  const site = await buildSite(await writeSite(files, { i18n, frame: header }), { renderer });
  assert.deepEqual(site.warnings, missing);
  assert.match(text(site, 'vi/index.html'), /<nav class="header-tabs" aria-label="Sections">/);
  // Given, screen readers hear it in the page's language.
  const translated = await buildSite(await writeSite(files, { i18n: { ...i18n, text: { vi: { ...vi, 'sections.label': 'Các mục' } } }, frame: header }), { renderer });
  assert.deepEqual(translated.warnings, []);
  assert.match(text(translated, 'vi/index.html'), /<nav class="header-tabs" aria-label="Các mục">/);
  assert.match(text(translated, 'index.html'), /<nav class="header-tabs" aria-label="Sections">/);
});

test('without "text", each other language is warned about once, and its pages are in English', async () => {
  const folder = await writeSite({ 'index.md': '# Home\n', 'index.vi.md': '# Trang chủ\n' });
  const site = await buildSite(folder, { renderer });
  assert.deepEqual(site.warnings, ['vi', 'ja'].map((code) =>
    `plainnib.json: "i18n" has no "text", so the pages in "${code}" show their buttons, labels and messages in English. ` +
      'Add "text" with the strings in each language, such as {"vi": {"toc.title": "Trên trang này"}}, or the path of a file that holds them.',
  ));
  const vi = text(site, 'vi/index.html');
  assert.match(vi, /<html lang="vi"/);
  assert.match(vi, /Skip to content/);
  assert.equal(scriptStrings(vi), undefined);
});

test('"text" can change the English strings too', async () => {
  const folder = await writeSite(
    { 'index.md': '# Home\n\n## Part\n', 'guide.md': '# Guide\n\n## Part\n' },
    { i18n: { defaultLanguage: 'en', languages: ['en', 'vi'], text: { en: { 'toc.title': 'Contents', 'copy.done': 'Copied!' }, vi: fixtureText.vi } } },
  );
  const site = await buildSite(folder, { renderer });
  assert.deepEqual(site.warnings, []);
  const en = text(site, 'guide/index.html');
  assert.match(en, /<p class="toc-title">Contents<\/p>/);
  assert.equal(scriptStrings(en)?.['copy.done'], 'Copied!');
  // A copy's frame is in Vietnamese.
  assert.match(text(site, 'vi/guide/index.html'), /<p class="toc-title">Trên trang này<\/p>/);
});

test('a site in one language, not English, needs only "text"', async () => {
  const folder = await writeSite(
    { 'index.md': '# Trang chủ\n', 'guide.md': '# Hướng dẫn\n\n## Phần một\n\n> [!TIP]\n> Mẹo.\n', 'i18n/vi.json': json({ vi: fixtureText.vi }) },
    { i18n: { defaultLanguage: 'vi', languages: ['vi'], text: 'i18n/vi.json' } },
  );
  const site = await buildSite(folder, { renderer });
  assert.deepEqual(site.warnings, []);
  const guide = text(site, 'guide/index.html');
  assert.match(guide, /<html lang="vi"/);
  assert.match(guide, /<p class="toc-title">Trên trang này<\/p>/);
  assert.match(guide, />Mẹo</);
  // One language: no menu and no links to translations.
  assert.doesNotMatch(guide, /language-menu|hreflang/);
  const missing = text(site, '404.html');
  assert.match(missing, /<html lang="vi"/);
  assert.match(missing, /<title>Không tìm thấy trang \| Docs<\/title>/);
  assert.match(missing, /<p>Không có trang nào ở địa chỉ này\. <a href="\/">Về trang chủ<\/a>, hoặc tìm trong tài liệu\.<\/p>/);
});

test('a "text" setting or file that can\'t be used stops the build, saying what to write', async () => {
  const home = { 'index.md': '# Home\n' };
  const i18n = (value: unknown) => ({ i18n: { ...I18N, text: value } });
  await fails(home, i18n(3), 'plainnib.json: "i18n.text" must be the strings in each language, such as {"vi": {"toc.title": "Trên trang này"}}, or the path of a JSON or YAML file in the content folder that holds them, such as "i18n/text.json".');
  await fails(
    home,
    i18n('i18n/text.json'),
    'plainnib.json: "i18n.text" points to i18n/text.json, which isn\'t there. It names the file of the strings in each language, such as {"vi": {"toc.title": "Trên trang này"}}.',
  );
  await fails({ ...home, 'i18n/text.json': '{"vi": {' }, i18n('i18n/text.json'), await notJsonMessage());
  await fails({ ...home, 'i18n/text.json': '["vi"]' }, i18n('i18n/text.json'), 'i18n/text.json must hold an object of languages, each with its strings, such as {"vi": {"toc.title": "Trên trang này"}}.');
  await fails(home, i18n(['vi']), 'plainnib.json: "i18n.text" must be the strings in each language, such as {"vi": {"toc.title": "Trên trang này"}}, or the path of a JSON or YAML file in the content folder that holds them, such as "i18n/text.json".');
  await fails({ ...home, 'i18n/text.json': '{"vi": "Trên trang này"}' }, i18n('i18n/text.json'), 'i18n/text.json: "vi" must be an object of strings, such as {"toc.title": "…"}.');
  await fails(home, i18n({ vi: { 'toc.title': 3 } }), 'plainnib.json: "i18n.text"."vi"."toc.title" must be text, not number.');
  await fails({ ...home, 'i18n/text.yaml': 'vi:\n  toc.title: [a]\n' }, i18n('i18n/text.yaml'), 'i18n/text.yaml: "vi"."toc.title" must be text, not a list.');
});

/** The message for a strings file that isn't valid JSON, as the build words it. */
async function notJsonMessage(): Promise<string> {
  const folder = await writeSite({ 'index.md': '# Home\n', 'i18n/text.json': '{"vi": {' }, { i18n: { ...I18N, text: 'i18n/text.json' } });
  const error = await buildSite(folder, { renderer }).then(() => undefined, (caught: Error) => caught);
  assert.ok(error, 'a strings file that isn\'t JSON stops the build');
  assert.match(error.message, /^plainnib\.json: "i18n\.text" points to i18n\/text\.json, which isn't valid JSON \(line 1\): .+\. It names the file of the strings in each language, such as \{"vi": \{"toc\.title": "Trên trang này"\}\}\.$/);
  return error.message;
}

// ---- Without the setting ------------------------------------------------------------------------

test('without i18n, a page has no language menu, no translations to list and no strings for the script', async () => {
  const site = await buildSite(SITE_3A, { renderer });
  for (const [path, file] of site.files) {
    if (!path.endsWith('.html')) continue;
    const html = typeof file.data === 'string' ? file.data : Buffer.from(file.data).toString('utf8');
    assert.doesNotMatch(html, /language-menu|hreflang|id="plainnib-text"| lang="(?!en")/, path);
  }
});
