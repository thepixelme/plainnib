import { TOP_FILES, type SiteConfig, type SiteUrls } from '../config.ts';
import type { Page } from '../content/load.ts';
import type { ChangelogEntry } from '../markdown/changelog.ts';
import { decodeReferences } from '../markdown/links.ts';
import { esc, isScriptUrl } from '../util.ts';

/*
 * The RSS 2.0 feed of a changelog page, so readers can follow what's new. A feed is read away from
 * the site, so every address in it is full, and it is only made when the settings give the site's `url`.
 */

/** The most entries a feed holds. */
export const FEED_LENGTH = 50;

/** Where a changelog page's feed goes: beside the page, such as `changelog/rss.xml`, or `rss.xml` for the home page. */
export function feedPath(pagePath: string): string {
  return pagePath === '' ? TOP_FILES.feed : `${pagePath}/${TOP_FILES.feed}`;
}

export interface FeedInput {
  config: SiteConfig;
  urls: SiteUrls;
  page: Page;
  entries: ChangelogEntry[];
}

/**
 * Writes the feed. When every entry has a date, the newest come first; otherwise the entries stay
 * in the page's order, which for a changelog is usually newest first already. Each item links to
 * its entry's heading and holds the entry as HTML. Nothing in it depends on when it is built, so
 * the same page always makes the same feed.
 */
export function buildFeed({ config, urls, page, entries }: FeedInput): string {
  const pageUrl = urls.absolutePage(page.path);
  // The same title the page's own <title> has.
  const title = page.path === '' && page.title === config.title ? page.title : `${page.title} | ${config.title}`;
  const description = page.description || config.description || `What's new in ${config.title}.`;
  const dated = entries.every((entry) => entry.date);
  const ordered = dated ? [...entries].sort((a, b) => ((a.date ?? '') < (b.date ?? '') ? 1 : (a.date ?? '') > (b.date ?? '') ? -1 : 0)) : entries;
  const items = ordered.slice(0, FEED_LENGTH).map((entry) => {
    const link = `${pageUrl}#${encodeURIComponent(entry.id)}`;
    return [
      '<item>',
      `<title>${xml(entry.title)}</title>`,
      `<link>${xml(link)}</link>`,
      `<guid isPermaLink="true">${xml(link)}</guid>`,
      // RFC 822, as RSS asks: midnight UTC on the entry's day.
      entry.date ? `<pubDate>${new Date(`${entry.date}T00:00:00Z`).toUTCString()}</pubDate>` : '',
      `<description>${xml(feedHtml(entry.html, pageUrl))}</description>`,
      '</item>',
    ]
      .filter(Boolean)
      .join('\n');
  });
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    '<channel>',
    `<title>${xml(title)}</title>`,
    `<link>${xml(pageUrl)}</link>`,
    `<description>${xml(description)}</description>`,
    `<atom:link href="${xml(urls.absolute(feedPath(page.path)))}" rel="self" type="application/rss+xml"/>`,
    ...items,
    '</channel>',
    '</rss>',
    '',
  ].join('\n');
}

/*
 * The patterns below give up at the next `<` that can't be theirs, so a tag that never closes is
 * read only that far: the time taken grows only with the length of the HTML, whatever the page holds.
 */

/** A start tag, with its attributes; quoted values may hold `>` or `<`. Text in the page's HTML never holds a bare `<`. */
const TAG = /<[a-z][\w:-]*(?:\s+[^\s"'<>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*\s*\/?>/gi;
/** An attribute that holds an address, or a list of them in `srcset`. */
const ADDRESS = /(\s)(href|src|srcset|poster)(\s*=\s*)(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi;
const HAS_SCHEME = /^[a-z][a-z\d+.-]*:/i;
/** A heading's `#` link. */
const ANCHOR = /<a class="anchor"[^<>]*>[^<]*<\/a>/g;
/** A code block's copy button, with what it holds. */
const COPY_BUTTON = /<button type="button" class="code-copy"[^<>]*>(?:[^<]|<(?!\/?button\b))*<\/button>/g;
/** A `style` attribute, whose value `onlyVariables` checks. */
const STYLE = /\sstyle="([^"]*)"/g;
/** The start of a declaration that sets a CSS variable, such as `--shiki-dark:`. */
const VARIABLE = /^\s*--[\w-]+\s*:/;

/**
 * Whether a `style` only sets CSS variables, such as the code colours, which mean nothing without
 * the site's stylesheet. Each declaration is checked on its own; a last `;` may end them.
 */
function onlyVariables(style: string): boolean {
  const declarations = style.split(';');
  if (declarations.length > 1 && declarations.at(-1)?.trim() === '') declarations.pop();
  return declarations.every((declaration) => VARIABLE.test(declaration));
}

/**
 * An entry's HTML as a feed reader gets it: every address full, read from the page's address, and
 * without the parts that need the site's script or styles: the `#` links on headings, the copy
 * buttons and colour variables on code. An address that would run code is left out, as on the page.
 */
export function feedHtml(html: string, pageUrl: string): string {
  return html
    .replace(ANCHOR, '')
    .replace(COPY_BUTTON, '')
    .replace(TAG, (tag) =>
      tag
        .replace(STYLE, (whole, style: string) => (onlyVariables(style) ? '' : whole))
        .replace(ADDRESS, (_whole, space: string, name: string, equals: string, double?: string, single?: string, bare?: string) => {
          const value = decodeReferences(double ?? single ?? bare ?? '');
          if (isScriptUrl(value)) return '';
          const full = name.toLowerCase() === 'srcset' ? value.split(',').map((candidate) => fullCandidate(candidate, pageUrl)).join(', ') : fullAddress(value, pageUrl);
          return `${space}${name}${equals}"${esc(full)}"`;
        }),
    );
}

/** An address made full from the page's address. Full ones stay as written. */
function fullAddress(value: string, pageUrl: string): string {
  const address = value.trim();
  if (HAS_SCHEME.test(address)) return address;
  return URL.parse(address, pageUrl)?.href ?? address;
}

/** One picture of a `srcset`: its address made full, then its size, such as `2x`. */
function fullCandidate(candidate: string, pageUrl: string): string {
  const [address = '', ...size] = candidate.trim().split(/\s+/);
  return [fullAddress(address, pageUrl), ...size].join(' ');
}

/** Characters XML 1.0 can't hold at all: most control characters, U+FFFE, U+FFFF, and half of a surrogate pair. */
const NOT_XML = /[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]|\p{Cs}/gu;
const XML_ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' };

/** Text made safe for XML, in an element or an attribute. */
export function xml(value: string): string {
  return value.replace(NOT_XML, '').replace(/[&<>"']/g, (ch) => XML_ESCAPES[ch] ?? ch);
}
