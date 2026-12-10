/*
 * The width and height of an image, read from the start of its file: PNG, JPEG, GIF, WebP, AVIF
 * and SVG. Only the header is looked at, so a page knows an image's size without loading it all.
 * The readers are ours, written from the formats' own descriptions.
 */

export interface ImageSize {
  width: number;
  height: number;
}

/** What the start of a file shows: its format, and its size when that could be read. */
export interface ImageHeader {
  format: ImageFormat;
  size?: ImageSize;
}

export type ImageFormat = 'PNG' | 'JPEG' | 'GIF' | 'WebP' | 'AVIF' | 'SVG';

const EXTENSIONS: Record<string, ImageFormat> = {
  png: 'PNG',
  apng: 'PNG',
  jpg: 'JPEG',
  jpeg: 'JPEG',
  jfif: 'JPEG',
  pjpeg: 'JPEG',
  pjp: 'JPEG',
  gif: 'GIF',
  webp: 'WebP',
  avif: 'AVIF',
  svg: 'SVG',
};

/** The format a file's name says it is in, when it is one read here. */
export function formatOf(file: string): ImageFormat | undefined {
  const extension = /\.([a-z]+)$/i.exec(file)?.[1]?.toLowerCase() ?? '';
  return Object.hasOwn(EXTENSIONS, extension) ? EXTENSIONS[extension] : undefined;
}

/**
 * The format of an image file and the size it gives itself, in CSS pixels, from its first bytes.
 * The size is missing when the header is broken or the bytes end before it: a reader stops at
 * the end of what it is given, so `bytes` can be just the start of a file. An SVG can have no
 * size at all. Nothing comes back for bytes that aren't one of these formats.
 */
export function readImageHeader(bytes: Uint8Array): ImageHeader | undefined {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const read = (format: ImageFormat, reader: () => ImageSize | undefined): ImageHeader => {
    try {
      const size = reader();
      return size ? { format, size } : { format };
    } catch (error) {
      // A reader that runs past the end of the bytes finds no size.
      if (error instanceof RangeError) return { format };
      throw error;
    }
  };
  if (startsWith(view, 0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return read('PNG', () => png(view));
  if (startsWith(view, 0, [0xff, 0xd8, 0xff])) return read('JPEG', () => jpeg(view));
  if (ascii(view, 0, 4) === 'GIF8') return read('GIF', () => sized(view.getUint16(6, true), view.getUint16(8, true)));
  if (ascii(view, 0, 4) === 'RIFF' && ascii(view, 8, 4) === 'WEBP') return read('WebP', () => webp(view));
  if (ascii(view, 4, 4) === 'ftyp') return read('AVIF', () => avif(view));
  return svg(new TextDecoder().decode(bytes));
}

function startsWith(view: DataView, at: number, bytes: number[]): boolean {
  return view.byteLength >= at + bytes.length && bytes.every((byte, i) => view.getUint8(at + i) === byte);
}

function ascii(view: DataView, at: number, length: number): string {
  if (at + length > view.byteLength) return '';
  let text = '';
  for (let i = 0; i < length; i++) text += String.fromCharCode(view.getUint8(at + i));
  return text;
}

/** The largest width or height written on a page, which is the most an `int` holds. */
const LARGEST = 2 ** 31 - 1;

/** A size, rounded to whole pixels, when both sides are at least one pixel. */
function sized(width: number, height: number): ImageSize | undefined {
  const w = Math.round(width);
  const h = Math.round(height);
  return w >= 1 && h >= 1 && w <= LARGEST && h <= LARGEST ? { width: w, height: h } : undefined;
}

/** PNG: the first chunk is IHDR, which starts with the width and the height. */
function png(view: DataView): ImageSize | undefined {
  if (ascii(view, 12, 4) !== 'IHDR') return undefined;
  return sized(view.getUint32(16), view.getUint32(20));
}

/**
 * JPEG: segments follow one another up to the frame header (SOF), which holds the height and the
 * width. EXIF's orientation 5 to 8 turns the picture a quarter, and browsers follow it, so the
 * width and height swap.
 */
function jpeg(view: DataView): ImageSize | undefined {
  let at = 2;
  let orientation = 1;
  while (at + 4 <= view.byteLength) {
    if (view.getUint8(at) !== 0xff) return undefined;
    const marker = view.getUint8(at + 1);
    // Padding before a marker.
    if (marker === 0xff) {
      at++;
      continue;
    }
    // Markers without a length: the start of the image, and the restart markers.
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      at += 2;
      continue;
    }
    // The end of the image, or the start of its data, came before any frame header.
    if (marker === 0xd9 || marker === 0xda) return undefined;
    const length = view.getUint16(at + 2);
    if (length < 2) return undefined;
    if (marker === 0xe1 && orientation === 1) orientation = exifOrientation(view, at + 4, at + 2 + length) ?? 1;
    // SOF0 to SOF15, apart from DHT (C4), JPG (C8) and DAC (CC), which share the range.
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      const height = view.getUint16(at + 5);
      const width = view.getUint16(at + 7);
      return orientation >= 5 ? sized(height, width) : sized(width, height);
    }
    at += 2 + length;
  }
  return undefined;
}

/** The orientation in an APP1 segment holding EXIF, from 1 to 8, read from its first directory. */
function exifOrientation(view: DataView, start: number, end: number): number | undefined {
  if (start + 14 > end || ascii(view, start, 6) !== 'Exif\0\0') return undefined;
  const tiff = start + 6;
  const order = ascii(view, tiff, 2);
  if (order !== 'II' && order !== 'MM') return undefined;
  const little = order === 'II';
  if (view.getUint16(tiff + 2, little) !== 42) return undefined;
  const directory = tiff + view.getUint32(tiff + 4, little);
  if (directory + 2 > end) return undefined;
  const count = view.getUint16(directory, little);
  for (let i = 0; i < count; i++) {
    const entry = directory + 2 + i * 12;
    if (entry + 12 > end) return undefined;
    // Tag 0x0112 is the orientation, a short number.
    if (view.getUint16(entry, little) === 0x0112) {
      const value = view.getUint16(entry + 8, little);
      return value >= 1 && value <= 8 ? value : undefined;
    }
  }
  return undefined;
}

/** WebP: lossy (VP8), lossless (VP8L), or extended (VP8X), whose canvas size is the image's. */
function webp(view: DataView): ImageSize | undefined {
  const chunk = ascii(view, 12, 4);
  if (chunk === 'VP8 ') {
    // A key frame's start code, then 14 bits each of width and height.
    if (!startsWith(view, 23, [0x9d, 0x01, 0x2a])) return undefined;
    return sized(view.getUint16(26, true) & 0x3fff, view.getUint16(28, true) & 0x3fff);
  }
  if (chunk === 'VP8L') {
    // A signature byte, then 14 bits each of width and height, less one.
    if (view.getUint8(20) !== 0x2f) return undefined;
    const bits = view.getUint32(21, true);
    return sized((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1);
  }
  if (chunk === 'VP8X') {
    // Flags and 3 spare bytes, then 24 bits each of width and height, less one.
    const uint24 = (at: number) => view.getUint8(at) | (view.getUint8(at + 1) << 8) | (view.getUint8(at + 2) << 16);
    return sized(uint24(24) + 1, uint24(27) + 1);
  }
  return undefined;
}

interface Box {
  type: string;
  /** Where its content starts, after the size and the type. */
  start: number;
  end: number;
}

/** The boxes of an ISO base media file (AVIF, HEIF) between two places. */
function boxes(view: DataView, start: number, end: number): Box[] {
  const found: Box[] = [];
  let at = start;
  const last = Math.min(end, view.byteLength);
  while (at + 8 <= last) {
    let size = view.getUint32(at);
    let header = 8;
    if (size === 1) {
      size = Number(view.getBigUint64(at + 8));
      header = 16;
    } else if (size === 0) {
      size = end - at;
    }
    if (size < header) break;
    found.push({ type: ascii(view, at + 4, 4), start: at + header, end: Math.min(at + size, end) });
    at += size;
  }
  return found;
}

/**
 * AVIF: the primary item's `ispe` property holds its width and height, and an `irot` property
 * turns it by quarters. The properties sit in `meta` › `iprp` › `ipco`, and `ipma` says which
 * belong to which item; `pitm` names the primary one.
 */
function avif(view: DataView): ImageSize | undefined {
  const meta = boxes(view, 0, view.byteLength).find((box) => box.type === 'meta');
  if (!meta) return undefined;
  // `meta` is a full box: a version and flags come before its boxes.
  const inMeta = boxes(view, meta.start + 4, meta.end);
  const iprp = inMeta.find((box) => box.type === 'iprp');
  if (!iprp) return undefined;
  const inIprp = boxes(view, iprp.start, iprp.end);
  const ipco = inIprp.find((box) => box.type === 'ipco');
  if (!ipco) return undefined;
  const properties = boxes(view, ipco.start, ipco.end);
  const pitm = inMeta.find((box) => box.type === 'pitm');
  const primary = pitm && (view.getUint8(pitm.start) === 0 ? view.getUint16(pitm.start + 4) : view.getUint32(pitm.start + 4));
  const ipma = inIprp.find((box) => box.type === 'ipma');
  const own = primary !== undefined && ipma ? itemProperties(view, ipma, primary) : undefined;
  // Without `pitm` or `ipma`, the first of each property is the image's.
  const pick = (type: string) => (own ? own.map((index) => properties[index - 1]) : properties).find((box) => box?.type === type);
  const ispe = pick('ispe');
  if (!ispe) return undefined;
  // `ispe` is a full box too: a version and flags, then the width and the height.
  const width = view.getUint32(ispe.start + 4);
  const height = view.getUint32(ispe.start + 8);
  const irot = pick('irot');
  const quarters = irot ? view.getUint8(irot.start) & 3 : 0;
  return quarters % 2 === 1 ? sized(height, width) : sized(width, height);
}

/** The places in `ipco`, counted from 1, of an item's properties, read from `ipma`. */
function itemProperties(view: DataView, ipma: Box, item: number): number[] | undefined {
  const version = view.getUint8(ipma.start);
  const wide = (view.getUint8(ipma.start + 3) & 1) === 1;
  const count = view.getUint32(ipma.start + 4);
  let at = ipma.start + 8;
  for (let i = 0; i < count && at < ipma.end; i++) {
    const id = version < 1 ? view.getUint16(at) : view.getUint32(at);
    at += version < 1 ? 2 : 4;
    const associations = view.getUint8(at);
    at += 1;
    const indices: number[] = [];
    for (let j = 0; j < associations; j++) {
      // The top bit says whether the property is essential; the rest is its place.
      indices.push(wide ? view.getUint16(at) & 0x7fff : view.getUint8(at) & 0x7f);
      at += wide ? 2 : 1;
    }
    if (id === item) return indices;
  }
  return undefined;
}

/**
 * SVG: `width` and `height` on the `<svg>` tag, in pixels or without units, or else the
 * `viewBox`. With one of them and a `viewBox`, the other follows the `viewBox`'s shape. Other
 * units and percentages count as no size.
 */
function svg(text: string): ImageHeader | undefined {
  // The first `<svg` outside comments. Comments are stepped over one by one, so no file can make the search slow.
  const finder = /<!--|<svg(?=[\s/>])/g;
  let start: number | undefined;
  for (let match = finder.exec(text); match; match = finder.exec(text)) {
    if (match[0] !== '<!--') {
      start = match.index;
      break;
    }
    const end = text.indexOf('-->', match.index + 4);
    if (end === -1) return undefined;
    finder.lastIndex = end + 3;
  }
  if (start === undefined) return undefined;
  const reader = /<svg((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*\/?>/y;
  reader.lastIndex = start;
  const tag = reader.exec(text);
  if (!tag) return undefined;
  const attributes = new Map<string, string>();
  for (const match of (tag[1] ?? '').matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
    attributes.set(match[1] ?? '', match[2] ?? match[3] ?? '');
  }
  const width = svgLength(attributes.get('width'));
  const height = svgLength(attributes.get('height'));
  const box = (attributes.get('viewBox') ?? '').trim().split(/[\s,]+/).map(Number);
  const boxWidth = box[2] ?? Number.NaN;
  const boxHeight = box[3] ?? Number.NaN;
  const hasBox = box.length === 4 && box.every(Number.isFinite) && boxWidth > 0 && boxHeight > 0;
  let size: ImageSize | undefined;
  if (width !== undefined && height !== undefined) size = sized(width, height);
  else if (hasBox && width !== undefined) size = sized(width, (width * boxHeight) / boxWidth);
  else if (hasBox && height !== undefined) size = sized((height * boxWidth) / boxHeight, height);
  else if (hasBox) size = sized(boxWidth, boxHeight);
  return size ? { format: 'SVG', size } : { format: 'SVG' };
}

/** An SVG length in pixels: a number, with `px` or no unit. */
function svgLength(value: string | undefined): number | undefined {
  const match = /^\s*(\+?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(?:px)?\s*$/i.exec(value ?? '');
  const number = match ? Number(match[1]) : Number.NaN;
  return Number.isFinite(number) && number > 0 ? number : undefined;
}
