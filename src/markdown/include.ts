import { posix } from 'node:path';
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import { unified } from 'unified';
import { PAGE_FILE, sourceOf, withoutFrontmatter, type Page } from '../content/load.ts';
import { MAX_INCLUDE_BYTES, MAX_INCLUDE_DEPTH, MAX_INCLUDED_BYTES, MAX_INCLUDES } from '../limits.ts';
import type { OpenApiFiles } from '../openapi/site.ts';
import type { DataFiles } from '../schema/files.ts';
import { createSlugger } from '../util.ts';
import { prepareCode, type CodeRun } from './code.ts';
import { headingWords, readHeadingMarks, type SourceEdit } from './headings.ts';
import type { LinkTargets } from './links.ts';
import { mathSyntax } from './math-syntax.ts';
import { applyProps, COMPONENTS, componentUses, parseMdx, prepareMdx, toInline, type MdxCheck } from './mdx.ts';
import { text, walk, type MdNode, type Props } from './nodes.ts';
import { componentPage, markdownForm, placedText, type ComponentValues, type LanguageComponents, type MostPlaced, type OwnComponent } from './own-components.ts';

/*
 * `<include>path</include>` puts another file's content in a page, in its place:
 *
 *   <include>./_prerequisites.md</include>          a Markdown file, whole
 *   <include>./_setup.mdx#install</include>         the section under a heading, or an .mdx file's <section id>
 *   <include>../examples/config.ts#options</include> the lines between #region options and #endregion
 *   <include lang="ts" meta='title="config.ts"'>../examples/config.ts</include>  a file as a code block
 *   <include lang="md">./_setup.md</include>          a Markdown file as written, as a code block
 *
 * The included content is read before the page is: its headings, links, ids and code blocks are
 * the page's own from then on, so they reach the table of contents, search and the Markdown copy.
 * Each node keeps the file it was written in, so its links are read from that file and messages
 * about it name that file and its line.
 *
 * The tag and the `#section` and `#region` parts follow Fumadocs (MIT), so pages can move between
 * the two; the code is ours.
 *
 * The site's own components (see `src/markdown/own-components.ts`) are put in a page the same way:
 * each tag's component file is read as an included file is, with the tag's values, and what the
 * tag holds goes where the file has `{props.children}`.
 */

/** A file whose words are in the page: the page itself, or a file it includes. */
export interface Source {
  /** Path relative to the content folder, with `/` separators. */
  file: string;
  format: 'md' | 'mdx' | 'code';
  /** The text the nodes' positions point into: the file without its frontmatter. */
  body: string;
  /** The line of the file where `body` starts, counted from 1. */
  bodyLine: number;
  /** Changes to `body` for a `.md` page's Markdown copy, such as links made full. */
  edits: SourceEdit[];
  /** Its code blocks, whose Markdown form can differ from the source. */
  codeRuns: CodeRun[];
  /** The `<include>`s written in it, and what each shows. */
  includes: Included[];
  /** The part of `body` the page shows: all of it, or one section. */
  start: number;
  end: number;
  /** For a code file: the code block it shows. */
  blocks: MdNode[];
  /** For one of the site's own components, or a file it includes: the values its tag gives, and where it is used. */
  component?: ComponentValues;
}

/** A file on the way from the page to the one being read, and how the file before it brings it in. */
interface Step {
  file: string;
  how?: 'includes' | 'uses';
}

/** The files that lead to one, for messages: `page.md includes _a.md uses _components/Badge.mdx`. */
const trace = (steps: Step[]) => steps.map((step) => (step.how ? `${step.how} ${step.file}` : step.file)).join(' ');

/** One `<include>`, with where it is written, for a `.md` page's Markdown copy. */
export interface Included {
  /** Where the tag is in the including file's `body`. */
  start: number;
  end: number;
  /** The file shown, or the words shown in its place when it couldn't be. */
  source?: Source;
  placeholder?: string;
}

export interface IncludeContext {
  page: Page;
  targets: LinkTargets;
  warn: (message: string) => void;
  noteLink: MdxCheck['noteLink'];
  /** Reads the files pages include. Without it, an `<include>` shows a placeholder. */
  files?: DataFiles;
  apis?: OpenApiFiles;
  /** The ids set by hand on the page, shared by every file it includes. */
  ids: Map<string, string>;
  /** With the `math` setting, included files are read with math, as the page is. */
  math?: boolean;
  /** The site's own components, in the language of the page's words, by name. */
  components?: LanguageComponents;
}

const mdParser = unified().use(remarkParse).use(remarkGfm);
const mdMathParser = unified().use(remarkParse).use(remarkGfm).use(mathSyntax);

/** The attributes `<include>` takes. `cwd` is Fumadocs' and is refused (see `#include`). */
const ATTRIBUTES = new Set(['lang', 'meta']);
/** How much of an included file is looked at for a NUL byte, which text files don't hold. */
const BINARY_CHECK = 8192;

/**
 * The files of one page: the page and every file it includes, and which nodes come from which.
 * `prepare` gets the page's tree ready to render, with the files it includes read into it.
 */
export class PageSources {
  readonly root: Source;
  #context: IncludeContext;
  #sourceOf = new WeakMap<MdNode, Source>();
  /** The includes read so far for the page, through other files too, and the bytes of text they read. */
  #includes = 0;
  #includedBytes = 0;
  /** The site's own components the page uses, in the order it first uses them. */
  readonly used = new Set<OwnComponent>();

  constructor(context: IncludeContext) {
    this.#context = context;
    const { page } = context;
    this.root = { ...emptySource(page.file, page.format, page.body, page.bodyLine), end: page.body.length };
  }

  /** The file a node is written in. */
  of(node: MdNode): Source {
    return this.#sourceOf.get(node) ?? this.root;
  }

  /** Where a node is written, as `file:line`, or for a page made in memory, the file it is made from. */
  placeOf(node: MdNode): string {
    return this.#place(node, this.of(node));
  }

  /**
   * Notes that nodes made after the page was read, such as the fields of an `<AutoTypeTable>`, are
   * written where `tag` is: in an included file, their links are read from it, and messages name it.
   */
  adopt(nodes: MdNode[], tag: MdNode): void {
    const source = this.#sourceOf.get(tag);
    if (source) for (const node of nodes) this.#own(node, source);
  }

  /**
   * Gets a page's tree ready to render: checks its components, reads its code blocks and heading
   * marks, and puts each included file's content in place of its `<include>`.
   */
  prepare(tree: MdNode): void {
    this.#prepare(tree, this.root, [{ file: this.root.file }]);
  }

  #place(node: MdNode, source: Source): string {
    const { generated } = this.#context.page;
    if (source === this.root && generated) {
      // A page made from an HTML file knows the lines of the file its blocks came from.
      const line = generated.lines ? node.position?.start.line : undefined;
      return line === undefined ? sourceOf(this.#context.page) : `${generated.from}:${line}`;
    }
    const at = `${source.file}:${(node.position?.start.line ?? 1) + source.bodyLine - 1}`;
    return source.component ? `${at} (${source.component.trail})` : at;
  }

  /** The page as the readers of a file see it: the page, or for an included file, the page with that file's words. */
  #pageFor(source: Source): Page {
    const { page } = this.#context;
    if (source === this.root) return page;
    // A component reads its tag's values, and a page variant's values reach it only through them.
    if (source.component) {
      const format = source.format === 'mdx' ? 'mdx' : 'md';
      return { ...componentPage(source.component.component, page, source.component), file: source.file, format, body: source.body, bodyLine: source.bodyLine };
    }
    return {
      file: source.file,
      path: page.path,
      language: page.language,
      basePath: page.basePath,
      baseFile: page.baseFile,
      title: page.title,
      description: page.description,
      layout: page.layout,
      actions: page.actions,
      format: source.format === 'mdx' ? 'mdx' : 'md',
      body: source.body,
      bodyLine: source.bodyLine,
      // An included .mdx file reads the values of the page it is shown in.
      props: page.props,
    };
  }

  /**
   * Gets one file's tree ready, then reads the files it includes and the components it uses.
   * `chain` is the files that led here, the page first.
   */
  #prepare(tree: MdNode, source: Source, chain: Step[]): void {
    const { targets, warn, noteLink, files, apis, ids, components } = this.#context;
    const page = this.#pageFor(source);
    this.#directives(tree, source);
    if (source.format === 'mdx') prepareMdx(tree, { page, targets, warn, noteLink, files, apis, ids, components });
    else this.#markIncludes(tree, source);
    source.codeRuns = prepareCode(tree, page, warn);
    // `[#id]`, `[!toc]` and `[toc]` at the ends of headings. Ids set this way join the ids set by
    // hand before any heading gets an automatic one, so automatic ids can move past them.
    source.edits.push(...readHeadingMarks(tree, { body: source.body, placeOf: (node) => this.#place(node, source), warn, idsByHand: ids }));
    if (source !== this.root) this.#own(tree, source);
    const expand = (parent: MdNode) => {
      if (!parent.children) return;
      parent.children = parent.children.flatMap((child) => {
        if (child.type === 'lgInclude') return this.#include(child, source, chain);
        expand(child);
        // What a component's tag holds is read first, in this file; then the component, around it.
        if (child.type === 'lgComponent') return this.#component(child, source, chain);
        return [child];
      });
    };
    expand(tree);
  }

  /** Notes that a tree's nodes are written in `source`. Nodes from a file it includes keep theirs. */
  #own(tree: MdNode, source: Source): void {
    walk(tree, (node) => {
      if (!this.#sourceOf.has(node)) this.#sourceOf.set(node, source);
    });
  }

  /**
   * Finds `<include>` in a Markdown file: a paragraph holding only the tag, or the tag around lines
   * of its own, which Markdown reads as an HTML block. Each becomes an `lgInclude` node.
   */
  #markIncludes(tree: MdNode, source: Source): void {
    const visit = (parent: MdNode) => {
      if (!parent.children) return;
      parent.children = parent.children.map((node) => {
        if (node.type !== 'paragraph' && node.type !== 'html') {
          visit(node);
          return node;
        }
        const start = node.position?.start.offset;
        const end = node.position?.end.offset;
        const written = start !== undefined && end !== undefined ? source.body.slice(start, end) : (node.value ?? '');
        const tag = readIncludeTag(written);
        if (tag) return { type: 'lgInclude', position: node.position, data: { include: { ...tag, at: this.#place(node, source) } } };
        const html = node.type === 'html' ? [node] : (node.children ?? []).filter((child) => child.type === 'html');
        if (html.some((child) => /<include\b/i.test(child.value ?? ''))) {
          this.#context.warn(`${this.#place(node, source)}: <include> works only in a paragraph of its own, with nothing else in it, so this one is kept as HTML.`);
        }
        return node;
      });
    };
    visit(tree);
  }

  /** Warns for Fumadocs' `::include[…]`, which stays as text, since `::` directives aren't read. */
  #directives(tree: MdNode, source: Source): void {
    walk(tree, (node) => {
      if (node.type !== 'paragraph') return;
      const start = node.position?.start.offset;
      const end = node.position?.end.offset;
      if (start === undefined || end === undefined) return false;
      const written = source.body.slice(start, end);
      for (const match of written.matchAll(/^[ \t]*::include(?:\[([^\]\n]*)\])?/gm)) {
        const line = (node.position?.start.line ?? 1) + source.bodyLine - 1 + (written.slice(0, match.index).match(/\n/g)?.length ?? 0);
        const path = match[1]?.trim() || 'path';
        this.#context.warn(
          `${source.file}:${line}: ::include is kept as text, because plainnib doesn't read :: directives. Write <include>${path}</include> instead.`,
        );
      }
      return false;
    });
  }

  /** The blocks that take an `<include>`'s place, read and made ready, or a placeholder when the file can't be shown. */
  #include(slot: MdNode, source: Source, chain: Step[]): MdNode[] {
    const { page, files, warn } = this.#context;
    const request = slot.data?.include;
    if (!request) return [];
    const { path: written, props, at } = request;
    const start = slot.position?.start.offset ?? 0;
    const end = slot.position?.end.offset ?? start;
    const tag = `<include>${written}</include>`;
    // Counted before anything is read, so files that include each other many times stop the build before the page grows.
    if (++this.#includes > MAX_INCLUDES) {
      throw new Error(
        `${at}: ${tag} would give ${page.file} more than ${MAX_INCLUDES} includes, counting each time a file is included, through other files too. ` +
          `A page can have at most ${MAX_INCLUDES}.`,
      );
    }
    const refuse = (problem: string): MdNode[] => {
      warn(`${at}: ${tag} ${problem}.`);
      const words = `Couldn't include ${written || 'a file'}.`;
      source.includes.push({ start, end, placeholder: words });
      const node: MdNode = { type: 'paragraph', children: [text(words)], position: slot.position, data: { hProperties: { className: ['placeholder'] } } };
      if (source !== this.root) this.#own(node, source);
      return [node];
    };

    if (props.cwd !== undefined) {
      throw new Error(
        `${at}: <include cwd> reads its path from the project folder, which can be outside the content folder, so plainnib doesn't take it. ` +
          `Write the path relative to ${source.file}, inside the content folder, and leave out cwd.`,
      );
    }
    for (const key of Object.keys(props)) {
      if (!ATTRIBUTES.has(key)) warn(`${at}: <include> has no "${key}" attribute, so it is ignored.`);
    }
    const textProp = (key: string): string | undefined => {
      const value = props[key];
      if (value === undefined) return undefined;
      if (typeof value === 'string' || typeof value === 'number') return String(value);
      warn(`${at}: "${key}" on <include> must be text, so it is ignored.`);
      return undefined;
    };
    const lang = textProp('lang');
    const meta = textProp('meta');

    const hash = written.indexOf('#');
    const path = hash === -1 ? written : written.slice(0, hash);
    const part = hash === -1 ? '' : written.slice(hash + 1);
    if (path === '') return refuse('needs a file to include, written relative to the page, such as <include>./_setup.md</include>');
    if (!files) return refuse("can't be read here, because there is no content folder");
    const located = files.locate(path, source.file);
    if ('problem' in located) return refuse(located.problem);
    const file = located.file;
    // A Markdown file with `lang` is shown as written, as a code block, like any other file.
    const markdown = PAGE_FILE.test(file) && lang === undefined;
    const mdx = /\.mdx$/i.test(file);
    if (markdown && mdx && page.format !== 'mdx') {
      return refuse(`is an .mdx file, which only an .mdx page can include, because a .md page can't show components`);
    }
    // Only Markdown is read for includes of its own, so only Markdown can loop or nest.
    const steps: Step[] = [...chain, { file, how: 'includes' }];
    if (markdown && chain.some((step) => step.file === file)) {
      throw new Error(`${at}: ${tag} makes a loop: ${trace(steps)}. A file can't include itself, directly or through other files.`);
    }
    if (markdown && chain.length > MAX_INCLUDE_DEPTH) {
      throw new Error(`${at}: ${tag} is nested ${chain.length} deep: ${trace(steps)}. Includes can nest at most ${MAX_INCLUDE_DEPTH} deep.`);
    }
    let raw: string;
    try {
      raw = files.readText(file, MAX_INCLUDE_BYTES);
    } catch (error) {
      return refuse((error as Error).message);
    }
    // A NUL byte near the start means a picture, an archive or the like, which would show as noise.
    if (raw.slice(0, BINARY_CHECK).includes('\0')) return refuse(`points to ${file}, which isn't a text file`);
    // The whole file counts, even when only a section or a region of it is shown, since all of it is
    // read. An .mdx file a component includes places the component's values, which count too.
    const placed = markdown && mdx && source.component ? placedText(raw, source.component.values) : undefined;
    this.#includedBytes += Buffer.byteLength(raw) + (placed?.bytes ?? 0);
    if (this.#includedBytes > MAX_INCLUDED_BYTES) {
      const most = placed?.most && placed.bytes > Buffer.byteLength(raw) ? placed.most : undefined;
      throw new Error(
        `${at}: ${tag} would give ${page.file} more than ${MAX_INCLUDED_BYTES / (1024 * 1024)} MB of included text, counting a file again each time it is included` +
          `${placed?.bytes ? ', and the values it places' : ''}. A page can include at most ${MAX_INCLUDED_BYTES / (1024 * 1024)} MB in all.` +
          (most ? placedHint(most, file, lineAt(raw, most.index)) : ''),
      );
    }

    if (!markdown) {
      let code = raw.replace(/\r\n?/g, '\n');
      let firstLine = 1;
      if (part) {
        const region = findRegion(code, part);
        if (!region) return refuse(`names the region "${part}", but ${file} has no "#region ${part}" line`);
        if (!region.closed) warn(`${at}: ${file} has "#region ${part}" with no #endregion after it, so the code runs to the end of the file.`);
        code = region.code;
        firstLine = region.line;
      } else {
        code = code.replace(/\n$/, '');
      }
      const included = emptySource(file, 'code', '', firstLine);
      const block: MdNode = { type: 'code', lang: lang ?? languageOf(file), meta: meta ?? null, value: code, data: { wordsAt: at } };
      const tree: MdNode = { type: 'root', children: [block] };
      included.codeRuns = prepareCode(tree, this.#pageFor(included), warn);
      included.blocks = tree.children ?? [];
      this.#own(tree, included);
      source.includes.push({ start, end, source: included });
      return included.blocks;
    }

    if (meta !== undefined) {
      warn(`${at}: "meta" works with "lang", which shows ${file} as a code block, such as lang="md"; without it, the Markdown is shown, so "meta" is ignored.`);
    }
    const { body, bodyLine } = withoutFrontmatter(raw);
    const included: Source = { ...emptySource(file, mdx ? 'mdx' : 'md', body, bodyLine), end: body.length };
    // A file a component includes reads the component's values, but can't place what its tag holds.
    if (source.component) included.component = { ...source.component, children: false };
    const math = this.#context.math === true;
    const tree = mdx ? parseMdx(this.#pageFor(included), { math }) : ((math ? mdMathParser : mdParser).parse(body) as unknown as MdNode);
    if (part) {
      // The section is looked for in what this page shows, once the page's values are in and
      // `<show>` has taken out what they hide: a section inside a `<show>` then keeps its condition,
      // and a heading's id is the one it has here. Whether the file has it at all is read first.
      const written = mdx && findSection(tree, part, included) !== undefined;
      if (mdx) applyProps(tree, this.#pageFor(included));
      const section = findSection(tree, part, included);
      if (!section && written) {
        // Hidden here by its `<show>`, and shown on the pages whose values it holds for.
        included.end = 0;
        source.includes.push({ start, end, source: included });
        return [];
      }
      if (!section) {
        return refuse(`names the section "${part}", but ${file} has no heading ${mdx ? 'or <section> ' : ''}with that id`);
      }
      tree.children = section;
      included.start = section[0]?.position?.start.offset ?? 0;
      included.end = section.at(-1)?.position?.end.offset ?? included.start;
    }
    this.#prepare(tree, included, steps);
    source.includes.push({ start, end, source: included });
    return tree.children ?? [];
  }

  /**
   * What takes the place of a tag of one of the site's own components: the component's file, read
   * with the tag's values, with what the tag holds where the file has `{props.children}`. It is
   * wrapped in an `lgOwn` node, which the page shows as its content, and whose copy, when the
   * component has a Markdown form, is that form.
   */
  #component(slot: MdNode, source: Source, chain: Step[]): MdNode[] {
    const { page, warn, targets, noteLink, math } = this.#context;
    const use = componentUses.get(slot);
    if (!use) return [];
    const { component, at } = use;
    const tag = `<${component.name}>`;
    if (++this.#includes > MAX_INCLUDES) {
      throw new Error(
        `${at}: ${tag} would give ${page.file} more than ${MAX_INCLUDES} components and includes, counting each time one is used, through other files too. ` +
          `A page can have at most ${MAX_INCLUDES}.`,
      );
    }
    const steps: Step[] = [...chain, { file: component.file, how: 'uses' }];
    if (chain.some((step) => step.file === component.file)) {
      throw new Error(`${at}: ${tag} uses itself: ${trace(steps)}. A component can't use itself, directly or through other components.`);
    }
    if (chain.length > MAX_INCLUDE_DEPTH) {
      throw new Error(`${at}: ${tag} is nested ${chain.length} deep: ${trace(steps)}. Components and includes can nest at most ${MAX_INCLUDE_DEPTH} deep.`);
    }
    // Its file counts each time it is used, and so do the values it places, and those its Markdown
    // form places, which are counted before they are placed, so they can't grow past the limit.
    const fileBytes = Buffer.byteLength(component.body);
    const files = [{ file: component.file, body: component.body, bodyLine: component.bodyLine }];
    if (component.markdown) files.push(component.markdown);
    const placed = files.map((written) => ({ ...written, ...placedText(written.body, use.values) }));
    const valueBytes = placed.reduce((sum, written) => sum + written.bytes, 0);
    this.#includedBytes += fileBytes + valueBytes;
    if (this.#includedBytes > MAX_INCLUDED_BYTES) {
      // When the values are most of it, the message says which one, and where it is placed.
      const weight = (written: (typeof placed)[number]) => (written.most ? written.most.size * written.most.times : 0);
      const [top] = valueBytes > fileBytes ? [...placed].sort((a, b) => weight(b) - weight(a)) : [];
      throw new Error(
        `${at}: ${tag} would give ${page.file} more than ${MAX_INCLUDED_BYTES / (1024 * 1024)} MB of components and included text, counting a component's file, and the values it places, each time it is used. ` +
          `A page can have at most ${MAX_INCLUDED_BYTES / (1024 * 1024)} MB in all.` +
          (top?.most ? placedHint(top.most, top.file, top.bodyLine + lineAt(top.body, top.most.index) - 1) : ''),
      );
    }
    this.used.add(component);

    const values: ComponentValues = {
      component,
      values: use.values,
      origins: use.origins,
      children: true,
      trail: `in ${tag} at ${use.spot}${use.trail ? `, ${use.trail}` : ''}`,
    };
    const own: Source = { ...emptySource(component.file, 'mdx', component.body, component.bodyLine), end: component.body.length, component: values };
    const ownPage = this.#pageFor(own);
    const tree = parseMdx(ownPage, { math });
    if (component.inline) {
      // A component inside a sentence is words: its body becomes one line of them.
      const inlineOwn = (name: string) => this.#context.components?.get(name)?.inline === true;
      const why = `${tag} sits inside a sentence ("inline: true" in its frontmatter), so its body is words`;
      tree.children = [{ type: 'paragraph', children: toInline(tree.children ?? [], ownPage, inlineOwn, why) }];
    }
    this.#prepare(tree, own, steps);

    // What the tag holds goes where the file has `{props.children}`.
    const held = slot.children ?? [];
    const place = (parent: MdNode) => {
      if (!parent.children) return;
      parent.children = parent.children.flatMap((child) => {
        if (child.type !== 'lgChildren') {
          place(child);
          return [child];
        }
        // Inside a component that holds only some, such as <Cards>, what the tag holds must be those.
        const holds = parent.type === 'mdxJsxFlowElement' ? COMPONENTS[parent.name ?? '']?.holds : undefined;
        const wrong = holds ? held.find((node) => node.type !== 'mdxJsxFlowElement' || !holds.includes(node.name ?? '')) : undefined;
        if (holds && wrong) {
          throw new Error(
            `${this.placeOf(wrong)}: ${tag} puts what it holds inside <${parent.name}>, which can only hold ${holds.map((name) => `<${name}>`).join(' and ')}, so this can't be there.`,
          );
        }
        return held;
      });
    };
    place(tree);
    if (held.length > 0 && !/\bprops\.children\b/.test(component.body)) {
      warn(`${at}: ${tag} holds content, but ${component.file} has no {props.children} to place it, so it is left out.`);
    }

    let content = tree.children ?? [];
    if (component.inline) content = content[0]?.type === 'paragraph' ? (content[0].children ?? []) : [];
    const wrapper: MdNode = { type: 'lgOwn', position: slot.position, children: content };
    if (component.markdown) {
      const parse = (markdown: string) => ((math ? mdMathParser : mdParser).parse(markdown) as unknown as MdNode);
      wrapper.data = { copy: markdownForm(values, held, { targets, noteLink, parse }) };
    }
    if (source !== this.root) this.#sourceOf.set(wrapper, source);
    return [wrapper];
  }
}

function emptySource(file: string, format: Source['format'], body: string, bodyLine: number): Source {
  return { file, format, body, bodyLine, edits: [], codeRuns: [], includes: [], start: 0, end: 0, blocks: [] };
}

/** The line of `text` that the character at `index` is on, counted from 1. */
function lineAt(text: string, index: number): number {
  let line = 1;
  for (let at = text.indexOf('\n'); at !== -1 && at < index; at = text.indexOf('\n', at + 1)) line++;
  return line;
}

/** A size in bytes, in words: `640 bytes`, `16 KB`, `1.5 MB`. */
function sizeText(bytes: number): string {
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${Number((bytes / (1024 * 1024)).toFixed(1))} MB`;
}

/** What a message about a page's limit adds when a value placed many times is most of it: where, and what to write instead. */
function placedHint(most: MostPlaced, file: string, line: number): string {
  const times = most.times === 1 ? 'once' : `${most.times} times`;
  return (
    ` ${file}:${line} places "${most.name}", ${sizeText(most.size)} long, ${times}. Place it fewer times, or pass a shorter value: ` +
    `a value written more than once inside backticks, and passed on to another component, grows with each component it goes through.`
  );
}

const INCLUDE_TAG = /^<include((?:\s+[A-Za-z_:][\w:.-]*(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*>([^<]*)<\/include\s*>$/;
const ATTRIBUTE = /([A-Za-z_:][\w:.-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

/** Reads `<include …>path</include>` written as a whole paragraph or HTML block of a Markdown file. */
export function readIncludeTag(written: string): { path: string; props: Props } | undefined {
  const tag = written.trim();
  if (!tag.startsWith('<include') || !tag.endsWith('>')) return undefined;
  const match = INCLUDE_TAG.exec(tag);
  if (!match) return undefined;
  const props: Props = {};
  for (const attribute of (match[1] ?? '').matchAll(ATTRIBUTE)) {
    const name = attribute[1] ?? '';
    props[name] = attribute[2] ?? attribute[3] ?? attribute[4] ?? true;
  }
  return { path: (match[2] ?? '').trim(), props };
}

/**
 * The part of a Markdown file under the heading with this id, up to the next heading of the same
 * level or higher, the heading included. The id is the heading's `[#id]`, or the one made from its
 * words, as the page would make it. In an `.mdx` file, `<section id="…">` is looked for first, and
 * what it holds is the part.
 */
function findSection(tree: MdNode, id: string, source: Source): MdNode[] | undefined {
  const section = source.format === 'mdx' ? findElement(tree, (node) => node.name === 'section' && attributeOf(node, 'id') === id) : undefined;
  // A section written on one line holds words, which become a paragraph of their own.
  if (section?.type === 'mdxJsxTextElement') return [{ type: 'paragraph', children: section.children ?? [], position: section.position }];
  if (section) return section.children ?? [];
  const byHand = new Set<string>();
  const headings: { node: MdNode; parent: MdNode | undefined; text: string; id?: string }[] = [];
  walk(tree, (node, parent) => {
    if (node.type === 'heading') {
      const words = headingWords(node, source.body);
      if (words.id !== undefined) byHand.add(words.id);
      headings.push({ node, parent, ...words });
      return false;
    }
    const handId = attributeOf(node, 'id');
    if (handId !== undefined) byHand.add(handId);
  });
  const slug = createSlugger();
  for (const heading of headings) {
    let headingId = heading.id;
    if (headingId === undefined) {
      headingId = slug(heading.text);
      while (byHand.has(headingId)) headingId = slug(heading.text);
    }
    if (headingId !== id) continue;
    const siblings = heading.parent?.children ?? [];
    const from = siblings.indexOf(heading.node);
    const depth = heading.node.depth ?? 1;
    let to = from + 1;
    while (to < siblings.length) {
      const next = siblings[to];
      if (next?.type === 'heading' && (next.depth ?? 1) <= depth) break;
      to++;
    }
    return siblings.slice(from, to);
  }
  return undefined;
}

/** The first node in a tree that `test` picks, parents before children. */
function findElement(tree: MdNode, test: (node: MdNode) => boolean): MdNode | undefined {
  if (test(tree)) return tree;
  for (const child of tree.children ?? []) {
    const found = findElement(child, test);
    if (found) return found;
  }
  return undefined;
}

/** An MDX element's attribute written as plain text, such as `id="install"`. */
function attributeOf(node: MdNode, name: string): string | undefined {
  if (node.type !== 'mdxJsxFlowElement' && node.type !== 'mdxJsxTextElement') return undefined;
  const value = node.attributes?.find((attribute) => attribute.type === 'mdxJsxAttribute' && attribute.name === name)?.value;
  return typeof value === 'string' ? value : undefined;
}

/**
 * A `#region name` or `#endregion` line, in any comment style: `// #region name`, `# #region`,
 * `/* #region name *\/`, `<!-- #region name -->`, `-- #region`, or `#region name` on its own as in
 * C# and Python. Only marks and spaces can come before it.
 */
const REGION_LINE = /^[ \t]*(?:[^\p{L}\p{N}\s]+|rem\b)?[ \t]*#(end)?region\b[ \t]*(.*)$/iu;
const REGION_NAME = /^[\p{L}\p{N}_.]+(?:-[\p{L}\p{N}_.]+)*/u;

function regionLine(line: string): { end: boolean; name: string } | undefined {
  const match = REGION_LINE.exec(line);
  if (!match) return undefined;
  return { end: match[1] !== undefined, name: REGION_NAME.exec((match[2] ?? '').trim())?.[0] ?? '' };
}

/**
 * The lines between `#region name` and its `#endregion`, without the lines that mark regions
 * inside it, and the line of the file the first of them is on. A region left open runs to the end
 * of the file.
 */
export function findRegion(code: string, name: string): { code: string; line: number; closed: boolean } | undefined {
  const lines = code.split('\n');
  const first = lines.findIndex((line) => {
    const mark = regionLine(line);
    return mark !== undefined && !mark.end && mark.name === name;
  });
  if (first === -1) return undefined;
  const kept: string[] = [];
  let depth = 1;
  for (const line of lines.slice(first + 1)) {
    const mark = regionLine(line);
    if (!mark) {
      kept.push(line);
      continue;
    }
    if (!mark.end) depth++;
    else if (mark.name === name || --depth === 0) return { code: kept.join('\n'), line: first + 2, closed: true };
  }
  return { code: kept.join('\n').replace(/\n$/, ''), line: first + 2, closed: false };
}

/** A code file's language, from its extension, or its name when it has none, such as `Dockerfile`. */
function languageOf(file: string): string {
  const name = posix.basename(file).toLowerCase();
  const extension = posix.extname(name);
  return extension ? extension.slice(1) : name;
}

/**
 * Text that takes the place of something written at `start`, inside a list or a quote: the lines
 * after the first get the same lead the first one had, so they stay inside it.
 */
export function followLead(text: string, body: string, start: number): string {
  const lineStart = body.lastIndexOf('\n', start - 1) + 1;
  const lead = body.slice(lineStart, start).replace(/[^>\s]/g, ' ');
  return text
    .split('\n')
    .map((line, i) => (i === 0 ? line : line === '' ? lead.trimEnd() : lead + line))
    .join('\n');
}
