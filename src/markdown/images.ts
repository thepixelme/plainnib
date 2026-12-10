import type { DataFiles } from '../schema/files.ts';
import { formatOf, readImageHeader, type ImageSize } from './image-size.ts';
import { walk, type MdNode, type Props } from './nodes.ts';

/*
 * Each image from Markdown, and each `<img>` in an MDX page, gets the width and height of its file,
 * so the text doesn't jump as images load, and loads only as it comes near. Images at other
 * addresses get no size: they are never fetched, so builds stay offline. HTML written in a `.md`
 * page is left as it is.
 */

export interface ImageContext {
  /** Reads the content folder's files. Without it, images get no size. */
  files?: DataFiles;
  warn: (message: string) => void;
  /** Where a node is written, as `file:line`, for messages. */
  placeOf: (node: MdNode) => string;
}

/** How much of a file is read to find its size, a step at a time: most headers are in the first few kilobytes. */
const READ_STEPS = [4096, 65_536, 512 * 1024];

interface ImageFacts {
  /** Its size as shown, in CSS pixels. */
  size?: ImageSize;
  /** Its height over its width, as the file has them, for a size written by hand on one side. */
  ratio?: number;
  /** Why its size can't be read, when its name says it is an image. Warned of once a build. */
  problem?: string;
  warned?: boolean;
}

/** What each build has read, by its files: a new build reads afresh, so `dev` sees a changed image. */
const BUILDS = new WeakMap<DataFiles, Map<string, ImageFacts>>();

/**
 * Writes `width`, `height`, `loading="lazy"` and `decoding="async"` on the page's images. Markdown
 * images and MDX `<img>` tags carry their file in `data.asset`, set as their links are resolved, so
 * an image in an included file is read from where that file is. Sizes and the two attributes
 * written by hand on an `<img>` stay; with only a width or only a height, the other one follows
 * the file's shape.
 */
export function sizeImages(tree: MdNode, context: ImageContext): void {
  // `![alt][ref]` takes its address from a definition: the first one with its name, as remark-rehype reads them.
  const definitions = new Map<string, MdNode>();
  walk(tree, (node) => {
    const id = node.type === 'definition' ? String(node.identifier).toUpperCase() : undefined;
    if (id !== undefined && !definitions.has(id)) definitions.set(id, node);
  });
  walk(tree, (node) => {
    if (node.type === 'image' || node.type === 'imageReference') {
      const from = node.type === 'image' ? node : definitions.get(String(node.identifier).toUpperCase());
      const added = attributes(from?.data?.asset, {}, node, context);
      node.data = { ...node.data, hProperties: { ...node.data?.hProperties, ...added } };
    } else if ((node.type === 'mdxJsxFlowElement' || node.type === 'mdxJsxTextElement') && node.name === 'img' && node.data?.props) {
      // Only the page's HTML changes: the Markdown copy shows the tag as written.
      Object.assign(node.data.props, attributes(node.data.asset, node.data.props, node, context));
    }
  });
}

/** The attributes an image gets, besides those written on it. */
function attributes(asset: string | undefined, written: Props, node: MdNode, context: ImageContext): Props {
  const added: Props = {};
  const facts = asset && context.files ? factsOf(asset, context.files) : undefined;
  if (facts?.problem && !facts.warned) {
    facts.warned = true;
    context.warn(`${context.placeOf(node)} shows ${asset}, which ${facts.problem}, so its width and height are left out.`);
  }
  if (facts?.size && facts.ratio) {
    const width = pixels(written.width);
    const height = pixels(written.height);
    if (written.width === undefined && written.height === undefined) {
      added.width = facts.size.width;
      added.height = facts.size.height;
    } else if (written.height === undefined && width !== undefined) {
      added.height = Math.max(1, Math.round(width * facts.ratio));
    } else if (written.width === undefined && height !== undefined) {
      added.width = Math.max(1, Math.round(height / facts.ratio));
    }
  }
  if (written.loading === undefined) added.loading = 'lazy';
  if (written.decoding === undefined) added.decoding = 'async';
  return added;
}

/** A width or height written by hand, in pixels: `24`, `{24}` or `24px`. A percentage has none. */
function pixels(value: Props[string] | undefined): number | undefined {
  const number = typeof value === 'number' ? value : typeof value === 'string' && /^\s*\d+(?:\.\d+)?\s*(?:px)?\s*$/i.test(value) ? Number.parseFloat(value) : Number.NaN;
  return Number.isFinite(number) && number > 0 ? number : undefined;
}

function factsOf(file: string, files: DataFiles): ImageFacts {
  let read = BUILDS.get(files);
  if (!read) {
    read = new Map();
    BUILDS.set(files, read);
  }
  let facts = read.get(file);
  if (!facts) {
    facts = readFacts(file, files);
    read.set(file, facts);
  }
  return facts;
}

/**
 * Reads a file's size from its start, a little more at each step until the size is found, up to
 * 512 KB. A file that can't be read, or whose size isn't in its first 512 KB, has none. One whose
 * name says it is an image, read whole, but without a size, is broken.
 */
function readFacts(file: string, files: DataFiles): ImageFacts {
  const claimed = formatOf(file);
  for (const step of READ_STEPS) {
    let start: { bytes: Uint8Array; whole: boolean };
    try {
      start = files.readStart(file, step);
    } catch {
      return {};
    }
    const header = readImageHeader(start.bytes);
    if (header?.size) return { size: shownSize(file, header.size), ratio: header.size.height / header.size.width };
    if (!start.whole) continue;
    // An SVG can rightly have no size, such as one with only a width of 100%.
    if (!claimed || header?.format === 'SVG') return {};
    return { problem: `can't be read as ${claimed === 'AVIF' || claimed === 'SVG' ? 'an' : 'a'} ${claimed} image` };
  }
  return {};
}

/**
 * `name@2x.png` is made for screens with twice the pixels, so it is shown at half its size, and
 * `name@3x.png` at a third.
 */
function shownSize(file: string, size: ImageSize): ImageSize {
  const scale = Number(/@([23])x\.[^./]+$/i.exec(file)?.[1] ?? 1);
  return { width: Math.max(1, Math.round(size.width / scale)), height: Math.max(1, Math.round(size.height / scale)) };
}
