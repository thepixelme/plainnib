import type { LanguageInfo, PagesFile, VersionInfo } from '../build.ts';
import { defaultLanguage, languagesOf, searchIndexOf } from '../mcp/languages.ts';
import { defaultVersion, isVersioned, versionsOf } from '../mcp/versions.ts';
import { openSource, type DocsSource } from '../mcp/source.ts';
import { MAX_QUERY, OLD_SEARCH_FILE, SHOWN_RESULTS, type SearchHit } from './index.ts';

/** The most results one search can ask for. */
export const MAX_LIMIT = 20;

export interface DocsSearchHandlerOptions {
  /** A built site folder shipped with the function, the site's URL, or a source made in code. */
  site: string | DocsSource;
  /**
   * The origins of the docs sites whose pages may ask, such as `["https://docs.example.com"]`, for
   * a handler on a different host from its docs, as `"search": {"server": "<address>"}` sets up.
   * Their requests get CORS headers; other sites' pages are still refused. Default: none, for a
   * handler on the docs site's own host.
   */
  allowOrigins?: string[];
}

/** A web-standard handler: give it a `Request`, get a `Response`. */
export interface DocsSearchHandler {
  fetch(request: Request): Promise<Response>;
}

/** What the search endpoint answers: the results, best first, as the browser's search shows them. */
export interface SearchAnswer {
  results: SearchHit[];
}

/**
 * The search endpoint: `GET <base>_plainnib/search?q=…&lang=…&version=…&section=…&limit=…`, answered
 * with JSON from the site's own search index of the language asked for, the default one without
 * `lang`, and with versions, of the version asked for, the default one without `version`, with the
 * same results as the browser's search. It reads only the query, so any path can be sent to it.
 * Works on any host that speaks `Request`/`Response`, and inside `plainnib serve` and `dev`.
 *
 * It refuses requests a browser marks as coming from another site's page, so other sites can't
 * use it through their readers' browsers. With `allowOrigins`, pages from those origins are
 * answered, with the CORS headers their browsers need to read the answer; without it, no answer
 * has CORS headers.
 */
export function createDocsSearchHandler(options: DocsSearchHandlerOptions): DocsSearchHandler {
  const { site } = options;
  const origins = readOrigins(options.allowOrigins);
  let opened: Promise<DocsSource> | undefined;
  const source: DocsSource =
    typeof site === 'string'
      ? {
          label: site,
          async load() {
            opened ??= openSource(site).catch((error: unknown) => {
              opened = undefined;
              throw error;
            });
            return (await opened).load();
          },
        }
      : site;

  return {
    async fetch(request) {
      const head = request.method === 'HEAD';
      const origin = request.headers.get('origin');
      const allowed = origin !== null && origins.has(origin);
      // With origins to allow, answers differ by the page that asks, which caches are told.
      const cors: Record<string, string> = allowed ? { 'access-control-allow-origin': origin, vary: 'origin' } : origins.size > 0 ? { vary: 'origin' } : {};
      const reply = (status: number, body: object, headers: Record<string, string> = {}) => answer(status, body, head, { ...cors, ...headers });
      if (request.headers.get('sec-fetch-site') === 'cross-site' && !allowed) {
        return reply(403, { error: "Search answers this site's own pages only, not pages on other sites." });
      }
      // A page from an allowed origin may check first whether it can ask, as browsers do for some requests.
      if (request.method === 'OPTIONS' && allowed) {
        return new Response(null, {
          status: 204,
          headers: { ...cors, 'access-control-allow-methods': 'GET, HEAD', 'access-control-max-age': '86400', 'cache-control': 'no-store' },
        });
      }
      if (request.method !== 'GET' && !head) {
        return reply(405, { error: 'Search answers GET and HEAD requests only.' }, { allow: 'GET, HEAD' });
      }
      const asked = readQuery(new URL(request.url).searchParams);
      if ('error' in asked) return reply(400, asked);
      const unavailable = { error: "The site's search index couldn't be loaded, so search isn't available here." };
      let docs;
      try {
        docs = await source.load();
      } catch {
        return reply(500, unavailable);
      }
      const language = pickLang(docs.site, asked.lang);
      if ('error' in language) return reply(400, language);
      const version = pickVersionOf(docs.site, asked.version);
      if (version && 'error' in version) return reply(400, version);
      let index;
      try {
        index = await searchIndexOf(docs, language, version);
      } catch {
        return reply(500, unavailable);
      }
      if (asked.section && !index.sections) return reply(500, { error: OLD_SEARCH_FILE });
      const results = index.search(asked.query, asked.limit, asked.section);
      return reply(200, { results } satisfies SearchAnswer);
    },
  };
}

/**
 * The origins in `allowOrigins`, each as a browser sends it in `Origin`: `https://docs.example.com`,
 * with no path. Anything else is refused when the handler is made, rather than never matching.
 * Capitals and a default port are written as browsers write them.
 */
function readOrigins(list: string[] | undefined): Set<string> {
  if (list === undefined) return new Set();
  if (!Array.isArray(list)) throw new Error('allowOrigins must be a list of origins, such as ["https://docs.example.com"].');
  const origins = new Set<string>();
  for (const written of list) {
    let url: URL | undefined;
    try {
      url = typeof written === 'string' ? new URL(written) : undefined;
    } catch {
      // Said below.
    }
    const bare = url && url.pathname === '/' && !url.search && !url.hash && !url.username && !url.password && !/[?#]/.test(written);
    if (!url || (url.protocol !== 'https:' && url.protocol !== 'http:') || !bare) {
      const star = written === '*' ? ' "*" isn\'t taken, so that other sites\' pages still can\'t use the endpoint through their readers\' browsers.' : '';
      throw new Error(
        `allowOrigins has ${JSON.stringify(written)}, which isn't an origin. Give each docs site as a browser names it, its scheme and host only, such as "https://docs.example.com".${star}`,
      );
    }
    origins.add(url.origin);
  }
  return origins;
}

interface Query {
  query: string;
  lang?: string;
  version?: string;
  section?: string;
  limit: number;
}

/** Reads `q`, `lang`, `version`, `section` and `limit`, or says in plain words what is wrong with them. */
function readQuery(params: URLSearchParams): Query | { error: string } {
  for (const name of ['q', 'lang', 'version', 'section', 'limit']) {
    if (params.getAll(name).length > 1) return { error: `Give "${name}" once.` };
  }
  const query = (params.get('q') ?? '').trim();
  if (!query) return { error: 'Give "q", the words to search for, such as ?q=install.' };
  if (query.length > MAX_QUERY) {
    return { error: `"q" is ${query.length} characters long; search for at most ${MAX_QUERY}.` };
  }
  const lang = params.get('lang') ?? '';
  if (lang.length > MAX_QUERY) return { error: `"lang" is the code of one of the site's languages, such as "vi", at most ${MAX_QUERY} characters long.` };
  const version = params.get('version') ?? '';
  if (version.length > MAX_QUERY) return { error: `"version" is the name of one of the docs' versions, such as "1.x", at most ${MAX_QUERY} characters long.` };
  const section = params.get('section') ?? '';
  if (section.length > MAX_QUERY) return { error: `"section" is the name of a top-level folder, at most ${MAX_QUERY} characters long.` };
  let limit = SHOWN_RESULTS;
  const written = params.get('limit');
  if (written !== null) {
    limit = /^\d{1,3}$/.test(written) ? Number(written) : 0;
    if (limit < 1 || limit > MAX_LIMIT) {
      return { error: `"limit" must be a whole number from 1 to ${MAX_LIMIT}, not ${JSON.stringify(written)}.` };
    }
  }
  return { query, limit, ...(lang ? { lang } : {}), ...(version ? { version } : {}), ...(section ? { section } : {}) };
}

/**
 * The language `lang` names, matched without regard to capitals, or the default one when it is
 * left out. An unknown code is an error that lists the codes.
 */
function pickLang(site: PagesFile, lang: string | undefined): LanguageInfo | { error: string } {
  const main = defaultLanguage(site);
  if (!lang) return main;
  const languages = languagesOf(site);
  const found = languages.find((language) => language.code.toLowerCase() === lang.toLowerCase());
  if (found) return found;
  const codes = languages.map((language) => JSON.stringify(language.code));
  const valid =
    languages.length > 1
      ? `Give "lang" as one of ${codes.join(', ')}, or leave it out to search the default language, ${JSON.stringify(main.code)}.`
      : `These docs are in one language, ${JSON.stringify(main.code)}, so leave out "lang".`;
  return { error: `There is no language ${JSON.stringify(lang)}. ${valid}` };
}

/**
 * The version `version` names, matched without regard to capitals, or the default one when it is
 * left out; nothing for docs without versions. An unknown name is an error that lists the
 * versions, and a version on a site of its own is one that says where it is.
 */
function pickVersionOf(site: PagesFile, version: string | undefined): VersionInfo | { error: string } | undefined {
  if (!isVersioned(site)) return version ? { error: 'These docs have no versions, so leave out "version".' } : undefined;
  const main = defaultVersion(site);
  if (!version) return main;
  const versions = versionsOf(site);
  const found = versions.find((each) => each.name.toLowerCase() === version.toLowerCase());
  if (found?.url !== undefined) return { error: `The version ${JSON.stringify(found.name)} is on a site of its own, ${found.url}, so search it there.` };
  if (found) return found;
  const names = versions.filter((each) => each.url === undefined).map((each) => JSON.stringify(each.name));
  return { error: `There is no version ${JSON.stringify(version)}. Give "version" as one of ${names.join(', ')}, or leave it out to search the default version, ${JSON.stringify(main?.name)}.` };
}

function answer(status: number, body: object, head: boolean, headers: Record<string, string> = {}): Response {
  return new Response(head ? null : JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      ...headers,
    },
  });
}

/**
 * Whether a result's `url` is a path on the site that asked, as the search dialog takes it (see
 * `isSiteLink` in assets/app.js): one slash, then not another, and no control characters or
 * backslashes, which browsers drop or read as slashes, so that `/\t/evil.example` leads to
 * `//evil.example`; and still on the same origin once read as a browser reads it.
 */
function isSitePath(url: string): boolean {
  if (!/^\/(?!\/)/.test(url) || /[\u0000-\u001f\u007f-\u009f\\]/.test(url)) return false;
  const site = 'https://docs.invalid';
  try {
    return new URL(url, site).origin === site;
  } catch {
    return false;
  }
}

/** The fields the search dialog shows, which every result must have. */
const HIT_FIELDS = ['title', 'heading', 'url', 'snippet'] as const;
/** Fields plainnib's own endpoint gives too, which other endpoints may leave out. */
const OPTIONAL_FIELDS = ['path', 'anchor', 'section'] as const;

/**
 * What is wrong with an answer to a search, measured against what the search dialog reads: an
 * object with `results`, a list of at most `limit` results, each with `title`, `heading`, `url`
 * and `snippet` as strings, `url` being a path on the docs site such as "/guides/install/", and
 * `terms`, the matched words, as a list of strings. `path`, `anchor` and `section`, which
 * plainnib's own endpoint gives too, may be left out, but must be strings when given. Other fields
 * are allowed. Nothing wrong gives an empty list.
 */
export function checkSearchAnswer(body: unknown, limit = MAX_LIMIT): string[] {
  const results = (body as { results?: unknown } | null)?.results;
  if (typeof body !== 'object' || body === null || Array.isArray(body) || !Array.isArray(results)) {
    return ['The answer must be a JSON object with "results", a list of results, such as {"results": []}.'];
  }
  const problems: string[] = [];
  if (results.length > limit) problems.push(`"results" has ${results.length} results, but the search asked for at most ${limit} ("limit").`);
  results.forEach((hit: unknown, i) => {
    const at = `"results[${i}]"`;
    if (typeof hit !== 'object' || hit === null || Array.isArray(hit)) {
      problems.push(`${at} must be an object.`);
      return;
    }
    const fields = hit as Record<string, unknown>;
    const missing = [
      ...HIT_FIELDS.filter((name) => typeof fields[name] !== 'string'),
      ...OPTIONAL_FIELDS.filter((name) => fields[name] !== undefined && typeof fields[name] !== 'string'),
    ];
    if (missing.length > 0) problems.push(`${at} must have ${missing.map((name) => `"${name}"`).join(', ')} as ${missing.length === 1 ? 'a string' : 'strings'}.`);
    if (typeof fields.url === 'string' && !isSitePath(fields.url)) {
      const unsafe = /[\u0000-\u001f\u007f-\u009f\\]/.test(fields.url) ? ', without tabs, line breaks or other control characters, or backslashes, which browsers read in ways that can lead to another site' : '';
      problems.push(`${at}.url must be a path on the docs site, starting with "/"${unsafe}, such as "/guides/install/#setup", not ${JSON.stringify(fields.url.slice(0, 100))}: the search dialog leads only to its own site's pages.`);
    }
    if (!Array.isArray(fields.terms) || !fields.terms.every((term) => typeof term === 'string')) {
      problems.push(`${at}.terms must be a list of the words that matched, as strings, such as ["install"]; it may be empty.`);
    }
  });
  return problems;
}

export interface CheckSearchEndpointOptions {
  /** Words that find something on the site, so results can be checked. Default: `"install"`. */
  query?: string;
  /**
   * The docs site's origin, such as `https://docs.example.com`, for an endpoint on another host:
   * each request says it comes from there, and its answers must allow it (CORS).
   */
  origin?: string;
  /** Sends the requests. Default: `fetch`. Tests pass a handler's own. */
  fetch?: (url: string, init: RequestInit) => Promise<Response>;
}

/**
 * Checks that the endpoint at `address` answers as the search dialog needs, so it can be
 * `search.server`, and as the search guide's "Your own search address" asks: a search with `q` and
 * `limit` is answered within 3 seconds, with status 200 and JSON, and results as
 * `checkSearchAnswer` describes; and with `section`, every result is in that section. With
 * `origin`, each answer must allow that origin. It asks only what the browser asks, so it never
 * sends a search without `q`. It gives what is wrong, in plain words; nothing wrong gives an empty
 * list.
 */
export async function checkSearchEndpoint(address: string, options: CheckSearchEndpointOptions = {}): Promise<string[]> {
  const send = options.fetch ?? ((url: string, init: RequestInit) => fetch(url, init));
  const query = options.query ?? 'install';
  const problems: string[] = [];
  const ask = async (params: Record<string, string>): Promise<{ response: Response; body: unknown } | undefined> => {
    const url = new URL(address);
    for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value);
    const shown = `${url.search || '(no query)'}`;
    let response: Response;
    try {
      response = await send(url.href, { headers: { accept: 'application/json', ...(options.origin ? { origin: options.origin } : {}) }, signal: AbortSignal.timeout(10_000) });
    } catch (error) {
      problems.push(`${shown}: couldn't reach the endpoint: ${(error as Error).message}`);
      return undefined;
    }
    if (options.origin) {
      const allowed = response.headers.get('access-control-allow-origin');
      if (allowed !== options.origin && allowed !== '*') {
        problems.push(`${shown}: the answer doesn't allow pages from ${options.origin}: it needs the header Access-Control-Allow-Origin: ${options.origin}.`);
      }
    }
    if (!/^application\/json\b/i.test(response.headers.get('content-type') ?? '')) {
      problems.push(`${shown}: the answer must be JSON, with Content-Type: application/json, not ${JSON.stringify(response.headers.get('content-type') ?? 'none')}.`);
    }
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      problems.push(`${shown}: the answer isn't JSON.`);
      return undefined;
    }
    return { response, body };
  };

  const limit = 2;
  const started = performance.now();
  const first = await ask({ q: query, limit: String(limit) });
  const took = performance.now() - started;
  // The search dialog waits this long for an answer, then searches the site's own index instead.
  if (first && took > 3000) problems.push(`?q=${query}: the answer took ${(took / 1000).toFixed(1)} s, but the search dialog waits 3 s, then searches the site's own index instead.`);
  if (first) {
    if (first.response.status !== 200) problems.push(`?q=${query}: the answer must have status 200, not ${first.response.status}.`);
    else problems.push(...checkSearchAnswer(first.body, limit).map((problem) => `?q=${query}: ${problem}`));
  }
  // With a section, every result must be in it. The first result's section is one the endpoint knows.
  const section = ((first?.body as { results?: { section?: unknown }[] } | undefined)?.results ?? []).find((hit) => typeof hit?.section === 'string' && hit.section)?.section as string | undefined;
  if (section && first?.response.status === 200) {
    const inSection = await ask({ q: query, section });
    if (inSection) {
      const shape = checkSearchAnswer(inSection.body);
      const wrong = shape.length > 0 ? [] : (inSection.body as SearchAnswer).results.filter((hit) => hit.section !== section);
      if (inSection.response.status !== 200) problems.push(`?section=${section}: the answer must have status 200, not ${inSection.response.status}.`);
      else problems.push(...shape.map((problem) => `?section=${section}: ${problem}`));
      if (wrong.length > 0) problems.push(`?section=${section}: ${wrong.length} of the results are in other sections, but only results in "${section}" were asked for.`);
    }
  }
  return problems;
}
