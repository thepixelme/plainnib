// The browser's scripts for search services, assets/search/*.js, run here under Node with a
// stand-in `fetch` that answers as each service's documentation says its search API answers:
// Algolia's REST API (`POST /1/indexes/{indexName}/query`), Meilisearch 1.60's
// (`POST /indexes/{index_uid}/search`) and Typesense 30.2's (`GET /collections/{collection}/documents/search`).
// Each stand-in searches a few records as the uploader stores them, filters them as asked, and marks
// and cuts the matched text with the marks and lengths the request names, as the service does.

import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { test } from 'node:test';
// The browser scripts are plain JavaScript with JSDoc types, checked on their own by `npm run check`.
import * as algolia from '../assets/search/algolia.js';
import * as meilisearch from '../assets/search/meilisearch.js';
import * as typesense from '../assets/search/typesense.js';
import { browser } from './browser-search.ts';

interface Hit {
  path: string;
  anchor: string;
  section: string;
  title: string;
  heading: string;
  url: string;
  snippet: string;
  terms: string[];
}
interface Options {
  lang: string;
  version: string;
  section: string;
  limit: number;
  signal?: AbortSignal;
}
type Search = (service: object, query: string, options: Options) => Promise<Hit[]>;

const SCRIPTS: Record<string, Search> = { algolia: algolia.search, meilisearch: meilisearch.search, typesense: typesense.search };
const SERVICES = {
  algolia: { name: 'algolia', app: 'LATIN1', index: 'docs v2', searchKey: 'search-only-key' },
  meilisearch: { name: 'meilisearch', host: 'https://search.example.com/meili', index: 'docs', searchKey: 'search-only-key' },
  typesense: { name: 'typesense', host: 'https://search.example.com:8108/', collection: 'docs', searchKey: 'search-only-key' },
};

// ---- Records, as the uploader stores them ---------------------------------------------------------------

interface Doc {
  id: string;
  path: string;
  anchor: string;
  title: string;
  heading: string;
  url: string;
  section: string;
  text: string;
  lang: string;
  version: string;
}

const LONG =
  'Before you start, make sure the machine has a recent Node and a terminal you are used to. ' +
  'Then install the kit with npm, which takes a minute or two on a slow connection and less on a fast one. ' +
  'Once it is in place, run kit check to see that everything works as it should, then read the next guide.';
const HOSTILE_TITLE = '<img src=x onerror="alert(1)">';
const HOSTILE_HEADING = '</mark><script>alert(1)</script>';
const HOSTILE_TEXT = 'To install it, see <b onclick="alert(1)">here</b> & "there".';

const DOCS: Doc[] = [
  { id: '1', path: 'guides/install', anchor: '', title: 'Install', heading: '', url: '/docs/1.x/guides/install/', section: 'guides', text: LONG, lang: 'en', version: '1.x' },
  { id: '2', path: 'guides/install', anchor: 'steps', title: 'Install', heading: 'Steps', url: '/docs/1.x/guides/install/#steps', section: 'guides', text: 'Run npm install kit, then kit init.', lang: 'en', version: '1.x' },
  { id: '3', path: 'reference/cli', anchor: 'install', title: 'Commands', heading: 'kit install', url: '/docs/1.x/reference/cli/#install', section: 'reference', text: 'Installs a package.', lang: 'en', version: '1.x' },
  { id: '4', path: 'guides/install', anchor: '', title: 'Cài đặt', heading: '', url: '/docs/1.x/vi/guides/install/', section: 'guides', text: 'Cài đặt bộ kit bằng npm install.', lang: 'vi', version: '1.x' },
  { id: '5', path: 'guides/install', anchor: '', title: 'Install', heading: '', url: '/docs/guides/install/', section: 'guides', text: 'Install version two.', lang: 'en', version: '2.x' },
  { id: '6', path: 'guides/hostile', anchor: 'x', title: HOSTILE_TITLE, heading: HOSTILE_HEADING, url: '/docs/1.x/guides/hostile/#x', section: 'guides', text: HOSTILE_TEXT, lang: 'en', version: '1.x' },
  { id: '7', path: 'guides/tips', anchor: '', title: 'Install tips', heading: '', url: '/docs/1.x/guides/tips/', section: 'guides', text: `Notes. ${'Keep the tools up to date and the cache small. '.repeat(6)}`, lang: 'en', version: '1.x' },
];

/** A word of a query, as each service matches it here: the start of a word, in any case. */
function wordPattern(words: string[]): RegExp {
  const sorted = [...words].sort((a, b) => b.length - a.length).map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp(`(?<![\\p{L}\\p{N}])(${sorted.join('|')})`, 'giu');
}

function matches(value: string, words: string[]): boolean {
  return words.length > 0 && wordPattern(words).test(value);
}

/** Records with every word of the query in their title, heading or text, and the fields asked for. */
function found(words: string[], conditions: [string, string][]): Doc[] {
  return DOCS.filter(
    (doc) =>
      conditions.every(([name, value]) => doc[name as keyof Doc] === value) &&
      words.every((word) => matches(`${doc.title} ${doc.heading} ${doc.text}`, [word])),
  );
}

/** A value with the query's words marked. */
function mark(value: string, words: string[], start: string, end: string): string {
  return value.replace(wordPattern(words), `${start}$1${end}`);
}

/** About `count` words of a text, from a little before its first match, with `marker` where text is left out. */
function crop(value: string, words: string[], count: number, marker: string): string {
  const tokens = value.split(' ');
  const first = Math.max(0, tokens.findIndex((token) => matches(token, words)));
  const from = Math.max(0, Math.min(first - Math.floor(count / 2), tokens.length - count));
  const to = Math.min(tokens.length, from + count);
  return `${from > 0 ? marker : ''}${tokens.slice(from, to).join(' ')}${to < tokens.length ? marker : ''}`;
}

function pick(doc: Doc, fields: string[]): Partial<Doc> {
  return Object.fromEntries(fields.map((field) => [field, doc[field as keyof Doc]]));
}

const queryWords = (query: string) => query.split(/\s+/).filter(Boolean);

// ---- The stand-ins for each service's search API -----------------------------------------------------------

interface Sent {
  url: URL;
  method: string;
  headers: Headers;
  body: string;
  init: RequestInit;
}

/** Algolia: `POST https://{app}-dsn.algolia.net/1/indexes/{index}/query`, its parameters a query string in `params`. */
function algoliaAnswer(sent: Sent): Response {
  const params = new URLSearchParams((JSON.parse(sent.body) as { params: string }).params);
  const words = queryWords(params.get('query') ?? '');
  const conditions = (JSON.parse(params.get('facetFilters') ?? '[]') as string[]).map((filter): [string, string] => {
    const at = filter.indexOf(':');
    return [filter.slice(0, at), filter.slice(at + 1).replace(/^\\-/, '-')];
  });
  const start = params.get('highlightPreTag') ?? '<em>';
  const end = params.get('highlightPostTag') ?? '</em>';
  const [snippetField, count] = (JSON.parse(params.get('attributesToSnippet') ?? '[]') as string[])[0]?.split(':') ?? [];
  const highlighted = JSON.parse(params.get('attributesToHighlight') ?? '[]') as string[];
  const level = (value: string) => ({ value: mark(value, words, start, end), matchLevel: matches(value, words) ? 'full' : 'none', matchedWords: words.filter((word) => matches(value, [word])), fullyHighlighted: false });
  const hits = found(words, conditions)
    .slice(0, Number(params.get('hitsPerPage')))
    .map((doc) => ({
      ...pick(doc, JSON.parse(params.get('attributesToRetrieve') ?? '[]') as string[]),
      objectID: doc.id,
      _highlightResult: Object.fromEntries(highlighted.map((field) => [field, level(doc[field as keyof Doc])])),
      _snippetResult: {
        [snippetField ?? 'text']: { value: mark(crop(doc.text, words, Number(count), params.get('snippetEllipsisText') ?? '…'), words, start, end), matchLevel: matches(doc.text, words) ? 'full' : 'none' },
      },
    }));
  return Response.json({ hits, nbHits: hits.length, page: 0, nbPages: 1, hitsPerPage: Number(params.get('hitsPerPage')), processingTimeMS: 1, query: params.get('query'), params: params.toString() });
}

/** Meilisearch: `POST {host}/indexes/{uid}/search` with a JSON body; matches marked and cut in `_formatted`. */
function meilisearchAnswer(sent: Sent): Response {
  const body = JSON.parse(sent.body) as Record<string, unknown> & { q: string; limit: number; filter: string[]; attributesToRetrieve: string[]; attributesToHighlight: string[]; attributesToCrop: string[]; cropLength: number; cropMarker: string; highlightPreTag: string; highlightPostTag: string };
  const words = queryWords(body.q);
  const conditions = body.filter.map((filter): [string, string] => {
    const condition = /^(\w+) = "((?:[^"\\]|\\.)*)"$/.exec(filter);
    assert.ok(condition, `a filter Meilisearch reads: ${filter}`);
    return [condition[1] ?? '', (condition[2] ?? '').replace(/\\(.)/g, '$1')];
  });
  const hits = found(words, conditions)
    .slice(0, body.limit)
    .map((doc) => {
      const retrieved = pick(doc, body.attributesToRetrieve);
      const formatted: Record<string, string> = {};
      for (const [field, value] of Object.entries(retrieved)) {
        let shown = String(value);
        if (body.attributesToCrop.includes(field)) shown = crop(shown, words, body.cropLength, body.cropMarker);
        if (body.attributesToHighlight.includes(field)) shown = mark(shown, words, body.highlightPreTag, body.highlightPostTag);
        formatted[field] = shown;
      }
      return { ...retrieved, _formatted: formatted };
    });
  return Response.json({ hits, query: body.q, processingTimeMs: 1, limit: body.limit, offset: 0, estimatedTotalHits: hits.length });
}

/** Typesense: `GET {host}/collections/{collection}/documents/search`; with highlight v1 off, each hit's `highlight`. */
function typesenseAnswer(sent: Sent, { unmatched = 'left out' }: { unmatched?: 'left out' | 'plain' } = {}): Response {
  const params = sent.url.searchParams;
  const words = queryWords(params.get('q') ?? '');
  const conditions = (params.get('filter_by') ?? '')
    .split(' && ')
    .filter(Boolean)
    .map((filter): [string, string] => {
      const condition = /^(\w+):=`([^`]*)`$/.exec(filter);
      assert.ok(condition, `a filter Typesense reads: ${filter}`);
      return [condition[1] ?? '', condition[2] ?? ''];
    });
  const start = params.get('highlight_start_tag') ?? '<mark>';
  const end = params.get('highlight_end_tag') ?? '</mark>';
  const affix = Number(params.get('highlight_affix_num_tokens') ?? 4);
  const hits = found(words, conditions)
    .slice(0, Number(params.get('per_page')))
    .map((doc) => {
      const highlight: Record<string, { snippet: string; matched_tokens: string[] }> = {};
      for (const field of (params.get('highlight_fields') ?? '').split(',')) {
        const value = String(doc[field as keyof Doc]);
        const tokens = value.match(wordPattern(words)) ?? [];
        if (tokens.length === 0) {
          if (unmatched === 'plain') highlight[field] = { snippet: value, matched_tokens: [] };
          continue;
        }
        // Short values are marked whole; longer ones cut to the words around the first match, with no marker.
        const all = value.split(' ');
        const first = Math.max(0, all.findIndex((token) => matches(token, words)));
        const shown = all.length < 30 ? value : all.slice(Math.max(0, first - affix), first + affix + 1).join(' ');
        highlight[field] = { snippet: mark(shown, words, start, end), matched_tokens: tokens };
      }
      return { document: pick(doc, (params.get('include_fields') ?? '').split(',')), highlight, text_match: 1 };
    });
  return Response.json({ facet_counts: [], found: hits.length, hits, out_of: DOCS.length, page: 1, request_params: { collection_name: 'docs', per_page: Number(params.get('per_page')), q: params.get('q') }, search_time_ms: 1 });
}

/** Every request the scripts sent, in order. */
const sent: Sent[] = [];
/** How the stand-in answers, which a test can change. */
let answer: (request: Sent) => Response | Promise<Response> = standIn;

function standIn(request: Sent): Response {
  if (request.url.hostname === 'latin1-dsn.algolia.net') return algoliaAnswer(request);
  if (request.url.pathname.startsWith('/meili/')) return meilisearchAnswer(request);
  return typesenseAnswer(request);
}

globalThis.fetch = async (input: string | URL | Request, init: RequestInit = {}) => {
  const request: Sent = { url: new URL(String(input)), method: init.method ?? 'GET', headers: new Headers(init.headers), body: String(init.body ?? ''), init };
  sent.push(request);
  init.signal?.throwIfAborted();
  return answer(request);
};

async function searchWith(name: keyof typeof SERVICES, query: string, options: Partial<Options> = {}, service: object = SERVICES[name]): Promise<{ hits: Hit[]; request: Sent }> {
  const before = sent.length;
  const hits = await SCRIPTS[name]!(service, query, { lang: 'en', version: '1.x', section: '', limit: 10, ...options });
  assert.equal(sent.length, before + 1, 'one request');
  return { hits, request: sent.at(-1)! };
}

// ---- The requests -------------------------------------------------------------------------------------------

test('Algolia is asked at its search endpoint, with the application ID and search key, for the page’s language, version and tab', async () => {
  const signal = new AbortController().signal;
  const { request } = await searchWith('algolia', 'install kit', { section: 'guides', limit: 5, signal });
  assert.equal(request.url.href, 'https://latin1-dsn.algolia.net/1/indexes/docs%20v2/query');
  assert.equal(request.method, 'POST');
  assert.equal(request.headers.get('x-algolia-application-id'), 'LATIN1');
  assert.equal(request.headers.get('x-algolia-api-key'), 'search-only-key');
  assert.equal(request.headers.get('content-type'), 'application/json');
  assert.equal(request.init.credentials, 'omit');
  assert.equal(request.init.signal, signal);
  const body = JSON.parse(request.body) as { params: string };
  assert.deepEqual(Object.keys(body), ['params']);
  assert.doesNotMatch(body.params, /\+/, 'spaces are written as %20');
  const params = Object.fromEntries(new URLSearchParams(body.params));
  assert.deepEqual(params, {
    query: 'install kit',
    hitsPerPage: '5',
    facetFilters: '["lang:en","version:1.x","section:guides"]',
    attributesToRetrieve: '["path","anchor","title","heading","url","section","text"]',
    attributesToHighlight: '["title","heading"]',
    attributesToSnippet: '["text:24"]',
    highlightPreTag: '\uE000',
    highlightPostTag: '\uE001',
    snippetEllipsisText: '…',
  });
  // Without versions or a tab, only the language; a value starting with "-" is escaped, or it would mean "not".
  const plain = await searchWith('algolia', 'install', { version: '', lang: '-x' });
  assert.equal(new URLSearchParams((JSON.parse(plain.request.body) as { params: string }).params).get('facetFilters'), '["lang:\\\\-x"]');
});

test('Meilisearch is asked at its search route under the host, with a Bearer key, filtered with quoted values', async () => {
  const signal = new AbortController().signal;
  const { request } = await searchWith('meilisearch', 'install kit', { section: 'guides', limit: 5, signal });
  assert.equal(request.url.href, 'https://search.example.com/meili/indexes/docs/search');
  assert.equal(request.method, 'POST');
  assert.equal(request.headers.get('authorization'), 'Bearer search-only-key');
  assert.equal(request.headers.get('content-type'), 'application/json');
  assert.equal(request.init.credentials, 'omit');
  assert.equal(request.init.signal, signal);
  assert.deepEqual(JSON.parse(request.body), {
    q: 'install kit',
    limit: 5,
    filter: ['lang = "en"', 'version = "1.x"', 'section = "guides"'],
    attributesToRetrieve: ['path', 'anchor', 'title', 'heading', 'url', 'section', 'text'],
    attributesToHighlight: ['title', 'heading', 'text'],
    attributesToCrop: ['text'],
    cropLength: 24,
    cropMarker: '…',
    highlightPreTag: '\uE000',
    highlightPostTag: '\uE001',
  });
  // Quotes and backslashes in a value are escaped; a host with a slash at the end, and an index's
  // name, go into the address as they should.
  answer = () => Response.json({ hits: [] });
  try {
    const odd = await searchWith('meilisearch', 'install', { version: '', section: 'say "hi" \\o/' }, { ...SERVICES.meilisearch, host: 'https://search.example.com/', index: 'docs/2' });
    assert.equal(odd.request.url.href, 'https://search.example.com/indexes/docs%2F2/search');
    assert.deepEqual((JSON.parse(odd.request.body) as { filter: string[] }).filter, ['lang = "en"', 'section = "say \\"hi\\" \\\\o/"']);
  } finally {
    answer = standIn;
  }
});

test('Typesense is asked at its search route with its key header, for the title, heading and text, filtered with values between backticks', async () => {
  const signal = new AbortController().signal;
  const { request } = await searchWith('typesense', 'install kit', { section: 'guides', limit: 5, signal });
  assert.equal(request.url.origin + request.url.pathname, 'https://search.example.com:8108/collections/docs/documents/search');
  assert.equal(request.method, 'GET');
  assert.equal(request.headers.get('x-typesense-api-key'), 'search-only-key');
  assert.equal(request.init.credentials, 'omit');
  assert.equal(request.init.signal, signal);
  assert.doesNotMatch(request.url.search, /\+/, 'spaces are written as %20');
  assert.deepEqual(Object.fromEntries(request.url.searchParams), {
    q: 'install kit',
    query_by: 'title,heading,text',
    filter_by: 'lang:=`en` && version:=`1.x` && section:=`guides`',
    per_page: '5',
    include_fields: 'path,anchor,title,heading,url,section,text',
    highlight_fields: 'title,heading,text',
    highlight_start_tag: '\uE000',
    highlight_end_tag: '\uE001',
    highlight_affix_num_tokens: '12',
    enable_highlight_v1: 'false',
  });
  const plain = await searchWith('typesense', 'install', { version: '', lang: '' });
  assert.equal(plain.request.url.searchParams.has('filter_by'), false, 'nothing to filter by');
  // A backtick can't be written between backticks, so such a value isn't searched for at all.
  const before = sent.length;
  await assert.rejects(SCRIPTS.typesense!(SERVICES.typesense, 'install', { lang: 'en', version: 'a`b', section: '', limit: 10 }), /backtick/);
  assert.equal(sent.length, before);
});

test('an Algolia application ID that is not one is refused before anything is sent', async () => {
  const before = sent.length;
  for (const app of ['evil.example/x', 'a b', '']) {
    await assert.rejects(SCRIPTS.algolia!({ ...SERVICES.algolia, app }, 'install', { lang: 'en', version: '', section: '', limit: 10 }), /isn't an Algolia application ID/);
  }
  assert.equal(sent.length, before);
});

// ---- The answers ----------------------------------------------------------------------------------------------

test('each service’s answer becomes results as the site’s own search gives them, filtered as asked', async () => {
  for (const name of ['algolia', 'meilisearch', 'typesense'] as const) {
    const { hits } = await searchWith(name, 'install', { section: 'guides' });
    // English, version 1.x, in the Guides tab: not Vietnamese, version 2.x or the Reference tab.
    assert.deepEqual(
      hits.map((hit) => hit.url),
      ['/docs/1.x/guides/install/', '/docs/1.x/guides/install/#steps', '/docs/1.x/guides/hostile/#x', '/docs/1.x/guides/tips/'],
      name,
    );
    const [first, second] = hits;
    assert.deepEqual(Object.keys(first ?? {}), ['path', 'anchor', 'section', 'title', 'heading', 'url', 'snippet', 'terms'], name);
    assert.deepEqual({ ...second, snippet: '' }, { path: 'guides/install', anchor: 'steps', section: 'guides', title: 'Install', heading: 'Steps', url: '/docs/1.x/guides/install/#steps', snippet: '', terms: ['install'] }, name);
    assert.equal(second?.snippet, 'Run npm install kit, then kit init.', name);
    // A long text is cut to the words around the match, with "…" where it leaves text out.
    assert.match(first?.snippet ?? '', /^….* install the kit with npm, .*…$/, name);
    assert.ok((first?.snippet.length ?? 0) < 220, `${name}: ${first?.snippet}`);
    assert.doesNotMatch(first?.snippet ?? '', /[\uE000\uE001]/, name);
    // The other tab, and the whole site.
    assert.deepEqual((await searchWith(name, 'install', { section: 'reference' })).hits.map((hit) => hit.heading), ['kit install'], name);
    assert.equal((await searchWith(name, 'install', { version: '2.x' })).hits[0]?.snippet, 'Install version two.', name);
    assert.deepEqual((await searchWith(name, 'install', { lang: 'vi' })).hits.map((hit) => hit.title), ['Cài đặt'], name);
    assert.deepEqual((await searchWith(name, 'zzqx')).hits, [], name);
  }
});

test('the words a service marks become terms, which mark the same words in the snippet as the site’s own search does', async () => {
  const { termSpans } = browser();
  for (const name of ['algolia', 'meilisearch', 'typesense'] as const) {
    const { hits } = await searchWith(name, 'inst kit', { section: 'guides' });
    const steps = hits.find((hit) => hit.anchor === 'steps');
    assert.ok(steps, name);
    // Each service marks the start of a word that matched; the dialog marks the same.
    assert.deepEqual(steps.terms, ['inst', 'kit'], name);
    const marked = termSpans(steps.snippet, steps.terms).map(([start, end]) => steps.snippet.slice(start, end));
    assert.deepEqual(marked, ['inst', 'kit', 'kit'], name);
  }
});

test('a result whose text the service gave no snippet of shows the text’s start, as the site’s own search does', async () => {
  for (const name of ['algolia', 'meilisearch', 'typesense'] as const) {
    // "tips" is only in the title, so the service marks nothing in the text.
    const { hits } = await searchWith(name, 'tips');
    const [tips] = hits;
    assert.equal(tips?.title, 'Install tips', name);
    assert.deepEqual(tips?.terms, ['tips'], name);
    assert.match(tips?.snippet ?? '', /^Notes\. Keep the tools up to date/, name);
    assert.ok((tips?.snippet.length ?? 0) <= 200, `${name}: ${tips?.snippet}`);
  }
  // Typesense may give a field that didn't match unmarked and whole: its start is shown instead.
  answer = (request) => typesenseAnswer(request, { unmatched: 'plain' });
  try {
    const { hits } = await searchWith('typesense', 'tips');
    assert.match(hits[0]?.snippet ?? '', /^Notes\. Keep the tools up to date and the cache small\. .*…$/);
    assert.ok((hits[0]?.snippet.length ?? 0) <= 161);
  } finally {
    answer = standIn;
  }
});

test('Typesense’s older `highlights`, from a server that still sends them, are read too', async () => {
  answer = () =>
    Response.json({
      found: 1,
      hits: [
        {
          document: pick(DOCS[1]!, ['path', 'anchor', 'title', 'heading', 'url', 'section', 'text']),
          highlights: [
            { field: 'heading', snippet: '\uE000Steps\uE001', matched_tokens: ['Steps'] },
            { field: 'text', snippet: 'Run npm \uE000install\uE001 kit, then', matched_tokens: ['install'] },
          ],
        },
      ],
    });
  try {
    const { hits } = await searchWith('typesense', 'install steps');
    assert.equal(hits[0]?.snippet, 'Run npm install kit, then…');
    assert.deepEqual(hits[0]?.terms, ['steps', 'install']);
  } finally {
    answer = standIn;
  }
});

test('what a service sends back stays text: markup in it is never read as markup', async () => {
  for (const name of ['algolia', 'meilisearch', 'typesense'] as const) {
    const { hits } = await searchWith(name, 'install', { section: 'guides' });
    const hostile = hits.find((hit) => hit.path === 'guides/hostile');
    assert.ok(hostile, name);
    assert.equal(hostile.title, HOSTILE_TITLE, name);
    assert.equal(hostile.heading, HOSTILE_HEADING, name);
    assert.equal(hostile.snippet, HOSTILE_TEXT, name);
    assert.deepEqual(hostile.terms, ['install'], name);
  }
});

test('a service that fails, or answers with something other than a list of hits, makes the search fail', async () => {
  for (const name of ['algolia', 'meilisearch', 'typesense'] as const) {
    for (const [response, message] of [
      [() => Response.json({ message: 'Invalid API key' }, { status: 403 }), /status 403/],
      [() => new Response('<html>Bad gateway</html>', { status: 502 }), /status 502/],
      [() => Response.json({ results: [] }), /no list of hits/],
      [() => new Response('not JSON'), /JSON/],
    ] as const) {
      answer = response;
      try {
        await assert.rejects(SCRIPTS[name]!(SERVICES[name], 'install', { lang: 'en', version: '', section: '', limit: 10 }), message, name);
      } finally {
        answer = standIn;
      }
    }
    // A search stopped while it waits stops its request, as `fetch` does with its signal.
    const controller = new AbortController();
    answer = (request) => new Promise((_, reject) => request.init.signal?.addEventListener('abort', () => reject(request.init.signal?.reason)));
    try {
      const waiting = SCRIPTS[name]!(SERVICES[name], 'install', { lang: 'en', version: '', section: '', limit: 10, signal: controller.signal });
      await new Promise((done) => setImmediate(done));
      controller.abort();
      await assert.rejects(waiting, { name: 'AbortError' }, name);
    } finally {
      answer = standIn;
    }
  }
});

test('the part each service’s script shares with the others is the same in all three', async () => {
  const marker = '// ---- The same in each service';
  const shared = await Promise.all(
    ['algolia', 'meilisearch', 'typesense'].map(async (name) => {
      const source = await readFile(new URL(`../assets/search/${name}.js`, import.meta.url), 'utf8');
      assert.ok(source.includes(marker), name);
      return source.slice(source.indexOf(marker));
    }),
  );
  assert.equal(shared[1], shared[0], 'meilisearch.js');
  assert.equal(shared[2], shared[0], 'typesense.js');
  // The words between marks are split as the site's own search splits them.
  const app = await readFile(new URL('../assets/app.js', import.meta.url), 'utf8');
  const split = (source: string) => /^const SPACE_OR_PUNCTUATION = (.*);$/m.exec(source)?.[1];
  assert.equal(split(shared[0] ?? ''), split(app));
  // app.js loads a script for each service it knows, and only those.
  const known = JSON.parse((/^const SERVICES = (\[.*\]);$/m.exec(app)?.[1] ?? '[]').replaceAll("'", '"')) as string[];
  const scripts = (await readdir(new URL('../assets/search/', import.meta.url))).map((file) => file.replace(/\.js$/, ''));
  assert.deepEqual(known, scripts.sort());
});
