import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { buildSite, type SiteBuild } from '../src/build.ts';
import { copyText, readTwoslash } from '../src/markdown/hover.ts';
import { startDev } from '../src/server/dev.ts';
import { ENGLISH } from '../src/theme/text.ts';
import { liveReload } from './dev-reload.ts';

/*
 * Hover info (src/markdown/hover.ts): reading a `twoslash` block's marks, cutting, mapping lines
 * back to the page, and the Markdown copy, with a stand-in for the `typescript` package written
 * into each site's project. The stand-in finds `const`, `let` and `function` declarations by their
 * words, and raises error 2322 for a `: number = '…'` line, as TypeScript would. It notes each
 * program it makes, with the files it read. test/extras/hover.extras.ts uses TypeScript itself.
 */

let scratch: string;
before(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'plainnib-hover-'));
});
after(() => rm(scratch, { recursive: true, force: true }));

let count = 0;
/** A new folder holding these files. */
async function folder(files: Record<string, string>): Promise<string> {
  const dir = join(scratch, `site-${++count}`);
  await mkdir(dir, { recursive: true });
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), content);
  }
  return dir;
}

/** What a stand-in has done: its starts and closes, and each program it made. */
interface FakeState {
  started: number;
  closed: number;
  disposed: number;
  /** The rounds of the batches it ran, each a round trip to a real TypeScript. */
  rounds: number;
  programs: { files: string[]; options: Record<string, unknown>; texts: Record<string, string> }[];
}
const states = ((globalThis as { fakeHoverTypeScript?: Record<string, FakeState> }).fakeHoverTypeScript ??= {});
const stateOf = (label: string): FakeState => states[label] ?? { started: 0, closed: 0, disposed: 0, rounds: 0, programs: [] };

/** A stand-in `typescript` package, as files for a project's node_modules. `sync` replaces parts of its `typescript/sync`. */
function fakeTypeScript(label: string, sync: { omit?: string } = {}): Record<string, string> {
  const enums = `
export const ScriptTarget = { ESNext: 9901 };
export const ModuleKind = { ESNext: 9902, NodeNext: 9912, Preserve: 9922 };
export const ModuleResolutionKind = { Bundler: 9931, NodeNext: 9932 };
export const ModuleDetectionKind = { Force: 9941 };
export const JsxEmit = { Preserve: 9903, ReactJSX: 9913 };
export const NewLineKind = { LF: 9904 };
export const DiagnosticCategory = { Warning: 0, Error: 1, Suggestion: 2, Message: 3 };
export const SymbolFlags = { FunctionScopedVariable: 1, BlockScopedVariable: 2, Property: 4, EnumMember: 8, Function: 16, Class: 32, Interface: 64, ConstEnum: 128, RegularEnum: 256, ValueModule: 512, NamespaceModule: 1024, Method: 8192, GetAccessor: 32768, SetAccessor: 65536, TypeParameter: 262144, TypeAlias: 524288, Alias: 2097152, Optional: 16777216, Variable: 3, Enum: 384 };
export const TypeFlags = { Any: 1, Undefined: 4, Union: 134217728, Object: 1048576 };
export const TypeFormatFlags = { NoTruncation: 1, UseAliasDefinedOutsideCurrentScope: 16384, InTypeAlias: 8388608 };
export const SignatureKind = { Call: 0, Construct: 1 };
`
    .split('\n')
    .filter((line) => !sync.omit || !line.includes(`const ${sync.omit} `))
    .join('\n');
  const code = `
import { readFileSync } from 'node:fs';
const state = (globalThis.fakeHoverTypeScript ??= {})[${JSON.stringify(label)}] ??= { started: 0, closed: 0, disposed: 0, rounds: 0, programs: [] };
${enums}
let ids = 0;
/** A call, which \`gen\` makes a step of a batch, as TypeScript's calls are. */
function call(fn) {
  return Object.assign(fn, { gen: function* (...args) { return yield () => fn(...args); } });
}
/** The declarations in a file, by name: a symbol, with its type's text, its doc comment and its signature. */
function declarations(text) {
  const found = new Map();
  const lines = text.split('\\n');
  lines.forEach((line, index) => {
    for (const match of line.matchAll(/\\b(const|let|function) (\\w+)(?:: (\\w+))?(?: = (.*?);)?(\\(.*\\): \\w+)?/g)) {
      const [, kind, name, annotation, value, signature] = match;
      const doc = /\\/\\*\\* (.*) \\*\\//.exec(lines[index - 1] ?? '')?.[1] ?? '';
      const literal = value === undefined ? 'unknown' : /^\\d+$/.test(value) ? (kind === 'const' ? value : 'number') : value.startsWith("'") ? (kind === 'const' ? value.replaceAll("'", '"') : 'string') : 'unknown';
      const type = { id: ++ids, flags: 0, text: annotation ?? (kind === 'function' ? 'function' : literal) };
      const flags = kind === 'function' ? SymbolFlags.Function : SymbolFlags.BlockScopedVariable;
      found.set(name, { id: ++ids, name, flags, kind, doc, type, signature, valueDeclaration: { kind: 261 } });
    }
  });
  return found;
}
/** The word around a position. */
function wordAt(text, position) {
  for (const match of text.matchAll(/\\w+/g)) if (match.index <= position && position < match.index + match[0].length) return { word: match[0], end: match.index + match[0].length };
  return undefined;
}
class Program {
  constructor(texts) {
    this.texts = texts;
    this.found = Object.fromEntries(Object.entries(texts).map(([file, text]) => [file, declarations(text)]));
    const program = this;
    this.checker = {
      getSymbolAtPosition(file, positions) {
        return positions.map((position) => {
          const text = program.texts[file];
          const at = wordAt(text, position);
          if (!at) return undefined;
          // As TypeScript does, a declaration's keyword gives the symbol it declares.
          if (['const', 'let', 'function'].includes(at.word)) return program.found[file].get(wordAt(text, at.end + 1)?.word);
          return program.found[file].get(at.word);
        });
      },
      getTypeAtPosition(file, positions) {
        return this.getSymbolAtPosition(file, positions).map((symbol) => symbol?.type);
      },
      getTypeOfSymbol: (symbol) => symbol.type,
      getDeclaredTypeOfSymbol: (symbol) => ({ id: ++ids, flags: 0, text: symbol.name }),
      getAliasedSymbol: (symbol) => symbol,
      isUnknownSymbol: () => false,
      getParentOfSymbol: () => undefined,
      isReadonlySymbol: (symbol) => symbol.kind === 'const',
      getSignaturesOfType(type) {
        const symbol = [...Object.values(program.found)].flatMap((found) => [...found.values()]).find((symbol) => symbol.type === type);
        return symbol?.signature ? [{ text: symbol.signature }] : [];
      },
      signatureToString: (signature) => signature.text,
      typeToString: (type) => type.text,
      getDocumentationCommentOfSymbol: (symbol) => symbol.doc,
      getJsDocTagsOfSymbol: () => [],
    };
    for (const [name, fn] of Object.entries(this.checker)) this.checker[name] = call(fn.bind(this.checker));
    this.getSyntacticDiagnostics = call(this.getSyntacticDiagnostics.bind(this));
    this.getSemanticDiagnostics = call(this.getSemanticDiagnostics.bind(this));
  }
  getSyntacticDiagnostics() {
    return [];
  }
  getSemanticDiagnostics(file) {
    const out = [];
    let offset = 0;
    this.texts[file].split('\\n').forEach((line, index) => {
      const match = /(\\w+): number = '/.exec(line);
      if (match) {
        const pos = offset + match.index;
        out.push({ fileName: file, pos, end: pos + match[1].length, startPosition: { line: index, character: match.index }, code: 2322, category: 1, text: "Type 'string' is not assignable to type 'number'." });
      }
      offset += line.length + 1;
    });
    return out;
  }
  getSourceFile() {
    return undefined;
  }
  getProject() {
    return { checker: this.checker };
  }
  dispose() {
    state.disposed++;
  }
}
export class API {
  constructor() {
    state.started++;
  }
  transpileModule() {
    throw new Error('not in this stand-in');
  }
  parseConfigFile() {
    return { options: { strict: true, fromConfig: 1 }, errors: [{ code: 5023, text: "Unknown compiler option 'nope'.", pos: 0, end: 1, category: 1, startPosition: { line: 2, character: 4 } }] };
  }
  /** Runs steps together, a round at a time, as TypeScript's \`batch\` does. */
  batch(...steps) {
    const running = steps.map((step) => ({ step, now: step.next() }));
    while (running.some(({ now }) => !now.done)) {
      state.rounds++;
      for (const each of running) if (!each.now.done) each.now = each.step.next(each.now.value());
    }
    return running.map(({ now }) => now.value);
  }
  createProgram(files, options) {
    const texts = Object.fromEntries(files.map((file) => [file, readFileSync(file, 'utf8')]));
    state.programs.push({ files, options, texts });
    return new Program(texts);
  }
  close() {
    state.closed++;
  }
}
`;
  return {
    'node_modules/typescript/package.json': JSON.stringify({ name: 'typescript', version: '7.1.1-rc', type: 'module', exports: { '.': './index.js', './sync': './sync.js', './ast': './ast.js' } }),
    'node_modules/typescript/index.js': 'export {};\n',
    'node_modules/typescript/sync.js': code,
    'node_modules/typescript/ast.js': 'export const SyntaxKind = { Parameter: 170, VariableDeclaration: 261 };\n',
  };
}

const html = (site: SiteBuild, path: string) => String(site.files.get(path)?.data ?? '');
/** What a page shows: its article, from the title to the end. */
const article = (site: SiteBuild, path: string) => /<article>[\s\S]*<\/article>/.exec(html(site, path))?.[0] ?? '';
/** Text as a reader sees it, without the highlighter's spans. */
const plain = (value: string) => value.replace(/<span[^>]*>|<\/span>/g, '');

const PAGE = `# Home

Some TypeScript:

\`\`\`ts twoslash title="sum.ts"
/** How many there are. */
const total = 3;
// [!code highlight:1]
let label = 'items';
//  ^?
\`\`\`

An error it expects, below setup it hides:

\`\`\`ts twoslash
function setup(n: number): number {
  return n;
}
// ---cut---
// @errors: 2322
const wrong: number = 'one';
\`\`\`
`;

test('reading marks: lines of marks and cut lines are not shown, and each ^? asks about the line above it', () => {
  const read = readTwoslash(
    ['const setup = 1;', '', '// ---cut---', '', 'const a = setup;', '//    ^?', '//  ^?', '// @errors: 2322, 2588', '// @noErrors', 'const b = a;', '', '// ---cut-after---', 'export {};'].join('\n'),
  );
  assert.deepEqual(read.shown, [4, 9]);
  assert.deepEqual(read.queries, [
    { at: 5, line: 4, column: 6 },
    { at: 6, line: 4, column: 4 },
  ]);
  assert.deepEqual([...read.expected], [
    [2322, 7],
    [2588, 7],
  ]);
  assert.equal(read.anyErrors, true);
  // The marks stay in the code TypeScript checks, as comments, so its lines keep their numbers.
  assert.equal(read.lines.length, 13);
});

test("reading marks: a mark that can't be read is reported with its line, and TypeScript's own comments stay code", () => {
  const problems: string[] = [];
  const read = readTwoslash(['//  ^?', 'const a = 1;', '//           ^?', '// @errors:', '// @errors: 2322 two', '// @filename: other.ts', '// @ts-expect-error', 'let b: number = 1;'].join('\n'), (line, message) =>
    problems.push(`${line}: ${message}`),
  );
  assert.deepEqual(problems, [
    '0: "^?" asks about the line above it, and there is none, so it is ignored.',
    '2: "^?" points past the end of the line above it, so it is ignored.',
    '3: "// @errors:" lists the numbers of the errors the block expects, such as // @errors: 2322 2588, and this one lists none.',
    '4: "// @errors:" lists error numbers, such as 2322, so "two" is ignored.',
    '5: "// @filename" isn\'t something plainnib reads in a twoslash block, so it is shown as written. It reads // @errors and // @noErrors.',
  ]);
  assert.deepEqual(read.shown, [1, 5, 6, 7]);
  assert.deepEqual([...read.expected.keys()], [2322]);
});

test("the Markdown copy: each ^? is answered in its comment, and each error is a comment under its line", () => {
  const read = readTwoslash(['const hidden = 1;', '// ---cut---', 'function f() {', '  const a = hidden;', '  //    ^?', '}'].join('\n'));
  const text = copyText(read, new Map([[4, 'const a: {\n    x: number;\n}']]), [{ line: 3, code: 2322, text: 'First line.\n  Second line.' }]);
  assert.equal(
    text,
    ['function f() {', '  const a = hidden;', '  //    ^? const a: {', '  //           x: number;', '  //       }', '  // error TS2322: First line.', '  //   Second line.', '}'].join('\n'),
  );
});

test('a twoslash block shows the types of its names, its ^? answers and its expected errors, with its title and marks', async () => {
  const dir = await folder({ 'package.json': '{}', 'index.md': PAGE, ...fakeTypeScript('page') });
  const site = await buildSite(dir);
  assert.deepEqual(site.warnings, []);
  const page = article(site, 'index.html');
  // Each block is in a wrapper the popups are placed against.
  assert.equal(page.match(/<div class="twoslash"><figure class="code-block">/g)?.length, 2);
  assert.match(page, /<figcaption class="code-title">sum\.ts<\/figcaption>/);
  // A name the keyboard reaches, its popup after it, which is its description.
  assert.match(
    page,
    /<span class="twoslash-hover"><span class="twoslash-name" tabindex="0" aria-describedby="hover:1"><span[^>]*>total<\/span><\/span><span class="twoslash-popup" role="tooltip" id="hover:1" data-no-copy=""><span class="twoslash-type">(.*?)<\/span><span class="twoslash-doc">How many there are\.<\/span><\/span><\/span>/,
  );
  assert.match(plain(page), /const total: 3/);
  // Keywords are no names, though TypeScript finds the declaration they start.
  assert.doesNotMatch(page, /aria-describedby="[^"]*"><span[^>]*>const</);
  // The highlight mark is on its line, counted without the lines of marks.
  assert.match(page, /<span class="line highlighted">.*?label/);
  // The ^? answer is a box under its line, at its caret, said as a type to screen readers.
  assert.match(page, /<span class="twoslash-note twoslash-query" style="--column:4" data-no-copy=""><span class="sr-only">Type: <\/span>(.*?)<\/span><\/code>/);
  assert.match(plain(page), /Type: let label: string<\/code>/);
  // The cut hides the setup, and the expected error is underlined and shown under its line.
  assert.doesNotMatch(plain(page), /function setup|---cut---|@errors|\^\?/);
  assert.match(page, /<span[^>]* class="twoslash-error">wrong<\/span>/);
  assert.match(page, /<span class="twoslash-note twoslash-error-note" data-no-copy=""><span class="sr-only">Error: <\/span>Type 'string' is not assignable to type 'number'\. <span class="twoslash-error-code">TS2322<\/span><\/span><\/code>/);
  // Ids count across the page's blocks, so each is unique.
  assert.deepEqual([...page.matchAll(/ id="(hover:\d+)"/g)].map((match) => match[1]), ['hover:1', 'hover:2', 'hover:3']);
});

test("all of a page's blocks are checked in one program, as files in the project's cache folder, removed after the build", async () => {
  const dir = await folder({ 'package.json': '{}', 'index.md': PAGE, 'other.md': '# Other\n\n```tsx twoslash\nconst a = 1;\n```\n', ...fakeTypeScript('files') });
  await buildSite(dir);
  const state = stateOf('files');
  assert.deepEqual([state.started, state.closed], [1, 1]);
  assert.equal(state.programs.length, 2, 'one program for each page');
  assert.equal(state.disposed, 2, 'each program is disposed of');
  // Calls go in batches: for each page, one round trip for its errors and names, then a few for what those are.
  assert.equal(state.rounds, 10);
  const home = state.programs.find((program) => program.files.length === 2);
  assert.ok(home);
  for (const file of home.files) assert.match(file, new RegExp(`^${dir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/node_modules/\\.cache/plainnib/code-[^/]+/[0-9a-f]{16}-[12]\\.ts$`));
  assert.ok(state.programs.some((program) => program.files[0]?.endsWith('-1.tsx')), 'a tsx block is a .tsx file');
  // The code TypeScript reads is the block with its marks, which are comments, but without `[!code …]` marks.
  assert.equal(Object.values(home.texts)[0], "/** How many there are. */\nconst total = 3;\nlet label = 'items';\n//  ^?");
  // The site's settings, with unused names allowed, as code in docs declares names to show them.
  assert.deepEqual(home.options, {
    strict: true,
    target: 9901,
    module: 9902,
    moduleResolution: 9931,
    jsx: 9913,
    noEmit: true,
    skipLibCheck: true,
    moduleDetection: 9941,
    noUnusedLocals: false,
    noUnusedParameters: false,
  });
  assert.deepEqual(readdirSync(join(dir, 'node_modules', '.cache', 'plainnib')), []);
});

test('errors it does not expect, and expected ones not raised, are warnings naming the page line, past lines of marks', async () => {
  const page = [
    '# Home',
    '',
    '```ts twoslash',
    '// [!code focus:1]',
    "const one: number = 'one';",
    '// @errors: 2588',
    '```',
    '',
    '```ts twoslash',
    '// @noErrors',
    "const two: number = 'two';",
    '```',
  ].join('\n');
  const dir = await folder({ 'package.json': '{}', 'index.md': page, ...fakeTypeScript('warnings') });
  const site = await buildSite(dir);
  assert.deepEqual(site.warnings, [
    `index.md:5: TypeScript finds an error this twoslash block doesn't expect: Type 'string' is not assignable to type 'number' (2322). Fix the code, or list 2322 in a "// @errors:" line to show it.`,
    'index.md:6: this twoslash block lists error 2588 in "// @errors:", but TypeScript doesn\'t raise it.',
  ]);
  // An error not expected isn't drawn, and @noErrors shows none.
  assert.doesNotMatch(article(site, 'index.html'), /twoslash-error/);
});

test("the site's tsconfig.json problems are warned about once in a build, and a ^? at nothing is a warning", async () => {
  const dir = await folder({
    'package.json': '{}',
    'tsconfig.json': '{\n  "compilerOptions": {\n    "nope": true\n  }\n}\n',
    'index.md': '# Home\n\n```ts twoslash\nconst a = 1;\n//          ^?\nconst b = 2;\n//   ^?\n```\n',
    'other.md': '# Other\n\n```ts twoslash\nconst c = 1;\n```\n',
    ...fakeTypeScript('settings'),
  });
  const site = await buildSite(dir);
  assert.deepEqual(site.warnings, [
    `${join(dir, 'tsconfig.json')}:3: Unknown compiler option 'nope'.`,
    'index.md:5: "^?" points past the end of the line above it, so it is ignored.',
    'index.md:7: "^?" points at nothing TypeScript gives a type for, so it is ignored. Put its caret under a name.',
  ]);
  assert.equal(stateOf('settings').programs[0]?.options.fromConfig, 1);
});

test('the Markdown copy and search have the code as shown, with ^? answered and errors as comments', async () => {
  const dir = await folder({ 'package.json': '{}', 'index.md': PAGE, ...fakeTypeScript('copy') });
  const site = await buildSite(dir);
  const copy = String(site.files.get('index.md')?.data);
  assert.match(copy, /\*\*sum\.ts\*\*\n\n```ts\n\/\*\* How many there are\. \*\/\nconst total = 3;\nlet label = 'items';\n\/\/  \^\? let label: string\n```/);
  assert.match(copy, /```ts\nconst wrong: number = 'one';\n\/\/ error TS2322: Type 'string' is not assignable to type 'number'\.\n```/);
  assert.doesNotMatch(copy, /twoslash|---cut---|@errors|\[!code/);
  const search = String(site.files.get('_plainnib/search.json')?.data);
  assert.match(search, /let label = 'items'; \/\/ \^\? let label: string/);
  assert.doesNotMatch(search, /function setup/);
});

test('twoslash works with TypeScript blocks only, and wins over ts2js on one block', async () => {
  const dir = await folder({
    'package.json': '{}',
    'index.md': '# Home\n\n```js twoslash\nconst a = 1;\n```\n\n```ts twoslash ts2js\nconst b = 1;\n```\n\n```ts twoslash=yes\nconst c = 1;\n```\n',
    ...fakeTypeScript('words'),
  });
  const site = await buildSite(dir);
  assert.deepEqual(site.warnings, [
    'index.md:3: "twoslash" works with TypeScript code blocks, such as ts or tsx, so it is ignored.',
    'index.md:7: "twoslash" and "ts2js" can\'t be used on one block, so "ts2js" is ignored.',
    'index.md:11: "twoslash" takes no value, so twoslash=yes is ignored.',
  ]);
  const page = article(site, 'index.html');
  assert.equal(page.match(/class="twoslash"/g)?.length, 1);
  assert.doesNotMatch(page, /data-group-id="ts2js"/);
  assert.equal(stateOf('words').programs[0]?.files.length, 1);
});

test('a page without twoslash blocks never starts TypeScript, and a package without what hover info reads stops the build', async () => {
  const dir = await folder({ 'package.json': '{}', 'index.md': '# Home\n\n```ts\nconst a = 1;\n```\n', ...fakeTypeScript('unused') });
  assert.deepEqual((await buildSite(dir)).warnings, []);
  assert.equal(stateOf('unused').started, 0);
  const lacking = await folder({ 'package.json': '{}', 'index.md': PAGE, ...fakeTypeScript('lacking', { omit: 'SignatureKind' }) });
  await assert.rejects(buildSite(lacking), /typescript 7\.1\.1-rc in .* has no SignatureKind\.Call in typescript\/sync, which hover info uses\. Install it again, or another version\./);
  assert.deepEqual([stateOf('lacking').started, stateOf('lacking').closed], [1, 1]);
});

test('the words before the boxes are strings of their own, asked of each language once a page uses them', async () => {
  const translated = Object.fromEntries(Object.entries(ENGLISH).filter(([key]) => key !== 'code.type' && key !== 'code.error'));
  const i18n = { defaultLanguage: 'en', languages: ['en', 'vi'], text: { vi: translated } };
  const dir = await folder({ 'package.json': '{}', 'plainnib.json': JSON.stringify({ i18n }), 'index.md': '# Home\n', 'index.vi.md': '# Trang chủ\n', ...fakeTypeScript('strings') });
  assert.deepEqual((await buildSite(dir)).warnings, []);
  await writeFile(join(dir, 'index.vi.md'), "# Trang chủ\n\n```ts twoslash\n// @errors: 2322\nconst a: number = 'a';\n```\n");
  assert.deepEqual((await buildSite(dir)).warnings, ['plainnib.json: "i18n.text"."vi" has no string for "code.type", "code.error", so they are shown in English.']);
  await writeFile(join(dir, 'plainnib.json'), JSON.stringify({ i18n: { ...i18n, text: { vi: { ...translated, 'code.type': 'Kiểu', 'code.error': 'Lỗi' } } } }));
  const site = await buildSite(dir);
  assert.deepEqual(site.warnings, []);
  assert.match(article(site, 'vi/index.html'), /<span class="sr-only">Lỗi: <\/span>/);
});

test('dev keeps the folder of code between rebuilds, and removes it when it stops', async () => {
  const dir = await folder({ 'package.json': '{}', 'index.md': PAGE, ...fakeTypeScript('dev') });
  const dev = await startDev(dir, { port: 0, host: '127.0.0.1', log: () => {} });
  const cache = join(dir, 'node_modules', '.cache', 'plainnib');
  try {
    assert.match(await (await fetch(dev.url)).text(), /class="twoslash-popup"/);
    const [made] = readdirSync(cache);
    const live = await liveReload(dev.url);
    await live.after(
      () => writeFile(join(dir, 'index.md'), PAGE.replace('Some TypeScript', 'Changed TypeScript')),
      async () => /Changed TypeScript/.test(await (await fetch(dev.url)).text()),
    );
    await live.close();
    assert.deepEqual(readdirSync(cache), [made]);
    assert.ok(stateOf('dev').programs.length >= 2, 'each build checked the code again');
    assert.deepEqual([stateOf('dev').started, stateOf('dev').closed], [1, 0]);
  } finally {
    await dev.close();
  }
  assert.deepEqual(readdirSync(cache), []);
  assert.deepEqual([stateOf('dev').started, stateOf('dev').closed], [1, 1]);
});
