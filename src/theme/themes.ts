import { readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { CONFIG_FILE, type LightDark, type ThemeSetting } from '../config.ts';
import { installAdvice, locatePackage } from '../extras.ts';
import { ASSETS_DIR, THEME_FILE } from '../util.ts';
import { contrast, MIN_CONTRAST } from './colour.ts';

/*
 * Themes. A theme is a folder that holds a `theme.json` and, optionally, CSS files and font files
 * with their licences. plainnib reads the JSON and copies the files: nothing in a theme runs. The
 * default, Airy, is built in: its colours are style.css's own, and its font is Inter, which
 * plainnib ships. The `theme` setting names another: a sample theme by its short name, `"mono"`,
 * any npm package, or a folder, `"./brand"`.
 *
 * A page loads plainnib's CSS, then its layout's, then the theme's colours and fonts, which the
 * build writes into the page's head, then the theme's own CSS, then `theme.accent`, then the site's
 * own `styles`. Each can change what comes before it.
 */

/** The version of the theme format this plainnib reads, which a theme's `api` names. */
export const THEME_API = 1;
/** The built-in theme's name. */
export const DEFAULT_THEME = 'airy';
/** The scope of plainnib's own themes on npm, which a short name such as `"mono"` is looked for in first. */
const SAMPLE_SCOPE = '@plainnib/theme-';
/** The start of an unscoped theme package's name, which a short name is looked for with second. */
const PACKAGE_PREFIX = 'plainnib-theme-';
/** Where a theme's files are served in the site. */
const THEME_PREFIX = '_plainnib/theme/';

/** The parts a theme colours. Each is a CSS variable: `bg` is `--bg`. */
export const COLOUR_NAMES = ['bg', 'bg-soft', 'fg', 'muted', 'border', 'accent', 'accent-soft', 'on-accent', 'code-bg', 'shadow'] as const;
export type ColourName = (typeof COLOUR_NAMES)[number];
export type Colours = Partial<Record<ColourName, string>>;
/** A colour as a theme writes it: `#rgb`, `#rrggbb`, or `#rrggbbaa` with its opacity last. */
const COLOUR = /^#(?:[\da-f]{3}|[\da-f]{6}|[\da-f]{8})$/i;

/** The colours Airy gives as plain colours, as style.css sets them. The others are worked out from these there. */
export const AIRY_COLOURS = {
  light: { bg: '#ffffff', 'bg-soft': '#f6f7f9', fg: '#0f172a', muted: '#5b6472', border: '#e6e9ee', accent: '#047857', 'code-bg': '#fafbfc' },
  dark: { bg: '#101412', 'bg-soft': '#171e1a', fg: '#f0f2f1', muted: '#a0aba5', border: '#27312c', accent: '#8ccaa6', 'code-bg': '#151b18' },
} as const;
type AiryName = keyof typeof AIRY_COLOURS.light;
/** How much of the accent the sidebar's pill and other soft backgrounds mix in, as style.css does. */
const SOFT_MIX = { light: 0.09, dark: 0.14 } as const;

/** The computer's own fonts, which style.css starts with. */
const SYSTEM_TEXT = 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", sans-serif';
const SYSTEM_CODE = 'ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace';

/** A font, as pages load it. */
export interface ThemeFont {
  /** The name CSS knows it by. */
  family: string;
  /** Where the upright font is served in the site, such as `_plainnib/fonts/inter.woff2`. */
  file: string;
  /** Where its italic is served, if it has one. */
  italic?: string;
  /** The weights its files hold: `400`, or `100 900` for a variable font. */
  weight: string;
}

/** A theme, read. */
export interface Theme {
  /** What `<html data-theme-name>` holds: `airy`, `mono`, `brand`. */
  id: string;
  /** Its name, for messages: `Mono`. */
  name: string;
  /** Where it was read from, for messages: `the theme in brand/theme.json`. */
  where: string;
  /** The colours it gives, in each mode. Those it leaves out are Airy's. */
  colours: { light: Colours; dark: Colours };
  /** The text font; none for the computer's own. */
  text?: ThemeFont;
  /** The headings' font: none for the text font, `system` for the computer's own. */
  heading?: ThemeFont | 'system';
  /** The code font; none for the computer's own. */
  code?: ThemeFont;
  /** Its stylesheets, as paths in the site, in order. */
  styles: string[];
  /** The files the site serves for it, by their path in the site. */
  files: Map<string, string>;
  /** Of those, the fonts theme.json names and their licences, which `"fonts": false` leaves out. */
  fontFiles: Set<string>;
  /** Of those, the files the theme's stylesheets need, which are served whatever `"fonts"` says. */
  styleFiles: Set<string>;
  /** Whether it is plainnib's own Airy, which pages don't name in `data-theme-name`. */
  builtIn?: true;
  /** Its folder, when that is in the content folder: relative to it, with `/`. */
  inContent?: string;
  warnings: string[];
  /** What's worth knowing but chosen on purpose, such as loading from another site: never a warning. */
  notes: string[];
}

/** Inter, which plainnib ships for Airy, and for any theme that names `"inter"`. */
const INTER: ThemeFont = { family: 'Inter', file: '_plainnib/fonts/inter.woff2', italic: '_plainnib/fonts/inter-italic.woff2', weight: '100 900' };
const INTER_FILES: [string, string][] = ['inter.woff2', 'inter-italic.woff2', 'inter-OFL.txt'].map((name) => [`_plainnib/fonts/${name}`, join(ASSETS_DIR, 'fonts', name)]);

/** Reads the theme the `theme` setting names, from the content folder `root`. */
export function loadTheme(setting: ThemeSetting, root: string): Theme {
  const theme = setting.name === DEFAULT_THEME ? airy() : readTheme(locateTheme(setting.name, root), root);
  if (!setting.fonts) {
    delete theme.text;
    delete theme.heading;
    delete theme.code;
    // A font that the theme's own CSS also names stays, so that CSS loads nothing missing.
    for (const path of theme.fontFiles) if (!theme.styleFiles.has(path)) theme.files.delete(path);
    theme.fontFiles.clear();
  }
  return theme;
}

function airy(): Theme {
  return {
    id: DEFAULT_THEME,
    name: 'Airy',
    where: "plainnib's default theme, Airy",
    colours: { light: {}, dark: {} },
    text: INTER,
    styles: [],
    files: new Map(INTER_FILES),
    fontFiles: new Set(INTER_FILES.map(([path]) => path)),
    styleFiles: new Set(),
    builtIn: true,
    warnings: [],
    notes: [],
  };
}

interface Located {
  folder: string;
  /** For `data-theme-name` when theme.json gives no name. */
  id: string;
  where: string;
  inContent?: string;
}

/** Finds the folder a theme's name means. */
function locateTheme(name: string, root: string): Located {
  if (name === '.' || name.startsWith('./') || name.startsWith('../')) {
    const folder = resolve(root, name);
    if (!isFolder(folder)) {
      throw new Error(`${CONFIG_FILE}: "theme" names the folder ${name}, which isn't there. Make it with: npx plainnib theme init ${basename(folder) || 'brand'}`);
    }
    const inside = relative(root, folder);
    if (inside === '') throw new Error(`${CONFIG_FILE}: "theme" names the content folder itself. Put the theme in a folder of its own, such as ./brand.`);
    const inContent = inside.startsWith('..') || resolve(inside) === inside ? undefined : inside.split(sep).join('/');
    return { folder, id: slug(basename(folder)), where: `the theme in ${inContent ?? folder}`, ...(inContent ? { inContent } : {}) };
  }
  const scoped = /^@[a-z\d][\w.-]*\/[a-z\d][\w.-]*$/.test(name);
  const short = !scoped && /^[a-z\d][a-z\d-]*$/.test(name) && !name.startsWith(PACKAGE_PREFIX);
  if (!scoped && !short && !/^[a-z\d][\w.-]*$/.test(name)) {
    throw new Error(`${CONFIG_FILE}: "theme" must be "airy", a theme's short name such as "mono", an npm package such as "@acme/docs-theme", or a folder such as "./brand", not ${JSON.stringify(name)}.`);
  }
  // A short name is looked for as plainnib's sample, then as a theme anyone publishes, then as the package named.
  const candidates = short ? [`${SAMPLE_SCOPE}${name}`, `${PACKAGE_PREFIX}${name}`, name] : [name];
  for (const candidate of candidates) {
    const found = locatePackage(candidate, root);
    if (!found) continue;
    const version = typeof found.manifest.version === 'string' ? ` ${found.manifest.version}` : '';
    return { folder: found.folder, id: short && candidate !== name ? name : packageId(candidate), where: `the theme package ${candidate}${version}, in ${found.folder}` };
  }
  const tried = candidates.length > 1 ? `none of ${candidates.slice(0, -1).join(', ')} and ${candidates.at(-1)} is installed` : `the package ${name} isn't installed`;
  throw new Error(`${CONFIG_FILE}: "theme" is ${JSON.stringify(name)}, but ${tried}. To install it, ${installAdvice(root, `npm i -D ${candidates[0]}`)}`);
}

/** `@acme/docs-theme` → `docs-theme`; `plainnib-theme-acme` → `acme`. */
function packageId(name: string): string {
  const last = name.slice(name.lastIndexOf('/') + 1);
  return slug(last.startsWith(PACKAGE_PREFIX) ? last.slice(PACKAGE_PREFIX.length) : last.startsWith('theme-') ? last.slice(6) : last);
}

/** A name as `data-theme-name` holds it: small letters, digits and `-`. */
function slug(text: string): string {
  return text.normalize('NFKD').toLowerCase().replace(/[^a-z\d]+/g, '-').replace(/^-+|-+$/g, '') || 'theme';
}

const TOP_FIELDS = new Set(['$schema', 'api', 'name', 'description', 'colours', 'fonts', 'styles']);
const FONT_FILE = /\.(?:woff2|woff|ttf|otf)$/i;
/** A licence beside a font, such as `OFL.txt`, `LICENSE` or `geist-OFL.txt`. */
const LICENCE_NAME = /(?:^|[-_.])(?:licen[cs]e|ofl)(?:[-_.]|$)/i;

/** Reads a theme's folder: its `theme.json`, and the files that names. */
function readTheme(located: Located, root: string): Theme {
  const { folder } = located;
  const file = join(folder, THEME_FILE);
  const shown = located.inContent ? `${located.inContent}/${THEME_FILE}` : file;
  let source: string;
  try {
    source = readFileSync(file, 'utf8');
  } catch (error) {
    const missing = (error as NodeJS.ErrnoException).code === 'ENOENT';
    throw new Error(missing ? `${located.where} has no ${THEME_FILE}: every theme needs one at its top.` : `${shown} can't be read: ${(error as Error).message}`);
  }
  let data: unknown;
  try {
    data = JSON.parse(source);
  } catch (error) {
    throw new Error(`${shown} isn't valid JSON: ${(error as Error).message}`);
  }
  if (!isObject(data)) throw new Error(`${shown} must hold an object, such as {"api": ${THEME_API}, "name": "Brand"}.`);
  const api = data.api;
  if (api !== THEME_API) {
    const newer = typeof api === 'number' && Number.isInteger(api) && api > THEME_API;
    throw new Error(
      api === undefined
        ? `${shown} needs "api": ${THEME_API}, the version of the theme format it is written in.`
        : newer
          ? `${shown} is written in version ${api} of the theme format, and this plainnib reads version ${THEME_API}. Update plainnib, or use a version of the theme made for this one.`
          : `${shown}: "api" must be ${THEME_API}, not ${JSON.stringify(api)}.`,
    );
  }
  const warnings: string[] = [];
  for (const key of Object.keys(data)) {
    if (!TOP_FIELDS.has(key)) warnings.push(`${shown} has "${key}", which plainnib doesn't read; it is left out.`);
  }
  const name = typeof data.name === 'string' && data.name.trim() ? data.name.trim() : located.id;
  const theme: Theme = {
    id: typeof data.name === 'string' && data.name.trim() ? slug(name) : located.id,
    name,
    where: located.where,
    colours: readColours(data.colours, shown, warnings),
    text: INTER,
    styles: [],
    files: new Map(),
    fontFiles: new Set(),
    styleFiles: new Set(),
    warnings,
    notes: [],
    ...(located.inContent ? { inContent: located.inContent } : {}),
  };
  const realFolder = realpathSync(folder);
  const place = (path: string): string => {
    const full = insideTheme(folder, realFolder, path, shown);
    const served = THEME_PREFIX + relative(folder, full).split(sep).join('/');
    theme.files.set(served, full);
    return served;
  };
  readFonts(data.fonts, theme, folder, shown, place);
  // Inter is plainnib's own, served from beside style.css, for a theme that uses it or leaves its text font out.
  if (theme.text === INTER || theme.heading === INTER || theme.code === INTER) {
    for (const [path, source] of INTER_FILES) {
      theme.files.set(path, source);
      theme.fontFiles.add(path);
    }
  }
  if (data.styles !== undefined) {
    if (!Array.isArray(data.styles) || !data.styles.every((path) => typeof path === 'string')) {
      throw new Error(`${shown}: "styles" must be a list of CSS files in the theme's folder, such as ["theme.css"].`);
    }
    for (const path of data.styles as string[]) {
      if (!/\.css$/i.test(path)) throw new Error(`${shown}: "styles" lists ${JSON.stringify(path)}, which isn't a .css file.`);
      const served = place(path);
      theme.styles.push(served);
      readStylesheet(served, folder, shown, theme, place, new Set());
    }
  }
  return theme;
}

/**
 * Checks a path in theme.json: inside the theme's folder, through no name starting with `.`, and
 * there. A link that leads out of the folder is refused, so a theme can't serve a file from
 * elsewhere on the computer. Gives the file.
 */
function insideTheme(folder: string, realFolder: string, path: string, shown: string): string {
  const rel = path.replace(/^\.\//, '');
  const parts = rel.split('/');
  if (rel === '' || rel.startsWith('/') || rel.includes('\\') || /^[a-z]:/i.test(rel) || parts.some((part) => part === '' || part === '..' || part.startsWith('.'))) {
    throw new Error(`${shown} names ${JSON.stringify(path)}, which must be a path inside the theme's folder, such as "fonts/brand.woff2", through no name starting with ".".`);
  }
  const full = join(folder, ...parts);
  if (!isFile(full)) throw new Error(`${shown} names ${path}, which isn't in the theme's folder, ${folder}.`);
  const real = realpathSync(full);
  if (real !== realFolder && !real.startsWith(realFolder + sep)) {
    throw new Error(`${shown} names ${path}, which is a link to ${real}, outside the theme's folder. A theme serves only its own files.`);
  }
  return full;
}

function readColours(value: unknown, shown: string, warnings: string[]): Theme['colours'] {
  const colours: Theme['colours'] = { light: {}, dark: {} };
  if (value === undefined) return colours;
  if (!isObject(value)) throw new Error(`${shown}: "colours" must be {"light": {…}, "dark": {…}}, each giving colours such as {"accent": "#047857"}.`);
  for (const key of Object.keys(value)) {
    if (key !== 'light' && key !== 'dark') warnings.push(`${shown}: "colours" has "${key}", which is neither "light" nor "dark"; it is left out.`);
  }
  for (const mode of ['light', 'dark'] as const) {
    const given = value[mode] ?? {};
    if (!isObject(given)) throw new Error(`${shown}: "colours.${mode}" must be an object of colours, such as {"accent": "#047857"}.`);
    for (const [name, colour] of Object.entries(given)) {
      if (!(COLOUR_NAMES as readonly string[]).includes(name)) {
        warnings.push(`${shown}: "colours.${mode}" has "${name}", which isn't a colour a theme sets, so it is left out. They are: ${COLOUR_NAMES.join(', ')}.`);
        continue;
      }
      if (typeof colour !== 'string' || !COLOUR.test(colour)) {
        throw new Error(`${shown}: "colours.${mode}.${name}" must be a colour written as #rgb, #rrggbb or #rrggbbaa, not ${JSON.stringify(colour)}.`);
      }
      colours[mode][name as ColourName] = colour.toLowerCase();
    }
  }
  for (const name of COLOUR_NAMES) {
    const light = colours.light[name] !== undefined;
    if (light !== (colours.dark[name] !== undefined)) {
      const [has, lacks] = light ? ['light', 'dark'] : ['dark', 'light'];
      throw new Error(`${shown}: "colours.${has}" gives "${name}" and "colours.${lacks}" doesn't. Give it in both, so it suits each mode.`);
    }
  }
  return colours;
}

const FONT_FIELDS = new Set(['family', 'file', 'italic', 'weight']);

function readFonts(value: unknown, theme: Theme, folder: string, shown: string, place: (path: string) => string): void {
  if (value === undefined) return;
  if (!isObject(value)) throw new Error(`${shown}: "fonts" must be an object, such as {"text": "inter", "code": "system"}.`);
  for (const key of Object.keys(value)) {
    if (key !== 'text' && key !== 'heading' && key !== 'code') theme.warnings.push(`${shown}: "fonts" has "${key}", which is none of "text", "heading" and "code"; it is left out.`);
  }
  for (const role of ['text', 'heading', 'code'] as const) {
    const given = value[role];
    if (given === undefined) continue;
    const key = `fonts.${role}`;
    if (given === 'system') {
      if (role === 'heading') theme.heading = 'system';
      else delete theme[role];
      continue;
    }
    if (given === 'inter') {
      theme[role] = INTER;
      continue;
    }
    if (!isObject(given)) {
      throw new Error(`${shown}: "${key}" must be "system", "inter", or {"family": …, "file": …}, not ${JSON.stringify(given)}.`);
    }
    for (const field of Object.keys(given)) {
      if (!FONT_FIELDS.has(field)) theme.warnings.push(`${shown}: "${key}" has "${field}", which plainnib doesn't read; it is left out.`);
    }
    const { family, file, italic, weight = '400' } = given;
    if (typeof family !== 'string' || !/^[\p{L}\p{N}][\p{L}\p{N} .-]*$/u.test(family)) {
      throw new Error(`${shown}: "${key}.family" must be the font's name, in letters, digits, spaces, "." and "-", such as "Geist".`);
    }
    if (typeof weight !== 'string' || !/^\d{1,3}(?: \d{1,3})?$/.test(weight)) {
      throw new Error(`${shown}: "${key}.weight" must be a weight such as "400", or a range such as "100 900" for a variable font.`);
    }
    const fontFile = (path: unknown, field: string): string => {
      if (typeof path !== 'string' || !FONT_FILE.test(path)) {
        throw new Error(`${shown}: "${key}.${field}" must be a font file in the theme's folder, ending in .woff2, .woff, .ttf or .otf.`);
      }
      const served = place(path);
      theme.fontFiles.add(served);
      addLicences(dirname(theme.files.get(served) as string), folder, theme, theme.fontFiles);
      return served;
    };
    const font: ThemeFont = { family, file: fontFile(file, 'file'), weight };
    if (italic !== undefined) font.italic = fontFile(italic, 'italic');
    theme[role] = font;
  }
}

/**
 * Serves the licences beside a theme's font, such as `OFL.txt`: a font's licence usually asks to
 * travel with it. They join `into`, the fonts theme.json names or the files its stylesheets need.
 * Links are passed over, as the font itself was checked.
 */
function addLicences(dir: string, folder: string, theme: Theme, into: Set<string>): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isFile() || entry.name.startsWith('.') || !LICENCE_NAME.test(entry.name)) continue;
    const served = THEME_PREFIX + relative(folder, join(dir, entry.name)).split(sep).join('/');
    theme.files.set(served, join(dir, entry.name));
    into.add(served);
  }
}

/**
 * Reads a theme's stylesheet, served at `served`: the files its `url()`s and `@import`s name in the
 * theme's folder are served with it, and the stylesheets it imports are read the same way. Anything
 * it loads from another site gets a note, as readers' browsers would ask that site for it; that is the theme's
 * choice, so it is never a warning.
 */
function readStylesheet(served: string, folder: string, shown: string, theme: Theme, place: (path: string) => string, seen: Set<string>): void {
  if (seen.has(served)) return;
  seen.add(served);
  const path = served.slice(THEME_PREFIX.length);
  const css = readFileSync(theme.files.get(served) as string, 'utf8').replace(/\/\*[^]*?\*\//g, '');
  const base = dirname(path);
  const targets = [
    ...[...css.matchAll(/url\(\s*(['"]?)([^'")]*)\1\s*\)/gi)].map((match) => ({ target: match[2] ?? '', imported: /@import\s*$/i.test(css.slice(Math.max(0, match.index - 40), match.index)) })),
    ...[...css.matchAll(/@import\s*(['"])([^'"]*)\1/gi)].map((match) => ({ target: match[2] ?? '', imported: true })),
  ];
  for (const { target: raw, imported } of targets) {
    const target = raw.trim();
    if (target === '' || target.startsWith('data:') || target.startsWith('#')) continue;
    if (/^(?:[a-z][\w+.-]*:|\/\/)/i.test(target)) {
      theme.notes.push(`${shown}: its stylesheet ${path} loads ${target}, from another site, which readers' browsers will ask for it.`);
      continue;
    }
    const clean = target.replace(/[?#].*$/, '');
    const parts: string[] = [];
    let outside = clean.startsWith('/');
    for (const part of (base === '.' ? clean : `${base}/${clean}`).split('/')) {
      if (part === '..') {
        if (parts.length === 0) outside = true;
        parts.pop();
      } else if (part !== '.' && part !== '') parts.push(part);
    }
    if (outside) {
      theme.warnings.push(`${shown}: its stylesheet ${path} names ${target}, which is outside the theme's folder, so it isn't served and readers' browsers won't find it.`);
      continue;
    }
    const rel = parts.join('/');
    if (!isFile(join(folder, ...parts))) {
      theme.warnings.push(`${shown}: its stylesheet ${path} names ${target}, which isn't in the theme's folder.`);
      continue;
    }
    const file = place(rel);
    theme.styleFiles.add(file);
    if (FONT_FILE.test(rel)) addLicences(dirname(theme.files.get(file) as string), folder, theme, theme.styleFiles);
    if (imported && /\.css$/i.test(rel)) readStylesheet(file, folder, shown, theme, place, seen);
  }
}

/** What a page's head holds for its theme. */
export interface ThemeHead {
  /** What `<html data-theme-name>` holds; none for plainnib's own Airy. */
  id?: string;
  /** The `<style>` that sets the theme's colours and fonts, without the tags; empty when it sets none. */
  css: string;
  /** The text font, which pages preload: its address and type. */
  preload?: { href: string; type: string };
  /** The addresses of its stylesheets. */
  styles: string[];
  /** The page's background in each mode, for the browser's bar on phones. */
  background: LightDark;
}

/** The theme's part of each page's head. `href` gives a path in the site as pages link it. */
export function themeHead(theme: Theme, href: (path: string) => string): ThemeHead {
  const rules: string[] = [];
  const faces = new Set<string>();
  const face = (font: ThemeFont | 'system' | undefined) => {
    // The same family may come in two files, such as a regular one for text and a bold one for headings.
    const key = font && font !== 'system' ? `${font.family}\n${font.file}\n${font.weight}` : '';
    if (!font || font === 'system' || faces.has(key)) return;
    faces.add(key);
    rules.push(fontFace(font.family, href(font.file), font.weight, 'normal'));
    if (font.italic) rules.push(fontFace(font.family, href(font.italic), font.weight, 'italic'));
  };
  face(theme.text);
  face(theme.heading);
  face(theme.code);
  const vars: string[] = [];
  if (theme.text) vars.push(`--font:${stack(theme.text, SYSTEM_TEXT)}`);
  if (theme.heading) vars.push(`--font-heading:${theme.heading === 'system' ? SYSTEM_TEXT : stack(theme.heading, SYSTEM_TEXT)}`);
  if (theme.code) vars.push(`--mono:${stack(theme.code, SYSTEM_CODE)}`);
  for (const name of COLOUR_NAMES) {
    const light = theme.colours.light[name];
    const dark = theme.colours.dark[name];
    if (light !== undefined && dark !== undefined) vars.push(`--${name}:light-dark(${light},${dark})`);
  }
  if (vars.length > 0) rules.push(`:root{${vars.join(';')}}`);
  const text = theme.text;
  return {
    ...(theme.builtIn ? {} : { id: theme.id }),
    css: rules.join('\n'),
    ...(text ? { preload: { href: href(text.file), type: `font/${(/\.(\w+)$/.exec(text.file)?.[1] ?? 'woff2').toLowerCase()}` } } : {}),
    styles: theme.styles.map(href),
    background: { light: colourOf(theme, 'light', 'bg'), dark: colourOf(theme, 'dark', 'bg') },
  };
}

function fontFace(family: string, url: string, weight: string, style: 'normal' | 'italic'): string {
  return `@font-face{font-family:"${family}";src:url("${url}") format("${formatOf(url)}");font-weight:${weight};font-style:${style};font-display:swap}`;
}

function formatOf(url: string): string {
  const ext = /\.(\w+)$/.exec(url)?.[1]?.toLowerCase();
  return ext === 'ttf' ? 'truetype' : ext === 'otf' ? 'opentype' : (ext ?? 'woff2');
}

function stack(font: ThemeFont, fallback: string): string {
  return `"${font.family}", ${fallback}`;
}

/** One of the theme's colours in a mode: its own, else Airy's. */
export function colourOf(theme: Theme, mode: 'light' | 'dark', name: AiryName): string {
  return theme.colours[mode][name] ?? AIRY_COLOURS[mode][name];
}

/** The page's background in each mode, which an accent colour must stand out from. */
export function backgroundsOf(theme: Theme): LightDark {
  return { light: colourOf(theme, 'light', 'bg'), dark: colourOf(theme, 'dark', 'bg') };
}

/**
 * Notes when text in the theme's colours may be hard to read: its text, muted text and accent on
 * its page, the accent on the sidebar's pill, and the text on buttons filled with the accent.
 * Colours with an opacity are left out, since what shows through them isn't known.
 *
 * With `theme.accent`, pages use that accent, a pill mixed from it and the page's colour on its
 * buttons, so those are checked in place of the theme's. The accent on the page is checked by
 * `accentNotes`, and the text on its buttons has the same contrast, so neither is repeated.
 *
 * Notes, not warnings: the colours are the site's or the theme's choice, so they never stop a build.
 */
export function themeColourNotes(theme: Theme, siteAccent?: LightDark): string[] {
  const notes: string[] = [];
  for (const mode of ['light', 'dark'] as const) {
    const own = theme.colours[mode];
    const page = colourOf(theme, mode, 'bg');
    const pairs: [string, string | undefined, string, string][] = [];
    // Airy's own colours are checked by its tests.
    if (Object.keys(own).length > 0) {
      pairs.push(['text', own.fg ?? AIRY_COLOURS[mode].fg, 'page', page], ['muted text', own.muted ?? AIRY_COLOURS[mode].muted, 'page', page]);
    }
    if (siteAccent) {
      const accent = siteAccent[mode];
      // A pill only matters once the accent itself reads on the page; otherwise that one note says it.
      if (contrast(accent, page) >= MIN_CONTRAST) pairs.push(['accent from "theme.accent"', accent, 'pill in the sidebar', mix(accent, page, SOFT_MIX[mode])]);
    } else if (Object.keys(own).length > 0) {
      const accent = colourOf(theme, mode, 'accent');
      pairs.push(
        ['accent', accent, 'page', page],
        ['accent', accent, 'pill in the sidebar', own['accent-soft'] ?? mix(accent, page, SOFT_MIX[mode])],
        ['text on accent buttons', own['on-accent'] ?? page, 'accent', accent],
      );
    }
    for (const [what, colour, on, under] of pairs) {
      if (colour === undefined || !opaque(colour) || !opaque(under)) continue;
      const ratio = contrast(colour, under);
      if (ratio < MIN_CONTRAST) {
        notes.push(`${theme.where}: in ${mode} mode, its ${what} ${colour} may be hard to read on the ${on} ${under}: the contrast is ${(Math.floor(ratio * 10) / 10).toFixed(1)} to 1, below the ${MIN_CONTRAST} to 1 the web's accessibility guidelines suggest for text.`);
      }
    }
  }
  return notes;
}

const opaque = (colour: string) => colour.length !== 9;

/** `share` of `colour` mixed into `base`, as CSS's color-mix() in sRGB does. */
export function mix(colour: string, base: string, share: number): string {
  const [a, b] = [expand(colour), expand(base)];
  const channel = (i: number) => Math.round(Number.parseInt(a.slice(i, i + 2), 16) * share + Number.parseInt(b.slice(i, i + 2), 16) * (1 - share));
  return `#${[1, 3, 5].map((i) => channel(i).toString(16).padStart(2, '0')).join('')}`;
}

const expand = (hex: string) => (hex.length === 4 ? `#${[...hex.slice(1)].map((d) => d + d).join('')}` : hex.slice(0, 7));

function isFolder(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
