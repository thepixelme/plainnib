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
  /** MDX elements: attribute values for the page and for the Markdown copy. */
  props?: Props;
  copyProps?: Props;
  /** A GitHub alert (`> [!NOTE]`), turned into a callout. */
  alert?: { type: CalloutType; label: string };
  /** A code block, read: its code as shown, its title and its marks. */
  code?: CodeBlock;
  /** A tab set made from code blocks rather than written as `<Tabs>`. */
  codeTabs?: boolean;
  /** A link that would run code (`javascript:`), so it is left out. */
  refused?: boolean;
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
}

export type CalloutType = 'info' | 'idea' | 'warn' | 'error' | 'success';
export type PropValue = string | number | boolean | string[];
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
  value?: unknown;
  expression?: EsNode;
  elements?: (EsNode | null)[];
  expressions?: EsNode[];
  quasis?: { value: { cooked?: string | null } }[];
}

export interface HastNode {
  type: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
  value?: string;
}

/** Calls `visit` on every node, parents before children. Return `false` to skip a node's children. */
export function walk<T extends { children?: T[] }>(node: T, visit: (node: T, parent?: T) => boolean | void): void {
  const go = (current: T, parent?: T) => {
    if (visit(current, parent) === false) return;
    for (const child of current.children ?? []) go(child, current);
  };
  go(node);
}

const BLOCKS = new Set(['paragraph', 'heading', 'code', 'blockquote', 'list', 'listItem', 'table', 'tableRow', 'html']);

/** The plain text of a Markdown node: what a reader sees, with blocks separated by spaces. */
export function mdText(node: MdNode): string {
  if (node.type === 'text' || node.type === 'inlineCode' || node.type === 'code') return node.value ?? '';
  if (node.type === 'image') return node.alt ?? '';
  if (node.type === 'html') return '';
  if (node.type === 'break') return ' ';
  const parts = (node.children ?? []).map((child) => {
    const text = mdText(child);
    return BLOCKS.has(child.type) || child.type === 'tableCell' ? ` ${text} ` : text;
  });
  return parts.join('').replace(/\s+/g, ' ').trim();
}
