import { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod';
import type { PageInfo, PagesFile } from '../build.ts';
import { VERSION } from '../util.ts';
import { OLD_SEARCH_FILE } from '../search/index.ts';
import type { DocsSource, LoadedDocs } from './source.ts';

export const MAX_QUERY = 200;

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;

const text = (value: string) => ({ content: [{ type: 'text' as const, text: value }] });
const oneLine = (value: string) => value.replace(/\s+/g, ' ').trim();

/** A top-level folder of the docs, which search can be limited to. */
export interface DocsSection {
  /** The folder name, passed as `section`. */
  name: string;
  /** The title readers see. */
  title: string;
}

/**
 * The sections of a site, in page order. `undefined` when the site was built before pages
 * carried their section's folder name, so it can't be searched by section.
 */
export function sectionsOf(site: PagesFile): DocsSection[] | undefined {
  const sections = new Map<string, DocsSection>();
  for (const page of site.pages) {
    const name = (page as Partial<PageInfo>).sectionName;
    if (name === undefined) return undefined;
    if (name && !sections.has(name)) sections.set(name, { name, title: page.section });
  }
  return [...sections.values()];
}

const sectionLabel = (section: DocsSection) => `${oneLine(section.title)} (\`${section.name}\`)`;

export interface DocsMcpServerOptions {
  /** The site's sections, named in the search tool's description so an agent knows what to pass. */
  sections?: DocsSection[];
}

/**
 * Makes a new server for each request or connection, after loading the docs so the search
 * tool can name the sections. If the docs can't be loaded yet, the tools say why when called.
 */
export function docsMcpServerFactory(source: DocsSource): () => Promise<McpServer> {
  return async () => {
    let sections: DocsSection[] | undefined;
    try {
      sections = sectionsOf((await source.load()).site);
    } catch {
      // Each tool reports the problem itself.
    }
    return createDocsMcpServer(source, { sections });
  };
}

/** An MCP server with three read-only tools over a site's docs: list, read and search. */
export function createDocsMcpServer(source: DocsSource, options: DocsMcpServerOptions = {}): McpServer {
  const named = options.sections?.length
    ? ` To search one part of the docs, pass section, one of: ${options.sections.map(sectionLabel).join(', ')}.`
    : '';
  const server = new McpServer(
    { name: 'plainnib', version: VERSION, websiteUrl: 'https://github.com/thepixelme/plainnib' },
    {
      instructions:
        'Documentation served by plainnib. Use search_docs to find the pages that answer a question, ' +
        'read_page to read a page in full as Markdown, and list_pages to see every page.',
    },
  );

  server.registerTool(
    'list_pages',
    {
      title: 'List pages',
      description:
        "Lists every page of the docs, in the sidebar's order, with its URL, a short description " +
        'and any fields the site gives its pages (such as an audience or a product), as JSON.',
      annotations: READ_ONLY,
    },
    async () => {
      const { site } = await source.load();
      const lines = [`${site.title}: ${site.pages.length} page${site.pages.length === 1 ? '' : 's'}.`];
      let section: string | undefined;
      for (const page of site.pages) {
        if (page.section !== section) {
          section = page.section;
          const name = (page as Partial<PageInfo>).sectionName;
          lines.push('', `## ${section && name ? sectionLabel({ name, title: section }) : section || 'Docs'}`);
        }
        lines.push(`- ${oneLine(page.title)}: ${page.url}${page.description ? `\n  ${oneLine(page.description)}` : ''}`);
        // The site's own frontmatter keys, as JSON on one line, so agents can tell pages apart by them.
        if (page.fields && Object.keys(page.fields).length > 0) lines.push(`  Fields: ${JSON.stringify(page.fields)}`);
      }
      return text(lines.join('\n'));
    },
  );

  server.registerTool(
    'read_page',
    {
      title: 'Read a page',
      description:
        'Returns one page of the docs as Markdown. Pass its URL or path, as list_pages or search_docs give it.',
      inputSchema: z.object({
        url: z.string().min(1).max(500).describe('The page URL or path, e.g. "/guides/setup"'),
      }),
      annotations: READ_ONLY,
    },
    async ({ url }) => {
      const docs = await source.load();
      const page = findPage(docs.site, url);
      if (!page) {
        const close = suggest(docs, url);
        const hint = close.length > 0 ? ` Close matches:\n${close.map((p) => `- ${p.title}: ${p.url}`).join('\n')}` : '';
        return { ...text(`There is no page at ${JSON.stringify(url)}.${hint}`), isError: true };
      }
      const markdown = await docs.markdown(page);
      const newline = markdown.indexOf('\n');
      const body = newline === -1 ? markdown : `${markdown.slice(0, newline)}\n\nURL: ${page.url}\n${markdown.slice(newline + 1)}`;
      return text(body);
    },
  );

  server.registerTool(
    'search_docs',
    {
      title: 'Search the docs',
      description:
        'Searches the docs and returns the best-matching parts of pages: page title, heading, URL and a snippet. ' +
        `Read a whole page with read_page.${named}`,
      inputSchema: z.object({
        query: z.string().min(1).max(MAX_QUERY).describe('Words to search for'),
        limit: z.number().int().min(1).max(20).default(8).describe('How many results to return, 1 to 20'),
        section: z
          .string()
          .min(1)
          .max(200)
          .optional()
          .describe('Only search this top-level folder of the docs, by its folder name, as list_pages shows it'),
      }),
      annotations: READ_ONLY,
    },
    async ({ query, limit, section }) => {
      const { site, search } = await source.load();
      if (section !== undefined) {
        const sections = sectionsOf(site);
        if (!sections || !search.sections) return { ...text(OLD_SEARCH_FILE), isError: true };
        if (!sections.some((known) => known.name === section)) {
          const valid = sections.length
            ? `The sections are: ${sections.map(sectionLabel).join(', ')}.`
            : 'These docs have no sections; search without one.';
          return { ...text(`There is no section ${JSON.stringify(section)}. ${valid}`), isError: true };
        }
      }
      const byPath = new Map(site.pages.map((page) => [page.path, page]));
      const hits = search.search(query, limit, section);
      if (hits.length === 0) {
        return text(`No results for ${JSON.stringify(query)}${section ? ` in the ${JSON.stringify(section)} section` : ''}.`);
      }
      const lines = hits.map((hit, i) => {
        const page = byPath.get(hit.path);
        const url = (page?.url ?? hit.url) + (hit.anchor ? `#${hit.anchor}` : '');
        const heading = hit.heading && hit.heading !== hit.title ? ` › ${oneLine(hit.heading)}` : '';
        return `${i + 1}. ${oneLine(hit.title)}${heading}\n   ${url}\n   ${oneLine(hit.snippet)}`;
      });
      return text(lines.join('\n\n'));
    },
  );

  return server;
}

/**
 * Finds a page from what an agent passes: a full URL, a path, with or without slashes,
 * `.md`, `index.html`, a `#fragment` or a query. Only looks the result up in the page list.
 */
export function findPage(site: PagesFile, input: string): PageInfo | undefined {
  const path = toPath(site, input);
  if (path === undefined) return undefined;
  return site.pages.find((page) => page.path === path) ?? site.pages.find((page) => page.path.toLowerCase() === path.toLowerCase());
}

function toPath(site: PagesFile, input: string): string | undefined {
  let value = input.trim();
  let basePath = '/';
  if (site.url) {
    try {
      basePath = new URL(site.url).pathname;
    } catch {
      // Keep the root.
    }
  }
  try {
    if (/^[a-z][a-z\d+.-]*:\/\//i.test(value)) value = new URL(value).pathname;
  } catch {
    return undefined;
  }
  value = value.replace(/[?#].*$/, '');
  try {
    value = decodeURIComponent(value);
  } catch {
    // Use it as written.
  }
  if (!value.startsWith('/')) value = `/${value}`;
  if (basePath !== '/' && (value === basePath.slice(0, -1) || value.startsWith(basePath))) {
    value = `/${value.slice(basePath.length)}`;
  }
  const path = value
    .replace(/\/index\.(html|md)$/i, '')
    .replace(/\.(html|md)$/i, '')
    .replace(/^\/+|\/+$/g, '');
  return path === 'index' ? '' : path;
}

/** Up to three pages close to what was asked: similar paths first, then search hits. */
function suggest(docs: LoadedDocs, input: string): PageInfo[] {
  const found: PageInfo[] = [];
  const path = (toPath(docs.site, input) ?? '').toLowerCase();
  if (path) {
    const near = docs.site.pages
      .map((page) => ({ page, distance: editDistance(path, page.path.toLowerCase()) }))
      .filter(({ distance }) => distance <= Math.max(2, Math.floor(path.length * 0.3)))
      .sort((a, b) => a.distance - b.distance);
    for (const { page } of near.slice(0, 3)) found.push(page);
  }
  const words = input
    .replace(/^[a-z][a-z\d+.-]*:\/\/[^/]+/i, '')
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word.length > 1 && !['md', 'html', 'index', 'docs'].includes(word.toLowerCase()))
    .join(' ')
    .slice(0, MAX_QUERY);
  if (words && found.length < 3) {
    const byPath = new Map(docs.site.pages.map((page) => [page.path, page]));
    for (const hit of docs.search.search(words, 20)) {
      const page = byPath.get(hit.path);
      if (page && !found.includes(page)) found.push(page);
      if (found.length === 3) break;
    }
  }
  return found;
}

/** How many single-character edits turn `a` into `b`. */
function editDistance(a: string, b: string): number {
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      current[j] = Math.min((previous[j] ?? 0) + 1, (current[j - 1] ?? 0) + 1, (previous[j - 1] ?? 0) + cost);
    }
    previous = current;
  }
  return previous[b.length] ?? 0;
}
