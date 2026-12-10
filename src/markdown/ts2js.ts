import type { Text } from '../theme/text.ts';
import { codeNode, tabSet, TS2JS_LANGUAGES } from './code.ts';
import { walk, type CodeBlock, type MdNode, type Ts2jsBlock } from './nodes.ts';
import { overLimit, type TsDiagnostic, type TsTranspileOutput, type TypeScript, type TypeScriptService } from './typescript.ts';

/*
 * JavaScript tabs: a ```` ```ts ts2js ```` or ```` ```tsx ts2js ```` code block becomes two tabs,
 * the TypeScript as written and the JavaScript TypeScript writes from it, with JSX kept as it is.
 * Every such set is in one tab group, so a reader who picks JavaScript sees JavaScript on every page.
 *
 * src/markdown/code.ts reads the block as any other, its words and its marks, and notes it. Once
 * the page's tree is read, TypeScript is started (src/markdown/typescript.ts), and each noted block
 * becomes its tabs. The TypeScript tab is the block as it would be without `ts2js`. The JavaScript
 * tab has the same line numbers, and its title with the extension changed, `app.tsx` to `app.jsx`,
 * but no marks, which belong to the TypeScript's lines. A block TypeScript can't read, or one larger
 * than TypeScript is given (see `overLimit`), keeps only its TypeScript, with a warning.
 *
 * The idea and the word `ts2js` come from Fumadocs (MIT). The code is ours, and the JavaScript is
 * TypeScript's own, from `transpileModule`.
 */

/** Every set of JavaScript tabs is in this group, so the reader's choice holds across the site. */
export const TS2JS_GROUP = 'ts2js';

const FEATURE = 'Writing JavaScript from TypeScript';

/**
 * A comment put on each blank line of the TypeScript, so TypeScript keeps the line's place in the
 * JavaScript, where it would leave the line out. It isn't a comment TypeScript reads, as
 * `// @ts-ignore` is.
 */
const BLANK = '//plainnib-blank-line';

export interface JavaScriptTabsOptions {
  /** Starts TypeScript. */
  typescript?: TypeScriptService;
  warn: (message: string) => void;
  /** The page's strings, for the tabs' labels. */
  strings: Text;
}

/**
 * Turns each `ts2js` block in a page's tree into TypeScript and JavaScript tabs, starting
 * TypeScript for the first. Returns how many became tabs.
 */
export async function javascriptTabs(tree: MdNode, options: JavaScriptTabsOptions): Promise<number> {
  const blocks: MdNode[] = [];
  walk(tree, (node) => {
    if (node.type === 'code' && node.data?.ts2js) blocks.push(node);
  });
  const first = blocks[0];
  if (!first) return 0;
  const reason = `${first.data?.ts2js?.where} has a \`${first.lang} ts2js\` block`;
  if (!options.typescript) throw new Error(`${FEATURE} needs TypeScript, because ${reason}, but nothing was given to start it.`);
  const typescript = await options.typescript.start({ feature: FEATURE, reason });
  let made = 0;
  for (const node of blocks) {
    const facts = node.data?.ts2js as Ts2jsBlock;
    const block = node.data?.code as CodeBlock;
    if (node.data) delete node.data.ts2js;
    const lang = TS2JS_LANGUAGES[block.lang.toLowerCase()] ?? 'js';
    const over = overLimit(block.code);
    if (over) {
      const at = facts.firstLine + (facts.sourceLines[Math.min(over.line, facts.sourceLines.length - 1)] ?? 0);
      options.warn(`${facts.file}:${at}: this ts2js block ${over.reason}, so it is shown as TypeScript only.`);
      continue;
    }
    let written: { code: string } | { problem: TsDiagnostic };
    try {
      written = writeJavaScript(typescript, block.code, lang === 'jsx');
    } catch (error) {
      // The process has stopped, so it is closed, and the next build starts another.
      options.typescript.close();
      throw new Error(`${facts.where}: TypeScript stopped while writing JavaScript from the ts2js block: ${(error as Error).message}`);
    }
    if ('problem' in written) {
      const line = written.problem.startPosition?.line ?? 0;
      const at = facts.firstLine + (facts.sourceLines[Math.min(line, facts.sourceLines.length - 1)] ?? 0);
      const text = written.problem.text.trim().replace(/\.$/, '');
      options.warn(`${facts.file}:${at}: TypeScript can't read the code of this ts2js block: ${text}. It is shown as TypeScript only.`);
      continue;
    }
    // Types alone give no JavaScript.
    if (written.code === '') {
      options.warn(`${facts.where}: TypeScript writes no JavaScript from this ts2js block, as it holds only types, so it is shown as TypeScript only.`);
      continue;
    }
    const javascript: CodeBlock = { lang, code: written.code, lines: [] };
    if (block.title !== undefined) javascript.title = javascriptName(block.title);
    if (block.lineNumbers !== undefined) javascript.lineNumbers = block.lineNumbers;
    const set = tabSet(
      [
        { label: options.strings['code.typescript'], node: codeNode(block, node.position) },
        { label: options.strings['code.javascript'], node: codeNode(javascript, node.position) },
      ],
      TS2JS_GROUP,
      node.position,
    );
    // The block becomes its tabs where it is, so what holds it, such as a `.md` page's list of code
    // blocks for its Markdown copy, holds the tabs.
    for (const key of Object.keys(node)) delete (node as unknown as Record<string, unknown>)[key];
    Object.assign(node, set);
    made++;
  }
  return made;
}

/** A file's name with a TypeScript extension made JavaScript's: `app.tsx` becomes `app.jsx`. Other titles stay. */
function javascriptName(title: string): string {
  return title.replace(/\.([mc]?)ts(x?)$/, (_, kind: string, jsx: string) => `.${kind}js${jsx}`);
}

/**
 * The JavaScript TypeScript writes from a block, for today's JavaScript as modules, with JSX kept.
 * Types and `import type` are taken out, and an `enum` becomes the code TypeScript writes for it. A
 * block with a syntax error gives the first.
 */
function writeJavaScript(typescript: TypeScript, code: string, jsx: boolean): { code: string } | { problem: TsDiagnostic } {
  const { ts, api } = typescript;
  const transpile = (input: string) =>
    api.transpileModule(input, {
      fileName: jsx ? 'block.tsx' : 'block.ts',
      reportDiagnostics: true,
      compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.Preserve, newLine: ts.NewLineKind.LF },
    });
  const isError = (output: TsTranspileOutput) => output.diagnostics?.find((diagnostic) => diagnostic.category === ts.DiagnosticCategory.Error);
  const plain = transpile(code);
  const problem = isError(plain);
  if (problem) return { problem };
  let javascript = keepBlankLines(code, plain.outputText, (marked) => {
    const output = transpile(marked);
    return isError(output) ? undefined : output.outputText;
  });
  // TypeScript starts code without imports or exports with "use strict", which the block didn't ask
  // for unless it starts with it itself.
  if (!USE_STRICT.test(code)) javascript = javascript.replace(/^"use strict";\n/, '');
  javascript = javascript.replace(/^\n+/, '').replace(/\n+$/, '');
  // TypeScript ends a module whose imports and exports were all types with `export {};`, to keep it a
  // module, which the block didn't write unless it has one of its own.
  if (!OWN_EXPORT.test(code)) javascript = javascript.replace(/(?:^|\n)export \{\};$/, '');
  return { code: javascript.replace(/\n+$/, '') };
}

/**
 * Code that starts with the "use strict" directive, after any comments. Each comment is matched
 * whole, to the end of its line or its `*\/`, so words in a comment are never the directive.
 */
const USE_STRICT = /^(?:\s|\/\/[^\n]*(?:\n|$)|\/\*(?:[^*]|\*(?!\/))*\*\/)*(["'])use strict\1/;
/** An `export {}` of the code's own. */
const OWN_EXPORT = /\bexport\s*\{\s*\}/;

/**
 * The JavaScript with the blank lines the TypeScript has between its lines, which TypeScript leaves
 * out. Each blank line is written as a comment, `BLANK`, which TypeScript keeps on a line of its
 * own, and the comments are made blank lines again. Every line of code is taken from `plain`, the
 * JavaScript written without the comments, so only blank lines are added, and only between lines
 * TypeScript writes there too. If the comments move code onto other lines, as one between a call's
 * arguments does, `plain` is used as it is.
 */
function keepBlankLines(code: string, plain: string, transpile: (code: string) => string | undefined): string {
  const lines = code.replace(/^\s*\n/, '').trimEnd().split('\n');
  const blank = (line: string) => line.trim() === '';
  // Blank lines among the comments above the first line of code stay as they are: TypeScript keeps
  // a comment that a blank line sets apart from the code, such as a file's header, even when the
  // code after it is taken out, and a comment in the blank line's place would join them.
  const first = lines.findIndex((line) => !blank(line) && !/^\s*(?:\/\/|\/\*|\*)/.test(line));
  const marks = (line: string, index: number) => first !== -1 && index > first && blank(line);
  if (!lines.some(marks) || code.includes(BLANK)) return plain;
  const marked = transpile(lines.map((line, index) => (marks(line, index) ? BLANK : line)).join('\n'));
  if (marked === undefined) return plain;
  const theirs = plain.replace(/\n$/, '').split('\n');
  const kept: string[] = [];
  let at = 0;
  for (const line of marked.replace(/\n$/, '').split('\n')) {
    if (line.trim() === BLANK) {
      // A blank line TypeScript keeps too, inside a template string or JSX's text, is the same line.
      if (theirs[at] === '') at++;
      kept.push('');
    } else if (line === theirs[at]) {
      kept.push(line);
      at++;
    } else {
      return plain;
    }
  }
  return at === theirs.length ? kept.join('\n') : plain;
}
