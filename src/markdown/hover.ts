import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { importExtraPath } from '../extras.ts';
import type { Text } from '../theme/text.ts';
import { TS2JS_LANGUAGES } from './code.ts';
import { walk, type CodeBlock, type HoverError, type HoverName, type HoverQuery, type LineMarks, type MdNode, type Ts2jsBlock } from './nodes.ts';
import {
  MAX_PAGE_TWOSLASH_CHARACTERS,
  overLimit,
  READ_RULE,
  refusedFiles,
  type SiteSettings,
  type TsDiagnostic,
  type TsProgram,
  type TsSymbol,
  type TsType,
  type TypeScript,
  type TypeScriptService,
} from './typescript.ts';

/*
 * Hover info: a ```` ```ts twoslash ```` block is checked by TypeScript at build time, and each
 * name in it shows what TypeScript says it is when the reader points at it or moves to it with the
 * keyboard, such as `const greeting: "hi"`, with its doc comment. Lines of marks, written as
 * comments, ask more of it:
 *
 * - `// ^?` writes the type of the name above its caret under that line.
 * - `// @errors: 2322 2588` lists the errors the block expects, which are shown under their lines.
 *   `// @noErrors` expects any, and shows none.
 * - `// ---cut---` hides the lines above it, such as the setup the code needs, which are still
 *   checked. `// ---cut-after---` hides the lines from it to the end.
 *
 * src/markdown/code.ts reads the block's words and `[!code …]` marks, and notes it. Once the page's
 * tree is read, TypeScript is started (src/markdown/typescript.ts), each of the page's blocks is
 * written to a file of its own in the site's project, and all are checked in one program, which is
 * many times faster than a program for each. A block with `declare global`, `declare module` or a
 * `/// <reference …>` line changes what other files see, so it is checked in a program of its
 * own, as Twoslash checks every block. TypeScript 7.1's reader has no hover text of its own, so
 * the popup is written here from the name's kind, its name and its type: at a call of a function
 * with overloads, the overload TypeScript picks, with its own doc comment.
 *
 * An error the block doesn't list is a warning naming the page's file and line, as is a listed one
 * TypeScript doesn't raise. A block larger than TypeScript is given (see `overLimit`), or one
 * whose code leads TypeScript to a file pages may not read, is shown as plain code, with a warning.
 * src/markdown/highlight.ts draws the code shown, the popups and the boxes under its lines. The
 * Markdown copy and search get the code as shown, with each `^?` answered in its comment and each
 * error written as a comment under its line.
 *
 * The marks `^?`, `@errors`, `@noErrors`, `---cut---` and `---cut-after---` come from Twoslash (MIT),
 * which Fumadocs uses, so blocks can move between them. The code is ours, and asks TypeScript's own
 * checker instead of the Twoslash package.
 */

const FEATURE = 'Hover info';

export interface HoverOptions {
  /** Starts TypeScript. */
  typescript?: TypeScriptService;
  warn: (message: string) => void;
  /** The page's strings, for the words screen readers hear before a box under a line. */
  strings: Text;
}

/** A `twoslash` block's code, read. Lines count from 0. */
export interface TwoslashCode {
  /** Every line of the code, as TypeScript checks it: the marks are comments, so they stay. */
  lines: string[];
  /** The lines shown, in order. */
  shown: number[];
  /** The error numbers `// @errors:` lists, each with the line it is listed on. */
  expected: Map<number, number>;
  /** `// @noErrors`: any error is expected, and none is shown. */
  anyErrors: boolean;
  /** Each `// ^?`: its own line, the line it asks about, and its caret's column. */
  queries: { at: number; line: number; column: number }[];
}

const QUERY = /^(\s*\/\/\s*)\^\?\s*$/;
const ERRORS = /^\s*\/\/\s*@errors:(.*)$/;
const NO_ERRORS = /^\s*\/\/\s*@noErrors\s*$/;
const CUT = /^\s*\/\/\s*---cut---\s*$/;
const CUT_AFTER = /^\s*\/\/\s*---cut-after---\s*$/;
/**
 * A line that looks like another Twoslash setting, such as `// @filename: a.ts` or
 * `// @strict: false`. TypeScript's own comments, such as `// @ts-expect-error` and `// @jsx h`,
 * don't match, and stay code.
 */
const OTHER_SETTING = /^\s*\/\/\s*@([A-Za-z]\w*)(?::.*)?$/;

/**
 * Reads a `twoslash` block's marks: `// ^?`, `// @errors:`, `// @noErrors`, `// ---cut---` and
 * `// ---cut-after---`. Lines of marks aren't shown, nor are the lines a cut hides; blank lines
 * where a cut hides code are left out too. A mark that can't be read is reported, with its line.
 */
export function readTwoslash(code: string, problem: (line: number, message: string) => void = () => {}): TwoslashCode {
  const lines = code.split('\n');
  const marks = new Set<number>();
  const expected = new Map<number, number>();
  const queries: TwoslashCode['queries'] = [];
  let anyErrors = false;
  let cut = -1;
  let cutAfter = lines.length;
  lines.forEach((line, index) => {
    const query = QUERY.exec(line);
    if (query) {
      marks.add(index);
      // It asks about the nearest line above that isn't a mark, so several can ask about one line.
      let target = index - 1;
      while (target >= 0 && marks.has(target)) target--;
      const column = (query[1] ?? '').length;
      if (target < 0) problem(index, '"^?" asks about the line above it, and there is none, so it is ignored.');
      else if (column >= (lines[target] ?? '').length) problem(index, '"^?" points past the end of the line above it, so it is ignored.');
      else queries.push({ at: index, line: target, column });
      return;
    }
    const errors = ERRORS.exec(line);
    if (errors) {
      marks.add(index);
      const words = (errors[1] ?? '').trim().split(/[\s,]+/).filter(Boolean);
      const wrong = words.filter((word) => !/^\d+$/.test(word));
      if (words.length === 0) problem(index, '"// @errors:" lists the numbers of the errors the block expects, such as // @errors: 2322 2588, and this one lists none.');
      else if (wrong.length > 0) problem(index, `"// @errors:" lists error numbers, such as 2322, so ${wrong.map((word) => `"${word}"`).join(', ')} ${wrong.length > 1 ? 'are' : 'is'} ignored.`);
      for (const word of words) if (/^\d+$/.test(word)) expected.set(Number(word), index);
      return;
    }
    if (NO_ERRORS.test(line)) {
      marks.add(index);
      anyErrors = true;
    } else if (CUT.test(line)) {
      marks.add(index);
      cut = index;
    } else if (CUT_AFTER.test(line)) {
      marks.add(index);
      cutAfter = Math.min(cutAfter, index);
    } else {
      const other = OTHER_SETTING.exec(line);
      if (other) problem(index, `"// @${other[1]}" isn't something plainnib reads in a twoslash block, so it is shown as written. It reads // @errors and // @noErrors.`);
    }
  });
  const shown: number[] = [];
  for (let index = cut + 1; index < cutAfter; index++) if (!marks.has(index)) shown.push(index);
  const blank = (index: number | undefined) => index !== undefined && (lines[index] ?? '').trim() === '';
  if (cut !== -1) while (blank(shown[0])) shown.shift();
  if (cutAfter !== lines.length) while (blank(shown.at(-1))) shown.pop();
  return { lines, shown, expected, anyErrors, queries };
}

/**
 * The block as the Markdown copy and search have it: the lines shown, each `^?` with TypeScript's
 * answer after it (`//    ^? const x: number`), and each error shown as a comment under its line,
 * as TypeScript writes errors (`// error TS2322: Type 'string' is not assignable to type 'number'.`).
 * `answers` holds the answers by the line of their `^?`, and errors are by their line in the code.
 */
export function copyText(read: TwoslashCode, answers: ReadonlyMap<number, string>, errors: readonly { line: number; code: number; text: string }[]): string {
  const out: string[] = [];
  for (const index of read.shown) {
    const line = read.lines[index] ?? '';
    out.push(line);
    for (const query of read.queries) {
      const answer = query.line === index ? answers.get(query.at) : undefined;
      if (answer === undefined) continue;
      const lead = (read.lines[query.at] ?? '').slice(0, query.column);
      const [first, ...more] = answer.split('\n');
      out.push(`${lead}^? ${first}`, ...more.map((text) => `${lead}   ${text}`));
    }
    const indent = /^\s*/.exec(line)?.[0] ?? '';
    for (const error of errors) {
      if (error.line !== index) continue;
      const [first, ...more] = error.text.split('\n');
      out.push(`${indent}// error TS${error.code}: ${first}`, ...more.map((text) => `${indent}// ${text}`));
    }
  }
  return out.join('\n');
}

/** A name: a run of letters, digits, `_` and `$` that doesn't start with a digit, or a private name, `#name`. */
const NAME = /#?[\p{ID_Start}$_][\p{ID_Continue}$‌‍]*/gu;

/** Words that are never names, though TypeScript may find the declaration they start, such as `default` in `export default`. */
const RESERVED = new Set(
  'break case catch class const continue debugger default delete do else enum export extends false finally for function if import in instanceof new null return super switch this throw true try typeof var void while with'.split(' '),
);

/**
 * Checks each `twoslash` block in a page's tree with TypeScript, starting it for the first, and
 * gives each its hover info. Returns how many blocks got it.
 */
export async function hoverInfo(tree: MdNode, options: HoverOptions): Promise<number> {
  const nodes: MdNode[] = [];
  walk(tree, (node) => {
    if (node.type === 'code' && node.data?.twoslash) nodes.push(node);
  });
  const first = nodes[0]?.data?.twoslash;
  if (!first) return 0;
  const reason = `${first.where} has a \`${nodes[0]?.lang} twoslash\` block`;
  if (!options.typescript) throw new Error(`${FEATURE} needs TypeScript, because ${reason}, but nothing was given to start it.`);
  const service = options.typescript;
  const typescript = await service.start({ feature: FEATURE, reason });
  const kinds = await readKinds(typescript);
  let settings: SiteSettings;
  try {
    settings = service.settings(typescript, options.warn);
  } catch (error) {
    // The process may have stopped, so it is closed, and the next page or build starts another.
    service.close();
    throw new Error(`${first.file}: TypeScript stopped while reading the settings for this page's twoslash blocks: ${(error as Error).message}`);
  }
  // A block larger than TypeScript is given, or one that would bring the page's code past what it
  // is given from a page, is shown as plain code.
  const blocks: Block[] = [];
  let total = 0;
  for (const node of nodes) {
    const place = node.data?.twoslash as Ts2jsBlock;
    const block = node.data?.code as CodeBlock;
    if (node.data) delete node.data.twoslash;
    const over = overLimit(block.code);
    if (over || total + block.code.length > MAX_PAGE_TWOSLASH_CHARACTERS) {
      const why = over
        ? `${over.reason}`
        : `would bring the page's twoslash code to ${total + block.code.length} characters, more than the ${MAX_PAGE_TWOSLASH_CHARACTERS} TypeScript is given from one page`;
      options.warn(`${place.file}:${pageLine(place, over?.line ?? 0)}: this twoslash block ${why}, so it is shown as plain code, without hover info.`);
      showPlain({ node, block, read: readTwoslash(block.code) });
      continue;
    }
    total += block.code.length;
    const read = readTwoslash(block.code, (line, message) => options.warn(`${place.file}:${pageLine(place, line)}: ${message}`));
    blocks.push({ node, place, block, read, file: '', named: namesOf(read), alone: ALONE.test(block.code) });
  }
  if (blocks.length === 0) return 0;
  const folder = service.codeFolder(typescript);
  // Files are named after the page's first block, so a rebuild in `dev` writes over the same files.
  const name = createHash('sha256').update(first.where).digest('hex').slice(0, 16);
  blocks.forEach((block, index) => {
    const jsx = TS2JS_LANGUAGES[block.block.lang.toLowerCase()] === 'jsx';
    block.file = join(folder, `${name}-${index + 1}.${jsx ? 'tsx' : 'ts'}`);
    writeFileSync(block.file, block.read.lines.join('\n'));
  });
  // The page's blocks share a program, and each that changes what other files see has its own.
  const shared = blocks.filter((block) => !block.alone);
  const groups = [...(shared.length > 0 ? [shared] : []), ...blocks.filter((block) => block.alone).map((block) => [block])];
  const checked = new Map<Block, Checked>();
  const refused = new Map<Block, string[]>();
  try {
    for (const group of groups) check(typescript, kinds, settings, group, checked, refused);
  } catch (error) {
    // The process may have stopped, so it is closed, and the next page or build starts another.
    service.close();
    throw new Error(`${first.file}: TypeScript stopped while checking this page's twoslash blocks: ${(error as Error).message}`);
  }
  const ids = { next: 1 };
  let made = 0;
  for (const block of blocks) {
    const files = refused.get(block);
    const answers = checked.get(block);
    if (files) {
      options.warn(
        `${block.place.file}:${pageLine(block.place, 0)}: this twoslash block leads TypeScript to ${refusedFiles(typescript, files)}, which it may not read: ${READ_RULE}. ` +
          'It is shown as plain code, without hover info.',
      );
    }
    if (files || !answers) {
      showPlain(block);
      continue;
    }
    finish(block, { ...answers, kinds, warn: options.warn, strings: options.strings, ids });
    made++;
  }
  return made;
}

/** A page's `twoslash` block, read, and the file it is checked as. */
interface Block {
  node: MdNode;
  place: Ts2jsBlock;
  block: CodeBlock;
  read: TwoslashCode;
  file: string;
  named: Named;
  /** Whether it is checked in a program of its own, as it changes what other files see. */
  alone: boolean;
}

/** What TypeScript says of a block: its errors, and what the name at each of its positions is. */
interface Checked {
  diagnostics: readonly TsDiagnostic[];
  /** What each name is, by its position in `Named`, when TypeScript finds that name there. */
  said: readonly (Described | undefined)[];
}

/**
 * Code that changes what other files see, which is checked in a program of its own:
 * `declare global { … }`, `declare module '…' { … }` and `/// <reference … />`.
 */
const ALONE = /\bdeclare\s+(?:global|module)\b|^\s*\/\/\/\s*<reference\b/m;

/**
 * Checks blocks in one program: their errors, and what each of their names is. A block that leads
 * TypeScript to a file it may not read is noted in `refused`, with the files, and not checked.
 */
function check(typescript: TypeScript, kinds: Kinds, settings: SiteSettings, group: Block[], checked: Map<Block, Checked>, refused: Map<Block, string[]>): void {
  const { api, reads } = typescript;
  // Code in docs declares names to show them, not to use them, so unused ones aren't errors here.
  const options = { ...settings.options, noUnusedLocals: false, noUnusedParameters: false };
  reads.take();
  const program = api.createProgram(
    group.map((block) => block.file),
    options,
  );
  try {
    const missed = reads.take();
    if (missed.length > 0 && group.length === 1) refused.set(group[0] as Block, missed);
    else if (missed.length > 0) {
      // Which blocks lead to the files is found by reading each in a program of its own.
      for (const block of group) {
        const alone = api.createProgram([block.file], options);
        const files = reads.take();
        dispose(alone);
        if (files.length > 0) refused.set(block, files);
      }
    }
    const clean = group.filter((block) => !refused.has(block));
    if (clean.length === 0) return;
    const checker = program.getProject().checker as unknown as Checker;
    const calls = program as unknown as ProgramCalls;
    const batching = api as unknown as Batching;
    // Each call to TypeScript is a round trip to its process, so calls are sent in batches: one
    // for every block's errors, what is at each of its names and its syntax, then a few for what
    // those names are.
    const answers = batching.batch(
      ...clean.flatMap((block) => [
        calls.getSyntacticDiagnostics.gen(block.file),
        calls.getSemanticDiagnostics.gen(block.file),
        checker.getSymbolAtPosition.gen(block.file, block.named.positions),
        checker.getTypeAtPosition.gen(block.file, block.named.positions),
        calls.getSourceFile.gen(block.file),
      ]),
    );
    // Each name is described once in a group, as most come up more than once.
    const wanted = new Map<string, { symbol: Symbol; type: Type | undefined; context: Context }>();
    const want = (symbol: Symbol, type: Type | undefined, context: Context) => {
      const key = `${keyOf(symbol, type)}${context.key}`;
      if (!wanted.has(key)) wanted.set(key, { symbol, type, context });
      return key;
    };
    const asked = clean.map((block, index) => {
      const [syntactic, semantic, symbols, types, source] = answers.slice(index * 5, index * 5 + 5) as [TsDiagnostic[], TsDiagnostic[], (Symbol | undefined)[], (Type | undefined)[], AstNode | undefined];
      // Other words, such as a keyword, give the declaration they start, under another name.
      const keys = symbols.map((symbol, at) => (symbol && symbol.name === block.named.words[at] ? want(symbol, types[at], NO_CONTEXT) : undefined));
      return { block, diagnostics: [...syntactic, ...semantic], symbols, types, source, keys };
    });
    const described = batching.batch(...[...wanted.values()].map(({ symbol, type, context }) => describe(checker, kinds, symbol, type, context)));
    const said = new Map([...wanted.keys()].map((key, index) => [key, described[index] as Described]));
    // A function with overloads, or a name that is a value and an interface, is said again where
    // the code shows which overload or which of the two it is, read from the file's syntax.
    wanted.clear();
    for (const [index, { block, symbols, types, source, keys }] of asked.entries()) {
      keys.forEach((key, at) => {
        const symbol = symbols[at];
        if (key === undefined || !symbol || !said.get(key)?.depends) return;
        const context = contextOf(kinds, source, block.named.positions[at] ?? 0);
        // A call or a declaration is one place in one file, so its key names the block too.
        if (context.key !== '') keys[at] = want(symbol, types[at], context.type ? context : { ...context, key: `${context.key}@${index}` });
      });
    }
    const again = batching.batch(...[...wanted.values()].map(({ symbol, type, context }) => describe(checker, kinds, symbol, type, context)));
    [...wanted.keys()].forEach((key, index) => said.set(key, again[index] as Described));
    for (const { block, diagnostics, keys } of asked) {
      checked.set(block, { diagnostics, said: keys.map((key) => (key === undefined ? undefined : said.get(key))) });
    }
  } finally {
    dispose(program);
  }
}

/** Lets the process forget a program, which it may have done already, having stopped. */
function dispose(program: TsProgram): void {
  try {
    program.dispose();
  } catch {
    // The process has stopped already.
  }
}

/**
 * Shows a block as plain code, without hover info: the lines shown, without the lines of marks or
 * those a cut hides, and its Markdown copy the same.
 */
function showPlain({ node, block, read }: { node: MdNode; block: CodeBlock; read: TwoslashCode }): void {
  const lines: LineMarks[] = [];
  read.shown.forEach((line, index) => {
    const marks = block.lines[line];
    if (marks) lines[index] = marks;
  });
  const shown: CodeBlock = { lang: block.lang, code: read.shown.map((line) => read.lines[line] ?? '').join('\n'), lines };
  if (block.title !== undefined) shown.title = block.title;
  if (block.lineNumbers !== undefined) shown.lineNumbers = block.lineNumbers;
  node.value = copyText(read, new Map(), []);
  node.data = { ...node.data, code: shown };
}

/** A page's line for a line of a block's code, counted from 0, past the lines of `[!code …]` marks taken out. */
function pageLine(place: Ts2jsBlock, line: number): number {
  return place.firstLine + (place.sourceLines[Math.min(line, place.sourceLines.length - 1)] ?? line);
}

/** The names in a block's code: those shown, then those each `^?` points at, and where each is in the file. */
interface Named {
  /** Where each line starts in the file. */
  starts: number[];
  found: { line: number; start: number; word: string }[];
  /** Where each name is in the file: those found, then those each `^?` points at. */
  positions: number[];
  /** The name at each of those positions, which a symbol found there must have; a `^?` may point at none. */
  words: (string | undefined)[];
}

function namesOf(read: TwoslashCode): Named {
  const starts: number[] = [];
  let offset = 0;
  for (const line of read.lines) {
    starts.push(offset);
    offset += line.length + 1;
  }
  const found: Named['found'] = [];
  for (const line of read.shown) {
    for (const match of (read.lines[line] ?? '').matchAll(NAME)) {
      if (!RESERVED.has(match[0])) found.push({ line, start: match.index, word: match[0] });
    }
  }
  // For each `^?`, the name its caret is under.
  const queried = read.queries.map((query) => nameAt(read.lines[query.line] ?? '', query.column));
  const positions = [...found.map((name) => (starts[name.line] ?? 0) + name.start), ...read.queries.map((query) => (starts[query.line] ?? 0) + query.column)];
  return { starts, found, positions, words: [...found.map((name) => name.word), ...queried] };
}

/** What a name is, for each symbol and type found: the same symbol can be narrowed to other types. */
const keyOf = (symbol: Symbol, type: Type | undefined) => `${symbol.id}:${type?.id ?? ''}`;

interface Answers extends Checked {
  kinds: Kinds;
  warn: (message: string) => void;
  strings: Text;
  /** The number of the next popup's id, counted across the page. */
  ids: { next: number };
}

/** Puts a block's hover info, the code shown and its Markdown copy in its node, from TypeScript's answers. */
function finish({ node, place, block, read, named }: Block, { diagnostics, said, kinds, warn, strings, ids }: Answers): void {
  const { starts, found } = named;
  const where = (line: number) => `${place.file}:${pageLine(place, line)}`;
  const lineOf = (position: number) => {
    let line = 0;
    while (line + 1 < starts.length && (starts[line + 1] ?? 0) <= position) line++;
    return line;
  };
  const shownAt = new Map(read.shown.map((line, index) => [line, index]));
  /** What TypeScript says the name at a position is, if it is the name written there. */
  const sayOf = (index: number) => said[index];

  // Errors: those listed are shown under their lines, and the rest are warned about.
  const errors: HoverError[] = [];
  const copyErrors: { line: number; code: number; text: string }[] = [];
  const raised = new Set<number>();
  const seen = new Set<string>();
  for (const diagnostic of diagnostics) {
    if (diagnostic.category !== kinds.error) continue;
    const line = diagnostic.startPosition?.line ?? lineOf(diagnostic.pos);
    const text = diagnostic.text.trim();
    raised.add(diagnostic.code);
    // TypeScript can raise one error twice on a line, such as for each JSX tag; it is shown and warned about once.
    const key = `${line}:${diagnostic.code}:${text}`;
    if (read.anyErrors || seen.has(key)) continue;
    seen.add(key);
    if (!read.expected.has(diagnostic.code)) {
      const message = text.replace(/\s+/g, ' ').replace(/\.$/, '');
      warn(`${where(line)}: TypeScript finds an error this twoslash block doesn't expect: ${message} (${diagnostic.code}). Fix the code, or list ${diagnostic.code} in a "// @errors:" line to show it.`);
      continue;
    }
    const shown = shownAt.get(line);
    if (shown === undefined) continue;
    const length = (read.lines[line] ?? '').length;
    const start = Math.min(diagnostic.pos - (starts[line] ?? 0), length);
    const end = Math.min(Math.max(diagnostic.end, diagnostic.pos + 1) - (starts[line] ?? 0), length);
    errors.push({ line: shown, start, end, code: diagnostic.code, text });
    copyErrors.push({ line, code: diagnostic.code, text });
  }
  if (!read.anyErrors) {
    for (const [code, line] of read.expected) {
      if (!raised.has(code)) warn(`${where(line)}: this twoslash block lists error ${code} in "// @errors:", but TypeScript doesn't raise it.`);
    }
  }

  const names: HoverName[] = [];
  found.forEach((name, index) => {
    const described = sayOf(index);
    const shown = shownAt.get(name.line);
    if (!described || shown === undefined) return;
    // Ids have a colon, which a heading's id never has, so the two can't clash.
    const hover: HoverName = { line: shown, start: name.start, end: name.start + name.word.length, id: `hover:${ids.next++}`, type: described.type };
    if (described.doc) hover.doc = described.doc;
    names.push(hover);
  });

  const queries: HoverQuery[] = [];
  const answers = new Map<number, string>();
  read.queries.forEach((query, index) => {
    const described = sayOf(found.length + index);
    if (!described) {
      warn(`${where(query.at)}: "^?" points at nothing TypeScript gives a type for, so it is ignored. Put its caret under a name.`);
      return;
    }
    const shown = shownAt.get(query.line);
    if (shown === undefined) return;
    queries.push({ line: shown, column: query.column, text: described.type });
    answers.set(query.at, described.type);
  });

  // The block as shown: its marks move with their lines.
  const lines: LineMarks[] = [];
  read.shown.forEach((line, index) => {
    const marks = block.lines[line];
    if (marks) lines[index] = marks;
  });
  const shown: CodeBlock = {
    lang: block.lang,
    code: read.shown.map((line) => read.lines[line] ?? '').join('\n'),
    lines,
    hover: { names, errors, queries, labels: { type: strings['code.type'], error: strings['code.error'] } },
  };
  if (block.title !== undefined) shown.title = block.title;
  if (block.lineNumbers !== undefined) shown.lineNumbers = block.lineNumbers;
  node.value = copyText(read, answers, copyErrors);
  node.data = { ...node.data, code: shown };
}

/** The name around a column of a line, if a name is there. */
function nameAt(line: string, column: number): string | undefined {
  for (const match of line.matchAll(NAME)) {
    if (match.index <= column && column < match.index + match[0].length) return RESERVED.has(match[0]) ? undefined : match[0];
  }
  return undefined;
}

// ---- What a name is --------------------------------------------------------------------------

/** A symbol, with what hover info reads of it beyond src/markdown/typescript.ts's description. */
interface Symbol extends TsSymbol {
  readonly id: number;
  /** Where it is declared: `kind` is one of the package's `SyntaxKind`. */
  readonly valueDeclaration?: { readonly kind: number } | undefined;
  /** Each place it is declared, such as each overload of a function. */
  readonly declarations?: readonly unknown[];
}

interface Type extends TsType {
  readonly id: number;
  /** A literal type's value, such as `0` for an enum member's. */
  readonly value?: unknown;
}

/** A function's or a method's signature, such as `(a: number): number`. */
interface Signature {
  /** Where it is declared, found in its file's syntax when asked. */
  readonly declaration?: { readonly resolve?: { gen?: () => Step<AstNode | undefined> } } | undefined;
}

/** A node of a file's syntax, as `typescript/ast` gives it, with what hover info reads of it. */
interface AstNode {
  readonly kind: number;
  readonly pos: number;
  readonly end: number;
  readonly parent?: AstNode;
  /** A declaration's name, or a property's in `a.b`. */
  readonly name?: AstNode & { readonly text?: string };
  /** What a call calls, or the object of `a.b`. */
  readonly expression?: AstNode;
  /** The doc comments above a declaration. */
  readonly jsDoc?: readonly JsDoc[];
}

interface JsDoc {
  readonly comment?: unknown;
  readonly tags?: readonly { readonly tagName: { readonly text: string }; readonly name?: { readonly text?: string }; readonly comment?: unknown }[];
}

/** A step of a batch: a call to TypeScript, sent with the batch's others in one round trip. */
type Step<Result> = Generator<unknown, Result, unknown>;

/** A call to TypeScript, made at once, or by `gen` as a step of a batch. */
interface Call<Args extends unknown[], Result> {
  (...args: Args): Result;
  gen(...args: Args): Step<Result>;
}

/** The API's `batch`: it runs steps together, each round of them in one round trip, and gives what each returns. */
interface Batching {
  batch<Steps extends readonly Step<unknown>[]>(...steps: Steps): { [Index in keyof Steps]: Steps[Index] extends Step<infer Result> ? Result : never };
}

/** A program's calls hover info sends in batches. */
interface ProgramCalls {
  getSyntacticDiagnostics: Call<[file: string], TsDiagnostic[]>;
  getSemanticDiagnostics: Call<[file: string], TsDiagnostic[]>;
  /** A file's syntax, read in plainnib's process from then on. */
  getSourceFile: Call<[file: string], AstNode | undefined>;
}

/** The parts of TypeScript's checker hover info asks. Positions count UTF-16 code units from the start of the file. */
interface Checker {
  getSymbolAtPosition: Call<[file: string, positions: readonly number[]], (Symbol | undefined)[]>;
  /** The type at each position, as narrowed there: `x` is `string` inside `if (typeof x === 'string')`. */
  getTypeAtPosition: Call<[file: string, positions: readonly number[]], (Type | undefined)[]>;
  getTypeOfSymbol: Call<[symbol: Symbol], Type>;
  getDeclaredTypeOfSymbol: Call<[symbol: Symbol], Type>;
  getAliasedSymbol: Call<[symbol: Symbol], Symbol>;
  isUnknownSymbol: Call<[symbol: Symbol], boolean>;
  getParentOfSymbol: Call<[symbol: Symbol], Symbol | undefined>;
  /** For a variable, whether it is a `const`. */
  isReadonlySymbol: Call<[symbol: Symbol], boolean>;
  getSignaturesOfType: Call<[type: Type, kind: number], readonly Signature[]>;
  /** The signature TypeScript picks for a call, such as one of a function's overloads. */
  getResolvedSignature: Call<[call: AstNode], Signature>;
  /** Whether TypeScript couldn't pick a signature for a call. */
  isUnknownSignature: Call<[signature: Signature], boolean>;
  /** The signature a function's or a method's declaration declares. */
  getSignatureFromDeclaration: Call<[declaration: AstNode], Signature>;
  /** Whether a declaration is the body of a function with overloads, whose own signature callers can't use. */
  isImplementationOfOverload: Call<[declaration: AstNode], boolean>;
  /** A signature as TypeScript writes it: `<T>(x: T): T`. */
  signatureToString: Call<[signature: Signature], string>;
  typeToString: Call<[type: Type, enclosingDeclaration?: undefined, flags?: number], string>;
  getDocumentationCommentOfSymbol: Call<[symbol: Symbol], string>;
  getJsDocTagsOfSymbol: Call<[symbol: Symbol], readonly { name: string; text?: string }[]>;
}

/** What a popup says: what the name is, and its doc comment and tags. */
interface Described {
  type: string;
  doc?: string;
  /**
   * Whether it depends on where the name is written: a function or method with overloads, whose
   * calls and declarations each show their own, and a name that is both a value and an interface.
   */
  depends?: boolean;
}

/** The enums' members and the functions of `typescript/ast` hover info reads, beyond those src/markdown/typescript.ts checks when TypeScript starts. */
interface Kinds {
  flags: Readonly<Record<(typeof SYMBOL_FLAGS)[number], number>>;
  /** `SignatureKind.Call`. */
  call: number;
  /** `TypeFormatFlags.InTypeAlias`: a type alias written out, `[string, number]` rather than `Pair`. */
  inTypeAlias: number;
  /** `DiagnosticCategory.Error`. */
  error: number;
  /** `TypeFlags.Any`. */
  any: number;
  /** Kinds of syntax, from `typescript/ast`. */
  syntax: Readonly<Record<(typeof SYNTAX_KINDS)[number], number>>;
  /** The name or word at a position of a file's syntax: `getTouchingPropertyName`. */
  touching: (file: AstNode, position: number) => AstNode | undefined;
  /** A doc comment's words, or a tag's: `getTextOfJSDocComment`. */
  commentText: (comment: unknown) => string | undefined;
}

const SYMBOL_FLAGS = [
  'FunctionScopedVariable',
  'BlockScopedVariable',
  'Property',
  'EnumMember',
  'Function',
  'Class',
  'Interface',
  'ConstEnum',
  'RegularEnum',
  'ValueModule',
  'NamespaceModule',
  'Method',
  'GetAccessor',
  'SetAccessor',
  'TypeParameter',
  'TypeAlias',
  'Alias',
  'Optional',
] as const;

const SYNTAX_KINDS = [
  'Parameter',
  'CallExpression',
  'NewExpression',
  'PropertyAccessExpression',
  'FunctionDeclaration',
  'MethodDeclaration',
  'MethodSignature',
  'TypeReference',
  'ExpressionWithTypeArguments',
  'InterfaceDeclaration',
] as const;

const kindsRead = new WeakMap<object, Kinds>();

/**
 * The enums' members and the functions hover info reads, from the package, checked the first time
 * a page needs them, so a version without one is named before any block is read. They aren't among
 * those checked when TypeScript starts, as JavaScript tabs need none of them.
 */
async function readKinds(typescript: TypeScript): Promise<Kinds> {
  const kept = kindsRead.get(typescript.ts);
  if (kept) return kept;
  const { found } = typescript;
  const sync = typescript.ts as unknown as Record<string, Record<string, unknown> | undefined>;
  const ast = (await importExtraPath(found, './ast')) as Record<string, unknown>;
  const missing: string[] = [];
  const read = (module: Record<string, unknown>, path: string, name: string, member: string): number => {
    const value = (module[name] as Record<string, unknown> | undefined)?.[member];
    if (typeof value === 'number') return value;
    missing.push(`${name}.${member} in ${path}`);
    return 0;
  };
  const fn = <Fn>(name: string): Fn => {
    if (typeof ast[name] === 'function') return ast[name] as Fn;
    missing.push(`${name} in typescript/ast`);
    return (() => undefined) as Fn;
  };
  const flags = Object.fromEntries(SYMBOL_FLAGS.map((member) => [member, read(sync, 'typescript/sync', 'SymbolFlags', member)])) as Kinds['flags'];
  const syntax = Object.fromEntries(SYNTAX_KINDS.map((member) => [member, read(ast, 'typescript/ast', 'SyntaxKind', member)])) as Kinds['syntax'];
  const kinds: Kinds = {
    flags,
    call: read(sync, 'typescript/sync', 'SignatureKind', 'Call'),
    inTypeAlias: read(sync, 'typescript/sync', 'TypeFormatFlags', 'InTypeAlias'),
    error: read(sync, 'typescript/sync', 'DiagnosticCategory', 'Error'),
    any: read(sync, 'typescript/sync', 'TypeFlags', 'Any'),
    syntax,
    touching: fn('getTouchingPropertyName'),
    commentText: fn('getTextOfJSDocComment'),
  };
  // Calls are sent in batches, which a version without them can't do.
  if (typeof (typescript.api as unknown as Partial<Batching>).batch !== 'function') missing.push('API.batch in typescript/sync');
  if (missing.length > 0) {
    const list = missing.length > 1 ? `${missing.slice(0, -1).join(', ')} and ${missing.at(-1)}` : missing[0];
    throw new Error(`typescript ${found.version} in ${found.folder} has no ${list}, which hover info uses. Install it again, or another version.`);
  }
  kindsRead.set(typescript.ts, kinds);
  return kinds;
}

/** Where a name is written, when that changes what its popup says. */
interface Context {
  /** The call the name is what is called in: `over` in `over(1)`, or `resolve` in `Promise.resolve(1)`. */
  call?: AstNode;
  /** The declaration of a function or method the name is the name of. */
  declaration?: AstNode;
  /** Whether the name is written where a type is, as `Promise` in `let p: Promise<number>`. */
  type?: boolean;
  /** What tells the name's description from another of the same symbol and type: empty when nothing does. */
  key: string;
}

/** No context: the name is described as it is wherever it is written. */
const NO_CONTEXT: Context = { key: '' };

/**
 * Where a name is written, read from its file's syntax, for a name whose popup it changes (see
 * `Described.depends`): what a call calls, the name of a function's or a method's declaration, or
 * a type.
 */
function contextOf(kinds: Kinds, file: AstNode | undefined, position: number): Context {
  if (!file) return NO_CONTEXT;
  let node: AstNode | undefined;
  try {
    node = kinds.touching(file, position);
  } catch {
    return NO_CONTEXT;
  }
  const parent = node?.parent;
  if (!node || !parent) return NO_CONTEXT;
  const kind = kinds.syntax;
  const same = (one: AstNode | undefined, other: AstNode) => one !== undefined && one.kind === other.kind && one.pos === other.pos && one.end === other.end;
  // What is called is the name, or `a.name`.
  const called = parent.kind === kind.PropertyAccessExpression && same(parent.name, node) ? parent : node;
  const call = called.parent;
  if (call && (call.kind === kind.CallExpression || call.kind === kind.NewExpression) && same(call.expression, called)) return { call, key: `|call:${call.pos}` };
  if ((parent.kind === kind.FunctionDeclaration || parent.kind === kind.MethodDeclaration || parent.kind === kind.MethodSignature) && same(parent.name, node)) {
    return { declaration: parent, key: `|declaration:${parent.pos}` };
  }
  // A type, or the interface an interface extends.
  if (parent.kind === kind.TypeReference || (parent.kind === kind.ExpressionWithTypeArguments && parent.parent?.parent?.kind === kind.InterfaceDeclaration)) {
    return { type: true, key: '|type' };
  }
  return NO_CONTEXT;
}

/**
 * What a name is, as a popup says it: its kind, its name and its type, such as `const greeting:
 * "hi"`, `function add(a: number, b: number): number` or `(property) Options.name?: string |
 * undefined`, and its doc comment. `at` is the type where the name is, as narrowed there. Each call
 * is a step, so that a page's names are described together, in a few round trips.
 *
 * As an editor shows them: where a function with overloads is called, or one of its overloads is
 * declared, the popup shows that overload and its own doc comment; a name that is both a value and
 * an interface, such as `Math` or `Promise`, is the value where code uses it as one (`var Math:
 * Math`); and an enum member shows its value (`(enum member) Color.Red = 0`).
 */
function* describe(checker: Checker, kinds: Kinds, symbol: Symbol, at: Type | undefined, context: Context): Step<Described> {
  const flag = kinds.flags;
  let target = symbol;
  let lead = '';
  if (symbol.flags & flag.Alias) {
    target = yield* checker.getAliasedSymbol.gen(symbol);
    // An import TypeScript can't find.
    if (yield* checker.isUnknownSymbol.gen(target)) return { type: `import ${symbol.name}` };
    lead = '(alias) ';
  }
  const { name } = symbol;
  const flags = target.flags;
  // The type where the name is, unless TypeScript has none there, as for a name in a doc comment's `@param`.
  function* valueType(): Step<Type> {
    return at && !(at.flags & kinds.any) ? at : yield* checker.getTypeOfSymbol.gen(target);
  }
  function* typeText(): Step<string> {
    return yield* checker.typeToString.gen(yield* valueType());
  }
  function* declared(flags?: number): Step<string> {
    return yield* checker.typeToString.gen(yield* checker.getDeclaredTypeOfSymbol.gen(target), undefined, flags);
  }
  /** The overload a call uses, or a declaration declares; none for a call TypeScript can't match, or a function's body. */
  function* overload(): Step<Signature | undefined> {
    if (context.call) {
      const picked = yield* checker.getResolvedSignature.gen(context.call);
      return (yield* checker.isUnknownSignature.gen(picked)) ? undefined : picked;
    }
    if (context.declaration && !(yield* checker.isImplementationOfOverload.gen(context.declaration))) {
      return yield* checker.getSignatureFromDeclaration.gen(context.declaration);
    }
    return undefined;
  }
  /** The overload shown, when the function or method has several, whose own doc comment is shown. */
  let shown: Signature | undefined;
  const variable = (flags & (flag.FunctionScopedVariable | flag.BlockScopedVariable)) !== 0;
  let depends = variable && (flags & flag.Interface) !== 0;
  /** A function or method, with the overload the name calls or declares, or else its first, and how many more it has. */
  function* callable(head: string): Step<string> {
    const signatures = yield* checker.getSignaturesOfType.gen(yield* valueType(), kinds.call);
    const [first] = signatures;
    if (!first) return `${head}: ${yield* typeText()}`;
    const more = signatures.length - 1;
    if (more > 0) {
      depends = true;
      shown = (yield* overload()) ?? first;
    }
    const overloads = more > 0 ? ` (+${more} overload${more > 1 ? 's' : ''})` : '';
    return `${head}${yield* checker.signatureToString.gen(shown ?? first)}${overloads}`;
  }
  /** A member's class or interface, as `Options.`; members of an object literal have none. */
  function* owner(): Step<string> {
    const parent = yield* checker.getParentOfSymbol.gen(target);
    return parent && parent.flags & (flag.Class | flag.Interface) ? `${parent.name}.` : '';
  }
  /** An enum member's type and value, as `Color.Red = 0`. */
  function* member(): Step<string> {
    const type = yield* checker.getTypeOfSymbol.gen(target);
    const text = yield* checker.typeToString.gen(type);
    return typeof type.value === 'number' || typeof type.value === 'string' ? `${text} = ${JSON.stringify(type.value)}` : text;
  }
  let type: string;
  if (flags & flag.Class) type = `class ${yield* declared()}`;
  else if (flags & flag.Interface && !(variable && !context.type)) type = `interface ${yield* declared()}`;
  else if (flags & flag.TypeAlias) {
    // `Pair<T>` keeps its type parameters; an alias of a plain type, `type Name = string`, is written as that type.
    const head = yield* declared();
    const parameters = head.startsWith(`${target.name}<`) ? head.slice(target.name.length) : '';
    type = `type ${name}${parameters} = ${yield* declared(kinds.inTypeAlias)}`;
  } else if (flags & (flag.RegularEnum | flag.ConstEnum)) type = `${flags & flag.ConstEnum ? 'const enum' : 'enum'} ${name}`;
  else if (flags & flag.Function) type = yield* callable(`function ${name}`);
  else if (flags & flag.Method) type = yield* callable(`(method) ${yield* owner()}${name}`);
  else if (flags & flag.EnumMember) type = `(enum member) ${yield* member()}`;
  else if (flags & (flag.ValueModule | flag.NamespaceModule)) type = `namespace ${name}`;
  else if (flags & flag.TypeParameter) type = `(type parameter) ${name}`;
  else if (flags & (flag.Property | flag.GetAccessor | flag.SetAccessor)) {
    const kind = flags & flag.Property ? 'property' : flags & flag.GetAccessor ? (flags & flag.SetAccessor ? 'accessor' : 'getter') : 'setter';
    type = `(${kind}) ${yield* owner()}${name}${flags & flag.Optional ? '?' : ''}: ${yield* typeText()}`;
  } else if (flags & flag.BlockScopedVariable) type = `${(yield* checker.isReadonlySymbol.gen(target)) ? 'const' : 'let'} ${name}: ${yield* typeText()}`;
  else if (flags & flag.FunctionScopedVariable) type = `${target.valueDeclaration?.kind === kinds.syntax.Parameter ? '(parameter)' : 'var'} ${name}: ${yield* typeText()}`;
  else type = `${name}: ${yield* typeText()}`;
  // An overload's own doc comment, as the symbol's has those of all its overloads.
  const own = shown && (target.declarations?.length ?? 0) > 1 ? yield* overloadDoc(kinds, shown) : undefined;
  let doc = own;
  if (doc === undefined) {
    const comment = (yield* checker.getDocumentationCommentOfSymbol.gen(target)).trim();
    const tags = (yield* checker.getJsDocTagsOfSymbol.gen(target)).map((tag) => `@${tag.name}${tag.text ? ` ${tag.text.trim()}` : ''}`);
    doc = [comment, tags.join('\n')].filter(Boolean).join('\n\n');
  }
  const described: Described = { type: lead + type };
  if (doc) described.doc = doc;
  if (depends) described.depends = true;
  return described;
}

/**
 * The doc comment of the declaration of one overload, read from its file's syntax: its words, then
 * its tags, as `@param value A promise.`. Nothing when the declaration can't be found.
 */
function* overloadDoc(kinds: Kinds, signature: Signature): Step<string | undefined> {
  const resolve = signature.declaration?.resolve;
  if (typeof resolve?.gen !== 'function') return undefined;
  const declaration = yield* resolve.gen();
  if (!declaration) return undefined;
  const docs = declaration.jsDoc ?? [];
  const comment = docs
    .map((doc) => kinds.commentText(doc.comment)?.trim() ?? '')
    .filter(Boolean)
    .join('\n');
  const tags = docs.flatMap((doc) =>
    (doc.tags ?? []).map((tag) => {
      const words = [`@${tag.tagName.text}`, tag.name?.text ?? '', kinds.commentText(tag.comment)?.trim() ?? ''];
      return words.filter(Boolean).join(' ');
    }),
  );
  return [comment, tags.join('\n')].filter(Boolean).join('\n\n');
}
