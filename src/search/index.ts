import MiniSearch, { type AsPlainObject, type Options, type SearchOptions } from 'minisearch';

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
  text: string;
}

/** The file written to `/_plainnib/search.json`, read by both the browser and the MCP server. */
export interface SearchFile {
  version: 1;
  options: Pick<Options<SearchDoc>, 'fields' | 'storeFields'>;
  searchOptions: Pick<SearchOptions, 'boost' | 'prefix' | 'fuzzy'>;
  index: AsPlainObject;
}

export interface SearchHit {
  path: string;
  anchor: string;
  title: string;
  heading: string;
  url: string;
  snippet: string;
}

/** Longest stored text per section; enough for a snippet around the match. */
const MAX_TEXT = 2000;

const OPTIONS: SearchFile['options'] = {
  fields: ['title', 'heading', 'text'],
  storeFields: ['path', 'anchor', 'title', 'heading', 'url', 'text'],
};

const SEARCH_OPTIONS: SearchFile['searchOptions'] = { boost: { title: 3, heading: 2 }, prefix: true, fuzzy: 0.2 };

export function buildSearchFile(docs: SearchDoc[]): SearchFile {
  const search = new MiniSearch<SearchDoc>(OPTIONS);
  search.addAll(docs.map((doc) => ({ ...doc, text: doc.text.slice(0, MAX_TEXT) })));
  return { version: 1, options: OPTIONS, searchOptions: SEARCH_OPTIONS, index: search.toJSON() };
}

export interface SearchIndex {
  search(query: string, limit: number): SearchHit[];
}

export function loadSearchFile(file: SearchFile): SearchIndex {
  if (file?.version !== 1) throw new Error('search.json was made by a different version of plainnib. Rebuild the site.');
  const search = MiniSearch.loadJS<SearchDoc>(file.index, { ...file.options, searchOptions: file.searchOptions });
  return {
    search(query, limit) {
      // Every word must match; if nothing does, any word may.
      let results = search.search(query, { combineWith: 'AND' });
      if (results.length === 0) results = search.search(query);
      return results.slice(0, limit).map((result) => ({
        path: String(result.path),
        anchor: String(result.anchor),
        title: String(result.title),
        heading: String(result.heading),
        url: String(result.url),
        snippet: makeSnippet(String(result.text), result.terms),
      }));
    },
  };
}

/** About `length` characters of `text` around the first matched term. */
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
