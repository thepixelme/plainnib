import { readFile, stat } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import type { ApiSiteFiles } from '../api/site.ts';
import type { PageInfo, PagesFile, SiteBuild } from '../build.ts';
import { loadSearchFile, searchFilePath, type SearchFile, type SearchIndex } from '../search/index.ts';
import { encodePath, VERSION } from '../util.ts';

/**
 * What the MCP tools read: the build's output only. `pages.json`, the search index of each
 * language, and of each version, and the Markdown copies, from a build in memory, a built folder,
 * or a site's URL.
 */
export interface DocsSource {
  /** Where the docs come from, for messages. */
  label: string;
  load(): Promise<LoadedDocs>;
}

export interface LoadedDocs {
  site: PagesFile;
  /** The default language's search index, `search.json`: with versions, the default version's. */
  search: SearchIndex;
  /**
   * A language's search index, by its code as pages.json lists it: `search.vi.json` for `vi`, read
   * the first time it is asked for. The default language's is `search`. With `version`, the name of
   * a version as pages.json lists it, that version's: `versions/1.x/search.vi.json`. Without it, or
   * with the default version's name, the default version's.
   */
  languageSearch(code: string, version?: string): Promise<SearchIndex>;
  markdown(page: PageInfo): Promise<string>;
}

const PAGES = '_plainnib/pages.json';
const SEARCH = searchFilePath();

function checkPages(value: unknown, where: string): PagesFile {
  const file = value as PagesFile;
  // A list made before languages were listed has none, and is read as one language.
  const languages = file?.languages;
  const named = languages === undefined || (Array.isArray(languages) && languages.every((language) => typeof language?.code === 'string' && typeof language.name === 'string'));
  if (file?.version !== 1 || !Array.isArray(file.pages) || !named) {
    throw new Error(`${where} is not a plainnib page list, or was made by a different version. Rebuild the site.`);
  }
  return file;
}

/**
 * Gives each language's search index, in each version, reading its file with `read` the first time
 * it is asked for. A site without languages, or built before they were listed, has only the
 * default one, in each version; a site without versions has only the default version.
 */
function languageSearches(site: PagesFile, search: SearchIndex, read: (path: string) => Promise<string>): (code: string, version?: string) => Promise<SearchIndex> {
  const loaded = new Map<string, Promise<SearchIndex>>();
  return (code, version) => {
    const language = site.languages?.find((each) => each.code === code);
    // The default version's indexes are those of a site without versions.
    const other = version === undefined ? undefined : site.versions?.find((each) => each.name === version);
    if (version !== undefined && (!other || other.url !== undefined)) {
      return Promise.reject(new Error(`These docs have no version ${JSON.stringify(version)} built with them.`));
    }
    const inVersion = other?.default ? undefined : other?.name;
    if (!site.languages?.length || language?.default) {
      if (inVersion === undefined) return Promise.resolve(search);
    } else if (!language) {
      return Promise.reject(new Error(`These docs have no language ${JSON.stringify(code)}.`));
    }
    const path = searchFilePath(language && !language.default ? code : undefined, inVersion);
    let index = loaded.get(path);
    if (!index) {
      index = read(path).then((text) => loadSearchFile(JSON.parse(text) as SearchFile));
      loaded.set(path, index);
      // A file that couldn't be read is read again next time.
      index.catch(() => loaded.delete(path));
    }
    return index;
  };
}

/**
 * A build that is already in memory, as `plainnib mcp <content folder>` makes. With `onlyVersion`,
 * a build of that version alone, as `dev --only-version` makes: the docs are read as if it were the
 * only version built with them, so it is the one searched without a version, and asking for another
 * is asking for one there isn't. The versions on sites of their own stay listed.
 */
export function buildSource(build: SiteBuild, onlyVersion?: string): DocsSource {
  const text = (path: string) => {
    const data = build.files.get(path)?.data;
    if (data === undefined) throw new Error(`The build has no ${path}.`);
    return typeof data === 'string' ? data : Buffer.from(data).toString('utf8');
  };
  const listed = checkPages(JSON.parse(text(PAGES)), PAGES);
  const site = onlyVersion === undefined || !listed.versions ? listed : { ...listed, versions: listed.versions.filter((version) => version.url !== undefined || version.name === onlyVersion) };
  // The default version's search index, in the default language: with one version built, that version's, which has its own unless it is the default.
  const only = onlyVersion === undefined ? undefined : site.versions?.find((version) => version.name === onlyVersion);
  const search = loadSearchFile(JSON.parse(text(only && !only.default ? searchFilePath(undefined, only.name) : SEARCH)) as SearchFile);
  const docs: LoadedDocs = {
    site,
    search,
    languageSearch: languageSearches(site, search, async (path) => text(path)),
    markdown: async (page) => text(page.markdown),
  };
  return { label: build.root, load: async () => docs };
}

/** A built site folder (the output of `plainnib build`). Read once, then kept. */
export function folderSource(dir: string): DocsSource {
  const root = resolve(dir);
  const read = (path: string) => {
    const full = resolve(join(root, ...path.split('/')));
    if (!full.startsWith(root + sep)) throw new Error(`${path} is outside the site folder.`);
    return readFile(full, 'utf8');
  };
  let loaded: Promise<LoadedDocs> | undefined;
  const load = async (): Promise<LoadedDocs> => {
    const site = checkPages(JSON.parse(await read(PAGES)), join(dir, PAGES));
    const search = loadSearchFile(JSON.parse(await read(SEARCH)) as SearchFile);
    return { site, search, languageSearch: languageSearches(site, search, read), markdown: (page) => read(page.markdown) };
  };
  return {
    label: root,
    load() {
      loaded ??= load().catch((error: unknown) => {
        loaded = undefined;
        throw error;
      });
      return loaded;
    },
  };
}

/** A site on the web. Its lists are fetched again after `maxAgeMs`, so a redeploy shows up. */
export function urlSource(siteUrl: string, maxAgeMs = 5 * 60_000): DocsSource {
  const base = new URL(siteUrl);
  if (base.protocol !== 'https:' && base.protocol !== 'http:') throw new Error(`${siteUrl} is not an http(s) address.`);
  if (!base.pathname.endsWith('/')) base.pathname += '/';
  base.search = '';
  base.hash = '';
  const get = async (path: string) => {
    const url = new URL(encodePath(path), base);
    // Only ever fetch files of this site, whatever pages.json says.
    if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname)) {
      throw new Error(`${path} is not part of ${base.href}.`);
    }
    const response = await fetch(url, {
      headers: { 'user-agent': `plainnib/${VERSION}` },
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error(`${url.href} answered ${response.status}.`);
    return response.text();
  };
  let loaded: { at: number; docs: Promise<LoadedDocs> } | undefined;
  const load = async (): Promise<LoadedDocs> => {
    const [pages, searchText] = await Promise.all([get(PAGES), get(SEARCH)]);
    const site = checkPages(JSON.parse(pages), new URL(PAGES, base).href);
    const search = loadSearchFile(JSON.parse(searchText) as SearchFile);
    return { site, search, languageSearch: languageSearches(site, search, get), markdown: (page) => get(page.markdown) };
  };
  return {
    label: base.href,
    load() {
      if (!loaded || Date.now() - loaded.at > maxAgeMs) {
        const docs = load();
        const entry = { at: Date.now(), docs };
        loaded = entry;
        docs.catch(() => {
          if (loaded === entry) loaded = undefined;
        });
      }
      return loaded.docs;
    },
  };
}

/**
 * A site made from API files alone (see src/api/site.ts), built in memory, as `plainnib mcp
 * api/openapi.yaml` makes.
 */
export async function apiSource(files: ApiSiteFiles): Promise<DocsSource> {
  // Loaded only here, as for a content folder below.
  const { buildSite } = await import('../build.ts');
  const source = buildSource(await buildSite(files.root, { pictures: 'skip', api: files }));
  return { ...source, label: files.files.map((file) => join(files.root, ...file.split('/'))).join(', ') };
}

/**
 * Picks the source for `plainnib mcp [source]` and `createDocsMcpHandler({ site })`:
 * an http(s) address is a site on the web; a folder with `_plainnib/pages.json` is a built site;
 * an OpenAPI, AsyncAPI or GraphQL file makes a site of its pages alone; any other folder is
 * content, built in memory first.
 */
export async function openSource(spec: string): Promise<DocsSource> {
  if (/^https?:\/\//i.test(spec)) return urlSource(spec);
  const built = await stat(join(spec, PAGES)).catch(() => undefined);
  if (built?.isFile()) return folderSource(spec);
  const info = await stat(spec).catch(() => undefined);
  if (info?.isFile()) {
    const { apiSiteFiles } = await import('../api/site.ts');
    return apiSource(apiSiteFiles([spec]));
  }
  if (!info?.isDirectory()) throw new Error(`${spec} is not a folder, an API file or a site address.`);
  // Loaded only here, so a server reading a built site doesn't load the Markdown pipeline.
  const { buildSite } = await import('../build.ts');
  // The server serves no preview pictures, so it doesn't look for takumi-js, which draws them.
  return buildSource(await buildSite(spec, { pictures: 'skip' }));
}
