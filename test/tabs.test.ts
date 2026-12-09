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

test('inside a tab, the sidebar shows that tab under a switcher', () => {
  const page = html('help/orders/index.html');
  assert.match(page, /<details class="tab-switcher"><summary aria-label="Switch section: Help center"><span class="tab-current">/);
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
