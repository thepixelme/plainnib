import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { after, before, test } from 'node:test';
import { buildSite, type SiteBuild } from '../../src/build.ts';
import { TypeScriptService } from '../../src/markdown/typescript.ts';

/*
 * JavaScript tabs written by TypeScript itself. The site is in test/extras/sites/typescript, which
 * has a package.json of its own, so it is its own project, and plainnib finds TypeScript as Node
 * would from there: in test/extras/node_modules, installed by `npm install` in test/extras. Also
 * checks that the reader does what the next TypeScript features will ask of it, and that no
 * TypeScript process is left running. Run with `npm run test:extras`.
 */

const SITE = new URL('./sites/typescript/', import.meta.url).pathname.replace(/\/$/, '');
let site: SiteBuild;
let tmp: string;

before(async () => {
  site = await buildSite(SITE);
  tmp = await mkdtemp(join(tmpdir(), 'plainnib-typescript-extras-'));
});
after(() => rm(tmp, { recursive: true, force: true }));

const html = (path: string) => String(site.files.get(path)?.data ?? '');
/** What a page shows: its article, from the title to the end. */
const article = (path: string) => /<article>[\s\S]*<\/article>/.exec(html(path))?.[0] ?? '';
/** Code as a reader sees it, without the highlighter's spans. */
const plain = (value: string) => value.replace(/<span[^>]*>|<\/span>/g, '');
/** Each set of TypeScript and JavaScript tabs in a page, as its two panels' HTML. */
const tabSets = (path: string) =>
  [...article(path).matchAll(/<div class="tabs code-tabs" data-group-id="ts2js" data-persist="">([\s\S]*?)<\/figure><\/div><\/div>/g)].map((match) => {
    const [typescript = '', javascript = ''] = (match[1] ?? '').split('data-value="JavaScript"');
    return { typescript, javascript };
  });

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

test('a tsx block becomes TypeScript and JavaScript tabs, with JSX kept, types gone and the enum written out', () => {
  const [component] = tabSets('index.html');
  assert.ok(component);
  assert.match(component.typescript, /<figcaption class="code-title">src\/greeting\.tsx<\/figcaption>/);
  assert.match(component.typescript, /class="line highlighted"/);
  assert.match(plain(component.typescript), /import type \{ ReactNode \} from 'react';/);
  assert.match(component.javascript, /<figcaption class="code-title">src\/greeting\.jsx<\/figcaption>/);
  assert.doesNotMatch(component.javascript, /highlighted/);
  assert.equal(
    plain(/<code>([\s\S]*?)<\/code>/.exec(component.javascript)?.[1] ?? '').replaceAll('&#x3C;', '<'),
    [
      "import { format } from './format';",
      '',
      'export var Tone;',
      '(function (Tone) {',
      '    Tone[Tone["Warm"] = 0] = "Warm";',
      '    Tone["Cool"] = "cool";',
      '})(Tone || (Tone = {}));',
      '',
      'export function Greeting({ name, tone = Tone.Warm, children }) {',
      '    const message = format(`Hello, ${name}`);',
      '',
      "    return (<p className={tone === Tone.Warm ? 'warm' : 'cool'}>",
      '      {message} {children}',
      '    </p>);',
      '}',
    ].join('\n'),
  );
  assert.match(component.javascript, /<pre class="shiki/);
});

test('numbered lines stay numbered, blank lines stay where TypeScript can keep them, and "use strict" is left out', () => {
  const [, numbered, , script, header] = tabSets('index.html');
  assert.ok(numbered && script && header);
  for (const tab of [numbered.typescript, numbered.javascript]) assert.match(tab, /--line-start:0;--line-digits:1/);
  assert.match(plain(numbered.javascript), /<code>const sizes = \{ small: 1, large: 3 \};\n\nexport function size\(name\) \{\n    return sizes\[name\] \?\? 0;\n\}<\/code>/);
  // A blank line between a call's arguments would move code, so that block is as TypeScript writes it.
  assert.match(plain(script.javascript), /<code>console\.log\('one', 'two'\);<\/code>/);
  // A header comment stays, though the type import below it goes, and so do the blank lines past it.
  assert.match(plain(header.javascript), /<code>\/\/ The header\.\nimport \{ make \} from '\.\/make';\n\nexport const made = make\(\{ count: 1 \}\);<\/code>/);
});

test("a block TypeScript can't read, or one of types alone, warns, naming its file and line, and is shown as TypeScript only", () => {
  assert.deepEqual(site.warnings, [
    "index.md:64: TypeScript can't read the code of this ts2js block: Expression expected. It is shown as TypeScript only.",
    'index.md:84: TypeScript writes no JavaScript from this ts2js block, as it holds only types, so it is shown as TypeScript only.',
  ]);
  assert.equal(tabSets('index.html').length, 5);
  assert.match(plain(article('index.html')), /<p>A block TypeScript can't read:<\/p>\n<figure class="code-block"><pre[^>]*><code>const fine = 1;\nconst broken: number = \(1 \+ ;<\/code>/);
});

test('MDX pages and included files get the tabs too, all in the one group', () => {
  const [inCallout, included] = tabSets('components/index.html');
  assert.ok(inCallout && included);
  assert.match(inCallout.javascript, /<figcaption class="code-title">lib\/sum\.mjs<\/figcaption>/);
  assert.match(plain(inCallout.javascript), /export function sum\(\.\.\.values\) \{/);
  assert.match(plain(included.javascript), /<code>export function clamp\(value, low, high\) \{\n    return Math\.min\(Math\.max\(value, low\), high\);\n\}\n\nexport const unit = clamp\(1\.5, 0, 1\);<\/code>/);
  assert.doesNotMatch(article('components/index.html'), /data-group-id="(?!ts2js)/);
});

test('"use strict" stays only where the block starts with it, and export {} only where the block has its own', async () => {
  const dir = await mkdtemp(join(tmp, 'strict-'));
  await writeFile(join(dir, 'package.json'), '{}');
  await mkdir(join(dir, 'node_modules'));
  await symlink(new URL('./node_modules/typescript', import.meta.url).pathname, join(dir, 'node_modules', 'typescript'));
  const blocks = [
    '// We never write "use strict" ourselves.\nconst a: number = 1;',
    '// A script of its own.\n"use strict";\nconst b: number = 2;',
    "import type { Shape } from './shape';\nconst c: Shape | number = 3;",
    'const d: number = 4;\nexport {};',
  ];
  await writeFile(join(dir, 'index.md'), `# Home\n\n${blocks.map((code) => `\`\`\`ts ts2js\n${code}\n\`\`\``).join('\n\n')}\n`);
  const built = await buildSite(dir);
  assert.deepEqual(built.warnings, []);
  const copy = String(built.files.get('index.md')?.data);
  const javascript = [...copy.matchAll(/\*\*JavaScript\*\*\n\n```js\n([\s\S]*?)\n```/g)].map((match) => match[1]);
  assert.deepEqual(javascript, ['// We never write "use strict" ourselves.\nconst a = 1;', '// A script of its own.\n"use strict";\nconst b = 2;', 'const c = 3;', 'const d = 4;\nexport {};']);
});

test('the Markdown copy labels each tab, and search reads both', () => {
  const copy = String(site.files.get('index.md')?.data);
  assert.match(copy, /\*\*TypeScript\*\*\n\n\*\*src\/greeting\.tsx\*\*\n\n```tsx\nimport type \{ ReactNode \}/);
  assert.match(copy, /\*\*JavaScript\*\*\n\n\*\*src\/greeting\.jsx\*\*\n\n```jsx\nimport \{ format \} from '\.\/format';\n\nexport var Tone;/);
  assert.match(copy, /- In a list:\n\n {2}\*\*TypeScript\*\*\n\n {2}```ts\n {2}export const twice = \(n: number\): number => n \* 2;\n {2}```\n\n {2}\*\*JavaScript\*\*\n\n {2}```js\n {2}export const twice = \(n\) => n \* 2;\n {2}```/);
  // The marks are out of both.
  assert.doesNotMatch(copy, /\[!code/);
  assert.match(String(site.files.get('components.md')?.data), /> \*\*JavaScript\*\*\n>\n> \*\*lib\/sum\.mjs\*\*\n>\n> ```js\n> export function sum\(\.\.\.values\) \{/);
  assert.match(String(site.files.get('_plainnib/search.json')?.data), /JavaScript src\/greeting\.jsx import \{ format \} from '\.\/format'; export var Tone;/);
});

test('no TypeScript process is left running after a build, or after one that stops on an error', async () => {
  assert.deepEqual(await noChildren(), []);
  const service = new TypeScriptService(SITE);
  await service.start({ feature: 'Testing', reason: 'a test asks' });
  assert.equal(children().filter((command) => / --api /.test(command)).length, 1, 'one TypeScript process while it runs');
  service.close();
  assert.deepEqual(await noChildren(), []);
  // A build that stops after TypeScript started closes it too.
  const broken = await mkdtemp(join(tmp, 'broken-'));
  await writeFile(join(broken, 'package.json'), '{}');
  await writeFile(join(broken, 'index.md'), '# Home\n\n```ts ts2js\nconst a: number = 1;\n```\n');
  await writeFile(join(broken, 'zz.mdx'), '# Broken\n\n<Callout>\n');
  await symlink(new URL('./node_modules', import.meta.url).pathname, join(broken, 'node_modules'));
  await assert.rejects(buildSite(broken));
  assert.deepEqual(await noChildren(), []);
});

test("the reader answers what hover info will ask: a block's errors, and the type of a name", async () => {
  const service = new TypeScriptService(SITE);
  try {
    const typescript = await service.start({ feature: 'Testing', reason: 'a test asks' });
    const { api, ts } = typescript;
    // Hover info writes each block to a file in the project's cache folder, so its imports resolve
    // as the project's do. TypeScript reads no file outside the folders pages may lead it to.
    const file = join(service.codeFolder(typescript), 'block.ts');
    const code = 'const greeting = "hi" as const;\nconst count: number = "one";\n';
    await writeFile(file, code);
    const program = api.createProgram([file], { strict: true, target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext, noEmit: true });
    try {
      const errors = program.getSemanticDiagnostics(file);
      assert.deepEqual(
        errors.map((error) => [error.code, error.category === ts.DiagnosticCategory.Error, error.startPosition?.line]),
        [[2322, true, 1]],
      );
      const checker = program.getProject().checker;
      const symbol = checker.getSymbolAtPosition(file, code.indexOf('greeting'));
      assert.ok(symbol);
      assert.equal(symbol.name, 'greeting');
      assert.equal(checker.typeToString(checker.getTypeOfSymbol(symbol)), '"hi"');
    } finally {
      program.dispose();
    }
  } finally {
    service.close();
  }
});

test('the reader answers what type tables will ask: the fields of a named type, with their docs', async () => {
  const service = new TypeScriptService(SITE);
  try {
    const { api, ts, folder } = await service.start({ feature: 'Testing', reason: 'a test asks' });
    const file = join(folder, '_types', 'options.ts');
    const program = api.createProgram([file], { strict: true, target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext, noEmit: true });
    try {
      const checker = program.getProject().checker;
      const source = program.getSourceFile(file);
      assert.ok(source);
      const module = checker.getSymbolAtLocation(source);
      assert.ok(module);
      const exported = checker.getExportsOfModule(module);
      assert.deepEqual(exported.map((symbol) => symbol.name).sort(), ['Options', 'defaults']);
      const options = exported.find((symbol) => symbol.name === 'Options');
      assert.ok(options && options.flags & ts.SymbolFlags.Interface);
      const fields = checker.getPropertiesOfType(checker.getDeclaredTypeOfSymbol(options)).map((field) => ({
        name: field.name,
        type: checker.typeToString(checker.getTypeOfSymbol(field)),
        optional: (field.flags & ts.SymbolFlags.Optional) !== 0,
        description: checker.getDocumentationCommentOfSymbol(field),
        tags: checker.getJsDocTagsOfSymbol(field).map((tag) => [tag.name, tag.text ?? '']),
      }));
      assert.deepEqual(fields, [
        { name: 'name', type: 'string | undefined', optional: true, description: "The widget's name.", tags: [['default', '"widget"']] },
        { name: 'count', type: 'number', optional: false, description: 'How many to make.', tags: [] },
        // TypeScript 7 writes a union's members in an order of its own, not as they are written.
        { name: 'size', type: '"large" | "small" | undefined', optional: true, description: '', tags: [['deprecated', 'Use `count`.']] },
      ]);
    } finally {
      program.dispose();
    }
  } finally {
    service.close();
  }
});
