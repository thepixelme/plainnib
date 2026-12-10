import { formatDay } from '../content/git.ts';
import { decodeReferences } from './links.ts';
import { el, mdText, text, type MdNode } from './nodes.ts';

/*
 * A changelog page, made with `layout: changelog`. Each `##` heading starts an entry, which runs
 * to the next `##` or `#`. A version and a date written in the heading are picked out and shown
 * beside it, so the entries read as a timeline:
 *
 *   ## 2.1.0 (2026-12-01)      ## v2.1.0 - 2026-12-01      ## 2026-12-01      ## 2.1.0
 *
 * Entries stay ordinary headings, so their ids, anchors, table of contents, search sections and
 * the page's Markdown copy are the same as on any page. The feed reads them back from the page.
 */

/** What an entry's heading names. */
export interface EntryHeading {
  /** A version as written, such as `2.1.0`, `v2.1.0` or `3.0.0-beta.1`. */
  version?: string;
  /** A day that exists, as `YYYY-MM-DD`. */
  date?: string;
}

/** A version: two to four numbers with dots, an optional `v`, and the pre-release and build parts semver allows. */
const VERSION = /(?<![\w.])[vV]?\d+(?:\.\d+){1,3}(?:-[\dA-Za-z-]+(?:\.[\dA-Za-z-]+)*)?(?:\+[\dA-Za-z-]+(?:\.[\dA-Za-z-]+)*)?(?![\w-]|\.\d)/;
const DATE = /(?<!\d)(\d{4})-(\d{2})-(\d{2})(?!\d)/;

/** Picks the first version and the first real date out of an entry's heading. */
export function readEntryHeading(heading: string): EntryHeading {
  const result: EntryHeading = {};
  const version = VERSION.exec(heading)?.[0];
  if (version) result.version = version;
  const date = DATE.exec(heading);
  if (date) {
    const [month, day] = [Number(date[2]), Number(date[3])];
    // A day that doesn't exist, such as 2026-02-30, rolls over into the next month.
    const real = new Date(Date.UTC(Number(date[1]), month - 1, day));
    if (real.getUTCMonth() === month - 1 && real.getUTCDate() === day) result.date = date[0];
  }
  return result;
}

/** The comment that ends each entry's section, so the feed can tell where the entry stops. */
const END_MARK = '<!--end of changelog entry-->';

/**
 * Puts each entry of a changelog page in a `<section>`: its date and version first, then its heading,
 * then what follows the heading in `.changelog-content`, then a comment that marks the entry's end
 * for the feed. Text before the first entry stays as it is. Run once every heading has its id.
 * Dates are written as `language` writes them.
 */
export function changelogTimeline(tree: MdNode, language = 'en'): void {
  const children: MdNode[] = [];
  let entry: { heading: MdNode; content: MdNode[] } | undefined;
  const close = () => {
    if (entry) children.push(entrySection(entry.heading, entry.content, language));
    entry = undefined;
  };
  for (const node of tree.children ?? []) {
    if (node.type === 'heading' && node.depth === 2) {
      close();
      entry = { heading: node, content: [] };
    } else if (node.type === 'heading' && node.depth === 1) {
      close();
      children.push(node);
    } else if (entry) {
      entry.content.push(node);
    } else {
      children.push(node);
    }
  }
  close();
  tree.children = children;
}

function entrySection(heading: MdNode, content: MdNode[], language: string): MdNode {
  const { version, date } = readEntryHeading(mdText(heading));
  const meta = [
    ...(date ? [el('time', { dateTime: date }, [text(formatDay(date, language))])] : []),
    ...(version ? [el('span', { className: ['changelog-version'] }, [text(version)])] : []),
  ];
  return el(
    'section',
    { className: ['changelog-entry'] },
    [
      ...(meta.length > 0 ? [el('div', { className: ['changelog-meta'] }, meta)] : []),
      heading,
      el('div', { className: ['changelog-content'] }, content),
      { type: 'html', value: END_MARK },
    ],
    heading,
  );
}

/** An entry of a changelog page, read back from the page's HTML for its feed. */
export interface ChangelogEntry {
  /** The heading's id, which the entry's link points to. */
  id: string;
  /** The heading's words. */
  title: string;
  /** The date the heading names, as `YYYY-MM-DD`. */
  date?: string;
  /** What follows the heading, as the page shows it. */
  html: string;
}

// The markup `changelogTimeline` makes, as the HTML writer prints it.
const SECTION = '<section class="changelog-entry">';
/** Where an entry's heading ends and what follows it starts. */
const CONTENT = '</h2><div class="changelog-content">';
const END = `</div>${END_MARK}</section>`;
const ID = /\sid="([^"]*)"/;
const TIME = /<time datetime="(\d{4}-\d{2}-\d{2})">/;

/**
 * The entries of a changelog page's HTML (the `.prose` part), in page order. Each entry is what
 * lies between its section's start and its end mark, so what follows the last entry, such as a
 * `#` heading and its text, stays out of it. Each section is looked through a set number of times,
 * so the time taken grows only with the length of the page. A page that writes
 * `<section class="changelog-entry">` or the end mark in its own HTML confuses this, and only its own feed.
 */
export function changelogEntries(html: string): ChangelogEntry[] {
  return html
    .split(SECTION)
    .slice(1)
    .flatMap((part) => {
      // The section starts with its date and version, if any, then its heading.
      const start = part.indexOf('<h2');
      const open = start === -1 ? -1 : part.indexOf('>', start);
      const close = open === -1 ? -1 : part.indexOf(CONTENT, open);
      const end = part.lastIndexOf(END);
      if (close === -1 || end < close) return [];
      const id = ID.exec(part.slice(start, open))?.[1];
      if (id === undefined) return [];
      const date = TIME.exec(part.slice(0, start))?.[1];
      return [
        {
          id: decodeReferences(id),
          title: plainText(part.slice(open + 1, close)),
          ...(date ? { date } : {}),
          html: part.slice(close + CONTENT.length, end),
        },
      ];
    });
}

/** A heading's `#` link. */
const ANCHOR = /<a class="anchor"[^<>]*>[^<]*<\/a>/g;
/** A tag, whose quoted values may hold `<` or `>`. It gives up at a `<` outside them. */
const ANY_TAG = /<[^<>"']*(?:(?:"[^"]*"|'[^']*')[^<>"']*)*>/g;
const ALT = /\salt="([^"]*)"/;

/** A heading's words from its HTML: without its `#` link, an image as its alt text, and no tags. */
function plainText(html: string): string {
  const words = html.replace(ANCHOR, '').replace(ANY_TAG, (tag) => {
    const alt = /^<img[\s/>]/.test(tag) ? ALT.exec(tag)?.[1] : undefined;
    return alt === undefined ? '' : ` ${alt} `;
  });
  return decodeReferences(words).replace(/\s+/g, ' ').trim();
}
