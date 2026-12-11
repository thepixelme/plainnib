import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import type { PagesFile } from '../build.ts';
import type { SearchService } from '../config.ts';
import { languagesOf } from '../mcp/languages.ts';
import { isVersioned, localVersions } from '../mcp/versions.ts';
import { searchFilePath, type SearchFile } from './index.ts';

/*
 * The records a search service holds: the same sections the site's own search indexes, read back
 * from the built site's index files, one file for each language in each version, so a service
 * searches exactly what the site's own search does.
 */

/** One record in a search service: the text under one heading of one page, in one language and version. */
export interface SearchRecord {
  /** Made from the language, the version, the page and the heading, so a section keeps its id from one upload to the next. */
  id: string;
  /** Page path, as in `pages.json`. */
  path: string;
  /** Heading id on the page, `''` for the text before the first heading. */
  anchor: string;
  title: string;
  heading: string;
  /** Link for the browser, relative to the domain root, with the `#anchor`. */
  url: string;
  /** The page's top-level folder (its tab), `''` for pages outside one. */
  section: string;
  /** The section's text, as the site's own index keeps it: its first 2,000 characters. */
  text: string;
  /** The page's language code, such as `en`. */
  lang: string;
  /** The version's name, such as `1.x`, or `''` on a site without versions. */
  version: string;
}

/** The fields a service searches, the most important first, as the site's own search weighs them. */
export const SEARCHABLE_FIELDS = ['title', 'heading', 'text'] as const;
/** The fields a service filters by: the browser always filters by language and version, and by section for the tab filter. */
export const FILTERABLE_FIELDS = ['lang', 'version', 'section'] as const;

/** The records of one index file. */
export interface RecordsPart {
  lang: string;
  /** The version's name, `''` on a site without versions. */
  version: string;
  /** The index file, relative to the site folder. */
  file: string;
  count: number;
}

export interface SiteRecords {
  /** The `search.service` setting the site was built with, if any. */
  service?: SearchService;
  records: SearchRecord[];
  /** Each index file read, with how many records it gave, in the order read. */
  parts: RecordsPart[];
}

const PAGES = '_plainnib/pages.json';

/**
 * Reads a built site's search records: every language's index, in every version built with the
 * site. Versions on sites of their own have no index here, and are left out.
 */
export async function readSearchRecords(dist: string): Promise<SiteRecords> {
  const root = resolve(dist);
  const read = (path: string) => {
    const full = resolve(join(root, ...path.split('/')));
    if (!full.startsWith(root + sep)) throw new Error(`${path} is outside the site folder.`);
    return readFile(full, 'utf8');
  };
  let site: PagesFile;
  try {
    site = JSON.parse(await read(PAGES)) as PagesFile;
  } catch {
    throw new Error(`${dist} is not a built site: it has no readable ${PAGES}. Run plainnib build first, and give the folder it wrote.`);
  }
  if (site?.version !== 1 || !Array.isArray(site.pages)) {
    throw new Error(`${join(dist, PAGES)} was made by a different version of plainnib. Rebuild the site.`);
  }
  const versions = isVersioned(site) ? localVersions(site) : [undefined];
  const records: SearchRecord[] = [];
  const parts: RecordsPart[] = [];
  const ids = new Map<string, number>();
  for (const version of versions) {
    for (const language of languagesOf(site)) {
      const file = searchFilePath(language.default ? undefined : language.code, version && !version.default ? version.name : undefined);
      let text: string;
      try {
        text = await read(file);
      } catch {
        throw new Error(`${join(dist, file)} is missing or can't be read. Build the site again.`);
      }
      const found = recordsOf(JSON.parse(text) as SearchFile, file, language.code, version?.name ?? '');
      for (const record of found) {
        // Two sections with the same page and heading can't happen in a build; if they ever do, each keeps an id of its own.
        const seen = ids.get(record.id) ?? 0;
        ids.set(record.id, seen + 1);
        if (seen > 0) record.id = `${record.id}-${seen + 1}`;
      }
      records.push(...found);
      parts.push({ lang: language.code, version: version?.name ?? '', file, count: found.length });
    }
  }
  return { ...(site.searchService ? { service: site.searchService } : {}), records, parts };
}

/** The records of one index file, in the order the build indexed them, which is the sidebar's. */
export function recordsOf(file: SearchFile, where: string, lang: string, version: string): SearchRecord[] {
  const stored = (file?.index as { storedFields?: unknown } | undefined)?.storedFields;
  if ((file?.version !== 1 && file?.version !== 2 && file?.version !== 3) || typeof stored !== 'object' || stored === null) {
    throw new Error(`${where} was made by a different version of plainnib. Rebuild the site.`);
  }
  const text = (value: unknown) => (typeof value === 'string' ? value : '');
  return Object.values(stored as Record<string, Record<string, unknown>>).map((fields) => {
    const path = text(fields?.path);
    const anchor = text(fields?.anchor);
    return {
      id: recordId(lang, version, path, anchor),
      path,
      anchor,
      title: text(fields?.title),
      heading: text(fields?.heading),
      url: text(fields?.url),
      // Files made before sections were kept have none, so their records can't be filtered by tab.
      section: text(fields?.section),
      text: text(fields?.text),
      lang,
      version,
    };
  });
}

/**
 * A record's id: letters and digits, as every service takes them, made from what makes the
 * section one of its own, so it stays the same from one upload to the next.
 */
function recordId(lang: string, version: string, path: string, anchor: string): string {
  return createHash('sha256').update(`${lang}\n${version}\n${path}#${anchor}`).digest('hex').slice(0, 32);
}
