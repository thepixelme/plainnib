import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import { unified } from 'unified';
import { MAX_NESTING } from '../limits.ts';
import { isScriptUrl } from '../util.ts';
import { paragraph, text, walk, type MdNode, type Position } from './nodes.ts';

/*
 * Short pieces of Markdown that sit inside a component, such as a type table's descriptions and a
 * JSON Schema's. They become blocks of the page's own tree before it is read, so their links,
 * code blocks and alerts are handled like the rest of the page.
 */

const parser = unified().use(remarkParse).use(remarkGfm);

export interface SnippetOptions {
  /**
   * For text from a file rather than the page, such as a JSON Schema: any HTML is shown as text,
   * and only links to web pages (`http`, `https`), relative paths and `#` anchors are kept.
   */
  untrusted?: boolean;
  /** Where the text is written. Every node gets it, so messages about a link point there. */
  position?: Position;
  /** Hears that the text is nested too deeply to read as Markdown, such as a quote in a quote thousands deep, so it is shown as plain text. */
  tooDeep?: () => void;
}

/**
 * Reads a piece of Markdown into blocks. Headings become bold paragraphs, so they stay out of the
 * table of contents. Text nested more than `MAX_NESTING` levels deep becomes one paragraph of plain text.
 */
export function markdownBlocks(source: string, options: SnippetOptions = {}): MdNode[] {
  let root: MdNode | undefined;
  try {
    root = parser.parse(source) as unknown as MdNode;
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
  }
  if (!root || deeperThan(root, MAX_NESTING)) {
    options.tooDeep?.();
    root = { type: 'root', children: [paragraph([text(source)])] };
  }
  walk(root, (node) => {
    const children = node.children;
    if (!children) return;
    node.children = children.flatMap((child) => {
      if (child.type === 'heading') return [paragraph([{ type: 'strong', children: child.children ?? [] }])];
      if (!options.untrusted) return [child];
      if (child.type === 'html') return FLOW.has(node.type) ? [paragraph([text(child.value ?? '')])] : [text(child.value ?? '')];
      if (child.type === 'code') {
        // Shown exactly as the file has it: no title, tabs or `[!code]` marks are read from it.
        child.meta = null;
        child.data = { ...child.data, code: { lang: child.lang ?? '', code: child.value ?? '', lines: [] } };
      }
      if ((child.type === 'link' || child.type === 'image' || child.type === 'definition') && !isSafeUrl(child.url ?? '')) {
        if (child.type === 'link') return child.children ?? [];
        if (child.type === 'image') return child.alt ? [text(child.alt)] : [];
        return [];
      }
      return [child];
    });
  });
  walk(root, (node) => {
    if (options.position) node.position = options.position;
    else delete node.position;
  });
  return root.children ?? [];
}

/** Whether a tree is nested more than `limit` levels deep, found without recursion. */
function deeperThan(root: MdNode, limit: number): boolean {
  const left: [MdNode, number][] = [[root, 0]];
  for (let next = left.pop(); next; next = left.pop()) {
    const [node, depth] = next;
    if (depth > limit) return true;
    for (const child of node.children ?? []) left.push([child, depth + 1]);
  }
  return false;
}

/** Nodes whose children are blocks, where HTML shown as text needs a paragraph of its own. */
const FLOW = new Set(['root', 'blockquote', 'listItem', 'footnoteDefinition']);

const HAS_SCHEME = /^[a-z][a-z\d+.-]*:/i;

/** A link to a web page, a relative path or an anchor: nothing that runs code, opens an app or holds data. */
export function isSafeUrl(url: string): boolean {
  const seen = url.replace(/[\t\n\r]/g, '').replace(/^[\u0000- ]+/, '');
  if (isScriptUrl(seen)) return false;
  return !HAS_SCHEME.test(seen) || /^https?:/i.test(seen);
}

/** Takes away the indent every line shares, and blank lines at either end, as a template literal often has. */
export function dedent(source: string): string {
  const lines = source.replace(/^\s*\n/, '').replace(/\n\s*$/, '').split('\n');
  const indents = lines.filter((line) => line.trim() !== '').map((line) => /^[ \t]*/.exec(line)?.[0].length ?? 0);
  const common = indents.length > 0 ? Math.min(...indents) : 0;
  return lines.map((line) => line.slice(Math.min(common, /^[ \t]*/.exec(line)?.[0].length ?? 0))).join('\n');
}
