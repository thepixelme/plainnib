// @ts-check
// Search through Algolia, for a site whose `search.service` names it. The build writes this script
// to `_plainnib/search/algolia.js`, and app.js loads it only on such a site, the first time it
// searches. It asks Algolia's search API with `fetch` and the search-only key from the settings,
// filtered to the page's language and version, and to its tab when the search is, and gives the
// results as the site's own search does, so the search dialog shows them the same way. What Algolia
// sends back is only ever text: app.js shows it as text, never as HTML.
//
// From Algolia's REST API reference, read on 2026-12-11: "Search an index" (`POST
// /1/indexes/{indexName}/query`, with the parameters as a query string in `params`), and the
// `facetFilters`, `attributesToHighlight` and `attributesToSnippet` parameters.

/**
 * @typedef {{ name: 'algolia', app: string, index: string, searchKey: string }} Service
 * @typedef {{ lang: string, version: string, section: string, limit: number, signal?: AbortSignal }} Options
 * A result, as the site's own search gives it (see `SearchHit` in src/search/index.ts).
 * @typedef {{ path: string, anchor: string, section: string, title: string, heading: string, url: string, snippet: string, terms: string[] }} SearchHit
 */

/** The fields of a record a result needs. */
const FIELDS = ['path', 'anchor', 'title', 'heading', 'url', 'section', 'text'];

/**
 * The best records for a query, as results.
 * @param {Service} service
 * @param {string} query
 * @param {Options} options
 * @returns {Promise<SearchHit[]>}
 */
export async function search(service, query, { lang, version, section, limit, signal }) {
  // The application ID names Algolia's host, so it must be only letters and digits.
  if (!/^[A-Za-z0-9]+$/.test(service.app)) throw new Error(`"${service.app}" isn't an Algolia application ID.`);
  const filters = Object.entries({ lang, version, section })
    .filter(([, value]) => value)
    // A value starting with "-" would mean "not", unless escaped.
    .map(([name, value]) => `${name}:${value.startsWith('-') ? '\\' : ''}${value}`);
  const params = Object.entries({
    query,
    hitsPerPage: String(limit),
    facetFilters: JSON.stringify(filters),
    attributesToRetrieve: JSON.stringify(FIELDS),
    attributesToHighlight: JSON.stringify(['title', 'heading']),
    attributesToSnippet: JSON.stringify([`text:${WORDS}`]),
    highlightPreTag: START,
    highlightPostTag: END,
    snippetEllipsisText: '…',
  });
  const response = await fetch(`https://${service.app}-dsn.algolia.net/1/indexes/${encodeURIComponent(service.index)}/query`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-algolia-application-id': service.app, 'x-algolia-api-key': service.searchKey },
    body: JSON.stringify({ params: params.map(([name, value]) => `${name}=${encodeURIComponent(value)}`).join('&') }),
    credentials: 'omit',
    signal,
  });
  if (!response.ok) throw new Error(`Algolia answered with status ${response.status}.`);
  const hits = (await response.json())?.hits;
  if (!Array.isArray(hits)) throw new Error("Algolia's answer has no list of hits.");
  return hits.map((hit) => toHit(hit, hit._highlightResult?.title?.value, hit._highlightResult?.heading?.value, hit._snippetResult?.text?.value));
}

// ---- The same in each service's script, from here on: a test checks that they are -----------------

/** The marks put around matched words: characters of Unicode's private use area, which no docs' text holds, as it may hold `<em>`. */
const START = '';
const END = '';
/** About how many words a snippet shows: about 160 characters, as the site's own snippets. */
const WORDS = 24;
/** Spaces and punctuation, which split marked text into words, as the site's search splits it. */
const SPACE_OR_PUNCTUATION = /[\n\r\p{Z}\p{P}]+/u;

/**
 * A result as the site's own search gives it: the record's fields, and the service's snippet of its
 * text without marks. The words the service marked in the title, heading and snippet are its
 * `terms`, which the search dialog marks in the snippet.
 * @param {Record<string, unknown>} record
 * @param {unknown} title the title, as the service marked it
 * @param {unknown} heading the heading, as the service marked it
 * @param {unknown} snippet the snippet, as the service marked it, or nothing for the text's start
 * @returns {SearchHit}
 */
function toHit(record, title, heading, snippet) {
  const marked = [unmark(title), unmark(heading), unmark(snippet)];
  return {
    path: text(record.path),
    anchor: text(record.anchor),
    section: text(record.section),
    title: text(record.title),
    heading: text(record.heading),
    url: text(record.url),
    snippet: marked[2]?.text || opening(text(record.text)),
    terms: [...new Set(marked.flatMap((part) => part.words.map((word) => word.toLowerCase())))],
  };
}

/**
 * Text the service marked: the text without its marks, and the words it marked.
 * @param {unknown} value
 */
function unmark(value) {
  const [first = '', ...rest] = text(value).split(START);
  let plain = first.replaceAll(END, '');
  /** @type {string[]} */
  const words = [];
  for (const part of rest) {
    const [marked = '', ...after] = part.split(END);
    words.push(...marked.split(SPACE_OR_PUNCTUATION).filter(Boolean));
    plain += marked + after.join('');
  }
  return { text: plain, words };
}

/**
 * The start of a text, about 160 characters cut between words, for a result the service made no snippet for.
 * @param {string} value
 */
function opening(value) {
  if (value.length <= 160) return value;
  const space = value.lastIndexOf(' ', 160);
  return `${value.slice(0, space > 0 ? space : 160)}…`;
}

/**
 * A field of the service's answer as text: `''` when it isn't a string.
 * @param {unknown} value
 */
function text(value) {
  return typeof value === 'string' ? value : '';
}
