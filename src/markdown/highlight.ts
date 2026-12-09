import { bundledLanguages, bundledLanguagesAlias, createHighlighter, type BundledLanguage, type Highlighter } from 'shiki';

const PLAIN = new Set(['', 'text', 'plaintext', 'txt', 'plain']);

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

  /** Returns the code as a highlighted `<pre>`. Call `prepare` with the language first. */
  async toHtml(code: string, lang: string): Promise<string> {
    const name = lang.toLowerCase();
    const highlighter = await this.#get();
    return highlighter.codeToHtml(code, {
      lang: isKnown(name) ? name : 'text',
      themes: { light: 'github-light', dark: 'github-dark' },
      defaultColor: false,
    });
  }

  async dispose(): Promise<void> {
    if (this.#highlighter) (await this.#highlighter).dispose();
    this.#highlighter = undefined;
  }
}

function isKnown(lang: string): boolean {
  return !PLAIN.has(lang) && (Object.hasOwn(bundledLanguages, lang) || Object.hasOwn(bundledLanguagesAlias, lang));
}
