import { posix } from 'node:path';
import type { SiteUrls } from '../config.ts';
import type { Page } from '../content/load.ts';

/** What a link can point to: the site's pages and other files. */
export interface LinkTargets {
  /** Pages by Markdown file path, e.g. `guides/setup.md`. */
  byFile: Map<string, Page>;
  /** Pages by URL path, e.g. `guides/setup`. */
  byPath: Map<string, Page>;
  /** Other files in the content folder. */
  assets: Set<string>;
  urls: SiteUrls;
}

export interface ResolvedLink {
  /** Link for the HTML page, relative to the domain root. */
  html: string;
  /** Link for the Markdown copy: a full URL when the site URL is known. */
  markdown: string;
  /** Set when the link points at a page or file that doesn't exist. */
  broken?: string;
  /** The page linked to, when it is one. */
  page?: Page;
  /** The part after `#`, decoded, when there is one. */
  fragment?: string;
}

const HAS_SCHEME = /^[a-z][a-z\d+.-]*:/i;

/**
 * Resolves a link written in `fromFile`. Links to `.md` and `.mdx` files become page links (and links to
 * the Markdown copies, for the copies). Relative links to other files become links from the
 * site root, because a page's URL (`/guides/setup/`) is one level deeper than its file.
 * A link starting with `/` is read from the content folder's root, so it keeps working under a sub-path.
 * Returns nothing for links that need no change: full URLs, `//host` links and `#fragments`.
 */
export function resolveLink(url: string, fromFile: string, targets: LinkTargets): ResolvedLink | undefined {
  if (url === '' || url.startsWith('#') || url.startsWith('//') || HAS_SCHEME.test(url)) return undefined;
  const cut = url.search(/[?#]/);
  const rawPath = cut === -1 ? url : url.slice(0, cut);
  const suffix = cut === -1 ? '' : url.slice(cut);
  if (rawPath === '') return undefined;

  let path: string;
  try {
    path = decodeURIComponent(rawPath);
  } catch {
    path = rawPath;
  }
  const fromDir = posix.dirname(fromFile);
  const joined = path.startsWith('/') ? path : posix.join(fromDir === '.' ? '' : fromDir, path);
  let target = posix.normalize(joined).replace(/^\/+/, '');
  if (target === '.' || target === './') target = '';
  if (target.startsWith('../') || target === '..') return undefined; // outside the content folder
  const trailingSlash = target.endsWith('/');
  target = target.replace(/\/+$/, '');
  const { urls } = targets;
  const hash = suffix.indexOf('#');
  let fragment: string | undefined = hash === -1 ? undefined : suffix.slice(hash + 1);
  try {
    if (fragment) fragment = decodeURIComponent(fragment);
  } catch {
    // Keep it as written.
  }
  const toPage = (page: Page, markdown: string): ResolvedLink => ({
    html: urls.pageHref(page.path) + suffix,
    markdown: markdown + suffix,
    page,
    ...(fragment ? { fragment } : {}),
  });

  if (/\.mdx?$/i.test(target)) {
    const page = targets.byFile.get(target);
    if (!page) {
      return { html: url, markdown: url, broken: `links to ${path}, but there is no such page (or it is a draft)` };
    }
    return toPage(page, urls.absolute(urls.markdownPath(page.path)));
  }
  if (targets.assets.has(target)) {
    return { html: urls.href(target) + suffix, markdown: urls.absolute(target) + suffix };
  }
  const page = targets.byPath.get(target);
  if (page) return toPage(page, urls.absolutePage(page.path));
  const href = urls.href(target) + (trailingSlash && target !== '' ? '/' : '');
  const result: ResolvedLink = { html: href + suffix, markdown: urls.absolute(target) + suffix };
  if (!path.startsWith('/')) result.broken = `links to ${path}, but there is no such file`;
  return result;
}

/**
 * Rewrites relative `href` and `src` attributes in a piece of raw HTML. `onLink` hears of every
 * link, so it can be checked.
 */
export function rewriteHtmlLinks(
  html: string,
  fromFile: string,
  targets: LinkTargets,
  pick: 'html' | 'markdown',
  onLink: (url: string, resolved: ResolvedLink | undefined) => void = () => {},
): string {
  return html.replace(/(\s(?:href|src)\s*=\s*)(["'])(.*?)\2/gi, (whole, start: string, quote: string, value: string) => {
    const resolved = resolveLink(value, fromFile, targets);
    onLink(value, resolved);
    if (!resolved) return whole;
    return `${start}${quote}${resolved[pick]}${quote}`;
  });
}
