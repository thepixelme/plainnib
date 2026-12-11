import { readFile, stat } from 'node:fs/promises';
import type { HtmlPageReader } from '../content/load.ts';
import { walk, type MdNode } from '../markdown/nodes.ts';
import { readHtmlContent, TooManyParts, type HtmlContent } from './convert.ts';
import { loadParse5 } from './parse5.ts';

/*
 * The pages made from the HTML files of the `html` setting's folders. Each file is read when the
 * content folder is, into its title, description and content (see src/html/convert.ts), and its
 * page is made in memory, as an API page is: the build renders its blocks as it renders a page's.
 * The file itself is never copied into the site.
 */

/**
 * The largest HTML file read, in bytes. Exports this large mostly hold scripts and images written
 * into them, which aren't kept; a file of 10 MB of markup takes about a gigabyte of memory to read.
 * A larger file is left out, with a warning naming it.
 */
export const MAX_HTML_FILE_BYTES = 10 * 1024 * 1024;
/**
 * The most nodes a page made from an HTML file can have: each heading, paragraph, list item, table
 * cell, link, run of text and the like counts one. Building a page takes about 10 KB of memory for
 * each, so a file of a million, such as a table of 100,000 rows, would take gigabytes; at this
 * limit a page takes a few seconds and a few hundred megabytes. A file that makes more is left
 * out, with a warning naming it.
 */
export const MAX_HTML_NODES = 250_000;

/** The `.html` and `.htm` files that become pages in the `html` setting's folders. */
export const HTML_FILE = /\.html?$/i;

/**
 * Finds `parse5` for a site with the `html` setting, from the site's project, and gives what reads
 * its files into pages. Without the package, the build stops and says how to install it.
 */
export async function htmlPageReader(folder: string, folders: string[]): Promise<HtmlPageReader> {
  const parse5 = await loadParse5(folder, folders);
  return async (file, full, warn) => {
    const size = (await stat(full)).size;
    if (size > MAX_HTML_FILE_BYTES) {
      warn(`${file} is ${megabytes(size)}, larger than the ${megabytes(MAX_HTML_FILE_BYTES)} an HTML page can be, so it is left out of the site. Split it into smaller pages.`);
      return undefined;
    }
    const source = decode(await readFile(full), file, warn);
    const tooMany = (parts: string) =>
      warn(
        `${file} would make a page of ${parts} parts (headings, paragraphs, table cells, runs of text and the like), ` +
          `more than the ${MAX_HTML_NODES.toLocaleString('en-US')} a page can have, so it is left out of the site. Split it into smaller pages.`,
      );
    let content: HtmlContent;
    try {
      content = readHtmlContent(parse5.parse(source), file, warn, MAX_HTML_NODES);
    } catch (error) {
      // Its tables alone would have more cells than that, so it is left out before they are all made.
      if (!(error instanceof TooManyParts)) throw error;
      tooMany(`at least ${error.parts.toLocaleString('en-US')}`);
      return undefined;
    }
    const nodes = countNodes(content.blocks);
    if (nodes > MAX_HTML_NODES) {
      tooMany(nodes.toLocaleString('en-US'));
      return undefined;
    }
    return {
      ...(content.title === undefined ? {} : { title: content.title }),
      description: content.description,
      expand: (context) => {
        // Each time the page is made it gets its own copy, whose ids it takes: an id the page has twice gets `-1`, as made headings' do.
        const blocks = structuredClone(content.blocks);
        walk<MdNode>({ type: 'root', children: blocks }, (node) => {
          const data = node.data;
          if (!data) return;
          if (node.type === 'heading' && data.headingId !== undefined) data.headingId = context.claimId(data.headingId);
          const id = data.hProperties?.id;
          if (typeof id === 'string') data.hProperties = { ...data.hProperties, id: context.claimId(id) };
        });
        return blocks;
      },
    };
  };
}

/**
 * The file's text, in the character set it names, as a browser reads it: a byte order mark, or
 * else `<meta charset>` near its start, or else UTF-8. A character set Node can't read is read as
 * UTF-8, with a warning.
 */
function decode(bytes: Buffer, file: string, warn: (message: string) => void): string {
  const utf8 = (from: number) => new TextDecoder('utf-8').decode(bytes.subarray(from));
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return utf8(3);
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  // Browsers look for it in the first 1,024 bytes, in `<meta charset="…">` or `<meta http-equiv="Content-Type" content="…; charset=…">`.
  const label = /<meta\s[^>]*?charset\s*=\s*["']?\s*([^\s"'/>;]+)/i.exec(bytes.subarray(0, 1024).toString('latin1'))?.[1];
  if (label === undefined) return utf8(0);
  let decoder: TextDecoder;
  try {
    decoder = new TextDecoder(label);
  } catch {
    warn(`${file} says it is written in the character set "${label}", which plainnib can't read, so it is read as UTF-8. Save it as UTF-8.`);
    return utf8(0);
  }
  // A page can't say it is UTF-16 from inside, since that would be read only once known: browsers read it as UTF-8.
  return decoder.encoding.startsWith('utf-16') ? utf8(0) : decoder.decode(bytes);
}

/** How many nodes the blocks hold, counted without recursion. */
function countNodes(blocks: MdNode[]): number {
  let count = 0;
  const left = [...blocks];
  for (let next = left.pop(); next; next = left.pop()) {
    count++;
    for (const child of next.children ?? []) left.push(child);
  }
  return count;
}

function megabytes(bytes: number): string {
  return `${(bytes / 1024 / 1024).toFixed(1).replace(/\.0$/, '')} MB`;
}
