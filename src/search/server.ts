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
 * It sets no CORS headers, and refuses requests a browser marks as coming from another site's
 * page, so other sites can't use it through their readers' browsers.
 */
export function createDocsSearchHandler(options: DocsSearchHandlerOptions): DocsSearchHandler {
  const { site } = options;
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
      if (request.headers.get('sec-fetch-site') === 'cross-site') {
        return answer(403, { error: "Search answers this site's own pages only, not pages on other sites." }, head);
      }
      if (request.method !== 'GET' && !head) {
        return answer(405, { error: 'Search answers GET and HEAD requests only.' }, head, { allow: 'GET, HEAD' });
      }
      const asked = readQuery(new URL(request.url).searchParams);
      if ('error' in asked) return answer(400, asked, head);
      const unavailable = { error: "The site's search index couldn't be loaded, so search isn't available here." };
      let docs;
      try {
        docs = await source.load();
      } catch {
        return answer(500, unavailable, head);
      }
      const language = pickLang(docs.site, asked.lang);
      if ('error' in language) return answer(400, language, head);
      const version = pickVersionOf(docs.site, asked.version);
      if (version && 'error' in version) return answer(400, version, head);
      let index;
      try {
        index = await searchIndexOf(docs, language, version);
      } catch {
        return answer(500, unavailable, head);
      }
      if (asked.section && !index.sections) return answer(500, { error: OLD_SEARCH_FILE }, head);
      const results = index.search(asked.query, asked.limit, asked.section);
      return answer(200, { results } satisfies SearchAnswer, head);
    },
  };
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
