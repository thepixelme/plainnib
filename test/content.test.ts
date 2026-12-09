import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { loadContent, parsePage } from '../src/content/load.ts';
import { buildTree, pagesInOrder, sectionOf } from '../src/content/tree.ts';
import { createSlugger } from '../src/util.ts';

const SAMPLE = new URL('./fixtures/sample/', import.meta.url).pathname;

test('frontmatter sets the title and description, and the body loses it', () => {
  const page = parsePage('guides/setup.md', '---\ntitle: Setup guide\ndescription: How to\n---\n\nBody text\n');
  assert.equal(page?.title, 'Setup guide');
  assert.equal(page?.description, 'How to');
  assert.equal(page?.path, 'guides/setup');
  assert.equal(page?.body.trim(), 'Body text');
});

test('a leading # heading becomes the title and leaves the body', () => {
  const page = parsePage('intro.md', '\n# Hello *world*\n\nText\n');
  assert.equal(page?.title, 'Hello *world*');
  assert.equal(page?.body.trim(), 'Text');
});

test('without a title or heading, the file name is used', () => {
  assert.equal(parsePage('getting-started.md', 'Text')?.title, 'Getting started');
  assert.equal(parsePage('index.md', 'Text')?.title, 'Home');
  assert.equal(parsePage('api-keys/index.md', 'Text')?.title, 'Api keys');
});

test('index.md gets its folder URL, and drafts are left out', () => {
  assert.equal(parsePage('index.md', '')?.path, '');
  assert.equal(parsePage('guides/index.md', '')?.path, 'guides');
  assert.equal(parsePage('a.md', '---\ndraft: true\n---\n'), undefined);
});

test('bad frontmatter is reported with the file name', () => {
  assert.throws(() => parsePage('a.md', '---\ntitle: [\n---\n'), /a\.md: the frontmatter is not valid YAML/);
  assert.throws(() => parsePage('a.md', '---\ntitle: 3\n---\n'), /"title" in the frontmatter must be text/);
});

test('two files with the same URL stop the build', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'plainnib-'));
  try {
    await mkdir(join(dir, 'guide'));
    await writeFile(join(dir, 'guide.md'), '# A');
    await writeFile(join(dir, 'guide', 'index.md'), '# B');
    await assert.rejects(loadContent(dir), /guide\/index\.md and guide\.md would both be the page at \/guide\. Rename one/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('the sidebar follows _meta.json, with "..." for the rest', async () => {
  const content = await loadContent(SAMPLE);
  const tree = buildTree(content);
  const top = tree.children.map((node) => (node.type === 'page' ? node.page.title : `[${node.title}]`));
  assert.deepEqual(top, ['Welcome', 'Getting started', '[Guides]']);
  const guides = tree.children[2];
  assert.equal(guides?.type, 'folder');
  if (guides?.type !== 'folder') return;
  assert.equal(guides.index?.title, 'Guides overview');
  assert.deepEqual(
    guides.children.map((node) => (node.type === 'page' ? node.page.path : node.path)),
    ['guides/setup', 'guides/deploy'],
  );
  const order = pagesInOrder(tree, content.pages).map((page) => page.path);
  assert.deepEqual(order, ['', 'getting-started', 'guides', 'guides/setup', 'guides/deploy']);
  const setup = content.pages.find((page) => page.path === 'guides/setup');
  assert.equal(setup && sectionOf(tree, setup), 'Guides');
  assert.deepEqual(content.assets, ['img/logo.svg']);
});

test('pages left out of _meta.json still build, after the sidebar pages', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'plainnib-'));
  try {
    await writeFile(join(dir, '_meta.json'), '{ "pages": ["b", "missing"] }');
    await writeFile(join(dir, 'a.md'), '# A');
    await writeFile(join(dir, 'b.md'), '# B');
    const content = await loadContent(dir);
    const tree = buildTree(content);
    assert.deepEqual(tree.children.map((node) => node.type === 'page' && node.page.path), ['b']);
    assert.deepEqual(pagesInOrder(tree, content.pages).map((page) => page.path), ['b', 'a']);
    assert.match(content.warnings[0] ?? '', /_meta\.json lists "missing"/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('heading ids follow GitHub: lower case, no punctuation, numbered repeats', () => {
  const slug = createSlugger();
  assert.equal(slug('Hello, World!'), 'hello-world');
  assert.equal(slug('Hello, World!'), 'hello-world-1');
  assert.equal(slug('API & keys'), 'api--keys');
  assert.equal(slug('Café crème'), 'café-crème');
  assert.equal(slug('???'), 'section');
});
