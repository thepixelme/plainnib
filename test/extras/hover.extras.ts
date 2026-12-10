import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { after, before, test } from 'node:test';
import { buildSite, type SiteBuild } from '../../src/build.ts';
import { TypeScriptService, type TypeScriptNeed } from '../../src/markdown/typescript.ts';
import { projectFolder } from '../../src/extras.ts';

/*
 * Hover info from TypeScript itself. The site is in test/extras/sites/hover, which has a
 * package.json of its own, so it is its own project, with a tsconfig.json whose `paths` lead to
 * its own files in _lib. plainnib finds TypeScript as Node would from there: in
 * test/extras/node_modules, installed by `npm install` in test/extras. Run with `npm run test:extras`.
 */

const SITE = new URL('./sites/hover/', import.meta.url).pathname.replace(/\/$/, '');
let site: SiteBuild;
let tmp: string;

before(async () => {
  site = await buildSite(SITE);
  tmp = await mkdtemp(join(tmpdir(), 'plainnib-hover-extras-'));
});
after(() => rm(tmp, { recursive: true, force: true }));

const html = (path: string) => String(site.files.get(path)?.data ?? '');
/** What a page shows: its article, from the title to the end. */
const article = (path: string) => /<article>[\s\S]*<\/article>/.exec(html(path))?.[0] ?? '';
/** Text as a reader sees it, without the highlighter's spans. */
const plain = (value: string) => value.replace(/<span[^>]*>|<\/span>/g, '').replaceAll('&#x3C;', '<').replaceAll('&#x26;', '&');
/** Each code block in a page with hover info, in order. */
const blocks = (path: string) => [...article(path).matchAll(/<div class="twoslash">([\s\S]*?)<\/figure><\/div>/g)].map((match) => match[1] ?? '');
/** What each popup in a block says: its name, and its text. */
const popups = (block: string) =>
  [...block.matchAll(/<span class="twoslash-name"[^>]*>([\s\S]*?)<\/span><\/span><span class="twoslash-popup"[^>]*>([\s\S]*?)<\/span><\/span><\/span>/g)].map((match) => [
    plain(match[1] ?? ''),
    plain(match[2] ?? ''),
  ]);

/** The processes this test's process started that are still running, as `ps` lists them. */
function children(): string[] {
  return execFileSync('ps', ['-A', '-o', 'pid=,ppid=,stat=,command='], { encoding: 'utf8' })
    .split('\n')
    .map((line) => line.trim().split(/\s+/))
    .filter(([pid, ppid, stat, ...command]) => ppid === String(process.pid) && !stat?.startsWith('Z') && command[0] !== 'ps' && pid)
    .map((line) => line.slice(3).join(' '));
}
/** Waits a moment for a closed process to be gone, as closing doesn't wait for it to end. */
async function noChildren(): Promise<string[]> {
  for (let tries = 0; tries < 40 && children().length > 0; tries++) await sleep(50);
  return children();
}

test('a const, a variable, a function, its parameters and an interface field show what TypeScript says they are', () => {
  const [constant, fn, fields] = blocks('index.html');
  assert.ok(constant && fn && fields);
  assert.deepEqual(popups(constant), [
    ['greeting', 'const greeting: "hi"How we say hello.'],
    ['count', 'let count: number'],
  ]);
  const said = Object.fromEntries(popups(fn).map(([name, text]) => [name, text]));
  assert.equal(said.add, 'function add(a: number, b: number): numberAdds two numbers.\n\n@param a The first.');
  assert.equal(said.b, '(parameter) b: number');
  assert.equal(said.sum, 'const sum: number');
  // A name in a doc comment's @param is its parameter, with its type.
  assert.equal(popups(fn).find(([name]) => name === 'a')?.[1], '(parameter) a: numberThe first.');
  assert.deepEqual(popups(fields).slice(0, 3), [
    ['Options', 'interface Options'],
    ['name', "(property) Options.name?: string | undefinedThe widget's name."],
    ['count', '(property) Options.count: number'],
  ]);
  assert.equal(popups(fields).at(-1)?.[1], "(property) Options.name?: string | undefinedThe widget's name.");
  // Its title, line numbers and marks stay.
  assert.match(fn, /<figcaption class="code-title">add\.ts<\/figcaption>/);
  assert.match(fn, /--line-start:0;--line-digits:1/);
  assert.match(fn, /<span class="line highlighted">.*?>sum</);
});

test('^? writes the type under its line, @errors shows the error, and ---cut--- hides the setup', () => {
  const [, fn, , error, cut] = blocks('index.html');
  assert.ok(fn && error && cut);
  assert.match(fn, /<span class="twoslash-note twoslash-query" style="--column:6" data-no-copy=""><span class="sr-only">Type: <\/span>.*?<\/span><\/code>/);
  assert.match(plain(fn), /Type: const sum: number<\/code>/);
  assert.match(error, /class="twoslash-error">total<\/span>/);
  assert.match(plain(error), /Error: Type 'string' is not assignable to type 'number'\. TS2322<\/code>/);
  // The setup, `const hidden = { size: 3 };`, is checked but not shown.
  assert.doesNotMatch(plain(cut), /\{ size: 3 \}|---cut---/);
  assert.deepEqual(popups(cut).map(([name, text]) => `${name}: ${text}`), ['size: const size: number', 'hidden: const hidden: { size: number; }', 'size: (property) size: number']);
  assert.match(plain(cut), /Type: const size: number<\/code>/);
});

test("imports of the site's own files work through its tsconfig.json's paths", () => {
  const imported = blocks('index.html')[5];
  assert.ok(imported);
  assert.deepEqual(popups(imported), [
    ['greet', '(alias) function greet(name: string): stringSays hello to someone.'],
    ['message', 'const message: string'],
    ['greet', '(alias) function greet(name: string): stringSays hello to someone.'],
  ]);
});

test('an unexpected error, and an expected one not raised, are warned about with the right file and line', () => {
  assert.deepEqual(site.warnings, [
    `problems.md:8: TypeScript finds an error this twoslash block doesn't expect: Type 'number' is not assignable to type 'string' (2322). Fix the code, or list 2322 in a "// @errors:" line to show it.`,
    'problems.md:14: this twoslash block lists error 2588 in "// @errors:", but TypeScript doesn\'t raise it.',
  ]);
});

test('the Markdown copy has the code as shown, with ^? answered and the error as a comment', () => {
  const copy = String(site.files.get('index.md')?.data);
  assert.match(copy, /const sum = add\(1, 2\);\n\/\/ {4}\^\? const sum: number\n```/);
  assert.match(copy, /```ts\nconst total: number = "one";\n\/\/ error TS2322: Type 'string' is not assignable to type 'number'\.\n```/);
  assert.match(copy, /```ts\nconst size = hidden\.size;\n\/\/ {4}\^\? const size: number\n```/);
  assert.doesNotMatch(copy, /twoslash|---cut---|@errors|\[!code/);
});

test("the block files go in the project's cache folder, which is empty again after the build", () => {
  assert.deepEqual(readdirSync(join(SITE, 'node_modules', '.cache', 'plainnib')), []);
});

test('a site without a package.json checks its blocks in a temporary folder, removed at the end', async () => {
  const folder = await mkdtemp(join(tmp, 'no-project-'));
  assert.equal(projectFolder(folder), undefined, 'no folder above has a package.json');
  await writeFile(join(folder, 'index.md'), '# Home\n\n```ts twoslash\nconst doubled = [1, 2].map((n) => n * 2);\n//    ^?\n```\n');
  // TypeScript is found beside plainnib for such a site, as `npx` runs it; here it is the one in test/extras.
  const made: string[] = [];
  const typescript = new (class extends TypeScriptService {
    override async start(need: TypeScriptNeed) {
      const running = await super.start(need);
      return { ...running, project: undefined };
    }
    override codeFolder(running: Parameters<TypeScriptService['codeFolder']>[0]) {
      const folder = super.codeFolder(running);
      made.push(folder);
      return folder;
    }
  })(SITE);
  try {
    const built = await buildSite(folder, { typescript });
    assert.deepEqual(built.warnings, []);
    assert.match(String(built.files.get('index.md')?.data), /\/\/ {4}\^\? const doubled: number\[\]/);
    assert.ok(made[0]?.startsWith(join(tmpdir(), 'plainnib-')), made[0]);
    assert.equal(existsSync(made[0] ?? ''), true);
  } finally {
    typescript.close();
  }
  assert.equal(existsSync(made[0] ?? ''), false);
});

test('no TypeScript process is left running after a build, or after one that stops on an error', async () => {
  assert.deepEqual(await noChildren(), []);
  const broken = await mkdtemp(join(tmp, 'broken-'));
  await writeFile(join(broken, 'package.json'), '{}');
  await writeFile(join(broken, 'index.md'), '# Home\n\n```ts twoslash\nconst a: number = 1;\n```\n');
  await writeFile(join(broken, 'zz.mdx'), '# Broken\n\n<Callout>\n');
  await mkdir(join(broken, 'node_modules'));
  await symlink(new URL('./node_modules/typescript', import.meta.url).pathname, join(broken, 'node_modules', 'typescript'));
  await assert.rejects(buildSite(broken));
  assert.deepEqual(await noChildren(), []);
  assert.deepEqual(readdirSync(join(broken, 'node_modules', '.cache', 'plainnib')), []);
});

/** A project in the scratch folder, with these files, and TypeScript from test/extras linked into its node_modules. */
async function project(files: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(join(tmp, 'project-'));
  await writeFile(join(dir, 'package.json'), '{}');
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), content);
  }
  await mkdir(join(dir, 'node_modules'), { recursive: true });
  await symlink(new URL('./node_modules/typescript', import.meta.url).pathname, join(dir, 'node_modules', 'typescript'));
  return dir;
}
/** A `ts twoslash` block of this code. */
const twoslash = (code: string) => `\`\`\`ts twoslash\n${code}\n\`\`\``;

test('TypeScript reads no file for pages outside the project, nor one in a folder whose name starts with ".", and nothing of one reaches the site', async () => {
  const outside = await mkdtemp(join(tmp, 'outside-'));
  await writeFile(join(outside, 'creds.ts'), 'export const TOKEN = "OUTSIDE-SECRET-1" as const;\n');
  const dir = await project({
    '.private/secret.ts': 'export const KEY = "HIDDEN-SECRET-2" as const;\nexport interface Creds {\n  /** HIDDEN-SECRET-3 */\n  password: "HIDDEN-SECRET-4";\n}\n',
    'src/shared.ts': 'export type Shared = "shared";\n',
    'docs/_t/options.ts': "import type { Creds } from '../../.private/secret';\nexport interface Options {\n  creds: Creds;\n}\n",
    'docs/_t/fine.ts': "import type { Shared } from '../../src/shared';\nexport interface Fine {\n  shared: Shared;\n}\n",
  });
  const page = [
    '# Reads',
    twoslash(`import { TOKEN } from '${outside}/creds';\nconst token = TOKEN;`),
    twoslash(`import { KEY } from '${dir}/.private/secret';\nconst key = KEY;`),
    // A package in node_modules, and a file of the project, are read.
    twoslash(`import type { API } from 'typescript/sync';\nimport type { Shared } from '${dir}/src/shared';\nlet api: API | undefined;\nconst shared: Shared = 'shared';`),
    '<AutoTypeTable path="./_t/options.ts" name="Options" />',
    '<AutoTypeTable path="./_t/fine.ts" name="Fine" />',
    '',
  ].join('\n\n');
  await writeFile(join(dir, 'docs', 'index.mdx'), page);
  const built = await buildSite(join(dir, 'docs'));
  const rule = 'which it may not read: it reads for pages only packages in node_modules, and files in the content folder, the project folder and the "typeSources" folders';
  assert.equal(built.warnings.length, 3, built.warnings.join('\n'));
  // Type tables are made before hover info, so their warnings come first.
  assert.ok(built.warnings[0]?.startsWith(`index.mdx:20:1: <AutoTypeTable path="./_t/options.ts" name="Options"> leads TypeScript to .private/secret.ts, ${rule}`), built.warnings[0]);
  assert.match(built.warnings[1] ?? '', new RegExp(`^index\\.mdx:4: this twoslash block leads TypeScript to /.*/outside-\\w+/creds\\.ts, ${rule}`));
  assert.ok(built.warnings[2]?.startsWith(`index.mdx:9: this twoslash block leads TypeScript to .private/secret.ts, ${rule}`), built.warnings[2]);
  // Nothing from those files is in any file of the site: its pages, Markdown copies, search or llms.txt.
  for (const [path, file] of built.files) assert.doesNotMatch(String(file.data), /SECRET-\d/, path);
  const shown = /<article>[\s\S]*<\/article>/.exec(String(built.files.get('index.html')?.data))?.[0] ?? '';
  const [readable] = [...shown.matchAll(/<div class="twoslash">([\s\S]*?)<\/figure><\/div>/g)].map((match) => match[1] ?? '');
  assert.ok(readable);
  assert.equal(popups(readable).find(([name]) => name === 'shared')?.[1], 'const shared: "shared"');
  assert.equal(popups(readable).find(([name]) => name === 'api')?.[1], 'let api: API<false> | undefined');
  assert.match(shown, /<code class="type-name">shared<\/code>/);
});

test('a block with declare global is checked in a program of its own, so the blocks after it see only their own code', async () => {
  const dir = await project({
    'index.md': ['# Home', twoslash('declare global {\n  interface Window {\n    secretFlag: true;\n  }\n}\nexport {};'), twoslash('// @errors: 2339\nconst f = window.secretFlag;\n//    ^?'), ''].join('\n\n'),
  });
  const built = await buildSite(dir);
  assert.deepEqual(built.warnings, []);
  assert.match(String(built.files.get('index.md')?.data), /const f = window\.secretFlag;\n\/\/ {4}\^\? const f: any\n\/\/ error TS2339: Property 'secretFlag' does not exist on type 'Window & typeof globalThis'\./);
});

test('a popup shows the overload a call chooses, or a declaration declares, the value of a name that is a value and an interface, and an enum member with its value', async () => {
  const code = [
    '/** Takes a string. */',
    'function over(a: string): string;',
    '/** Takes a number. */',
    'function over(a: number): number;',
    'function over(a: unknown): unknown {',
    '  return a;',
    '}',
    "const s = over('x');",
    'const n = over(1);',
    'const p: Promise<number> = Promise.resolve(1);',
    'const r = Math.round(1.5);',
    'enum Level {',
    '  Low,',
    "  High = 'high',",
    '}',
    'const low = Level.Low;',
  ].join('\n');
  const dir = await project({ 'index.md': ['# Home', twoslash(code), ''].join('\n\n') });
  const built = await buildSite(dir);
  assert.deepEqual(built.warnings, []);
  const shown = /<article>[\s\S]*<\/article>/.exec(String(built.files.get('index.html')?.data))?.[0] ?? '';
  const said = popups([...shown.matchAll(/<div class="twoslash">([\s\S]*?)<\/figure><\/div>/g)][0]?.[1] ?? '');
  const all = (name: string) => said.filter(([each]) => each === name).map(([, text]) => text);
  const string = 'function over(a: string): string (+1 overload)Takes a string.';
  const number = 'function over(a: number): number (+1 overload)Takes a number.';
  // Each overload's declaration, then the implementation, which shows the first, then each call.
  assert.deepEqual(all('over'), [string, number, string, string, number]);
  const [type, value] = all('Promise');
  assert.match(type ?? '', /^interface Promise<T>Represents the completion of an asynchronous operation/);
  assert.match(value ?? '', /^var Promise: PromiseConstructorRepresents the completion of an asynchronous operation/);
  // Only the chosen overload's doc comment, not those of the other two.
  const [resolve] = all('resolve');
  assert.match(resolve ?? '', /^\(method\) PromiseConstructor\.resolve\(value: number\): Promise<number> \(\+2 overloads\)Creates a new resolved promise for the provided value\./);
  assert.doesNotMatch(resolve ?? '', /A resolved promise\./);
  assert.match(all('Math')[0] ?? '', /^var Math: MathAn intrinsic object that provides basic mathematics functionality and constants\./);
  assert.deepEqual(all('Low'), ['(enum member) Level.Low = 0', '(enum member) Level.Low = 0']);
  assert.deepEqual(all('High'), ['(enum member) Level.High = "high"']);
});

test('calls at the same place in two blocks of a page each show their own overload', async () => {
  const dir = await project({ 'index.md': ['# Home', twoslash("const a = Array.from('ab');"), twoslash('const b = Array.from([1], (n) => n * 2);'), ''].join('\n\n') });
  const built = await buildSite(dir);
  assert.deepEqual(built.warnings, []);
  const shown = /<article>[\s\S]*<\/article>/.exec(String(built.files.get('index.html')?.data))?.[0] ?? '';
  const said = [...shown.matchAll(/<div class="twoslash">([\s\S]*?)<\/figure><\/div>/g)].map((match) => popups(match[1] ?? '').find(([name]) => name === 'from')?.[1] ?? '');
  assert.equal(said.length, 2);
  assert.match(said[0] ?? '', /^\(method\) ArrayConstructor\.from\(iterable: ArrayLike<string> \| Iterable<string>\): string\[\] \(\+3 overloads\)/);
  assert.match(said[1] ?? '', /^\(method\) ArrayConstructor\.from\(iterable: ArrayLike<number> \| Iterable<number>, mapfn: \(v: number, k: number\) => number, thisArg\?: any\): number\[\] \(\+3 overloads\)/);
});

test("the project's tsconfig.json problems are warned about once in a build, for hover info and type tables both, and again in the next", async () => {
  const dir = await project({
    'tsconfig.json': '{ "compilerOptions": { "target": 5 } }',
    'docs/_t/t.ts': 'export interface T {\n  a: string;\n}\n',
    'docs/index.mdx': ['# T', twoslash('const a = 1;'), '<AutoTypeTable path="./_t/t.ts" name="T" />', ''].join('\n\n'),
  });
  const docs = join(dir, 'docs');
  const typescript = new TypeScriptService(docs);
  try {
    for (let build = 0; build < 2; build++) {
      const { warnings } = await buildSite(docs, { typescript });
      assert.deepEqual(warnings, [`${join(dir, 'tsconfig.json')}:1: Compiler option 'target' requires a value of type enum.`]);
    }
  } finally {
    typescript.close();
  }
});

test('a build stopped by a signal closes TypeScript, removes its folder of code and exits as a stopped command does', async () => {
  // Calls nested thousands deep, each wrong, which TypeScript takes seconds to check, in blocks
  // under the limits, three to a page.
  const depth = 3000;
  const nested = `${'g('.repeat(depth)}1${')'.repeat(depth)};`;
  const code = `declare function g(x: string): number;\nconst r = ${nested.match(/[\s\S]{1,190}/g)?.join('\n')}`;
  const page = (title: string) => ['# ' + title, ...Array.from({ length: 3 }, () => twoslash(`// @noErrors\n${code}`)), ''].join('\n\n');
  const dir = await project({ 'index.md': page('One'), 'two.md': page('Two'), 'three.md': page('Three') });
  const cache = join(dir, 'node_modules', '.cache', 'plainnib');
  // A folder of code a stopped plainnib left: no process has an id this large.
  await mkdir(join(cache, 'code-99999999-left'), { recursive: true });
  const cli = new URL('../../src/cli/main.ts', import.meta.url).pathname;
  const build = spawn(process.execPath, [cli, 'build', dir, '--out', join(tmp, `out-${Date.now()}`)], { stdio: 'ignore' });
  const exited = new Promise<number | null>((done) => build.on('exit', (code) => done(code)));
  // Its TypeScript process, once it starts.
  let checker: string | undefined;
  for (let tries = 0; tries < 200 && !checker; tries++) {
    await sleep(50);
    checker = execFileSync('ps', ['-A', '-o', 'pid=,ppid=,command='], { encoding: 'utf8' })
      .split('\n')
      .map((line) => line.trim().split(/\s+/))
      .find(([, ppid, ...command]) => ppid === String(build.pid) && command.includes('--api'))?.[0];
  }
  assert.ok(checker, 'TypeScript started');
  await sleep(500);
  build.kill('SIGTERM');
  assert.equal(await exited, 143);
  const running = () => {
    try {
      process.kill(Number(checker), 0);
      return true;
    } catch {
      return false;
    }
  };
  for (let tries = 0; tries < 100 && running(); tries++) await sleep(50);
  assert.equal(running(), false, 'its TypeScript process is gone');
  // Its own folder is removed, and so is the one left behind, when its own was made.
  assert.deepEqual(readdirSync(cache), []);
});
