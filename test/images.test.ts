import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildSite, type SiteBuild } from '../src/build.ts';
import { loadConfig, siteUrls } from '../src/config.ts';
import { parsePage, type Page } from '../src/content/load.ts';
import { readImageHeader } from '../src/markdown/image-size.ts';
import type { LinkTargets } from '../src/markdown/links.ts';
import { MarkdownRenderer } from '../src/markdown/render.ts';
import { DataFiles } from '../src/schema/files.ts';
import { within } from './time.ts';

const FIXTURE = fileURLToPath(new URL('./fixtures/images', import.meta.url));

let scratch: string;
let build: SiteBuild;
before(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'plainnib-images-'));
  build = await buildSite(FIXTURE);
});
after(() => rm(scratch, { recursive: true, force: true }));

/** Writes a content folder from a list of files. */
async function site(files: Record<string, string | Uint8Array>): Promise<string> {
  const dir = await mkdtemp(join(scratch, 'site-'));
  for (const [path, data] of Object.entries({ 'plainnib.json': '{ "title": "T" }', ...files })) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), data);
  }
  return dir;
}

const fileOf = (built: SiteBuild, path: string) => {
  const data = built.files.get(path)?.data;
  assert.ok(data !== undefined, `${path} was not built`);
  return String(data);
};
/** The `<img>` tags of a built page, in order. */
const images = (built: SiteBuild, path: string) => [...fileOf(built, path).matchAll(/<img [^>]*>/g)].map((match) => match[0]);
const fixture = (path: string) => readFileSync(join(FIXTURE, path));

test('the header readers read every format, from its first bytes only', () => {
  const sizes: [string, string, string][] = [
    ['img/photo.png', 'PNG', '30x20'],
    ['img/shot@2x.png', 'PNG', '60x40'],
    ['img/icon@3x.png', 'PNG', '30x21'],
    ['img/photo.jpg', 'JPEG', '30x20'],
    // EXIF orientation 6 turns the picture a quarter, so it is shown 20 wide; 3 turns it upside down.
    ['img/turned.jpg', 'JPEG', '20x30'],
    ['img/upside.jpeg', 'JPEG', '30x20'],
    ['img/loop.gif', 'GIF', '30x20'],
    ['img/photo.avif', 'AVIF', '30x20'],
    // The same file with its irot box turning it a quarter.
    ['img/turned.avif', 'AVIF', '20x30'],
    ['img/lossy.webp', 'WebP', '30x20'],
    ['img/lossless.webp', 'WebP', '30x20'],
    ['img/alpha.webp', 'WebP', '30x20'],
    // Pixels, with a comment holding an older <svg> tag before it; a viewBox alone; a width and a
    // viewBox; a percentage and a viewBox; other units and a viewBox.
    ['img/pixels.svg', 'SVG', '120x80'],
    ['img/box.svg', 'SVG', '48x32'],
    ['img/wide.svg', 'SVG', '96x64'],
    ['img/fluid.svg', 'SVG', '40x10'],
    ['img/ems.svg', 'SVG', '20x10'],
    ['shared/diagram.svg', 'SVG', '300x150'],
  ];
  for (const [path, format, size] of sizes) {
    const header = readImageHeader(fixture(path));
    assert.equal(header?.format, format, path);
    assert.equal(header?.size && `${header.size.width}x${header.size.height}`, size, path);
  }
  // Each kind of WebP is there: lossy, lossless and extended.
  assert.deepEqual(['lossy', 'lossless', 'alpha'].map((name) => fixture(`img/${name}.webp`).toString('latin1', 12, 16)), ['VP8 ', 'VP8L', 'VP8X']);
  // An SVG sized only in percentages has no size, and is still an SVG.
  assert.deepEqual(readImageHeader(fixture('img/sizeless.svg')), { format: 'SVG' });
  // Bytes that end before the size give the format alone; other bytes give nothing.
  assert.deepEqual(readImageHeader(fixture('img/photo.png').subarray(0, 20)), { format: 'PNG' });
  assert.deepEqual(readImageHeader(fixture('img/turned.jpg').subarray(0, 100)), { format: 'JPEG' });
  assert.deepEqual(readImageHeader(fixture('img/photo.avif').subarray(0, 64)), { format: 'AVIF' });
  assert.equal(readImageHeader(new TextEncoder().encode('just words')), undefined);
  assert.equal(readImageHeader(new TextEncoder().encode('<svg width="10" height="1')), undefined);
  assert.equal(readImageHeader(new Uint8Array()), undefined);
});

test('a file made to slow the SVG reader down is read quickly', () => {
  const started = performance.now();
  for (const piece of ['<!--', '<svg a="1" ', '<svg ', '<!-- --><svg x']) {
    readImageHeader(new TextEncoder().encode(piece.repeat(Math.floor((512 * 1024) / piece.length))));
  }
  assert.ok(performance.now() - started < within(2000), `took ${Math.round(performance.now() - started)} ms`);
});

test('a page’s images get their files’ sizes, and load lazily', () => {
  assert.deepEqual(build.warnings, []);
  const tags = images(build, 'index.html');
  const expect = (alt: string, rest: string) => assert.ok(tags.includes(`<img ${rest.replace('ALT', `alt="${alt}"`)}>`), `${alt}:\n${tags.join('\n')}`);
  const sized = (alt: string, src: string, width: number, height: number) =>
    expect(alt, `src="${src}" ALT width="${width}" height="${height}" loading="lazy" decoding="async"`);

  sized('PNG', '/img/photo.png', 30, 20);
  sized('JPEG', '/img/photo.jpg', 30, 20);
  sized('GIF', '/img/loop.gif', 30, 20);
  sized('AVIF', '/img/photo.avif', 30, 20);
  sized('Lossy WebP', '/img/lossy.webp', 30, 20);
  sized('Lossless WebP', '/img/lossless.webp', 30, 20);
  sized('Extended WebP', '/img/alpha.webp', 30, 20);
  sized('a quarter', '/img/turned.jpg', 20, 30);
  sized('upside down', '/img/upside.jpeg', 30, 20);
  sized('AVIF a quarter', '/img/turned.avif', 20, 30);
  sized('pixels', '/img/pixels.svg', 120, 80);
  sized('wide', '/img/wide.svg', 96, 64);
  expect('sizeless', 'src="/img/sizeless.svg" ALT loading="lazy" decoding="async"');
  // `@2x` is shown at half its size, and `@3x` at a third, rounded.
  expect('a screenshot', 'src="/img/shot%402x.png" ALT title="Settings, at twice the pixels" width="30" height="20" loading="lazy" decoding="async"');
  sized('an icon', '/img/icon%403x.png', 10, 7);
  // A path from the content folder's root, and an image by reference.
  sized('root', '/img/photo.png', 30, 20);
  sized('referenced', '/img/loop.gif', 30, 20);
  // An image inside a link is sized like any other; the browser script leaves it out of zoom.
  sized('linked', '/img/photo.png', 30, 20);
  assert.match(fileOf(build, 'index.html'), /<a href="https:\/\/example\.com\/"><img src="\/img\/photo\.png" alt="linked"/);
  // An image at another address gets no size, since it is never fetched.
  expect('remote', 'src="https://example.com/remote.png" ALT loading="lazy" decoding="async"');
  // HTML written in a .md page is left as it is.
  expect('written as HTML', 'src="/img/photo.png" ALT');
});

test('in an MDX page, sizes and loading written by hand win, and one side written scales the other', () => {
  assert.deepEqual(images(build, 'written/index.html'), [
    '<img src="/img/photo.png" alt="both" width="60" height="10" loading="lazy" decoding="async">',
    '<img src="/img/photo.png" alt="width only" width="90" height="60" loading="lazy" decoding="async">',
    '<img src="/img/photo.png" alt="height only" height="40" width="60" loading="lazy" decoding="async">',
    '<img src="/img/photo.png" alt="a percentage" width="50%" loading="lazy" decoding="async">',
    '<img src="/img/shot%402x.png" alt="sharp" width="30" height="20" loading="lazy" decoding="async">',
    '<img src="/img/photo.png" alt="eager" loading="eager" decoding="sync" width="30" height="20">',
    '<img src="https://example.com/remote.png" alt="remote" loading="lazy" decoding="async">',
    '<img src="/img/box.svg" alt="box" width="48" height="32" loading="lazy" decoding="async">',
    '<img src="/img/photo.jpg" alt="Markdown" width="30" height="20" loading="lazy" decoding="async">',
  ]);
});

test('an image in a snippet from another folder is read from where the snippet is', () => {
  assert.deepEqual(images(build, 'guides/setup/index.html'), [
    '<img src="/shared/diagram.svg" alt="A diagram" title="How the parts fit" width="300" height="150" loading="lazy" decoding="async">',
  ]);
  // An MDX snippet's <img>, with its height written by hand: the badge's viewBox is 64 by 16.
  assert.deepEqual(images(build, 'guides/badge/index.html'), [
    '<img src="/shared/badge.svg" alt="Badge" height="32" width="128" loading="lazy" decoding="async">',
  ]);
});

test('the Markdown copies keep images as written', async () => {
  // The home page's copy is its source with full addresses, and nothing more.
  const source = (await readFile(join(FIXTURE, 'index.md'), 'utf8')).replace(/^---\n[^]*?\n---\n\n/, '');
  const full = source.replace(/(\]\(|\]: |src=")(?:\.?\/)?img\//g, '$1https://example.com/img/').replaceAll('@', '%40');
  assert.equal(fileOf(build, 'index.md'), `# Images\n\n${full}`);
  assert.match(fileOf(build, 'written.md'), /<img src="https:\/\/example\.com\/img\/photo\.png" alt="width only" width="90">\n/);
  assert.match(fileOf(build, 'written.md'), /<img src="https:\/\/example\.com\/img\/photo\.png" alt="eager" loading="eager" decoding="sync">\n/);
  assert.doesNotMatch(fileOf(build, 'written.md') + fileOf(build, 'guides/badge.md'), /loading="lazy"|width="128"|height="60"/);
});

test('a broken image is one warning, at the first place it is shown; a file that only isn’t an image is none', async () => {
  const photo = fixture('img/photo.jpg');
  // A JPEG whose frame header is past 512 KB: its size isn't looked for that far, and that is no problem.
  const segment = new Uint8Array(4 + 65_533);
  segment.set([0xff, 0xe2, 0xff, 0xff]);
  const deep = (count: number) => new Uint8Array([...photo.subarray(0, 2), ...Array.from({ length: count }, () => [...segment]).flat(), ...photo.subarray(2)]);
  const dir = await site({
    'broken.png': 'not a picture',
    'empty.svg': '',
    'notes.bin': 'some bytes',
    'deep.jpg': deep(3),
    'deeper.jpg': deep(9),
    'a.md': '# A\n\n![broken](broken.png)\n\n![broken again](broken.png)\n\n![empty](empty.svg) ![notes](notes.bin)\n',
    'b.md': '# B\n\n![broken](broken.png)\n\n![deep](deep.jpg) ![deeper](deeper.jpg)\n',
  });
  const built = await buildSite(dir);
  assert.deepEqual(built.warnings, [
    "a.md:3 shows broken.png, which can't be read as a PNG image, so its width and height are left out.",
    "a.md:7 shows empty.svg, which can't be read as an SVG image, so its width and height are left out.",
  ]);
  assert.match(fileOf(built, 'a/index.html'), /<img src="\/broken\.png" alt="broken" loading="lazy" decoding="async">/);
  assert.match(fileOf(built, 'b/index.html'), /<img src="\/deep\.jpg" alt="deep" width="30" height="20" loading="lazy" decoding="async">/);
  assert.match(fileOf(built, 'b/index.html'), /<img src="\/deeper\.jpg" alt="deeper" loading="lazy" decoding="async">/);
});

test('an image file is read a step at a time, at most 512 KB of it, and once a build', async () => {
  const big = new Uint8Array(3 * 1024 * 1024);
  big.set(fixture('img/photo.png'));
  const dir = await site({ 'big.png': big, 'small.gif': fixture('img/loop.gif'), 'nothing.png': new Uint8Array(1024 * 1024) });
  const reads: string[] = [];
  class Recorder extends DataFiles {
    override readStart(file: string, maxBytes: number) {
      reads.push(`${file} ${maxBytes}`);
      return super.readStart(file, maxBytes);
    }
  }
  const files = new Recorder(dir);
  const urls = siteUrls({ title: 'T', description: '', links: [], credit: true, lastUpdated: false, pageHistory: false, pageActions: true, codeCopy: true, imageZoom: true, openapi: [] });
  const targets: LinkTargets = { byFile: new Map(), byPath: new Map(), assets: new Set(['big.png', 'small.gif', 'nothing.png']), urls };
  const renderer = new MarkdownRenderer();
  try {
    const body = '# Page\n\n![a](big.png) ![b](big.png) ![c](small.gif) ![d](nothing.png)\n';
    const out = await renderer.render(parsePage('index.md', body) as Page, targets, () => {}, { files });
    assert.match(out.html, /<img src="\/big\.png" alt="a" width="30" height="20"/);
    assert.match(out.html, /<img src="\/big\.png" alt="b" width="30" height="20"/);
    assert.match(out.html, /<img src="\/nothing\.png" alt="d" loading="lazy" decoding="async">/);
    // A file of zeros has no size in its first 512 KB; it isn't read further, and isn't a warning.
    assert.deepEqual(reads, ['big.png 4096', 'small.gif 4096', 'nothing.png 4096', 'nothing.png 65536', 'nothing.png 524288']);
  } finally {
    await renderer.dispose();
  }
});

test('"imageZoom" is on unless the settings turn it off, and must be true or false', async () => {
  assert.equal((await loadConfig(await site({}))).imageZoom, true);
  assert.equal((await loadConfig(await site({ 'plainnib.json': '{ "imageZoom": false }' }))).imageZoom, false);
  await assert.rejects(loadConfig(await site({ 'plainnib.json': '{ "imageZoom": "no" }' })), /"imageZoom" must be true or false/);
});

test(
  'with "imageZoom": false, each page tells the browser script so',
  async () => {
    const off = await buildSite(await site({ 'plainnib.json': '{ "imageZoom": false }', 'index.md': '# Home\n' }));
    const html = (built: SiteBuild) => /<html [^>]*>/.exec(fileOf(built, 'index.html'))?.[0] ?? '';
    assert.match(html(off), /data-image-zoom="off"/);
    assert.doesNotMatch(html(build), /data-image-zoom/);
  },
);

// The browser script's zoom, taken from assets/app.js as written and run against a small stand-in
// for the page. The stand-in's buttons act as Firefox's do: Space presses the focused button as
// the key comes up, wherever it went down, and Enter as it goes down unless the page stopped it.

interface KeyEvent {
  key?: string;
  target: FakeElement;
  defaultPrevented: boolean;
  preventDefault(): void;
}

/** The few parts of an element the zoom uses. */
class FakeElement {
  [property: string]: unknown;
  parent?: FakeElement;
  readonly children: FakeElement[] = [];
  readonly attributes = new Map<string, string>();
  readonly listeners = new Map<string, ((event: KeyEvent) => void)[]>();
  readonly classList = { contains: () => false };
  readonly tagName: string;
  readonly page: FakePage;
  open = false;
  constructor(tagName: string, page: FakePage) {
    this.tagName = tagName;
    this.page = page;
  }
  addEventListener(type: string, listener: (event: KeyEvent) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }
  /** Sends an event to this element, then to each one around it. */
  fire(type: string, key?: string): KeyEvent {
    const event: KeyEvent = { key, target: this, defaultPrevented: false, preventDefault: () => (event.defaultPrevented = true) };
    for (let at: FakeElement | undefined = this; at; at = at.parent) for (const listener of at.listeners.get(type) ?? []) listener(event);
    return event;
  }
  append(...children: FakeElement[]) {
    for (const child of children) child.parent = this;
    this.children.push(...children);
  }
  setAttribute(name: string, value: string) {
    this.attributes.set(name, value);
  }
  hasAttribute(name: string) {
    return this.attributes.has(name);
  }
  removeAttribute(name: string) {
    this.attributes.delete(name);
  }
  toggleAttribute(name: string, on: boolean) {
    if (on) this.attributes.set(name, '');
    else this.attributes.delete(name);
  }
  closest(tags: string): FakeElement | null {
    for (let at: FakeElement | undefined = this; at; at = at.parent) if (tags.split(', ').includes(at.tagName)) return at;
    return null;
  }
  querySelector(tag: string): FakeElement | null {
    for (const child of this.children) {
      const found = child.tagName === tag ? child : child.querySelector(tag);
      if (found) return found;
    }
    return null;
  }
  getBoundingClientRect() {
    return { width: 300, height: 150 };
  }
  showModal() {
    this.open = true;
    this.page.focus(this.querySelector('button'));
  }
  close() {
    this.open = false;
    this.fire('close');
  }
}

class FakePage {
  readonly body = new FakeElement('body', this);
  readonly image = new FakeElement('img', this);
  readonly elsewhere = new FakeElement('a', this);
  focused: FakeElement | null = null;
  constructor() {
    Object.assign(this.image, { src: '/big.png', alt: 'A diagram', title: '', complete: true, naturalWidth: 1200, naturalHeight: 600 });
    const root = { dataset: {} };
    const document = {
      documentElement: root,
      body: this.body,
      querySelectorAll: () => [this.image],
      createElement: (tag: string) => new FakeElement(tag, this),
    };
    class ResizeObserver {
      observe() {}
    }
    const source = readFileSync(new URL('../assets/app.js', import.meta.url), 'utf8');
    const start = source.indexOf('\nfunction setupZoom(');
    assert.notEqual(start, -1, 'app.js has a function setupZoom');
    // A function at the top level of app.js ends at the first line that is only "}".
    const setupZoom = source.slice(start, source.indexOf('\n}\n', start) + 2);
    // The page's words, in English here.
    const t = (key: string) => ({ 'zoom.close': 'Close', 'zoom.image': 'Image' })[key] ?? key;
    new Function('root', 'document', 'ResizeObserver', 'Element', 't', `${setupZoom}\nsetupZoom();`)(root, document, ResizeObserver, FakeElement, t);
    // Loaded, it is shown smaller than it is, so it can be zoomed.
    this.image.fire('load');
  }
  get dialog(): FakeElement | undefined {
    return this.body.children[0];
  }
  focus(element: FakeElement | null) {
    if (this.focused !== element) this.focused?.fire('blur');
    this.focused = element;
  }
  keyDown(key: string): KeyEvent | undefined {
    const target = this.focused;
    const event = target?.fire('keydown', key);
    if (target?.tagName === 'button' && key === 'Enter' && !event?.defaultPrevented) target.fire('click');
    return event;
  }
  keyUp(key: string): KeyEvent | undefined {
    const target = this.focused;
    const event = target?.fire('keyup', key);
    if (target?.tagName === 'button' && key === ' ') target.fire('click');
    return event;
  }
  press(key: string) {
    this.keyDown(key);
    this.keyUp(key);
  }
}

test('a zoomable image opens with Enter or Space, and the same key press never closes it again', () => {
  const page = new FakePage();
  assert.equal(page.image.tabIndex, 0);
  assert.equal(page.image.attributes.get('role'), 'button');

  // Space opens it, and the key coming up doesn't press the close button.
  page.focus(page.image);
  assert.equal(page.keyDown(' ')?.defaultPrevented, true, 'Space going down does not scroll the page');
  page.keyUp(' ');
  const dialog = page.dialog;
  assert.ok(dialog, 'Space opens it');
  assert.equal(dialog.open, true, 'and it stays open');
  assert.equal(page.focused, dialog.querySelector('button'), 'the close button has the focus');
  assert.equal(dialog.querySelector('img')?.src, '/big.png');
  // Space on the close button closes it, as on any button.
  page.press(' ');
  assert.equal(dialog.open, false);

  // Enter opens it as the key goes down; the key coming up does nothing more.
  page.focus(page.image);
  page.press('Enter');
  assert.equal(dialog.open, true, 'Enter opens it, and it stays open');
  page.press('Enter');
  assert.equal(dialog.open, false, 'Enter on the close button closes it');

  // Space that went down on the image and came up elsewhere opens nothing.
  page.focus(page.image);
  page.keyDown(' ');
  page.focus(page.elsewhere);
  page.keyUp(' ');
  page.focus(page.image);
  page.keyUp(' ');
  assert.equal(dialog.open, false);
  // Other keys do nothing.
  page.press('a');
  assert.equal(dialog.open, false);
});
