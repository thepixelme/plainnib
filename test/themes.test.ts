// Themes: the `theme` setting, theme.json, the sample themes in themes/, and `plainnib theme init`.

import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { after, test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { apiSiteFiles } from '../src/api/site.ts';
import { initTheme } from '../src/cli/theme-init.ts';
import { buildSite, type SiteBuild } from '../src/build.ts';
import { loadConfig } from '../src/config.ts';
import { contrast } from '../src/theme/colour.ts';
import { AIRY_COLOURS, loadTheme, mix, themeColourNotes } from '../src/theme/themes.ts';
import { ASSETS_DIR } from '../src/util.ts';

const THEMES = new URL('../themes/', import.meta.url).pathname;
const SAMPLES = ['mono', 'canvas', 'night'] as const;

const made: string[] = [];
after(async () => {
  for (const dir of made) await rm(dir, { recursive: true, force: true });
});

/** A site in a new folder, from file paths and their text. Objects are written as JSON. */
async function site(files: Record<string, string | object>): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'plainnib-themes-'));
  made.push(dir);
  const all = { 'index.md': '# Home\n\nWelcome.\n', 'guide.md': '# Guide\n\n## Steps\n\nText.\n', ...files };
  for (const [path, text] of Object.entries(all)) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), typeof text === 'string' ? text : JSON.stringify(text));
  }
  return dir;
}

const html = (build: SiteBuild, path = 'guide/index.html'): string => {
  const data = build.files.get(path)?.data;
  assert.ok(data !== undefined, `${path} was not built`);
  return String(data);
};
const headOf = (page: string) => page.slice(0, page.indexOf('</head>'));
/** The path to a sample theme's folder from a site's folder, as the setting names it. */
const sampleFrom = (dir: string, name: string) => relative(dir, join(THEMES, name)).split('\\').join('/');

test('without the setting, pages use Airy: Inter is served, preloaded and named, and <html> is unchanged', async () => {
  const build = await buildSite(await site({ 'plainnib.json': { title: 'Airy' } }));
  const page = html(build);
  assert.match(page, /<html lang="en" data-base="\/">/);
  assert.match(page, /<link rel="preload" href="\/_plainnib\/fonts\/inter\.woff2" as="font" type="font\/woff2" crossorigin>\n<link rel="stylesheet" href="\/_plainnib\/style\.css">/);
  assert.match(page, /@font-face\{font-family:"Inter";src:url\("\/_plainnib\/fonts\/inter\.woff2"\) format\("woff2"\);font-weight:100 900;font-style:normal;font-display:swap\}/);
  assert.match(page, /@font-face\{font-family:"Inter";src:url\("\/_plainnib\/fonts\/inter-italic\.woff2"\)[^}]*font-style:italic/);
  assert.match(page, /:root\{--font:"Inter", system-ui,/);
  assert.match(page, /<meta name="theme-color" content="#ffffff" media="\(prefers-color-scheme: light\)">\n<meta name="theme-color" content="#131313" media="\(prefers-color-scheme: dark\)">/);
  for (const file of ['inter.woff2', 'inter-italic.woff2', 'inter-OFL.txt']) {
    assert.equal(build.files.get(`_plainnib/fonts/${file}`)?.source, join(ASSETS_DIR, 'fonts', file));
  }
  assert.equal(build.warnings.length, 0, build.warnings.join('\n'));
});

test("Airy's colours in style.css are the ones the theme system knows, and they are easy to read", () => {
  const css = readFileSync(join(ASSETS_DIR, 'style.css'), 'utf8');
  const root = css.slice(css.indexOf(':root {'), css.indexOf('}', css.indexOf(':root {')));
  for (const [name, light] of Object.entries(AIRY_COLOURS.light)) {
    const dark = AIRY_COLOURS.dark[name as keyof typeof AIRY_COLOURS.dark];
    assert.ok(root.includes(`--${name}: light-dark(${light}, ${dark})`), `--${name} is light-dark(${light}, ${dark}) in style.css`);
  }
  for (const mode of ['light', 'dark'] as const) {
    const c = AIRY_COLOURS[mode];
    for (const [what, colour] of [['text', c.fg], ['muted text', c.muted], ['accent', c.accent]] as const) {
      assert.ok(contrast(colour, c.bg) >= 4.5, `${mode}: ${what} on the page`);
    }
    assert.ok(contrast(c.accent, mix(c.accent, c.bg, mode === 'light' ? 0.09 : 0.14)) >= 4.5, `${mode}: the accent on its pill`);
    assert.ok(contrast(c.bg, c.accent) >= 4.5, `${mode}: text on accent buttons`);
  }
});

test("Airy's dark greys are plain, with equal red, green and blue, so they suit any accent", () => {
  const { accent: _, ...greys } = AIRY_COLOURS.dark;
  for (const [name, colour] of Object.entries(greys)) assert.match(colour, /^#([\da-f]{2})\1\1$/, `--${name} is ${colour} in dark mode`);
});

test('"fonts": false serves no fonts and leaves the system fonts in place', async () => {
  const build = await buildSite(await site({ 'plainnib.json': { theme: { fonts: false } } }));
  const page = html(build);
  assert.doesNotMatch(page, /@font-face|rel="preload"|--font:/);
  assert.equal([...build.files.keys()].filter((path) => path.startsWith('_plainnib/fonts/')).length, 0);
});

test('each sample theme builds from its folder, with its colours, fonts and stylesheet, and no warnings', async () => {
  for (const name of SAMPLES) {
    const dir = await site({});
    await writeFile(join(dir, 'plainnib.json'), JSON.stringify({ title: name, theme: sampleFrom(dir, name), styles: ['site.css'] }));
    await writeFile(join(dir, 'site.css'), '');
    const build = await buildSite(dir);
    assert.deepEqual(build.warnings, [], `${name}: ${build.warnings.join('\n')}`);
    const page = html(build);
    assert.match(page, new RegExp(`<html lang="en" data-base="/" data-theme-name="${name}">`));
    const head = headOf(page);
    // plainnib's CSS, the theme's colours and fonts, the theme's stylesheet, then the site's own.
    const order = ['/_plainnib/style.css', '<style>@font-face', '/_plainnib/theme/theme.css', '/site.css'].map((part) => head.indexOf(part));
    assert.ok(order.every((at, i) => at > 0 && (i === 0 || at > (order[i - 1] ?? 0))), `${name}: the head's CSS is in order: ${order.join(', ')}`);
    const json = JSON.parse(readFileSync(join(THEMES, name, 'theme.json'), 'utf8'));
    assert.match(head, new RegExp(`--accent:light-dark\\(${json.colours.light.accent},${json.colours.dark.accent}\\)`));
    assert.equal(build.files.get('_plainnib/theme/theme.css')?.source, join(THEMES, name, 'theme.css'));
    // Every font the theme names is served, with its licence beside it.
    const fonts = Object.values(json.fonts as Record<string, unknown>).filter((font): font is { file: string; italic?: string } => typeof font === 'object');
    for (const font of fonts) {
      for (const file of [font.file, font.italic].filter((f): f is string => f !== undefined)) {
        assert.ok(build.files.has(`_plainnib/theme/${file}`), `${name}: ${file} is served`);
        assert.match(head, new RegExp(`url\\("/_plainnib/theme/${file.replace('.', '\\.')}"\\)`));
      }
    }
    assert.ok([...build.files.keys()].some((path) => /^_plainnib\/theme\/fonts\/[\w-]+-OFL\.txt$/.test(path)), `${name}: a font licence is served`);
    // Nothing else in the theme's folder is: not its package.json, README or LICENSE.
    assert.deepEqual([...build.files.keys()].filter((path) => path.startsWith('_plainnib/theme/') && !/\.(?:woff2|css)$|-OFL\.txt$/.test(path)), []);
  }
});

test('each sample theme is easy to read in both modes, and its package is ready to publish', () => {
  for (const name of SAMPLES) {
    const theme = loadTheme({ name: `./${name}`, fonts: true }, THEMES);
    assert.deepEqual(theme.warnings, []);
    assert.deepEqual(themeColourNotes(theme), []);
    const pkg = JSON.parse(readFileSync(join(THEMES, name, 'package.json'), 'utf8'));
    assert.equal(pkg.name, `@plainnib/theme-${name}`);
    assert.deepEqual(pkg.publishConfig, { access: 'public' });
    assert.ok(pkg.keywords.includes('plainnib-theme'));
    assert.equal(pkg.dependencies, undefined);
    assert.ok(existsSync(join(THEMES, name, 'README.md')) && existsSync(join(THEMES, name, 'LICENSE')));
  }
  // Night names "inter", which is plainnib's copy, not one of its own.
  const night = loadTheme({ name: './night', fonts: true }, THEMES);
  assert.equal(night.text?.file, '_plainnib/fonts/inter.woff2');
  assert.equal(night.files.get('_plainnib/fonts/inter.woff2'), join(ASSETS_DIR, 'fonts', 'inter.woff2'));
});

test('a short name finds @plainnib/theme-<name>, then plainnib-theme-<name>; a missing one says how to install it', async () => {
  const dir = await site({ 'plainnib.json': { theme: 'mono' }, 'package.json': { name: 'docs', private: true } });
  await cp(join(THEMES, 'mono'), join(dir, 'node_modules', '@plainnib', 'theme-mono'), { recursive: true });
  const mono = await buildSite(dir);
  assert.match(html(mono), /data-theme-name="mono"/);
  assert.ok(mono.files.has('_plainnib/theme/fonts/geist.woff2'));

  await rm(join(dir, 'node_modules', '@plainnib'), { recursive: true });
  await cp(join(THEMES, 'night'), join(dir, 'node_modules', 'plainnib-theme-mono'), { recursive: true });
  await writeFile(join(dir, 'node_modules', 'plainnib-theme-mono', 'package.json'), JSON.stringify({ name: 'plainnib-theme-mono', version: '1.0.0' }));
  assert.match(html(await buildSite(dir)), /data-theme-name="night"/);

  await writeFile(join(dir, 'plainnib.json'), JSON.stringify({ theme: 'sepia' }));
  await assert.rejects(buildSite(dir), /"theme" is "sepia", but none of @plainnib\/theme-sepia, plainnib-theme-sepia and sepia is installed\. To install it, [^]*npm i -D @plainnib\/theme-sepia/);
  // An unscoped package named in full is found as it is, after the two theme names.
  await cp(join(THEMES, 'canvas'), join(dir, 'node_modules', 'acme-docs-theme'), { recursive: true });
  await writeFile(join(dir, 'node_modules', 'acme-docs-theme', 'package.json'), JSON.stringify({ name: 'acme-docs-theme', version: '2.0.0' }));
  await writeFile(join(dir, 'plainnib.json'), JSON.stringify({ theme: 'acme-docs-theme' }));
  assert.match(html(await buildSite(dir)), /data-theme-name="canvas"/);
  await writeFile(join(dir, 'plainnib.json'), JSON.stringify({ theme: '@acme/docs-theme' }));
  await assert.rejects(buildSite(dir), /the package @acme\/docs-theme isn't installed[^]*npm i -D @acme\/docs-theme/);
  await writeFile(join(dir, 'plainnib.json'), JSON.stringify({ theme: './nowhere' }));
  await assert.rejects(buildSite(dir), /"theme" names the folder \.\/nowhere, which isn't there\. Make it with: npx plainnib theme init nowhere/);
  await writeFile(join(dir, 'plainnib.json'), JSON.stringify({ theme: '/etc' }));
  await assert.rejects(buildSite(dir), /"theme" must be "airy", a theme's short name/);
});

test('the setting is read as a name or an object; theme.accent applies on top of the theme', async () => {
  const dir = await site({ 'plainnib.json': { theme: { name: 'airy', accent: { light: '#b45309', dark: '#fbbf24' }, fonts: true } } });
  assert.deepEqual((await loadConfig(dir)).theme, { name: 'airy', fonts: true });
  const dir2 = await site({});
  await writeFile(join(dir2, 'plainnib.json'), JSON.stringify({ theme: { name: sampleFrom(dir2, 'night'), accent: { light: '#b45309', dark: '#fbbf24' } } }));
  const head = headOf(html(await buildSite(dir2)));
  const accent = head.indexOf('<style>:root{--accent:light-dark(#b45309,#fbbf24)');
  assert.ok(accent > head.indexOf('/_plainnib/theme/theme.css'), "theme.accent comes after the theme's stylesheet");
  for (const [setting, message] of [
    [3, /"theme" must be a theme's name, such as "mono", or an object/],
    [{ name: '' }, /"theme\.name" must be a theme's name/],
    [{ fonts: 'no' }, /"theme\.fonts" must be true or false/],
    [{ font: false }, /"theme" has "font", which isn't one of its settings: "name", "accent", "fonts"/],
  ] as const) {
    await writeFile(join(dir, 'plainnib.json'), JSON.stringify({ theme: setting }));
    await assert.rejects(loadConfig(dir), message);
  }
});

test('a theme folder in the content folder is never read as pages, whether or not the setting names it', async () => {
  const theme = { api: 1, name: 'Brand', colours: { light: { accent: '#9a3412' }, dark: { accent: '#fdba74' } }, styles: ['theme.css'] };
  const dir = await site({
    'plainnib.json': { theme: './brand' },
    'brand/theme.json': theme,
    'brand/theme.css': '.brand { letter-spacing: 0; }\n',
    'brand/README.md': '# Brand\n',
    'other/theme.json': theme,
    'other/README.md': '# Other\n',
  });
  const build = await buildSite(dir);
  assert.deepEqual(build.pages.map((page) => page.path).sort(), ['', 'guide']);
  assert.deepEqual([...build.files.keys()].filter((path) => /brand|other/.test(path)), []);
  const page = html(build);
  assert.match(page, /data-theme-name="brand"/);
  assert.match(page, /--accent:light-dark\(#9a3412,#fdba74\)/);
  // Without its own fonts, a theme keeps Airy's: Inter.
  assert.match(page, /--font:"Inter"/);
  assert.equal(build.files.get('_plainnib/theme/theme.css')?.source, join(dir, 'brand', 'theme.css'));
});

test("theme.json is checked: its version, colours, paths and fonts; what it doesn't need is a warning", async () => {
  const dir = await site({ 'plainnib.json': { theme: './t' }, 't/theme.css': '' });
  const tryTheme = async (theme: unknown) => {
    await writeFile(join(dir, 't', 'theme.json'), typeof theme === 'string' ? theme : JSON.stringify(theme));
    return buildSite(dir);
  };
  for (const [theme, message] of [
    ['{', /t\/theme\.json isn't valid JSON/],
    [[], /must hold an object/],
    [{ name: 'T' }, /needs "api": 1, the version of the theme format/],
    [{ api: 2 }, /written in version 2 of the theme format, and this plainnib reads version 1\. Update plainnib/],
    [{ api: '1' }, /"api" must be 1, not "1"/],
    [{ api: 1, colours: { light: { accent: 'green' } } }, /"colours\.light\.accent" must be a colour written as #rgb, #rrggbb or #rrggbbaa/],
    [{ api: 1, colours: { light: { accent: '#047857' } } }, /"colours\.light" gives "accent" and "colours\.dark" doesn't/],
    [{ api: 1, styles: ['../escape.css'] }, /names "\.\.\/escape\.css", which must be a path inside the theme's folder/],
    [{ api: 1, styles: ['.hidden.css'] }, /through no name starting with "\."/],
    [{ api: 1, styles: ['missing.css'] }, /names missing\.css, which isn't in the theme's folder/],
    [{ api: 1, styles: ['theme.json'] }, /isn't a \.css file/],
    [{ api: 1, fonts: { text: 'comic' } }, /"fonts\.text" must be "system", "inter", or \{"family": …, "file": …\}/],
    [{ api: 1, fonts: { text: { family: 'X', file: 'theme.css' } } }, /"fonts\.text\.file" must be a font file in the theme's folder, ending in \.woff2, \.woff, \.ttf or \.otf/],
    [{ api: 1, fonts: { text: { family: 'X"}', file: 'x.woff2' } } }, /"fonts\.text\.family" must be the font's name/],
    [{ api: 1, fonts: { code: { family: 'X', file: 'x.woff2', weight: 'bold' } } }, /"fonts\.code\.weight" must be a weight such as "400"/],
  ] as const) {
    await assert.rejects(tryTheme(theme), message, JSON.stringify(theme));
  }
  await writeFile(join(dir, 't', 'theme.css'), '@import url("https://fonts.example.com/x.css");\n.a { background: url(//cdn.example.com/a.png); }\n.b { background: url(img/b.png); }\n.c { background: url("data:image/png;base64,AA"); }\n');
  await mkdir(join(dir, 't', 'img'));
  await writeFile(join(dir, 't', 'img', 'b.png'), 'png');
  const build = await tryTheme({ api: 1, colour: {}, colours: { light: { link: '#000000' }, dark: {} }, styles: ['theme.css'] });
  const warnings = build.warnings.join('\n');
  assert.match(warnings, /t\/theme\.json has "colour", which plainnib doesn't read/);
  assert.match(warnings, /"colours\.light" has "link", which isn't a colour a theme sets/);
  // Loading from another site is the theme's choice: a note, never a warning.
  assert.doesNotMatch(warnings, /from another site/);
  const notes = build.notes.join('\n');
  assert.match(notes, /loads https:\/\/fonts\.example\.com\/x\.css, from another site/);
  assert.match(notes, /loads \/\/cdn\.example\.com\/a\.png, from another site/);
  assert.equal(build.files.get('_plainnib/theme/img/b.png')?.source, join(dir, 't', 'img', 'b.png'));
});

test('a theme whose colours are hard to read gets a note, with the colours and the contrast', async () => {
  const dir = await site({
    'plainnib.json': { theme: './pale' },
    'pale/theme.json': { api: 1, colours: { light: { muted: '#b0b0b0', accent: '#047857' }, dark: { muted: '#a0aba5', accent: '#14532d' } } },
  });
  const build = await buildSite(dir);
  assert.deepEqual(build.warnings, []);
  const notes = build.notes.join('\n');
  assert.match(notes, /the theme in pale: in light mode, its muted text #b0b0b0 may be hard to read on the page #ffffff: the contrast is 2\.\d to 1/);
  assert.match(notes, /in dark mode, its accent #14532d may be hard to read on the page #131313/);
  assert.doesNotMatch(notes, /light mode, its accent/);
});

test('theme init writes a theme to start from, names it, and refuses a folder that is there', async () => {
  const dir = await site({ 'plainnib.json': { title: 'Acme', theme: { accent: '#0b6bcb' } } });
  const result = await initTheme(dir);
  assert.deepEqual(result, { setting: './brand', files: ['brand/theme.json', 'brand/theme.css', 'brand/README.md'], settings: 'set' });
  const settings = JSON.parse(await readFile(join(dir, 'plainnib.json'), 'utf8'));
  assert.deepEqual(settings, { title: 'Acme', theme: { name: './brand', accent: '#0b6bcb' } });
  const theme = JSON.parse(await readFile(join(dir, 'brand', 'theme.json'), 'utf8'));
  assert.deepEqual(theme.colours, AIRY_COLOURS);
  assert.match(await readFile(join(dir, 'brand', 'theme.css'), 'utf8'), /--content-max/);
  // The new theme looks as Airy does: the same colours, and no warnings of its own.
  const build = await buildSite(dir);
  assert.match(html(build), /data-theme-name="brand"/);
  assert.deepEqual(build.warnings.filter((warning) => !warning.includes('#0b6bcb')), []);

  await assert.rejects(initTheme(dir), /brand is already in [^]*Pick another name/);
  assert.deepEqual(await initTheme(dir, 'second'), { setting: './second', files: ['second/theme.json', 'second/theme.css', 'second/README.md'], settings: 'kept' });
  assert.deepEqual(JSON.parse(await readFile(join(dir, 'plainnib.json'), 'utf8')), settings);
  await assert.rejects(initTheme(dir, '../out'), /must be letters, digits, "-" and "_"/);
  // A folder without settings may not be the docs, such as the project above them: nothing is written.
  const bare = await mkdtemp(join(tmpdir(), 'plainnib-themes-'));
  made.push(bare);
  await assert.rejects(initTheme(bare, 'look'), /There is no plainnib\.json in [^]*theme init changed nothing\. Give the content folder, as in: npx plainnib theme init look docs-site/);
  assert.deepEqual(await readdir(bare), []);
});

test('a link in a theme that leads out of its folder is refused, for its styles, fonts and the files its CSS names', async () => {
  const outside = await site({ 'secret.txt': 'key', 'fonts/x.woff2': 'font' });
  const dir = await site({ 'plainnib.json': { theme: './t' }, 't/theme.json': { api: 1, styles: ['theme.css'] }, 't/theme.css': '.a { background: url(img/key.png); }\n' });
  await mkdir(join(dir, 't', 'img'));
  await symlink(join(outside, 'secret.txt'), join(dir, 't', 'img', 'key.png'));
  await assert.rejects(buildSite(dir), /t\/theme\.json names img\/key\.png, which is a link to [^]*secret\.txt, outside the theme's folder/);
  await symlink(join(outside, 'fonts'), join(dir, 't', 'fonts'));
  await writeFile(join(dir, 't', 'theme.json'), JSON.stringify({ api: 1, fonts: { text: { family: 'X', file: 'fonts/x.woff2' } } }));
  await assert.rejects(buildSite(dir), /names fonts\/x\.woff2, which is a link to [^]*outside the theme's folder/);
  // A link inside the theme's folder, or a theme folder that is itself a link, is fine.
  const linked = await site({ 'plainnib.json': { theme: './t' } });
  await symlink(join(THEMES, 'night'), join(linked, 't'));
  assert.match(html(await buildSite(linked)), /data-theme-name="night"/);
});

test("a theme's CSS: @import is followed, .. can't leave the folder, and its fonts keep their licence with \"fonts\": false", async () => {
  const dir = await site({
    'plainnib.json': { theme: { name: './t', fonts: false } },
    't/theme.json': { api: 1, name: 'T', fonts: { heading: { family: 'Brand', file: 'fonts/brand-bold.woff2', weight: '700' } }, styles: ['css/theme.css'] },
    't/css/theme.css': '@import "parts/colours.css";\n.x { background: url(../../x.png); }\n',
    't/css/parts/colours.css': '@font-face { font-family: Deco; src: url(../../fonts/deco.woff2); }\n',
    't/fonts/deco.woff2': 'font',
    't/fonts/brand-bold.woff2': 'font',
    't/fonts/OFL.txt': 'licence',
    'x.png': 'png',
  });
  const build = await buildSite(dir);
  const served = [...build.files.keys()].filter((path) => path.startsWith('_plainnib/theme/')).sort();
  // theme.json's own font goes with "fonts": false; the one its CSS loads stays, with its licence.
  assert.deepEqual(served, ['_plainnib/theme/css/parts/colours.css', '_plainnib/theme/css/theme.css', '_plainnib/theme/fonts/OFL.txt', '_plainnib/theme/fonts/deco.woff2']);
  const warnings = build.warnings.join('\n');
  assert.match(warnings, /names \.\.\/\.\.\/x\.png, which is outside the theme's folder, so it isn't served/);
  assert.doesNotMatch([...build.warnings, ...build.notes].join('\n'), /parts\/colours\.css[^]*from another site/);
});

test('one family in two files gets a @font-face for each', async () => {
  const dir = await site({
    'plainnib.json': { theme: './t' },
    't/theme.json': {
      api: 1,
      fonts: { text: { family: 'Brand', file: 'brand-regular.woff2', weight: '400' }, heading: { family: 'Brand', file: 'brand-bold.woff2', weight: '700' } },
    },
    't/brand-regular.woff2': 'font',
    't/brand-bold.woff2': 'font',
  });
  const head = headOf(html(await buildSite(dir)));
  assert.match(head, /@font-face\{font-family:"Brand";src:url\("\/_plainnib\/theme\/brand-regular\.woff2"\)[^}]*font-weight:400/);
  assert.match(head, /@font-face\{font-family:"Brand";src:url\("\/_plainnib\/theme\/brand-bold\.woff2"\)[^}]*font-weight:700/);
});

test("with theme.accent, the theme's own accent isn't checked, and the site's accent is checked on the pill", async () => {
  const theme = { api: 1, colours: { light: { accent: '#a0e0c0' }, dark: { accent: '#1a3a2a' } } };
  const dir = await site({ 'plainnib.json': { theme: { name: './t', accent: { light: '#047857', dark: '#8ccaa6' } } }, 't/theme.json': theme });
  const build = await buildSite(dir);
  assert.deepEqual(build.warnings, []);
  assert.deepEqual(build.notes.filter((note) => /hard to read/.test(note)), []);
  const loaded = loadTheme({ name: './t', fonts: true }, dir);
  assert.equal(themeColourNotes(loaded).length, 6);
  // An accent that reads on the page but not quite on the pill behind the current page.
  assert.match(themeColourNotes(loaded, { light: '#2f7d4f', dark: '#8ccaa6' }).join('\n'), /in light mode, its accent from "theme\.accent" #2f7d4f may be hard to read on the pill in the sidebar/);
});

test('hard-to-read colours chosen by the site or its theme are notes, never warnings, so a strict build still passes', async () => {
  const theme = { api: 1, colours: { light: { fg: '#bbbbbb' }, dark: { fg: '#333333' } } };
  const dir = await site({ 'plainnib.json': { theme: { name: './t', accent: { light: '#116dff', dark: '#203040' } } }, 't/theme.json': theme });
  const build = await buildSite(dir);
  assert.deepEqual(build.warnings, []);
  const notes = build.notes.join('\n');
  assert.match(notes, /its text #bbbbbb may be hard to read on the page/);
  assert.match(notes, /accent from "theme\.accent" #116dff may be hard to read on the pill in the sidebar #eaf2ff: the contrast is 4\.0 to 1, below the 4\.5 to 1 the web's accessibility guidelines suggest for text\./);
  assert.match(notes, /the accent colour #203040 may be hard to read on the dark background/);
});

test('a theme folder named in Theme.json capitals is still left out of the pages', async () => {
  const dir = await site({ 'other/Theme.json': { api: 1 }, 'other/README.md': '# Other\n' });
  assert.deepEqual((await buildSite(dir)).pages.map((page) => page.path).sort(), ['', 'guide']);
});

test('a site made from API files ignores a theme folder, with a warning, and keeps a theme package', async () => {
  const dir = await site({
    'api/plainnib.json': { theme: './brand' },
    'api/brand/theme.json': { api: 1, colours: { light: { accent: '#9a3412' }, dark: { accent: '#fdba74' } } },
    'api/shop.yaml': 'openapi: 3.1.0\ninfo:\n  title: Shop\n  version: 1.0.0\npaths: {}\n',
  });
  const api = apiSiteFiles([join(dir, 'api', 'shop.yaml')]);
  const build = await buildSite(api.root, { api });
  assert.match(build.warnings.join('\n'), /"theme" names the folder \.\/brand, which is ignored, since a site made from API files reads no file but them; its pages use Airy/);
  assert.ok(![...build.files.keys()].some((path) => path.startsWith('_plainnib/theme/')));
  assert.doesNotMatch(html(build, 'index.html'), /data-theme-name/);
});

// ---- Light and dark mode: theme.mode and theme.switch -------------------------------------------

/** Runs a page's head script as a browser would, with a saved choice and the computer in light or dark mode. */
function startOf(page: string, saved: string | null, computerDark: boolean): { theme: string | null; bar: string | undefined } {
  const script = /<script>(\(\(\)=>\{const d=document\.documentElement[^<]*)<\/script>/.exec(page)?.[1];
  assert.ok(script, 'the page has its head script');
  const dataset: Record<string, string> = {};
  const start = /<html [^>]*data-theme="(\w+)"/.exec(page)?.[1];
  if (start) dataset.theme = start;
  const tag = /<meta name="theme-color" content="([^"]+)" data-light="([^"]+)" data-dark="([^"]+)">/.exec(page);
  const bar = tag ? { content: tag[1]!, dataset: { light: tag[2]!, dark: tag[3]! } } : null;
  runInNewContext(script, {
    document: { documentElement: { dataset, classList: { add() {} } }, querySelector: () => bar },
    localStorage: { getItem: () => saved },
    matchMedia: () => ({ matches: computerDark }),
  });
  return { theme: dataset.theme ?? null, bar: bar?.content };
}

const choices = (page: string): string[] => [...page.matchAll(/data-theme-choice="(\w+)"/g)].map((match) => match[1]!);

test('without theme.mode or theme.switch, pages follow the computer as before, with all three choices', async () => {
  const dir = await site({ 'plainnib.json': { theme: { mode: 'system', switch: ['dark', 'system', 'light'] } } });
  assert.equal((await loadConfig(dir)).modes, undefined);
  const page = html(await buildSite(dir));
  assert.doesNotMatch(page, /data-theme-start|<html [^>]*data-theme=/);
  assert.deepEqual(choices(page), ['light', 'system', 'dark']);
  assert.match(page, /<meta name="theme-color" content="#ffffff" media="\(prefers-color-scheme: light\)">/);
  assert.deepEqual(startOf(page, null, true), { theme: null, bar: undefined });
  assert.deepEqual(startOf(page, 'dark', false), { theme: 'dark', bar: undefined });
});

test('theme.mode "light" with a switch of light and dark: light until the reader chooses, whatever the computer, and no System', async () => {
  const dir = await site({ 'plainnib.json': { theme: { accent: '#0e63e8', mode: 'light', switch: ['light', 'dark'] } } });
  assert.deepEqual((await loadConfig(dir)).modes, { start: 'light', offered: ['light', 'dark'] });
  const page = html(await buildSite(dir));
  assert.match(page, /<html [^>]*data-theme="light" data-theme-start="light"/);
  assert.deepEqual(choices(page), ['light', 'dark']);
  assert.match(page, /<meta name="theme-color" content="#ffffff" data-light="#ffffff" data-dark="#131313">/);
  assert.deepEqual(startOf(page, null, true), { theme: 'light', bar: '#ffffff' });
  assert.deepEqual(startOf(page, 'dark', false), { theme: 'dark', bar: '#131313' });
  // A reader who chose System before, when the switch offered it, starts in light too.
  assert.deepEqual(startOf(page, 'system', true), { theme: 'light', bar: '#ffffff' });
  assert.deepEqual(startOf(page, 'sepia', true), { theme: 'light', bar: '#ffffff' });
});

test('theme.mode "light" alone keeps System, and a saved System follows the computer', async () => {
  const page = html(await buildSite(await site({ 'plainnib.json': { theme: { mode: 'light' } } })));
  assert.deepEqual(choices(page), ['light', 'system', 'dark']);
  assert.deepEqual(startOf(page, null, true), { theme: 'light', bar: '#ffffff' });
  assert.deepEqual(startOf(page, 'system', true), { theme: null, bar: '#131313' });
  assert.deepEqual(startOf(page, 'system', false), { theme: null, bar: '#ffffff' });
});

test('a switch with one mode shows no switch, and a switch without System starts on its first mode', async () => {
  const one = html(await buildSite(await site({ 'plainnib.json': { theme: { switch: ['dark'] } } })));
  assert.doesNotMatch(one, /theme-switch|data-theme-choice/);
  assert.deepEqual(startOf(one, 'light', false), { theme: 'dark', bar: '#131313' });
  const dir = await site({ 'plainnib.json': { theme: { name: 'airy', switch: ['dark', 'light'] } } });
  assert.deepEqual((await loadConfig(dir)).modes, { start: 'dark', offered: ['light', 'dark'] });
  const page = html(await buildSite(dir));
  assert.deepEqual(choices(page), ['light', 'dark']);
  assert.match(page, /<html [^>]*data-theme="dark" data-theme-start="dark"/);
});

test('theme.mode and theme.switch refuse what they cannot do, naming the setting', async () => {
  const cases: [object, RegExp][] = [
    [{ mode: 'dim' }, /"theme\.mode" must be one of "light", "system", "dark"/],
    [{ switch: [] }, /"theme\.switch" must be a list of the modes readers can choose/],
    [{ switch: 'light' }, /"theme\.switch" must be a list/],
    [{ switch: ['light', 'sepia'] }, /"theme\.switch" must be a list/],
    [{ switch: ['dark', 'dark'] }, /"theme\.switch" names a mode twice/],
    [{ mode: 'system', switch: ['light', 'dark'] }, /"theme\.mode" is "system", which "theme\.switch" doesn't offer/],
    [{ mode: 'dark', switch: ['light'] }, /"theme\.mode" is "dark", which "theme\.switch" doesn't offer/],
  ];
  for (const [theme, message] of cases) {
    await assert.rejects(loadConfig(await site({ 'plainnib.json': { theme } })), message, JSON.stringify(theme));
  }
});
