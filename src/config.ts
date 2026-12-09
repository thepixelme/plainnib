import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { encodePath } from './util.ts';

export const CONFIG_FILE = 'plainnib.json';

/** Settings from `plainnib.json`, next to the content. Every field is optional. */
export interface SiteConfig {
  title: string;
  description: string;
  /** Where the site will live, e.g. `https://example.com/docs/`. Sets full URLs and the sub-path. */
  url?: string;
  /** Path or URL of a logo image, shown before the title. */
  logo?: string;
  /** Link to the project's GitHub repository, shown in the header. */
  github?: string;
  /** Show "Built with plainnib" in the footer. Default: true. */
  credit: boolean;
}

const STRING_FIELDS = ['title', 'description', 'url', 'logo', 'github'] as const;

export async function loadConfig(folder: string): Promise<SiteConfig> {
  const file = join(folder, CONFIG_FILE);
  let raw: unknown = {};
  try {
    raw = JSON.parse(await readFile(file, 'utf8'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw new Error(`Could not read ${CONFIG_FILE}: ${(error as Error).message}`);
    }
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Error(`${CONFIG_FILE} must hold a JSON object.`);
  }
  const input = raw as Record<string, unknown>;
  for (const key of STRING_FIELDS) {
    if (input[key] !== undefined && typeof input[key] !== 'string') {
      throw new Error(`${CONFIG_FILE}: "${key}" must be a string.`);
    }
  }
  if (input.credit !== undefined && typeof input.credit !== 'boolean') {
    throw new Error(`${CONFIG_FILE}: "credit" must be true or false.`);
  }
  if (typeof input.url === 'string') {
    try {
      const url = new URL(input.url);
      if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('not http');
    } catch {
      throw new Error(`${CONFIG_FILE}: "url" must be a full http(s) address, such as https://example.com/docs/.`);
    }
  }
  return {
    title: (input.title as string | undefined) ?? 'Documentation',
    description: (input.description as string | undefined) ?? '',
    url: input.url as string | undefined,
    logo: input.logo as string | undefined,
    github: input.github as string | undefined,
    credit: (input.credit as boolean | undefined) ?? true,
  };
}

/** Turns site paths into links, honouring the sub-path in the site URL. */
export interface SiteUrls {
  /** The sub-path the site lives under, always starting and ending with `/`. */
  base: string;
  /** Root-relative link to a file of the site: `href('llms.txt')` → `/docs/llms.txt`. */
  href(sitePath: string): string;
  /** Root-relative link to a page: `pageHref('guides/setup')` → `/docs/guides/setup/`. */
  pageHref(pagePath: string): string;
  /** Full URL when the site URL is known, otherwise the same as `href`. */
  absolute(sitePath: string): string;
  /** Full URL of a page when the site URL is known, otherwise the same as `pageHref`. */
  absolutePage(pagePath: string): string;
  /** Site path of a page's Markdown copy: `guides/setup.md`, `index.md` for the home page. */
  markdownPath(pagePath: string): string;
}

export function siteUrls(config: SiteConfig): SiteUrls {
  const url = config.url ? new URL(config.url) : undefined;
  let base = url ? url.pathname : '/';
  if (!base.endsWith('/')) base += '/';
  const origin = url ? url.origin : '';
  const href = (sitePath: string) => base + encodePath(sitePath.replace(/^\/+/, ''));
  const pageHref = (pagePath: string) => (pagePath === '' ? base : `${href(pagePath)}/`);
  return {
    base,
    href,
    pageHref,
    absolute: (sitePath) => origin + href(sitePath),
    absolutePage: (pagePath) => origin + pageHref(pagePath),
    markdownPath: (pagePath) => (pagePath === '' ? 'index.md' : `${pagePath}.md`),
  };
}
