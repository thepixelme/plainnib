// Docs versions: the `versions` setting, a folder per version in `versions/`, their addresses,
// sidebars and links, the version menu, the notices, `noIndex` and `data-version`.

import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildSite, type PagesFile, type SiteBuild } from '../src/build.ts';
import { loadConfig } from '../src/config.ts';
import { MarkdownRenderer } from '../src/markdown/render.ts';
import { createDocsMcpHandler, type DocsMcpHandler } from '../src/mcp/http.ts';
import { buildSource } from '../src/mcp/source.ts';
import { startDev } from '../src/server/dev.ts';
import { liveReload } from './dev-reload.ts';

const FIXTURE = fileURLToPath(new URL('./fixtures/versions', import.meta.url));

let scratch: string;
let site: SiteBuild;
// One renderer for every build, so code highlighting starts once.
const renderer = new MarkdownRenderer();

before(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'plainnib-versions-'));
  site = await buildSite(FIXTURE, { renderer });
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
const pagesFile = (build: SiteBuild) => JSON.parse(text(build, '_plainnib/pages.json')) as PagesFile;
/** The page's own content, between the title and the end of the article. */
const prose = (html: string) => /<div class="prose"[^>]*>([^]*?)<\/article>/.exec(html)?.[1] ?? '';
const links = (html: string) => [...prose(html).matchAll(/<a href="([^"]*)"/g)].map((match) => match[1]);
/** The version menu in the header, as its links and their marks. */
const menu = (html: string) => {
  const found = /<details class="version-menu"><summary aria-label="([^"]*)"><span>([^<]*)<\/span><\/summary><ul>([^]*?)<\/ul><\/details>/.exec(html);
  if (!found) return undefined;
  const items = [...(found[3] ?? '').matchAll(/<a href="([^"]*)"([^>]*)>([^<]*)<\/a>/g)].map(
    ([, href, marks, label]) => `${label} ${href}${marks?.includes('data-same-page') ? ' same' : ''}${marks?.includes('aria-current') ? ' current' : ''}`,
  );
  return { label: found[1], shown: found[2], items };
};
/** The notice at the top of a page: its kind and its words, without tags, and where it links. */
const notice = (html: string) => {
  const found = /<div class="callout (callout-\w+) version-notice" role="note">[^]*?<p>([^]*?)<\/p>/.exec(html);
  if (!found) return undefined;
  return { kind: found[1], words: (found[2] ?? '').replace(/<[^>]+>/g, '').replaceAll('&#39;', "'"), href: /<a href="([^"]*)"/.exec(found[2] ?? '')?.[1] };
};
/** The links in the sidebar, before its extras. */
const sidebar = (html: string) => {
  const nav = /<aside class="sidebar"[^>]*><nav[^>]*>([^]*?)(?:<ul class="sidebar-extra">|<\/nav>)/.exec(html)?.[1] ?? '';
  return [...nav.matchAll(/<a[^>]* href="([^"]*)"/g)].map((match) => match[1]);
};

/** Writes a content folder in a folder of its own. */
async function writeSite(files: Record<string, string>, config: Record<string, unknown>): Promise<string> {
  const folder = await mkdtemp(join(scratch, 'site-'));
  const all = { 'plainnib.json': json({ title: 'Docs', ...config }), ...files };
  for (const [path, data] of Object.entries(all)) {
    await mkdir(dirname(join(folder, path)), { recursive: true });
    await writeFile(join(folder, path), data);
  }
  return folder;
}

/** The message a content folder's settings stop the build with. */
async function configError(versions: unknown, files: Record<string, string> = {}, extra: Record<string, unknown> = {}): Promise<string> {
  const folder = await writeSite({ 'index.md': '# Home\n', ...files }, { versions, ...extra });
  try {
    await loadConfig(folder);
  } catch (error) {
    return (error as Error).message;
  }
  assert.fail('the settings were read without an error');
}

test('the setting is read: the default is the entry marked, or the first, and each label defaults to the name', async () => {
  const config = await loadConfig(FIXTURE);
  assert.deepEqual(config.versions, [
    { name: 'next', label: 'Next', labels: { en: 'Next', vi: 'Bản kế tiếp' }, default: false, noIndex: false },
    { name: '2.0', label: '2.0', default: true, noIndex: false },
    { name: '1.x', label: '1.x', default: false, noIndex: true },
    { name: '0.9', label: '0.9', url: 'https://v0-9.example.com/', default: false, noIndex: false },
  ]);
  const folder = await writeSite({ 'index.md': '# Home\n', 'versions/1.x/index.md': '# Old\n' }, { versions: [{ name: '2.x', banner: 'none' }, { name: '1.x', label: 'Version 1' }] });
  assert.deepEqual((await loadConfig(folder)).versions, [
    { name: '2.x', label: '2.x', default: true, noIndex: false, banner: 'none' },
    { name: '1.x', label: 'Version 1', default: false, noIndex: false },
  ]);
});

test('a setting that is wrong stops the build, saying what to write instead', async () => {
  const folders = { 'versions/1.x/index.md': '# Old\n' };
  assert.match(await configError({ name: '2.0' }), /"versions" must be a list of the docs' versions, newest first/);
  assert.match(await configError([]), /"versions" must be a list/);
  assert.match(await configError(['2.0']), /"versions\[0\]" must be an object, such as \{"name": "1.x"\}/);
  assert.match(await configError([{ name: '2.0', title: 'Two' }]), /"versions\[0\]" has "title", which isn't one of its settings: "name", "label", "url", "default", "banner", "noIndex"/);
  assert.match(await configError([{ label: 'Two' }]), /"versions\[0\]" needs "name", the version's name, such as "1.x"/);
  assert.match(await configError([{ name: '1 x' }]), /"versions\[0\]"."name" .*so use letters, digits, "-", "_" and "."/);
  assert.match(await configError([{ name: 'a/b' }]), /"versions\[0\]"."name" .*such as "1.x"/);
  assert.match(await configError([{ name: '_plainnib' }]), /can't be "_plainnib": its pages' addresses would start with \/_plainnib\/, where plainnib keeps its own files/);
  // Nor a file the build writes at the top of the site, compared without capitals, as a Mac or Windows disk compares names.
  for (const [name, file] of [['llms.txt', 'llms.txt'], ['llms-full.txt', 'llms-full.txt'], ['404.html', '404.html'], ['INDEX.MD', 'index.md'], ['index.html', 'index.html'], ['rss.xml', 'rss.xml']]) {
    assert.match(
      await configError([{ name: '2.0' }, { name }]),
      new RegExp(`"versions\\[1\\]"."name" can't be "${name}": its pages would be in a folder /${name}/, where the build writes the file /${file}. Choose another name.`),
    );
  }
  assert.match(
    await configError([{ name: '2.0' }, { name: 'VI' }], {}, { i18n: { defaultLanguage: 'en', languages: ['en', 'vi'] } }),
    /"versions\[1\]"."name" is "VI", the code of a language in "i18n.languages", so its pages' addresses, \/VI\/…, would be those of the "vi" pages. Choose another name./,
  );
  assert.match(await configError([{ name: '2.0' }, { name: '1.x' }, { name: '1.X', url: 'https://old.example.com/' }], folders), /"versions" has "1.x" and "1.X", which differ only in capitals/);
  assert.match(await configError([{ name: '2.0' }, { name: '1.x' }, { name: '1.x' }], folders), /"versions" has "1.x" twice. Name each version once./);
  assert.match(await configError([{ name: '2.0', url: 'https://example.com/' }]), /"versions\[0\]" is the current docs, the pages in the content folder, so it can't have "url"/);
  assert.match(await configError([{ name: '2.0' }, { name: '1.x', url: 'ftp://old.example.com/' }]), /"versions\[1\]"."url" must be the full address of the site where the version is, such as "https:\/\/v1.example.com\/"/);
  assert.match(await configError([{ name: '2.0' }, { name: '1.x', url: 'https://old.example.com/', default: true }]), /is hosted elsewhere, at its "url", so "default" means nothing for it/);
  assert.match(await configError([{ name: '2.0' }, { name: '1.x', url: 'https://old.example.com/', noIndex: true }]), /so "noIndex" means nothing for it/);
  assert.match(await configError([{ name: '2.0', default: true }, { name: '1.x', default: true }], folders), /marks "2.0" and "1.x" as "default". Mark only one of them/);
  assert.match(await configError([{ name: '2.0', banner: 'old' }]), /"versions\[0\]"."banner" must be "unreleased", "unmaintained" or "none", for no notice, not "old"/);
  assert.match(await configError([{ name: '2.0', banner: 'unmaintained' }]), /the version "2.0" is the default, so .*"banner": "unmaintained" means nothing for it/);
  assert.match(await configError([{ name: '2.0', noIndex: 'yes' }]), /"versions\[0\]"."noIndex" must be true or false/);
  assert.match(await configError([{ name: '2.0', label: '' }]), /"versions\[0\]"."label" must be the name the version menu shows, such as "Next"\./);
  assert.match(
    await configError([{ name: '2.0', label: { fr: 'Deux' } }], {}, { i18n: { defaultLanguage: 'en', languages: ['en', 'vi'] } }),
    /"versions\[0\]"."label" has "fr", which isn't one of the codes in "i18n.languages": "en", "vi"/,
  );
  // Each version but the current docs, and those hosted elsewhere, is read from its folder, which must be there.
  assert.match(
    await configError([{ name: '2.0' }, { name: '1.x' }]),
    /"versions\[1\]" is the version "1.x", whose pages are read from the folder versions\/1.x\/ in the content folder, but there is no such folder. Copy the docs of that version there, or give its "url"/,
  );
  assert.match(await configError([{ name: '2.0' }, { name: '1.x' }], { 'versions/1.x': 'a file' }), /there is no such folder/);
});

test('without the setting, versions/ is a folder of pages like any other; with it, a folder it doesn\'t list is left out, with a note', async () => {
  // Release notes in versions/, on a site that has no versions: dev, check and the MCP server read them as `build` does.
  const folder = await writeSite(
    { 'index.md': '# Home\n\nSee [the 2.0 notes](versions/v2.md).\n', 'versions/v2.md': '# Notes for 2.0\n\nWhat changed in kumquat.\n', 'versions/1.x/index.md': '# Old\n', 'versions/1.x/guides/a.md': '# A\n' },
    {},
  );
  const build = await buildSite(folder, { renderer });
  assert.deepEqual(build.pages.map((page) => page.path).sort(), ['', 'versions/1.x', 'versions/1.x/guides/a', 'versions/v2']);
  assert.ok(build.files.has('versions/v2/index.html'));
  assert.deepEqual(build.warnings, []);
  assert.ok(!build.notes.some((note) => note.includes('left out of the site')), build.notes.join('\n'));
  const docs = await buildSource(build).load();
  assert.ok(docs.site.pages.some((page) => page.path === 'versions/v2'));
  assert.deepEqual(docs.search.search('kumquat', 1).map((hit) => hit.url), ['/versions/v2/']);
  // With it, a folder it doesn't list is left out too, and named.
  const listed = await writeSite({ 'index.md': '# Home\n', 'versions/1.x/index.md': '# Old\n', 'versions/0.9/index.md': '# Older\n' }, { versions: [{ name: '2.0' }, { name: '1.x' }] });
  const both = await buildSite(listed, { renderer });
  assert.deepEqual(both.pages.map((page) => page.path), ['', '1.x']);
  assert.ok(both.notes.some((note) => note.startsWith('versions/0.9/ is left out of the site')));
});

test('a version whose folder has no pages is a warning, since the menu\'s link to it would go nowhere', async () => {
  const empty = await writeSite({ 'index.md': '# Home\n', 'versions/1.x/img/logo.svg': '<svg/>', 'versions/0.9/old.md': '---\ndraft: true\n---\n# Old\n' }, { versions: [{ name: '2.0' }, { name: '1.x' }, { name: '0.9' }] });
  const build = await buildSite(empty, { renderer });
  assert.deepEqual(build.warnings, [
    'versions/1.x/, the folder of the version "1.x", has no pages, so the version menu\'s link to it goes to a page that isn\'t there. Copy the docs of that version there, or take it out of "versions" in plainnib.json.',
    'versions/0.9/, the folder of the version "0.9", has no pages, so the version menu\'s link to it goes to a page that isn\'t there. Copy the docs of that version there, or take it out of "versions" in plainnib.json.',
  ]);
  // The current docs too.
  const current = await writeSite({ 'img/logo.svg': '<svg/>', 'versions/1.x/index.md': '# Old\n' }, { versions: [{ name: 'next' }, { name: '1.x', default: true }] });
  assert.deepEqual((await buildSite(current, { renderer })).warnings, [
    'The current docs, the version "next", have no pages, so the version menu\'s link to it goes to a page that isn\'t there. Write its pages in the content folder, or take it out of "versions" in plainnib.json.',
  ]);
});

test('a version name that is the start of an address in the default version stops the build', async () => {
  const versions = [{ name: '2.0' }, { name: '1.x' }];
  const old = { 'versions/1.x/index.md': '# Old\n' };
  const build = async (files: Record<string, string>, setting: unknown = versions) => buildSite(await writeSite({ 'index.md': '# Home\n', ...old, ...files }, { versions: setting }), { renderer });
  await assert.rejects(
    build({ '1.x/guide.md': '# Guide\n' }),
    /1.x\/guide.md: its address \/1.x\/guide\/ would start with \/1.x\/, where the pages of the version "1.x" are. Rename the folder "1.x", or the version./,
  );
  await assert.rejects(build({ '1.X.md': '# One\n' }), /1.X.md: its address \/1.X\/ would start with \/1.X\/, where the pages of the version "1.x" are. Rename the file, or the version./);
  await assert.rejects(build({ 'one.md': '---\nslug: 1.x\n---\n# One\n' }), /one.md: its address \/1.x\/ would start with \/1.x\/, where the pages of the version "1.x" are. Change its "slug", or rename the version./);
  await assert.rejects(build({ '1.x/a.png': 'png' }), /1.x\/a.png: it would be served at \/1.x\/a.png, among the pages of the version "1.x". Rename the folder "1.x", or the version./);
  // When the current docs aren't the default, it is the default version's folder that counts.
  await assert.rejects(
    build({ 'versions/2.0/1.x/a.md': '# A\n', 'versions/2.0/index.md': '# Two\n' }, [{ name: 'next' }, { name: '2.0', default: true }, { name: '1.x' }]),
    /versions\/2.0\/1.x\/a.md: its address \/1.x\/a\/ would start with \/1.x\/, where the pages of the version "1.x" are/,
  );
  // A version hosted elsewhere has no pages here, so nothing clashes with it.
  const elsewhere = await build({ '0.9/a.md': '# A\n' }, [{ name: '2.0' }, { name: '1.x' }, { name: '0.9', url: 'https://old.example.com/' }]);
  assert.ok(elsewhere.pages.some((page) => page.path === '0.9/a'));
});

test('each version has its addresses: none for the default, its name for the others, after the language', () => {
  const paths = site.pages.map((page) => `${page.version} ${page.language} /${page.path}`);
  assert.deepEqual(paths, [
    '2.0 en /',
    '2.0 en /guides/install',
    '2.0 en /guides/setup',
    '2.0 en /reference/api',
    '2.0 en /reference/api/orders',
    '2.0 vi /vi',
    '2.0 vi /vi/guides/install',
    'next en /next',
    'next en /next/guides/install',
    'next en /next/guides/setup',
    'next en /next/guides/streaming',
    'next vi /vi/next',
    'next vi /vi/next/guides/install',
    '1.x en /1.x',
    '1.x en /1.x/guides/install',
    '1.x en /1.x/guides/legacy-setup',
  ]);
  // Pages not yet translated are shown untranslated in each version.
  for (const path of ['vi/guides/setup', 'vi/reference/api/orders', 'vi/next/guides/streaming', 'vi/1.x', 'vi/1.x/guides/legacy-setup']) {
    assert.match(text(site, `${path}/index.html`), /<div class="callout callout-info untranslated"/, path);
  }
  // Each version's files are served under its prefix, the default version's without one.
  assert.ok(site.files.has('img/parts.svg'));
  assert.ok(site.files.has('next/i18n/text.json'));
  assert.ok(!site.files.has('versions/2.0/img/parts.svg'));
});

test('pages.json lists the versions and gives each page its own', () => {
  const file = pagesFile(site);
  assert.deepEqual(file.versions, [
    { name: 'next', label: 'Next' },
    { name: '2.0', label: '2.0', default: true },
    { name: '1.x', label: '1.x' },
    { name: '0.9', label: '0.9', url: 'https://v0-9.example.com/' },
  ]);
  assert.deepEqual(new Set(file.pages.map((page) => page.version)), new Set(['2.0', 'next', '1.x']));
  // Without versions, there is neither.
  assert.equal(pagesFile(site).pages.find((page) => page.path === '1.x/guides/legacy-setup')?.section, 'Guides');
});

test('each version is a site within the site: its own sidebar, home page, pager and breadcrumbs', () => {
  assert.deepEqual(sidebar(text(site, 'guides/install/index.html')), ['/docs/', '/docs/guides/install/', '/docs/guides/setup/', '/docs/reference/api/', '/docs/reference/api/orders/']);
  assert.deepEqual(sidebar(text(site, 'next/guides/install/index.html')), ['/docs/next/', '/docs/next/guides/install/', '/docs/next/guides/setup/', '/docs/next/guides/streaming/']);
  // A sidebar link starting with `/` in a version's _meta.json is read from the version's top.
  assert.deepEqual(sidebar(text(site, '1.x/guides/install/index.html')), ['/docs/1.x/', '/docs/1.x/guides/install/', '/docs/1.x/guides/legacy-setup/', '/docs/1.x/guides/install/']);
  assert.deepEqual(sidebar(text(site, 'vi/next/index.html')), ['/docs/vi/next/', '/docs/vi/next/guides/install/', '/docs/vi/next/guides/setup/', '/docs/vi/next/guides/streaming/']);
  // The site's title goes to the version's home page, in the page's language.
  assert.match(text(site, '1.x/guides/install/index.html'), /<a class="brand" href="\/docs\/1.x\/">/);
  assert.match(text(site, 'vi/next/guides/install/index.html'), /<a class="brand" href="\/docs\/vi\/next\/">/);
  assert.match(text(site, 'guides/install/index.html'), /<a class="brand" href="\/docs\/">/);
  // The pager stays inside the version.
  const pager = (html: string) => [...(/<nav class="pager"[^>]*>([^]*?)<\/nav>/.exec(html)?.[1] ?? '').matchAll(/href="([^"]*)"/g)].map((match) => match[1]);
  assert.deepEqual(pager(text(site, 'next/guides/setup/index.html')), ['/docs/next/guides/install/', '/docs/next/guides/streaming/']);
  assert.deepEqual(pager(text(site, '1.x/guides/install/index.html')), ['/docs/1.x/', '/docs/1.x/guides/legacy-setup/']);
  // The language menu stays in the version.
  assert.match(text(site, 'next/guides/install/index.html'), /<a href="\/docs\/vi\/next\/guides\/install\/" hreflang="vi"/);
  // The breadcrumbs, too: the API's folder, in 2.0.
  assert.match(text(site, 'reference/api/orders/index.html'), /<nav class="breadcrumbs"[^>]*><ol><li><span>Reference<\/span><\/li><li><a href="\/docs\/reference\/api\/">/);
});

test('links are read inside their version, and those starting with / from its top', () => {
  // A copied version keeps working as it was: `/guides/setup/` goes to its own page.
  assert.deepEqual(links(text(site, 'guides/install/index.html')).filter((href) => !href?.startsWith('#')), ['/docs/guides/setup/', '/docs/guides/setup/', '/docs/1.x/guides/install/']);
  assert.deepEqual(links(text(site, 'next/guides/install/index.html')).filter((href) => !href?.startsWith('#')), ['/docs/next/guides/setup/', '/docs/next/guides/setup/', '/docs/next/guides/streaming/']);
  assert.deepEqual(links(text(site, 'vi/next/guides/install/index.html')).filter((href) => !href?.startsWith('#')), ['/docs/vi/next/guides/setup/', '/docs/vi/next/guides/setup/']);
  assert.deepEqual(links(text(site, '1.x/guides/install/index.html')).filter((href) => !href?.startsWith('#')), ['/docs/1.x/guides/legacy-setup/']);
  assert.deepEqual(links(text(site, 'next/guides/setup/index.html')), ['/docs/next/guides/install/#get-it']);
  // `/` paths to pages' files and images, too, from the version's folder.
  const home = prose(text(site, 'index.html'));
  assert.match(home, /<a href="\/docs\/guides\/install\/">installing Acme<\/a>/);
  assert.match(home, /<img src="\/docs\/img\/parts.svg"/);
  assert.match(prose(text(site, '1.x/index.html')), /<a href="\/docs\/1.x\/guides\/install\/">installing Acme<\/a>/);
  // The site builds with --strict: every link was found.
  assert.deepEqual(site.warnings, []);
});

test('a broken link in a version names the file in its folder', async () => {
  const folder = await writeSite(
    {
      'index.md': '# Home\n\n[Gone](/guides/gone/) [Here](/guides/here.md)\n',
      'guides/here.md': '# Here\n',
      'versions/1.x/index.md': '# Old\n\n[Here](/guides/here.md) [Gone](gone.md) [Up](/guides/)\n',
      'versions/1.x/guides/_meta.json': json({ pages: ['a', '[Missing](/missing/)'] }),
      'versions/1.x/guides/a.md': '# A\n\n[Top](#nowhere) [Home](/#nowhere)\n',
    },
    { versions: [{ name: '2.0' }, { name: '1.x' }] },
  );
  const build = await buildSite(folder, { renderer });
  assert.deepEqual(build.warnings, [
    'versions/1.x/index.md:3 links to /guides/here.md, but there is no such page (or it is a draft)',
    'versions/1.x/index.md:3 links to gone.md, but there is no such page (or it is a draft)',
    'versions/1.x/guides/a.md:3 links to #nowhere, but this page has no heading or element with that id.',
    'versions/1.x/guides/a.md:3 links to #nowhere, but versions/1.x/index.md has no heading or element with that id.',
    'versions/1.x/guides/_meta.json links to /1.x/missing/, but there is no such page or file.',
  ]);
});

test('own components and API pages are each version\'s own', () => {
  assert.match(prose(text(site, 'guides/install/index.html')), /<span class="badge">Version 2.0<\/span>/);
  assert.match(prose(text(site, 'next/guides/install/index.html')), /<span class="badge">Since next<\/span>/);
  assert.match(prose(text(site, '1.x/guides/install/index.html')), /<span class="badge">Version 1.x<\/span>/);
  // The OpenAPI file in 2.0's folder makes its pages in 2.0, and its edit links go to it.
  assert.equal(site.pages.filter((page) => page.path.includes('reference/api')).length, 2);
  assert.match(text(site, 'reference/api/orders/index.html'), /href="https:\/\/github.com\/acme\/acme\/edit\/main\/docs\/versions\/2.0\/api\/shop.yaml"/);
  assert.match(prose(text(site, 'reference/api/index.html')), /<a href="\/docs\/reference\/api\/orders\/#/);
});

test('an openapi entry makes its pages in the version its file is in', async () => {
  const api = 'openapi: 3.1.0\ninfo: {title: API, version: "1"}\npaths:\n  /a:\n    get:\n      summary: Get a\n      responses: {"200": {description: OK}}\n';
  const files = { 'index.md': '# Home\n', 'api.yaml': api, 'versions/1.x/index.md': '# Old\n', 'versions/1.x/api.yaml': api };
  const versions = [{ name: '2.0' }, { name: '1.x' }];
  const both = await buildSite(
    await writeSite(files, { versions, openapi: [{ file: 'api.yaml', folder: 'api' }, { file: 'versions/1.x/api.yaml', folder: 'versions/1.x/api' }] }),
    { renderer },
  );
  assert.deepEqual(both.pages.filter((page) => page.path.includes('api')).map((page) => `${page.version} ${page.path}`), ['2.0 api', '2.0 api/other', '1.x 1.x/api', '1.x 1.x/api/other']);
  await assert.rejects(
    buildSite(await writeSite(files, { versions, openapi: [{ file: 'versions/1.x/api.yaml', folder: 'api' }] }), { renderer }),
    /"openapi" entry for versions\/1.x\/api.yaml makes its pages in api, but its file is in versions\/1.x\/, the version "1.x". An OpenAPI file's pages are made in its own version, so write a folder there, such as "versions\/1.x\/reference\/api"./,
  );
  await assert.rejects(
    buildSite(await writeSite(files, { versions, openapi: [{ file: 'api.yaml', folder: 'versions/1.x/api' }] }), { renderer }),
    /but its file is in the current docs, outside the versions' folders/,
  );
});

test('the version menu links to the same page in each version, or its home page, without JavaScript', () => {
  assert.deepEqual(menu(text(site, 'guides/install/index.html')), {
    label: 'Version: 2.0',
    shown: '2.0',
    items: ['Next /docs/next/guides/install/ same', '2.0 /docs/guides/install/ current', '1.x /docs/1.x/guides/install/ same', '0.9 https://v0-9.example.com/'],
  });
  // A page only in one version: the others link to their home pages.
  assert.deepEqual(menu(text(site, 'next/guides/streaming/index.html'))?.items, ['Next /docs/next/guides/streaming/ current', '2.0 /docs/', '1.x /docs/1.x/', '0.9 https://v0-9.example.com/']);
  assert.deepEqual(menu(text(site, '1.x/guides/legacy-setup/index.html'))?.items, ['Next /docs/next/', '2.0 /docs/', '1.x /docs/1.x/guides/legacy-setup/ current', '0.9 https://v0-9.example.com/']);
  // In Vietnamese, in Vietnamese: its words and the labels given in it.
  assert.deepEqual(menu(text(site, 'vi/guides/install/index.html')), {
    label: 'Phiên bản: 2.0',
    shown: '2.0',
    items: ['Bản kế tiếp /docs/vi/next/guides/install/ same', '2.0 /docs/vi/guides/install/ current', '1.x /docs/vi/1.x/guides/install/ same', '0.9 https://v0-9.example.com/'],
  });
  assert.equal(menu(text(site, 'vi/next/index.html'))?.shown, 'Bản kế tiếp');
  // On phones it is in the menu, beside the language menu, as the header's links are.
  assert.match(text(site, 'guides/install/index.html'), /<li class="sidebar-versions"><details class="version-menu">/);
  // `plainnib check` checks the address of a version hosted elsewhere, as it checks the header's links.
  assert.ok(site.externalLinks.some((link) => link.url === 'https://v0-9.example.com/' && link.where === 'plainnib.json'));
  // A `<details>` of plain links, which opens without JavaScript; the script only adds the place on the page.
  assert.match(text(site, 'guides/install/index.html'), /<div class="topbar-end">[^]*<details class="version-menu">[^]*<\/details><details class="language-menu">/);
});

test('pages in a newer version say it isn\'t released yet, and in an older one that it is no longer maintained', () => {
  assert.deepEqual(notice(text(site, 'next/guides/install/index.html')), {
    kind: 'callout-info',
    words: "This page is for Next, which isn't released yet. The current version is 2.0.",
    href: '/docs/guides/install/',
  });
  assert.deepEqual(notice(text(site, '1.x/guides/legacy-setup/index.html')), {
    kind: 'callout-warn',
    words: 'This page is for 1.x, which is no longer maintained. The current version is 2.0.',
    href: '/docs/',
  });
  assert.deepEqual(notice(text(site, 'vi/next/guides/install/index.html')), {
    kind: 'callout-info',
    words: 'Trang này dành cho Bản kế tiếp, bản chưa phát hành. Phiên bản hiện tại là 2.0.',
    href: '/docs/vi/guides/install/',
  });
  assert.deepEqual(notice(text(site, 'vi/1.x/guides/install/index.html')), {
    kind: 'callout-warn',
    words: 'Trang này dành cho 1.x, bản không còn được duy trì. Phiên bản hiện tại là 2.0.',
    href: '/docs/vi/guides/install/',
  });
  assert.equal(notice(text(site, 'guides/install/index.html')), undefined);
  assert.equal(notice(text(site, '404.html')), undefined);
});

test('"banner" sets a version\'s notice by hand, or turns it off', async () => {
  const files = { 'index.md': '# Home\n', 'versions/1.x/index.md': '# One\n', 'versions/0.x/index.md': '# Zero\n' };
  const build = await buildSite(await writeSite(files, { versions: [{ name: '2.0' }, { name: '1.x', banner: 'unreleased' }, { name: '0.x', banner: 'none' }] }), { renderer });
  assert.equal(notice(text(build, '1.x/index.html'))?.kind, 'callout-info');
  assert.equal(notice(text(build, '0.x/index.html')), undefined);
  // Without translations, the strings aren't asked of anyone.
  assert.deepEqual(build.warnings, []);
});

test('every page carries data-version, and a version with noIndex asks search engines to leave it out', () => {
  for (const [path, version] of [['index.html', '2.0'], ['vi/next/index.html', 'next'], ['1.x/guides/install/index.html', '1.x'], ['404.html', '2.0']] as const) {
    assert.match(text(site, path), new RegExp(`<html [^>]*data-version="${version.replace('.', '\\.')}">`), path);
  }
  const robots = /<meta name="robots" content="noindex">/;
  assert.match(text(site, '1.x/index.html'), robots);
  assert.match(text(site, 'vi/1.x/guides/install/index.html'), robots);
  assert.doesNotMatch(text(site, 'index.html'), robots);
  assert.doesNotMatch(text(site, 'next/index.html'), robots);
  // Nothing else changes: its pages still have their canonical links.
  assert.match(text(site, '1.x/index.html'), /<link rel="canonical" href="https:\/\/example.com\/docs\/1.x\/">/);
});

test('edit links point at the file in the version\'s folder', () => {
  const edit = (path: string) => /<a class="edit-link" href="([^"]*)"/.exec(text(site, path))?.[1];
  assert.equal(edit('guides/install/index.html'), 'https://github.com/acme/acme/edit/main/docs/versions/2.0/guides/install.mdx');
  assert.equal(edit('1.x/guides/legacy-setup/index.html'), 'https://github.com/acme/acme/edit/main/docs/versions/1.x/guides/legacy-setup.md');
  assert.equal(edit('next/guides/install/index.html'), 'https://github.com/acme/acme/edit/main/docs/guides/install.mdx');
  assert.equal(edit('vi/guides/install/index.html'), 'https://github.com/acme/acme/edit/main/docs/versions/2.0/guides/install.vi.mdx');
});

test('the top llms files list the default version (see versions-search.test.ts for the others)', () => {
  const llms = text(site, 'llms.txt');
  assert.match(llms, /\[Install\]\(https:\/\/example.com\/docs\/guides\/install.md\)/);
  assert.doesNotMatch(llms, /\/(next|1\.x)\/guides\//);
  // Every page still has its Markdown copy.
  assert.ok(site.files.has('1.x/guides/legacy-setup.md'));
  assert.ok(site.files.has('next/guides/streaming.md'));
});

test('a site without versions has no version menu, notice or data-version', async () => {
  const build = await buildSite(await writeSite({ 'index.md': '# Home\n' }, {}), { renderer });
  const html = text(build, 'index.html');
  assert.doesNotMatch(html, /version-menu|version-notice|data-version|name="robots"/);
  assert.equal(pagesFile(build).versions, undefined);
  assert.equal(pagesFile(build).pages[0]?.version, undefined);
});

test('versions with translations in language folders', async () => {
  const folder = await writeSite(
    {
      'en/index.md': '# Home\n\nSee [install](/en/guides/install.md) and ![logo](/img/logo.svg).\n',
      'vi/index.md': '# Trang chủ\n\nXem [cài đặt](/guides/install/).\n',
      'en/guides/install.md': '# Install\n\n[Home](/) [setup](setup.md)\n',
      'en/guides/setup.md': '# Setup\n',
      'vi/guides/install.md': '# Cài đặt\n\n[Trang chủ](/) [thiết lập](setup.md)\n',
      'en/img/logo.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>',
      'versions/1.x/en/index.md': '# Home 1\n\nSee [install](/guides/install/), [the file](/en/guides/install.md) and ![logo](/img/logo.svg).\n',
      'versions/1.x/vi/index.md': '# Trang chủ 1\n\nXem [cài đặt](/guides/install/).\n',
      'versions/1.x/en/guides/install.md': '# Install 1\n\n[Home](/) [old](old.md)\n',
      'versions/1.x/en/guides/old.md': '# Old\n',
      'versions/1.x/en/img/logo.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>',
      'versions/1.x/en/guides/_meta.json': json({ pages: ['old', 'install', '[Top](/)'] }),
    },
    { i18n: { defaultLanguage: 'en', languages: ['en', 'vi'], parser: 'dir', text: { vi: {} } }, versions: [{ name: '2.x' }, { name: '1.x' }] },
  );
  const build = await buildSite(folder, { renderer });
  assert.deepEqual(
    build.warnings.filter((warning) => !warning.includes('has no strings for "vi"')),
    [],
  );
  assert.deepEqual(build.pages.map((page) => `${page.version} /${page.path}`), [
    '2.x /',
    '2.x /guides/install',
    '2.x /guides/setup',
    '2.x /vi',
    '2.x /vi/guides/install',
    '1.x /1.x',
    '1.x /1.x/guides/old',
    '1.x /1.x/guides/install',
    '1.x /vi/1.x',
  ]);
  assert.ok(build.files.has('1.x/img/logo.svg'));
  assert.ok(build.files.has('vi/1.x/guides/old/index.html'));
  assert.deepEqual(links(text(build, '1.x/index.html')), ['/1.x/guides/install/', '/1.x/guides/install/']);
  assert.match(prose(text(build, '1.x/index.html')), /<img src="\/1.x\/img\/logo.svg"/);
  assert.deepEqual(links(text(build, 'vi/1.x/index.html')), ['/vi/1.x/guides/install/']);
  assert.deepEqual(links(text(build, '1.x/guides/install/index.html')), ['/1.x/', '/1.x/guides/old/']);
  assert.deepEqual(sidebar(text(build, '1.x/guides/old/index.html')), ['/1.x/', '/1.x/guides/old/', '/1.x/guides/install/', '/1.x/']);
  assert.deepEqual(menu(text(build, 'vi/1.x/guides/install/index.html'))?.items, ['2.x /vi/guides/install/ same', '1.x /vi/1.x/guides/install/ current']);
  // A page in a version's language folder that isn't in one stops the build, naming where it goes.
  await writeFile(join(folder, 'versions/1.x/stray.md'), '# Stray\n');
  await assert.rejects(buildSite(folder, { renderer }), /versions\/1.x\/stray.md isn't in a language's folder.*such as versions\/1.x\/en\/stray.md or versions\/1.x\/vi\/stray.md/);
});

test('a graph shows the pages of its version only', async () => {
  const folder = await writeSite(
    {
      'index.mdx': '---\ntitle: Home\n---\n\n<GraphView />\n',
      'guides/a.md': '# A\n',
      'versions/1.x/index.mdx': '---\ntitle: Home 1\n---\n\n<GraphView />\n\n<GraphView section="old" />\n',
      'versions/1.x/old/b.md': '# B\n',
    },
    { versions: [{ name: '2.0' }, { name: '1.x' }] },
  );
  const build = await buildSite(folder, { renderer });
  const drawn = (path: string) => [...text(build, path).matchAll(/<a(?: class="graph-quiet")? href="([^"]*)" aria-label=/g)].map((match) => match[1]);
  assert.deepEqual(drawn('index.html'), ['/', '/guides/a/']);
  assert.deepEqual(drawn('1.x/index.html'), ['/1.x/', '/1.x/old/b/', '/1.x/old/b/']);
  // A section is a folder at the top of the version's folder.
  await writeFile(join(folder, 'versions/1.x/index.mdx'), '---\ntitle: Home 1\n---\n\n<GraphView section="guides" />\n');
  await assert.rejects(buildSite(folder, { renderer }), /"section" on <GraphView> is "guides", but the version "1.x" has no section by that name. Its sections, the folders at the top of versions\/1.x\/, are "old"./);
});

test('dev builds every version, and a change in a version\'s file rebuilds it', async () => {
  const folder = await writeSite({ 'index.md': '# Home\n', 'versions/1.x/index.md': '# First\n' }, { versions: [{ name: '2.0' }, { name: '1.x' }] });
  const dev = await startDev(folder, { port: 0, host: '127.0.0.1', log: () => {} });
  try {
    const old = new URL('1.x/', dev.url).href;
    assert.match(await (await fetch(old)).text(), /<h1>First<\/h1>/);
    const live = await liveReload(dev.url);
    await live.after(
      () => writeFile(join(folder, 'versions/1.x/index.md'), '# Second\n'),
      async () => /<h1>Second<\/h1>/.test(await (await fetch(old)).text()),
    );
    await live.close();
  } finally {
    await dev.close();
  }
});

test('the MCP tools read and search a site with versions (see versions-search.test.ts for more)', async () => {
  const handler = createDocsMcpHandler({ site: buildSource(site) });
  try {
    const page = await call(handler, 'read_page', { url: '/1.x/guides/legacy-setup/' });
    assert.ok(page.text.startsWith('# Legacy setup\n'), page.text.slice(0, 80));
    const found = await call(handler, 'search_docs', { query: 'config file by hand', version: '1.x' });
    assert.match(found.text, /https:\/\/example\.com\/docs\/1\.x\/guides\/legacy-setup\//);
    const listed = await call(handler, 'list_pages', {});
    assert.match(listed.text, /https:\/\/example\.com\/docs\/guides\/install\//);
  } finally {
    await handler.close();
  }
});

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
  const message = JSON.parse(body.startsWith('{') ? body : (/^data: (.*)$/m.exec(body)?.[1] ?? 'null')) as {
    result?: { content?: { text: string }[]; isError?: boolean };
  };
  return { text: message.result?.content?.[0]?.text ?? '', isError: message.result?.isError === true };
}
