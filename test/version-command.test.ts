// `plainnib version`, which copies the current docs into `versions/<name>/` and adds the version to
// the settings, and `plainnib dev --only-version`, which builds and serves one version alone.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmod, cp, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildSite, type SiteBuild } from '../src/build.ts';
import { makeVersion } from '../src/content/make-version.ts';
import { MarkdownRenderer } from '../src/markdown/render.ts';
import { startDev } from '../src/server/dev.ts';

const VERSIONS = fileURLToPath(new URL('./fixtures/versions', import.meta.url));
const OPENAPI = fileURLToPath(new URL('./fixtures/openapi', import.meta.url));
const CLI = fileURLToPath(new URL('../src/cli/main.ts', import.meta.url));

let scratch: string;
// One renderer for every build, so code highlighting starts once.
const renderer = new MarkdownRenderer();

before(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'plainnib-version-command-'));
});
after(async () => {
  await renderer.dispose();
  await rm(scratch, { recursive: true, force: true });
});

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

/** Runs the `plainnib` command in a folder, as a person would there. */
function run(args: string[], cwd: string): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, [CLI, ...args], { cwd });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => (stdout += chunk));
    child.stderr.on('data', (chunk: Buffer) => (stderr += chunk));
    child.on('error', fail);
    child.on('close', (code) => done({ code, stdout, stderr }));
  });
}

/** Every file in a folder, relative to it, with `/` between folders, in order. */
async function filesIn(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => !entry.isDirectory())
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)).split(sep).join('/'))
    .sort();
}

/** Writes files into a new folder of its own. */
async function writeSite(files: Record<string, string>): Promise<string> {
  const folder = await mkdtemp(join(scratch, 'site-'));
  for (const [path, data] of Object.entries(files)) {
    await mkdir(dirname(join(folder, path)), { recursive: true });
    await writeFile(join(folder, path), data);
  }
  return folder;
}

const text = (build: SiteBuild, path: string) => {
  const data = build.files.get(path)?.data;
  assert.ok(data !== undefined, `the build has ${path}`);
  return typeof data === 'string' ? data : Buffer.from(data).toString('utf8');
};

/** A site made from a copy of the OpenAPI fixture, with pages, and files the build leaves out. */
async function apiSite(): Promise<string> {
  const site = await writeSite({
    'plainnib.json': json({ title: 'Pets', openapi: [{ file: 'api/legacy.json', folder: 'reference/api', per: 'operation' }] }),
    'index.md': '# Home\n\nSee [setup](guides/setup.md) and [the API](reference/api/index.md).\n',
    'guides/_meta.json': json({ pages: ['setup'] }),
    'guides/setup.md': '# Setup\n\nBack [home](/), or to [the pets](/reference/api/getpet/).\n',
    'guides/_part.md': 'A snippet for pages to include.\n',
    'package.json': '{}\n',
    'package-lock.json': '{}\n',
    '.env': 'TOKEN=not-copied\n',
    '.cache/notes.md': '# Hidden\n',
    'node_modules/pkg/readme.md': '# A package\n',
    // An earlier build, in the output folder.
    'dist/index.html': '<!doctype html>\n',
    'dist/_plainnib/pages.json': '{}\n',
  });
  await cp(OPENAPI, join(site, 'api'), { recursive: true });
  // Links aren't followed by the build, so they aren't copied either.
  await writeFile(join(scratch, 'outside.md'), '# Outside\n');
  await symlink(join(scratch, 'outside.md'), join(site, 'linked.md'));
  return site;
}

test('plainnib version copies what the build reads into versions/<name>/, and adds the version and its API pages to the settings', async () => {
  const site = await apiSite();
  const made = await run(['version', '2.0'], site);
  assert.equal(made.code, 0, made.stderr);
  assert.equal(
    made.stdout,
    'Copied 7 files into versions/2.0/.\n' +
      'Changed plainnib.json:\n' +
      '  Added "versions", with the current docs first, named "latest", then the version "2.0".\n' +
      '  Added an "openapi" entry for versions/2.0/api/legacy.json, with its pages in versions/2.0/reference/api.\n',
  );
  // Pages, `_meta.json` files, snippets and API files; not the settings, the package files, hidden files, node_modules, the output folder or links.
  assert.deepEqual(await filesIn(join(site, 'versions')), [
    '2.0/api/common.yaml',
    '2.0/api/legacy.json',
    '2.0/api/shop.yaml',
    '2.0/guides/_meta.json',
    '2.0/guides/_part.md',
    '2.0/guides/setup.md',
    '2.0/index.md',
  ]);
  // The settings keep their order, with the new ones after them, and two spaces for each level.
  const settings = json({
    title: 'Pets',
    openapi: [
      { file: 'api/legacy.json', folder: 'reference/api', per: 'operation' },
      { file: 'versions/2.0/api/legacy.json', folder: 'versions/2.0/reference/api', per: 'operation' },
    ],
    versions: [{ name: 'latest', label: 'Latest' }, { name: '2.0' }],
  });
  assert.equal(await readFile(join(site, 'plainnib.json'), 'utf8'), settings);

  // A second time, the folder is there, and nothing changes.
  const again = await run(['version', '2.0'], site);
  assert.equal(again.code, 1);
  assert.match(again.stderr, /^error: versions\/2\.0\/ is already there\. Choose another name, or remove that folder first\.\n$/);
  assert.equal(await readFile(join(site, 'plainnib.json'), 'utf8'), settings);
  assert.deepEqual(await readdir(join(site, 'versions')), ['2.0']);

  // The site builds with --strict, the copy as a version of its own, with its API pages.
  const built = await run(['build', '--strict'], site);
  assert.equal(built.code, 0, built.stderr);
  const out = join(site, 'dist');
  for (const page of ['index.html', '2.0/index.html', '2.0/guides/setup/index.html', 'reference/api/getpet/index.html', '2.0/reference/api/getpet/index.html']) {
    assert.ok((await filesIn(out)).includes(page), `the build has ${page}`);
  }
  // Links starting with `/` in the copy stay in it.
  const setup = await readFile(join(out, '2.0/guides/setup/index.html'), 'utf8');
  assert.match(setup, /<a href="\/2\.0\/">home<\/a>/);
  assert.match(setup, /<a href="\/2\.0\/reference\/api\/getpet\/">the pets<\/a>/);
});

test('in a site with versions, the new one goes after the current docs, and --default makes it the default', async () => {
  const site = await mkdtemp(join(scratch, 'versions-'));
  await cp(VERSIONS, site, { recursive: true });
  await mkdir(join(site, 'public'));
  await writeFile(join(site, 'public', 'index.html'), '<!doctype html>\n');
  const before = await readFile(join(site, 'plainnib.json'), 'utf8');

  // A version that is there, or listed, or a language's code, is refused.
  const there = await run(['version', '2.0'], site);
  assert.equal(there.code, 1);
  assert.match(there.stderr, /versions\/2\.0\/ is already there/);
  const listed = await run(['version', '0.9'], site);
  assert.equal(listed.code, 1);
  assert.match(listed.stderr, /plainnib\.json already lists the version "0\.9" in "versions"\. Choose another name\./);
  const language = await run(['version', 'vi'], site);
  assert.equal(language.code, 1);
  assert.match(language.stderr, /The version's name is "vi", the code of a language in "i18n\.languages", so its pages' addresses, \/vi\/…, would be those of the "vi" pages\. Choose another name\./);
  assert.equal(await readFile(join(site, 'plainnib.json'), 'utf8'), before);

  // `--out` names the output folder to leave out.
  const made = await run(['version', '3.0', '--default', '--out', 'public'], site);
  assert.equal(made.code, 0, made.stderr);
  assert.match(made.stdout, /^Copied 9 files into versions\/3\.0\/\.\n/);
  assert.match(made.stdout, /Added the version "3\.0" to "versions", after the current docs, "next"\./);
  assert.match(made.stdout, /Made "3\.0" the default version, so its pages' addresses have no prefix, and those of "2\.0" start with \/2\.0\/\./);
  assert.deepEqual(await filesIn(join(site, 'versions/3.0')), [
    '_components/Badge.mdx',
    'guides/_meta.json',
    'guides/install.mdx',
    'guides/install.vi.mdx',
    'guides/setup.md',
    'guides/streaming.md',
    'i18n/text.json',
    'index.md',
    'index.vi.md',
  ]);
  const settings = JSON.parse(await readFile(join(site, 'plainnib.json'), 'utf8')) as Record<string, unknown>;
  const earlier = JSON.parse(before) as Record<string, unknown>;
  assert.deepEqual(Object.keys(settings), Object.keys(earlier));
  assert.deepEqual(settings.versions, [
    { name: 'next', label: { en: 'Next', vi: 'Bản kế tiếp' } },
    { name: '3.0', default: true },
    { name: '2.0' },
    { name: '1.x', noIndex: true },
    { name: '0.9', url: 'https://v0-9.example.com/' },
  ]);
  // The only API file is in 2.0's folder, which isn't copied, so the API entries stay as they were.
  assert.deepEqual(settings.openapi, earlier.openapi);

  const build = await buildSite(site, { renderer });
  assert.deepEqual(build.warnings, []);
  // 3.0 is at the addresses without a prefix, and 2.0 under its name. Edit links go to each copy.
  const edit = (path: string) => /<a class="edit-link" href="([^"]*)"/.exec(text(build, path))?.[1];
  assert.equal(edit('guides/install/index.html'), 'https://github.com/acme/acme/edit/main/docs/versions/3.0/guides/install.mdx');
  assert.equal(edit('vi/guides/install/index.html'), 'https://github.com/acme/acme/edit/main/docs/versions/3.0/guides/install.vi.mdx');
  assert.equal(edit('2.0/guides/install/index.html'), 'https://github.com/acme/acme/edit/main/docs/versions/2.0/guides/install.mdx');
  assert.equal(edit('next/guides/install/index.html'), 'https://github.com/acme/acme/edit/main/docs/guides/install.mdx');
  assert.match(text(build, 'index.html'), /<html [^>]*data-version="3\.0"/);
  assert.match(text(build, '2.0/reference/api/orders/index.html'), /data-version="2\.0"/);
});

test('plainnib version refuses, changing nothing, a name the setting would refuse or a folder that isn\'t a site', async () => {
  const site = await writeSite({ 'plainnib.json': json({ title: 'Docs' }), 'index.md': '# Home\n' });
  const files = await filesIn(site);
  const refused = async (args: string[], message: RegExp, folder = site) => {
    const result = await run(args, folder);
    assert.equal(result.code, 1, `${args.join(' ')} is refused`);
    assert.match(result.stderr, message);
  };
  await refused(['version'], /Give the version's name, as in plainnib version 2\.0/);
  await refused(['version', 'a b'], /The version's name must be one part of an address, not "a b"\. A version's name starts its pages' addresses, so use letters, digits, "-", "_" and "\.", such as "1\.x"\./);
  await refused(['version', '_plainnib'], /The version's name can't be "_plainnib": its pages' addresses would start with \/_plainnib\/, where plainnib keeps its own files/);
  await refused(['version', 'index'], /The version's name can't be "index"/);
  // The name the current docs would take in a new setting.
  await refused(['version', 'Latest'], /The current docs would be called "latest" in the new "versions" setting, so the new version can't be\./);
  await refused(['version', '2.0', 'docs', 'extra'], /Unexpected arguments: extra/);
  assert.deepEqual(await filesIn(site), files);
  assert.equal(await readFile(join(site, 'plainnib.json'), 'utf8'), json({ title: 'Docs' }));

  // A folder without settings may not be a site at all, and settings that can't be read are refused.
  const bare = await writeSite({ 'index.md': '# Home\n' });
  await refused(['version', '2.0'], /has no plainnib\.json, so it isn't a site's content folder/, bare);
  await writeFile(join(bare, 'plainnib.json'), '{"title": ');
  await refused(['version', '2.0'], /Could not read plainnib\.json: /, bare);
  await writeFile(join(bare, 'plainnib.json'), json({ versions: 'all' }));
  await refused(['version', '2.0'], /plainnib\.json: "versions" must be a list/, bare);
  assert.deepEqual(await filesIn(bare), ['index.md', 'plainnib.json']);
});

test('plainnib version refuses, changing nothing, a name the build would stop on, where the default version has pages or files', async () => {
  const site = await apiSite();
  await writeFile(join(site, 'start.md'), '---\nslug: begin\n---\n# Start\n');
  await writeFile(join(site, 'logo.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>\n');
  await mkdir(join(site, 'next'));
  await writeFile(join(site, 'next/plans.md'), '# Plans\n');
  const versioned = await mkdtemp(join(scratch, 'versions-'));
  await cp(VERSIONS, versioned, { recursive: true });
  await mkdir(join(versioned, '1.x'));
  await writeFile(join(versioned, '1.x/plans.md'), '# Plans\n');
  const before = await Promise.all([site, versioned].map(async (folder) => [await filesIn(folder), await readFile(join(folder, 'plainnib.json'), 'utf8')]));
  const refused = async (folder: string, args: string[], message: string) => {
    const result = await run(args, folder);
    assert.equal(result.code, 1, `${args.join(' ')} is refused`);
    assert.equal(result.stderr, `error: ${message}\n`);
  };

  // The build's own words, for a folder, a page's slug, a file and API pages at the top, compared without capitals.
  await refused(site, ['version', 'Guides'], 'guides/setup.md: its address /guides/setup/ would start with /guides/, where the pages of the version "Guides" are. Rename the folder "guides", or the version.');
  await refused(site, ['version', 'begin'], 'start.md: its address /begin/ would start with /begin/, where the pages of the version "begin" are. Change its "slug", or rename the version.');
  await refused(site, ['version', 'logo.svg'], 'logo.svg: it would be served at /logo.svg, among the pages of the version "logo.svg". Rename the file, or the version.');
  await refused(
    site,
    ['version', 'reference'],
    'the API overview page (made from api/legacy.json): its address /reference/api/ would start with /reference/, where the pages of the version "reference" are. Rename the folder "reference", or the version.',
  );
  // With --default, the current docs become "next", and their copy, at the top, would have next/ in it.
  await refused(site, ['version', '2.0', '--default'], 'next/plans.md: its address /next/plans/ would start with /next/, where the pages of the version "next" are. Rename the folder "next", or the version.');

  // In a site with versions, the default version is read where it is: here 2.0, in its folder, with its API pages.
  await refused(
    versioned,
    ['version', 'reference'],
    'the API overview page (made from versions/2.0/api/shop.yaml): its address /reference/api/ would start with /reference/, where the pages of the version "reference" are. Rename the folder "reference", or the version.',
  );
  await refused(versioned, ['version', 'img'], 'versions/2.0/img/parts.svg: it would be served at /img/parts.svg, among the pages of the version "img". Rename the folder "img", or the version.');
  // The current docs' 1.x/ is at /next/1.x/ today, but with --default, their copy would be at the top, where 1.x's pages are.
  await refused(versioned, ['version', '3.0', '--default'], '1.x/plans.md: its address /1.x/plans/ would start with /1.x/, where the pages of the version "1.x" are. Rename the folder "1.x", or the version.');

  const after = await Promise.all([site, versioned].map(async (folder) => [await filesIn(folder), await readFile(join(folder, 'plainnib.json'), 'utf8')]));
  assert.deepEqual(after, before);
});

test('plainnib version leaves out every folder that holds an earlier build, whatever its name and depth, and says so', async () => {
  const site = await writeSite({ 'plainnib.json': json({ title: 'Docs' }), 'index.md': '# Home\n', 'guides/install.md': '# Install\n' });
  const built = await run(['build', '-o', 'public'], site);
  assert.equal(built.code, 0, built.stderr);
  // A folder holds an earlier build when it has plainnib's list of pages.
  await cp(join(site, 'public'), join(site, 'guides/preview'), { recursive: true });

  const made = await run(['version', '2.0'], site);
  assert.equal(made.code, 0, made.stderr);
  assert.match(made.stdout, /^Left out guides\/preview\/ and public\/, which hold earlier builds of the site\.\nCopied 2 files into versions\/2\.0\/\.\n/);
  assert.deepEqual(await filesIn(join(site, 'versions')), ['2.0/guides/install.md', '2.0/index.md']);

  // The next build has the version's own pages, and none made from the earlier build's Markdown copies.
  await rm(join(site, 'guides/preview'), { recursive: true });
  const again = await run(['build', '-o', 'public', '--strict'], site);
  assert.equal(again.code, 0, again.stderr);
  assert.deepEqual((await filesIn(join(site, 'public/2.0'))).filter((file) => file.endsWith('.html')), ['guides/install/index.html', 'index.html']);
});

test('without the versions setting, a versions/ folder that holds pages is refused, changing nothing', async () => {
  const site = await writeSite({ 'plainnib.json': json({ title: 'Docs' }), 'index.md': '# Home\n', 'versions/history.md': '# History\n' });
  const result = await run(['version', '2.0'], site);
  assert.equal(result.code, 1);
  assert.equal(
    result.stderr,
    'error: versions/ holds pages of the current docs today, at /versions/…, since plainnib.json has no "versions" setting. ' +
      "With versions, that folder holds only the versions' copies, so rename it first, then make the version.\n",
  );
  assert.deepEqual(await filesIn(site), ['index.md', 'plainnib.json', 'versions/history.md']);
  assert.equal(await readFile(join(site, 'plainnib.json'), 'utf8'), json({ title: 'Docs' }));

  // A versions/ folder with nothing the build reads in it takes the copy.
  await rm(join(site, 'versions/history.md'));
  await writeFile(join(site, 'versions/.DS_Store'), '');
  const made = await run(['version', '2.0'], site);
  assert.equal(made.code, 0, made.stderr);
  assert.deepEqual(await filesIn(join(site, 'versions')), ['.DS_Store', '2.0/index.md']);
});

test('a copy that fails partway leaves nothing behind', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, async () => {
  // A picture, which the checks before the copy list but don't read, so the copy is the first to fail on it.
  const site = await writeSite({ 'plainnib.json': json({ title: 'Docs' }), 'index.md': '# Home\n', 'guides/a.md': '# A\n', 'guides/b.svg': '<svg/>\n' });
  await chmod(join(site, 'guides/b.svg'), 0o000);
  try {
    await assert.rejects(makeVersion(site, '2.0'), /^Error: Could not copy the docs into versions\/2\.0\/, so nothing was changed: /);
  } finally {
    await chmod(join(site, 'guides/b.svg'), 0o644);
  }
  assert.deepEqual(await filesIn(site), ['guides/a.md', 'guides/b.svg', 'index.md', 'plainnib.json']);
  assert.deepEqual(await readdir(site), ['guides', 'index.md', 'plainnib.json']);
  assert.equal(await readFile(join(site, 'plainnib.json'), 'utf8'), json({ title: 'Docs' }));
});

test('dev --only-version builds and serves that version alone, at its own addresses', async () => {
  const site = await writeSite({ 'plainnib.json': json({ title: 'Docs' }), 'index.md': '# Home\n', 'guides/setup.md': '# Setup\n' });
  await makeVersion(site, '2.0');
  const get = async (url: string) => (await fetch(url)).status;

  const old = await startDev(site, { port: 0, host: '127.0.0.1', log: () => {}, onlyVersion: '2.0' });
  try {
    // The preview starts at the version's home page; the current docs, the default, aren't built.
    assert.match(old.url, /^http:\/\/localhost:\d+\/2\.0\/$/);
    assert.equal(await get(old.url), 200);
    assert.equal(await get(new URL('guides/setup/', old.url).href), 200);
    assert.equal(await get(new URL('/', old.url).href), 404);
    assert.equal(await get(new URL('/guides/setup/', old.url).href), 404);
    // Its menu still lists every version, each at its own address.
    assert.match(await (await fetch(old.url)).text(), /<li><a href="\/">Latest<\/a><\/li><li><a href="\/2\.0\/" aria-current="page">2\.0<\/a><\/li>/);
  } finally {
    await old.close();
  }

  const latest = await startDev(site, { port: 0, host: '127.0.0.1', log: () => {}, onlyVersion: 'latest' });
  try {
    assert.match(latest.url, /^http:\/\/localhost:\d+\/$/);
    assert.equal(await get(new URL('guides/setup/', latest.url).href), 200);
    assert.equal(await get(new URL('2.0/', latest.url).href), 404);
  } finally {
    await latest.close();
  }

  // A name that isn't a version built here stops the server before it starts, listing them.
  await assert.rejects(
    startDev(site, { port: 0, host: '127.0.0.1', log: () => {}, onlyVersion: '9.9' }),
    /^Error: There is no version "9\.9" in plainnib\.json\. The versions built here are "latest" and "2\.0"\.$/,
  );
  const cli = await run(['dev', '--only-version', '9.9', '--port', '4183'], site);
  assert.equal(cli.code, 1);
  assert.match(cli.stderr, /There is no version "9\.9" in plainnib\.json\. The versions built here are "latest" and "2\.0"\./);
  // Without versions, there is nothing to choose from.
  const plain = await writeSite({ 'plainnib.json': json({ title: 'Docs' }), 'index.md': '# Home\n' });
  await assert.rejects(buildSite(plain, { renderer, onlyVersion: '2.0' }), /Only the version "2\.0" was asked for, but plainnib\.json has no "versions" setting/);
});

test('the help lists the version command and its options', async () => {
  const { code, stdout } = await run(['--help'], scratch);
  assert.equal(code, 0);
  assert.match(stdout, /plainnib version <name> \[folder\]\n\s+Copy the current docs into versions\/<name>\/ and add the\n\s+version to plainnib\.json/);
  assert.match(stdout, /--only-version <name>\n\s+For dev: build and serve only that version of the docs/);
  assert.match(stdout, /--default\s+For version: make the new version the default one/);
});
