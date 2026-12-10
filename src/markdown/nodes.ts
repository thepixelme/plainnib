import type { SchemaFieldFacts } from '../schema/view.ts';

/**
 * The few fields of remark's (mdast) and rehype's (hast) syntax trees that we use.
 * Kept here so the package needs no extra type packages.
 */

export interface Position {
  start: { offset?: number; line?: number; column?: number };
  end: { offset?: number; line?: number; column?: number };
}

export interface MdNode {
  type: string;
  children?: MdNode[];
  value?: string;
  url?: string;
  title?: string | null;
  alt?: string | null;
  /** A reference's or definition's name, as remark reads it, such as `logo` in `![alt][logo]`. */
  identifier?: string;
  depth?: number;
  lang?: string | null;
  /** What follows the language on a code fence's first line. */
  meta?: string | null;
  ordered?: boolean;
  spread?: boolean;
  /** The tag name of an MDX element; `null` for a fragment (`<>`). */
  name?: string | null;
  attributes?: MdxAttribute[];
  position?: Position;
  data?: NodeData;
}

export interface NodeData {
  hName?: string;
  hProperties?: Record<string, unknown>;
  /** MDX: the parsed JavaScript of an expression (`{…}`), never run. */
  estree?: { body: EsNode[] };
  /** The link as the Markdown copy writes it. */
  copyUrl?: string;
  /** The file of the content folder a link points to, when it is one; for an image, the file its size is read from. */
  asset?: string;
  /** MDX elements: attribute values for the page and for the Markdown copy. */
  props?: Props;
  copyProps?: Props;
  /** A GitHub alert (`> [!NOTE]`), turned into a callout. */
  alert?: { type: CalloutType; label: string };
  /** A code block, read: its code as shown, its title and its marks. */
  code?: CodeBlock;
  /** A `ts2js` code block, which becomes TypeScript and JavaScript tabs once TypeScript has started (see `src/markdown/ts2js.ts`). */
  ts2js?: Ts2jsBlock;
  /** A `twoslash` code block, which TypeScript checks for its hover info once it has started (see `src/markdown/hover.ts`). */
  twoslash?: Ts2jsBlock;
  /** A tab set made from code blocks rather than written as `<Tabs>`. */
  codeTabs?: boolean;
  /**
   * A `<Tab>`'s place among its group's tabs as written, `<show>`s or not, so `items` and
   * `defaultIndex` keep pointing at the same tabs when some are hidden.
   */
  tabIndex?: number;
  /** A link that would run code (`javascript:`), so it is left out. */
  refused?: boolean;
  /** A field of a `<TypeTable>`; its description is the node's children. */
  typeField?: TypeField;
  /** An `<AutoTypeTable>`, whose fields TypeScript reads once it has started (see `src/markdown/auto-type-table.ts`). */
  autoTypeTable?: AutoTypeTableRequest;
  /** The parts of a JSON Schema view (see `src/schema/view.ts`). */
  schemaView?: { label?: string };
  schemaField?: SchemaFieldFacts;
  schemaFact?: { label: string };
  schemaChoice?: { label: string };
  /**
   * An element (`el`) made before the Markdown copy is written: the copy shows these nodes in its
   * place. Without it, the copy shows the element's children. Links in it aren't resolved, so a
   * copy holds only plain words.
   */
  copy?: MdNode[];
  /** A heading a component made (see `src/markdown/expand.ts`). Its id moves past ids set by hand instead of clashing. */
  made?: boolean;
  /** For a heading a component made: the words its id is made from, in place of its text, such as an operation's `operationId`. */
  idText?: string;
  /** A heading that is only in the Markdown copy, such as "Parameters" under an operation: it starts no search section of its own. */
  quiet?: boolean;
  /** The "Try it" panel's place: a page that has one loads the panel's script and styles. */
  tryIt?: boolean;
  /** A heading's id, set by hand with `[#id]` at its end (see `src/markdown/headings.ts`). */
  headingId?: string;
  /** `[!toc]` at a heading's end keeps it out of the table of contents; `[toc]` puts it only there. */
  tocMark?: 'hide' | 'only';
  /** For `<InlineTOC>`: the page's table of contents, set once every heading has its id. */
  tocEntries?: TocHeading[];
  /** Left out of search, such as the Markdown form of an inline table of contents. */
  notSearched?: boolean;
  /** An `<include>`'s place, before the file is read (see `src/markdown/include.ts`). */
  include?: IncludeRequest;
  /** For raw HTML from a file another page includes: the HTML with its links in the Markdown copy's form. */
  copyValue?: string;
  /** For a code file a page includes: where its words (`meta`) are written, which is the `<include>` tag. */
  wordsAt?: string;
  /** Math (`lgMath` and `lgInlineMath` nodes, see `src/markdown/math-syntax.ts`), and the HTML each is drawn as. */
  math?: MathFacts;
}

/** How a piece of math is written and drawn. Its TeX is the node's `value`. */
export interface MathFacts {
  /** Drawn as a block: `$$`, a block of lines, or a `math` code block. */
  display: boolean;
  /** How many dollar signs it is written with, at each end or on each fence line. */
  dollars: number;
  /** A block written in a paragraph of its own, `$$x$$`, rather than on lines of its own. */
  inline?: boolean;
  /** A block with no closing line, which runs to the end of what holds it. */
  unclosed?: boolean;
}

/** An `<include>` as written: the path, its attributes, and where it is. */
export interface IncludeRequest {
  /** The path between the tags, with any `#section` or `#region` part. */
  path: string;
  props: Props;
  /** Where the tag is written, as `file:line` or `file:line:column`, for messages. */
  at: string;
}

/** A heading listed in the table of contents. */
export interface TocHeading {
  depth: number;
  id: string;
  /** Its words, with any math as its TeX. */
  text: string;
  /** With math drawn in it, its words as HTML, with the math drawn. */
  html?: string;
}

/** A field of a `<TypeTable>`, apart from its description. */
export interface TypeField {
  name: string;
  type: string;
  /** Shown as written when it is text, and as JSON otherwise. */
  default?: string;
  required: boolean;
  deprecated: boolean;
}

/** An `<AutoTypeTable>` as written: the file and the type it names, and where it is. */
export interface AutoTypeTableRequest {
  /** The file, as written: relative to `from`. */
  path: string;
  /** The type's name, as the file exports it. */
  name: string;
  /** The file the tag is written in, relative to the content folder: the page, or a file it includes. */
  from: string;
  /** Where the tag is written, as `file:line:column`, for messages. */
  at: string;
}

/** What `[!code …]` marks asked for on one line. */
export interface LineMarks {
  highlight?: boolean;
  add?: boolean;
  remove?: boolean;
  focus?: boolean;
  /** Words marked in the line. */
  words?: string[];
}

/** A code block as shown: the code with its marks taken out, and what the fence and the marks asked for. */
export interface CodeBlock {
  lang: string;
  code: string;
  title?: string;
  /** The number of the first line, when the lines are numbered. */
  lineNumbers?: number;
  /** The marks on each line; the first line is 0. Lines without marks may be missing. */
  lines: LineMarks[];
  /** For a `twoslash` block, what TypeScript says about its code. */
  hover?: HoverFacts;
}

/**
 * What TypeScript says about a `twoslash` code block's code as shown (see `src/markdown/hover.ts`).
 * Lines count from 0, and columns count UTF-16 code units from the start of the line.
 */
export interface HoverFacts {
  /** The names that have hover info: where each is, and what its popup says. */
  names: HoverName[];
  /** The errors the block expects: where each is underlined, and its message, shown under its line. */
  errors: HoverError[];
  /** What each `// ^?` asks: the line, its caret's column, and TypeScript's answer, shown under the line. */
  queries: HoverQuery[];
  /** The page's words for screen readers, said before a box under a line: "Type" and "Error". */
  labels: { type: string; error: string };
}

export interface HoverName {
  line: number;
  start: number;
  end: number;
  /** Its popup's id, unique in the page. */
  id: string;
  /** What it is, as TypeScript writes types: `const greeting: "hi"`. */
  type: string;
  /** Its doc comment, and its tags as `@name text` lines, if it has any. */
  doc?: string;
}

export interface HoverError {
  line: number;
  /** Where it is underlined in the line. */
  start: number;
  end: number;
  /** Its number, as in `TS2322`. */
  code: number;
  text: string;
}

export interface HoverQuery {
  line: number;
  /** Where the caret points in the line. */
  column: number;
  text: string;
}

/** Where a `ts2js` or `twoslash` code block is written, for messages about it. */
export interface Ts2jsBlock {
  /** Where its words are written, as `file:line`: its fence, or for an included file, the `<include>` tag. */
  where: string;
  /** The file its code is in, and the line its code starts on, counted from 1. */
  file: string;
  firstLine: number;
  /** For each line of its code as shown, the line it is in the code as written, counted from 0: lines that hold only marks are taken out. */
  sourceLines: number[];
}

export type CalloutType = 'info' | 'idea' | 'warn' | 'error' | 'success';
/** Plain data, as JSON has it: what an attribute written as `{…}` may hold. */
export type DataValue = string | number | boolean | null | DataValue[] | { [key: string]: DataValue };
export type PropValue = DataValue;
export type Props = Record<string, PropValue>;

export interface MdxAttribute {
  type: string;
  name?: string;
  value?: string | null | { type: string; value: string; data?: NodeData };
  position?: Position;
}

/** The few fields of the JavaScript syntax tree that attribute values can use. */
export interface EsNode {
  type: string;
  /** A literal's value; a property's value is an `EsNode`. */
  value?: unknown;
  expression?: EsNode;
  elements?: (EsNode | null)[];
  expressions?: EsNode[];
  quasis?: { value: { cooked?: string | null } }[];
  properties?: EsNode[];
  key?: EsNode;
  name?: string;
  computed?: boolean;
  shorthand?: boolean;
  method?: boolean;
  kind?: string;
  operator?: string;
  argument?: EsNode;
  /** The sides of `a === b`, `a && b` and the like. */
  left?: EsNode;
  right?: EsNode;
  /** `object.property`. */
  object?: EsNode;
  property?: EsNode;
  regex?: unknown;
  bigint?: string;
  /** Lines count from 1 and columns from 0, from the top of the page's body. */
  loc?: { start: { line: number; column: number } };
  /** Where the node starts and ends in the page's body, as offsets. */
  start?: number;
  end?: number;
}

export interface HastNode {
  type: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
  value?: string;
}

/** A node that remark-rehype turns into the HTML element named in `hName`. */
export function el(tag: string, properties: Record<string, unknown>, children: MdNode[] = [], from?: MdNode): MdNode {
  return { type: 'lgElement', data: { hName: tag, hProperties: properties }, children, position: from?.position };
}
export const text = (value: string): MdNode => ({ type: 'text', value });
export const paragraph = (children: MdNode[]): MdNode => ({ type: 'paragraph', children });
export const strong = (value: string): MdNode => ({ type: 'strong', children: [text(value)] });
export const inlineCode = (value: string): MdNode => ({ type: 'inlineCode', value });

/** Calls `visit` on every node, parents before children. Return `false` to skip a node's children. */
export function walk<T extends { children?: T[] }>(node: T, visit: (node: T, parent?: T) => boolean | void): void {
  const go = (current: T, parent?: T) => {
    if (visit(current, parent) === false) return;
    for (const child of current.children ?? []) go(child, current);
  };
  go(node);
}

const BLOCKS = new Set(['paragraph', 'heading', 'code', 'blockquote', 'list', 'listItem', 'table', 'tableRow', 'html', 'lgMath']);

/**
 * The plain text of a Markdown node: what a reader sees, with blocks separated by spaces. Math is
 * left out, as search leaves it out, or with `withMath`, is its TeX.
 */
export function mdText(node: MdNode, withMath = false): string {
  if (node.type === 'text' || node.type === 'inlineCode' || node.type === 'code') return node.value ?? '';
  if (node.type === 'lgInlineMath' || node.type === 'lgMath') return withMath ? (node.value ?? '') : '';
  if (node.type === 'image') return node.alt ?? '';
  if (node.type === 'html') return '';
  if (node.type === 'break') return ' ';
  const parts = (node.children ?? []).map((child) => {
    const text = mdText(child, withMath);
    return BLOCKS.has(child.type) || child.type === 'tableCell' ? ` ${text} ` : text;
  });
  return parts.join('').replace(/\s+/g, ' ').trim();
}
