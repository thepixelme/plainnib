import { gfmToMarkdown } from 'mdast-util-gfm';
import { toMarkdown } from 'mdast-util-to-markdown';
import rehypeStringify from 'rehype-stringify';
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import remarkRehype from 'remark-rehype';
import { unified } from 'unified';
import type { Page } from '../content/load.ts';
import { createSlugger } from '../util.ts';
import { CodeHighlighter } from './highlight.ts';
import { resolveLink, rewriteHtmlLinks, type LinkTargets } from './links.ts';
import { componentsToHtml, componentsToMarkdown, markAlerts, parseMdx, prepareMdx } from './mdx.ts';
import { mdText, walk, type HastNode, type MdNode } from './nodes.ts';

export interface TocHeading {
  depth: number;
  id: string;
  text: string;
}

/** A piece of a page for search: the text under one heading. The text before the first heading has id `''`. */
export interface PageSection {
  id: string;
  heading: string;
  text: string;
}

export interface RenderedPage {
  html: string;
  /** The `##` and `###` headings, for the table of contents. */
  toc: TocHeading[];
  sections: PageSection[];
  /** The page as clean Markdown: title as a `#` heading, links made full. */
  markdown: string;
}

interface Edit {
  start: number;
  end: number;
  text: string;
}

/**
 * Turns a page's Markdown or MDX into HTML, its table of contents, search sections and a clean
 * Markdown copy. A `.md` page's copy is its source with links made full; an `.mdx` page's copy is
 * written out from the page with its components turned into plain Markdown.
 */
export class MarkdownRenderer {
  #parser = unified().use(remarkParse).use(remarkGfm);
  #html = unified().use(remarkRehype, { allowDangerousHtml: true }).use(rehypeStringify, { allowDangerousHtml: true });
  #code = new CodeHighlighter();

  async render(page: Page, targets: LinkTargets, warn: (message: string) => void): Promise<RenderedPage> {
    const body = page.body;
    const mdx = page.format === 'mdx';
    const tree = mdx ? parseMdx(page) : (this.#parser.parse(body) as unknown as MdNode);
    const idsByHand = mdx ? prepareMdx(tree, { page, targets, warn }) : new Map<string, string>();
    const slug = createSlugger();
    const toc: TocHeading[] = [];
    const ids = new Set<string>();
    const edits: Edit[] = [];
    const code: MdNode[] = [];
    const reportBroken = (message: string) => warn(`${page.file} ${message}`);

    walk(tree, (node) => {
      if (node.type === 'heading') {
        const text = mdText(node);
        const id = slug(text);
        const taken = idsByHand.get(id);
        if (taken) {
          const line = (node.position?.start.line ?? 1) + page.bodyLine - 1;
          throw new Error(
            `${page.file}:${line}: the heading "${text}" gets the id "${id}", which is already used at ${taken}. ` +
              'Change the heading or the other id.',
          );
        }
        ids.add(id);
        node.data = { ...node.data, hProperties: { ...node.data?.hProperties, id } };
        if (node.depth === 2 || node.depth === 3) toc.push({ depth: node.depth, id, text });
      } else if ((node.type === 'link' || node.type === 'image' || node.type === 'definition') && node.url) {
        const resolved = resolveLink(node.url, page.file, targets);
        if (!resolved) return;
        if (resolved.broken) reportBroken(resolved.broken);
        const edit = urlEdit(node, body, resolved.markdown);
        if (edit) edits.push(edit);
        node.url = resolved.html;
        node.data = { ...node.data, copyUrl: resolved.markdown };
      } else if (node.type === 'html' && node.value) {
        const start = node.position?.start.offset;
        const end = node.position?.end.offset;
        if (start !== undefined && end !== undefined) {
          const text = rewriteHtmlLinks(body.slice(start, end), page.file, targets, 'markdown', () => {});
          edits.push({ start, end, text });
        }
        node.value = rewriteHtmlLinks(node.value, page.file, targets, 'html', reportBroken);
      } else if (node.type === 'code') {
        code.push(node);
      }
    });

    markAlerts(tree);
    let sections: PageSection[];
    let markdown: string;
    if (mdx) {
      const copy = structuredClone(tree);
      componentsToMarkdown(copy, (node) => this.#fragment(node));
      sections = splitSections(copy);
      markdown = toMarkdown(copy as never, {
        extensions: [gfmToMarkdown()],
        bullet: '-',
        rule: '-',
        listItemIndent: 'one',
      });
    } else {
      sections = splitSections(tree);
      markdown = body;
      for (const edit of edits.sort((a, b) => b.start - a.start)) {
        markdown = markdown.slice(0, edit.start) + edit.text + markdown.slice(edit.end);
      }
    }
    const lead = page.description ? `> ${page.description.replace(/\s*\n\s*/g, ' ')}\n\n` : '';
    markdown = `# ${page.title}\n\n${lead}${markdown.trim()}\n`;
    componentsToHtml(tree);

    await this.#code.prepare(code.map((node) => node.lang ?? ''));
    for (const node of code) {
      const html = await this.#code.toHtml(node.value ?? '', node.lang ?? '');
      node.type = 'html';
      node.value = html;
    }

    const hast = (await this.#html.run(tree as never)) as unknown as HastNode;
    decorate(hast, ids);
    const html = this.#html.stringify(hast as never);
    return { html, toc, sections, markdown };
  }

  /** One element as HTML, for kept HTML tags in an MDX page's Markdown copy. */
  #fragment(node: MdNode): string {
    const hast = this.#html.runSync({ type: 'root', children: [node] } as never);
    return this.#html.stringify(hast);
  }

  async dispose(): Promise<void> {
    await this.#code.dispose();
  }
}

/** Finds where a link's URL sits in the source, so the Markdown copy can swap just that part. */
function urlEdit(node: MdNode, body: string, replacement: string): Edit | undefined {
  const start = node.position?.start.offset;
  const end = node.position?.end.offset;
  if (start === undefined || end === undefined || !node.url) return undefined;
  const slice = body.slice(start, end);
  const from = node.type === 'definition' ? slice.indexOf(']:') : slice.lastIndexOf('](');
  if (from === -1) return undefined;
  const at = slice.indexOf(node.url, from);
  if (at === -1) return undefined;
  return { start: start + at, end: start + at + node.url.length, text: replacement };
}

/**
 * One section per heading, plus one for the text before the first heading. Headings inside
 * quotes, lists and components split the page too.
 */
function splitSections(tree: MdNode): PageSection[] {
  const sections: PageSection[] = [];
  let current: PageSection = { id: '', heading: '', text: '' };
  const hasHeading = (node: MdNode): boolean =>
    (node.children ?? []).some((child) => child.type === 'heading' || hasHeading(child));
  const visit = (node: MdNode) => {
    if (node.type === 'heading') {
      sections.push(current);
      current = { id: String(node.data?.hProperties?.id ?? ''), heading: mdText(node), text: '' };
    } else if (node.type !== 'definition' && !hasHeading(node)) {
      const text = mdText(node).replace(/\s+/g, ' ').trim();
      if (text) current.text = current.text ? `${current.text} ${text}` : text;
    } else if (node.type !== 'definition') {
      for (const child of node.children ?? []) visit(child);
    }
  };
  for (const node of tree.children ?? []) visit(node);
  sections.push(current);
  return sections.filter((section) => section.heading || section.text);
}

/** Adds a link to each heading and wraps tables so they scroll sideways on narrow screens. */
function decorate(tree: HastNode, ids: Set<string>): void {
  walk(tree, (node) => {
    const children = node.children;
    const isWrap = (node.properties?.className as string[] | undefined)?.includes('table-wrap');
    if (!children || isWrap || node.tagName === 'pre') return false;
    for (let i = 0; i < children.length; i++) {
      const child = children[i];
      if (child?.type !== 'element') continue;
      const id = child.properties?.id;
      if (/^h[1-6]$/.test(child.tagName ?? '') && typeof id === 'string' && ids.has(id)) {
        child.children = [
          ...(child.children ?? []),
          {
            type: 'element',
            tagName: 'a',
            properties: { className: ['anchor'], href: `#${id}`, ariaLabel: 'Link to this section' },
            children: [{ type: 'text', value: '#' }],
          },
        ];
      } else if (child.tagName === 'table') {
        children[i] = { type: 'element', tagName: 'div', properties: { className: ['table-wrap'] }, children: [child] };
      }
    }
  });
}

