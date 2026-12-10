import assert from 'node:assert/strict';
import { copyFile, cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { buildSite, writeSite, type SiteBuild } from '../../src/build.ts';

/*
 * Preview pictures drawn by Takumi itself. The site is in test/extras/sites/social-images, whose
 * project is test/extras, the nearest folder above it with a package.json, so plainnib finds
 * Takumi as Node would from there: in test/extras/node_modules, installed by `npm install` in
 * test/extras. Run with `npm run test:extras`.
 *
 * Takumi's own font draws Latin text only. The Vietnamese and Japanese pictures are drawn again
 * with fonts that come with macOS, copied into a folder of the test's own and never into the
 * repository, as their licences don't allow sharing them; that test is skipped where they aren't.
 */

const SITE = new URL('./sites/social-images/', import.meta.url).pathname;
const PACKAGES = new URL('./node_modules/', import.meta.url).pathname;
/** Fonts on a Mac: San Francisco has the letters Vietnamese uses, Hiragino Sans has Japanese. */
const SYSTEM_FONTS = { 'fonts/SFNS.ttf': '/System/Library/Fonts/SFNS.ttf', 'fonts/Hiragino.ttc': '/System/Library/Fonts/ヒラギノ角ゴシック W3.ttc' };
const fontsThere = Object.values(SYSTEM_FONTS).every((file) => existsSync(file));

let site: SiteBuild;
let tmp: string;
let out: string;

before(async () => {
  site = await buildSite(SITE);
  tmp = await mkdtemp(join(tmpdir(), 'plainnib-social-images-extras-'));
  out = join(tmp, 'out');
  await writeSite(site, out);
});
after(() => rm(tmp, { recursive: true, force: true }));

/** The width and height a PNG's header gives, after checking it is a whole PNG. */
function pngSize(bytes: Buffer): { width: number; height: number } {
  assert.deepEqual([...bytes.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10], 'starts as a PNG does');
  assert.equal(bytes.toString('latin1', 12, 16), 'IHDR');
  assert.equal(bytes.toString('latin1', bytes.length - 8, bytes.length - 4), 'IEND', 'ends as a PNG does');
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}
const picture = (folder: string, path: string) => readFile(join(folder, '_plainnib', 'og', ...path.split('/')));
const ownWarnings = (build: SiteBuild) => build.warnings.filter((warning) => !warning.includes('"i18n" has no "text"'));
const meta = (build: SiteBuild, path: string, name: string) =>
  new RegExp(`<meta property="${name}" content="([^"]*)">`).exec(String(build.files.get(path)?.data ?? ''))?.[1];

test('Takumi draws a 1200 × 630 PNG for each page in English, with the logo, and the tags point at it', async () => {
  for (const path of ['index.png', 'guides/setup.png', 'guides/long.png']) {
    const bytes = await picture(out, path);
    assert.deepEqual(pngSize(bytes), { width: 1200, height: 630 }, path);
    // A picture with text in it, not an empty one.
    assert.ok(bytes.length > 8_000, `${path} is ${bytes.length} bytes`);
  }
  assert.equal(meta(site, 'guides/setup/index.html', 'og:image'), 'https://docs.example.com/_plainnib/og/guides/setup.png');
  assert.equal(meta(site, 'guides/setup/index.html', 'og:image:width'), '1200');
  assert.equal(meta(site, 'guides/setup/index.html', 'og:image:alt'), 'Set up the shop &amp; take your first order | Preview test site');
  // The SVG logo is drawn: Takumi can't draw some kinds of picture, and the build says so when it can't.
  assert.deepEqual(site.notes.filter((note) => note.includes('logo')), []);
  // A page with its own picture keeps it, and none is drawn for it.
  assert.equal(meta(site, 'guides/own/index.html', 'og:image'), 'https://docs.example.com/logo.svg');
  assert.equal(existsSync(join(out, '_plainnib', 'og', 'guides', 'own.png')), false);
});

test('with only Takumi\'s font, the Vietnamese and Japanese pages each get a warning naming them', () => {
  const warnings = ownWarnings(site);
  assert.equal(warnings.length, 2, warnings.join('\n'));
  assert.match(warnings[0] ?? '', /^guides\/setup\.vi\.md: the preview picture of \/vi\/guides\/setup\/ has characters that no font draws, so they show as boxes: "[^"]*ư[^"]*"/);
  assert.match(warnings[1] ?? '', /^guides\/setup\.ja\.md: the preview picture of \/ja\/guides\/setup\/ has characters that no font draws, so they show as boxes: "ショップの設定と最初注文" and \d+ more\./);
  // Their pictures are still drawn, each its own.
  assert.equal(meta(site, 'vi/guides/setup/index.html', 'og:image'), 'https://docs.example.com/_plainnib/og/vi/guides/setup.png');
  assert.equal(meta(site, 'ja/guides/setup/index.html', 'og:image'), 'https://docs.example.com/_plainnib/og/ja/guides/setup.png');
  // A page shown untranslated points at its original's picture.
  assert.equal(meta(site, 'vi/guides/long/index.html', 'og:image'), 'https://docs.example.com/_plainnib/og/guides/long.png');
});

test('with fonts that have their letters, the Vietnamese and Japanese pictures draw without a warning', { skip: !fontsThere && 'the macOS fonts the test uses are not on this computer' }, async () => {
  const folder = join(tmp, 'with-fonts');
  await cp(SITE, folder, { recursive: true });
  // The copy is its own project, whose packages are the tests'.
  await writeFile(join(folder, 'package.json'), '{"private": true}\n');
  await symlink(PACKAGES, join(folder, 'node_modules'));
  await mkdir(join(folder, 'fonts'));
  for (const [to, from] of Object.entries(SYSTEM_FONTS)) await copyFile(from, join(folder, to));
  const settings = JSON.parse(await readFile(join(folder, 'plainnib.json'), 'utf8')) as Record<string, unknown>;
  await writeFile(join(folder, 'plainnib.json'), JSON.stringify({ ...settings, socialImages: { font: Object.keys(SYSTEM_FONTS) } }));
  const build = await buildSite(folder);
  assert.deepEqual(ownWarnings(build), []);
  // The fonts are for the pictures only, not part of the site.
  assert.ok(![...build.files.keys()].some((path) => path.startsWith('fonts/')));
  const written = join(tmp, 'with-fonts-out');
  await writeSite(build, written);
  for (const path of ['vi/guides/setup.png', 'ja/guides/setup.png', 'guides/setup.png']) {
    const bytes = await picture(written, path);
    assert.deepEqual(pngSize(bytes), { width: 1200, height: 630 }, path);
    // Drawn in another font than the boxes of the build without one.
    assert.notDeepEqual(bytes, await picture(out, path), path);
  }
});
