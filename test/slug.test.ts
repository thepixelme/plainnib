import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { buildSite, type PagesFile, type SiteBuild } from '../src/build.ts';
import { loadContent, parsePage } from '../src/content/load.ts';
import { buildTree, pagesInOrder, sectionOf, tabOf } from '../src/content/tree.ts';

let scratch: string;

before(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'plainnib-slug-'));
});
after(() => rm(scratch, { recursive: true, force: true }));

/** Writes a site from a list of files into a new folder. */
async function siteOf(files: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(join(scratch, 'site-'));
  for (const [path, data] of Object.entries(files)) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), data);
  }
  return dir;
}

const fileOf = (build: SiteBuild, path: string) => {
  const data = build.files.get(path)?.data;
  assert.ok(data !== undefined, `${path} was not built`);
  return String(data);
};
const hrefs = (html: string) => [...html.matchAll(/<a [^>]*href="([^"]*)"/g)].map((match) => match[1]);

const GUIDES = {
  'plainnib.json': JSON.stringify({
    title: 'Slugs',
    url: 'https://example.com/',
    github: { repo: 'owner/repo', edit: true, branch: 'main', folder: 'docs' },
  }),
  'index.md': '# Home\n\nStart with [the intro](guides/01-intro.md) or [setup](./guides/02-setup.md#steps).\n',
  'guides/_meta.json': JSON.stringify({ title: 'Guides', root: true, pages: ['03-extra', '02-setup', '01-intro'] }),
  'guides/01-intro.md': '---\ntitle: Introduction\nslug: intro\n---\n\nRead [setup](./02-setup.md) next.\n',
  'guides/02-setup.md': '# Setup\n\n## Steps\n\nBack to [the intro](01-intro.md#top).\n',
  'guides/03-extra.mdx': '---\nslug: more\n---\n\n# Extra\n\n<Callout>An MDX page with a slug.</Callout>\n',
  'news/2026-changes.md': '---\ntitle: Changes\nlayout: changelog\nslug: changes\n---\n\n## 1.0.0 (2026-01-02)\n\nThe first release.\n',
};

test('slug replaces the last part of the address, and nothing else', () => {
  assert.equal(parsePage('guides/01-intro.md', '---\nslug: intro\n---\n')?.path, 'guides/intro');
  assert.equal(parsePage('intro.md', '---\nslug: start\n---\n')?.path, 'start');
  // Folders in brackets still leave the address, and a slug with letters of any language and dots works.
  assert.equal(parsePage('guides/(basics)/01-setup.md', '---\nslug: setup\n---\n')?.path, 'guides/setup');
  assert.equal(parsePage('vi/01-bat-dau.md', '---\nslug: bắt-đầu_v1.2\n---\n')?.path, 'vi/bắt-đầu_v1.2');
  const page = parsePage('guides/03-extra.mdx', '---\nslug: more\n---\n\n# Extra\n');
  assert.equal(page?.path, 'guides/more');
  assert.equal(page?.format, 'mdx');
  assert.equal(page?.file, 'guides/03-extra.mdx', 'the page keeps its file');
  assert.equal(page?.title, 'Extra');
});

test('a page with a slug keeps its place in the sidebar, its tab and its section, and _meta.json lists it by file name', async () => {
  const content = await loadContent(await siteOf(GUIDES));
  const tree = buildTree(content);
  const guides = tree.folders.get('guides');
  assert.deepEqual(
    guides?.children.map((node) => (node.type === 'page' ? `${node.page.file} → /${node.page.path}` : node.type)),
    ['guides/03-extra.mdx → /guides/more', 'guides/02-setup.md → /guides/02-setup', 'guides/01-intro.md → /guides/intro'],
  );
  assert.deepEqual(content.warnings, [], '_meta.json finds every page by its file name');
  const intro = content.pages.find((page) => page.file === 'guides/01-intro.md');
  assert.ok(intro);
  assert.equal(tabOf(tree, intro)?.path, 'guides');
  assert.equal(sectionOf(tree, intro), 'Guides');
  assert.deepEqual(pagesInOrder(tree, content.pages).map((page) => page.path), ['', 'guides/more', 'guides/02-setup', 'guides/intro', 'news/changes']);
});

test('links written as file paths reach the page at its new address; the feed and edit link follow it', async () => {
  const build = await buildSite(await siteOf(GUIDES));
  assert.deepEqual(build.warnings, []);
  assert.ok(build.files.has('guides/intro/index.html'));
  assert.ok(build.files.has('guides/intro.md'));
  assert.ok(build.files.has('guides/more/index.html'));
  assert.ok(!build.files.has('guides/01-intro/index.html'), 'nothing is left at the address of the file');

  const home = hrefs(fileOf(build, 'index.html'));
  assert.ok(home.includes('/guides/intro/'), 'a link to the file reaches the page');
  assert.ok(home.includes('/guides/02-setup/#steps'));
  assert.ok(hrefs(fileOf(build, 'guides/02-setup/index.html')).includes('/guides/intro/#top'));
  assert.ok(hrefs(fileOf(build, 'guides/intro/index.html')).includes('/guides/02-setup/'), 'links from the page are read from its file');
  assert.match(fileOf(build, 'index.md'), /\[the intro\]\(https:\/\/example\.com\/guides\/intro\.md\)/);

  const pages = (JSON.parse(fileOf(build, '_plainnib/pages.json')) as PagesFile).pages;
  const intro = pages.find((page) => page.path === 'guides/intro');
  assert.equal(intro?.url, 'https://example.com/guides/intro/');
  assert.equal(intro?.markdown, 'guides/intro.md');
  assert.equal(intro?.sectionName, 'guides');

  // The edit link opens the page's file.
  assert.match(fileOf(build, 'guides/intro/index.html'), /class="edit-link" href="https:\/\/github\.com\/owner\/repo\/edit\/main\/docs\/guides\/01-intro\.md"/);
  // A changelog page's feed sits beside it, at its new address.
  const changes = fileOf(build, 'news/changes/index.html');
  assert.match(changes, /<link rel="alternate" type="application\/rss\+xml" title="[^"]*" href="\/news\/changes\/rss\.xml">/);
  const feed = fileOf(build, 'news/changes/rss.xml');
  assert.match(feed, /<link>https:\/\/example\.com\/news\/changes\/<\/link>/);
  assert.match(feed, /<guid isPermaLink="true">https:\/\/example\.com\/news\/changes\/#100-2026-01-02<\/guid>/);
});

/** Runs git with no hooks or signing, so the machine's own settings don't matter. */
function git(cwd: string, args: string[]): Promise<string> {
  const settings = ['-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', '-c', 'user.name=Ann Lee', '-c', 'user.email=ann@example.com'];
  return new Promise((done, fail) => {
    execFile('git', [...settings, ...args], { cwd }, (error, stdout) => (error ? fail(error) : done(stdout)));
  });
}

test("page history follows the page's file", async () => {
  const dir = await siteOf({
    'plainnib.json': JSON.stringify({ title: 'Slugs', pageHistory: true }),
    'index.md': '# Home\n',
    'guides/01-intro.md': '---\nslug: intro\n---\n\n# Intro\n',
  });
  await git(dir, ['init', '-q', '-b', 'main']);
  await git(dir, ['add', '-A']);
  await git(dir, ['commit', '-q', '-m', 'Write the intro']);
  const build = await buildSite(dir);
  const html = fileOf(build, 'guides/intro/index.html');
  assert.match(html, /<details class="page-history">[^]*Write the intro[^]*<\/details>/);
  assert.match(html, /Changed by Ann Lee\./);
});

test('a bad slug stops the build, naming the file and the line of the "slug:" key', async () => {
  const page = (slug: string, file = 'guides/a.md') => () => parsePage(file, `---\ntitle: A\nslug: ${slug}\n---\n\nText\n`);
  assert.throws(page('..'), /^Error: guides\/a\.md:3: "slug" in the frontmatter can't be "\.\.", which names a folder rather than a page\. Use letters, digits, "-", "_" and "\.", such as "intro"\.$/);
  assert.throws(page('.'), /^Error: guides\/a\.md:3: "slug" in the frontmatter can't be "\."/);
  assert.throws(page('.hidden'), /^Error: guides\/a\.md:3: "slug" in the frontmatter can't start with "\."/);
  assert.throws(page('..up'), /can't start with "\."/);
  assert.throws(page('"."'), /^Error: guides\/a\.md:3: "slug" in the frontmatter can't be "\."/);
  assert.throws(page('a/b'), /^Error: guides\/a\.md:3: "slug" in the frontmatter must be one part of an address, not "a\/b"\./);
  assert.throws(page('../b'), /^Error: guides\/a\.md:3: "slug" in the frontmatter must be one part of an address, not "\.\.\/b"\./);
  assert.throws(page('"two words"'), /must be one part of an address, not "two words"/);
  assert.throws(page('""'), /must be one part of an address, not ""/);
  assert.throws(page('Index'), /^Error: guides\/a\.md:3: "slug" in the frontmatter can't be "Index", the name of a folder's own page/);
  assert.throws(page('2024'), /^Error: guides\/a\.md:3: "slug" in the frontmatter must be text; write a number in quotes, such as slug: "2024"\.$/);
  assert.throws(page('[a]'), /^Error: guides\/a\.md:3: "slug" in the frontmatter must be text\.$/);
  // Not on an index page, whose address is its folder's.
  assert.throws(page('start', 'guides/index.md'), /^Error: guides\/index\.md:3: "slug" can't be set on an index page, because its address is its folder's\./);
  assert.throws(page('start', 'index.mdx'), /^Error: index\.mdx:3: "slug" can't be set on an index page/);
  // The line counts from the top of the file, whatever the line endings.
  assert.throws(() => parsePage('a.md', '﻿---\r\ntitle: A\r\n\r\nslug: ..\r\n---\r\n'), /^Error: a\.md:4: /);
  assert.equal(parsePage('a.md', '---\ndraft: true\nslug: ..\n---\n'), undefined, 'a draft is not read');

  const dir = await siteOf({ 'index.md': '# Home\n', 'guides/01-intro.mdx': '---\ntitle: Intro\n\nslug: ..\n---\n' });
  await assert.rejects(buildSite(dir), /^Error: guides\/01-intro\.mdx:4: "slug" in the frontmatter can't be "\.\."/);
});

test('two pages at one address still stop the build, naming both files', async () => {
  const bySlug = await siteOf({ 'guides/a.md': '---\nslug: b\n---\n# A\n', 'guides/b.md': '# B\n' });
  await assert.rejects(loadContent(bySlug), /^Error: guides\/a\.md and guides\/b\.md would both be the page at \/guides\/b\. Rename one of them, or change its "slug"\.$/);
  const bothSlugs = await siteOf({ 'a.md': '---\nslug: same\n---\n', 'b.mdx': '---\nslug: same\n---\n' });
  await assert.rejects(buildSite(bothSlugs), /^Error: a\.md and b\.mdx would both be the page at \/same\./);
  // Without slugs, the message is as before.
  const plain = await siteOf({ 'guide.md': '# A\n', 'guide/index.md': '# B\n' });
  await assert.rejects(loadContent(plain), /^Error: guide\/index\.md and guide\.md would both be the page at \/guide\. Rename one of them\.$/);
});

test('two addresses that differ only in capitals stop the build, as a Mac or Windows keeps them in one folder', async () => {
  const bySlug = await siteOf({ 'a.md': '---\nslug: Intro\n---\n# First\n', 'intro.md': '# Second\n' });
  await assert.rejects(loadContent(bySlug), {
    message:
      'a.md and intro.md would be the pages at /Intro and /intro, which differ only in capitals or in how accented letters are written, so on a Mac or Windows one would replace the other. ' +
      'Rename one of them, or change its "slug".',
  });
  // By file name too: these two names differ on any disk, and so would Intro.md and intro.md on one that tells capitals apart.
  const byName = await siteOf({ 'Guide.md': '# A\n', 'guide/index.mdx': '# B\n' });
  await assert.rejects(loadContent(byName), {
    message: 'Guide.md and guide/index.mdx would be the pages at /Guide and /guide, which differ only in capitals or in how accented letters are written, so on a Mac or Windows one would replace the other. Rename one of them.',
  });
  // "café" written with é as one character, and with e and an accent: a Mac keeps both in one folder.
  const accents = await siteOf({ 'a.md': '---\nslug: caf\u00e9\n---\n# A\n', 'b.md': '---\nslug: cafe\u0301\n---\n# B\n' });
  await assert.rejects(loadContent(accents), /^Error: a\.md and b\.md would be the pages at \/caf\u00e9 and \/cafe\u0301, which differ only in capitals or in how accented letters are written/);
  // API pages are compared the same way, with written pages and with each other.
  const api = await siteOf({
    'plainnib.json': JSON.stringify({ openapi: [{ file: 'spec.yaml', folder: 'api' }] }),
    'spec.yaml': 'openapi: 3.1.0\ninfo: { title: T, version: "1" }\npaths:\n  /pets:\n    get: { tags: [Pets], responses: {} }\n',
    'api/Pets.md': '# Pets by hand\n',
  });
  await assert.rejects(buildSite(api), /^Error: .*api\/Pets\.md.* would be the pages at \/api\/Pets and \/api\/pets, which differ only in capitals/);
});
