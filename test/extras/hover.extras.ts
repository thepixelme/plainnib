import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
  const { symlink } = await import('node:fs/promises');
  await symlink(new URL('./node_modules/typescript', import.meta.url).pathname, join(broken, 'node_modules', 'typescript'));
  await assert.rejects(buildSite(broken));
  assert.deepEqual(await noChildren(), []);
  assert.deepEqual(readdirSync(join(broken, 'node_modules', '.cache', 'plainnib')), []);
});
