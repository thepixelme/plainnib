import {
  bundledLanguages,
  bundledLanguagesAlias,
  createHighlighter,
  type BundledLanguage,
  type Highlighter,
  type ShikiTransformer,
  type ThemedToken,
} from 'shiki';
import { esc } from '../util.ts';
import type { CodeBlock } from './nodes.ts';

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
    const pre = highlighter.codeToHtml(block.code, {
      lang: isKnown(name) ? name : 'text',
      themes: { light: 'github-light', dark: 'github-dark' },
      defaultColor: false,
      transformers: [marks(block)],
    });
    const title = block.title ? `<figcaption class="code-title">${esc(block.title)}</figcaption>` : '';
    // The icon is drawn by the stylesheet, so pages with many blocks stay small.
    const copy = options.copy
      ? `<button type="button" class="code-copy" data-code-copy hidden><span class="sr-only" aria-live="polite">${esc(options.copyLabel ?? 'Copy code')}</span></button>`
      : '';
    return `<figure class="code-block">${title}${pre}${copy}</figure>`;
  }

  async dispose(): Promise<void> {
    if (this.#highlighter) (await this.#highlighter).dispose();
    this.#highlighter = undefined;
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
  const inWord = (position: number) => ranges.some(([start, end]) => position >= start && position < end);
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
