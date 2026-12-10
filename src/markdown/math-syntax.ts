import type { MdNode } from './nodes.ts';

/*
 * Math in Markdown, read when the `math` setting is on:
 *
 *   Inline $E = mc^2$, and $$x^2$$ drawn as a block.
 *
 *   $$
 *   \int_0^1 x^2 \, dx
 *   $$
 *
 *   ```math
 *   a^2 + b^2 = c^2
 *   ```
 *
 * The syntax follows remark-math, which Fumadocs uses, so pages can move between the two. The
 * reader is our own: an extension for micromark, the reader under remark, written from its
 * documented extension points, and the few types it needs are described here. `math` code blocks
 * stay code blocks here; `src/markdown/math.ts` draws them.
 *
 * What it reads:
 * - `$…$` is math in the line. A `$` followed by a space or a line's end doesn't open it, and a
 *   closing `$` must follow something other than a space and come before something other than a
 *   digit, so "$5 and $10" stays text.
 * - `$$…$$` in a paragraph is math drawn as a block; a paragraph holding only that becomes one.
 * - A line of two or more `$` opens a block, closed by a line of at least as many. Unclosed, it
 *   runs to the end of the quote, list item or page it is in, as a code fence does.
 * - `\$` is a dollar sign. Code spans and code blocks are read first, and inside math nothing else
 *   is read, so `{`, `<`, `*` and `_` are only TeX, in `.md` and `.mdx` pages alike.
 *
 * Every part runs in time that grows in step with the page: a run of dollars is looked at once,
 * and once an opener finds no closer before the end of its paragraph, later openers in that
 * paragraph don't look again.
 */

// ---- The few parts of micromark used, described here ---------------------------------------------

/** A character, as micromark passes it: its code, a negative number for tabs and line endings, or `null` at the end. */
type Code = number | null;
type State = (code: Code) => State | undefined;
interface Point {
  line: number;
  offset: number;
}
interface Token {
  type: string;
  start: Point;
  end: Point;
}
interface Effects {
  enter(type: string): Token;
  exit(type: string): Token;
  consume(code: Code): void;
  attempt(construct: Construct, ok: State, nok?: State): State;
  check(construct: Construct, ok: State, nok?: State): State;
}
interface TokenizeContext {
  events: [string, Token, unknown][];
  parser: { lazy: Record<number, boolean> };
  now(): Point;
}
interface Construct {
  name?: string;
  tokenize(this: TokenizeContext, effects: Effects, ok: State, nok: State): State;
  previous?(this: TokenizeContext, code: Code): boolean;
  concrete?: boolean;
  partial?: boolean;
}
/** What remark hands the handlers that turn tokens into nodes. */
interface CompileContext {
  stack: MdNode[];
  enter(node: MdNode, token: Token): void;
  exit(token: Token): void;
  sliceSerialize(token: Token): string;
}
type Handle = (this: CompileContext, token: Token) => void;

const DOLLAR = 36;
const BACKSLASH = 92;
const isLineEnding = (code: Code) => code !== null && code < -2;
/** A space or a tab; micromark writes a tab as -2, then -1 for each column it fills. */
const isSpace = (code: Code) => code === -2 || code === -1 || code === 32;
const isDigit = (code: Code) => code !== null && code >= 48 && code <= 57;

// ---- Inline: $…$ and $$…$$ ------------------------------------------------------------------------

/**
 * Where an opener found no closer: from its place to the end of its paragraph, for each number of
 * dollars, in each document read. Openers in between find none either, so they don't look.
 */
const misses = new WeakMap<object, Map<number, { from: number; to: number }>>();

const mathText: Construct = {
  name: 'lgMathText',
  // Not inside a run of dollars, which was looked at as a whole; a run can follow an escaped `\$`.
  previous(code) {
    return code !== DOLLAR || this.events.at(-1)?.[1].type === 'characterEscape';
  },
  tokenize(effects, ok, nok) {
    const self = this;
    let size = 0;
    let from = 0;
    /** Whether the last character inside was a space or a line's end, after which a single `$` doesn't close. */
    let afterSpace = false;
    /** Whether anything but spaces is inside. */
    let content = false;
    const closing: Construct = { partial: true, tokenize: tokenizeClosing };
    return start;

    function start(code: Code): State | undefined {
      from = self.now().offset;
      effects.enter('lgMathText');
      effects.enter('lgMathTextSequence');
      return opening(code);
    }
    function opening(code: Code): State | undefined {
      if (code === DOLLAR) {
        size++;
        effects.consume(code);
        return opening;
      }
      if (size > 2 || code === null || (size === 1 && (isSpace(code) || isLineEnding(code)))) return nok(code);
      const miss = misses.get(self.parser)?.get(size);
      if (miss && miss.from < from && from < miss.to) return nok(code);
      effects.exit('lgMathTextSequence');
      return inside(code);
    }
    function inside(code: Code): State | undefined {
      if (code === null) {
        // No closer before the end of the paragraph.
        let mine = misses.get(self.parser);
        if (!mine) misses.set(self.parser, (mine = new Map()));
        mine.set(size, { from, to: self.now().offset });
        return nok(code);
      }
      if (isLineEnding(code)) {
        effects.enter('lgMathLineEnding');
        effects.consume(code);
        effects.exit('lgMathLineEnding');
        afterSpace = true;
        return inside;
      }
      if (code === DOLLAR) {
        if (size === 1 && afterSpace) return dollarsAsTex(code);
        // `$$ $$` holds nothing to draw, so it isn't math.
        if (!content) return nok(code);
        return effects.attempt(closing, close, dollarsAsTex)(code);
      }
      effects.enter('lgMathTextData');
      return data(code);
    }
    function data(code: Code): State | undefined {
      if (code === null || code === DOLLAR || isLineEnding(code)) {
        effects.exit('lgMathTextData');
        return inside(code);
      }
      afterSpace = isSpace(code);
      content ||= !afterSpace;
      effects.consume(code);
      return code === BACKSLASH ? escaped : data;
    }
    /** After a backslash: `\$` and `\\` are TeX's own, and end nothing. */
    function escaped(code: Code): State | undefined {
      if (code !== DOLLAR && code !== BACKSLASH) return data(code);
      effects.consume(code);
      return data;
    }
    /** A run of dollars that doesn't close, read as part of the TeX. */
    function dollarsAsTex(code: Code): State | undefined {
      effects.enter('lgMathTextData');
      return dollars(code);
    }
    function dollars(code: Code): State | undefined {
      if (code === DOLLAR) {
        effects.consume(code);
        return dollars;
      }
      afterSpace = false;
      content = true;
      effects.exit('lgMathTextData');
      return inside(code);
    }
    function close(code: Code): State | undefined {
      effects.exit('lgMathText');
      return ok(code);
    }

    /** As many dollars as opened, and for a single one, no digit after it. */
    function tokenizeClosing(this: TokenizeContext, effects: Effects, ok: State, nok: State): State {
      let length = 0;
      return (code) => {
        effects.enter('lgMathTextSequence');
        return sequence(code);
      };
      function sequence(code: Code): State | undefined {
        if (code === DOLLAR) {
          length++;
          effects.consume(code);
          return sequence;
        }
        if (length !== size || (size === 1 && isDigit(code))) return nok(code);
        effects.exit('lgMathTextSequence');
        return ok(code);
      }
    }
  },
};

// ---- Blocks: lines of $$ ----------------------------------------------------------------------------

const mathFlow: Construct = {
  name: 'lgMathFlow',
  // Lines inside are TeX, never the start of a list or a quote.
  concrete: true,
  tokenize(effects, ok, nok) {
    const self = this;
    let size = 0;
    const nextLine: Construct = { partial: true, tokenize: tokenizeNextLine };
    const closing: Construct = { partial: true, tokenize: tokenizeClosing };
    return start;

    function start(code: Code): State | undefined {
      effects.enter('lgMathFlow');
      effects.enter('lgMathFlowFence');
      effects.enter('lgMathFlowSequence');
      return opening(code);
    }
    function opening(code: Code): State | undefined {
      if (code === DOLLAR) {
        size++;
        effects.consume(code);
        return opening;
      }
      if (size < 2) return nok(code);
      effects.exit('lgMathFlowSequence');
      return spaces(effects, code, openingEnd);
    }
    function openingEnd(code: Code): State | undefined {
      // Anything after the dollars makes it a paragraph, where `$$…$$` is read in the line.
      if (code !== null && !isLineEnding(code)) return nok(code);
      effects.exit('lgMathFlowFence');
      return lineEnd(code);
    }
    function lineEnd(code: Code): State | undefined {
      if (code === null) return after(code);
      // A line that only continues a quote or list lazily, without its `>`, ends the block.
      return effects.check(nextLine, lineStart, after)(code);
    }
    function lineStart(code: Code): State | undefined {
      effects.enter('lgMathLineEnding');
      effects.consume(code);
      effects.exit('lgMathLineEnding');
      return effects.attempt(closing, after, texStart);
    }
    function texStart(code: Code): State | undefined {
      if (code === null || isLineEnding(code)) return lineEnd(code);
      effects.enter('lgMathFlowValue');
      return tex(code);
    }
    function tex(code: Code): State | undefined {
      if (code === null || isLineEnding(code)) {
        effects.exit('lgMathFlowValue');
        return lineEnd(code);
      }
      effects.consume(code);
      return tex;
    }
    function after(code: Code): State | undefined {
      effects.exit('lgMathFlow');
      return ok(code);
    }
    function tokenizeNextLine(this: TokenizeContext, effects: Effects, ok: State, nok: State): State {
      const context = this;
      return (code) => {
        effects.enter('lineEnding');
        effects.consume(code);
        effects.exit('lineEnding');
        return (code) => (context.parser.lazy[context.now().line] ? nok(code) : ok(code));
      };
    }
    /** A line of at least as many dollars as opened, with only spaces around them. */
    function tokenizeClosing(this: TokenizeContext, effects: Effects, ok: State, nok: State): State {
      let length = 0;
      return (code) => spaces(effects, code, sequenceStart);
      function sequenceStart(code: Code): State | undefined {
        if (code !== DOLLAR) return nok(code);
        effects.enter('lgMathFlowFence');
        effects.enter('lgMathFlowSequence');
        return sequence(code);
      }
      function sequence(code: Code): State | undefined {
        if (code === DOLLAR) {
          length++;
          effects.consume(code);
          return sequence;
        }
        if (length < size) return nok(code);
        effects.exit('lgMathFlowSequence');
        return spaces(effects, code, (code) => {
          if (code !== null && !isLineEnding(code)) return nok(code);
          effects.exit('lgMathFlowFence');
          return ok(code);
        });
      }
    }
  },
};

/** Spaces and tabs, if any, then `next`. */
function spaces(effects: Effects, code: Code, next: State): State | undefined {
  if (!isSpace(code)) return next(code);
  effects.enter('whitespace');
  const more: State = (code) => {
    if (isSpace(code)) {
      effects.consume(code);
      return more;
    }
    effects.exit('whitespace');
    return next(code);
  };
  return more(code);
}

// ---- Nodes ---------------------------------------------------------------------------------------------

/** What is gathered while a math node is read: its lines, and its fences. */
interface Reading {
  lines: string[];
  line: string;
  /** Line endings seen; the first in a block ends its opening fence. */
  endings: number;
  fences: number;
}
const readings = new WeakMap<MdNode, Reading>();

function current(context: CompileContext): [MdNode, Reading] {
  const node = context.stack.at(-1) as MdNode;
  return [node, readings.get(node) as Reading];
}

const enter: Record<string, Handle> = {
  lgMathFlow(token) {
    const node: MdNode = { type: 'lgMath', value: '', data: { math: { display: true, dollars: 0 } } };
    readings.set(node, { lines: [], line: '', endings: 0, fences: 0 });
    this.enter(node, token);
  },
  lgMathText(token) {
    const node: MdNode = { type: 'lgInlineMath', value: '', data: { math: { display: false, dollars: 0 } } };
    readings.set(node, { lines: [], line: '', endings: 0, fences: 0 });
    this.enter(node, token);
  },
};

const exit: Record<string, Handle> = {
  lgMathFlowSequence(token) {
    const [node] = current(this);
    const math = node.data?.math;
    if (math && math.dollars === 0) math.dollars = token.end.offset - token.start.offset;
  },
  lgMathFlowFence() {
    current(this)[1].fences++;
  },
  lgMathFlowValue(token) {
    current(this)[1].line += this.sliceSerialize(token);
  },
  lgMathTextSequence(token) {
    const [node] = current(this);
    const math = node.data?.math;
    if (math) math.dollars = token.end.offset - token.start.offset;
    if (math && math.dollars === 2) math.display = true;
  },
  lgMathTextData(token) {
    current(this)[1].line += this.sliceSerialize(token);
  },
  lgMathLineEnding() {
    const [node, reading] = current(this);
    if (node.type === 'lgInlineMath') reading.line += '\n';
    else if (reading.endings++ > 0) {
      reading.lines.push(reading.line);
      reading.line = '';
    }
  },
  lgMathFlow(token) {
    const [node, reading] = current(this);
    const closed = reading.fences > 1;
    if (!closed) reading.lines.push(reading.line);
    node.value = reading.lines.join('\n').replace(/\n+$/, '');
    if (!closed && node.data?.math) node.data.math.unclosed = true;
    readings.delete(node);
    this.exit(token);
  },
  lgMathText(token) {
    const [node, reading] = current(this);
    // In an image's description, which becomes its alt text, math stays as written, dollar signs and all.
    node.value = inImageLabel(this.stack) ? this.sliceSerialize(token) : reading.line;
    readings.delete(node);
    this.exit(token);
  },
};

/**
 * Whether a node being read is inside an image's description: remark reads the description as a
 * `fragment` under the image, and makes the alt text from the fragment's text.
 */
function inImageLabel(stack: MdNode[]): boolean {
  return stack.some((node, i) => node.type === 'fragment' && stack[i - 1]?.type === 'image');
}

/**
 * In a table, `\|` is how a cell holds a `|`, and GFM takes the backslash away in code; inside
 * math too, so `$\|x\|$` in a cell is `|x|`. `\\` stays as it is: `\\|` would end the cell.
 */
function pipesInTables(tree: MdNode): void {
  const visit = (node: MdNode, inTable: boolean) => {
    if (inTable && node.type === 'lgInlineMath' && node.value) {
      node.value = node.value.replace(/\\[\\|]/g, (pair) => (pair === '\\|' ? '|' : pair));
    }
    for (const child of node.children ?? []) visit(child, inTable || node.type === 'tableCell');
  };
  visit(tree, false);
}

/** A paragraph holding only `$$…$$` becomes a block, written in the line. */
function blocksFromParagraphs(tree: MdNode): void {
  const visit = (parent: MdNode) => {
    parent.children = parent.children?.map((node) => {
      const only = node.type === 'paragraph' && node.children?.length === 1 ? node.children[0] : undefined;
      if (only?.type === 'lgInlineMath' && only.data?.math?.display) {
        return { type: 'lgMath', value: only.value, position: node.position, data: { math: { display: true, dollars: 2, inline: true } } };
      }
      visit(node);
      return node;
    });
  };
  visit(tree);
}

/**
 * The plugin for unified: `unified().use(remarkParse).use(mathSyntax)`. Math in the line becomes
 * `lgInlineMath` nodes, and blocks `lgMath` nodes, each holding its TeX as `value`.
 */
export function mathSyntax(this: unknown): void {
  const data = (this as { data(): Record<string, unknown[] | undefined> }).data();
  (data.micromarkExtensions ??= []).push({ text: { [DOLLAR]: mathText }, flow: { [DOLLAR]: mathFlow } });
  (data.fromMarkdownExtensions ??= []).push({ enter, exit, transforms: [pipesInTables, blocksFromParagraphs] });
}

/**
 * Writes math back as it was written, for an `.mdx` page's Markdown copy. In a table, a `|` is
 * written `\|`, as the cell is read.
 */
export const mathToMarkdown: Record<string, (node: MdNode, parent?: unknown, state?: { stack: string[] }) => string> = {
  lgInlineMath(node, _parent, state) {
    const dollars = '$'.repeat(node.data?.math?.dollars || 1);
    const tex = state?.stack.includes('tableCell') ? (node.value ?? '').replaceAll('|', '\\|') : (node.value ?? '');
    return `${dollars}${tex}${dollars}`;
  },
  lgMath(node) {
    const math = node.data?.math;
    if (math?.inline) return `$$${node.value ?? ''}$$`;
    const fence = '$'.repeat(Math.max(2, math?.dollars ?? 2));
    return `${fence}\n${node.value ?? ''}\n${fence}`;
  },
};

/** Math as text, the TeX between its dollars, for HTML that the Markdown copy keeps. */
export function mathAsText(node: MdNode): string {
  const write = mathToMarkdown[node.type];
  return write ? write(node) : (node.value ?? '');
}
