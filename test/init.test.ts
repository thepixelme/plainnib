import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { buildSite } from '../src/build.ts';
import { initSite, titleFromFolder } from '../src/cli/init.ts';

const CLI = new URL('../src/cli/main.ts', import.meta.url).pathname;
let scratch: string;

before(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'plainnib-init-'));
});
after(() => rm(scratch, { recursive: true, force: true }));

test('init writes a starter site that builds with no warnings', async () => {
  const folder = join(scratch, 'acme-docs');
  const files = await initSite(folder);
  assert.deepEqual(files, [
    '.gitignore',
    'getting-started.md',
    'guides/_meta.json',
    'guides/components.mdx',
    'guides/writing.md',
    'index.md',
    'plainnib.json',
  ]);
  assert.equal(await readFile(join(folder, '.gitignore'), 'utf8'), 'dist/\nnode_modules/\n');
  assert.equal(JSON.parse(await readFile(join(folder, 'plainnib.json'), 'utf8')).title, 'Acme docs');

  const build = await buildSite(folder);
  assert.deepEqual(build.warnings, [], 'the starter builds with --strict');
  assert.deepEqual(
    build.pages.map((page) => page.path),
    ['', 'getting-started', 'guides/writing', 'guides/components'],
  );
  const home = String(build.files.get('index.html')?.data);
  assert.match(home, /<h1>Acme docs<\/h1>/);
  const components = String(build.files.get('guides/components/index.html')?.data);
  for (const name of ['callout', 'cards', 'steps', 'tabs', 'accordions', 'files']) {
    assert.match(components, new RegExp(`class="${name}[" ]`), name);
  }
});

test('init refuses a folder that holds files, but not an empty git repository', async () => {
  const busy = join(scratch, 'busy');
  await mkdir(busy);
  await writeFile(join(busy, 'notes.txt'), 'mine');
  await assert.rejects(initSite(busy), /isn't empty/);
  assert.equal(await readFile(join(busy, 'notes.txt'), 'utf8'), 'mine');

  const repo = join(scratch, 'repo');
  await mkdir(join(repo, '.git'), { recursive: true });
  assert.ok((await initSite(repo)).includes('index.md'));

  await writeFile(join(scratch, 'a-file'), '');
  await assert.rejects(initSite(join(scratch, 'a-file')), /is a file/);
});

test('a title is made from the folder name, and a strange name stays safe in the home page', async () => {
  assert.equal(titleFromFolder('/x/my_help-center'), 'My help center');
  assert.equal(titleFromFolder('/x/docs'), 'Docs');
  const odd = join(scratch, 'say "hi": #1');
  await initSite(odd);
  const build = await buildSite(odd);
  assert.equal(build.config.title, 'Say "hi": #1');
  assert.equal(build.pages[0]?.title, 'Say "hi": #1');
});

test('plainnib init prints what it made and how to preview it', async () => {
  const { stdout } = await new Promise<{ stdout: string }>((done, fail) => {
    execFile(process.execPath, [CLI, 'init', 'new site'], { cwd: scratch }, (error, stdout) => (error ? fail(error) : done({ stdout })));
  });
  assert.match(stdout, /Started a site in .*new site:\n {2}\.gitignore\n/);
  assert.match(stdout, /Preview it with: cd "new site" && npx plainnib dev/);
});
