import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { buildSite, type SiteBuild } from '../src/build.ts';
import { CodeHighlighter } from '../src/markdown/highlight.ts';
import type { CodeBlock, HoverFacts } from '../src/markdown/nodes.ts';
import { within } from './time.ts';

/*
 * Drawing hover info (src/markdown/highlight.ts): names, errors and `^?` boxes put into the
 * highlighted code, in time in proportion to the names, and the same from a page, with a stand-in
 * for the `typescript` package written into the site's project, as in test/hover.test.ts. The
 * stand-in finds `const`, `let` and `function` declarations by their words, and raises error 2322
 * for a `: number = '…'` line, as TypeScript would.
 */

let scratch: string;
before(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'plainnib-hover-drawing-'));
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

/**
 * A stand-in `typescript` package, as files for a project's node_modules. Unlike the one in
 * test/hover.test.ts, it finds the word at a position from an index of each file's words, so a
 * block of many names takes it no longer for each.
 */
/** What hover info reads from `typescript/ast`, as test/hover.test.ts gives it. */
const AST = `export const SyntaxKind = { Parameter: 170, MethodSignature: 174, MethodDeclaration: 175, TypeReference: 184, PropertyAccessExpression: 212, CallExpression: 214, NewExpression: 215, ExpressionWithTypeArguments: 234, VariableDeclaration: 261, FunctionDeclaration: 263, InterfaceDeclaration: 265 };
export function getTouchingPropertyName() {
  return undefined;
}
export function getTextOfJSDocComment(comment) {
  return typeof comment === 'string' ? comment : undefined;
}
`;

function fakeTypeScript(): Record<string, string> {
  const code = `
import { readFileSync } from 'node:fs';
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
let ids = 0;
/** A call, which \`gen\` makes a step of a batch, as TypeScript's calls are. */
function call(fn) {
  return Object.assign(fn, { gen: function* (...args) { return yield () => fn(...args); } });
}
/** The declarations in a file, by name: a symbol, with its type's text. */
function declarations(text) {
  const found = new Map();
  for (const match of text.matchAll(/\\b(const|let|function) (\\w+)(?:: (\\w+))?(?: = (.*?);)?/g)) {
    const [, kind, name, annotation, value] = match;
    const literal = value === undefined ? 'unknown' : /^\\d+$/.test(value) ? (kind === 'const' ? value : 'number') : value.startsWith("'") ? 'string' : 'unknown';
    const type = { id: ++ids, flags: 0, text: annotation ?? (kind === 'function' ? 'function' : literal) };
    const flags = kind === 'function' ? SymbolFlags.Function : SymbolFlags.BlockScopedVariable;
    found.set(name, { id: ++ids, name, flags, kind, doc: '', type, valueDeclaration: { kind: 261 } });
  }
  return found;
}
/** Each word of a file, by each of its positions. */
function wordsOf(text) {
  const at = new Map();
  for (const match of text.matchAll(/\\w+/g)) {
    const word = { word: match[0], end: match.index + match[0].length };
    for (let position = match.index; position < word.end; position++) at.set(position, word);
  }
  return at;
}
class Program {
  constructor(texts) {
    this.texts = texts;
    this.found = Object.fromEntries(Object.entries(texts).map(([file, text]) => [file, declarations(text)]));
    this.words = Object.fromEntries(Object.entries(texts).map(([file, text]) => [file, wordsOf(text)]));
    const program = this;
    this.checker = {
      getSymbolAtPosition(file, positions) {
        return positions.map((position) => {
          const at = program.words[file].get(position);
          if (!at) return undefined;
          // As TypeScript does, a declaration's keyword gives the symbol it declares.
          if (['const', 'let', 'function'].includes(at.word)) return program.found[file].get(program.words[file].get(at.end + 1)?.word);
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
      getSignaturesOfType: () => [],
      signatureToString: (signature) => signature.text,
      typeToString: (type) => type.text,
      getDocumentationCommentOfSymbol: (symbol) => symbol.doc,
      getJsDocTagsOfSymbol: () => [],
    };
    for (const [name, fn] of Object.entries(this.checker)) this.checker[name] = call(fn.bind(this.checker));
    this.getSyntacticDiagnostics = call(() => []);
    this.getSemanticDiagnostics = call(this.getSemanticDiagnostics.bind(this));
    this.getSourceFile = call(this.getSourceFile.bind(this));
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
  dispose() {}
}
export class API {
  transpileModule() {
    throw new Error('not in this stand-in');
  }
  parseConfigFile() {
    return { options: { strict: true }, errors: [] };
  }
  /** Runs steps together, a round at a time, as TypeScript's \`batch\` does. */
  batch(...steps) {
    const running = steps.map((step) => ({ step, now: step.next() }));
    while (running.some(({ now }) => !now.done)) {
      for (const each of running) if (!each.now.done) each.now = each.step.next(each.now.value());
    }
    return running.map(({ now }) => now.value);
  }
  createProgram(files) {
    return new Program(Object.fromEntries(files.map((file) => [file, readFileSync(file, 'utf8')])));
  }
  close() {}
}
`;
  return {
    'node_modules/typescript/package.json': JSON.stringify({ name: 'typescript', version: '7.1.1-rc', type: 'module', exports: { '.': './index.js', './sync': './sync.js', './ast': './ast.js', './fs': './fs.js' } }),
    'node_modules/typescript/index.js': 'export {};\n',
    'node_modules/typescript/sync.js': code,
    'node_modules/typescript/ast.js': AST,
    'node_modules/typescript/fs.js': "export const serverFS = { useOS: Symbol('useOS'), noop: Symbol('noop') };\n",
  };
}

const LABELS = { type: 'Type', error: 'Error' };

/** A block of TypeScript with these facts, and its line marks. */
function block(code: string, facts: Partial<HoverFacts>, lines: CodeBlock['lines'] = []): CodeBlock {
  return { lang: 'ts', code, lines, hover: { names: [], errors: [], queries: [], labels: LABELS, ...facts } };
}

/** `count` names of `a`, each on its own line, or all on one line, as `[a,a,…];`. */
function manyNames(count: number, oneLine: boolean): CodeBlock {
  const code = oneLine ? `[${Array.from({ length: count }, () => 'a').join(',')}];` : Array.from({ length: count }, () => 'a;').join('\n');
  const names = Array.from({ length: count }, (_, index) => ({
    line: oneLine ? 0 : index,
    start: oneLine ? 1 + 2 * index : 0,
    end: oneLine ? 2 + 2 * index : 1,
    id: `hover:${index}`,
    type: 'const a: number',
  }));
  return block(code, { names });
}

/** Text as a reader sees it, without the highlighter's spans. */
const plain = (value: string) => value.replace(/<span[^>]*>|<\/span>/g, '');
/** A block's code and the boxes under its lines, as text, without the popups. */
const shown = (value: string) =>
  plain((/<code>([^]*?)<\/code>/.exec(value)?.[1] ?? '').replace(/<span class="twoslash-popup"[^>]*><span class="twoslash-type">(?:<span[^>]*>[^<]*<\/span>|[^<])*<\/span>(?:<span class="twoslash-doc">[^<]*<\/span>)?<\/span>/g, ''));

let highlighter: CodeHighlighter;
before(async () => {
  highlighter = new CodeHighlighter();
  await highlighter.prepare(['ts']);
});
after(() => highlighter.dispose());

test('drawing reads each name, error and ^? a few times, not once for every token', async () => {
  for (const oneLine of [true, false]) {
    const drawn = manyNames(3000, oneLine);
    const facts = drawn.hover;
    assert.ok(facts);
    // Every error and ^? is on a line of its own names, so each line looks them up.
    facts.errors = facts.names.map((name) => ({ line: name.line, start: name.start, end: name.end, code: 2322, text: 'No.' }));
    facts.queries = facts.names.map((name) => ({ line: name.line, column: name.start, text: name.type }));
    let reads = 0;
    const counted = <T extends object>(items: T[]): T[] =>
      new Proxy(items, {
        get(target, key, receiver) {
          if (typeof key === 'string' && /^\d+$/.test(key)) reads++;
          return Reflect.get(target, key, receiver) as unknown;
        },
      });
    facts.names = counted(facts.names);
    facts.errors = counted(facts.errors);
    facts.queries = counted(facts.queries);
    await highlighter.toHtml(drawn);
    // Each list is read through a few times: 9,000 things, against millions when each token looked through them all.
    assert.ok(reads < 9000 * 5, `${oneLine ? 'one line' : 'lines'}: ${reads} reads of 9,000 things`);
  }
});

test('a line of many names draws in about the time it takes without hover info', async () => {
  const drawn = manyNames(40_000, true);
  let started = performance.now();
  await highlighter.toHtml({ ...drawn, hover: undefined });
  const alone = performance.now() - started;
  started = performance.now();
  const html = await highlighter.toHtml(drawn);
  const ms = performance.now() - started;
  assert.equal(html.match(/class="twoslash-name"/g)?.length, 40_000);
  // Each name adds its popup, so it takes a few times as long: when each token looked through every name, a hundred times.
  assert.ok(ms < alone * 8 + within(500), `${Math.round(ms)} ms with hover info, ${Math.round(alone)} ms without`);
});

test("a name's pieces, cut by a marked word or an error, are one name, and errors that overlap are underlined as one", async () => {
  // `wrong` is a name, the marked word `ron` and the errors' ends cut it, and two errors overlap over `wrong =`.
  const facts = {
    names: [{ line: 0, start: 6, end: 11, id: 'hover:1', type: 'const wrong: string' }],
    errors: [
      { line: 0, start: 8, end: 13, code: 2322, text: 'First.' },
      { line: 0, start: 6, end: 9, code: 2588, text: 'Second.' },
      { line: 0, start: 15, end: 15, code: 1000, text: 'Empty.' },
    ],
  };
  const html = await highlighter.toHtml(block("const wrong = 'string';", facts, [{ words: ['ron'] }]));
  const name = /<span class="twoslash-name" tabindex="0" aria-describedby="hover:1">(.*?)<\/span><span class="twoslash-popup"/.exec(html)?.[1] ?? '';
  assert.equal(plain(name), 'wrong');
  assert.deepEqual(
    [...name.matchAll(/<span[^>]*class="([^"]*)"[^>]*>([^<]*)<\/span>/g)].map((match) => [match[2], match[1]]),
    [
      ['w', 'twoslash-error'],
      ['r', 'twoslash-error marked-word'],
      ['o', 'twoslash-error marked-word'],
      ['n', 'twoslash-error marked-word'],
      ['g', 'twoslash-error'],
    ],
  );
  // From the name's end to the error's: ` =`, then not ` 'string'`, whose empty error underlines nothing.
  assert.match(html, /<span class="twoslash-popup"[^]*?<\/span><\/span><\/span><span[^>]*class="twoslash-error"[^>]*> =<\/span><span(?![^>]*twoslash-error)[^>]*> /);
  assert.equal(html.match(/class="twoslash-error[" ]/g)?.length, 6);
  // Each error's box follows its line, in the order given.
  assert.match(shown(html), /Error: First\. TS2322Error: Second\. TS2588Error: Empty\. TS1000$/);
});

test('names of one type each show all of it, and boxes go under their own lines', async () => {
  const code = ['const one = 1;', 'const two = one;', 'const three = two;'].join('\n');
  const type = 'const one: { deep: { er: number } }';
  const html = await highlighter.toHtml(
    block(code, {
      names: [
        { line: 0, start: 6, end: 9, id: 'hover:1', type },
        { line: 1, start: 12, end: 15, id: 'hover:2', type },
        { line: 2, start: 14, end: 17, id: 'hover:3', type },
      ],
      queries: [
        { line: 2, column: 6, text: type },
        { line: 0, column: 6, text: 'const one: 1' },
      ],
      errors: [{ line: 1, start: 6, end: 9, code: 2322, text: 'Two.' }],
    }),
  );
  const popups = [...html.matchAll(/<span class="twoslash-type">(.*?)<\/span><\/span><\/span>/g)].map((match) => plain(match[1] ?? ''));
  assert.deepEqual(popups, [type, type, type]);
  const lines = shown(html).split('\n');
  assert.equal(lines.length, 3);
  assert.match(lines[0] ?? '', /^const one.*Type: const one: 1$/);
  assert.match(lines[1] ?? '', /^const two.*Error: Two\. TS2322$/);
  assert.match(lines[2] ?? '', /^const three.*Type: const one: \{ deep: \{ er: number \} \}$/);
});

test("a block lends its widest line's width, in columns, to what holds it, as it measures its own", async () => {
  const width = async (code: string) => {
    const html = await highlighter.toHtml(block(code, {}));
    return /<pre [^>]*style="([^"]*)"/.exec(html)?.[1]?.match(/--code-width:(\d+)/)?.[1];
  };
  assert.equal(await width('a;\nthe widest;\nbc;'), '11');
  // A tab reaches the next multiple of 8, and a character outside the 16-bit range is one column.
  assert.equal(await width('\tx;\nab\tc;'), '10');
  assert.equal(await width('😀😀;'), '3');
  assert.equal(await width(''), '0');
  // Line numbers keep theirs, and the block has both.
  const numbered = await highlighter.toHtml({ ...block('one;\ntwo three;', {}), lineNumbers: 9 });
  assert.match(numbered, /<pre class="[^"]*line-numbers" style="[^"]*;--code-width:10;--line-start:8;--line-digits:2"/);
  // A block without hover info has no need of it.
  assert.doesNotMatch(await highlighter.toHtml({ lang: 'ts', code: 'a;', lines: [] }), /--code-width/);
});

test('a page of a block with many names, a marked word in a name and an expected error builds, drawn from what TypeScript says', async () => {
  const many = Array.from({ length: 50 }, () => 'a').join(', ');
  const lines = Array.from({ length: 250 }, () => 'a;').join('\n');
  const page = `# Many\n\n\`\`\`ts twoslash\ndeclare const a: number;\n// @errors: 2322\nconst wrong: number = 'one'; // [!code word:ron]\nconst all = [${many}];\n${lines}\n\`\`\`\n`;
  const dir = await folder({ 'package.json': '{}', 'index.md': page, ...fakeTypeScript() });
  const site: SiteBuild = await buildSite(dir);
  assert.deepEqual(site.warnings, []);
  const html = String(site.files.get('index.html')?.data ?? '');
  assert.equal(html.match(/class="twoslash-name"/g)?.length, 1 + 1 + 1 + 50 + 250);
  assert.equal(html.match(/<span class="twoslash-type">(?:(?!<\/span><\/span><\/span>).)*number/g)?.length, 1 + 1 + 50 + 250);
  // `wrong` is one name, underlined, with `ron` marked in it, and its error's box is under its line.
  assert.match(html, /<span class="twoslash-name" tabindex="0" aria-describedby="hover:\d+"><span[^>]*class="twoslash-error">w<\/span><span[^>]*class="twoslash-error marked-word">ron<\/span><span[^>]*class="twoslash-error">g<\/span><\/span>/);
  assert.match(shown(html), /const wrong: number = 'one';Error: Type 'string' is not assignable to type 'number'\. TS2322\nconst all/);
});
