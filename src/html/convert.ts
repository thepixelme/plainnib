import { MAX_NESTING } from '../limits.ts';
import { el, paragraph, text, type MdNode, type Position } from '../markdown/nodes.ts';
import { isSafeUrl } from '../markdown/snippet.ts';
import { HTML_NAMESPACE, type HtmlNode } from './parse5.ts';

/*
 * Turns an HTML file, as parse5 reads it, into the Markdown tree a Markdown page makes, so that
 * headings, links, images, code and tables go through the same steps as a written page's: ids, the
 * table of contents, search, the link check, highlighting and the Markdown copy. Nothing of the
 * file is copied as it was. Each element is looked up in the lists below and rewritten as the node
 * it stands for, and its attributes are read only where a node needs one: a link's `href` and
 * `title`, an image's `src`, `alt` and `title`, an `id`, a list's `start`, a code block's language
 * from its `class`, a table cell's `colspan`, `rowspan` and `align`, and an abbreviation's `title`.
 * Everything else, `class` and `style` and event handlers included, is never read, so it can't
 * reach the page.
 */

/**
 * Elements left out with all they hold: what runs code or styles the page, other pages and media
 * shown inside it, forms' controls, and what isn't shown at all. Their text is a script's, a
 * style's, a control's label or what a browser shows when it can't show the element, not the
 * page's content. A `<form>`, a `<label>` and a `<fieldset>` are kept for the text around their
 * controls.
 */
const DROPPED = new Set([
  'script', 'style', 'noscript', 'template', 'iframe', 'frame', 'frameset', 'noframes', 'object', 'embed', 'applet',
  'param', 'canvas', 'svg', 'audio', 'video', 'source', 'track', 'map', 'area', 'input', 'button', 'select',
  'option', 'optgroup', 'datalist', 'textarea', 'output', 'progress', 'meter', 'dialog', 'head', 'title', 'meta',
  'link', 'base', 'slot', 'portal', 'fencedframe', 'selectedcontent',
]);

/** Elements that are kept as the element they are, around the inline text they hold: `<mark>`, `<sub>` and the like. */
const INLINE_ELEMENTS = new Set(['mark', 'sub', 'sup', 'small', 'u', 'ins', 'abbr']);

/** Elements where a page's own `<header>`, `<nav>` and `<footer>` stop being the page's, and become part of its content. */
const SECTIONS = new Set(['article', 'aside', 'main', 'section']);

/**
 * Elements kept only for what they hold that browsers show as blocks, such as `<div>` and
 * `<section>`. Each starts and ends a line, as in a browser, so the words of blocks side by side
 * don't run together.
 */
const BOXES = new Set(['address', 'article', 'aside', 'body', 'center', 'div', 'fieldset', 'footer', 'form', 'header', 'hgroup', 'html', 'main', 'nav', 'search', 'section']);

/** Every element browsers show as a block, or as a table's row or cell: in an element read as plain text, each is set apart from the words around it. */
const BLOCKS = new Set([
  ...BOXES, 'blockquote', 'caption', 'dd', 'details', 'dialog', 'dir', 'dl', 'dt', 'figcaption', 'figure', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'hr', 'legend', 'li', 'listing', 'menu', 'ol', 'p', 'plaintext', 'pre', 'summary', 'table', 'tbody', 'td', 'tfoot', 'th', 'thead', 'tr', 'ul', 'xmp',
]);

/** Ids the theme gives its own parts, which an element of the content mustn't take. */
const THEME_IDS = new Set(['sidebar', 'content', 'search-results', 'plainnib-text']);

/** What an id is kept as: letters, digits and `_ . : -`, at most 128 characters. */
const ID = /^[\p{L}\p{M}\p{N}_.:-]{1,128}$/u;
/** What a code block's language is read as, from a `language-…` or `lang-…` class. */
const LANGUAGE = /(?:^|\s)lang(?:uage)?-([\w+#.-]{1,40})(?=\s|$)/i;
/** The whitespace HTML collapses, which isn't every space Unicode has: a no-break space stays. */
const WHITESPACE = /[\t\n\f\r ]+/g;

/** The MathML namespace, whose elements' text is kept, and whose `annotation`s are left out. */
const MATHML_NAMESPACE = 'http://www.w3.org/1998/Math/MathML';

/**
 * How many elements deep a file is read. Real pages stay far below it, even those a program
 * wrote; past it, what an element holds is shown as plain text, so a file of elements nested a
 * million deep can't run the build out of stack.
 */
export const MAX_HTML_DEPTH = 256;
/**
 * How many bold, italic and other inline elements can sit inside each other. Past it, the inner
 * ones keep their words but not their look: writing the Markdown copy of formatting nested a few
 * hundred deep takes minutes.
 */
export const MAX_INLINE_NESTING = 16;
/** How many cells a file's `colspan` and `rowspan` can add to its tables, in all. Past it, they count as 1. */
export const MAX_SPANNED_CELLS = 100_000;
/** The widest `colspan` and tallest `rowspan` read, as browsers read them. */
const MAX_COLSPAN = 1000;
const MAX_ROWSPAN = 65_534;

/** What an HTML file gives its page. */
export interface HtmlContent {
  /** From `<title>`, or else from the content's first `<h1>`. None when there is neither. */
  title?: string;
  /** From `<meta name="description">`, or empty. */
  description: string;
  /** The content, as Markdown blocks. Ids are as the file writes them, and taken when the page is made (see src/html/pages.ts). */
  blocks: MdNode[];
}

/**
 * Reads a document parse5 made into its page's title, description and content. `file` names it in
 * warnings. Its tables' cells count toward `most`, the parts a page can have: a table makes a cell
 * for each of its columns in each row, so a few wide rows and many short ones could make far more
 * cells than the file has, and reading stops with `TooManyParts` once they are more than that.
 */
export function readHtmlContent(document: HtmlNode, file: string, warn: (message: string) => void, most = Infinity): HtmlContent {
  return new HtmlReader(document, file, warn, most).read();
}

/** What reading a file stops with when its tables alone would give its page more parts than it can have. */
export class TooManyParts extends Error {
  /** How many parts the page would have at least: the cells of its tables, as far as they were read. */
  readonly parts: number;

  constructor(parts: number) {
    super(`The page would have at least ${parts} parts.`);
    this.parts = parts;
  }
}

/** A table being read: its rows of cells, and the columns cells from rows above still take. */
interface TableCell {
  children: MdNode[];
  align: string | null;
}

class HtmlReader {
  readonly #document: HtmlNode;
  readonly #file: string;
  readonly #warn: (message: string) => void;
  /** The `<h1>` the title is taken from, or that repeats it, which the content leaves out. */
  #titleHeading: HtmlNode | undefined;
  /** How many lists, quotes and the like hold the element being read. */
  #nesting = 0;
  /** How many bold, italic and other inline elements hold the element being read. */
  #inlineNesting = 0;
  /** Whether a link holds the element being read, so another link inside it keeps only its words. */
  #inLink = false;
  /** How many cells `colspan` and `rowspan` have added so far. */
  #spanned = 0;
  /** How many cells the tables read so far have, and how many the page can have. */
  #cells = 0;
  readonly #most: number;
  /** What has been warned about, so each is said once for the file. */
  #tooDeep = false;
  #tooWide = false;
  /** The images left out for their addresses, and the line of the first. */
  #leftOut = 0;
  #leftOutLine: number | undefined;

  constructor(document: HtmlNode, file: string, warn: (message: string) => void, most: number) {
    this.#document = document;
    this.#file = file;
    this.#warn = warn;
    this.#most = most;
  }

  read(): HtmlContent {
    const titleElement = find(this.#document, (node) => isHtml(node, 'title'));
    let title = titleElement ? collapse(textOf(titleElement)).trim() : '';
    const meta = find(this.#document, (node) => isHtml(node, 'meta') && attr(node, 'name')?.trim().toLowerCase() === 'description');
    const description = collapse(meta ? (attr(meta, 'content') ?? '') : '').trim();

    // The page's only <main>, else its only <article>, else its <body> without the page's own header, nav and footer.
    const shown = (name: string) => findAll(this.#document, (node) => isHtml(node, name));
    const mains = shown('main');
    const articles = shown('article');
    const content = mains.length === 1 ? mains[0] : articles.length === 1 ? articles[0] : find(this.#document, (node) => isHtml(node, 'body'));
    const whole = content !== undefined && mains.length !== 1 && articles.length !== 1;

    // The title's <h1> isn't shown twice: the first <h1> gives the title when <title> doesn't, and is left out when it repeats it.
    const h1 = content ? find(content, (node) => isHtml(node, 'h1'), whole) : undefined;
    if (h1) {
      const words = collapse(textOf(h1)).trim();
      if (!title) title = words;
      if (words === title) this.#titleHeading = h1;
    }
    const blocks = content ? this.#flow(content.childNodes ?? [], 0, whole) : [];
    if (this.#leftOut > 0) {
      const images = this.#leftOut === 1 ? 'An image is' : `${this.#leftOut} images are`;
      this.#warn(
        `${this.#file}${lineAt(this.#leftOutLine)}: ${images} left out, as ${this.#leftOut === 1 ? 'its address isn\'t' : 'their addresses aren\'t'} a web address or a file of the site, ` +
          'such as a data: address. Save each image as a file in the content folder, and point to it, as in <img src="images/chart.png">.',
      );
    }
    return { ...(title ? { title } : {}), description, blocks };
  }

  /**
   * Reads what an element holds as blocks: its inline content, in paragraphs between its blocks.
   * With `whole`, the content is a whole `<body>`, whose own header, nav and footer are left out.
   */
  #flow(nodes: HtmlNode[], depth: number, whole = false): MdNode[] {
    const out: MdNode[] = [];
    let run: MdNode[] = [];
    const flush = () => {
      for (const words of paragraphs(run)) {
        // A run with nothing to show but anchors, such as <a id="x"></a> between blocks, stays an anchor, without a paragraph around it.
        if (words.every(isAnchor)) append(out, words);
        else out.push(paragraph(words));
      }
      run = [];
    };
    for (const made of this.#collect(nodes, depth, whole)) {
      if (isPhrasing(made)) {
        run.push(made);
      } else {
        flush();
        out.push(made);
      }
    }
    flush();
    return out;
  }

  /** Reads what an element holds as one line of inline content, with its blocks joined by line breaks. */
  #inline(nodes: HtmlNode[], depth: number): MdNode[] {
    return this.#collect(nodes, depth).flatMap((made, i, all) => {
      if (isPhrasing(made)) return [made];
      // A block inside inline content, such as a <div> in a link, gets a line of its own.
      const words = flatten(made);
      return [...(i > 0 ? [lineBreak()] : []), ...words, ...(i < all.length - 1 ? [lineBreak()] : [])];
    });
  }

  /** Reads inline content that stands alone, as a paragraph or a table cell does: without spaces at its ends. */
  #words(nodes: HtmlNode[], depth: number): MdNode[] {
    return tidy(this.#inline(nodes, depth));
  }

  /**
   * Reads each node in turn, into blocks and inline content, mixed, added to the end of `out`.
   * What elements kept only for their words hold is read into `out` itself, not copied up from
   * each one, so a file of thousands of lines inside hundreds of `<div>`s is read in one pass.
   */
  #collect(nodes: HtmlNode[], depth: number, whole = false, out: MdNode[] = []): MdNode[] {
    for (const node of nodes) {
      if (node.nodeName === '#text') {
        const value = collapse(node.value ?? '');
        if (value) out.push(text(value));
      } else if (node.tagName !== undefined) {
        this.#element(node, depth + 1, whole, out);
      }
    }
    return out;
  }

  /** Reads one element into the nodes it stands for, with its id kept, at the end of `out`. */
  #element(node: HtmlNode, depth: number, whole: boolean, out: MdNode[]): void {
    const tag = node.tagName ?? '';
    if (attr(node, 'hidden') !== undefined) return;
    if (node.namespaceURI !== HTML_NAMESPACE) {
      // MathML's text is kept, but not the other forms of a formula it holds. Nothing of SVG is kept.
      if (node.namespaceURI !== MATHML_NAMESPACE || tag === 'annotation' || tag === 'annotation-xml') return;
      // Its elements count toward the depth as HTML's do, so a formula nested thousands deep can't run the build out of stack.
      if (depth > MAX_HTML_DEPTH) return append(out, this.#tooDeepText(node));
      const alt = tag === 'math' ? collapse(attr(node, 'alttext') ?? '').trim() : '';
      if (alt) out.push(text(alt));
      else this.#collect(node.childNodes ?? [], depth, false, out);
      return;
    }
    if (DROPPED.has(tag)) return;
    if (whole && (tag === 'header' || tag === 'nav' || tag === 'footer')) return;
    const id = idOf(node);
    if (node === this.#titleHeading) {
      if (id) out.push(anchor(id));
      return;
    }
    if (depth > MAX_HTML_DEPTH) return append(out, this.#tooDeepText(node));
    const made = this.#made(node, tag, depth);
    if (made) return append(out, id ? withId(made, id) : made);
    // Everything else is a box around what it holds: <div>, <section>, <span>, <form>, <label>, and elements of a page's own.
    // A block among them still starts and ends a line, as a browser shows it, and its id goes on what it holds first.
    const box = BOXES.has(tag);
    if (box) out.push(line());
    const start = out.length;
    if (id) out.push(anchor(id));
    this.#collect(node.childNodes ?? [], depth, whole && !SECTIONS.has(tag), out);
    if (id && takesId(out, start + 1, id)) out[start] = text('');
    if (box) out.push(line());
  }

  /** The nodes an element of HTML's own stands for, before its id is added. Nothing for an element kept only for what it holds. */
  #made(node: HtmlNode, tag: string, depth: number): MdNode[] | undefined {
    const kids = node.childNodes ?? [];
    const position = positionOf(node);
    switch (tag) {
      case 'p':
        // Two line breaks in a row part paragraphs, as they do between blocks.
        return paragraphs(this.#inline(kids, depth)).flatMap((words) => block(words, paragraph));
      case 'legend':
      case 'caption':
        return block(this.#words(kids, depth), paragraph);
      case 'h1':
      case 'h2':
      case 'h3':
      case 'h4':
      case 'h5':
      case 'h6': {
        // Marked as made, so `[#id]` at its end is text, as everything in the file is.
        return block(this.#words(kids, depth), (words) => ({ type: 'heading', depth: Number(tag[1]), children: words, position, data: { made: true } }));
      }
      case 'ul':
      case 'ol':
      case 'menu':
      case 'dir':
        return this.#nested(node, depth, () => [this.#list(node, depth, tag === 'ol')]);
      case 'li':
        // An item outside a list is shown as a list of one.
        return this.#nested(node, depth, () => [{ type: 'list', ordered: false, spread: false, children: [this.#item(kids, depth)] }]);
      case 'blockquote':
        return this.#nested(node, depth, () => [{ type: 'blockquote', children: this.#flow(kids, depth) }]);
      case 'pre':
      case 'listing':
      case 'xmp':
      case 'plaintext':
        return [this.#code(node)];
      case 'hr':
        return [{ type: 'thematicBreak' }];
      case 'table':
        return this.#nested(node, depth, () => this.#table(node, depth));
      case 'figure':
        return this.#nested(node, depth, () => [el('figure', {}, this.#flow(kids, depth))]);
      case 'dl':
        return this.#nested(node, depth, () => [el('dl', {}, this.#flow(kids, depth))]);
      case 'dd':
        return this.#nested(node, depth, () => [el('dd', {}, this.#flow(kids, depth))]);
      case 'details': {
        const summary = kids.find((kid) => isHtml(kid, 'summary'));
        const rest = kids.filter((kid) => kid !== summary);
        const props = attr(node, 'open') === undefined ? {} : { open: true };
        return this.#nested(node, depth, () => [el('details', props, [...(summary ? [named('summary', this.#words(summary.childNodes ?? [], depth + 1))] : []), ...this.#flow(rest, depth)])]);
      }
      case 'dt':
      case 'figcaption':
      case 'summary':
        return block(this.#words(kids, depth), (words) => named(tag, words));
      case 'br':
        return [lineBreak()];
      case 'wbr':
        return [];
      case 'img':
        return this.#image(node);
      case 'a':
        return this.#link(node, depth);
      case 'strong':
      case 'b':
        return this.#styled(node, depth, (children) => ({ type: 'strong', children }));
      case 'em':
      case 'i':
      case 'cite':
      case 'dfn':
      case 'var':
        return this.#styled(node, depth, (children) => ({ type: 'emphasis', children }));
      case 's':
      case 'strike':
      case 'del':
        return this.#styled(node, depth, (children) => ({ type: 'delete', children }));
      case 'code':
      case 'tt':
      case 'samp':
      case 'kbd': {
        const value = collapse(textOf(node)).trim();
        if (!value) return [];
        return [{ type: 'inlineCode', value, ...(tag === 'kbd' ? { data: { hName: 'kbd' } } : {}) }];
      }
      case 'q':
        return [text('“'), ...this.#inline(kids, depth), text('”')];
      case 'acronym':
        return this.#styled(node, depth, (children) => el('abbr', titleOf(node), children));
      default:
        if (INLINE_ELEMENTS.has(tag)) return this.#styled(node, depth, (children) => el(tag, tag === 'abbr' ? titleOf(node) : {}, children));
        return undefined;
    }
  }

  /**
   * Reads an element that holds blocks inside another's, such as a list in a list. Past
   * `MAX_NESTING` of them, what it holds is shown as plain text, once warned.
   */
  #nested(node: HtmlNode, depth: number, read: () => MdNode[]): MdNode[] {
    if (this.#nesting >= MAX_NESTING) return this.#tooDeepText(node);
    this.#nesting++;
    try {
      return read();
    } finally {
      this.#nesting--;
    }
  }

  /** Reads an inline element that styles its words, such as `<b>`. Past `MAX_INLINE_NESTING` of them, only the words are kept, once warned. */
  #styled(node: HtmlNode, depth: number, make: (children: MdNode[]) => MdNode): MdNode[] {
    if (this.#inlineNesting >= MAX_INLINE_NESTING) {
      this.#warnTooDeep(node);
      return this.#inline(node.childNodes ?? [], depth);
    }
    this.#inlineNesting++;
    try {
      return around(this.#inline(node.childNodes ?? [], depth), make);
    } finally {
      this.#inlineNesting--;
    }
  }

  #tooDeepText(node: HtmlNode): MdNode[] {
    this.#warnTooDeep(node);
    const words = collapse(textOf(node)).trim();
    return words ? [text(words)] : [];
  }

  #warnTooDeep(node: HtmlNode): void {
    if (this.#tooDeep) return;
    this.#tooDeep = true;
    this.#warn(
      `${this.#file}${lineAt(node.sourceCodeLocation?.startLine)}: elements are nested too deeply here: more than ${MAX_HTML_DEPTH} elements, ` +
        `${MAX_NESTING} lists, quotes and tables, or ${MAX_INLINE_NESTING} bold, italic and other inline elements inside each other. What is deeper is shown as plain text.`,
    );
  }

  #list(node: HtmlNode, depth: number, ordered: boolean): MdNode {
    const items: MdNode[] = [];
    let stray: HtmlNode[] = [];
    const strayItem = () => {
      // What a list holds besides its items, such as text or a <div>, is shown as an item of its own.
      if (stray.some((kid) => kid.tagName !== undefined || collapse(kid.value ?? '').trim() !== '')) items.push(this.#item(stray, depth));
      stray = [];
    };
    for (const kid of node.childNodes ?? []) {
      if (isHtml(kid, 'li') && attr(kid, 'hidden') === undefined) {
        strayItem();
        const id = idOf(kid);
        const item = this.#item(kid.childNodes ?? [], depth + 1);
        if (id) item.data = { hProperties: { id } };
        items.push(item);
      } else {
        stray.push(kid);
      }
    }
    strayItem();
    const start = ordered ? /^\d{1,9}$/.exec(attr(node, 'start')?.trim() ?? '')?.[0] : undefined;
    const list: MdNode & { start?: number } = { type: 'list', ordered, spread: false, children: items };
    if (start !== undefined) list.start = Number(start);
    return list;
  }

  #item(nodes: HtmlNode[], depth: number): MdNode {
    const children = this.#flow(nodes, depth);
    // An item of a paragraph, and maybe a list in it, is shown without the paragraph's spacing, as in a list written in Markdown.
    return { type: 'listItem', spread: children.slice(1).some((child) => child.type !== 'list'), children };
  }

  /** A `<pre>` as a code block, shown exactly: its text, with its language from a `language-…` class on it or on its `<code>`. */
  #code(node: HtmlNode): MdNode {
    const elements = (node.childNodes ?? []).filter((kid) => kid.tagName !== undefined);
    const code = elements.length === 1 && isHtml(elements[0], 'code') ? elements[0] : undefined;
    const lang = LANGUAGE.exec(`${attr(node, 'class') ?? ''} ${code ? (attr(code, 'class') ?? '') : ''}`)?.[1] ?? '';
    const value = textOf(node).replace(/\r\n?/g, '\n').replace(/\n$/, '');
    // Its code is set, so no title, tabs or `[!code]` marks are read from it, as for a code block in an API file.
    return { type: 'code', lang: lang || null, meta: null, value, position: positionOf(node), data: { code: { lang, code: value, lines: [] } } };
  }

  #image(node: HtmlNode): MdNode[] {
    const src = (attr(node, 'src') ?? '').trim();
    const alt = collapse(attr(node, 'alt') ?? '').trim();
    if (!src || !isSafeUrl(src)) {
      if (src) {
        this.#leftOut++;
        this.#leftOutLine ??= node.sourceCodeLocation?.startLine;
      }
      // Its words stay, as for an image Markdown from a file leaves out.
      return alt ? [text(alt)] : [];
    }
    const title = collapse(attr(node, 'title') ?? '').trim();
    return [{ type: 'image', url: src, alt, title: title || null, position: positionOf(node) }];
  }

  #link(node: HtmlNode, depth: number): MdNode[] {
    const href = (attr(node, 'href') ?? '').trim();
    // A name was an anchor's id before ids were.
    const name = attr(node, 'id') === undefined ? attr(node, 'name')?.trim() : undefined;
    const before = name && ID.test(name) && !THEME_IDS.has(name) ? [anchor(name)] : [];
    const inLink = this.#inLink;
    this.#inLink = true;
    const words = this.#inline(node.childNodes ?? [], depth);
    this.#inLink = inLink;
    // A link that would run code or open an app keeps only its words, as a link Markdown from a file has is.
    if (!href || inLink || !isSafeUrl(href)) return [...before, ...words];
    const title = collapse(attr(node, 'title') ?? '').trim();
    return [...before, ...around(words, (children) => ({ type: 'link', url: href, title: title || null, children, position: positionOf(node) }))];
  }

  /**
   * A table as a Markdown table: its first row is the header, and a cell that spans columns or
   * rows is followed by empty cells where it reaches, so each row has a cell for each column.
   * What a cell holds is shown as one line, its blocks joined by line breaks. The caption becomes
   * a paragraph before it.
   */
  #table(node: HtmlNode, depth: number): MdNode[] {
    const kids = node.childNodes ?? [];
    const caption = kids.find((kid) => isHtml(kid, 'caption'));
    const sections = (name: string) => kids.filter((kid) => isHtml(kid, name)).flatMap((kid) => kid.childNodes ?? []);
    // Rows in the order browsers show them: the head's, then the body's and loose rows as written, then the foot's.
    const body = kids.flatMap((kid) => (isHtml(kid, 'tbody') ? (kid.childNodes ?? []) : [kid]));
    const rows = [...sections('thead'), ...body, ...sections('tfoot')].filter((kid) => isHtml(kid, 'tr') && attr(kid, 'hidden') === undefined);
    const grid: (TableCell | undefined)[][] = [];
    /** How many more rows each column is taken in, by a cell with `rowspan` above. */
    const taken: number[] = [];
    /** The most cells a row has, which every row is given. */
    let width = 1;
    for (const row of rows) {
      const cells: (TableCell | undefined)[] = [];
      let column = 0;
      const skipTaken = () => {
        while ((taken[column] ?? 0) > 0) {
          cells.push(undefined);
          taken[column] = (taken[column] ?? 1) - 1;
          column++;
        }
      };
      for (const cell of row.childNodes ?? []) {
        if (!isHtml(cell, 'td') && !isHtml(cell, 'th')) continue;
        skipTaken();
        const id = idOf(cell);
        // A cell is three elements inside the table: browsers put every row in a <tbody>, <thead> or <tfoot>.
        const words = this.#words(cell.childNodes ?? [], depth + 3);
        cells.push({ children: id ? [anchor(id), ...words] : words, align: alignOf(cell) });
        const across = this.#span(cell, 'colspan', MAX_COLSPAN);
        const down = this.#span(cell, 'rowspan', MAX_ROWSPAN);
        for (let i = 0; i < across; i++) {
          if (i > 0) cells.push(undefined);
          if (down > 1) taken[column + i] = Math.max(taken[column + i] ?? 0, Math.min(down - 1, rows.length));
        }
        column += across;
      }
      skipTaken();
      // Columns still taken past the row's last cell count down too.
      for (let i = column; i < taken.length; i++) {
        if ((taken[i] ?? 0) > 0) {
          while (cells.length < i) cells.push(undefined);
          cells.push(undefined);
          taken[i] = (taken[i] ?? 1) - 1;
        }
      }
      grid.push(cells);
      width = Math.max(width, cells.length);
      // Every row gets a cell for each column, so a table can have far more cells than the file: one wide row and many short ones.
      if (this.#cells + grid.length * width > this.#most) throw new TooManyParts(this.#cells + grid.length * width);
    }
    this.#cells += grid.length * width;
    const before = caption ? block(this.#words(caption.childNodes ?? [], depth + 1), paragraph) : [];
    if (grid.length === 0) return before;
    // Each column is aligned as its first cell that says how.
    const align: (string | null)[] = Array.from({ length: width }, () => null);
    for (const cells of grid) {
      for (const [i, cell] of cells.entries()) if (align[i] === null && cell?.align) align[i] = cell.align;
    }
    const table: MdNode & { align: (string | null)[] } = {
      type: 'table',
      align,
      position: positionOf(node),
      children: grid.map((cells) => ({
        type: 'tableRow',
        children: Array.from({ length: width }, (_, i) => ({ type: 'tableCell', children: cells[i]?.children ?? [] })),
      })),
    };
    return [...before, table];
  }

  /** A cell's `colspan` or `rowspan`, while the file's tables may still grow by spans. */
  #span(cell: HtmlNode, name: string, most: number): number {
    const written = /^\s*(\d+)/.exec(attr(cell, name) ?? '')?.[1];
    const span = Math.min(Math.max(written === undefined ? 1 : Number(written), 1), most);
    if (span === 1) return 1;
    if (this.#spanned + span > MAX_SPANNED_CELLS) {
      if (!this.#tooWide) {
        this.#tooWide = true;
        this.#warn(
          `${this.#file}${lineAt(cell.sourceCodeLocation?.startLine)}: the tables' colspan and rowspan would add more than ${MAX_SPANNED_CELLS.toLocaleString('en-US')} cells, ` +
            'so from here on they count as 1.',
        );
      }
      return 1;
    }
    this.#spanned += span;
    return span;
  }
}

/** An element of HTML's own with this tag name. */
function isHtml(node: HtmlNode | undefined, tag: string): node is HtmlNode {
  return node?.tagName === tag && node.namespaceURI === HTML_NAMESPACE;
}

function attr(node: HtmlNode, name: string): string | undefined {
  return node.attrs?.find((each) => each.name === name)?.value;
}

/** An element's id, when it is one a page can have. A name the theme gives its own parts isn't. */
function idOf(node: HtmlNode): string | undefined {
  const id = attr(node, 'id')?.trim();
  return id && ID.test(id) && !THEME_IDS.has(id) ? id : undefined;
}

function titleOf(node: HtmlNode): Record<string, string> {
  const title = collapse(attr(node, 'title') ?? '').trim();
  return title ? { title } : {};
}

/** A table cell's alignment, from `align` or from `text-align` in its style, the only part of a style read. */
function alignOf(cell: HtmlNode): string | null {
  const written = attr(cell, 'align') ?? /(?:^|;)\s*text-align\s*:\s*([a-z]+)/i.exec(attr(cell, 'style') ?? '')?.[1];
  const align = written?.trim().toLowerCase();
  return align === 'left' || align === 'center' || align === 'right' ? align : null;
}

function positionOf(node: HtmlNode): Position | undefined {
  const line = node.sourceCodeLocation?.startLine;
  // Only the line: there are no offsets into a Markdown body to edit.
  return line === undefined ? undefined : { start: { line }, end: { line } };
}

const lineAt = (line: number | undefined) => (line === undefined ? '' : `:${line}`);

function collapse(value: string): string {
  return value.replace(WHITESPACE, ' ');
}

const lineBreak = (): MdNode => ({ type: 'break' });

/**
 * Marks where a block kept only for what it holds starts or ends, such as a `<div>`: the line
 * ends there, as in a browser. Where the line has just started, at the start of a paragraph or
 * after a line break, it ends no line, so `<div>A<br></div>` and an empty `<div></div>` add none.
 * `lines` turns the marks into line breaks; none is left in the content read.
 */
const LINE = 'lgLine';
const line = (): MdNode => ({ type: LINE });

/** Adds `nodes` to the end of `out`, one at a time: a file can make more of them than a function takes arguments. */
function append(out: MdNode[], nodes: MdNode[]): void {
  for (const node of nodes) out.push(node);
}

/** An empty element that only marks a place with an id, as `<a id="x"></a>` does. The Markdown copy leaves it out. */
function anchor(id: string): MdNode {
  return { type: 'lgElement', data: { hName: 'a', hProperties: { id }, copy: [] }, children: [] };
}

function isAnchor(node: MdNode): boolean {
  return node.type === 'lgElement' && node.data?.hName === 'a';
}

/** A block of words, such as a paragraph. With no words, there is no block, and only the anchors in it stay. */
function block(words: MdNode[], make: (words: MdNode[]) => MdNode): MdNode[] {
  return words.every(isAnchor) ? words : [make(words)];
}

/** A paragraph shown as another element that holds a line of words, such as a `<dt>` or a `<figcaption>`. */
function named(tag: string, words: MdNode[]): MdNode {
  return { type: 'paragraph', children: words, data: { hName: tag } };
}

/** Puts an element's id on the first node it became, or, when that can't take it, on an anchor before it. */
function withId(made: MdNode[], id: string): MdNode[] {
  if (takesId(made, 0, id)) return made;
  // After the marks of a block starting a line, so the anchor is on the line it marks.
  let at = 0;
  while (made[at]?.type === LINE) at++;
  return [...made.slice(0, at), anchor(id), ...made.slice(at)];
}

/**
 * Puts the id on the first node of `nodes` from `from` on, past the marks of blocks starting a
 * line and empty text, when it can take one: a heading, a paragraph, a list, a quote, a table or
 * an element that has none yet. Says whether it did.
 */
function takesId(nodes: MdNode[], from: number, id: string): boolean {
  let at = from;
  while (at < nodes.length && (nodes[at]?.type === LINE || (nodes[at]?.type === 'text' && !nodes[at]?.value))) at++;
  const first = nodes[at];
  if (first?.type === 'heading' && first.data?.headingId === undefined) {
    first.data = { ...first.data, headingId: id };
    return true;
  }
  const holds = first && ['paragraph', 'list', 'blockquote', 'table', 'lgElement'].includes(first.type) && !isAnchor(first);
  if (holds && first.data?.hProperties?.id === undefined) {
    first.data = { ...first.data, hProperties: { ...first.data?.hProperties, id } };
    return true;
  }
  return false;
}

/** Node types that are inline content, which a paragraph holds, and the marks where blocks start and end a line in it. */
const PHRASING = new Set(['text', 'emphasis', 'strong', 'delete', 'inlineCode', 'break', 'link', 'image', LINE]);

function isPhrasing(node: MdNode): boolean {
  return PHRASING.has(node.type) || (node.type === 'lgElement' && (isAnchor(node) || INLINE_ELEMENTS.has(node.data?.hName ?? '')));
}

/** A block's words, as inline content: a list's items or a table's rows each on a line of its own. */
function flatten(node: MdNode): MdNode[] {
  if (isPhrasing(node)) return [node];
  if (node.type === 'code') return node.value ? [{ type: 'inlineCode', value: collapse(node.value).trim() }] : [];
  if (node.type === 'thematicBreak') return [];
  if (node.type === 'paragraph' || node.type === 'heading') return node.children ?? [];
  const parts = (node.children ?? []).map((child) =>
    node.type === 'tableRow' ? (child.children ?? []).flatMap(flatten) : flatten(child),
  );
  return parts.flatMap((part, i) => (i === 0 ? part : node.type === 'tableRow' ? [text(' '), ...part] : [lineBreak(), ...part]));
}

/** Inline elements whose words are pulled in from their ends to sit between them and the text around. */
function isContainer(node: MdNode): boolean {
  return ['emphasis', 'strong', 'delete', 'link'].includes(node.type) || (node.type === 'lgElement' && INLINE_ELEMENTS.has(node.data?.hName ?? ''));
}

/**
 * Tidies a line of inline content as a browser lays it out: no space at its ends or around a line
 * break, one space between words, and spaces at the ends of bold, a link and the like moved
 * outside it, as Markdown writes them. Elements left with nothing in them are left out.
 */
function tidy(nodes: MdNode[]): MdNode[] {
  const merged = settle(lines(nodes));
  const out: MdNode[] = [];
  for (const node of merged) {
    const last = out.at(-1);
    if (node.type === 'break') {
      if (last?.type === 'text') last.value = (last.value ?? '').trimEnd();
      if (out.at(-1)?.type === 'text' && !out.at(-1)?.value) out.pop();
      // At the start, or after two in a row, a line break shows nothing.
      if (out.length === 0 || (out.at(-1)?.type === 'break' && out.at(-2)?.type === 'break')) continue;
      out.push(node);
      continue;
    }
    if (node.type === 'text' && (out.length === 0 || last?.type === 'break')) {
      const value = (node.value ?? '').trimStart();
      if (value) out.push({ ...node, value });
      continue;
    }
    out.push(node);
  }
  while (out.length > 0) {
    const end = out.at(-1) as MdNode;
    if (end.type === 'break') {
      out.pop();
    } else if (end.type === 'text') {
      end.value = (end.value ?? '').trimEnd();
      if (end.value) break;
      out.pop();
    } else {
      break;
    }
  }
  return out;
}

/**
 * Joins next texts, with one space between words, and moves the spaces at the ends of bold and the
 * like outside it. Texts in a row are joined once they are all there, so a paragraph of thousands
 * of them is read in one pass, not once for each.
 */
function settle(nodes: MdNode[]): MdNode[] {
  const out: MdNode[] = [];
  let texts: string[] = [];
  const join = () => {
    const joined = texts.join('').replace(/ {2,}/g, ' ');
    // An empty text is left where an element's id was moved onto what it holds, and shows nothing.
    if (joined) out.push(text(joined));
    texts = [];
  };
  const push = (node: MdNode) => {
    if (node.type === 'text') {
      texts.push(node.value ?? '');
    } else {
      join();
      out.push(node);
    }
  };
  for (const node of nodes) {
    if (!isContainer(node)) {
      push(node);
      continue;
    }
    const inner = settle(node.children ?? []);
    const first = inner[0];
    let lead = false;
    if (first?.type === 'text' && first.value?.startsWith(' ')) {
      first.value = first.value.slice(1);
      lead = true;
      if (!first.value) inner.shift();
    }
    const end = inner.at(-1);
    let trail = false;
    if (end?.type === 'text' && end.value?.endsWith(' ')) {
      end.value = end.value.slice(0, -1);
      trail = true;
      if (!end.value) inner.pop();
    }
    if (lead) push(text(' '));
    if (inner.length > 0) push({ ...node, children: inner });
    if (trail) push(text(' '));
  }
  join();
  return out;
}

/**
 * Splits a run of inline content into the paragraphs it shows as: one, or several where two line
 * breaks in a row (`<br><br>`) part them, as many pages part their paragraphs.
 */
function paragraphs(run: MdNode[]): MdNode[][] {
  const out: MdNode[][] = [];
  let part: MdNode[] = [];
  let breaks: MdNode[] = [];
  for (const node of lines(run)) {
    if (node.type === 'break') {
      breaks.push(node);
    } else if (node.type === 'text' && !(node.value ?? '').trim() && breaks.length > 0) {
      // Space between line breaks shows nothing.
    } else {
      if (breaks.length >= 2) {
        out.push(part);
        part = [];
      } else {
        append(part, breaks);
      }
      breaks = [];
      part.push(node);
    }
  }
  out.push(part);
  return out.map(tidy).filter((words) => words.length > 0);
}

/**
 * Turns the marks where blocks start and end a line (see `line`) into line breaks: one where a line
 * has something on it, none where it has just started. Space and anchors show nothing on a line.
 */
function lines(nodes: MdNode[]): MdNode[] {
  const out: MdNode[] = [];
  /** Whether the line has just started: at the start, or after a line break. */
  let fresh = true;
  for (const node of nodes) {
    if (node.type === LINE) {
      if (!fresh) out.push(lineBreak());
      fresh = true;
      continue;
    }
    out.push(node);
    if (node.type === 'break') fresh = true;
    else if (shows(node)) fresh = false;
  }
  return out;
}

/**
 * Makes an inline element, such as a link or bold words, around its words, with the marks of
 * blocks at their ends moved outside it, so a block at the start of a link starts a line before
 * the link and the words before it don't run into it. The marks inside it become line breaks.
 */
function around(words: MdNode[], make: (words: MdNode[]) => MdNode): MdNode[] {
  let first = words.findIndex(shows);
  if (first === -1) first = words.length;
  let last = words.findLastIndex(shows);
  if (last === -1) last = words.length;
  const lead = words.slice(0, first).some((node) => node.type === LINE);
  const trail = words.slice(last + 1).some((node) => node.type === LINE);
  const inner = lines(words.filter((node, i) => node.type !== LINE || (i > first && i < last)));
  return [...(lead ? [line()] : []), make(inner), ...(trail ? [line()] : [])];
}

/** Whether inline content shows anything on a line: what isn't a space, an anchor or an element with nothing in it that does. */
function shows(node: MdNode): boolean {
  if (node.type === LINE || isAnchor(node)) return false;
  if (node.type === 'text') return (node.value ?? '').trim() !== '';
  if (isContainer(node)) return (node.children ?? []).some(shows);
  return true;
}

/** Marks where a block ends while `textOf` reads what it holds. */
const BLOCK_END: HtmlNode = { nodeName: '#block-end' };

/**
 * The text an element holds, as `textContent` gives it but without what the dropped elements
 * hold, and with a line break for `<br>`, and where a block starts or ends a line, as a browser
 * shows it: so the lines of a code block written as a `<div>` each are kept apart. Read without
 * recursion, so no file is too deep for it.
 */
function textOf(node: HtmlNode): string {
  let out = '';
  /** Whether a line has just started: nothing is written yet, or a line break last. Kept as written, as a long text is slow to look back into. */
  let fresh = true;
  /** Whether a block has ended since the last text, so the next text starts a line. */
  let ended = false;
  const write = (value: string) => {
    if (!value) return;
    out += value;
    fresh = value.endsWith('\n');
  };
  const startLine = () => {
    if (!fresh) write('\n');
    ended = false;
  };
  const left: HtmlNode[] = [...(node.childNodes ?? [])].reverse();
  for (let next = left.pop(); next; next = left.pop()) {
    if (next === BLOCK_END) {
      ended = true;
    } else if (next.nodeName === '#text') {
      const value = next.value ?? '';
      if (ended && value !== '' && !value.startsWith('\n')) startLine();
      write(value);
    } else if (next.tagName !== undefined) {
      if (next.namespaceURI === HTML_NAMESPACE && (DROPPED.has(next.tagName) || attr(next, 'hidden') !== undefined)) continue;
      if (next.namespaceURI !== HTML_NAMESPACE && next.namespaceURI !== MATHML_NAMESPACE) continue;
      if (next.tagName === 'annotation' || next.tagName === 'annotation-xml') continue;
      if (isHtml(next, 'br')) {
        if (ended) startLine();
        write('\n');
      }
      if (next.namespaceURI === HTML_NAMESPACE && BLOCKS.has(next.tagName)) {
        startLine();
        left.push(BLOCK_END);
      }
      for (let i = (next.childNodes ?? []).length - 1; i >= 0; i--) left.push((next.childNodes ?? [])[i] as HtmlNode);
    }
  }
  return out;
}

/**
 * Elements in the document that `match`, in order, looked for without recursion. What dropped and
 * hidden elements hold is passed over, and with `whole`, so is a body's own header, nav and footer.
 */
function findAll(root: HtmlNode, match: (node: HtmlNode) => boolean, whole = false, first = false): HtmlNode[] {
  const found: HtmlNode[] = [];
  const left: [HtmlNode, boolean][] = [[root, whole]];
  for (let next = left.pop(); next; next = left.pop()) {
    const [node, outside] = next;
    if (node !== root && node.tagName !== undefined) {
      if (match(node)) {
        found.push(node);
        if (first) return found;
      }
    }
    const kids = node.childNodes ?? [];
    for (let i = kids.length - 1; i >= 0; i--) {
      const kid = kids[i] as HtmlNode;
      if (kid.tagName === undefined && kid.nodeName !== '#document' && kid.nodeName !== '#document-fragment') continue;
      if (kid.tagName !== undefined) {
        // The head is looked in for the title and the description, which it holds; the other dropped elements are passed over.
        const html = kid.namespaceURI === HTML_NAMESPACE;
        if (!html && kid.namespaceURI !== MATHML_NAMESPACE) continue;
        if (html && kid.tagName !== 'head' && DROPPED.has(kid.tagName)) {
          if (match(kid)) {
            found.push(kid);
            if (first) return found;
          }
          continue;
        }
        if (attr(kid, 'hidden') !== undefined) continue;
        if (outside && html && (kid.tagName === 'header' || kid.tagName === 'nav' || kid.tagName === 'footer')) continue;
        left.push([kid, outside && !(html && SECTIONS.has(kid.tagName))]);
      }
    }
  }
  return found;
}

function find(root: HtmlNode, match: (node: HtmlNode) => boolean, whole = false): HtmlNode | undefined {
  return findAll(root, match, whole, true)[0];
}
