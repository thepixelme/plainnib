import {
  bundledLanguages,
  bundledLanguagesAlias,
  createHighlighter,
  type BundledLanguage,
  type Highlighter,
  type ShikiTransformer,
  type ThemedToken,
} from 'shiki';
import type { Element, ElementContent } from 'hast';
import { esc } from '../util.ts';
import type { CodeBlock, HoverFacts } from './nodes.ts';

const PLAIN = new Set(['', 'text', 'plaintext', 'txt', 'plain']);

export interface CodeHtmlOptions {
  /** Adds the button that copies the code. It starts hidden; the browser script shows it. */
  copy?: boolean;
  /** The copy button's label, in the page's language. Default: "Copy code". */
  copyLabel?: string;
}

/** Highlights code at build time with Shiki, in a light and a dark theme at once. */
export class CodeHighlighter {
  #highlighter: Promise<Highlighter> | undefined;
  /** Hover info's types, highlighted, as the same ones come up in many blocks. */
  #types = new Map<string, ElementContent[]>();

  #get(): Promise<Highlighter> {
    this.#highlighter ??= createHighlighter({ themes: ['github-light', 'github-dark'], langs: [] });
    return this.#highlighter;
  }

  /** Loads the grammars for these languages. Unknown names are ignored and shown as plain text. */
  async prepare(langs: Iterable<string>): Promise<void> {
    const wanted = [...new Set([...langs].map((lang) => lang.toLowerCase()))].filter(isKnown);
    if (wanted.length === 0 && this.#highlighter === undefined) return;
    const highlighter = await this.#get();
    const loaded = new Set(highlighter.getLoadedLanguages());
    const missing = wanted.filter((lang) => !loaded.has(lang));
    if (missing.length > 0) await highlighter.loadLanguage(...(missing as BundledLanguage[]));
  }

  /**
   * Returns a code block as HTML: its title, the highlighted `<pre>` with its marks and line
   * numbers, and the copy button. Call `prepare` with the language first.
   */
  async toHtml(block: CodeBlock, options: CodeHtmlOptions = {}): Promise<string> {
    const name = block.lang.toLowerCase();
    const highlighter = await this.#get();
    const transformers = [marks(block)];
    if (block.hover) {
      // Types in popups and boxes are highlighted as TypeScript, which a tsx block hasn't loaded.
      if (!highlighter.getLoadedLanguages().includes('typescript')) await highlighter.loadLanguage('typescript');
      const types = this.#types;
      // Kept for the next blocks, up to a limit, so a large site doesn't keep every one.
      if (types.size > 5000) types.clear();
      for (const text of [...block.hover.names.map((hover) => hover.type), ...block.hover.queries.map((query) => query.text)]) {
        if (types.has(text)) continue;
        // A kind in brackets, such as `(property) `, isn't code, so only what follows it is highlighted.
        const kind = /^(?:\([a-z ]+\) )+/.exec(text)?.[0] ?? '';
        const root = highlighter.codeToHast(text.slice(kind.length), { lang: 'typescript', themes: { light: 'github-light', dark: 'github-dark' }, defaultColor: false, structure: 'inline' });
        // Shared by every popup and box with this type, so frozen: one can't change the others.
        types.set(text, frozen([...(kind ? [span('twoslash-kind', [{ type: 'text', value: kind }])] : []), ...(root.children as ElementContent[])]));
      }
      // Hover info splits tokens before the marks do, as the marks know their own pieces of a token.
      transformers.unshift(hovers(block.hover, types));
    }
    const pre = highlighter.codeToHtml(block.code, {
      lang: isKnown(name) ? name : 'text',
      themes: { light: 'github-light', dark: 'github-dark' },
      defaultColor: false,
      transformers,
    });
    const title = block.title ? `<figcaption class="code-title">${esc(block.title)}</figcaption>` : '';
    // The icon is drawn by the stylesheet, so pages with many blocks stay small.
    const copy = options.copy
      ? `<button type="button" class="code-copy" data-code-copy hidden><span class="sr-only" aria-live="polite">${esc(options.copyLabel ?? 'Copy code')}</span></button>`
      : '';
    const figure = `<figure class="code-block">${title}${pre}${copy}</figure>`;
    // Popups are placed against this wrapper, so the block's sideways scroll doesn't cut them off.
    return block.hover ? `<div class="twoslash">${figure}</div>` : figure;
  }

  async dispose(): Promise<void> {
    if (this.#highlighter) (await this.#highlighter).dispose();
    this.#highlighter = undefined;
    this.#types.clear();
  }
}

function isKnown(lang: string): boolean {
  return !PLAIN.has(lang) && (Object.hasOwn(bundledLanguages, lang) || Object.hasOwn(bundledLanguagesAlias, lang));
}

/** Adds a class to a Shiki element, whose `class` is a string. */
function addClass(node: { properties: Record<string, unknown> }, name: string): void {
  const current = node.properties.class;
  node.properties.class = Array.isArray(current) ? [...current, name] : current ? `${String(current)} ${name}` : name;
}

/**
 * Shiki's hooks, used to draw a block's marks: classes on marked lines, marked words split out of
 * their tokens, and the line numbers' start on the `<pre>`. The marks themselves are read in
 * `code.ts`, before highlighting, so the Markdown copy and search never see them.
 */
function marks(block: CodeBlock): ShikiTransformer {
  /** Tokens that are a marked word, or part of one. */
  const marked = new WeakSet<ThemedToken>();
  return {
    name: 'plainnib:marks',
    tokens(lines) {
      return lines.map((tokens, i) => {
        const words = block.lines[i]?.words;
        return words?.length ? splitWords(tokens, words, marked) : tokens;
      });
    },
    span(node, _line, _col, _lineNode, token) {
      if (marked.has(token)) addClass(node, 'marked-word');
    },
    line(node, line) {
      const mark = block.lines[line - 1];
      if (!mark) return;
      if (mark.highlight) addClass(node, 'highlighted');
      if (mark.add) addClass(node, 'added');
      if (mark.remove) addClass(node, 'removed');
      if (mark.focus) addClass(node, 'focused');
    },
    pre(node) {
      if (block.lines.some((mark) => mark?.focus)) addClass(node, 'has-focus');
      if (block.lineNumbers === undefined) return;
      // CSS counters number the lines: the counter starts one below the first line's number.
      const last = block.lineNumbers + block.code.split('\n').length - 1;
      addClass(node, 'line-numbers');
      const style = `--line-start:${block.lineNumbers - 1};--line-digits:${String(last).length}`;
      node.properties.style = node.properties.style ? `${String(node.properties.style)};${style}` : style;
    },
  };
}

/**
 * Shiki's hooks, used to draw a `twoslash` block's hover info (see `src/markdown/hover.ts`): each
 * name that has some becomes a name the keyboard can reach, with its popup, an error's code is
 * underlined, and the boxes for `// ^?` and errors are put under their lines. A popup is in the
 * page, hidden until the name is pointed at or reached, and is the name's description for screen
 * readers, so it needs no script. `types` holds each type's text highlighted.
 *
 * Everything is looked up by line, then by column, so drawing a block with many names takes time
 * in proportion to them, not to their number squared.
 */
function hovers(facts: HoverFacts, types: ReadonlyMap<string, ElementContent[]>): ShikiTransformer {
  const namesOn = byLine(facts.names.map((hover, index) => ({ line: hover.line, start: hover.start, end: hover.end, index })));
  const errorsOn = byLine(facts.errors);
  const queriesOn = byLine(facts.queries);
  // Names on a line never overlap, as each is a word of it, so in order of where they start, the
  // one a column is in is the last to start at or before it.
  for (const names of namesOn.values()) names.sort((a, b) => a.start - b.start);
  /** Each line's underlined stretches, in order, with errors that overlap or touch made one. */
  const underlinedOn = new Map<number, { start: number; end: number }[]>();
  for (const [line, errors] of errorsOn) {
    const stretches: { start: number; end: number }[] = [];
    for (const { start, end } of [...errors].sort((a, b) => a.start - b.start)) {
      if (start >= end) continue;
      const last = stretches.at(-1);
      if (last && start <= last.end) last.end = Math.max(last.end, end);
      else stretches.push({ start, end });
    }
    underlinedOn.set(line, stretches);
  }
  /** Which name a token's span is part of, by the span, until its line puts the name's spans together. */
  const nameOf = new WeakMap<Element, number>();
  return {
    name: 'plainnib:hover',
    tokens(lines) {
      return lines.map((tokens, i) => {
        const cuts = new Set<number>();
        for (const range of namesOn.get(i) ?? []) cuts.add(range.start).add(range.end);
        for (const range of errorsOn.get(i) ?? []) cuts.add(range.start).add(range.end);
        return cuts.size > 0 ? splitAt(tokens, cuts) : tokens;
      });
    },
    span(node, line, col) {
      const name = within(namesOn.get(line - 1), col);
      if (name) nameOf.set(node, name.index);
      if (within(underlinedOn.get(line - 1), col)) addClass(node, 'twoslash-error');
    },
    line(node) {
      // A name's tokens, in a row, go into one element with its popup.
      const children: ElementContent[] = [];
      let open: { index: number; name: Element } | undefined;
      for (const child of node.children) {
        const index = child.type === 'element' ? nameOf.get(child) : undefined;
        const hover = index === undefined ? undefined : facts.names[index];
        if (index === undefined || !hover) {
          open = undefined;
          children.push(child);
        } else if (open?.index === index) {
          open.name.children.push(child);
        } else {
          const made = nameElement(hover, types);
          made.name.children.push(child);
          open = { index, name: made.name };
          children.push(made.element);
        }
      }
      node.children = children;
    },
    pre(node) {
      // The block measures its own width, so its boxes fit the part in view, and so lends none to
      // what holds it: the stylesheet lends this instead, or a table cell around it would shrink.
      const style = `--code-width:${widest(this.source)}`;
      node.properties.style = node.properties.style ? `${String(node.properties.style)};${style}` : style;
    },
    code(node) {
      const children: ElementContent[] = [];
      let line = 0;
      for (const child of node.children) {
        children.push(child);
        if (child.type !== 'element') continue;
        for (const query of queriesOn.get(line) ?? []) children.push(queryNote(query, facts.labels.type, types));
        for (const error of errorsOn.get(line) ?? []) children.push(errorNote(error, facts.labels.error));
        line++;
      }
      node.children = children;
    },
  };
}

/** How many columns the widest line of some code takes, a tab reaching the next multiple of 8 as in a browser. */
function widest(code: string): number {
  let most = 0;
  let column = 0;
  for (const character of code) {
    if (character === '\n') {
      most = Math.max(most, column);
      column = 0;
    } else column = character === '\t' ? column + 8 - (column % 8) : column + 1;
  }
  return Math.max(most, column);
}

/** Things with a line, by their line, each line's in the order given. */
function byLine<T extends { line: number }>(items: readonly T[]): Map<number, T[]> {
  const out = new Map<number, T[]>();
  for (const item of items) {
    const list = out.get(item.line);
    if (list) list.push(item);
    else out.set(item.line, [item]);
  }
  return out;
}

/**
 * The stretch a column is in, from stretches of a line that don't overlap, in order: the last to
 * start at or before the column, if the column is before its end. Found by halving, so a line of
 * many names takes no longer for each of them.
 */
function within<T extends { start: number; end: number }>(stretches: readonly T[] | undefined, column: number): T | undefined {
  if (!stretches) return undefined;
  let low = 0;
  let high = stretches.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if ((stretches[middle]?.start ?? 0) <= column) low = middle + 1;
    else high = middle;
  }
  const stretch = stretches[low - 1];
  return stretch && column < stretch.end ? stretch : undefined;
}

/** A plain-text element: `<span class="…">text</span>`. */
function span(className: string, children: ElementContent[], properties: Element['properties'] = {}): Element {
  return { type: 'element', tagName: 'span', properties: { class: className, ...properties }, children };
}

const text = (value: string): ElementContent => ({ type: 'text', value });

/**
 * The type's text, highlighted, or as plain text when it wasn't. The highlighted nodes are shared,
 * not copied, as a block can have many names of one type.
 */
function typeOf(value: string, types: ReadonlyMap<string, ElementContent[]>): ElementContent[] {
  return [...(types.get(value) ?? [text(value)])];
}

/** Freezes a tree of nodes and everything in it, and returns it. */
function frozen<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    for (const inner of Object.values(value)) frozen(inner);
    Object.freeze(value);
  }
  return value;
}

/**
 * A name with hover info, and its popup:
 * `<span class="twoslash-hover"><span class="twoslash-name" tabindex="0" aria-describedby="…">…</span><span class="twoslash-popup" role="tooltip" id="…">…</span></span>`.
 * The popup comes after the name, so that without anchor positioning, where it would be in the
 * flow is under the name's line.
 */
function nameElement(hover: HoverFacts['names'][number], types: ReadonlyMap<string, ElementContent[]>): { element: Element; name: Element } {
  const popup: ElementContent[] = [span('twoslash-type', typeOf(hover.type, types))];
  if (hover.doc) popup.push(span('twoslash-doc', [text(hover.doc)]));
  const name = span('twoslash-name', [], { tabindex: '0', 'aria-describedby': hover.id });
  return { element: span('twoslash-hover', [name, span('twoslash-popup', popup, { role: 'tooltip', id: hover.id, 'data-no-copy': '' })]), name };
}

/** The box under a line with a `// ^?`: what TypeScript says the name above its caret is. */
function queryNote(query: HoverFacts['queries'][number], label: string, types: ReadonlyMap<string, ElementContent[]>): Element {
  return span('twoslash-note twoslash-query', [span('sr-only', [text(`${label}: `)]), ...typeOf(query.text, types)], {
    style: `--column:${query.column}`,
    'data-no-copy': '',
  });
}

/** The box under a line with an error the block expects: its message, and its number. */
function errorNote(error: HoverFacts['errors'][number], label: string): Element {
  return span('twoslash-note twoslash-error-note', [span('sr-only', [text(`${label}: `)]), text(error.text), text(' '), span('twoslash-error-code', [text(`TS${error.code}`)])], {
    'data-no-copy': '',
  });
}

/** Splits a line's tokens at the given columns. */
function splitAt(tokens: ThemedToken[], cuts: ReadonlySet<number>): ThemedToken[] {
  const out: ThemedToken[] = [];
  let at = 0;
  for (const token of tokens) {
    const end = at + token.content.length;
    let from = at;
    for (let position = at + 1; position < end; position++) {
      if (!cuts.has(position)) continue;
      out.push({ ...token, content: token.content.slice(from - at, position - at), offset: token.offset + from - at });
      from = position;
    }
    out.push(from === at ? token : { ...token, content: token.content.slice(from - at), offset: token.offset + from - at });
    at = end;
  }
  return out;
}

/** Splits a line's tokens where the words start and end, and notes the pieces inside a word. */
function splitWords(tokens: ThemedToken[], words: string[], marked: WeakSet<ThemedToken>): ThemedToken[] {
  const text = tokens.map((token) => token.content).join('');
  const ranges: [number, number][] = [];
  for (const word of words) {
    if (!word) continue;
    for (let at = text.indexOf(word); at !== -1; at = text.indexOf(word, at + word.length)) {
      ranges.push([at, at + word.length]);
    }
  }
  if (ranges.length === 0) return tokens;
  // Which characters are in a word, so a line where a word comes up many times takes no longer for each.
  const inside = new Uint8Array(text.length);
  for (const [start, end] of ranges) inside.fill(1, start, end);
  const inWord = (position: number) => inside[position] === 1;
  const cuts = new Set(ranges.flat());
  const out: ThemedToken[] = [];
  let at = 0;
  for (const token of tokens) {
    if (token.content === '') {
      out.push(token);
      continue;
    }
    const end = at + token.content.length;
    let from = at;
    for (let position = at + 1; position <= end; position++) {
      if (position !== end && !cuts.has(position)) continue;
      const piece: ThemedToken = { ...token, content: token.content.slice(from - at, position - at), offset: token.offset + from - at };
      if (inWord(from)) marked.add(piece);
      out.push(piece);
      from = position;
    }
    at = end;
  }
  return out;
}
