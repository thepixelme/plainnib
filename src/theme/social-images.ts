import { posix } from 'node:path';
import { CONFIG_FILE, type SiteConfig, type SiteUrls, type SocialImagesSetting } from '../config.ts';
import { slashed, type Page } from '../content/load.ts';
import { findExtra, findExtraIfInstalled, importExtraPath, TAKUMI } from '../extras.ts';
import type { DataFiles } from '../schema/files.ts';
import { esc } from '../util.ts';
import type { PictureDetails } from './social.ts';

/*
 * Generated preview pictures: with `"socialImages": true`, a 1200 × 630 PNG for each page without an
 * `image` of its own, holding the site's logo and title and the page's title and description, in
 * the accent colour. Takumi draws each from an HTML template of our own. The pictures are made
 * while `build` writes the site, a few at a time, so a build never holds them all; `dev` makes
 * none. Takumi's own font draws Latin text; other scripts need the font files the setting names.
 */

/** The parts of Takumi used, described here so plainnib builds without it. */
interface TakumiOptions {
  width?: number;
  height?: number;
  /** The pictures the HTML names in `src`, with their bytes, so Takumi fetches nothing. */
  images?: { src: string; data: Uint8Array }[];
  lang?: string;
  /** Called with the characters no font draws, when there are any. */
  loadFallbackFonts?: (characters: string[]) => unknown;
}
interface TakumiRenderer {
  registerFont(font: { data: Uint8Array }): Promise<unknown>;
  /** Reads what HTML needs, such as fonts for its characters, without drawing it. */
  prepare(source: string, options?: TakumiOptions): Promise<unknown>;
  /** Draws HTML into a PNG. */
  render(source: string, options?: TakumiOptions): Promise<Uint8Array>;
}

/** The pictures' size, in pixels: the one chat apps and social sites show largest. */
export const SOCIAL_IMAGE_SIZE = { width: 1200, height: 630 } as const;

/**
 * Where a page's picture is, named as its Markdown copy is: `_plainnib/og/guides/setup.png`, and
 * `_plainnib/og/index.png` for the home page. A translation's and a variant's addresses are their own,
 * such as `vi/guides/setup` and `guides/astro/install`, so every page has its own picture. A page
 * at `index`, from `index/index.md`, would share the home page's, so a page whose address ends in
 * `index` has `index/index.png`.
 */
export function socialImagePath(pagePath: string): string {
  const name = pagePath === '' ? 'index' : /(^|\/)index$/i.test(pagePath) ? `${pagePath}/index` : pagePath;
  return `_plainnib/og/${name}.png`;
}

/** The largest font file read, in bytes: a font for Chinese, Japanese and Korean is often 10 to 20 MB. */
const MAX_FONT_BYTES = 64 * 1024 * 1024;
/** The largest logo read, in bytes. */
const MAX_LOGO_BYTES = 8 * 1024 * 1024;
/** How many characters of a title and a description are given to the template, which cuts them shorter to fit. */
const MAX_TITLE = 200;
const MAX_DESCRIPTION = 300;

/**
 * The font files `socialImages` names, as paths in the content folder, read as the other settings
 * files are: a path that leaves the folder, or goes through a name starting with `.`, stops the build.
 * They are left out of the site, as they are for drawing the pictures, and a font's licence may not
 * allow serving it.
 */
export function socialFontFiles(setting: SocialImagesSetting, files: DataFiles): string[] {
  return setting.fonts.map((font) => {
    const located = files.locate(font, CONFIG_FILE);
    if ('problem' in located) throw new Error(`${CONFIG_FILE}: the font ${JSON.stringify(font)} in "socialImages" ${located.problem}.`);
    return located.file;
  });
}

/** One page's picture, to be drawn. */
interface Card {
  page: Page;
  /** Where it goes in the site. */
  path: string;
  title: string;
  description: string;
}

/** Makes the pictures of a build. */
export interface SocialImages {
  /**
   * The picture a page's preview tags point at, with its details: its own, or for a page shown
   * untranslated, its original's. Nothing for a page with an `image` of its own. `title` is the
   * page's title as the picture shows it, which names a variant's values.
   */
  imageFor(page: Page, title: string): (PictureDetails & { url: string }) | undefined;
  /**
   * Warnings for the characters no font draws, which show as boxes: one for the site's title, and
   * one for each page. Asked of Takumi once, for every character of every picture.
   */
  check(): Promise<string[]>;
  /** The pictures, each drawn when the site is written. */
  files(): [string, { make: () => Promise<Uint8Array> }][];
}

export interface SocialImagesOptions {
  config: SiteConfig;
  /** The theme's colours in light mode, which the pictures are drawn in: `theme.accent`'s accent, if it is set. */
  colours: PictureColours;
  setting: SocialImagesSetting;
  urls: SiteUrls;
  /** The content folder, holding the settings file. Takumi is looked for from its project. */
  folder: string;
  files: DataFiles;
  /** The files of the content folder that are copied into the site, and those served at another path. */
  assets: string[];
  assetPaths?: Map<string, string>;
  warn: (message: string) => void;
  note: (message: string) => void;
  /**
   * Use takumi-js only if it is installed, as `check` does, which writes no pictures but warns
   * about characters no font draws: without it, nothing, rather than stopping the build.
   */
  ifInstalled?: boolean;
}

/**
 * Loads Takumi and the fonts for a site with `socialImages`. Without `url`, a picture can't be
 * linked, so there are none, with a warning. Without Takumi, or with a version plainnib doesn't
 * work with, the build stops and says how to install it; with `ifInstalled`, there are none.
 */
export async function loadSocialImages(options: SocialImagesOptions): Promise<SocialImages | undefined> {
  const { config, setting, urls, folder, files, warn, note } = options;
  if (!config.url) {
    warn(
      `${CONFIG_FILE} has "socialImages", but link previews need full addresses for their pictures, so no pictures were made. ` +
        'Add "url", where the site will live, such as "https://example.com/docs/".',
    );
    return undefined;
  }
  const written = setting.fonts.length > 0 ? '"socialImages": {"font": …}' : '"socialImages": true';
  const need = { feature: 'Drawing preview pictures', setting: written, folder };
  const found = options.ifInstalled ? findExtraIfInstalled(TAKUMI, need) : findExtra(TAKUMI, need);
  if (!found) return undefined;
  let module: { Renderer?: new () => TakumiRenderer };
  try {
    module = (await importExtraPath(found, './node')) as typeof module;
  } catch (error) {
    if (options.ifInstalled) return undefined;
    throw error;
  }
  if (typeof module.Renderer !== 'function') {
    if (options.ifInstalled) return undefined;
    throw new Error(`takumi-js ${found.version} in ${found.folder} has no Renderer in takumi-js/node, which plainnib uses to draw preview images.`);
  }
  const renderer = new module.Renderer();
  // Fonts are tried in the order the setting names them, then Takumi's own.
  for (const file of socialFontFiles(setting, files)) {
    let bytes: Uint8Array;
    try {
      const read = files.readStart(file, MAX_FONT_BYTES);
      if (!read.whole) throw new Error(`points to ${file}, which is larger than ${MAX_FONT_BYTES / 1024 / 1024} MB, the most a font file can be`);
      bytes = read.bytes;
    } catch (error) {
      throw new Error(`${CONFIG_FILE}: the font in "socialImages" ${(error as Error).message}.`);
    }
    try {
      await renderer.registerFont({ data: bytes });
    } catch (error) {
      throw new Error(`${CONFIG_FILE}: the font ${file} in "socialImages" can't be read by Takumi: ${messageOf(error)}.`);
    }
  }
  const images = await readLogo(renderer, options);
  const { colours } = options;
  const accent = config.accent?.light ?? colours.accent;
  const siteTitle = clip(config.title, MAX_TITLE);
  const cards: Card[] = [];

  const draw = (card: Card) =>
    renderer.render(cardHtml(card, { siteTitle, accent, background: colours.background, text: colours.text, muted: colours.muted, logo: images.length > 0 }), {
      ...SOCIAL_IMAGE_SIZE,
      images,
      lang: card.page.language,
    });

  return {
    imageFor(page, title) {
      if (page.image) return undefined;
      const path = socialImagePath(page.untranslated ? page.basePath : page.path);
      if (!page.untranslated) {
        cards.push({ page, path, title: clip(title, MAX_TITLE), description: clip(page.description || config.description, MAX_DESCRIPTION) });
      }
      const alt = title === config.title ? title : `${title} | ${config.title}`;
      return { url: urls.absolute(path), ...SOCIAL_IMAGE_SIZE, alt };
    },
    async check() {
      const characters = new Set<string>();
      for (const text of [siteTitle, ...cards.flatMap((card) => [card.title, card.description])]) {
        for (const character of text) if (!/[\s\p{C}]/u.test(character)) characters.add(character);
      }
      const missing = await missingCharacters(renderer, [...characters].join(''));
      if (missing.length === 0) return [];
      const lacking = (text: string) => missing.filter((character) => text.includes(character));
      const fix = `Add a font file that has them to "socialImages" in ${CONFIG_FILE}, such as {"font": "fonts/NotoSans.ttf"}.`;
      const warnings: string[] = [];
      const site = lacking(siteTitle);
      if (site.length > 0) warnings.push(`${CONFIG_FILE}: the site's title has characters that no font draws in the preview pictures, so they show as boxes: ${listed(site)}. ${fix}`);
      for (const card of cards) {
        const own = lacking(`${card.title}\n${card.description}`);
        if (own.length === 0) continue;
        const file = card.page.generated?.from ?? card.page.file;
        warnings.push(`${file}: the preview picture of ${slashed(card.page.path)} has characters that no font draws, so they show as boxes: ${listed(own)}. ${fix}`);
      }
      return warnings;
    },
    files() {
      return cards.map((card) => [card.path, { make: () => draw(card) }]);
    },
  };
}

/** A sign that Takumi has said which characters no font draws, which stops the reading there. */
class Missing {
  readonly characters: string[];
  constructor(characters: string[]) {
    this.characters = characters;
  }
}

/**
 * The characters of `text` that no font draws, Takumi's own included, as Takumi works them out
 * before drawing. It hands them to `loadFallbackFonts`, which here stops the reading, so nothing
 * is drawn and Takumi prints nothing.
 */
async function missingCharacters(renderer: TakumiRenderer, text: string): Promise<string[]> {
  if (text === '') return [];
  try {
    await renderer.prepare(`<div>${esc(text)}</div>`, {
      loadFallbackFonts: (characters) => {
        throw new Missing(characters);
      },
    });
  } catch (error) {
    if (error instanceof Missing) return error.characters;
    throw error;
  }
  return [];
}

/**
 * The logo for the pictures: the light one, as the pictures are light, when it is a file in the
 * content folder that Takumi can draw. PNG, JPEG, WebP, GIF and SVG can be; AVIF can't. A logo at
 * a web address is left out, as the build fetches nothing, and so is one Takumi can't draw, with a note.
 */
async function readLogo(renderer: TakumiRenderer, { config, files, assets, assetPaths, warn, note }: SocialImagesOptions): Promise<{ src: string; data: Uint8Array }[]> {
  const logo = config.logo?.light;
  if (logo === undefined || logo.trim() === '') return [];
  const leftOut = `so the preview pictures leave it out`;
  if (/^[a-z][a-z\d+.-]*:|^\/\//i.test(logo)) {
    note(`${CONFIG_FILE}: the logo ${logo} is a web address, ${leftOut}: they show a logo only from a file in the content folder.`);
    return [];
  }
  // The logo is a path in the site, which a file of the content folder is served at.
  const path = posix.normalize(logo.replaceAll('\\', '/').replace(/^\/+/, ''));
  const file = assets.find((asset) => (assetPaths?.get(asset) ?? asset) === path);
  if (file === undefined) {
    warn(`${CONFIG_FILE}: the logo ${logo} isn't a file in the content folder, ${leftOut}.`);
    return [];
  }
  let read: { bytes: Uint8Array; whole: boolean };
  try {
    read = files.readStart(file, MAX_LOGO_BYTES);
  } catch (error) {
    warn(`${CONFIG_FILE}: the logo ${logo} ${messageOf(error)}, ${leftOut}.`);
    return [];
  }
  if (!read.whole) {
    note(`${CONFIG_FILE}: the logo ${logo} is larger than ${MAX_LOGO_BYTES / 1024 / 1024} MB, ${leftOut}.`);
    return [];
  }
  const images = [{ src: 'plainnib-logo', data: read.bytes }];
  try {
    await renderer.render('<img src="plainnib-logo" style="width:32px;height:32px">', { width: 32, height: 32, images });
  } catch (error) {
    note(`${CONFIG_FILE}: Takumi can't draw the logo ${logo} (${messageOf(error)}), ${leftOut}. A PNG, JPEG, WebP, GIF or SVG file works.`);
    return [];
  }
  return images;
}

/** What the template shows the same on every picture. */
/** The colours pictures are drawn in, as `#rrggbb`: the theme's, in light mode. */
export interface PictureColours {
  background: string;
  text: string;
  muted: string;
  accent: string;
}

interface Look extends PictureColours {
  siteTitle: string;
  /** Whether there is a logo, named `plainnib-logo`. */
  logo: boolean;
}

/**
 * The picture's HTML: a band of the accent colour along the top; the logo and the site's title in
 * the accent colour; and at the foot, the page's title, large, and its description. A title or
 * description too long for its lines ends in "…". The title is smaller the longer it is.
 */
function cardHtml(card: Card, look: Look): string {
  const width = widthOf(card.title);
  const size = width <= 30 ? 76 : width <= 60 ? 64 : 54;
  const clamp = (lines: number) => `line-clamp:${lines};overflow:hidden;text-overflow:ellipsis`;
  // The home page's title is often the site's, which then shows once.
  const siteTitle = card.title === look.siteTitle ? '' : look.siteTitle;
  const header = [
    look.logo ? '<img src="plainnib-logo" style="height:64px;max-width:360px;object-fit:contain">' : '',
    siteTitle ? `<div style="font-size:34px;font-weight:600;color:${look.accent};${clamp(1)}">${esc(siteTitle)}</div>` : '',
  ].join('');
  return [
    `<div lang="${esc(card.page.language)}" style="display:flex;flex-direction:column;justify-content:space-between;width:100%;height:100%;`,
    `padding:64px 80px 72px;background:${look.background};color:${look.text};border-top:16px solid ${look.accent}">`,
    `<div style="display:flex;align-items:center;gap:24px;height:64px">${header}</div>`,
    '<div style="display:flex;flex-direction:column;gap:24px">',
    `<div style="font-size:${size}px;font-weight:700;line-height:1.15;${clamp(3)}">${esc(card.title)}</div>`,
    card.description ? `<div style="font-size:32px;line-height:1.4;color:${look.muted};${clamp(2)}">${esc(card.description)}</div>` : '',
    '</div>',
    '</div>',
  ].join('');
}

/** Characters as wide as two Latin letters: Chinese, Japanese and Korean, and full-width forms. */
const WIDE = /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦\u{20000}-\u{3fffd}]/u;

/** How wide a text is, counting a Latin letter as 1. */
function widthOf(text: string): number {
  let width = 0;
  for (const character of text) width += WIDE.test(character) ? 2 : 1;
  return width;
}

/**
 * Text for a picture: on one line, with accented letters written one way, and cut at a word near
 * `max` characters, with "…", so a very long one costs Takumi no time. The template cuts it to fit.
 */
function clip(text: string, max: number): string {
  const line = text.normalize('NFC').replace(/\s+/g, ' ').trim();
  const characters = [...line];
  if (characters.length <= max) return line;
  const cut = characters.slice(0, max - 1).join('');
  const space = cut.lastIndexOf(' ');
  return `${space > cut.length / 2 ? cut.slice(0, space) : cut}…`;
}

/** Characters for a message: the first 12, then how many more. */
function listed(characters: string[]): string {
  const more = characters.length - 12;
  return `"${characters.slice(0, 12).join('')}"${more > 0 ? ` and ${more} more` : ''}`;
}

function messageOf(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).trim().replace(/\.$/, '');
}
