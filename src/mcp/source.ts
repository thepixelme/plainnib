import { readFile, stat } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import type { PageInfo, PagesFile, SiteBuild } from '../build.ts';
import { loadSearchFile, type SearchFile, type SearchIndex } from '../search/index.ts';
import { encodePath, VERSION } from '../util.ts';

/**
 * What the MCP tools read: the build's output only. `pages.json`, `search.json`
 * and the Markdown copies, from a build in memory, a built folder, or a site's URL.
 */
export interface DocsSource {
  /** Where the docs come from, for messages. */
  label: string;
  load(): Promise<LoadedDocs>;
}

export interface LoadedDocs {
  site: PagesFile;
  search: SearchIndex;
  markdown(page: PageInfo): Promise<string>;
}

const PAGES = '_plainnib/pages.json';
const SEARCH = '_plainnib/search.json';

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

/** A build that is already in memory, as `plainnib mcp <content folder>` makes. */
export function buildSource(build: SiteBuild): DocsSource {
  const text = (path: string) => {
    const data = build.files.get(path)?.data;
    if (data === undefined) throw new Error(`The build has no ${path}.`);
    return typeof data === 'string' ? data : Buffer.from(data).toString('utf8');
  };
  const docs: LoadedDocs = {
    site: checkPages(JSON.parse(text(PAGES)), PAGES),
    search: loadSearchFile(JSON.parse(text(SEARCH)) as SearchFile),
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
  const load = async (): Promise<LoadedDocs> => ({
    site: checkPages(JSON.parse(await read(PAGES)), join(dir, PAGES)),
    search: loadSearchFile(JSON.parse(await read(SEARCH)) as SearchFile),
    markdown: (page) => read(page.markdown),
  });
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
    const [pages, search] = await Promise.all([get(PAGES), get(SEARCH)]);
    return {
      site: checkPages(JSON.parse(pages), new URL(PAGES, base).href),
      search: loadSearchFile(JSON.parse(search) as SearchFile),
      markdown: (page) => get(page.markdown),
    };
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
 * Picks the source for `plainnib mcp [source]` and `createDocsMcpHandler({ site })`:
 * an http(s) address is a site on the web; a folder with `_plainnib/pages.json` is a built site;
 * any other folder is content, built in memory first.
 */
export async function openSource(spec: string): Promise<DocsSource> {
  if (/^https?:\/\//i.test(spec)) return urlSource(spec);
  const built = await stat(join(spec, PAGES)).catch(() => undefined);
  if (built?.isFile()) return folderSource(spec);
  const info = await stat(spec).catch(() => undefined);
  if (!info?.isDirectory()) throw new Error(`${spec} is not a folder or a site address.`);
  // Loaded only here, so a server reading a built site doesn't load the Markdown pipeline.
  const { buildSite } = await import('../build.ts');
  return buildSource(await buildSite(spec));
}
