import { posix } from 'node:path';
import type { SiteUrls } from '../config.ts';
import type { Page } from '../content/load.ts';
import { isScriptUrl } from '../util.ts';

/** What a link can point to: the site's pages and other files. */
export interface LinkTargets {
  /** Pages by Markdown file path, e.g. `guides/setup.md`. */
  byFile: Map<string, Page>;
  /** Pages by URL path, e.g. `guides/setup`. */
  byPath: Map<string, Page>;
  /** Other files in the content folder. */
  assets: Set<string>;
  /** Where assets are served, for those served somewhere other than their file's path, such as a translation's images. */
  assetPaths?: Map<string, string>;
  /**
   * With translations: the version of a page that a link goes to, given the page found and the
   * part after `#`, so a link stays in the language of the page it is written in.
   */
  localize?: (page: Page, fragment: string | undefined) => Page;
  /**
   * With `[name]` folders: the page a link to a file in one goes to, given a page made from that
   * file and the part after `#`. The file is a page for each value, so this is the one with the
   * linking page's values, in its language. `note` says, for a warning, when the link can't tell
   * which page it means: it follows "links to <file>, ".
   */
  variant?: (page: Page, fragment: string | undefined) => { page: Page; note?: string };
  /**
   * With versions, the top of the version the links are written in, which links starting with `/`
   * are read from, so a copied version keeps working as it was: its folder, for files, and its
   * addresses, for pages. A link that `outside` says goes elsewhere, such as to another version's
   * pages, is read from the site's top.
   */
  top?: { folder: string; address: (path: string) => string; outside: (path: string) => boolean };
  urls: SiteUrls;
}

export interface ResolvedLink {
  /** Link for the HTML page, relative to the domain root. */
  html: string;
  /** Link for the Markdown copy: a full URL when the site URL is known. */
  markdown: string;
  /**
   * Set when the link points at a page or file that doesn't exist, or for a warning, such as for a
   * link to a file in a `[name]` folder that can't tell which value's page it means.
   */
  broken?: string;
  /** The page linked to, when it is one. */
  page?: Page;
  /** The file linked to, when it is one of the content folder's other files, such as an image. */
  file?: string;
  /** The part after `#`, decoded, when there is one. */
  fragment?: string;
  /** Set when following the link would run code (`javascript:`), so it is left out. `broken` says why. */
  refused?: boolean;
}

/** Why a `javascript:` link is left out, worded to follow `file:line`. */
export const SCRIPT_LINK = 'has a javascript: link, which would run code, so it is not linked';

const HAS_SCHEME = /^[a-z][a-z\d+.-]*:/i;
/** A path through a `[name]` folder. */
const VARIANT_FOLDER = /(?:^|\/)\[[^/]*\]\//;

/**
 * Resolves a link written in `fromFile`. Links to `.md` and `.mdx` files become page links (and links to
 * the Markdown copies, for the copies). Relative links to other files become links from the
 * site root, because a page's URL (`/guides/setup/`) is one level deeper than its file.
 * A link starting with `/` is read from the content folder's root, so it keeps working under a sub-path.
 * Returns nothing for links that need no change: full URLs, `//host` links and `#fragments`.
 * A `javascript:` link comes back `refused`, for the caller to leave out.
 */
export function resolveLink(url: string, fromFile: string, targets: LinkTargets): ResolvedLink | undefined {
  if (isScriptUrl(url)) return { html: '', markdown: '', refused: true, broken: SCRIPT_LINK };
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
  target = target.replace(/(?<!\/)\/+$/, '');
  const { urls } = targets;
  const hash = suffix.indexOf('#');
  let fragment: string | undefined = hash === -1 ? undefined : suffix.slice(hash + 1);
  try {
    if (fragment) fragment = decodeURIComponent(fragment);
  } catch {
    // Keep it as written.
  }
  const toPage = (found: Page, byFile: boolean): ResolvedLink => {
    // A file in a `[name]` folder is a page for each value. A link to a page's own file, or to its address, names one already.
    const variant = byFile && found.variant && targets.variant && VARIANT_FOLDER.test(target) ? targets.variant(found, fragment) : undefined;
    const page = variant?.page ?? targets.localize?.(found, fragment) ?? found;
    // A page shown untranslated has no Markdown copy of its own: its original's is the same.
    const copy = page.untranslated ? page.basePath : page.path;
    return {
      html: urls.pageHref(page.path) + suffix,
      markdown: (byFile ? urls.absolute(urls.markdownPath(copy)) : urls.absolutePage(page.path)) + suffix,
      page,
      ...(fragment ? { fragment } : {}),
      ...(variant?.note ? { broken: `links to ${path}, ${variant.note}` } : {}),
    };
  };

  // In a version, a link starting with `/` names a file in the version's folder, or an address in the version.
  const top = path.startsWith('/') && targets.top && !targets.top.outside(target) ? targets.top : undefined;
  const file = top?.folder ? (target ? `${top.folder}/${target}` : top.folder) : target;
  const address = top ? top.address(target) : target;

  if (/\.mdx?$/i.test(target)) {
    const page = targets.byFile.get(file);
    if (!page) {
      return { html: url, markdown: url, broken: `links to ${path}, but there is no such page (or it is a draft)` };
    }
    return toPage(page, true);
  }
  // An HTML file that became a page, in a folder of the `html` setting, isn't copied: a link to it goes to its page.
  if (/\.html?$/i.test(target)) {
    const page = targets.byFile.get(file);
    if (page) return toPage(page, true);
  }
  if (targets.assets.has(file)) {
    const served = targets.assetPaths?.get(file) ?? file;
    return { html: urls.href(served) + suffix, markdown: urls.absolute(served) + suffix, file };
  }
  const page = targets.byPath.get(address);
  if (page) return toPage(page, false);
  const href = urls.href(address) + (trailingSlash && address !== '' ? '/' : '');
  const result: ResolvedLink = { html: href + suffix, markdown: urls.absolute(address) + suffix };
  if (!path.startsWith('/')) result.broken = `links to ${path}, but there is no such file`;
  return result;
}

/**
 * Attributes that hold an address, as HTML writes them. `href` and `src` are links, which are
 * resolved; every one of them is checked for a `javascript:` address, in raw HTML, in an MDX
 * page's tags and in the finished page.
 */
const ADDRESS_ATTRIBUTES = [
  'href', 'xlink:href', 'src', 'action', 'formaction', 'poster', 'cite', 'data', 'ping', 'background',
  'longdesc', 'icon', 'manifest', 'codebase', 'archive', 'usemap', 'srcset', 'imagesrcset',
];
const ADDRESS_NAMES = new Set(ADDRESS_ATTRIBUTES.map((name) => name.replace(':', '')));

/** Whether an attribute holds an address, however it is spelled: `formaction` in HTML, `formAction` in MDX and rehype, `xlink:href` or `xLinkHref`. */
export function isAddressAttribute(name: string): boolean {
  return ADDRESS_NAMES.has(name.toLowerCase().replace(':', ''));
}

const HTML_LINK = new RegExp(`(\\s)(${ADDRESS_ATTRIBUTES.join('|')})(\\s*=\\s*)(?:(["'])([^]*?)\\4|([^\\s"'=<>\`]+))`, 'gi');

/**
 * Rewrites relative `href` and `src` attributes in a piece of raw HTML. `onLink` hears of every
 * link, so it can be checked. Any attribute holding a `javascript:` address is taken out.
 */
export function rewriteHtmlLinks(
  html: string,
  fromFile: string,
  targets: LinkTargets,
  pick: 'html' | 'markdown',
  onLink: (url: string, resolved: ResolvedLink | undefined) => void = () => {},
): string {
  return html.replace(
    HTML_LINK,
    (whole, space: string, name: string, equals: string, quote: string | undefined, quoted: string | undefined, bare: string | undefined) => {
      const value = quoted ?? bare ?? '';
      // The browser reads character references before the address, so `&#106;avascript:` counts too.
      if (isScriptUrl(decodeReferences(value))) {
        onLink(value, { html: '', markdown: '', refused: true, broken: SCRIPT_LINK });
        return '';
      }
      if (!/^(?:href|src)$/i.test(name)) return whole;
      const resolved = resolveLink(value, fromFile, targets);
      onLink(value, resolved);
      if (!resolved) return whole;
      const q = quote ?? '"';
      return `${space}${name}${equals}${q}${resolved[pick]}${q}`;
    },
  );
}

const NAMED_REFERENCES: Record<string, string> = {
  amp: '&',
  quot: '"',
  lt: '<',
  gt: '>',
  apos: "'",
  colon: ':',
  Tab: '\t',
  NewLine: '\n',
};

/**
 * Decodes the character references in an HTML attribute value that can spell out an address:
 * numeric ones, with or without the `;` (browsers accept both), and the few named ones that matter.
 */
export function decodeReferences(value: string): string {
  return value.replace(/&(?:#x([\da-f]+);?|#(\d+);?|([a-z]+);)/gi, (whole, hex?: string, decimal?: string, name?: string) => {
    if (name !== undefined) return NAMED_REFERENCES[name] ?? NAMED_REFERENCES[name.toLowerCase()] ?? whole;
    const code = hex !== undefined ? Number.parseInt(hex, 16) : Number(decimal);
    return Number.isFinite(code) && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}
