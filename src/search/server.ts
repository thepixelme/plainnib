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
 * The search endpoint: `GET <base>_plainnib/search?q=…&section=…&limit=…`, answered with JSON from
 * the site's own search index, with the same results as the browser's search. It reads only the
 * query, so any path can be sent to it. Works on any host that speaks `Request`/`Response`, and
 * inside `plainnib serve` and `dev`.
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
      let docs;
      try {
        docs = await source.load();
      } catch {
        return answer(500, { error: "The site's search index couldn't be loaded, so search isn't available here." }, head);
      }
      if (asked.section && !docs.search.sections) return answer(500, { error: OLD_SEARCH_FILE }, head);
      const results = docs.search.search(asked.query, asked.limit, asked.section);
      return answer(200, { results } satisfies SearchAnswer, head);
    },
  };
}

interface Query {
  query: string;
  section?: string;
  limit: number;
}

/** Reads `q`, `section` and `limit`, or says in plain words what is wrong with them. */
function readQuery(params: URLSearchParams): Query | { error: string } {
  for (const name of ['q', 'section', 'limit']) {
    if (params.getAll(name).length > 1) return { error: `Give "${name}" once.` };
  }
  const query = (params.get('q') ?? '').trim();
  if (!query) return { error: 'Give "q", the words to search for, such as ?q=install.' };
  if (query.length > MAX_QUERY) {
    return { error: `"q" is ${query.length} characters long; search for at most ${MAX_QUERY}.` };
  }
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
  return section ? { query, section, limit } : { query, limit };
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
