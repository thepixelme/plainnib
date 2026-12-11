import { gfmToMarkdown } from 'mdast-util-gfm';
import { toMarkdown, type Options as ToMarkdownOptions } from 'mdast-util-to-markdown';
import rehypeStringify from 'rehype-stringify';
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import remarkRehype from 'remark-rehype';
import { randomUUID } from 'node:crypto';
import { unified } from 'unified';
import type { Page } from '../content/load.ts';
import type { GraphRequest } from '../graph/view.ts';
import type { OpenApiFiles } from '../openapi/site.ts';
import type { DataFiles } from '../schema/files.ts';
import { ENGLISH, type Text } from '../theme/text.ts';
import { createSlugger, esc, isScriptUrl } from '../util.ts';
import { autoTypeTables, type TypeFiles } from './auto-type-table.ts';
import { changelogTimeline } from './changelog.ts';
import type { SourceEdit } from './headings.ts';
import { CodeHighlighter } from './highlight.ts';
import { hoverInfo } from './hover.ts';
import { sizeImages } from './images.ts';
import { followLead, PageSources, type Source } from './include.ts';
import { isAddressAttribute, resolveLink, rewriteHtmlLinks, type LinkTargets, type ResolvedLink } from './links.ts';
import { drawMath, headingHtml, type MathDrawer } from './math.ts';
import { mathAsText, mathSyntax, mathToMarkdown } from './math-syntax.ts';
import { diagramHtml, findDiagrams } from './mermaid.ts';
import { componentsToHtml, componentsToMarkdown, markAlerts, parseMdx } from './mdx.ts';
import { mdText, walk, type HastNode, type MdNode, type TocHeading } from './nodes.ts';
import type { OwnComponents } from './own-components.ts';
import { javascriptTabs } from './ts2js.ts';
import type { TypeScriptService } from './typescript.ts';

export type { TocHeading } from './nodes.ts';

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
  /** Every id in the page's HTML, which `#` links can point to. */
  ids: Set<string>;
  /** Links with a `#` part, checked once every page is rendered. */
  anchors: AnchorLink[];
  /** Links to other sites (`http` and `https`), for `plainnib check`. */
  external: ExternalLink[];
  /** The page has a "Try it" panel, so it loads the panel's script and styles. */
  tryIt: boolean;
  /** The page has math drawn, so it loads the math stylesheet. */
  math: boolean;
  /** The page has a Mermaid diagram, so it loads the script that draws it. */
  mermaid: boolean;
  /** The page has JavaScript tabs, from `ts2js` code blocks, whose labels are strings of their own. */
  javascriptTabs: boolean;
  /** The page has hover info, from `twoslash` code blocks, whose boxes have words of their own for screen readers. */
  hoverInfo: boolean;
  /**
   * The stylesheets and scripts of the site's own components the page uses, as files of the
   * content folder, in the order the page first uses them. Other pages don't load them.
   */
  styles: string[];
  scripts: string[];
  /**
   * The addresses of the other pages the page links to, by any kind of link the link check
   * follows, in any file it includes or component it uses. Broken links, links to other sites and
   * the page's links to itself are left out. A graph of the pages draws its lines from these.
   */
  links: Set<string>;
  /**
   * The page's `<GraphView>`s. Each leaves a marker in the page's HTML and Markdown copy, which the
   * build replaces with the graph once every page's links are known (see `src/graph/view.ts`).
   */
  graphs: GraphRequest[];
}

/**
 * What a graph's markers start with. Its random part, new each time plainnib starts, is never in a
 * built page, so no page's own words can stand for a marker.
 */
const GRAPH_MARKER = `<!--plainnib-graph-${randomUUID()}-`;

/** Where a link is written: `file:line`, counted from the top of the file. */
export interface LinkPlace {
  where: string;
}
export interface AnchorLink extends LinkPlace {
  /** URL path of the page linked to; the page's own path for `#id` links. */
  path: string;
  fragment: string;
}
export interface ExternalLink extends LinkPlace {
  url: string;
}

export interface RenderOptions {
  /** Give every code block a button that copies its code. Default: true. */
  codeCopy?: boolean;
  /** Reads the files that components show, such as JSON Schemas, and the files pages include. Without it, `<Schema>` and `<include>` show a placeholder. */
  files?: DataFiles;
  /** Reads OpenAPI files, for `<APIOperation>` and the pages made from the `openapi` setting. */
  apis?: OpenApiFiles;
  /**
   * The language the page's words are in, for the words the page gets from plainnib, such as a
   * callout's label or a changelog's dates. Default: English. A page shown in a language it isn't
   * translated into is in its original's.
   */
  language?: string;
  /** The strings in that language. Default: English. */
  text?: Text;
  /** With the `math` setting, draws the math that pages hold; without it, dollar signs are text. */
  math?: MathDrawer;
  /** With the `mermaid` setting, `mermaid` code blocks become diagrams, drawn in the reader's browser. */
  mermaid?: boolean;
  /**
   * Starts TypeScript for the first page that needs it, such as one with a `ts2js` or `twoslash` code block.
   * Without it, such a page stops with an error.
   */
  typescript?: TypeScriptService;
  /**
   * The TypeScript files `<AutoTypeTable>`s read in the build, from the content folder and the
   * `typeSources` setting's folders. Without it, a page's tables read only from the content folder.
   */
  typeFiles?: TypeFiles;
  /** The site's own components, from `_components/`. A page uses those in `language`, or else the default language's. */
  components?: OwnComponents;
}

/** How the Markdown copies are written out. Math is written as it was, between its dollar signs. */
const TO_MARKDOWN: ToMarkdownOptions = {
  extensions: [gfmToMarkdown()],
  handlers: mathToMarkdown as never,
  bullet: '-',
  rule: '-',
  listItemIndent: 'one',
};
/** With math, a dollar sign in text is written `\$`, so that the copy reads back as text what was text. */
const TO_MARKDOWN_MATH: ToMarkdownOptions = { ...TO_MARKDOWN, unsafe: [{ character: '$', inConstruct: 'phrasing' }] };

/**
 * Writes Markdown made of text and links, such as a page's title as a heading, with any markup in
 * the text escaped, so a title like `x](javascript:…)` reads as the words it is.
 */
export function writeMarkdown(node: MdNode): string {
  return toMarkdown(node as never, TO_MARKDOWN).trim();
}

/** Text on one line, as a node: each run of spaces and line breaks becomes one space. */
export const words = (value: string): MdNode => ({ type: 'text', value: value.replace(/\s+/g, ' ').trim() });

/**
 * Turns a page's Markdown or MDX into HTML, its table of contents, search sections and a clean
 * Markdown copy. A `.md` page's copy is its source with links made full; an `.mdx` page's copy is
 * written out from the page with its components turned into plain Markdown.
 */
export class MarkdownRenderer {
  #parser = unified().use(remarkParse).use(remarkGfm);
  #mathParser = unified().use(remarkParse).use(remarkGfm).use(mathSyntax);
  // Math reaches HTML here only inside HTML an `.mdx` page's copy keeps, where it stays as written.
  #html = unified()
    .use(remarkRehype, { allowDangerousHtml: true, handlers: { lgMath: mathText, lgInlineMath: mathText } as never })
    .use(rehypeStringify, { allowDangerousHtml: true });
  #code = new CodeHighlighter();

  async render(
    page: Page,
    targets: LinkTargets,
    warn: (message: string) => void,
    options: RenderOptions = {},
  ): Promise<RenderedPage> {
    const mdx = page.format === 'mdx';
    const strings = options.text ?? ENGLISH;
    const anchors: AnchorLink[] = [];
    const external: ExternalLink[] = [];
    const links = new Set<string>();
    /** Notes a link for the checks: outside links for `check`, `#` links for the anchor check, and links to other pages for a graph. */
    const noteLink = (url: string, resolved: ResolvedLink | undefined, where: string) => {
      if (resolved?.page && !resolved.refused && resolved.page.path !== page.path) links.add(resolved.page.path);
      if (/^https?:\/\//i.test(url)) external.push({ url, where });
      else if (url.startsWith('#') && url.length > 1) {
        let fragment = url.slice(1);
        try {
          fragment = decodeURIComponent(fragment);
        } catch {
          // Keep it as written.
        }
        anchors.push({ path: page.path, fragment, where });
      } else if (resolved?.page && resolved.fragment) {
        anchors.push({ path: resolved.page.path, fragment: resolved.fragment, where });
      }
      if (resolved?.broken) warn(`${where} ${resolved.broken}`);
    };
    const math = options.math !== undefined;
    const parser = math ? this.#mathParser : this.#parser;
    const tree: MdNode = page.generated ? { type: 'root', children: [] } : mdx ? parseMdx(page, { math }) : (parser.parse(page.body) as unknown as MdNode);
    // Components, code blocks and heading marks are read, and included files put in their places.
    // From here on, each node knows the file it is written in: the page, or a file it includes.
    const idsByHand = new Map<string, string>();
    const components = options.components?.in(options.language);
    const sources = new PageSources({ page, targets, warn, noteLink, files: options.files, apis: options.apis, ids: idsByHand, math, components });
    sources.prepare(tree);
    // `ts2js` code blocks become TypeScript and JavaScript tabs, in their places, before anything reads the tree.
    const tabbed = await javascriptTabs(tree, { typescript: options.typescript, warn, strings });
    // Each `<AutoTypeTable>` becomes the type table TypeScript reads from its file, in its place.
    await autoTypeTables(tree, { typescript: options.typescript, files: options.typeFiles, warn, adopt: (made, tag) => sources.adopt(made, tag) });
    // `twoslash` code blocks are checked by TypeScript, for their hover info and the code they show.
    const hovered = await hoverInfo(tree, { typescript: options.typescript, warn, strings });
    /** Where a node is written, for messages: `file:line`, or for a page made in memory, the file it is made from. */
    const placeOf = (node: MdNode) => sources.placeOf(node);
    const slug = createSlugger();
    const toc: TocHeading[] = [];
    /** The heading of each entry in the table of contents, whose math is drawn with the page's. */
    const tocHeadings: MdNode[] = [];
    const ids = new Set<string>();
    const code: MdNode[] = [];
    const inlineTocs: MdNode[] = [];
    const graphs: GraphRequest[] = [];
    let tryIt = false;

    walk(tree, (node) => {
      if (node.data?.tryIt) tryIt = true;
      if (node.type === 'heading') {
        const text = mdText(node);
        let id = node.data?.headingId;
        if (id === undefined) {
          // A heading a component made can take its id from other words, such as an operation's operationId.
          const idText = (node.data?.made && node.data.idText) || text;
          id = slug(idText);
          // An automatic id moves past ids set by hand as it moves past repeats: after `## Install [#install]`, `## Install` gets `install-1`.
          while (idsByHand.has(id)) id = slug(idText);
        }
        ids.add(id);
        // Math is left out of the id. The table of contents has the TeX, and once the math is drawn, the math.
        if ((node.depth === 2 || node.depth === 3) && node.data?.tocMark !== 'hide') {
          toc.push({ depth: node.depth, id, text: mdText(node, true) });
          // A heading shown only there leaves the page, so a copy of it is drawn.
          tocHeadings.push(node.data?.tocMark === 'only' && math ? structuredClone(node) : node);
        }
        if (node.data?.tocMark === 'only') {
          // Shown only in the table of contents: an empty anchor keeps its place in the page, and the copy and search leave it out.
          node.type = 'lgElement';
          node.children = [];
          node.data = { hName: 'a', hProperties: { id }, copy: [] };
          return false;
        }
        node.data = { ...node.data, hProperties: { ...node.data?.hProperties, id } };
      } else if (node.type === 'mdxJsxFlowElement' && node.name === 'InlineTOC') {
        inlineTocs.push(node);
      } else if (node.type === 'mdxJsxFlowElement' && node.name === 'GraphView') {
        // A marker keeps the graph's place in the HTML and the Markdown copy, for the build to fill in.
        const props = node.data?.props ?? {};
        const marker = `${GRAPH_MARKER}${graphs.length}-->`;
        graphs.push({
          marker,
          ...(typeof props.section === 'string' ? { section: props.section } : {}),
          ...(typeof props.height === 'number' ? { height: props.height } : {}),
          at: placeOf(node),
        });
        node.data = { ...node.data, props: { ...props, marker }, copyProps: { ...node.data?.copyProps, marker } };
      } else if ((node.type === 'link' || node.type === 'image' || node.type === 'definition') && node.url) {
        // A link in an included file is read from that file, so a snippet's links work from any page.
        const source = sources.of(node);
        const resolved = resolveLink(node.url, source.file, targets);
        noteLink(node.url, resolved, placeOf(node));
        if (!resolved) return;
        if (resolved.refused) {
          // Not linked in the page, and only the words are kept in the Markdown copy.
          const property = node.type === 'image' ? 'src' : 'href';
          node.data = { ...node.data, refused: true, hProperties: { ...node.data?.hProperties, [property]: null } };
          const edit = refusedEdit(node, source.body);
          if (edit) source.edits.push(edit);
          return;
        }
        const edit = urlEdit(node, source.body, resolved.markdown);
        if (edit) source.edits.push(edit);
        node.url = resolved.html;
        node.data = { ...node.data, copyUrl: resolved.markdown, asset: resolved.file };
      } else if (node.type === 'html' && node.value) {
        const source = sources.of(node);
        const start = node.position?.start.offset;
        const end = node.position?.end.offset;
        if (start !== undefined && end !== undefined) {
          const text = rewriteHtmlLinks(source.body.slice(start, end), source.file, targets, 'markdown');
          source.edits.push({ start, end, text });
        }
        // An `.mdx` page's copy is written from the tree, so HTML from an included `.md` file carries its copy's form.
        if (source !== sources.root) node.data = { ...node.data, copyValue: rewriteHtmlLinks(node.value, source.file, targets, 'markdown') };
        const where = placeOf(node);
        node.value = rewriteHtmlLinks(node.value, source.file, targets, 'html', (url, resolved) => noteLink(url, resolved, where));
      } else if (node.type === 'code') {
        code.push(node);
        // Search leaves math out, `math` code blocks too.
        if (math && (node.data?.code?.lang ?? node.lang) === 'math') node.data = { ...node.data, notSearched: true };
      }
    });

    // An inline table of contents lists what the side one does, known once every heading has its id.
    for (const node of inlineTocs) node.data = { ...node.data, tocEntries: toc };
    markAlerts(tree, strings);
    // Search reads the page as its Markdown copy has it: tabs labelled, titles on their own line.
    const copy = structuredClone(tree);
    componentsToMarkdown(copy, (node) => this.#fragment(node, math), strings);
    const sections = splitSections(copy);
    const body = mdx ? toMarkdown(copy as never, math ? TO_MARKDOWN_MATH : TO_MARKDOWN) : this.#copyOf(sources.root);
    // The title and lead are written as text, with any markup escaped: a made page's come from another file, such as an API's tag names.
    // A title's math is drawn, so it stays math; the lead is text.
    const title = writeMarkdown({ type: 'heading', depth: 1, children: [words(page.title)] });
    const lead = page.description
      ? `${toMarkdown({ type: 'blockquote', children: [{ type: 'paragraph', children: [words(page.description)] }] } as never, math ? TO_MARKDOWN_MATH : TO_MARKDOWN).trim()}\n\n`
      : '';
    const markdown = `${title}\n\n${lead}${body.trim()}\n`;
    // Math becomes MathML once the copy and search, which leave it as written and out, have their own.
    let left = code;
    let hasMath = false;
    if (options.math) {
      // Ids that `\label` gives move past the headings' and those set by hand.
      const taken = new Set([...ids, ...idsByHand.keys()]);
      const shownOnlyInToc = tocHeadings.filter((node) => node.data?.tocMark === 'only');
      const drawn = await drawMath({ type: 'root', children: [tree, ...shownOnlyInToc] }, code, options.math, { warn, placeOf, ids: taken });
      ({ used: hasMath, code: left } = drawn);
      toc.forEach((entry, i) => {
        const html = headingHtml(tocHeadings[i] as MdNode);
        if (html !== undefined) entry.html = html;
      });
    }
    // Images get their files' sizes, and load as they come near. The Markdown copy stays as written.
    sizeImages(tree, { files: options.files, warn, placeOf });
    componentsToHtml(tree, strings);
    if (page.layout === 'changelog') changelogTimeline(tree, options.language);

    // A diagram shows as its code block until the browser draws it.
    const diagrams = options.mermaid ? findDiagrams(left, { warn, placeOf }) : undefined;
    await this.#code.prepare(left.map((node) => node.data?.code?.lang ?? node.lang ?? ''));
    for (const node of left) {
      const block = node.data?.code ?? { lang: node.lang ?? '', code: node.value ?? '', lines: [] };
      const html = await this.#code.toHtml(block, { copy: options.codeCopy !== false, copyLabel: strings['code.copy'] });
      const diagram = diagrams?.get(node);
      node.type = 'html';
      node.value = diagram ? diagramHtml(html, diagram, strings) : html;
    }

    const hast = (await this.#html.run(tree as never)) as unknown as HastNode;
    decorate(hast, ids, strings['heading.link']);
    const html = this.#html.stringify(hast as never);
    const pageIds = new Set([...html.matchAll(/\sid="([^"]*)"/g)].map((match) => decodeEntities(match[1] ?? '')));
    const mermaid = (diagrams?.size ?? 0) > 0;
    const used = [...sources.used];
    const styles = [...new Set(used.flatMap((component) => component.styles))];
    const scripts = [...new Set(used.flatMap((component) => component.scripts))];
    return { html, toc, sections, markdown, ids: pageIds, anchors, external, tryIt, math: hasMath, mermaid, javascriptTabs: tabbed > 0, hoverInfo: hovered > 0, styles, scripts, links, graphs };
  }

  /**
   * A `.md` file's part of a page's Markdown copy: its source with links made full and marks taken
   * out, each changed code block written out again, and each `<include>` replaced by the copy of
   * what it shows. A code file included is its code block.
   */
  #copyOf(source: Source): string {
    if (source.format === 'code') return source.blocks.map((node) => this.#codeMarkdown(node, '', 0)).join('\n\n');
    const edits = [...source.edits];
    // A code block whose words, marks or tabs change it is written out again; the rest of the source stays.
    for (const run of source.codeRuns) {
      if (run.changed) edits.push({ start: run.start, end: run.end, text: this.#codeMarkdown(run.node, source.body, run.start) });
    }
    for (const included of source.includes) {
      const text = included.source ? this.#copyOf(included.source) : (included.placeholder ?? '');
      edits.push({ start: included.start, end: included.end, text: followLead(text, source.body, included.start) });
    }
    const { start, end } = source;
    let markdown = source.body.slice(start, end);
    // Only the part of each edit inside the part shown counts. Taking out a heading takes the blank
    // line after it too, which runs past the end of a section that the heading ends.
    const inside: SourceEdit[] = [];
    for (const edit of edits) {
      const from = Math.max(edit.start, start);
      const to = Math.min(edit.end, end);
      if (from < to || (from === to && edit.start === edit.end)) inside.push({ ...edit, start: from, end: to });
    }
    for (const edit of inside.sort((a, b) => b.start - a.start)) {
      markdown = markdown.slice(0, edit.start - start) + edit.text + markdown.slice(edit.end - start);
    }
    // Blank lines at either end go; spaces starting the first line stay, since they can make an indented code block.
    return markdown.replace(/^(?:[ \t]*\r?\n)+/, '').trimEnd();
  }

  /**
   * A code block or tab set as Markdown, for a `.md` page's copy. Inside a list or a quote, the
   * lines after the first get the same lead the block's first line had.
   */
  #codeMarkdown(node: MdNode, body: string, start: number): string {
    const root: MdNode = { type: 'root', children: [structuredClone(node)] };
    componentsToMarkdown(root, (element) => this.#fragment(element));
    return followLead(toMarkdown(root as never, TO_MARKDOWN).trimEnd(), body, start);
  }

  /**
   * One element as HTML, for kept HTML tags in an MDX page's Markdown copy. With `dollars`, for a
   * site with math, a dollar sign in its text is written `&#36;`, so that the copy reads it as text.
   */
  #fragment(node: MdNode, dollars = false): string {
    const hast = this.#html.runSync({ type: 'root', children: [node] } as never) as unknown as HastNode;
    if (dollars) {
      walk(hast, (child) => {
        child.children = child.children?.map((inner) =>
          inner.type === 'text' && inner.value?.includes('$') && !(inner as { data?: { math?: boolean } }).data?.math
            ? { type: 'raw', value: esc(inner.value).replaceAll('$', '&#36;') }
            : inner,
        );
      });
    }
    return this.#html.stringify(hast as never);
  }

  async dispose(): Promise<void> {
    await this.#code.dispose();
  }
}

/** Math as the text it is written in, for remark-rehype, marked as math. */
const mathText = (_state: unknown, node: MdNode) => ({ type: 'text', value: mathAsText(node), data: { math: true } });

/** Finds where a link's URL sits in the source, so the Markdown copy can swap just that part. */
function urlEdit(node: MdNode, body: string, replacement: string): SourceEdit | undefined {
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
 * For a link that would run code, the edit that keeps only its words in a `.md` page's copy:
 * `[words](javascript:…)` becomes `words`, an image its alt text, and a definition gets no address.
 */
function refusedEdit(node: MdNode, body: string): SourceEdit | undefined {
  const start = node.position?.start.offset;
  const end = node.position?.end.offset;
  if (start === undefined || end === undefined) return undefined;
  if (node.type === 'definition') return urlEdit(node, body, '<>');
  const slice = body.slice(start, end);
  const close = slice.lastIndexOf('](');
  if (node.type === 'link' && slice.startsWith('[') && close !== -1) return { start, end, text: slice.slice(1, close) };
  if (node.type === 'link' && slice.startsWith('<')) return { start, end, text: slice.slice(1, -1) };
  if (node.type === 'image' && slice.startsWith('![') && close !== -1) return { start, end, text: slice.slice(2, close) };
  return undefined;
}

/**
 * One section per heading, plus one for the text before the first heading. Headings inside
 * quotes, lists and components split the page too.
 */
function splitSections(tree: MdNode): PageSection[] {
  const sections: PageSection[] = [];
  let current: PageSection = { id: '', heading: '', text: '' };
  // A quiet heading, such as "Parameters" under an operation, stays in its section's text.
  const isSplit = (node: MdNode) => node.type === 'heading' && !node.data?.quiet;
  const hasHeading = (node: MdNode): boolean => (node.children ?? []).some((child) => isSplit(child) || hasHeading(child));
  const visit = (node: MdNode) => {
    if (node.data?.notSearched) return;
    if (isSplit(node)) {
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

/**
 * Adds a link to each heading, labelled `linkLabel`, wraps tables so they scroll sideways on narrow
 * screens, and takes out any `javascript:` address left, such as one a reference link got from its definition.
 */
function decorate(tree: HastNode, ids: Set<string>, linkLabel: string): void {
  walk(tree, (node) => {
    for (const [key, value] of Object.entries(node.properties ?? {})) {
      const values = Array.isArray(value) ? value : [value];
      if (isAddressAttribute(key) && values.some((item) => typeof item === 'string' && isScriptUrl(item))) delete node.properties?.[key];
    }
  });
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
            properties: { className: ['anchor'], href: `#${id}`, ariaLabel: linkLabel },
            children: [{ type: 'text', value: '#' }],
          },
        ];
      } else if (child.tagName === 'table') {
        children[i] = { type: 'element', tagName: 'div', properties: { className: ['table-wrap'] }, children: [child] };
      }
    }
  });
}


/** Decodes the character references an HTML attribute value can hold. */
function decodeEntities(value: string): string {
  const named: Record<string, string> = { amp: '&', quot: '"', lt: '<', gt: '>', apos: "'" };
  return value.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (whole, ref: string) => {
    if (ref[0] !== '#') return named[ref.toLowerCase()] ?? whole;
    const code = ref[1] === 'x' || ref[1] === 'X' ? Number.parseInt(ref.slice(2), 16) : Number(ref.slice(1));
    return Number.isFinite(code) ? String.fromCodePoint(code) : whole;
  });
}
