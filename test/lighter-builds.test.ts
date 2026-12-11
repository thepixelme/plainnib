// `plainnib build` writes each file as soon as it is made, into a folder that takes the output
// folder's place once the build is done, while `buildSite` keeps the whole site in memory. Both
// make the same files the same way.

import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { chmod, cp, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildSite, buildSiteTo, writeSite, type OutputFile } from '../src/build.ts';
import { SiteWriter } from '../src/build/writer.ts';
import { within } from './time.ts';

const CLI = new URL('../src/cli/main.ts', import.meta.url).pathname;
const GRAPH = fileURLToPath(new URL('./fixtures/graph', import.meta.url));
const PETS = fileURLToPath(new URL('./fixtures/frames/api/pets.yaml', import.meta.url));

let scratch: string;
/** The graph test site, with translations, a graph, its own component and an include, and API pages and broken links added. */
let mixed: string;

before(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'plainnib-lighter-'));
  mixed = join(scratch, 'mixed');
  await cp(GRAPH, mixed, { recursive: true });
  await mkdir(join(mixed, 'api'));
  await cp(PETS, join(mixed, 'api', 'pets.yaml'));
  const config = JSON.parse(await readFile(join(mixed, 'plainnib.json'), 'utf8')) as Record<string, unknown>;
  await writeFile(join(mixed, 'plainnib.json'), JSON.stringify({ ...config, openapi: [{ file: 'api/pets.yaml', folder: 'reference/api' }] }));
  // Two warnings, so their order can be compared.
  await writeFile(join(mixed, 'guides', 'broken.md'), '# Broken\n\n[Gone](gone.md) and [missing](install.md#nowhere).\n');
});
after(async () => {
  await rm(scratch, { recursive: true, force: true });
});

/** Writes a content folder from a list of files. */
async function site(files: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(join(scratch, 'site-'));
  for (const [path, data] of Object.entries({ 'plainnib.json': '{ "title": "T", "url": "https://example.com/" }', ...files })) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), data);
  }
  return dir;
}

const run = (args: string[]) =>
  new Promise<{ code: number; stdout: string; stderr: string }>((done) => {
    execFile(process.execPath, [CLI, ...args], (error, stdout, stderr) => done({ code: error ? Number(error.code ?? 1) : 0, stdout, stderr }));
  });

/** Every file in a folder, by its path inside it, with `/` between folders. */
async function filesIn(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  return entries.filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name).slice(dir.length + 1).split('\\').join('/')).sort();
}

/** What a file of a build holds. */
const bytesOf = async (file: OutputFile) => (file.source ? readFile(file.source) : Buffer.from(file.data ?? ''));

/** The folders a writer leaves beside the output folder while it works, such as `.out-1a2b3c4d`. */
const leftovers = async (parent: string) => (await readdir(parent)).filter((name) => name.startsWith('.'));

test('plainnib build writes the same files as the build in memory, with the same warnings', async () => {
  const inMemory = await buildSite(mixed);
  assert.ok(inMemory.pages.some((page) => page.path.startsWith('reference/api')), 'the site has API pages');
  assert.ok([...inMemory.files.keys()].some((path) => path.startsWith('vi/')), 'the site has translations');
  assert.ok(inMemory.files.has('_plainnib/graph.js'), 'the site has a graph');
  assert.equal(inMemory.warnings.length, 2);
  const out = join(scratch, 'mixed-out');
  const built = await run(['build', mixed, '--out', out]);
  assert.equal(built.code, 0, built.stderr);
  assert.deepEqual(await filesIn(out), [...inMemory.files.keys()].sort());
  for (const [path, file] of inMemory.files) {
    assert.ok((await readFile(join(out, path))).equals(await bytesOf(file)), `${path} is the same`);
  }
  const warnings = built.stderr.split('\n').filter((line) => line.startsWith('warning: ')).map((line) => line.slice('warning: '.length));
  assert.deepEqual(warnings, inMemory.warnings);
  assert.match(built.stdout, new RegExp(`Built ${inMemory.pages.length} pages into `));
  assert.deepEqual(await leftovers(scratch), []);
});

test('each page is written as soon as it is made; pages with a graph come once every page is written', async () => {
  const order: string[] = [];
  const out = join(scratch, 'order-out');
  const writer = await SiteWriter.open(out, mixed);
  /** When pages.json is given, whether a page's file is on disk, and whether the output folder is there yet. */
  let seen: { page: boolean; out: boolean } | undefined;
  await buildSiteTo(mixed, {
    add(path, file) {
      writer.add(path, file);
      order.push(path);
      if (path === '_plainnib/pages.json') {
        const temp = readdirSync(scratch).find((name) => name.startsWith('.order-out-'));
        seen = { page: temp !== undefined && existsSync(join(scratch, temp, 'guides', 'install', 'index.html')), out: existsSync(out) };
      }
    },
  });
  await writer.commit();
  assert.deepEqual(seen, { page: true, out: false });
  assert.ok(existsSync(join(out, 'guides', 'install', 'index.html')));
  assert.deepEqual(await leftovers(scratch), []);
  const at = (path: string) => {
    const index = order.indexOf(path);
    assert.notEqual(index, -1, `${path} was made`);
    return index;
  };
  // The home page and the reference section's page draw a graph, in both languages.
  const graphPages = ['index.html', 'vi/index.html', 'reference/index.html', 'vi/reference/index.html'];
  const otherPages = order.filter((path) => path.endsWith('index.html') && !graphPages.includes(path));
  assert.ok(otherPages.length > 5);
  const lastOther = Math.max(...otherPages.map(at));
  for (const path of graphPages) assert.ok(at(path) > lastOther, `${path} comes after every page without a graph`);
  // A page's Markdown copy is made with it.
  assert.equal(order[at('guides/install/index.html') + 1], 'guides/install.md');
  // The files about the whole site come once every page is made.
  for (const path of ['_plainnib/pages.json', '_plainnib/search.json', 'llms.txt', 'llms-full.txt', '404.html']) {
    assert.ok(at(path) > Math.max(...graphPages.map(at)), `${path} comes last`);
  }
});

test('a page that fails leaves no output folder, and an earlier build as it was', async () => {
  const pages = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`guides/page-${i}.md`, `# Page ${i}\n\nText.\n`]));
  const failing = await site({ ...pages, 'zz.mdx': '# Last\n\n<Nope />\n' });
  const parent = await mkdtemp(join(scratch, 'parent-'));
  const out = join(parent, 'out');
  const failed = await run(['build', failing, '--out', out]);
  assert.equal(failed.code, 1);
  assert.match(failed.stderr, /error: zz\.mdx:3:1: <Nope> isn't one of plainnib's components/);
  assert.deepEqual(await readdir(parent), [], 'no output folder, and nothing beside it');

  // An earlier build stays as it was, whether a page fails as it is made or once every page is.
  const good = await site({ ...pages, 'index.md': '# Home\n\nThe earlier build.\n' });
  assert.equal((await run(['build', good, '--out', out])).code, 0);
  const before = await readFile(join(out, 'index.html'), 'utf8');
  await writeFile(join(good, 'zz.mdx'), '# Last\n\n<Nope />\n');
  assert.equal((await run(['build', good, '--out', out])).code, 1);
  await rm(join(good, 'zz.mdx'));
  await writeFile(join(good, 'index.mdx'), '# Home\n\n<GraphView section="nowhere" />\n');
  await rm(join(good, 'index.md'));
  const late = await run(['build', good, '--out', out]);
  assert.equal(late.code, 1);
  assert.match(late.stderr, /"section" on <GraphView> is "nowhere", but the site has no section by that name/);
  assert.equal(await readFile(join(out, 'index.html'), 'utf8'), before);
  assert.deepEqual(await readdir(parent), ['out']);

  // With --strict, a warning leaves the earlier build as it was too.
  await writeFile(join(good, 'index.mdx'), '# Home\n\n[Gone](gone.md)\n');
  const strict = await run(['build', good, '--out', out, '--strict']);
  assert.equal(strict.code, 1);
  assert.match(strict.stderr, /error: 1 warning with --strict, so nothing was written\./);
  assert.equal(await readFile(join(out, 'index.html'), 'utf8'), before);
  assert.deepEqual(await readdir(parent), ['out']);

  // A folder of other files is refused before the site is built.
  const other = join(parent, 'other');
  await mkdir(other);
  await writeFile(join(other, 'notes.txt'), 'keep me');
  const refused = await run(['build', good, '--out', other]);
  assert.equal(refused.code, 1);
  assert.match(refused.stderr, /other already has files that plainnib didn't make\. Empty it or pick another output folder\./);
  assert.deepEqual(await readdir(other), ['notes.txt']);
  assert.deepEqual(await readdir(parent), ['other', 'out']);
});

test('a file that fails to be made at the end leaves an earlier build as it was', async () => {
  const dir = await site({ 'index.md': '# Home\n\nText.\n' });
  const build = await buildSite(dir);
  const parent = await mkdtemp(join(scratch, 'parent-'));
  const out = join(parent, 'out');
  await writeSite(build, out);
  const before = await filesIn(out);
  const files = new Map([...build.files, ['_plainnib/og/index.png', { make: () => Promise.reject(new Error('The picture could not be drawn.')) }]]);
  await assert.rejects(writeSite({ ...build, files }, out), /The picture could not be drawn\./);
  assert.deepEqual(await filesIn(out), before);
  assert.deepEqual(await readdir(parent), ['out']);
});

// Windows has no Ctrl+C signal to send to another process.
test('a build stopped by Ctrl+C leaves nothing behind', { skip: process.platform === 'win32' }, async () => {
  const pages = Object.fromEntries(Array.from({ length: 1000 }, (_, i) => [`guides/page-${i}.md`, `# Page ${i}\n\n\`\`\`ts\nconst page = ${i};\n\`\`\`\n`]));
  const dir = await site(pages);
  const parent = await mkdtemp(join(scratch, 'parent-'));
  const child = spawn(process.execPath, [CLI, 'build', dir, '--out', join(parent, 'out')], { stdio: 'ignore' });
  const exited = new Promise<number | null>((done) => child.on('exit', (code) => done(code)));
  // Once the pages are being written beside the output folder, the build is stopped.
  const started = Date.now();
  while (!(await readdir(parent)).some((name) => name.startsWith('.out-') && existsSync(join(parent, name, 'guides')))) {
    assert.ok(Date.now() - started < within(30_000), 'the build started writing');
    await new Promise((done) => setTimeout(done, 5));
  }
  child.kill('SIGINT');
  assert.equal(await exited, 130);
  assert.deepEqual(await readdir(parent), []);
});

test('an empty output folder is kept and filled, and an earlier build is replaced', async () => {
  const dir = await site({ 'index.md': '# Home\n\nFirst.\n', 'guides/setup.md': '# Setup\n' });
  const parent = await mkdtemp(join(scratch, 'parent-'));
  const out = join(parent, 'out');
  await mkdir(out);
  await chmod(out, 0o750);
  const made = await stat(out);
  assert.equal((await run(['build', dir, '--out', out])).code, 0);
  const filled = await stat(out);
  assert.equal(filled.ino, made.ino, 'the same folder');
  if (process.platform !== 'win32') assert.equal(filled.mode & 0o777, 0o750);
  assert.match(await readFile(join(out, 'index.html'), 'utf8'), /First\./);

  await writeFile(join(dir, 'index.md'), '# Home\n\nSecond.\n');
  await rm(join(dir, 'guides'), { recursive: true });
  assert.equal((await run(['build', dir, '--out', out])).code, 0);
  assert.match(await readFile(join(out, 'index.html'), 'utf8'), /Second\./);
  assert.equal(existsSync(join(out, 'guides')), false, 'nothing is left of the earlier build');
  assert.deepEqual(await readdir(parent), ['out']);
});

// A folder its owner can't write to stops nobody who is root, and Windows has no such permissions.
const cantLockFolders = process.platform === 'win32' || process.getuid?.() === 0;

test('when the output folder\'s own folder can\'t be written to, the site is built inside the output folder, with a note', { skip: cantLockFolders }, async () => {
  const dir = await site({ 'index.md': '# Home\n\nFirst.\n', 'guides/setup.md': '# Setup\n' });
  // As /var/www/html, the reader's own, in /var/www, which only its administrator can write to.
  const parent = await mkdtemp(join(scratch, 'www-'));
  const out = join(parent, 'html');
  await mkdir(out);
  await chmod(parent, 0o555);
  try {
    const first = await run(['build', dir, '--out', out]);
    assert.equal(first.code, 0, first.stderr);
    assert.match(first.stdout, new RegExp(`note: ${parent} can't be written to, so the site is built in a hidden folder inside ${out}, then moved into its place\\. A build that fails leaves ${out} as it was, but one stopped while the files are moved leaves it partly written\\.`));
    assert.match(await readFile(join(out, 'index.html'), 'utf8'), /First\./);
    assert.deepEqual(await leftovers(out), ['.nojekyll'], 'no hidden folder is left inside it');

    // An earlier build is replaced, and nothing of it is left.
    await writeFile(join(dir, 'index.md'), '# Home\n\nSecond.\n');
    await rm(join(dir, 'guides'), { recursive: true });
    assert.equal((await run(['build', dir, '--out', out])).code, 0);
    assert.match(await readFile(join(out, 'index.html'), 'utf8'), /Second\./);
    assert.equal(existsSync(join(out, 'guides')), false);
    const before = await filesIn(out);

    // A build that fails, or a warning with --strict, leaves it as it was.
    await writeFile(join(dir, 'zz.mdx'), '# Last\n\n<Nope />\n');
    assert.equal((await run(['build', dir, '--out', out])).code, 1);
    await writeFile(join(dir, 'zz.mdx'), '# Last\n\n[Gone](gone.md)\n');
    const strict = await run(['build', dir, '--out', out, '--strict']);
    assert.equal(strict.code, 1);
    assert.match(strict.stderr, /error: 1 warning with --strict, so nothing was written\./);
    assert.deepEqual(await filesIn(out), before);
    assert.match(await readFile(join(out, 'index.html'), 'utf8'), /Second\./);
    assert.deepEqual(await leftovers(out), ['.nojekyll']);

    // A folder of other files is still refused, and an output folder that isn't there can't be made.
    await writeFile(join(out, 'notes.txt'), 'keep me');
    await rm(join(out, '_plainnib'), { recursive: true });
    const refused = await run(['build', dir, '--out', out]);
    assert.match(refused.stderr, /html already has files that plainnib didn't make\. Empty it or pick another output folder\./);
    assert.ok(existsSync(join(out, 'notes.txt')));
    const missing = await run(['build', dir, '--out', join(parent, 'site')]);
    assert.equal(missing.code, 1);
    assert.match(missing.stderr, new RegExp(`error: The output folder ${join(parent, 'site')} can't be made, since ${parent} can't be written to\\. Make it first, or pick another output folder\\.`));
    assert.deepEqual(await readdir(parent), ['html']);
  } finally {
    await chmod(parent, 0o755);
  }
});

test('a file and a folder of the site at the same path stop the build with a message naming both', async () => {
  const parent = await mkdtemp(join(scratch, 'parent-'));
  const clash = async (paths: string[]) => {
    const writer = await SiteWriter.open(join(parent, 'out'), mixed);
    try {
      for (const path of paths) writer.add(path, { data: 'x' });
    } finally {
      await writer.discard();
    }
  };
  const rename = 'Rename what makes one of them: a page, a file of the content folder, or a version.';
  // A version named like a page's Markdown copy, `guide.md`: the copy is written first, or the version's pages are.
  await assert.rejects(clash(['guide.md', 'guide.md/index.html']), {
    message: `The site would have both a file guide.md and a folder guide.md/, which holds guide.md/index.html, so it can't be written to ${join(parent, 'out')}. ${rename}`,
  });
  await assert.rejects(clash(['guide.md/old/index.html', 'guide.md']), { message: new RegExp(`^The site would have both a file guide\\.md and a folder guide\\.md/, which holds guide\\.md/old/index\\.html, so`) });
  await assert.rejects(clash(['a/b', 'a/b/c/d.html']), { message: new RegExp(`^The site would have both a file a/b and a folder a/b/, which holds a/b/c/d\\.html, so`) });
  // A file made at the end, such as a preview picture, is checked the same way.
  const writer = await SiteWriter.open(join(parent, 'out'), mixed);
  writer.add('og/index.png/x.html', { data: 'x' });
  writer.add('og/index.png', { make: async () => new Uint8Array([1]) });
  await assert.rejects(writer.commit(), { message: /^The site would have both a file og\/index\.png and a folder og\/index\.png\/, which holds og\/index\.png\/x\.html, so/ });
  await writer.discard();
  assert.deepEqual(await readdir(parent), []);
});
