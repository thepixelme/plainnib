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

/**
 * Puts each entry of a changelog page in a `<section>`: its date and version first, then its heading,
 * then what follows the heading in `.changelog-content`. Text before the first entry stays as it is.
 * Run once every heading has its id.
 */
export function changelogTimeline(tree: MdNode): void {
  const children: MdNode[] = [];
  let entry: { heading: MdNode; content: MdNode[] } | undefined;
  const close = () => {
    if (entry) children.push(entrySection(entry.heading, entry.content));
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

function entrySection(heading: MdNode, content: MdNode[]): MdNode {
  const { version, date } = readEntryHeading(mdText(heading));
  const meta = [
    ...(date ? [el('time', { dateTime: date }, [text(formatDay(date))])] : []),
    ...(version ? [el('span', { className: ['changelog-version'] }, [text(version)])] : []),
  ];
  return el(
    'section',
    { className: ['changelog-entry'] },
    [...(meta.length > 0 ? [el('div', { className: ['changelog-meta'] }, meta)] : []), heading, el('div', { className: ['changelog-content'] }, content)],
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
const CONTENT = '<div class="changelog-content">';
const HEADING = /<h2\b[^>]*?\sid="([^"]*)"[^>]*>([^]*?)<\/h2>/;
const TIME = /<time datetime="(\d{4}-\d{2}-\d{2})">/;
const END = /<\/div><\/section>\s*$/;

/**
 * The entries of a changelog page's HTML (the `.prose` part), in page order. Each section is cut at
 * the start of the next, so what an entry holds can't run into the next one. A page that writes
 * `<section class="changelog-entry">` in its own HTML confuses this, and only its own feed.
 */
export function changelogEntries(html: string): ChangelogEntry[] {
  return html
    .split(SECTION)
    .slice(1)
    .flatMap((part) => {
      const heading = HEADING.exec(part);
      if (!heading) return [];
      const after = part.slice(heading.index + heading[0].length);
      const start = after.indexOf(CONTENT);
      const date = TIME.exec(part.slice(0, heading.index))?.[1];
      return [
        {
          id: decodeReferences(heading[1] ?? ''),
          title: plainText(heading[2] ?? ''),
          ...(date ? { date } : {}),
          html: start === -1 ? '' : after.slice(start + CONTENT.length).replace(END, ''),
        },
      ];
    });
}

/** A heading's words from its HTML: without its `#` link, an image as its alt text, and no tags. */
function plainText(html: string): string {
  const words = html
    .replace(/<a class="anchor"[^>]*>[^<]*<\/a>/g, '')
    .replace(/<img\b[^>]*?\salt="([^"]*)"[^>]*>/g, ' $1 ')
    .replace(/<[^>]*>/g, '');
  return decodeReferences(words).replace(/\s+/g, ' ').trim();
}
