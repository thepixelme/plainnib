import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';

const ROOT = new URL('..', import.meta.url).pathname;
let scratch: string;

before(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'plainnib-create-'));
});
after(() => rm(scratch, { recursive: true, force: true }));

const readJson = async (path: string) => JSON.parse(await readFile(path, 'utf8'));

test('create-plainnib has the same version as plainnib, and needs exactly that plainnib', async () => {
  const plainnib = await readJson(join(ROOT, 'package.json'));
  const create = await readJson(join(ROOT, 'create-plainnib', 'package.json'));
  assert.equal(create.version, plainnib.version);
  assert.deepEqual(create.dependencies, { plainnib: plainnib.version });
  assert.equal(create.engines.node, plainnib.engines.node);
  assert.equal(create.repository.url, plainnib.repository.url);
});

test('create-plainnib runs plainnib init with the words it was given, and its exit code', async () => {
  // A stand-in plainnib that prints what it was asked and exits with 3.
  const modules = join(scratch, 'node_modules');
  await mkdir(join(modules, 'plainnib'), { recursive: true });
  await writeFile(join(modules, 'plainnib', 'package.json'), JSON.stringify({ name: 'plainnib', type: 'module', bin: { plainnib: 'cli.js' } }));
  await writeFile(join(modules, 'plainnib', 'cli.js'), 'process.stdout.write(JSON.stringify(process.argv.slice(2)));\nprocess.exitCode = 3;\n');
  await mkdir(join(modules, 'create-plainnib'));
  for (const file of ['package.json', 'index.js']) {
    await copyFile(join(ROOT, 'create-plainnib', file), join(modules, 'create-plainnib', file));
  }

  const result = await new Promise<{ code: number | null; stdout: string }>((resolve) => {
    const child = execFile(process.execPath, [join(modules, 'create-plainnib', 'index.js'), 'my docs', '--flag'], (_error, stdout) => {
      resolve({ code: child.exitCode, stdout });
    });
  });
  assert.equal(result.stdout, JSON.stringify(['init', 'my docs', '--flag']));
  assert.equal(result.code, 3);
});
