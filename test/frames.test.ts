// Layouts: the `frame` setting, which changes how the frame around every page looks, and nothing in
// the pages' content. The test site is test/fixtures/frames, built once for each layout.

import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { buildSite, type SiteBuild } from '../src/build.ts';
import { FRAMES, loadConfig } from '../src/config.ts';
import { ASSETS_DIR } from '../src/util.ts';

const FIXTURE = new URL('./fixtures/frames/', import.meta.url).pathname;
const made: string[] = [];
after(async () => {
  for (const dir of made) await rm(dir, { recursive: true, force: true });
});

/** The test site, copied into a new folder, with `frame` set to the value given; `undefined` leaves it out. */
async function fixtureWith(frame: unknown): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'plainnib-frames-'));
  made.push(dir);
  await cp(FIXTURE, dir, { recursive: true });
  const settings = JSON.parse(await readFile(join(dir, 'plainnib.json'), 'utf8'));
  if (frame !== undefined) settings.frame = frame;
  await writeFile(join(dir, 'plainnib.json'), JSON.stringify(settings));
  return dir;
}

/** A site in a new folder, from file paths and their text. */
async function site(files: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'plainnib-frames-'));
  made.push(dir);
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), text);
  }
  return dir;
}

const html = (build: SiteBuild, path: string): string => {
  const data = build.files.get(path)?.data;
  assert.ok(data !== undefined, `${path} was not built`);
  return String(data);
};
/** A file's contents, whether the build holds them or copies them from a file. */
const bytesOf = (build: SiteBuild, path: string): string => {
  const file = build.files.get(path);
  assert.ok(file, `${path} was not built`);
  return file.data !== undefined ? String(file.data) : file.source ? readFileSync(file.source, 'utf8') : '';
};
const pagesOf = (build: SiteBuild) => [...build.files.keys()].filter((path) => path.endsWith('.html')).sort();

const builds = new Map<string, SiteBuild>();
before(async () => {
  builds.set('none', await buildSite(await fixtureWith(undefined)));
  for (const name of FRAMES) builds.set(name, await buildSite(await fixtureWith(name)));
  builds.set('notebook-tabs', await buildSite(await fixtureWith({ name: 'notebook', tabs: 'header' })));
  builds.set('docs-sidebar', await buildSite(await fixtureWith({ name: 'docs', tabs: 'sidebar' })));
});
const built = (name: string): SiteBuild => {
  const build = builds.get(name);
  assert.ok(build, name);
  return build;
};

test('the setting is read in both forms, and "docs", with the tabs in the header, is the default', async () => {
  const cases: [unknown, unknown][] = [
    [undefined, { name: 'docs', tabs: 'header' }],
    ['docs', { name: 'docs', tabs: 'header' }],
    [{ name: 'docs', tabs: 'sidebar' }, { name: 'docs', tabs: 'sidebar' }],
    ['notebook', { name: 'notebook', tabs: 'sidebar' }],
    [{ name: 'notebook', tabs: 'header' }, { name: 'notebook', tabs: 'header' }],
    [{ name: 'spacious' }, { name: 'spacious', tabs: 'sidebar' }],
    [{ name: 'glass', tabs: 'sidebar' }, { name: 'glass', tabs: 'sidebar' }],
    ['flux', { name: 'flux', tabs: 'sidebar' }],
  ];
  for (const [frame, wanted] of cases) {
    const dir = await site({ 'plainnib.json': JSON.stringify({ frame }), 'index.md': '# Home' });
    assert.deepEqual((await loadConfig(dir)).frame, wanted, JSON.stringify(frame));
  }
});

test('a frame setting that isn\'t right stops the build and says what to write', async () => {
  const names = '"docs", "notebook", "spacious", "glass", "flux"';
  const cases: [unknown, string][] = [
    ['fancy', `plainnib.json: "frame" must be one of the layouts ${names}, not "fancy".`],
    [{ name: 'Notebook' }, `plainnib.json: "frame.name" must be one of the layouts ${names}, not "Notebook".`],
    [{ tabs: 'header' }, `plainnib.json: "frame" needs "name", the layout: one of ${names}.`],
    [{ name: 'glass', tabs: 'header' }, 'plainnib.json: "frame.tabs": "header" works with the docs and notebook layouts only. Write {"name": "notebook", "tabs": "header"}, or leave "tabs" out.'],
    [{ name: 'notebook', tabs: 'top' }, 'plainnib.json: "frame.tabs" must be "header" or "sidebar", not "top".'],
    [{ name: 'notebook', colour: 'blue' }, 'plainnib.json: "frame" has "colour", which isn\'t one of its settings: "name", "tabs".'],
    [42, 'plainnib.json: "frame" must be the name of a layout, such as "notebook", or {"name": "notebook", "tabs": "header"}.'],
    [['notebook'], 'plainnib.json: "frame" must be the name of a layout, such as "notebook", or {"name": "notebook", "tabs": "header"}.'],
  ];
  for (const [frame, message] of cases) {
    const dir = await site({ 'plainnib.json': JSON.stringify({ frame }), 'index.md': '# Home' });
    await assert.rejects(buildSite(dir), { message }, JSON.stringify(frame));
  }
});

test('every layout but "docs" has its own stylesheet', () => {
  for (const name of FRAMES) {
    assert.equal(existsSync(join(ASSETS_DIR, 'frames', `${name}.css`)), name !== 'docs', name);
  }
});

test('without the setting, or with "docs", pages are the same as before: no layout\'s class, stylesheet or markup', () => {
  const none = built('none');
  for (const name of ['docs']) {
    const docs = built(name);
    assert.deepEqual([...docs.files.keys()].sort(), [...none.files.keys()].sort());
    for (const path of pagesOf(none)) assert.equal(html(docs, path), html(none, path), path);
  }
  assert.ok(![...none.files.keys()].some((path) => path.startsWith('_plainnib/frames/')));
  for (const path of pagesOf(none)) {
    const page = html(none, path);
    // The site has tabs, which docs puts in the header bar, so the page says so; it has no layout of its own.
    assert.doesNotMatch(page, /data-frame=|frames\/|popover|header-tabs/, path);
    assert.match(page, /<html[^>]* data-frame-tabs="header"[^]*<nav class="nav-sections" aria-label="[^"]+">/, path);
    assert.match(page, /<button class="icon-btn menu-btn" type="button" data-menu aria-controls="sidebar"/, path);
    assert.match(page, /<div class="backdrop" data-menu-close><\/div>/, path);
  }
});

test('each layout links its stylesheet after plainnib\'s own, and serves it, and marks the page', () => {
  for (const name of FRAMES.filter((frame) => frame !== 'docs')) {
    const build = built(name);
    const file = build.files.get(`_plainnib/frames/${name}.css`);
    assert.equal(file?.source, join(ASSETS_DIR, 'frames', `${name}.css`), name);
    // Only the layout chosen is copied.
    assert.deepEqual([...build.files.keys()].filter((path) => path.startsWith('_plainnib/frames/')), [`_plainnib/frames/${name}.css`]);
    for (const path of pagesOf(build)) {
      const page = html(build, path);
      assert.match(page, new RegExp(`<html lang="[^"]+" data-base="/" data-frame="${name}">`), `${name} ${path}`);
      const own = page.indexOf('<link rel="stylesheet" href="/_plainnib/style.css">');
      const frame = page.indexOf(`<link rel="stylesheet" href="/_plainnib/frames/${name}.css">`);
      assert.ok(own !== -1 && frame > own, `${name} ${path}: the layout's stylesheet comes after plainnib's`);
      const tryIt = page.indexOf('/_plainnib/try-it.css');
      if (tryIt !== -1) assert.ok(frame > tryIt, `${name} ${path}: and after the "Try it" panel's`);
    }
  }
});

test('the layout\'s stylesheet comes before the accent colour and the site\'s own styles', async () => {
  const dir = await site({
    'plainnib.json': JSON.stringify({ frame: 'glass', theme: { accent: '#0b6bcb' }, styles: ['site.css'] }),
    'index.md': '# Home',
    'site.css': 'body {}',
  });
  const page = html(await buildSite(dir), 'index.html');
  const frame = page.indexOf('<link rel="stylesheet" href="/_plainnib/frames/glass.css">');
  const accent = page.indexOf('<style>:root{--accent:');
  const own = page.indexOf('<link rel="stylesheet" href="/site.css">');
  assert.ok(frame !== -1 && frame < accent && accent < own);
});

test('nothing in the content changes: Markdown copies, search, the list of pages and the llms files are the same in every layout', () => {
  const none = built('none');
  const content = [...none.files.keys()].filter((path) => !path.endsWith('.html')).sort();
  assert.ok(content.includes('_plainnib/pages.json') && content.includes('_plainnib/search.json') && content.includes('guides/install.md'));
  for (const name of [...FRAMES, 'notebook-tabs']) {
    const build = built(name);
    assert.deepEqual(build.warnings, [], name);
    assert.deepEqual(pagesOf(build), pagesOf(none), name);
    assert.deepEqual([...build.files.keys()].filter((path) => !path.endsWith('.html') && !path.startsWith('_plainnib/frames/')).sort(), content, name);
    for (const path of content) assert.deepEqual(bytesOf(build, path), bytesOf(none, path), `${name} ${path}`);
    // The page's own words are the same, whatever is around them.
    const prose = (page: string) => page.slice(page.indexOf('<div class="prose"'), page.indexOf('</article>'));
    for (const path of pagesOf(none)) assert.equal(prose(html(build, path)), prose(html(none, path)), `${name} ${path}`);
  }
});

test('notebook with "tabs": "header" puts the tabs in a second row of the header, the page\'s own marked', () => {
  const build = built('notebook-tabs');
  const install = html(build, 'guides/install/index.html');
  assert.match(install, /<html lang="en" data-base="\/" data-frame="notebook" data-frame-tabs="header">/);
  const row = /<nav class="header-tabs" aria-label="Sections"><ul>(.*?)<\/ul><\/nav><\/header>/.exec(install)?.[1];
  assert.ok(row, 'the row is the last part of the header');
  assert.deepEqual(
    [...row.matchAll(/<a class="header-tab" href="([^"]+)"( aria-current="true")?>/g)].map((link) => [link[1], Boolean(link[2])]),
    [
      ['/guides/', true],
      ['/reference/', false],
    ],
  );
  assert.match(row, /<span class="tab-text">Reference<small>Every setting and command<\/small><\/span>/);
  // In the reference tab, that one is marked.
  assert.match(html(build, 'reference/settings/index.html'), /<a class="header-tab" href="\/reference\/" aria-current="true">/);
  // A page outside the tabs marks none.
  const changelog = html(build, 'changelog/index.html');
  assert.match(changelog, /<nav class="header-tabs" aria-label="Sections">/);
  assert.doesNotMatch(changelog, /class="header-tab"[^>]*aria-current/);
  // Phones, where the row is hidden, have the tabs at the top of the menu, written out; the switcher is gone.
  assert.match(install, /<div class="menu-sections" role="group" aria-label="Sections"><ul><li><a class="tab-entry" href="\/guides\/" aria-current="true">/);
  assert.doesNotMatch(install, /<details class="tab-switcher">/);
  // A translated page's row goes to the pages in its language, and screen readers hear its name in that language.
  assert.match(html(build, 'vi/guides/install/index.html'), /<nav class="header-tabs" aria-label="Các mục"><ul><li><a class="header-tab" href="\/vi\/guides\/" aria-current="true">/);
  // Without the setting, notebook has no row.
  assert.doesNotMatch(html(built('notebook'), 'guides/install/index.html'), /header-tabs|data-frame-tabs/);
});

test('notebook with tabs in the header, on a site without tabs, has no row', async () => {
  const dir = await site({ 'plainnib.json': JSON.stringify({ frame: { name: 'notebook', tabs: 'header' } }), 'index.md': '# Home', 'guide.md': '# Guide' });
  const page = html(await buildSite(dir), 'guide/index.html');
  assert.match(page, /data-frame="notebook">/);
  assert.doesNotMatch(page, /header-tabs/);
});

test('flux makes the sidebar a popover, which the panel\'s button opens without a script', () => {
  const build = built('flux');
  for (const path of pagesOf(build)) {
    const page = html(build, path);
    assert.match(page, /<aside class="sidebar" id="sidebar" popover><nav aria-label="[^"]+">/, path);
    assert.match(page, /<header class="topbar"><button class="icon-btn sidebar-btn" type="button" popovertarget="sidebar" aria-label="[^"]+"><svg/, path);
    // The drawer's button and backdrop, which need the browser script, aren't there.
    assert.doesNotMatch(page, /data-menu/, path);
  }
  // The panel holds the site's name, search, the language menu and the theme menu.
  const install = html(build, 'guides/install/index.html');
  const panel = install.slice(install.indexOf('<header class="topbar">'), install.indexOf('</header>'));
  for (const part of ['class="brand"', 'data-search-open', 'class="language-menu"', 'class="theme-switch"']) assert.ok(panel.includes(part), part);
  // A Vietnamese page labels its button in Vietnamese.
  assert.match(html(build, 'vi/guides/install/index.html'), /popovertarget="sidebar" aria-label="Mở menu"/);
});

test('spacious shows the table of contents as a box at the top of the page, open to start with', () => {
  assert.match(html(built('spacious'), 'guides/long-page/index.html'), /<details class="toc-inline" open><summary>On this page<\/summary><ul class="toc-list">/);
  for (const name of ['none', 'notebook', 'glass', 'flux']) {
    assert.match(html(built(name), 'guides/long-page/index.html'), /<details class="toc-inline"><summary>/, name);
  }
});

test('glass and notebook without tabs in the header change only the page\'s class and stylesheet', () => {
  const none = built('docs-sidebar');
  for (const name of ['glass', 'notebook']) {
    for (const path of pagesOf(none)) {
      const page = html(built(name), path)
        .replace(` data-frame="${name}"`, '')
        .replace(`\n<link rel="stylesheet" href="/_plainnib/frames/${name}.css">`, '');
      assert.equal(page, html(none, path), `${name} ${path}`);
    }
  }
});

test('the stylesheets keep to what the frame needs', () => {
  for (const name of FRAMES.filter((frame) => frame !== 'docs')) {
    const css = readFileSync(join(ASSETS_DIR, 'frames', `${name}.css`), 'utf8');
    // Motion the reader asked to reduce is left out.
    if (/transition:\s*(?!none)/.test(css) && !/prefers-reduced-motion/.test(css)) assert.fail(`${name}.css has a transition without prefers-reduced-motion`);
    // Focus is never hidden.
    assert.doesNotMatch(css, /outline:\s*(none|0)/, name);
  }
});
