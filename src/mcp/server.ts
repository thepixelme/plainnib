import { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod';
import type { LanguageInfo, PageInfo, PagesFile, VersionInfo } from '../build.ts';
import { VERSION } from '../util.ts';
import { OLD_SEARCH_FILE } from '../search/index.ts';
import {
  basePathOf,
  defaultLanguage,
  isTranslated,
  languageLabel,
  languagesLine,
  languagesOf,
  listed,
  pageIn,
  pageLanguage,
  pagesIn,
  pickLanguage,
  searchIn,
  splitAddress,
  translationsOf,
} from './languages.ts';
import type { DocsSource, LoadedDocs } from './source.ts';
import {
  defaultVersion,
  hostedAt,
  isVersioned,
  pickVersion,
  splitVersion,
  versionLabel,
  versionNote,
  versionsLine,
  versionsOf,
  versionSite,
  versionsWith,
  whereIn,
} from './versions.ts';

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
  /**
   * The site's languages, named in the tools' `language` so an agent knows what to pass. `[]` for
   * docs in one language, whose tools then take no `language`, as before there were languages.
   * Left out, the tools take any code, and say when it isn't one of the site's.
   */
  languages?: LanguageInfo[];
  /**
   * With the `versions` setting, the docs' versions, named in the tools' `version` so an agent
   * knows what to pass. Left out, or `[]`, the tools take no `version`, and read the default version.
   */
  versions?: VersionInfo[];
}

/** What the tools' `language` says: the site's languages when they are known. */
function languageHelp(languages: LanguageInfo[] | undefined): string {
  const named = (language: LanguageInfo) => {
    const about = [...(language.name !== language.code ? [oneLine(language.name)] : []), ...(language.default ? ['the default'] : [])];
    return about.length > 0 ? `${language.code} (${about.join(', ')})` : language.code;
  };
  const known = languages?.length ? `One of: ${languages.map(named).join(', ')}.` : 'By its code, such as "vi".';
  return `The language of the docs to use. ${known} Without it, the default language`;
}

/** What the tools' `version` says: the versions built with the site, and those on sites of their own. */
function versionHelp(versions: VersionInfo[]): string {
  const named = (version: VersionInfo) => {
    const about = [...(oneLine(version.label) !== version.name ? [oneLine(version.label)] : []), ...(version.default ? ['the default'] : [])];
    return about.length > 0 ? `${version.name} (${about.join(', ')})` : version.name;
  };
  const here = versions.filter((version) => version.url === undefined);
  const elsewhere = versions.filter((version) => version.url !== undefined);
  const away = elsewhere.length > 0 ? ` On sites of their own, which these tools can't read: ${elsewhere.map((version) => `${named(version)} at ${version.url}`).join(', ')}.` : '';
  return `The version of the docs to use. One of: ${here.map(named).join(', ')}.${away} Without it, the default version`;
}

/**
 * What the tools say about a site's docs, from its page list: its sections, and its languages, or
 * none for docs in one language. The build gives the same to WebMCP's tools (see ./webmcp.ts).
 */
export function serverOptionsOf(site: PagesFile): DocsMcpServerOptions {
  return { sections: sectionsOf(site), languages: isTranslated(site) ? languagesOf(site) : [], ...(isVersioned(site) ? { versions: versionsOf(site) } : {}) };
}

/**
 * Makes a new server for each request or connection, after loading the docs so the search
 * tool can name the sections. If the docs can't be loaded yet, the tools say why when called.
 */
export function docsMcpServerFactory(source: DocsSource): () => Promise<McpServer> {
  return async () => {
    let options: DocsMcpServerOptions = {};
    try {
      options = serverOptionsOf((await source.load()).site);
    } catch {
      // Each tool reports the problem itself.
    }
    return createDocsMcpServer(source, options);
  };
}

/** An MCP server with three read-only tools over a site's docs: list, read and search. */
export function createDocsMcpServer(source: DocsSource, options: DocsMcpServerOptions = {}): McpServer {
  const named = options.sections?.length
    ? ` To search one part of the docs, pass section, one of: ${options.sections.map(sectionLabel).join(', ')}.`
    : '';
  // Docs known to be in one language take no `language`: their tools stay as they were.
  const language = options.languages?.length === 0 ? undefined : z.string().min(1).max(50).optional().describe(languageHelp(options.languages));
  // Only docs with versions take `version`.
  const versioned = options.versions?.length ? z.string().min(1).max(100).optional().describe(versionHelp(options.versions)) : undefined;
  const choices = { ...(language ? { language } : {}), ...(versioned ? { version: versioned } : {}) };
  /** A tool's input, with `language` unless the docs are in one language, and `version` when they have versions: when left out, each is always unset. */
  const input = <Shape extends z.ZodRawShape>(shape: Shape) =>
    z.object({ ...shape, ...choices }) as unknown as z.ZodObject<Shape & { language: z.ZodOptional<z.ZodString>; version: z.ZodOptional<z.ZodString> }>;
  const server = new McpServer(
    { name: 'plainnib', version: VERSION, websiteUrl: 'https://www.plainnib.com' },
    {
      // The tools are set when the server is made and never change after. The SDK says they may
      // unless told otherwise, and clients then hold a stream open to hear of changes that never come.
      capabilities: { tools: { listChanged: false } },
      instructions:
        'Documentation served by plainnib. Use search_docs to find the pages that answer a question, ' +
        'read_page to read a page in full as Markdown, and list_pages to see every page.',
    },
  );

  const listPages = async (code: string | undefined, name: string | undefined) => {
    const { site } = await source.load();
    const chosen = pickLanguage(site, code);
    if ('error' in chosen) return { ...text(chosen.error), isError: true };
    const version = pickVersion(site, name);
    if (version && 'error' in version) return { ...text(version.error), isError: true };
    const translated = isTranslated(site);
    // With versions, the pages of one version: the default one unless another is asked for.
    const shown = version ? versionSite(site, version) : site;
    const pages = translated ? pagesIn(shown, chosen) : shown.pages;
    const count = `${pages.length} page${pages.length === 1 ? '' : 's'}`;
    const lines = [`${site.title}: ${count}.`];
    if (translated || version) {
      const missing = translated && !chosen.default ? ' Pages not yet translated are listed in the default language only.' : '';
      lines[0] = `${site.title}: ${count}${whereIn(translated ? languageLabel(chosen) : undefined, version)}.${missing}`;
      if (translated) lines.push(`${languagesLine(site)} Pass language to list another.`);
      if (version) lines.push(`${versionsLine(site)} Pass version to list another.`);
    }
    let section: string | undefined;
    for (const page of pages) {
      if (page.section !== section) {
        section = page.section;
        const name = (page as Partial<PageInfo>).sectionName;
        lines.push('', `## ${section && name ? sectionLabel({ name, title: section }) : section || 'Docs'}`);
      }
      lines.push(`- ${oneLine(page.title)}: ${page.url}${page.description ? `\n  ${oneLine(page.description)}` : ''}`);
      // A page made once for each value, such as each framework, names its values, so its pages can be told apart.
      const values = variantLine(page);
      if (values) lines.push(`  ${values}`);
      // The site's own frontmatter keys, as JSON on one line, so agents can tell pages apart by them.
      if (page.fields && Object.keys(page.fields).length > 0) lines.push(`  Fields: ${JSON.stringify(page.fields)}`);
    }
    return text(lines.join('\n'));
  };
  const listing = {
    title: 'List pages',
    description:
      "Lists every page of the docs, in the sidebar's order, with its URL, a short description " +
      'and any fields the site gives its pages (such as an audience or a product), as JSON.' +
      (language ? ' Docs in several languages are listed one language at a time.' : '') +
      (versioned ? ' Docs with several versions are listed one version at a time.' : ''),
    annotations: READ_ONLY,
  };
  if (language || versioned) {
    const inputSchema = z.object(choices) as unknown as z.ZodObject<{ language: z.ZodOptional<z.ZodString>; version: z.ZodOptional<z.ZodString> }>;
    server.registerTool('list_pages', { ...listing, inputSchema }, ({ language: code, version: name }) => listPages(code, name));
  } else server.registerTool('list_pages', listing, () => listPages(undefined, undefined));

  server.registerTool(
    'read_page',
    {
      title: 'Read a page',
      description:
        'Returns one page of the docs as Markdown. Pass its URL or path, as list_pages or search_docs give it.' +
        (language ? " With language, gives that language's version of the page, and the path may leave out the language." : '') +
        (versioned
          ? ' With version, gives the page as that version of the docs has it, and the path may leave out the version. Without it, the version the path names, or else the default one.'
          : ''),
      inputSchema: input({
        url: z.string().min(1).max(500).describe('The page URL or path, e.g. "/guides/setup"'),
      }),
      annotations: READ_ONLY,
    },
    async ({ url, language: code, version: name }) => {
      const docs = await source.load();
      const { site } = docs;
      const picked = code === undefined ? undefined : pickLanguage(site, code);
      if (picked && 'error' in picked) return { ...text(picked.error), isError: true };
      const asked = name === undefined ? undefined : pickVersion(site, name);
      if (asked && 'error' in asked) return { ...text(asked.error), isError: true };
      const translated = isTranslated(site);
      // Without translations, the one language there is changes nothing.
      const chosen = translated ? picked : undefined;
      let path = toPath(site, url);
      /**
       * With versions, the page is looked for in one version, as in a site of its own: the version
       * asked for, or else the one its address names, or else the default one. Its address in the
       * version leaves out the version's name.
       */
      let version: VersionInfo | undefined;
      let shown = site;
      if (isVersioned(site)) {
        const split = path === undefined ? undefined : splitVersion(site, path);
        version = asked ?? split?.version ?? defaultVersion(site);
        if (version) shown = versionSite(site, version);
        if (split) path = split.path;
      }
      const found = pageAt(shown, path);
      let page = found;
      /** Set when the page isn't translated into the language asked for, so its original is given. */
      let untranslated: LanguageInfo | undefined;
      if (translated && (chosen || !found)) {
        // The address without its language, so any language's address, or none, finds the version asked for.
        // An address in a language that isn't in the list, such as `vi/guides/setup`, is a page not yet translated into it.
        const rest = found ? undefined : path;
        const prefixed = rest === undefined ? undefined : splitAddress(shown, rest);
        const basePath = found ? basePathOf(shown, found) : (prefixed?.basePath ?? rest);
        const wanted = chosen ?? prefixed?.language;
        if (wanted && basePath !== undefined) {
          page = pageIn(shown, wanted, basePath);
          if (!page) {
            page = pageIn(shown, defaultLanguage(shown), basePath);
            if (page) untranslated = wanted;
          }
          const elsewhere = page ? [] : languagesOf(shown).filter((language) => pageIn(shown, language, basePath));
          if (elsewhere.length > 0) {
            const where = listed(elsewhere.map((language) => languageLabel(language)));
            return { ...text(`The page at ${JSON.stringify(url)} isn't${whereIn(languageLabel(wanted), version)}. It is in ${where}.`), isError: true };
          }
        }
      }
      if (!page && version && path !== undefined) {
        // An address in a version on a site of its own is read there.
        const away = asked ? undefined : hostedAt(site, path);
        if (away) return { ...text(away.error), isError: true };
        // A page another version has, in any language.
        const at = path;
        const others = versionsWith(site, version, (pages) => anyLanguage(pages, at));
        if (others.length > 0) {
          const where = listed(others.map((other) => versionLabel(other, true)));
          return { ...text(`The page at ${JSON.stringify(url)} isn't in version ${versionLabel(version, true)}. It is in ${where}: pass version to read it there.`), isError: true };
        }
      }
      if (!page) {
        const close = await suggest(docs, shown, path, url, chosen, version);
        const where = whereIn(chosen && languageLabel(chosen), version);
        const hint = close.length > 0 ? ` Close matches:\n${close.map((p) => `- ${p.title}: ${p.url}`).join('\n')}` : '';
        return { ...text(`There is no page at ${JSON.stringify(url)}${where}.${hint}`), isError: true };
      }
      const markdown = await docs.markdown(page);
      const newline = markdown.indexOf('\n');
      const values = variantLine(page);
      let about = (values ? `\n${values}` : '') + (translated ? `\n${languageNote(shown, page, untranslated)}` : '');
      if (version) {
        // The same page in the other versions: at the same address in its language.
        const own = page;
        const others = versionsWith(site, version, (pages) => pageIn(pages, pageLanguage(shown, own), basePathOf(shown, own)) !== undefined);
        about += `\n${versionNote(version, others)}`;
      }
      const body = newline === -1 ? markdown : `${markdown.slice(0, newline)}\n\nURL: ${page.url}${about}\n${markdown.slice(newline + 1)}`;
      return text(body);
    },
  );

  server.registerTool(
    'search_docs',
    {
      title: 'Search the docs',
      description:
        'Searches the docs and returns the best-matching parts of pages: page title, heading, URL and a snippet. ' +
        `Read a whole page with read_page.${named}` +
        (versioned ? ' Searches one version of the docs at a time: the default one unless version names another.' : ''),
      inputSchema: input({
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
    async ({ query, limit, section, language: code, version: name }) => {
      const docs = await source.load();
      const { site, search } = docs;
      const chosen = pickLanguage(site, code);
      if ('error' in chosen) return { ...text(chosen.error), isError: true };
      const version = pickVersion(site, name);
      if (version && 'error' in version) return { ...text(version.error), isError: true };
      if (section !== undefined) {
        // With versions, the sections of the version searched.
        const sections = sectionsOf(version ? versionSite(site, version) : site);
        if (!sections || !search.sections) return { ...text(OLD_SEARCH_FILE), isError: true };
        if (!sections.some((known) => known.name === section)) {
          const valid = sections.length
            ? `The sections are: ${sections.map(sectionLabel).join(', ')}.`
            : 'These docs have no sections; search without one.';
          return { ...text(`There is no section ${JSON.stringify(section)}${version ? ` in version ${versionLabel(version, true)}` : ''}. ${valid}`), isError: true };
        }
      }
      const byPath = new Map(site.pages.map((page) => [page.path, page]));
      // With translations, only the pages in one language are searched: the default one unless another is asked for.
      // With versions, only the pages in one version, likewise.
      const translated = isTranslated(site);
      const hits = translated || version ? await searchIn(docs, chosen, query, limit, section, version) : search.search(query, limit, section);
      const notes: string[] = [];
      if (translated) {
        const missing = chosen.default ? '' : ' Pages not yet translated are searched in the default language only.';
        notes.push(`${languagesLine(site)} Pass language to search another.${missing}`);
      }
      if (version) notes.push(`${versionsLine(site)} Pass version to search another.`);
      const languages = notes.length > 0 ? `\n\n${notes.join('\n')}` : '';
      const where = whereIn(translated ? languageLabel(chosen) : undefined, version);
      if (hits.length === 0) {
        return text(`No results for ${JSON.stringify(query)}${where}${section ? ` in the ${JSON.stringify(section)} section` : ''}.${languages}`);
      }
      const lines = hits.map((hit, i) => {
        const page = byPath.get(hit.path);
        const url = (page?.url ?? hit.url) + (hit.anchor ? `#${hit.anchor}` : '');
        const heading = hit.heading && hit.heading !== hit.title ? ` › ${oneLine(hit.heading)}` : '';
        return `${i + 1}. ${oneLine(hit.title)}${heading}\n   ${url}\n   ${oneLine(hit.snippet)}`;
      });
      const intro = where ? `Results${where}:\n\n` : '';
      return text(`${intro}${lines.join('\n\n')}${languages}`);
    },
  );

  return server;
}

/**
 * For a page made once for each value of the `[name]` folders it is in, the line that names its
 * values: `Variant: framework = astro, pm = pnpm.` Nothing for other pages.
 */
function variantLine(page: PageInfo): string | undefined {
  const props = (page as Partial<PageInfo>).props;
  if (!props || typeof props !== 'object' || Object.keys(props).length === 0) return undefined;
  return `Variant: ${Object.entries(props).map(([name, value]) => `${oneLine(name)} = ${oneLine(String(value))}`).join(', ')}.`;
}

/** The line under a page's URL that names its language and the other languages it is in. */
function languageNote(site: PagesFile, page: PageInfo, untranslated?: LanguageInfo): string {
  const own = `Language: ${languageLabel(pageLanguage(site, page))}`;
  const others = translationsOf(site, page).map((language) => languageLabel(language));
  const also = others.length > 0 ? ` Also in ${listed(others)}: pass language to read one.` : '';
  if (untranslated) return `${own}, as this page isn't translated into ${languageLabel(untranslated)} yet.${also}`;
  return `${own}.${also || ' Only in this language.'}`;
}

/**
 * Finds a page from what an agent passes: a full URL, a path, with or without slashes,
 * `.md`, `index.html`, a `#fragment` or a query. Only looks the result up in the page list.
 */
export function findPage(site: PagesFile, input: string): PageInfo | undefined {
  return pageAt(site, toPath(site, input));
}

/** The page at an address, as `toPath` gives it, matched as written, then without regard to capitals. */
function pageAt(site: PagesFile, path: string | undefined): PageInfo | undefined {
  if (path === undefined) return undefined;
  return site.pages.find((page) => page.path === path) ?? site.pages.find((page) => page.path.toLowerCase() === path.toLowerCase());
}

/** Whether there is a page at an address in some language: in its own, or at the address it has in each. */
function anyLanguage(site: PagesFile, path: string): boolean {
  if (pageAt(site, path)) return true;
  if (!isTranslated(site)) return false;
  const basePath = splitAddress(site, path)?.basePath ?? path;
  return languagesOf(site).some((language) => pageIn(site, language, basePath));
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

/**
 * Up to three pages close to what was asked: similar paths first, then search hits. With
 * `language`, the paths are that language's pages' and the default language's, which stand in for
 * pages not yet translated, and the search is in that language's own index, as search_docs searches.
 * `site` is the pages looked in: with versions, one version's (see `versionSite`), and `asked` is
 * the address asked for, as `toPath` gives it, in that version.
 */
async function suggest(docs: LoadedDocs, site: PagesFile, asked: string | undefined, input: string, language?: LanguageInfo, version?: VersionInfo): Promise<PageInfo[]> {
  const found: PageInfo[] = [];
  const main = defaultLanguage(site);
  const pages = language ? site.pages.filter((page) => [language.code, main.code].includes(pageLanguage(site, page).code)) : site.pages;
  const path = (asked ?? '').toLowerCase();
  if (path) {
    const near = pages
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
    const byPath = new Map(pages.map((page) => [page.path, page]));
    // Close matches only help: an index that can't be read leaves them to the paths, and the answer stays "no page".
    const hits = await searchIn(docs, language ?? main, words, 20, undefined, version).catch(() => []);
    for (const hit of hits) {
      // A version's index gives its pages' own addresses, which name the version.
      const page = byPath.get(version ? splitVersion(docs.site, hit.path, version).path : hit.path);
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
