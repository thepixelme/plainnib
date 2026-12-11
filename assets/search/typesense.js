// @ts-check
// Search through Typesense, for a site whose `search.service` names it. The build writes this script
// to `_plainnib/search/typesense.js`, and app.js loads it only on such a site, the first time it
// searches. It asks Typesense's search API with `fetch` and the search-only key from the settings,
// filtered to the page's language and version, and to its tab when the search is, and gives the
// results as the site's own search does, so the search dialog shows them the same way. What
// Typesense sends back is only ever text: app.js shows it as text, never as HTML.
//
// From Typesense's documentation for version 30.2, read on 2026-12-11: the search API (`GET
// /collections/{collection}/documents/search`, with `X-TYPESENSE-API-KEY`), its `filter_by` syntax,
// with backticks around values, and its highlighting parameters and answer.

/**
 * @typedef {{ name: 'typesense', host: string, collection: string, searchKey: string }} Service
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
  // The host may have a path of its own, which the API's path goes under.
  const url = new URL(`collections/${encodeURIComponent(service.collection)}/documents/search`, service.host.replace(/\/*$/, '/'));
  const filters = Object.entries({ lang, version, section })
    .filter(([, value]) => value)
    .map(([name, value]) => {
      // Between backticks, a value is taken as written; a backtick can't be in it.
      if (value.includes('`')) throw new Error(`Typesense can't filter by a ${name} with a backtick in it: ${value}`);
      return `${name}:=\`${value}\``;
    });
  url.search = Object.entries({
    q: query,
    // Matches in the title count most, then in the heading, then in the text.
    query_by: 'title,heading,text',
    ...(filters.length > 0 ? { filter_by: filters.join(' && ') } : {}),
    per_page: String(limit),
    include_fields: FIELDS.join(','),
    highlight_fields: 'title,heading,text',
    highlight_start_tag: START,
    highlight_end_tag: END,
    // Words on each side of the matched ones.
    highlight_affix_num_tokens: String(WORDS / 2),
    enable_highlight_v1: 'false',
  })
    .map(([name, value]) => `${name}=${encodeURIComponent(value)}`)
    .join('&');
  const response = await fetch(url, { headers: { 'x-typesense-api-key': service.searchKey }, credentials: 'omit', signal });
  if (!response.ok) throw new Error(`Typesense answered with status ${response.status}.`);
  const hits = (await response.json())?.hits;
  if (!Array.isArray(hits)) throw new Error("Typesense's answer has no list of hits.");
  return hits.map((hit) => {
    const record = hit.document ?? {};
    /**
     * A field as Typesense marked it: in `highlight`, or in the older `highlights` from a server that still sends them.
     * @param {string} name
     */
    const marked = (name) => {
      const found = hit.highlight?.[name] ?? (Array.isArray(hit.highlights) ? hit.highlights.find((/** @type {any} */ each) => each?.field === name) : undefined);
      return found?.snippet ?? found?.value;
    };
    // Typesense's snippet has no "…" where it leaves text out, so they are added. A snippet with
    // nothing marked is of text that didn't match, and the text's start is shown instead.
    const snippet = text(marked('text'));
    const { text: plain, words } = unmark(snippet);
    const full = text(record.text);
    const cut = words.length === 0 ? '' : `${full.startsWith(plain) ? '' : '…'}${snippet}${full.endsWith(plain) ? '' : '…'}`;
    return toHit(record, marked('title'), marked('heading'), cut);
  });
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
