import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { buildSite, writeSite, type SiteBuild } from '../src/build.ts';
import { loadConfig } from '../src/config.ts';
import { openSource } from '../src/mcp/source.ts';

/*
 * Generated preview pictures without Takumi: the setting, finding the package, the tags and the
 * pictures' names, and a build drawn by a stand-in for Takumi. The tests that draw with Takumi
 * itself are in test/extras/, run by `npm run test:extras`.
 */

const CLI = new URL('../src/cli/main.ts', import.meta.url).pathname;
let scratch: string;
before(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'plainnib-social-images-'));
});
after(() => rm(scratch, { recursive: true, force: true }));

let count = 0;
/** A new folder holding these files. */
async function folder(files: Record<string, string>): Promise<string> {
  const dir = join(scratch, `site-${++count}`);
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), content);
  }
  return dir;
}

/**
 * A package that answers as Takumi does, for the parts plainnib uses. Its fonts are files
 * starting `FONT:`, then the characters they draw; its own font draws Latin-1 and a few marks. Its
 * pictures are a PNG's first bytes, holding the size, then the HTML drawn, so tests can read both.
 * A picture whose bytes start `BAD` can't be drawn. It counts how many pictures it draws at once.
 * The site's folder is its project, with a package.json, so the package is found there.
 */
const STAND_IN = {
  'package.json': '{"private": true}',
  'node_modules/takumi-js/package.json': JSON.stringify({
    name: 'takumi-js',
    version: '2.22.1',
    exports: { '.': { import: './index.mjs' }, './node': { require: './node.cjs', import: { types: './node.d.ts', default: './node.mjs' } } },
  }),
  'node_modules/takumi-js/index.mjs': 'export {};\n',
  'node_modules/takumi-js/node.mjs': `
const own = (c) => c <= '\\u00ff' || '…“”‘’–—€'.includes(c);
const drawing = (globalThis.standInTakumi ??= { now: 0, most: 0 });
export class Renderer {
  fonts = '';
  async registerFont({ data }) {
    const text = Buffer.from(data).toString('utf8');
    if (!text.startsWith('FONT:')) throw new Error('the data is not a font.');
    this.fonts += text.slice(5);
    return [];
  }
  async prepare(html, options = {}) {
    const text = html.replace(/<[^>]*>/g, '');
    const missing = [...new Set(text)].filter((c) => !own(c) && !this.fonts.includes(c));
    if (missing.length > 0) await options.loadFallbackFonts?.(missing);
    return {};
  }
  async render(html, options = {}) {
    for (const image of options.images ?? []) {
      if (Buffer.from(image.data).toString().startsWith('BAD')) throw new Error('the image format is not supported');
    }
    drawing.now++;
    drawing.most = Math.max(drawing.most, drawing.now);
    await new Promise((done) => setTimeout(done, 2));
    drawing.now--;
    const header = Buffer.alloc(24);
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(header);
    header.writeUInt32BE(13, 8);
    header.write('IHDR', 12);
    header.writeUInt32BE(options.width ?? 0, 16);
    header.writeUInt32BE(options.height ?? 0, 20);
    return Buffer.concat([header, Buffer.from(JSON.stringify({ lang: options.lang, images: (options.images ?? []).map((i) => i.src) }) + '\\n' + html)]);
  }
}
`,
};

/** The size a PNG's header gives. */
function pngSize(bytes: Uint8Array): { width: number; height: number } {
  const data = Buffer.from(bytes);
  assert.deepEqual([...data.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10], 'a PNG');
  assert.equal(data.toString('latin1', 12, 16), 'IHDR');
  return { width: data.readUInt32BE(16), height: data.readUInt32BE(20) };
}

const text = (site: SiteBuild, path: string) => {
  const data = site.files.get(path)?.data;
  assert.ok(data !== undefined, `the build has ${path}`);
  return String(data);
};
/** The preview tags in a page's head, in order, as `name=content`. */
const tags = (site: SiteBuild, path: string) =>
  [...text(site, path).matchAll(/<meta (?:property|name)="((?:og|twitter):[^"]+)" content="([^"]*)">/g)].map((match) => `${match[1]}=${match[2]}`);
const pictureOf = (site: SiteBuild, path: string) => tags(site, path).find((tag) => tag.startsWith('og:image='))?.slice('og:image='.length);
const drawnFiles = (site: SiteBuild) => [...site.files.keys()].filter((path) => path.startsWith('_plainnib/og/')).sort();
/** Warnings other than the one an i18n site without interface strings gets. */
const ownWarnings = (site: SiteBuild) => site.warnings.filter((warning) => !warning.includes('"i18n" has no "text"'));

const SETTINGS = { title: 'Shop docs', description: 'All about the shop.', url: 'https://docs.example.com/shop/' };
const settings = (extra: object = {}) => JSON.stringify({ ...SETTINGS, socialImages: true, ...extra });

// ---- The setting and the package -----------------------------------------------------------------

test('"socialImages" is off by default, and takes true, false, or {"font": …} with a path or a list', async () => {
  const read = async (value: unknown) => (await loadConfig(await folder({ 'plainnib.json': JSON.stringify({ socialImages: value }) }))).socialImages;
  assert.equal((await loadConfig(await folder({ 'plainnib.json': '{}' }))).socialImages, undefined);
  assert.equal(await read(false), undefined);
  assert.deepEqual(await read(true), { fonts: [] });
  assert.deepEqual(await read({}), { fonts: [] });
  assert.deepEqual(await read({ font: ' fonts/NotoSans.ttf ' }), { fonts: ['fonts/NotoSans.ttf'] });
  assert.deepEqual(await read({ font: ['fonts/NotoSans.ttf', 'fonts/NotoSansJP.otf'] }), { fonts: ['fonts/NotoSans.ttf', 'fonts/NotoSansJP.otf'] });
  const fails = async (value: unknown, message: string) =>
    assert.rejects(loadConfig(await folder({ 'plainnib.json': JSON.stringify({ socialImages: value }) })), { message });
  await fails('yes', 'plainnib.json: "socialImages" must be true, or {"font": "fonts/NotoSansJP.ttf"}.');
  await fails({ fonts: 'a.ttf' }, 'plainnib.json: "socialImages" has "fonts", which isn\'t one of its settings: "font".');
  const path = 'plainnib.json: "socialImages.font" must be the path of a font file in the content folder, written relative to it, such as "fonts/NotoSansJP.ttf", or a list of them.';
  for (const font of [3, '', ['a.ttf', ' '], [true]]) await fails({ font }, path);
});

test('a missing or too old Takumi stops the build with a message naming the setting and the command', async () => {
  const dir = await folder({ 'package.json': '{}', 'plainnib.json': settings(), 'index.md': '# Home\n' });
  await assert.rejects(buildSite(dir), {
    message:
      `Drawing preview pictures needs the package takumi-js 2.22.0 or a newer 2.x, because plainnib.json has "socialImages": true, but it isn't installed: ` +
      `it was looked for from ${dir}, which holds the site's package.json, and beside plainnib. To install it, run this in ${dir}: npm i -D takumi-js@^2.22.1`,
  });
  const old = await folder({
    'package.json': '{}',
    'plainnib.json': settings({ socialImages: { font: 'fonts/a.ttf' } }),
    'index.md': '# Home\n',
    'node_modules/takumi-js/package.json': '{"name": "takumi-js", "version": "2.21.3"}',
  });
  await assert.rejects(buildSite(old), {
    message: `Drawing preview pictures needs the package takumi-js 2.22.0 or a newer 2.x, because plainnib.json has "socialImages": {"font": …}, but the one found is 2.21.3, in ${join(old, 'node_modules', 'takumi-js')}. To update it, run this in ${old}: npm i -D takumi-js@^2.22.1`,
  });
  // A package without takumi-js/node may be damaged.
  const damaged = await folder({
    'package.json': '{}',
    'plainnib.json': settings(),
    'index.md': '# Home\n',
    'node_modules/takumi-js/package.json': '{"name": "takumi-js", "version": "2.22.1", "exports": {".": "./index.mjs"}}',
    'node_modules/takumi-js/index.mjs': 'export {};\n',
  });
  await assert.rejects(buildSite(damaged), {
    message: `takumi-js 2.22.1 in ${join(damaged, 'node_modules', 'takumi-js')} has no takumi-js/node to load, so it may be damaged. Install it again, or another version.`,
  });
});

test('without "url", a warning says why, no pictures are made, and Takumi is never looked for', async () => {
  const dir = await folder({
    'plainnib.json': JSON.stringify({ title: 'Docs', socialImages: true, image: 'site.png' }),
    'index.md': '# Home\n',
    'site.png': 'png',
    // Too old, so a build that looked would stop.
    'package.json': '{}',
    'node_modules/takumi-js/package.json': '{"name": "takumi-js", "version": "1.0.0"}',
  });
  const site = await buildSite(dir);
  assert.deepEqual(site.warnings, [
    'plainnib.json has "socialImages", but link previews need full addresses for their pictures, so no pictures were made. Add "url", where the site will live, such as "https://example.com/docs/".',
  ]);
  assert.deepEqual(drawnFiles(site), []);
  assert.equal(pictureOf(site, 'index.html'), undefined);
});

// ---- A build drawn by a stand-in for Takumi ----------------------------------------------------------

const PETS_API = `openapi: 3.1.0
info: { title: Pets API, version: '1' }
paths:
  /pets:
    get:
      operationId: listPets
      tags: [pets]
      responses: { '200': { description: OK } }
`;

/** A stand-in font with the letters of Latin Extended-A and -B, and Latin Extended Additional, which Vietnamese uses. */
const range = (from: number, to: number) => String.fromCodePoint(...Array.from({ length: to - from }, (_, i) => from + i));
const LATIN_FONT = `FONT:${range(0x100, 0x250)}${range(0x1e00, 0x1f00)}`;

const SITE_FILES = {
  ...STAND_IN,
  'plainnib.json': settings({
    socialImages: { font: 'fonts/latin.ttf' },
    image: 'img/site.png',
    logo: 'img/logo.png',
    theme: { accent: { light: '#0b6bcb', dark: '#58a6ff' } },
    i18n: { defaultLanguage: 'en', languages: ['en', 'vi'] },
    openapi: [{ file: 'api/pets.yaml', folder: 'reference/api' }],
  }),
  'fonts/latin.ttf': LATIN_FONT,
  'img/site.png': 'png',
  'img/logo.png': 'a logo',
  'img/own.png': 'png',
  'index.md': '---\ntitle: Shop docs\n---\n\nHome.\n',
  'index.vi.md': '---\ntitle: Tài liệu\ndescription: Mọi điều về cửa hàng.\n---\n\nTrang chủ.\n',
  'guides/index.md': '---\ntitle: Guides\ndescription: How to run the shop.\n---\n\nAll guides.\n',
  'guides/setup.md': '---\ntitle: Set up "the shop" <now>\ndescription: Install it & go.\n---\n\nText.\n',
  'guides/setup.vi.md': '---\ntitle: Cài đặt\ndescription: Cài và chạy.\n---\n\nChữ.\n',
  'guides/plain.md': '# Plain\n\nNo description of its own.\n',
  'guides/own.md': '---\ntitle: Own picture\nimage: ../img/own.png\n---\n\nText.\n',
  'frameworks/[framework]/_meta.json': '{"staticParams": [{"framework": "next"}, {"framework": "astro"}]}',
  'frameworks/[framework]/install.md': '# Install\n\nFor each framework.\n',
  'api/pets.yaml': PETS_API,
};

test('each page without an image of its own points at its own picture, named after its address, with its size and alt text', async () => {
  const site = await buildSite(await folder(SITE_FILES));
  assert.deepEqual(ownWarnings(site), []);
  assert.deepEqual(drawnFiles(site), [
    '_plainnib/og/frameworks/astro/install.png',
    '_plainnib/og/frameworks/next/install.png',
    '_plainnib/og/guides.png',
    '_plainnib/og/guides/plain.png',
    '_plainnib/og/guides/setup.png',
    '_plainnib/og/index.png',
    '_plainnib/og/reference/api.png',
    '_plainnib/og/reference/api/pets.png',
    '_plainnib/og/vi.png',
    '_plainnib/og/vi/guides/setup.png',
  ]);
  assert.deepEqual(tags(site, 'guides/setup/index.html'), [
    'og:title=Set up &quot;the shop&quot; &lt;now&gt;',
    'og:description=Install it &amp; go.',
    'og:url=https://docs.example.com/shop/guides/setup/',
    'og:site_name=Shop docs',
    'og:type=website',
    'og:image=https://docs.example.com/shop/_plainnib/og/guides/setup.png',
    'og:image:width=1200',
    'og:image:height=630',
    'og:image:alt=Set up &quot;the shop&quot; &lt;now&gt; | Shop docs',
    'twitter:card=summary_large_image',
    'twitter:title=Set up &quot;the shop&quot; &lt;now&gt;',
    'twitter:description=Install it &amp; go.',
    'twitter:image=https://docs.example.com/shop/_plainnib/og/guides/setup.png',
    'twitter:image:alt=Set up &quot;the shop&quot; &lt;now&gt; | Shop docs',
  ]);
  // The home page's picture is named as its Markdown copy is; a folder's own page takes the folder's name.
  assert.equal(pictureOf(site, 'index.html'), 'https://docs.example.com/shop/_plainnib/og/index.png');
  assert.ok(tags(site, 'index.html').includes('og:image:alt=Shop docs'));
  assert.equal(pictureOf(site, 'guides/index.html'), 'https://docs.example.com/shop/_plainnib/og/guides.png');
  // A translation has its own; a page shown untranslated has its original's.
  assert.equal(pictureOf(site, 'vi/guides/setup/index.html'), 'https://docs.example.com/shop/_plainnib/og/vi/guides/setup.png');
  assert.equal(pictureOf(site, 'vi/index.html'), 'https://docs.example.com/shop/_plainnib/og/vi.png');
  assert.equal(pictureOf(site, 'vi/guides/plain/index.html'), 'https://docs.example.com/shop/_plainnib/og/guides/plain.png');
  assert.ok(tags(site, 'vi/guides/plain/index.html').includes('og:image:alt=Plain | Shop docs'));
  // Each variant has its own, and an API page too.
  assert.equal(pictureOf(site, 'frameworks/astro/install/index.html'), 'https://docs.example.com/shop/_plainnib/og/frameworks/astro/install.png');
  assert.equal(pictureOf(site, 'reference/api/pets/index.html'), 'https://docs.example.com/shop/_plainnib/og/reference/api/pets.png');
  // A page with an image of its own keeps it, without the drawn picture's details, in each language.
  for (const path of ['guides/own/index.html', 'vi/guides/own/index.html']) {
    assert.equal(pictureOf(site, path), 'https://docs.example.com/shop/img/own.png');
    assert.ok(!tags(site, path).some((tag) => tag.startsWith('og:image:') || tag.startsWith('twitter:image:')));
  }
  // Pictures are made when the site is written, not held by the build.
  assert.equal(site.files.get('_plainnib/og/index.png')?.data, undefined);
  // The font is for the pictures, not part of the site.
  assert.equal(site.files.has('fonts/latin.ttf'), false);
});

test('a page at index, from index/index.md, has a picture of its own, apart from the home page\'s', async () => {
  const site = await buildSite(
    await folder({ ...STAND_IN, 'plainnib.json': settings(), 'index.md': '# Home\n', 'index/index.md': '# Index\n', 'guides/index/index.md': '# Guides index\n' }),
  );
  assert.deepEqual(drawnFiles(site), ['_plainnib/og/guides/index/index.png', '_plainnib/og/index.png', '_plainnib/og/index/index.png']);
  assert.equal(pictureOf(site, 'index.html'), 'https://docs.example.com/shop/_plainnib/og/index.png');
  assert.equal(pictureOf(site, 'index/index.html'), 'https://docs.example.com/shop/_plainnib/og/index/index.png');
  assert.equal(pictureOf(site, 'guides/index/index.html'), 'https://docs.example.com/shop/_plainnib/og/guides/index/index.png');
});

test('the pictures are written as PNGs of 1200 × 630, each with its page\'s words, language, logo and accent colour, a few at a time', async () => {
  const site = await buildSite(await folder(SITE_FILES));
  const out = join(scratch, `dist-${++count}`);
  const drawing = ((globalThis as { standInTakumi?: { now: number; most: number } }).standInTakumi ??= { now: 0, most: 0 });
  drawing.most = 0;
  await writeSite(site, out);
  assert.ok(drawing.most > 1 && drawing.most <= 8, `drew ${drawing.most} at once`);
  const read = async (path: string) => {
    const bytes = await readFile(join(out, ...path.split('/')));
    assert.deepEqual(pngSize(bytes), { width: 1200, height: 630 });
    const [details = '', html = ''] = bytes.subarray(24).toString('utf8').split('\n');
    return { ...(JSON.parse(details) as { lang: string; images: string[] }), html };
  };
  const setup = await read('_plainnib/og/guides/setup.png');
  assert.equal(setup.lang, 'en');
  assert.deepEqual(setup.images, ['plainnib-logo']);
  assert.match(setup.html, /<img src="plainnib-logo"/);
  assert.match(setup.html, />Shop docs<\/div>/);
  assert.match(setup.html, />Set up &quot;the shop&quot; &lt;now&gt;<\/div>/);
  assert.match(setup.html, />Install it &amp; go\.<\/div>/);
  assert.match(setup.html, /border-top:16px solid #0b6bcb/);
  const vi = await read('_plainnib/og/vi/guides/setup.png');
  assert.equal(vi.lang, 'vi');
  assert.match(vi.html, /<div lang="vi"/);
  assert.match(vi.html, />Cài đặt<\/div>.*>Cài và chạy\.<\/div>/);
  // A page without a description of its own shows the site's; the home page shows the site's title once.
  assert.match((await read('_plainnib/og/guides/plain.png')).html, />Plain<\/div>.*>All about the shop\.<\/div>/);
  const home = (await read('_plainnib/og/index.png')).html;
  assert.equal(home.match(/>Shop docs</g)?.length, 1);
  // A variant's picture names its value.
  assert.match((await read('_plainnib/og/frameworks/astro/install.png')).html, />Install \(Astro\)<\/div>/);
});

test('a long title or description is cut at a word, with "…", before Takumi gets it', async () => {
  const words = (n: number) => Array.from({ length: n }, (_, i) => `word${i}`).join(' ');
  const dir = await folder({ ...STAND_IN, 'plainnib.json': settings(), 'index.md': `---\ntitle: ${words(100)}\ndescription: ${words(150)}\n---\n\nText.\n` });
  const site = await buildSite(dir);
  const out = join(scratch, `dist-${++count}`);
  await writeSite(site, out);
  const html = (await readFile(join(out, '_plainnib', 'og', 'index.png'))).subarray(24).toString('utf8');
  const title = />(word0 [^<]*)<\/div>/.exec(html)?.[1] ?? '';
  assert.ok(title.length <= 200 && title.endsWith('…') && / word\d+…$/.test(title), title);
  assert.ok(html.includes('line-clamp:3;overflow:hidden;text-overflow:ellipsis'));
});

test('dev makes no pictures and never looks for Takumi; its pages keep the other pictures', async () => {
  const dir = await folder({
    'plainnib.json': settings({ image: 'site.png', socialImages: { font: 'fonts/a.ttf' } }),
    'index.md': '# Home\n',
    'site.png': 'png',
    'fonts/a.ttf': 'FONT:',
    'package.json': '{}',
    'node_modules/takumi-js/package.json': '{"name": "takumi-js", "version": "1.0.0"}',
  });
  const site = await buildSite(dir, { dev: true });
  assert.deepEqual(site.warnings, []);
  assert.deepEqual(drawnFiles(site), []);
  assert.equal(pictureOf(site, 'index.html'), 'https://docs.example.com/shop/site.png');
  // The fonts are left out of the site in dev too.
  assert.equal(site.files.has('fonts/a.ttf'), false);
});

test('check uses Takumi only when it is installed, for its warnings about fonts, and the MCP server never looks for it', async () => {
  const page = { 'index.md': '# Café 日本\n' };
  const boxes = `index.md: the preview picture of / has characters that no font draws, so they show as boxes: "日本". Add a font file that has them to "socialImages" in plainnib.json, such as {"font": "fonts/NotoSans.ttf"}.`;
  // Without Takumi, or with one too old, `check` and the server go on, quietly, while `build` stops.
  const none = await folder({ ...page, 'package.json': '{}', 'plainnib.json': settings() });
  const old = await folder({ ...page, 'package.json': '{}', 'plainnib.json': settings(), 'node_modules/takumi-js/package.json': '{"name": "takumi-js", "version": "1.0.0"}' });
  for (const dir of [none, old]) {
    await assert.rejects(buildSite(dir), /Drawing preview pictures needs the package takumi-js/);
    const checked = await buildSite(dir, { pictures: 'check' });
    assert.deepEqual(checked.warnings, []);
    assert.deepEqual(drawnFiles(checked), []);
    const source = await openSource(dir);
    assert.equal((await source.load()).site.pages.length, 1);
  }
  // With it, `check` warns as `build` does, and draws nothing until the site is written, which `check` never does.
  const installed = await folder({ ...STAND_IN, ...page, 'plainnib.json': settings() });
  const checked = await buildSite(installed, { pictures: 'check' });
  assert.deepEqual(checked.warnings, [boxes]);
  assert.deepEqual((await buildSite(installed)).warnings, [boxes]);
  // `skip` never looks, even with it installed.
  const skipped = await buildSite(installed, { pictures: 'skip' });
  assert.deepEqual([skipped.warnings, drawnFiles(skipped)], [[], []]);
  // The "url" warning is the build's own, so `check` gives it without Takumi.
  const noUrl = await folder({ ...page, 'package.json': '{}', 'plainnib.json': JSON.stringify({ title: 'Docs', socialImages: true }) });
  assert.match((await buildSite(noUrl, { pictures: 'check' })).warnings.join('\n'), /"socialImages", but link previews need full addresses/);
});

test('without Takumi, the check and mcp commands work, and only build stops', async () => {
  const dir = await folder({ 'index.md': '# Home\n', 'package.json': '{}', 'plainnib.json': settings() });
  const run = (args: string[]) =>
    new Promise<{ code: number; output: string }>((done) => {
      const child = execFile(process.execPath, [CLI, ...args], (error, stdout, stderr) => done({ code: error ? Number(error.code ?? 1) : 0, output: stdout + stderr }));
      // The MCP server stops when its input ends.
      child.stdin?.end();
    });
  const check = await run(['check', dir]);
  assert.equal(check.code, 0, check.output);
  assert.match(check.output, /1 page: 0 warnings/);
  const mcp = await run(['mcp', dir]);
  assert.equal(mcp.code, 0, mcp.output);
  assert.match(mcp.output, /plainnib MCP server: 1 pages from /);
  const build = await run(['build', dir, '--out', join(scratch, `dist-${++count}`)]);
  assert.equal(build.code, 1);
  assert.match(build.output, /error: Drawing preview pictures needs the package takumi-js 2\.22\.0 or a newer 2\.x/);
});

test('characters no font draws give one warning for each page that has them, and one for the site\'s title', async () => {
  const files = {
    ...STAND_IN,
    'index.md': '---\ntitle: Café “menu” – €5\n---\n\nText.\n',
    'vi.md': '---\ntitle: Hướng dẫn\ndescription: Cửa hàng.\n---\n\nText.\n',
    '[x]/_meta.json': '{"staticParams": [{"x": "a"}, {"x": "b"}]}',
    '[x]/page.md': '# Trang Đây\n\nText.\n',
  };
  const fix = 'Add a font file that has them to "socialImages" in plainnib.json, such as {"font": "fonts/NotoSans.ttf"}.';
  const boxes = 'has characters that no font draws, so they show as boxes';
  const site = await buildSite(await folder({ ...files, 'plainnib.json': settings({ title: 'Docs 日本' }) }));
  assert.deepEqual([...site.warnings].sort(), [
    `[x]/page.md: the preview picture of /a/page/ ${boxes}: "Đ". ${fix}`,
    `[x]/page.md: the preview picture of /b/page/ ${boxes}: "Đ". ${fix}`,
    `plainnib.json: the site's title has characters that no font draws in the preview pictures, so they show as boxes: "日本". ${fix}`,
    `vi.md: the preview picture of /vi/ ${boxes}: "ướẫử". ${fix}`,
  ]);
  // A font that has them quiets the warnings.
  const covered = await buildSite(
    await folder({ ...files, 'plainnib.json': settings({ title: 'Docs 日本', socialImages: { font: ['fonts/latin.ttf', 'fonts/ja.otf'] } }), 'fonts/latin.ttf': LATIN_FONT, 'fonts/ja.otf': 'FONT:日本' }),
  );
  assert.deepEqual(covered.warnings, []);
  // Many characters are listed in part.
  const many = await buildSite(await folder({ ...STAND_IN, 'plainnib.json': settings(), 'index.md': `# ${range(0x4e00, 0x4e14)}\n` }));
  assert.deepEqual(many.warnings, [`index.md: the preview picture of / ${boxes}: "${range(0x4e00, 0x4e0c)}" and 8 more. ${fix}`]);
});

test('a font outside the content folder, missing, or one Takumi can\'t read stops the build', async () => {
  const fails = async (font: unknown, message: string, files: Record<string, string> = {}) =>
    assert.rejects(buildSite(await folder({ ...STAND_IN, 'plainnib.json': settings({ socialImages: { font } }), 'index.md': '# Home\n', ...files })), { message });
  await fails('../fonts/a.ttf', 'plainnib.json: the font "../fonts/a.ttf" in "socialImages" points outside the content folder.');
  await fails('/fonts/a.ttf', 'plainnib.json: the font "/fonts/a.ttf" in "socialImages" is an absolute path. Write it relative to plainnib.json, inside the content folder.');
  await fails(['fonts/a.ttf', '.fonts/b.ttf'], 'plainnib.json: the font ".fonts/b.ttf" in "socialImages" goes through .fonts, and plainnib reads no file or folder whose name starts with "." or is node_modules, since the build leaves them out of the site.');
  await fails('https://example.com/a.ttf', 'plainnib.json: the font "https://example.com/a.ttf" in "socialImages" is a web address, and plainnib reads these files only from the content folder.');
  await fails('fonts/none.ttf', 'plainnib.json: the font in "socialImages" points to fonts/none.ttf, which isn\'t there.');
  await fails('fonts', 'plainnib.json: the font in "socialImages" points to fonts, which isn\'t a file.', { 'fonts/a.ttf': 'FONT:' });
  await fails('fonts/bad.ttf', 'plainnib.json: the font fonts/bad.ttf in "socialImages" can\'t be read by Takumi: the data is not a font.', { 'fonts/bad.ttf': 'nope' });
});

test('a logo Takumi can\'t draw, at a web address, or missing is left out of the pictures, with a note or a warning', async () => {
  const build = (logo: unknown, files: Record<string, string> = {}) => folder({ ...STAND_IN, 'plainnib.json': settings({ logo }), 'index.md': '# Home\n', ...files }).then((dir) => buildSite(dir));
  const unreadable = await build('img/logo.avif', { 'img/logo.avif': 'BAD bytes' });
  assert.deepEqual(unreadable.warnings, []);
  assert.deepEqual(unreadable.notes, [
    'plainnib.json: Takumi can\'t draw the logo img/logo.avif (the image format is not supported), so the preview pictures leave it out. A PNG, JPEG, WebP, GIF or SVG file works.',
  ]);
  const remote = await build('https://cdn.example.com/logo.png');
  assert.deepEqual(remote.notes, [
    'plainnib.json: the logo https://cdn.example.com/logo.png is a web address, so the preview pictures leave it out: they show a logo only from a file in the content folder.',
  ]);
  const missing = await build('img/none.png');
  assert.deepEqual(missing.warnings, ['plainnib.json: the logo img/none.png isn\'t a file in the content folder, so the preview pictures leave it out.']);
  for (const site of [unreadable, remote, missing]) {
    const out = join(scratch, `dist-${++count}`);
    await writeSite(site, out);
    assert.doesNotMatch((await readFile(join(out, '_plainnib', 'og', 'index.png'))).toString('utf8'), /<img/);
  }
  // The light logo is drawn, as the pictures are light, written from the site's top or not.
  const light = await build({ light: '/img/light.svg', dark: 'img/dark.svg' }, { 'img/light.svg': '<svg/>', 'img/dark.svg': 'BAD' });
  assert.deepEqual([...light.warnings, ...light.notes], []);
});

test('with "socialImages" off, nothing is drawn and the tags are as before', async () => {
  const dir = await folder({
    'plainnib.json': JSON.stringify({ ...SETTINGS, image: 'site.png' }),
    'index.md': '# Home\n',
    'site.png': 'png',
    'fonts/a.ttf': 'FONT:',
    // Too old, so a build that looked would stop.
    'package.json': '{}',
    'node_modules/takumi-js/package.json': '{"name": "takumi-js", "version": "1.0.0"}',
  });
  const site = await buildSite(dir);
  assert.deepEqual(drawnFiles(site), []);
  assert.ok(site.files.has('fonts/a.ttf'));
  assert.deepEqual(tags(site, 'index.html').filter((tag) => /^(og|twitter):image/.test(tag)), [
    'og:image=https://docs.example.com/shop/site.png',
    'twitter:image=https://docs.example.com/shop/site.png',
  ]);
});
