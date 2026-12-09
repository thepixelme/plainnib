/**
 * The few fields of remark's (mdast) and rehype's (hast) syntax trees that we use.
 * Kept here so the package needs no extra type packages.
 */

export interface Position {
  start: { offset?: number };
  end: { offset?: number };
}

export interface MdNode {
  type: string;
  children?: MdNode[];
  value?: string;
  url?: string;
  alt?: string | null;
  depth?: number;
  lang?: string | null;
  position?: Position;
  data?: { hProperties?: Record<string, unknown> };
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
