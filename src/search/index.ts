import MiniSearch, { type AsPlainObject, type Options, type Query, type SearchOptions, type SearchResult } from 'minisearch';
import type { SearchService } from '../config.ts';

/** One search record: the text under one heading of one page. */
export interface SearchDoc {
  id: number;
  /** Page path, as in `pages.json`. */
  path: string;
  /** Heading id on the page, `''` for the text before the first heading. */
  anchor: string;
  title: string;
  heading: string;
  /** Link for the browser, relative to the domain root, with the `#anchor`. */
  url: string;
  /** The page's top-level folder (its section), `''` for pages outside one. Used to filter. */
  section: string;
  text: string;
}

/**
 * A search index file, read by both the browser and the MCP server: `/_plainnib/search.json` for the
 * default language, and `/_plainnib/search.vi.json` for each other language, such as `vi`. With
 * versions, those are the default version's, and each other version has its own in a folder named
 * after it: `/_plainnib/versions/1.x/search.json`, `/_plainnib/versions/1.x/search.vi.json`.
 */
export interface SearchFile {
  /**
   * Version 1 had no `section`; it is still read, but can't be filtered. Versions 1 and 2 keep
   * words as written, in small letters. Version 3 keeps the terms `searchTerms` makes: words
   * without accents, and pairs of characters for scripts written without spaces.
   */
  version: 1 | 2 | 3;
  options: Pick<Options<SearchDoc>, 'fields' | 'storeFields'>;
  searchOptions: Pick<SearchOptions, 'boost' | 'prefix' | 'fuzzy'>;
  index: AsPlainObject;
}

/** One result, as the browser's search shows it and the search endpoint answers it. */
export interface SearchHit {
  path: string;
  anchor: string;
  /** The page's top-level folder, `''` for pages outside one. */
  section: string;
  title: string;
  heading: string;
  url: string;
  snippet: string;
  /** The terms of the page that matched, which the browser marks in the snippet: see `termSpans`. */
  terms: string[];
}

/** How many results the browser's search shows: the search endpoint's default `limit`. */
export const SHOWN_RESULTS = 10;
/** The longest query the search endpoint takes, in characters. */
export const MAX_QUERY = 200;

/** Longest stored text per section; enough for a snippet around the match. */
const MAX_TEXT = 2000;

const OPTIONS: SearchFile['options'] = {
  fields: ['title', 'heading', 'text'],
  storeFields: ['path', 'anchor', 'title', 'heading', 'url', 'section', 'text'],
};

const SEARCH_OPTIONS: SearchFile['searchOptions'] = { boost: { title: 3, heading: 2 }, prefix: true, fuzzy: 0.2 };

/**
 * A language's index file: `_plainnib/search.json` for the default language, `_plainnib/search.vi.json`
 * for `vi`. With `version`, the name of a version other than the default, that version's:
 * `_plainnib/versions/1.x/search.json`. A version's name may hold dots, so it names a folder rather
 * than joining the language's code in the file's name, where `1.x` and `vi` could be read two ways.
 */
export function searchFilePath(language?: string, version?: string): string {
  const folder = version ? `_plainnib/versions/${version}` : '_plainnib';
  return language ? `${folder}/search.${language}.json` : `${folder}/search.json`;
}

/**
 * Where the script that asks a search service is served: `_plainnib/search/meilisearch.js`. The
 * build copies it from `assets/search/`, for the service `search.service` names, and app.js loads
 * it from the page's `data-base`.
 */
export function serviceScript(name: SearchService['name']): string {
  return `_plainnib/search/${name}.js`;
}

export function buildSearchFile(docs: SearchDoc[]): SearchFile {
  const search = new MiniSearch<SearchDoc>({ ...OPTIONS, tokenize: searchTerms });
  search.addAll(docs.map((doc) => ({ ...doc, text: doc.text.slice(0, MAX_TEXT) })));
  return { version: 3, options: OPTIONS, searchOptions: SEARCH_OPTIONS, index: search.toJSON() };
}

export interface SearchIndex {
  /** Whether results can be limited to one section (search.json version 2 and later). */
  sections: boolean;
  /** The best matches, as `findResults` finds them; with `section`, only matches in that top-level folder. */
  search(query: string, limit: number, section?: string): SearchHit[];
}

/*
 * The functions from here to `makeSnippet` are the search rules, which the browser, the MCP server
 * and the search endpoint all follow. assets/app.js has the same functions and constants, written
 * the same way: a test compares them. Keep the two the same.
 */

/**
 * The search rules: every word must match, and if nothing does, any word may. A word written
 * without spaces, such as `インストール`, is a phrase: all its pairs of characters must match
 * (see `searchTerms`). Only the first `MAX_TERMS` terms count. With `section`, only results in that
 * top-level folder count; no section, or `''`, searches them all. The filter runs inside the
 * search, so a limit counts only results that pass it. A word also matches the start of longer
 * words, except a one-letter word before the last: see `startsWords`. `terms` splits words as the
 * index was made; the browser only meets indexes made by `searchTerms`.
 */
export function findResults(index: MiniSearch<SearchDoc>, query: string, section?: string, terms = searchTerms): SearchResult[] {
  const filter = section ? (result: SearchResult) => result.section === section : undefined;
  const words = queryWords(query, terms);
  // Each word is a query of its own, whose terms must all match.
  const queries: Query[] = words.map((word, i) => ({ queries: word, combineWith: 'AND', prefix: (term: string) => startsWords(term, i, words) }));
  const results = index.search({ queries, combineWith: 'AND' }, { filter });
  return results.length > 0 ? results : index.search({ queries, combineWith: 'OR' }, { filter });
}

/**
 * Whether a term of a query's word also matches the terms of the index it starts. A one-letter
 * term starts a great many, and looking them all up is slow, so it does only in the last word, the
 * one still being typed. It is passed to each search: search.json's options can't hold a function.
 */
export function startsWords(term: string, index: number, words: unknown[]): boolean {
  return term.length > 1 || index === words.length - 1;
}

/**
 * The most terms a search looks for: words, and pairs of characters of text written without
 * spaces. Each short term matches many in the index, so a long query of them is slow; real
 * searches are far shorter.
 */
export const MAX_TERMS = 20;

/** Spaces and punctuation, which split text into words, as MiniSearch splits it. */
const SPACE_OR_PUNCTUATION = /[\n\r\p{Z}\p{P}]+/u;

/**
 * A query's words, each as the terms `terms` splits it into, up to `MAX_TERMS` terms in all: a
 * longer query is searched by its start.
 */
export function queryWords(query: string, terms = searchTerms): string[][] {
  const words: string[][] = [];
  let count = 0;
  for (const word of query.split(SPACE_OR_PUNCTUATION)) {
    const kept = terms(word).filter(Boolean).slice(0, MAX_TERMS - count);
    if (kept.length > 0) words.push(kept);
    count += kept.length;
  }
  return words;
}

/** Text with nothing but ASCII, which needs no more than small letters. */
const ASCII = /^[\0-\x7f]*$/;

/**
 * The accents search ignores: the marks of the Combining Diacritical Marks blocks, with which the
 * Latin, Greek and Cyrillic alphabets write accents once text is decomposed. Marks in other
 * scripts are part of their letter, and stay: dropping the Japanese voiced mark would make `バス`
 * find `パス`, and dropping Thai and Hindi vowel signs would join different words.
 */
const ACCENTS = /[\u0300-\u036f\u1ab0-\u1aff\u1dc0-\u1dff\u20d0-\u20ff\ufe20-\ufe2f]/g;

/** Letters that aren't accented forms of another, and the letters typed for them. Capitals become these first. */
export const LETTERS: Record<string, string> = { đ: 'd', ð: 'd', ø: 'o', ł: 'l', æ: 'ae', œ: 'oe', ß: 'ss', þ: 'th', ı: 'i' };
const SPECIAL = /[đðøłæœßþı]/g;

/**
 * Text as search compares it: in small letters, without accents (`Đường` → `duong`, `Łódź` →
 * `lodz`), and with the forms Unicode counts as the same letter made one (full-width `Ｎｏｄｅ` →
 * `node`, half-width `ｲﾝｽﾄｰﾙ` → `インストール`).
 */
export function foldText(text: string): string {
  if (ASCII.test(text)) return text.toLowerCase();
  return text
    .normalize('NFKD')
    .replace(ACCENTS, '')
    .normalize('NFC')
    .toLowerCase()
    .replace(SPECIAL, (letter) => LETTERS[letter] ?? letter);
}

/** Runs of the scripts written without spaces between words: Chinese, Japanese, Thai, Lao, Khmer and Burmese. */
const UNSPACED = /[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}\p{scx=Thai}\p{scx=Lao}\p{scx=Khmer}\p{scx=Myanmar}]+/gu;

/** One character as a reader sees it: a letter with the marks written on it, such as Thai vowel signs. */
const LETTER = /\P{M}\p{M}*|\p{M}+/gu;

/**
 * The terms of a text, for the index and for queries alike: its words, folded by `foldText`. A run
 * of a script written without spaces, which has no words to split, gives its overlapping pairs of
 * characters instead: `インストール` → `イン`, `ンス`, `スト`, `トー`, `ール`; a run of one character
 * stays one. Runs are found by script, so `jsをインストール` gives `js`, then the run's pairs.
 * Splitting by dictionary would find real words, but differently in Node and each browser.
 */
export function searchTerms(text: string): string[] {
  const folded = foldText(text);
  const words = folded.split(SPACE_OR_PUNCTUATION).filter(Boolean);
  // Most text has no script written without spaces, and its words are its terms.
  if (folded.search(UNSPACED) === -1) return words;
  const terms: string[] = [];
  for (const word of words) {
    let at = 0;
    for (const run of word.matchAll(UNSPACED)) {
      if (run.index > at) terms.push(word.slice(at, run.index));
      const letters = run[0].match(LETTER) ?? [];
      if (letters.length === 1) terms.push(run[0]);
      for (let i = 1; i < letters.length; i++) terms.push(`${letters[i - 1]}${letters[i]}`);
      at = run.index + run[0].length;
    }
    if (word.length > at) terms.push(word.slice(at));
  }
  return terms;
}

/**
 * Where a result's terms are in a text, found as search finds them, without accents or capitals:
 * `duong` is in `Đường`. Each place is [start, end], in order, with places that touch or overlap
 * joined, so the pairs of a word written without spaces make one place.
 */
export function termSpans(text: string, terms: string[]): [number, number][] {
  // The text as search compares it, and, unless that is only ASCII in small letters, where in the
  // text each of its characters comes from.
  const ascii = ASCII.test(text);
  let folded = ascii ? text.toLowerCase() : '';
  const starts: number[] = [];
  const ends: number[] = [];
  if (!ascii) {
    // Text repeats its letters, so each is folded once.
    const folds = new Map<string, string>();
    for (const letter of text.matchAll(LETTER)) {
      let part = folds.get(letter[0]);
      if (part === undefined) {
        part = foldText(letter[0]);
        folds.set(letter[0], part);
      }
      folded += part;
      for (let i = 0; i < part.length; i++) {
        starts.push(letter.index);
        ends.push(letter.index + letter[0].length);
      }
    }
  }
  const spans: [number, number][] = [];
  for (const term of new Set(terms.map(foldText))) {
    if (!term) continue;
    for (let at = folded.indexOf(term); at !== -1; at = folded.indexOf(term, at + 1)) {
      const end = at + term.length;
      spans.push(ascii ? [at, end] : [starts[at] ?? 0, ends[end - 1] ?? 0]);
    }
  }
  spans.sort((a, b) => a[0] - b[0]);
  const joined: [number, number][] = [];
  for (const span of spans) {
    const last = joined.at(-1);
    if (last && span[0] <= last[1]) last[1] = Math.max(last[1], span[1]);
    else joined.push(span);
  }
  return joined;
}

/** About `length` characters of `text` around the first matched term. */
export function makeSnippet(text: string, terms: string[], length = 160): string {
  if (text.length <= length) return text;
  const at = termSpans(text, terms)[0]?.[0] ?? -1;
  let start = Math.max(0, at - Math.floor(length / 3));
  if (start > 0) {
    const space = text.indexOf(' ', start);
    if (space !== -1 && space < at) start = space + 1;
  }
  let end = Math.min(text.length, start + length);
  if (end < text.length) {
    const space = text.lastIndexOf(' ', end);
    if (space > start) end = space;
  }
  return `${start > 0 ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`;
}

export const OLD_SEARCH_FILE =
  "This site was built by an older version of plainnib, so its search can't be limited to a section. Rebuild the site.";

export function loadSearchFile(file: SearchFile): SearchIndex {
  if (file?.version !== 1 && file?.version !== 2 && file?.version !== 3) {
    throw new Error('search.json was made by a different version of plainnib. Rebuild the site.');
  }
  // Older files hold words as MiniSearch splits them by default, with their accents: a word of a
  // query is one term, which MiniSearch puts in small letters.
  const current = file.version >= 3;
  const terms = current ? searchTerms : (word: string) => [word];
  const search = MiniSearch.loadJS<SearchDoc>(file.index, { ...file.options, ...(current ? { tokenize: searchTerms } : {}), searchOptions: file.searchOptions });
  return {
    sections: file.version >= 2,
    search(query, limit, section) {
      if (section && file.version < 2) throw new Error(OLD_SEARCH_FILE);
      return findResults(search, query, section, terms)
        .slice(0, limit)
        .map((result) => ({
          path: String(result.path),
          anchor: String(result.anchor),
          section: typeof result.section === 'string' ? result.section : '',
          title: String(result.title),
          heading: String(result.heading),
          url: String(result.url),
          snippet: makeSnippet(String(result.text), result.terms),
          terms: result.terms,
        }));
    },
  };
}
