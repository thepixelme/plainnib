import { readFile } from 'node:fs/promises';
import { join, posix } from 'node:path';
import { encodePath, isScriptUrl } from './util.ts';

export const CONFIG_FILE = 'plainnib.json';

/** A value with one form for light mode and one for dark mode. */
export interface LightDark {
  light: string;
  dark: string;
}

/** A link in the header, or a button on a home page: a full address or a path in the site. */
export interface NavLink {
  text: string;
  href: string;
}

export interface Banner {
  text: string;
  href?: string;
  /** With an id, readers can close the banner; a new id shows it again. */
  id?: string;
}

/** Settings from `plainnib.json`, next to the content. Every field is optional. */
export interface SiteConfig {
  title: string;
  description: string;
  /** Where the site will live, e.g. `https://example.com/docs/`. Sets full URLs and the sub-path. */
  url?: string;
  /** Path or URL of a logo image, shown before the title; it can differ in dark mode. */
  logo?: LightDark;
  /** Link to the project's GitHub repository, shown in the header. */
  github?: string;
  /** Links shown in the header, and in the menu on phones. */
  links: NavLink[];
  /** A message shown above the header on every page. */
  banner?: Banner;
  /** The accent colour, as `#rrggbb` for each mode. */
  accent?: LightDark;
  /** Show "Built with plainnib" in the footer. Default: true. */
  credit: boolean;
  /** Show when each page was last changed, from git. Default: false. */
  lastUpdated: boolean;
  /** Show "Copy Markdown" and the "Open in" links by each page's title. Default: true. */
  pageActions: boolean;
  /** Give every code block a button that copies its code. Default: true. */
  codeCopy: boolean;
  /** API reference pages made from OpenAPI files. Default: none. */
  openapi: OpenApiSetting[];
}

/** One entry of `openapi`: an OpenAPI file, and the folder its pages are made in. */
export interface OpenApiSetting {
  /** The OpenAPI file, relative to the content folder and inside it, such as `api/openapi.yaml`. */
  file: string;
  /** The folder the pages go in, relative to the content folder, such as `reference/api`. No slashes at either end. */
  folder: string;
  /** One page per tag (the default), or one per operation. */
  per: 'tag' | 'operation';
  /** Show the "Try it" panel under each operation. Default: true. */
  tryIt: boolean;
}

const STRING_FIELDS = ['title', 'description', 'url', 'github'] as const;
const HEX_COLOUR = /^#(?:[\da-f]{3}|[\da-f]{6})$/i;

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
  for (const key of ['credit', 'lastUpdated', 'pageActions', 'codeCopy'] as const) {
    if (input[key] !== undefined && typeof input[key] !== 'boolean') {
      throw new Error(`${CONFIG_FILE}: "${key}" must be true or false.`);
    }
  }
  if (typeof input.url === 'string') {
    try {
      const url = new URL(input.url);
      if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('not http');
    } catch {
      throw new Error(`${CONFIG_FILE}: "url" must be a full http(s) address, such as https://example.com/docs/.`);
    }
  }
  const config: SiteConfig = {
    title: (input.title as string | undefined) ?? 'Documentation',
    description: (input.description as string | undefined) ?? '',
    url: input.url as string | undefined,
    github: input.github as string | undefined,
    links: readLinks(input.links, 'links'),
    credit: (input.credit as boolean | undefined) ?? true,
    lastUpdated: (input.lastUpdated as boolean | undefined) ?? false,
    pageActions: (input.pageActions as boolean | undefined) ?? true,
    codeCopy: (input.codeCopy as boolean | undefined) ?? true,
    openapi: readOpenApi(input.openapi),
  };
  if (input.logo !== undefined) config.logo = readLightDark(input.logo, 'logo', 'a path to an image');
  if (input.banner !== undefined) config.banner = readBanner(input.banner);
  // These links are on every page, so one that would run code stops the build.
  const links = [...config.links.map((link) => link.href), config.banner?.href, config.github];
  if (links.some((href) => href !== undefined && isScriptUrl(href))) {
    throw new Error(`${CONFIG_FILE}: a link in the settings is a javascript: link, which would run code. Use a web address or a path.`);
  }
  if (input.theme !== undefined) {
    if (typeof input.theme !== 'object' || input.theme === null || Array.isArray(input.theme)) {
      throw new Error(`${CONFIG_FILE}: "theme" must be an object, such as {"accent": "#0b6bcb"}.`);
    }
    const accent = (input.theme as Record<string, unknown>).accent;
    if (accent !== undefined) {
      config.accent = readLightDark(accent, 'theme.accent', 'a colour such as "#0b6bcb"');
      for (const colour of [config.accent.light, config.accent.dark]) {
        if (!HEX_COLOUR.test(colour)) {
          throw new Error(`${CONFIG_FILE}: "theme.accent" must use colours written as #rgb or #rrggbb, not ${colour}.`);
        }
      }
    }
  }
  return config;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Reads `"value"` or `{"light": "value", "dark": "value"}`. */
function readLightDark(value: unknown, key: string, what: string): LightDark {
  if (typeof value === 'string') return { light: value, dark: value };
  if (isObject(value) && typeof value.light === 'string' && typeof value.dark === 'string') {
    return { light: value.light, dark: value.dark };
  }
  throw new Error(`${CONFIG_FILE}: "${key}" must be ${what}, or {"light": …, "dark": …}.`);
}

/** Reads a list of `{"text": …, "href": …}`. */
export function readLinks(value: unknown, key: string, file = CONFIG_FILE): NavLink[] {
  if (value === undefined) return [];
  const ok =
    Array.isArray(value) &&
    value.every((item) => isObject(item) && typeof item.text === 'string' && typeof item.href === 'string');
  if (!ok) throw new Error(`${file}: "${key}" must be a list of {"text": …, "href": …}.`);
  return (value as Record<string, string>[]).map((item) => ({ text: item.text ?? '', href: item.href ?? '' }));
}

const OPENAPI_KEYS = ['file', 'folder', 'per', 'tryIt'];
const OPENAPI_EXAMPLE = '{"file": "api/openapi.yaml", "folder": "reference/api"}';

/**
 * Reads `openapi`: a list of `{"file": …, "folder": …}`, each with an optional `"per"` and
 * `"tryIt"`. Paths are written relative to the content folder and must stay inside it.
 */
function readOpenApi(value: unknown): OpenApiSetting[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error(`${CONFIG_FILE}: "openapi" must be a list, such as [${OPENAPI_EXAMPLE}].`);
  return value.map((item, i): OpenApiSetting => {
    const at = `"openapi[${i}]"`;
    if (!isObject(item)) throw new Error(`${CONFIG_FILE}: ${at} must be an object, such as ${OPENAPI_EXAMPLE}.`);
    for (const key of Object.keys(item)) {
      if (!OPENAPI_KEYS.includes(key)) {
        throw new Error(`${CONFIG_FILE}: ${at} has "${key}", which isn't one of its settings: ${OPENAPI_KEYS.map((k) => `"${k}"`).join(', ')}.`);
      }
    }
    const path = (key: 'file' | 'folder', example: string): string => {
      const raw = item[key];
      if (typeof raw !== 'string' || raw.trim() === '') {
        throw new Error(`${CONFIG_FILE}: ${at} needs "${key}", such as "${example}".`);
      }
      const written = raw.trim().replaceAll('\\', '/');
      const normal = posix.normalize(written).replace(/^\.\/+/, '').replace(/\/+$/, '');
      const outside = normal === '..' || normal.startsWith('../');
      if (written.startsWith('/') || /^[a-z][a-z\d+.-]*:/i.test(written) || outside || normal === '.' || normal === '') {
        throw new Error(`${CONFIG_FILE}: ${at}."${key}" must be a path inside the content folder, written relative to it, such as "${example}", not ${JSON.stringify(raw)}.`);
      }
      return normal;
    };
    const file = path('file', 'api/openapi.yaml');
    const folder = path('folder', 'reference/api');
    if (item.per !== undefined && item.per !== 'tag' && item.per !== 'operation') {
      throw new Error(`${CONFIG_FILE}: ${at}."per" must be "tag" (one page per tag) or "operation" (one page per operation), not ${JSON.stringify(item.per)}.`);
    }
    if (item.tryIt !== undefined && typeof item.tryIt !== 'boolean') {
      throw new Error(`${CONFIG_FILE}: ${at}."tryIt" must be true or false.`);
    }
    return { file, folder, per: item.per === 'operation' ? 'operation' : 'tag', tryIt: item.tryIt !== false };
  });
}

function readBanner(value: unknown): Banner {
  if (!isObject(value) || typeof value.text !== 'string') {
    throw new Error(`${CONFIG_FILE}: "banner" must be {"text": …}, with an optional "href" and "id".`);
  }
  for (const key of ['href', 'id'] as const) {
    if (value[key] !== undefined && typeof value[key] !== 'string') {
      throw new Error(`${CONFIG_FILE}: "banner.${key}" must be a string.`);
    }
  }
  const banner: Banner = { text: value.text };
  if (typeof value.href === 'string') banner.href = value.href;
  if (typeof value.id === 'string') banner.id = value.id;
  return banner;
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
  /** A link from the settings or `_meta.json`: full addresses stay, `/paths` get the sub-path. */
  link(href: string): string;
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
    link: (value) => {
      if (!value.startsWith('/') || value.startsWith('//')) return value;
      const split = /^([^?#]*)(.*)$/.exec(value.replace(/^\/+/, ''));
      return href(split?.[1] ?? '') + (split?.[2] ?? '');
    },
  };
}
