import { fileMarkdown, type ExpandContext } from '../markdown/expand.ts';
import { mdText, text, type MdNode } from '../markdown/nodes.ts';
import { markdownBlocks } from '../markdown/snippet.ts';

/*
 * Small parts of API pages that every reader writes the same way. Text from an API file is
 * untrusted: names and summaries go in text nodes, which are escaped like any text, and
 * descriptions are Markdown read by `fileMarkdown`, which shows any HTML as text, keeps only web,
 * relative and `#` links, and makes headings bold paragraphs, out of the table of contents.
 */

/** Text from a file in one line: each run of spaces and line breaks made one space. */
export const oneLine = (value: string): string => value.replace(/\s+/g, ' ').trim();

/**
 * Text that can be a page's lead under its title, and its description in `llms.txt`: one plain
 * paragraph with no links, code, emphasis or HTML. Anything richer is shown in the page instead.
 */
export function plainLine(markdown: string | undefined): string | undefined {
  if (!markdown?.trim() || /[<>&\\`*_[\]|]/.test(markdown)) return undefined;
  const blocks = markdownBlocks(markdown);
  const [only] = blocks;
  if (blocks.length !== 1 || only?.type !== 'paragraph') return undefined;
  if (!(only.children ?? []).every((child) => child.type === 'text' || child.type === 'break')) return undefined;
  return mdText(only) || undefined;
}

/** A description from an API file, as untrusted Markdown blocks; none when it is empty. `file` names the file in warnings. */
export function descriptionBlocks(markdown: string | undefined, context: ExpandContext, file: string): MdNode[] {
  return markdown?.trim() ? fileMarkdown(markdown, context, file) : [];
}

/** A list without space between its items, each item being blocks. */
export function list(items: MdNode[][]): MdNode {
  return { type: 'list', ordered: false, spread: false, children: items.map((children) => ({ type: 'listItem', spread: false, children })) };
}

/** `a`, `b` and `c`, as inline nodes, with `last` before the last one. */
export function joined(nodes: MdNode[], last = ' and '): MdNode[] {
  return nodes.flatMap((node, i) => (i === 0 ? [node] : [text(i === nodes.length - 1 ? last : ', '), node]));
}
