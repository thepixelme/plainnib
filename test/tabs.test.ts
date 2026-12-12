import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { before, test } from 'node:test';
import { buildSite, type SiteBuild } from '../src/build.ts';
import { loadContent } from '../src/content/load.ts';
import { buildTree, firstPage, sectionOf, tabOf, tabsOf, type TreeFolder, type TreeNode } from '../src/content/tree.ts';

const TABS = new URL('./fixtures/tabs/', import.meta.url).pathname;
let build: SiteBuild;
const html = (path: string) => {
  const data = build.files.get(path)?.data;
  assert.ok(data !== undefined, `${path} was not built`);
  return String(data);
};
const names = (nodes: TreeNode[]) =>
  nodes.map((node) => {
    if (node.type === 'page') return node.page.path;
    if (node.type === 'folder') return `[${node.title}]`;
    if (node.type === 'separator') return `---${node.title}---`;
    return `link:${node.title}`;
  });
const folder = (parent: TreeFolder, title: string) => {
  const found = parent.children.find((node): node is TreeFolder => node.type === 'folder' && node.title === title);
  assert.ok(found, `no folder ${title}`);
  return found;
};

before(async () => {
  build = await buildSite(TABS);
});

test('the folder file supports separators, links, groups, "...folder", "!name" and "z...a"', async () => {
  const content = await loadContent(TABS);
  const tree = buildTree(content);
  assert.deepEqual(names(tree.children), [
    '',
    'status',
    '---Start---',
    '[Start here]',
    '[Help center]',
    '[Developers]',
    'link:Blog',
    'changelog',
    'components',
  ]);
  const help = folder(tree, 'Help center');
  assert.deepEqual(names(help.children), ['help/faq/q1', 'help/faq/q2', 'help/billing', 'help/orders']);
  const developers = folder(tree, 'Developers');
  assert.deepEqual(names(developers.children), ['---Basics---', 'developers/sdk', '[More]', 'developers/api', 'link:API status']);
  assert.equal(folder(developers, 'More').defaultOpen, true);
  assert.equal(content.pages.find((page) => page.file === 'help/old.md')?.path, 'help/old');
});

test('a bracketed folder adds nothing to the URL and is never a section', async () => {
  const content = await loadContent(TABS);
  const tree = buildTree(content);
  const install = content.pages.find((page) => page.file === '(start)/install.md');
  assert.equal(install?.path, 'install');
  assert.equal(install && sectionOf(tree, install), '');
  assert.equal(install && tabOf(tree, install), undefined);
});

test('top-level folders marked "root" become tabs, linking to their first page', async () => {
  const content = await loadContent(TABS);
  const tree = buildTree(content);
  assert.deepEqual(tabsOf(tree).map((tab) => tab.title), ['Help center', 'Developers']);
  const [help, developers] = tabsOf(tree);
  assert.equal(help && firstPage(help)?.path, 'help');
  assert.equal(developers && firstPage(developers)?.path, 'developers/sdk');
  assert.equal(help?.description, 'For store owners');
});

test('icons are text, SVGs in the text colour, or images in their own colours', async () => {
  const content = await loadContent(TABS);
  const tree = buildTree(content);
  assert.deepEqual(folder(tree, 'Help center').icon, { kind: 'image', path: 'img/help.svg', mask: true });
  const api = folder(tree, 'Developers').children.find((node) => node.type === 'page' && node.page.path === 'developers/api');
  assert.deepEqual(api?.type === 'page' && api.icon, { kind: 'image', path: 'developers/api.color.svg', mask: false });
  const start = folder(tree, 'Start here').children[0];
  assert.deepEqual(start?.type === 'page' && start.icon, { kind: 'text', text: '🚀' });
});

test('the test site, with two tabs and every component, builds with no warnings', () => {
  assert.deepEqual(build.warnings, []);
});

test('unknown keys and misplaced tabs are warnings; $schema is accepted', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'plainnib-tabs-'));
  try {
    await mkdir(join(dir, 'developers', 'more'), { recursive: true });
    await writeFile(join(dir, 'developers', '_meta.json'), '{ "$schema": "x", "root": true, "colour": "blue" }');
    await writeFile(join(dir, 'developers', 'more', '_meta.json'), '{ "root": true }');
    await writeFile(join(dir, 'developers', 'more', 'a.md'), '# A\n');
    const site = await buildSite(dir);
    assert.deepEqual(site.warnings, [
      'developers/_meta.json: "colour" isn\'t a setting plainnib knows, so it is ignored.',
      'developers/more/_meta.json: only a top-level folder can be a tab, so "root" is ignored here.',
    ]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('the tabs are in the header, written out, the current one marked, and the sidebar holds that tab\'s pages', () => {
  const page = html('help/orders/index.html');
  // The header: the name and the tabs on the left, above the sidebar they change, then the search box, then the site's own links.
  assert.match(page, /<div class="topbar-start"><a class="brand" href="\/">[^]*?<span>Tabs Site<\/span><\/a><nav class="nav-sections" aria-label="Sections"><a href="\/help\/" aria-current="true">Help center<\/a><a href="\/developers\/sdk\/">Developers<\/a><\/nav><\/div><button class="search-btn"[^]*?<\/button><div class="topbar-end"><nav class="nav-links"/);
  assert.match(page, /<html[^>]* data-frame-tabs="header"/);
  // The menu on phones lists the tabs, written out, above the tab's pages; wide screens hide that list.
  assert.match(page, /<div class="menu-sections" role="group" aria-label="Sections"><ul><li><a class="tab-entry" href="\/help\/" aria-current="true">/);
  assert.doesNotMatch(page, /<details class="tab-switcher"|<summary/);
  assert.match(page, /<a class="tab-entry" href="\/help\/" aria-current="true">/);
  assert.match(page, /<a class="tab-entry" href="\/developers\/sdk\/">/);
  assert.match(page, /<a class="tab-entry" href="\/"><span class="tab-text">Tabs Site<small>All other pages/);
  const sidebar = /<nav aria-label="Pages">[^]*?<\/nav><\/aside>/.exec(page)?.[0] ?? '';
  assert.doesNotMatch(sidebar.replace(/<ul class="sidebar-extra">[^]*/, ''), /href="\/status\/"/);
  assert.match(page, /<a href="\/help\/faq\/q1\/">Question one<\/a>/);
  assert.doesNotMatch(page, /help\/old\//);
});

test('outside the tabs, the sidebar links to each tab and shows separators, links and icons', () => {
  const page = html('status/index.html');
  assert.match(page, /<a class="tab-link" href="\/help\/"><span class="icon icon-mask" aria-hidden="true" style="--icon:url\(&quot;\/img\/help\.svg&quot;\)"><\/span>/);
  assert.match(page, /<li class="sidebar-sep">Start<\/li>/);
  assert.match(page, /<a href="https:\/\/example\.com\/blog" target="_blank" rel="noopener">Blog<span class="ext-mark"/);
  assert.match(page, /<a href="\/install\/"><span class="icon" aria-hidden="true">🚀<\/span>Install<\/a>/);
  assert.doesNotMatch(page, /help\/orders/);
});

test('folders marked defaultOpen start open, and site paths in links get the site path', () => {
  const page = html('developers/sdk/index.html');
  assert.match(page, /<details open><summary><span>More<\/span><\/summary>/);
  assert.match(page, /<a href="\/status\/">API status<\/a>/);
  assert.match(page, /<img class="icon" src="\/developers\/api\.color\.svg" alt="">API/);
});

test('previous and next links stay inside a tab, and skip tabs outside them', () => {
  const pager = (path: string) => /<nav class="pager"[^]*?<\/nav>/.exec(html(path))?.[0] ?? '';
  assert.match(pager('install/index.html'), /href="\/status\/"[^]*href="\/changelog\/"/);
  assert.doesNotMatch(pager('help/index.html'), /rel="prev"/);
  assert.match(pager('help/index.html'), /rel="next" href="\/help\/faq\/q1\/"/);
  assert.doesNotMatch(pager('help/orders/index.html'), /rel="next"/);
  assert.match(pager('developers/api/index.html'), /rel="prev" href="\/developers\/more\/extra\/"/);
});

test('a site whose top level is only its home page and tabs lists the tabs in the menu with no entry for other pages', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'plainnib-tabs-'));
  try {
    const files: Record<string, string> = {
      'index.md': '# Home\n',
      'help/_meta.json': '{"title": "Help center", "root": true, "description": "For store owners"}',
      'help/index.md': '# Help\n',
      'developers/_meta.json': '{"title": "Developers", "root": true}',
      'developers/index.md': '# Developers\n',
    };
    for (const [path, text] of Object.entries(files)) {
      await mkdir(join(dir, path, '..'), { recursive: true });
      await writeFile(join(dir, path), text);
    }
    const site = await buildSite(dir);
    const page = String(site.files.get('help/index.html')?.data);
    const list = /<div class="menu-sections"[^]*?<\/div>/.exec(page)?.[0] ?? '';
    assert.deepEqual([...list.matchAll(/<a class="tab-entry" href="([^"]+)"/g)].map((match) => match[1]), ['/developers/', '/help/']);
    assert.match(list, /<a class="tab-entry" href="\/help\/" aria-current="true">[^]*?Help center<small>For store owners<\/small>/);
    assert.doesNotMatch(list, /All other pages/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('with "tabs": "sidebar", docs keeps the tabs in the sidebar, under a switcher', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'plainnib-tabs-'));
  try {
    const files: Record<string, string> = {
      'plainnib.json': JSON.stringify({ title: 'Shop', frame: { name: 'docs', tabs: 'sidebar' } }),
      'index.md': '# Home\n',
      'help/_meta.json': '{"title": "Help center", "root": true}',
      'help/index.md': '# Help\n',
      'developers/_meta.json': '{"title": "Developers", "root": true}',
      'developers/index.md': '# Developers\n',
    };
    for (const [path, text] of Object.entries(files)) {
      await mkdir(join(dir, path, '..'), { recursive: true });
      await writeFile(join(dir, path), text);
    }
    const page = String((await buildSite(dir)).files.get('help/index.html')?.data);
    assert.match(page, /<details class="tab-switcher"><summary aria-label="Switch section: Help center">/);
    assert.doesNotMatch(page, /nav-sections|menu-sections|data-frame-tabs/);
    assert.match(page, /<div class="topbar-end"><button class="search-btn"/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
