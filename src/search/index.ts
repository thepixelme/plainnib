import MiniSearch, { type AsPlainObject, type Options, type SearchOptions, type SearchResult } from 'minisearch';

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

/** The file written to `/_plainnib/search.json`, read by both the browser and the MCP server. */
export interface SearchFile {
  /** Version 1 had no `section`; it is still read, but can't be filtered. */
  version: 1 | 2;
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
  /** The words of the page that matched, which the browser marks in the snippet. */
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

export function buildSearchFile(docs: SearchDoc[]): SearchFile {
  const search = new MiniSearch<SearchDoc>(OPTIONS);
  search.addAll(docs.map((doc) => ({ ...doc, text: doc.text.slice(0, MAX_TEXT) })));
  return { version: 2, options: OPTIONS, searchOptions: SEARCH_OPTIONS, index: search.toJSON() };
}

export interface SearchIndex {
  /** Whether results can be limited to one section (search.json version 2 and later). */
  sections: boolean;
  /** The best matches, as `findResults` finds them; with `section`, only matches in that top-level folder. */
  search(query: string, limit: number, section?: string): SearchHit[];
}

/**
 * The search rules, which the browser, the MCP server and the search endpoint all follow: every
 * word must match, and if nothing does, any word may. With `section`, only results in that
 * top-level folder count; no section, or `''`, searches them all. The filter runs inside the
 * search, so a limit counts only results that pass it. A word also matches the start of longer
 * words, except a one-letter word before the last: see `startsWords`.
 *
 * `findResults` in assets/app.js is the browser's copy: keep the two the same.
 */
export function findResults(search: MiniSearch<SearchDoc>, query: string, section?: string): SearchResult[] {
  const filter = section ? (result: SearchResult) => result.section === section : undefined;
  const words = firstWords(query);
  const results = search.search(words, { combineWith: 'AND', filter, prefix: startsWords });
  return results.length > 0 ? results : search.search(words, { filter, prefix: startsWords });
}

/**
 * Whether a word of a query also matches the words of the index it starts. A one-letter word
 * starts a great many, and looking them all up is slow, so it does only as the last word, the one
 * still being typed. It is passed to each search: search.json's options can't hold a function.
 * assets/app.js has the same function.
 */
export function startsWords(word: string, index: number, words: string[]): boolean {
  return word.length > 1 || index === words.length - 1;
}

/**
 * The most words a search looks for. Each short word matches many words in the index, so a long
 * query of them is slow; real searches are far shorter.
 */
export const MAX_WORDS = 20;

/** The first `MAX_WORDS` words of a query, split as MiniSearch splits it. assets/app.js has the same function. */
export function firstWords(query: string): string {
  const words = query.split(/[\n\r\p{Z}\p{P}]+/u).filter(Boolean);
  return words.length > MAX_WORDS ? words.slice(0, MAX_WORDS).join(' ') : query;
}

export const OLD_SEARCH_FILE =
  "This site was built by an older version of plainnib, so its search can't be limited to a section. Rebuild the site.";

export function loadSearchFile(file: SearchFile): SearchIndex {
  if (file?.version !== 1 && file?.version !== 2) {
    throw new Error('search.json was made by a different version of plainnib. Rebuild the site.');
  }
  const search = MiniSearch.loadJS<SearchDoc>(file.index, { ...file.options, searchOptions: file.searchOptions });
  return {
    sections: file.version >= 2,
    search(query, limit, section) {
      if (section && file.version < 2) throw new Error(OLD_SEARCH_FILE);
      return findResults(search, query, section)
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

/** About `length` characters of `text` around the first matched term. assets/app.js has the same function. */
export function makeSnippet(text: string, terms: string[], length = 160): string {
  const lower = text.toLowerCase();
  let at = -1;
  for (const term of terms) {
    const found = lower.indexOf(term.toLowerCase());
    if (found !== -1 && (at === -1 || found < at)) at = found;
  }
  if (text.length <= length) return text;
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
