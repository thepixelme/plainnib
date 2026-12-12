import { lstatSync, readdirSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { isAbsolute, join, posix, resolve } from 'node:path';
import { addressPartProblem } from './content/load.ts';
import { encodePath, isScriptUrl } from './util.ts';

export const CONFIG_FILE = 'plainnib.json';

/** A value with one form for light mode and one for dark mode. */
export interface LightDark {
  light: string;
  dark: string;
}

/** A link in the header, or a button on a home page: a full address or a path in the site. */
export interface NavLink {
  text: string;
  href: string;
}

export interface Banner {
  text: string;
  href?: string;
  /** With an id, readers can close the banner; a new id shows it again. */
  id?: string;
}

/** Settings from `plainnib.json`, next to the content. Every field is optional. */
export interface SiteConfig {
  title: string;
  description: string;
  /** Where the site will live, e.g. `https://example.com/docs/`. Sets full URLs and the sub-path. */
  url?: string;
  /** Path or URL of a logo image, shown before the title; it can differ in dark mode. */
  logo?: LightDark;
  /** The project's GitHub repository: a link in the header and, in the object form, edit links and stars. */
  github?: GitHubSetting;
  /**
   * The picture link previews show for pages without an `image` of their own: a file in the
   * content folder, written relative to it, or a full `https://` address.
   */
  image?: string;
  /** Links shown in the header, and in the menu on phones. */
  links: NavLink[];
  /** A message shown above the header on every page. */
  banner?: Banner;
  /** The theme: Airy, plainnib's own, unless the `theme` setting names another. */
  theme: ThemeSetting;
  /** The accent colour, as `#rrggbb` for each mode, from `theme.accent`. */
  accent?: LightDark;
  /**
   * Light and dark mode, from `theme.mode` and `theme.switch`: where a reader who hasn't chosen
   * starts, and what the switch offers. Left out when both are the defaults, so pages stay as before.
   */
  modes?: ColourModes;
  /** Show "Built with plainnib" in the footer. Default: true. */
  credit: boolean;
  /** Show when each page was last changed, from git. Default: false. */
  lastUpdated: boolean;
  /**
   * Show each page's history from git, under the page: who changed its file, and its last 10
   * changes. Default: false, because it publishes names and commit messages.
   */
  pageHistory: boolean;
  /** Show "Copy Markdown" and the "Open in" links by each page's title. Default: true. */
  pageActions: boolean;
  /** Give every code block a button that copies its code. Default: true. */
  codeCopy: boolean;
  /** Let readers click an image shown smaller than its real size to see it full size. Default: true. */
  imageZoom: boolean;
  /** Search settings: `{"server": true}` has pages ask the site's search endpoint. */
  search: SearchSetting;
  /**
   * "Was this page helpful?" under each page: answers are posted to an address, or fill in a new
   * GitHub issue. Default: off.
   */
  feedback?: FeedbackSetting;
  /** API reference pages made from OpenAPI files. Default: none. */
  openapi: OpenApiSetting[];
  /** Pages made from AsyncAPI files. Default: none. */
  asyncapi: AsyncApiSetting[];
  /** Pages made from GraphQL schemas. Default: none. */
  graphql: GraphQlSetting[];
  /** Pages made from griffe's JSON for Python packages. Default: none. */
  python: PythonSetting[];
  /**
   * Folders in the content folder, written relative to it, whose `.html` files become pages: read
   * with the `parse5` package, which the site installs, and written out again from an allow-list
   * (see src/html/). The files themselves aren't copied into the site. Default: none. Each is
   * checked against the content folder when it is read, by `htmlFoldersOnDisk`.
   */
  html: string[];
  /**
   * A JSON Schema for the keys pages add to their frontmatter: the path of a JSON or YAML file in
   * the content folder, written relative to it, or the schema itself. Default: none.
   */
  frontmatter?: string | Record<string, unknown>;
  /** The languages the content is written in, and how files say theirs. Default: none, one language. */
  i18n?: I18nSetting;
  /**
   * The docs' versions, newest first: the current docs, then each copy in `versions/`, and versions
   * hosted elsewhere. Default: none, one version.
   */
  versions?: VersionSetting[];
  /**
   * Draw TeX between dollar signs, and in `math` code blocks, as math, at build time. Needs the
   * `temml` package, which the site installs. Default: false, because dollar signs are common in docs.
   */
  math: boolean;
  /**
   * Draw `mermaid` code blocks as diagrams, with Mermaid in the reader's browser. Needs the
   * `mermaid` package, which the site installs. Default: false.
   */
  mermaid: boolean;
  /**
   * Draw a preview picture for each page without an `image` of its own, when the site is built.
   * Needs `url`, and the `takumi-js` package, which the site installs. Default: off.
   */
  socialImages?: SocialImagesSetting;
  /**
   * Folders besides the content folder whose TypeScript files `<AutoTypeTable>` may read, such as a
   * package's own source: `["../src"]`. Written relative to the settings file, as in it. Default: none.
   */
  typeSources: string[];
  /**
   * Stylesheets of the site's own: CSS files in the content folder, written relative to it, linked
   * from every page after plainnib's own, in this order. Default: none.
   */
  styles: string[];
  /**
   * Scripts of the site's own: JavaScript files in the content folder, written relative to it,
   * loaded on every page as modules, after plainnib's own, in this order. Default: none.
   */
  scripts: string[];
  /**
   * How the frame around every page looks: the header, the sidebar and the table of contents. It
   * changes nothing in the pages' content. Default: `{"name": "docs", "tabs": "sidebar"}`, the look
   * of plainnib's own docs.
   */
  frame: FrameSetting;
  /**
   * Offer the MCP server's tools, and one that opens a page, to the agent in the reader's browser,
   * through WebMCP, which no browser ships to everyone yet. Default: off.
   */
  webmcp?: WebMcpSetting;
}

/** The `webmcp` setting: `true`, or `{"trialTokens": […]}`. */
export interface WebMcpSetting {
  /**
   * Origin trial tokens from Chrome's and Edge's trial pages, written into each page's head, so
   * readers on those browsers get the tools without turning on a flag.
   */
  trialTokens: string[];
}

/** The layouts `frame` can name. `docs` is the default, and adds nothing to the pages. */
export const FRAMES = ['docs', 'notebook', 'spacious', 'glass', 'flux'] as const;

/** A layout of the frame around every page. */
export type FrameName = (typeof FRAMES)[number];

/** The `frame` setting: `"notebook"`, or `{"name": "notebook", "tabs": "header"}`. */
export interface FrameSetting {
  name: FrameName;
  /**
   * Where the links to the tabs are. `header`: in the header, written out, with only the current
   * tab's pages in the sidebar; the default with `docs`, whose header bar holds them, and with
   * `notebook` a second row of the header. `sidebar`: at the top of the sidebar, under a switcher;
   * the default with the other layouts.
   */
  tabs: 'sidebar' | 'header';
}

/** The `socialImages` setting: `true`, or `{"font": …}`. */
export interface SocialImagesSetting {
  /** Font files for text the built-in font lacks, relative to the settings file, in the order they are tried. */
  fonts: string[];
}

/** The `i18n` setting. */
export interface I18nSetting {
  /** The language of files that don't name one. Its pages' addresses have no language in front. */
  defaultLanguage: string;
  /** Every language, the default one included, as codes such as `vi` or `pt-BR`. */
  languages: string[];
  /** `dot`: a translation sits beside its page, `install.vi.md` beside `install.md`. `dir`: each language has a folder, `vi/install.md`. Default: `dot`. */
  parser: 'dot' | 'dir';
  /** Each language's name, such as `{"vi": "Tiếng Việt"}`. A language without one is called by the name its language gives it, or else by its code. */
  names: Record<string, string>;
  /**
   * The words plainnib writes into pages, in each language: `{"vi": {"toc.title": "Trên trang này"}}`,
   * or the path of a JSON or YAML file holding that, relative to the content folder. Checked at build time.
   */
  text?: string | Record<string, unknown>;
}

/** One entry of the `versions` setting, read. */
export interface VersionSetting {
  /** Its name, which starts its pages' addresses unless it is the default: `1.x`. */
  name: string;
  /** What the menu and the notices call it: `label`, in the default language when it gives one for each, or else its name. */
  label: string;
  /** With translations, what the menu and the notices call it in each language, when `label` gives one for each, by language code. */
  labels?: Record<string, string>;
  /** For a version built and hosted elsewhere, its address: it is in the menu, and nothing more. */
  url?: string;
  /** Set on the default version, whose pages' addresses have no prefix: the entry marked `default`, or else the first. */
  default: boolean;
  /**
   * The notice on its pages. Unset, it follows its place: before the default version, it isn't
   * released yet, and after it, it is no longer maintained. `none` turns the notice off.
   */
  banner?: 'none' | 'unreleased' | 'unmaintained';
  /** Ask search engines to leave its pages out. Default: false. */
  noIndex: boolean;
}

/** The folder in the content folder that holds the copies of the docs' versions, each in a folder named after it. */
export const VERSIONS_FOLDER = 'versions';

/**
 * The files the build writes at the top of a site, whatever its pages: the home page and its
 * Markdown copy, the "not found" page, the llms files, the feed of a changelog home page, and the
 * file that has GitHub Pages serve folders starting with `_`. The build writes them by these
 * names, and a version can't have one, since its pages' folder would be where the file is.
 */
export const TOP_FILES = {
  home: 'index.html',
  homeMarkdown: 'index.md',
  notFound: '404.html',
  llms: 'llms.txt',
  llmsFull: 'llms-full.txt',
  feed: 'rss.xml',
  noJekyll: '.nojekyll',
} as const;

/**
 * A language code, which becomes part of page addresses: a language in 2 or 3 small letters, then
 * optionally a script in 4 letters and a region in 2 capitals or 3 digits: `vi`, `pt-BR`, `zh-Hans`, `zh-Hant-TW`.
 */
export const LANGUAGE_CODE = /^[a-z]{2,3}(?:-[A-Z][a-z]{3})?(?:-(?:[A-Z]{2}|\d{3}))?$/;

/** The `search` setting. */
export interface SearchSetting {
  /**
   * `true`: pages ask `<base>_plainnib/search`, which `serve`, `dev` and `createDocsSearchHandler`
   * answer, instead of downloading the whole index. An address, such as
   * `https://search.example.com/docs`: pages ask it instead, with the same query, and expect the
   * same answer. Either way, if it doesn't answer, they download the index as before. Default: false.
   */
  server: boolean | string;
  /**
   * A hosted search service that pages ask instead, with the records `plainnib search upload`
   * sends it. Default: none.
   */
  service?: SearchService;
}

/**
 * A hosted search service, as the `search.service` setting names it. Every page carries it, so it
 * holds only what browsers need: where the index is, and the key that can only search it. The key
 * that can write is read from the environment by `plainnib search upload`, never from the settings.
 */
export type SearchService =
  | { name: 'algolia'; app: string; index: string; searchKey: string }
  | { name: 'meilisearch'; host: string; index: string; searchKey: string }
  | { name: 'typesense'; host: string; collection: string; searchKey: string };

/** The services `search.service` can name. */
export const SEARCH_SERVICES = ['algolia', 'meilisearch', 'typesense'] as const;

/**
 * The `feedback` setting, read. `{"url": …}` has the browser post each answer there as JSON.
 * `{"github": true}` is read as `repo`, the `github` setting's repository, where the reader's
 * answer fills in a new issue.
 */
export type FeedbackSetting = { url: string } | { repo: string };

/**
 * The `github` setting. Written as a string, it is only the header link. Written as an object,
 * `{"repo": "owner/name", …}`, it can also add edit links and the star count.
 */
export interface GitHubSetting {
  /** The header link: the address written in the string form, or the repository's page. */
  href: string;
  /** The repository as `owner/name`. Only the object form has one. */
  repo?: string;
  /** The branch edit links open. Unset, it is the branch checked out, read from git. */
  branch?: string;
  /** The content folder's path in the repository, without slashes at either end; `''` is its top. Unset, it is read from git. */
  folder?: string;
  /** Show "Edit this page on GitHub" on each page. Default: false. */
  edit: boolean;
  /** Show the repository's star count by the header link, fetched by the reader's browser. Default: false. */
  stars: boolean;
}

/**
 * What every entry of an API setting has: the API file, and the folder its pages are made in.
 * Each setting adds keys of its own (see `API_SETTINGS`).
 */
export interface ApiEntry {
  /** The API file, relative to the content folder and inside it, such as `api/openapi.yaml`. */
  file: string;
  /** The folder the pages go in, relative to the content folder, such as `reference/api`. No slashes at either end. */
  folder: string;
}

/** One entry of `openapi`: an OpenAPI file, and the folder its pages are made in. */
export interface OpenApiSetting extends ApiEntry {
  /** One page per tag (the default), or one per operation. */
  per: 'tag' | 'operation';
  /** Show the "Try it" panel under each operation. Default: true. */
  tryIt: boolean;
  /**
   * Put an overview page at the top of the entry's folder: the API's version, description and
   * servers, and a link to each of its pages. Set only when the entry says `true`.
   */
  overview?: true;
}

/** One entry of `asyncapi`: an AsyncAPI file, and the folder its pages are made in. */
export interface AsyncApiSetting extends ApiEntry {
  /** One page per operation (the default), or one per tag. */
  per: 'operation' | 'tag';
}

/** One entry of `graphql`: a GraphQL schema, and the folder its pages are made in. */
export interface GraphQlSetting extends ApiEntry {
  /** A file of named operations, relative to the content folder and inside it, each the example on the pages of the fields it uses. */
  examples?: string;
  /** Make a page for each named type. Default: false. */
  types: boolean;
  /** The address the "Try it" panel sends queries to: a full https:// address, or http:// to this computer for testing. Default: no panel. */
  tryIt?: string;
}

/** One entry of `python`: griffe's JSON for a Python package, and the folder its pages are made in. */
export interface PythonSetting extends ApiEntry {
  /**
   * The folder in the repository that holds the package, such as `src`, for links to the source
   * on GitHub, without slashes at either end; `''` is the repository's top. Default: `''`.
   */
  source: string;
  /** Show names that start with `_`, which are left out by default. Default: false. */
  private: boolean;
}

const STRING_FIELDS = ['title', 'description', 'url', 'image'] as const;
const HEX_COLOUR = /^#(?:[\da-f]{3}|[\da-f]{6})$/i;

export async function loadConfig(folder: string): Promise<SiteConfig> {
  const file = join(folder, CONFIG_FILE);
  let raw: unknown = {};
  try {
    raw = JSON.parse(await readFile(file, 'utf8'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw new Error(`Could not read ${CONFIG_FILE}: ${(error as Error).message}`);
    }
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Error(`${CONFIG_FILE} must hold a JSON object.`);
  }
  const input = raw as Record<string, unknown>;
  for (const key of STRING_FIELDS) {
    if (input[key] !== undefined && typeof input[key] !== 'string') {
      throw new Error(`${CONFIG_FILE}: "${key}" must be a string.`);
    }
  }
  for (const key of ['credit', 'lastUpdated', 'pageHistory', 'pageActions', 'codeCopy', 'imageZoom', 'math', 'mermaid'] as const) {
    if (input[key] !== undefined && typeof input[key] !== 'boolean') {
      throw new Error(`${CONFIG_FILE}: "${key}" must be true or false.`);
    }
  }
  if (typeof input.url === 'string') {
    try {
      const url = new URL(input.url);
      if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('not http');
    } catch {
      throw new Error(`${CONFIG_FILE}: "url" must be a full http(s) address, such as https://example.com/docs/.`);
    }
  }
  const config: SiteConfig = {
    title: (input.title as string | undefined) ?? 'Documentation',
    description: (input.description as string | undefined) ?? '',
    url: input.url as string | undefined,
    links: readLinks(input.links, 'links'),
    credit: (input.credit as boolean | undefined) ?? true,
    lastUpdated: (input.lastUpdated as boolean | undefined) ?? false,
    pageHistory: (input.pageHistory as boolean | undefined) ?? false,
    pageActions: (input.pageActions as boolean | undefined) ?? true,
    codeCopy: (input.codeCopy as boolean | undefined) ?? true,
    imageZoom: (input.imageZoom as boolean | undefined) ?? true,
    math: input.math === true,
    mermaid: input.mermaid === true,
    search: readSearch(input.search),
    openapi: readApiSetting(input.openapi, 'openapi'),
    asyncapi: readApiSetting(input.asyncapi, 'asyncapi'),
    graphql: readApiSetting(input.graphql, 'graphql'),
    python: readApiSetting(input.python, 'python'),
    html: readHtmlFolders(input.html),
    ...readFrontmatter(input.frontmatter),
    typeSources: readTypeSources(input.typeSources, folder),
    styles: readSiteFiles(input.styles, 'styles', /\.css$/i, 'CSS files', 'theme/site.css'),
    scripts: readSiteFiles(input.scripts, 'scripts', /\.m?js$/i, 'JavaScript files (.js or .mjs)', 'theme/site.js'),
    frame: readFrame(input.frame),
    theme: { name: 'airy', fonts: true },
  };
  const i18n = readI18n(input.i18n);
  if (i18n) config.i18n = i18n;
  const versions = readVersions(input.versions, folder, i18n);
  if (versions) config.versions = versions;
  const socialImages = readSocialImages(input.socialImages);
  if (socialImages) config.socialImages = socialImages;
  const webmcp = readWebMcp(input.webmcp);
  if (webmcp) config.webmcp = webmcp;
  if (input.logo !== undefined) config.logo = readLightDark(input.logo, 'logo', 'a path to an image');
  if (input.banner !== undefined) config.banner = readBanner(input.banner);
  const github = readGitHub(input.github);
  if (github) config.github = github;
  const feedback = readFeedback(input.feedback, github);
  if (feedback) config.feedback = feedback;
  const image = typeof input.image === 'string' ? input.image.trim() : '';
  if (image) {
    if (!isPictureForm(image)) {
      throw new Error(`${CONFIG_FILE}: "image" must be a file in the content folder, written relative to it, such as "images/preview.png", or a full https:// address, not ${JSON.stringify(input.image)}.`);
    }
    config.image = image;
  }
  // These links are on every page, so one that would run code stops the build.
  const links = [...config.links.map((link) => link.href), config.banner?.href, config.github?.href];
  if (links.some((href) => href !== undefined && isScriptUrl(href))) {
    throw new Error(`${CONFIG_FILE}: a link in the settings is a javascript: link, which would run code. Use a web address or a path.`);
  }
  if (input.theme !== undefined) {
    const theme = typeof input.theme === 'string' ? { name: input.theme } : input.theme;
    if (!isObject(theme)) {
      throw new Error(`${CONFIG_FILE}: "theme" must be a theme's name, such as "mono", or an object, such as {"name": "mono", "accent": "#0b6bcb"}.`);
    }
    for (const key of Object.keys(theme)) {
      if (!THEME_KEYS.includes(key)) throw new Error(`${CONFIG_FILE}: "theme" has "${key}", which isn't one of its settings: ${THEME_KEYS.map((k) => `"${k}"`).join(', ')}.`);
    }
    if (theme.name !== undefined) {
      if (typeof theme.name !== 'string' || theme.name.trim() === '') {
        throw new Error(`${CONFIG_FILE}: "theme.name" must be a theme's name, such as "mono", an npm package, or a folder such as "./brand".`);
      }
      config.theme.name = theme.name.trim();
    }
    if (theme.fonts !== undefined) {
      if (typeof theme.fonts !== 'boolean') throw new Error(`${CONFIG_FILE}: "theme.fonts" must be true or false.`);
      config.theme.fonts = theme.fonts;
    }
    const modes = readModes(theme.mode, theme.switch);
    if (modes) config.modes = modes;
    const accent = theme.accent;
    if (accent !== undefined) {
      config.accent = readLightDark(accent, 'theme.accent', 'a colour such as "#0b6bcb"');
      for (const colour of [config.accent.light, config.accent.dark]) {
        if (!HEX_COLOUR.test(colour)) {
          throw new Error(`${CONFIG_FILE}: "theme.accent" must use colours written as #rgb or #rrggbb, not ${colour}.`);
        }
      }
    }
  }
  return config;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The settings `theme` takes as an object. */
const THEME_KEYS = ['name', 'accent', 'fonts', 'mode', 'switch'];

/** The modes a page can be in: `system` follows the reader's computer. */
export const COLOUR_MODES = ['light', 'system', 'dark'] as const;
export type ColourMode = (typeof COLOUR_MODES)[number];

/** Where a reader who hasn't chosen starts, and the modes the switch offers, in the switch's order. */
export interface ColourModes {
  start: ColourMode;
  offered: ColourMode[];
}

const isMode = (value: unknown): value is ColourMode => typeof value === 'string' && (COLOUR_MODES as readonly string[]).includes(value);

/**
 * Reads `theme.mode` and `theme.switch`. Nothing when both are the defaults: start as the
 * reader's computer is, and offer every mode. Without `mode`, a switch with no "system" starts on
 * its first mode.
 */
function readModes(mode: unknown, offer: unknown): ColourModes | undefined {
  const names = COLOUR_MODES.map((name) => `"${name}"`).join(', ');
  if (mode !== undefined && !isMode(mode)) throw new Error(`${CONFIG_FILE}: "theme.mode" must be one of ${names}.`);
  let offered: ColourMode[] = [...COLOUR_MODES];
  if (offer !== undefined) {
    if (!Array.isArray(offer) || offer.length === 0 || !offer.every(isMode)) {
      throw new Error(`${CONFIG_FILE}: "theme.switch" must be a list of the modes readers can choose, from ${names}, such as ["light", "dark"].`);
    }
    if (new Set(offer).size !== offer.length) throw new Error(`${CONFIG_FILE}: "theme.switch" names a mode twice.`);
    offered = COLOUR_MODES.filter((name) => offer.includes(name));
  }
  const start = mode ?? (offered.includes('system') ? 'system' : (offer as ColourMode[])[0]!);
  if (!offered.includes(start)) {
    throw new Error(`${CONFIG_FILE}: "theme.mode" is "${start}", which "theme.switch" doesn't offer. Add it to the switch, or start on one it offers.`);
  }
  return start === 'system' && offered.length === COLOUR_MODES.length ? undefined : { start, offered };
}

/** What the `theme` setting chose. */
export interface ThemeSetting {
  /** `airy`, a short name such as `mono`, an npm package's name, or a folder such as `./brand`. */
  name: string;
  /** Whether to serve the theme's fonts; with false, pages use the computer's own. Default: true. */
  fonts: boolean;
}

/** Reads `"value"` or `{"light": "value", "dark": "value"}`. */
function readLightDark(value: unknown, key: string, what: string): LightDark {
  if (typeof value === 'string') return { light: value, dark: value };
  if (isObject(value) && typeof value.light === 'string' && typeof value.dark === 'string') {
    return { light: value.light, dark: value.dark };
  }
  throw new Error(`${CONFIG_FILE}: "${key}" must be ${what}, or {"light": …, "dark": …}.`);
}

/** Reads a list of `{"text": …, "href": …}`. */
export function readLinks(value: unknown, key: string, file = CONFIG_FILE): NavLink[] {
  if (value === undefined) return [];
  const ok =
    Array.isArray(value) &&
    value.every((item) => isObject(item) && typeof item.text === 'string' && typeof item.href === 'string');
  if (!ok) throw new Error(`${file}: "${key}" must be a list of {"text": …, "href": …}.`);
  return (value as Record<string, string>[]).map((item) => ({ text: item.text ?? '', href: item.href ?? '' }));
}

/** Each API setting's entries, by the setting's name. */
export interface ApiSettings {
  openapi: OpenApiSetting[];
  asyncapi: AsyncApiSetting[];
  graphql: GraphQlSetting[];
  python: PythonSetting[];
}

/** The name of a setting that makes pages from API files, such as `openapi`. */
export type ApiSettingName = keyof ApiSettings;

/** How one API setting is written, and how its own keys are read. */
export interface ApiSettingRules<Entry extends ApiEntry = ApiEntry> {
  /** What its files are called in messages, such as `OpenAPI`. */
  kind: string;
  /** "a" or "an", before the setting's name and before `kind`: "an OpenAPI file", "a GraphQL file". */
  article: 'a' | 'an';
  /** A file and a folder to show in messages, such as `api/openapi.yaml` and `reference/api`. */
  file: string;
  folder: string;
  /** The keys of its own, besides "file" and "folder". */
  keys: string[];
  /** Those of its own keys that name a file in the content folder, which `plainnib version` points at the copy. */
  paths: string[];
  /**
   * Reads and checks the keys of its own. `at` names the entry in messages, such as `"openapi[0]"`,
   * and `path` reads a key that names a file or folder inside the content folder.
   */
  read: (item: Record<string, unknown>, at: string, path: (key: string, example: string) => string) => Omit<Entry, keyof ApiEntry>;
}

/**
 * The settings that make pages from API files, in the order the build reads them, each with its
 * rules. A reader of a new kind of file joins by adding its name here, to `ApiSettings`, and to the
 * readers in src/api/readers.ts: the settings file, the build and `plainnib version` all go by this list.
 */
export const API_SETTINGS: { [Name in ApiSettingName]: ApiSettingRules<ApiSettings[Name][number]> } = {
  openapi: {
    kind: 'OpenAPI',
    article: 'an',
    file: 'api/openapi.yaml',
    folder: 'reference/api',
    keys: ['per', 'tryIt', 'overview'],
    paths: [],
    read: (item, at) => {
      if (item.per !== undefined && item.per !== 'tag' && item.per !== 'operation') {
        throw new Error(`${CONFIG_FILE}: ${at}."per" must be "tag" (one page per tag) or "operation" (one page per operation), not ${JSON.stringify(item.per)}.`);
      }
      for (const key of ['tryIt', 'overview']) {
        if (item[key] !== undefined && typeof item[key] !== 'boolean') throw new Error(`${CONFIG_FILE}: ${at}."${key}" must be true or false.`);
      }
      // Without "overview", an entry reads as it did before the key was added, so its pages are as they were.
      return { per: item.per === 'operation' ? 'operation' : 'tag', tryIt: item.tryIt !== false, ...(item.overview === true ? { overview: true as const } : {}) };
    },
  },
  asyncapi: {
    kind: 'AsyncAPI',
    article: 'an',
    file: 'api/events.yaml',
    folder: 'reference/events',
    keys: ['per'],
    paths: [],
    read: (item, at) => {
      if (item.per !== undefined && item.per !== 'operation' && item.per !== 'tag') {
        throw new Error(`${CONFIG_FILE}: ${at}."per" must be "operation" (one page per operation) or "tag" (one page per tag), not ${JSON.stringify(item.per)}.`);
      }
      return { per: item.per === 'tag' ? 'tag' : 'operation' };
    },
  },
  graphql: {
    kind: 'GraphQL',
    article: 'a',
    file: 'api/schema.graphql',
    folder: 'reference/graphql',
    keys: ['examples', 'types', 'tryIt'],
    paths: ['examples'],
    read: (item, at, path) => {
      if (item.types !== undefined && typeof item.types !== 'boolean') {
        throw new Error(`${CONFIG_FILE}: ${at}."types" must be true or false.`);
      }
      const read: Omit<GraphQlSetting, keyof ApiEntry> = { types: item.types === true };
      if (item.examples !== undefined) read.examples = path('examples', 'api/examples.graphql');
      if (item.tryIt !== undefined) read.tryIt = readTryItAddress(item.tryIt, at);
      return read;
    },
  },
  python: {
    kind: 'griffe',
    article: 'a',
    file: 'api/mypackage.json',
    folder: 'reference/python',
    keys: ['source', 'private'],
    // `source` is a folder of the repository, not of the content folder, so a version's copy keeps it.
    paths: [],
    read: (item, at) => {
      let source = '';
      if (item.source !== undefined) {
        const folder = typeof item.source === 'string' ? repoFolder(item.source) : undefined;
        if (folder === undefined) {
          const not = typeof item.source === 'string' ? `, not ${JSON.stringify(item.source)}` : '';
          throw new Error(`${CONFIG_FILE}: ${at}."source" must be the folder in the repository that holds the package, such as "src", or "" for its top${not}.`);
        }
        source = folder;
      }
      if (item.private !== undefined && typeof item.private !== 'boolean') {
        throw new Error(`${CONFIG_FILE}: ${at}."private" must be true or false.`);
      }
      return { source, private: item.private === true };
    },
  },
};

/** The API settings' names, in the order the build reads them. */
export const API_SETTING_NAMES = Object.keys(API_SETTINGS) as ApiSettingName[];

/** Hosts a GraphQL "tryIt" address may name with plain `http://`, for testing on this computer, as the panel allows. */
const TRY_IT_LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/** Reads a GraphQL entry's `tryIt`: a full `https://` address, or `http://` to this computer for testing. */
function readTryItAddress(value: unknown, at: string): string {
  const wanted = `${CONFIG_FILE}: ${at}."tryIt" must be the full https:// address the "Try it" panel sends queries to, such as "https://api.example.com/graphql", or http://localhost for testing`;
  let url: URL | undefined;
  try {
    url = typeof value === 'string' ? new URL(value.trim()) : undefined;
  } catch {
    // Said below.
  }
  const local = url?.protocol === 'http:' && TRY_IT_LOCAL_HOSTS.has(url.hostname);
  if (!url || (url.protocol !== 'https:' && !local)) throw new Error(`${wanted}, not ${JSON.stringify(value)}.`);
  // The address is written into the pages, and browsers refuse to send to one that holds a password.
  if (url.username || url.password) {
    throw new Error(`${CONFIG_FILE}: ${at}."tryIt" has a user name or password in it, which would be in the pages, and browsers won't send to it.`);
  }
  return url.href;
}

/**
 * Reads an API setting, such as `openapi`: a list of `{"file": …, "folder": …}`, each with the
 * setting's own keys. Paths are written relative to the content folder and must stay inside it.
 */
function readApiSetting<Name extends ApiSettingName>(value: unknown, name: Name): ApiSettings[Name] {
  if (value === undefined) return [];
  const rules: ApiSettingRules = API_SETTINGS[name];
  const shape = `{"file": "${rules.file}", "folder": "${rules.folder}"}`;
  const keys = ['file', 'folder', ...rules.keys];
  if (!Array.isArray(value)) throw new Error(`${CONFIG_FILE}: "${name}" must be a list, such as [${shape}].`);
  return value.map((item, i) => {
    const at = `"${name}[${i}]"`;
    if (!isObject(item)) throw new Error(`${CONFIG_FILE}: ${at} must be an object, such as ${shape}.`);
    for (const key of Object.keys(item)) {
      if (!keys.includes(key)) {
        throw new Error(`${CONFIG_FILE}: ${at} has "${key}", which isn't one of its settings: ${keys.map((k) => `"${k}"`).join(', ')}.`);
      }
    }
    const path = (key: string, example: string): string => {
      const raw = item[key];
      if (typeof raw !== 'string' || raw.trim() === '') {
        throw new Error(`${CONFIG_FILE}: ${at} needs "${key}", such as "${example}".`);
      }
      const written = raw.trim().replaceAll('\\', '/');
      const normal = posix.normalize(written).replace(/^\.\/+/, '').replace(/\/+$/, '');
      const outside = normal === '..' || normal.startsWith('../');
      if (written.startsWith('/') || /^[a-z][a-z\d+.-]*:/i.test(written) || outside || normal === '.' || normal === '') {
        throw new Error(`${CONFIG_FILE}: ${at}."${key}" must be a path inside the content folder, written relative to it, such as "${example}", not ${JSON.stringify(raw)}.`);
      }
      return normal;
    };
    const file = path('file', rules.file);
    const folder = path('folder', rules.folder);
    return { file, folder, ...rules.read(item, at, path) };
  }) as ApiSettings[Name];
}

/**
 * Reads `styles` or `scripts`: a list of files in the content folder, written relative to it, each
 * of the kind `pattern` matches. Whether each file is there is checked when the site is built.
 */
function readSiteFiles(value: unknown, key: 'styles' | 'scripts', pattern: RegExp, kind: string, example: string): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || !value.every((item) => typeof item === 'string')) {
    throw new Error(`${CONFIG_FILE}: "${key}" must be a list of ${kind} in the content folder, such as ["${example}"].`);
  }
  const files: string[] = [];
  for (const raw of value as string[]) {
    const written = raw.trim().replaceAll('\\', '/');
    const normal = posix.normalize(written).replace(/^\.\/+/, '');
    const outside = normal === '..' || normal.startsWith('../');
    const hidden = normal.split('/').some((part) => part.startsWith('.') || part === 'node_modules');
    if (written === '' || written.startsWith('/') || /^[a-z][a-z\d+.-]*:/i.test(written) || outside || hidden || normal.endsWith('/')) {
      throw new Error(
        `${CONFIG_FILE}: "${key}" has ${JSON.stringify(raw)}, which isn't a file in the content folder written relative to it, such as "${example}". ` +
          'Files outside it, web addresses, and names starting with "." or in node_modules are left out of the site.',
      );
    }
    if (!pattern.test(normal)) throw new Error(`${CONFIG_FILE}: "${key}" has ${JSON.stringify(raw)}, but it takes ${kind}.`);
    if (!files.includes(normal)) files.push(normal);
  }
  return files;
}

const HTML_EXAMPLE = '["reports"]';

/**
 * Reads `html`: a list of folders in the content folder, written relative to it. The content
 * folder itself can't be one, so that an `.html` file elsewhere is never read as a page by
 * mistake; nor can a folder the walk leaves out, such as one starting with "." or `node_modules`.
 * Whether each is there is checked when the content folder is read (see `htmlFoldersOnDisk`), so a
 * site made from API files, which ignores the setting, doesn't stop on a folder it doesn't have.
 */
function readHtmlFolders(value: unknown): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || !value.every((item) => typeof item === 'string')) {
    throw new Error(`${CONFIG_FILE}: "html" must be a list of folders in the content folder whose .html files become pages, written relative to it, such as ${HTML_EXAMPLE}.`);
  }
  const folders: string[] = [];
  for (const raw of value as string[]) {
    const written = raw.trim().replaceAll('\\', '/');
    const normal = posix.normalize(written).replace(/^\.\/+/, '').replace(/\/+$/, '');
    const outside = normal === '..' || normal.startsWith('../');
    const hidden = normal.split('/').some((part) => part.startsWith('.') || part === 'node_modules');
    if (written === '' || written.startsWith('/') || /^[a-z][a-z\d+.-]*:/i.test(written) || outside || normal === '.' || normal === '' || hidden) {
      throw new Error(
        `${CONFIG_FILE}: "html" has ${JSON.stringify(raw)}, which isn't a folder inside the content folder written relative to it, such as "reports". ` +
          'The content folder itself, folders outside it, and names starting with "." or in node_modules can\'t be used.',
      );
    }
    if (!folders.includes(normal)) folders.push(normal);
  }
  return folders;
}

/**
 * Checks the `html` setting's folders against the content folder `root`, and gives each as its name
 * is written on disk, which is what the content walk matches, so no `.html` file in it can be
 * missed and copied into the site as it is. Each must be there, and be a folder rather than a link
 * to one, since the content walk follows no links.
 *
 * A Mac's disk finds a folder written with other capitals, or with an accented letter written
 * another way (`é` as one character, or as `e` and an accent), as the same folder. Accents written
 * another way are the same letters, so the folder is read as it is written on disk. Other capitals
 * are refused, naming the folder as it is written: on the servers most sites are built on, they
 * name another folder.
 */
export function htmlFoldersOnDisk(folders: string[], root: string): string[] {
  const found: string[] = [];
  for (const folder of folders) {
    const parts = folder.split('/');
    /** The folder's path as its names are written on disk. */
    const onDisk: string[] = [];
    let capitals = false;
    for (const [i, part] of parts.entries()) {
      const name = nameOnDisk(join(root, ...onDisk), part);
      if (name === undefined) {
        throw new Error(`${CONFIG_FILE}: "html" has ${JSON.stringify(folder)}, but the content folder has no folder ${parts.slice(0, i + 1).join('/')}.`);
      }
      if (name.normalize('NFC') !== part.normalize('NFC')) capitals = true;
      onDisk.push(name);
      const path = onDisk.join('/');
      const stat = lstatSync(join(root, ...onDisk));
      if (stat.isSymbolicLink()) {
        throw new Error(`${CONFIG_FILE}: "html" has ${JSON.stringify(folder)}, but ${path} is a link, which plainnib doesn't follow. Put the folder itself there, not a link to it.`);
      }
      if (!stat.isDirectory()) {
        throw new Error(`${CONFIG_FILE}: "html" has ${JSON.stringify(folder)}, but ${path} is a file. Name the folder that holds the HTML files.`);
      }
    }
    const path = onDisk.join('/');
    if (capitals) {
      throw new Error(
        `${CONFIG_FILE}: "html" has ${JSON.stringify(folder)}, but the folder is written ${path} in the content folder. Write ${JSON.stringify(path)}, with its capitals as they are: ` +
          'on the servers most sites are built on, other capitals name another folder.',
      );
    }
    if (!found.includes(path)) found.push(path);
  }
  return found;
}

/**
 * The name in the folder `dir` that `name` names, as it is written on disk: the name itself, or
 * else the same letters with accents written another way, or else the same letters in other
 * capitals, as a Mac's disk finds them. Nothing when there is none, or no folder `dir`.
 */
function nameOnDisk(dir: string, name: string): string | undefined {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return undefined;
  }
  const letters = (each: string) => each.normalize('NFC');
  const fold = (each: string) => letters(each).toLowerCase();
  return names.find((each) => each === name) ?? names.find((each) => letters(each) === letters(name)) ?? names.find((each) => fold(each) === fold(name));
}

const FRAME_KEYS = ['name', 'tabs'];
const FRAME_NAMES = FRAMES.map((name) => `"${name}"`).join(', ');

/**
 * Reads `frame`: a layout's name, or `{"name": …, "tabs": …}`. Tabs in the header are a part of the
 * `notebook` layout only, so asking for them with another stops the build.
 */
function readFrame(value: unknown): FrameSetting {
  if (value === undefined) return { name: 'docs', tabs: 'header' };
  const example = '"notebook", or {"name": "notebook", "tabs": "header"}';
  if (!isObject(value) && typeof value !== 'string') throw new Error(`${CONFIG_FILE}: "frame" must be the name of a layout, such as ${example}.`);
  const setting: Record<string, unknown> = isObject(value) ? value : { name: value };
  for (const key of Object.keys(setting)) {
    if (!FRAME_KEYS.includes(key)) {
      throw new Error(`${CONFIG_FILE}: "frame" has "${key}", which isn't one of its settings: ${FRAME_KEYS.map((k) => `"${k}"`).join(', ')}.`);
    }
  }
  const at = isObject(value) ? '"frame.name"' : '"frame"';
  if (setting.name === undefined) throw new Error(`${CONFIG_FILE}: "frame" needs "name", the layout: one of ${FRAME_NAMES}.`);
  const name = FRAMES.find((frame) => frame === setting.name);
  if (!name) throw new Error(`${CONFIG_FILE}: ${at} must be one of the layouts ${FRAME_NAMES}, not ${JSON.stringify(setting.name)}.`);
  const tabs = setting.tabs ?? (name === 'docs' ? 'header' : 'sidebar');
  if (tabs !== 'sidebar' && tabs !== 'header') {
    throw new Error(`${CONFIG_FILE}: "frame.tabs" must be "header" or "sidebar", not ${JSON.stringify(setting.tabs)}.`);
  }
  if (tabs === 'header' && name !== 'docs' && name !== 'notebook') {
    throw new Error(`${CONFIG_FILE}: "frame.tabs": "header" works with the docs and notebook layouts only. Write {"name": "notebook", "tabs": "header"}, or leave "tabs" out.`);
  }
  return { name, tabs };
}

/** Reads `frontmatter`: a path, or a schema written as an object. The schema itself is read at build time. */
function readFrontmatter(value: unknown): Pick<SiteConfig, 'frontmatter'> {
  if (value === undefined) return {};
  if (typeof value === 'string' && value.trim() !== '') return { frontmatter: value.trim() };
  if (isObject(value)) return { frontmatter: value };
  throw new Error(`${CONFIG_FILE}: "frontmatter" must be the path of a JSON Schema file in the content folder, such as "frontmatter.schema.json", or a schema written as an object.`);
}

const TYPE_SOURCES_EXAMPLE = '["../src"]';

/**
 * Reads `typeSources`: a list of folders, written relative to the settings file, each of which must
 * be there. `<AutoTypeTable>` reads TypeScript files in them, besides those in the content folder,
 * under the same rules (see src/markdown/auto-type-table.ts).
 */
function readTypeSources(value: unknown, folder: string): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || !value.every((item) => typeof item === 'string' && item.trim() !== '')) {
    throw new Error(
      `${CONFIG_FILE}: "typeSources" must be a list of folders that <AutoTypeTable> may read TypeScript files from, ` +
        `written relative to ${CONFIG_FILE}, such as ${TYPE_SOURCES_EXAMPLE}.`,
    );
  }
  return (value as string[]).map((item) => {
    const written = item.trim();
    if (/^[a-z][a-z\d+.-]*:/i.test(written) || written.startsWith('/') || written.startsWith('\\') || isAbsolute(written)) {
      throw new Error(
        `${CONFIG_FILE}: "typeSources" has ${JSON.stringify(item)}, which isn't written relative to ${CONFIG_FILE}. ` +
          `Write each folder from there, such as ${TYPE_SOURCES_EXAMPLE}, so the site builds on any computer.`,
      );
    }
    const full = resolve(folder, written);
    let isFolder: boolean;
    try {
      isFolder = statSync(full).isDirectory();
    } catch {
      throw new Error(`${CONFIG_FILE}: "typeSources" has ${JSON.stringify(item)}, but there is no folder ${full}.`);
    }
    if (!isFolder) throw new Error(`${CONFIG_FILE}: "typeSources" has ${JSON.stringify(item)}, but ${full} is a file. Name the folder it is in.`);
    return written;
  });
}

const GITHUB_KEYS = ['repo', 'branch', 'folder', 'edit', 'stars'];
/** A GitHub owner (letters, digits and single hyphens), then a repository name. */
const GITHUB_REPO = /^[a-z\d][a-z\d-]{0,38}\/(?!\.\.?$)[\w.-]{1,100}$/i;

/** Reads `github`: the repository's address, or `{"repo": "owner/name", …}` with its optional settings. */
function readGitHub(value: unknown): GitHubSetting | undefined {
  if (value === undefined || value === '') return undefined;
  if (typeof value === 'string') return { href: value, edit: false, stars: false };
  if (!isObject(value)) {
    throw new Error(`${CONFIG_FILE}: "github" must be the repository's address, or an object such as {"repo": "owner/name", "edit": true}.`);
  }
  for (const key of Object.keys(value)) {
    if (!GITHUB_KEYS.includes(key)) {
      throw new Error(`${CONFIG_FILE}: "github" has "${key}", which isn't one of its settings: ${GITHUB_KEYS.map((k) => `"${k}"`).join(', ')}.`);
    }
  }
  const repo = value.repo;
  if (typeof repo !== 'string' || !GITHUB_REPO.test(repo)) {
    const not = repo === undefined ? '' : `, not ${JSON.stringify(repo)}`;
    throw new Error(`${CONFIG_FILE}: "github.repo" must be the repository's owner and name, such as "thepixelme/plainnib"${not}.`);
  }
  for (const key of ['edit', 'stars'] as const) {
    if (value[key] !== undefined && typeof value[key] !== 'boolean') throw new Error(`${CONFIG_FILE}: "github.${key}" must be true or false.`);
  }
  const setting: GitHubSetting = { href: `https://github.com/${repo}`, repo, edit: value.edit === true, stars: value.stars === true };
  if (value.branch !== undefined) {
    if (typeof value.branch !== 'string' || value.branch.trim() === '') {
      throw new Error(`${CONFIG_FILE}: "github.branch" must be the name of a branch, such as "main".`);
    }
    setting.branch = value.branch.trim();
  }
  if (value.folder !== undefined) {
    const folder = typeof value.folder === 'string' ? repoFolder(value.folder) : undefined;
    if (folder === undefined) {
      const not = typeof value.folder === 'string' ? `, not ${JSON.stringify(value.folder)}` : '';
      throw new Error(`${CONFIG_FILE}: "github.folder" must be the content folder's path in the repository, such as "docs-site", or "" for its top${not}.`);
    }
    setting.folder = folder;
  }
  return setting;
}

/** A folder's path in a repository, tidied: `/docs/` and `./docs` are `docs`, and `.` is `''`. Nothing for a path that leaves the repository. */
function repoFolder(written: string): string | undefined {
  const path = written.trim().replaceAll('\\', '/').replace(/^\/+/, '');
  if (/^[a-z][a-z\d+.-]*:/i.test(path)) return undefined;
  const normal = posix.normalize(path === '' ? '.' : path).replace(/\/+$/, '');
  if (normal === '..' || normal.startsWith('../')) return undefined;
  return normal === '.' ? '' : normal;
}

/**
 * Whether a preview picture is written in a form that can work: a full `https://` address, or a
 * path, which is then looked for in the content folder. Other kinds of address can't.
 */
export function isPictureForm(value: string): boolean {
  if (/^https:\/\//i.test(value)) return URL.canParse(value);
  return !value.startsWith('//') && !/^[a-z][a-z\d+.-]*:/i.test(value);
}

/** Hosts that a search address or a service's `host` may name with plain `http://`, for testing on this computer. */
const SEARCH_LOCAL_HOSTS = new Set(['localhost', '127.0.0.1']);

/**
 * Reads `search`: `{"server": true}`, `{"server": false}` or `{"server": "<address>"}`, and
 * `{"service": {…}}`. An address and a service together are refused, since pages ask one of them.
 */
function readSearch(value: unknown): SearchSetting {
  if (value === undefined) return { server: false };
  if (!isObject(value)) throw new Error(`${CONFIG_FILE}: "search" must be an object, such as {"server": true}.`);
  for (const key of Object.keys(value)) {
    if (key !== 'server' && key !== 'service') throw new Error(`${CONFIG_FILE}: "search" has "${key}", which isn't one of its settings: "server", "service".`);
  }
  const server = readSearchServer(value.server);
  if (value.service === undefined) return { server };
  const service = readSearchService(value.service);
  if (typeof server === 'string') {
    throw new Error(
      `${CONFIG_FILE}: "search" has both "server": ${JSON.stringify(server)} and "service": ${SEARCH_SERVICE_LABELS[service.name]}, but pages ask only one of them. ` +
        'Keep the address for a search of your own, or the service.',
    );
  }
  return { server, service };
}

/** Reads `search.server`: true, false, or the address of an endpoint that answers as plainnib's own does. */
function readSearchServer(value: unknown): boolean | string {
  if (value === undefined || typeof value === 'boolean') return value === true;
  const wanted =
    `${CONFIG_FILE}: "search.server" must be true, false, or the full https:// address of a search endpoint that answers as plainnib's own does, ` +
    'such as "https://search.example.com/docs", or http://localhost for testing';
  const url = typeof value === 'string' ? searchAddress(value) : undefined;
  if (!url) throw new Error(`${wanted}, not ${JSON.stringify(value)}.`);
  // The address is in every page, and browsers refuse to send to one that holds a password.
  if (url.username || url.password) {
    throw new Error(`${CONFIG_FILE}: "search.server" has a user name or password in it, which would be in every page, and browsers won't send to it.`);
  }
  if (/[?#]/.test(value as string)) {
    throw new Error(`${CONFIG_FILE}: "search.server" must be the address alone, without "?" or "#": the browser adds the query, such as ?q=install, itself.`);
  }
  return url.href;
}

/** An `https://` address, or `http://` to this computer, as written; nothing for anything else. */
function searchAddress(written: string): URL | undefined {
  let url: URL;
  try {
    url = new URL(written.trim());
  } catch {
    return undefined;
  }
  const local = url.protocol === 'http:' && SEARCH_LOCAL_HOSTS.has(url.hostname);
  return url.protocol === 'https:' || local ? url : undefined;
}

/** How messages name each service. */
export const SEARCH_SERVICE_LABELS: Record<SearchService['name'], string> = { algolia: 'Algolia', meilisearch: 'Meilisearch', typesense: 'Typesense' };

/** Each service's settings, besides `name`, in the order pages carry them, with what each is. */
const SERVICE_KEYS: Record<SearchService['name'], [string, string][]> = {
  algolia: [
    ['app', 'the application ID from Algolia\'s dashboard, such as "LATIN1"'],
    ['index', 'the name of the index, such as "docs"'],
    ['searchKey', 'the search-only API key'],
  ],
  meilisearch: [
    ['host', 'the address of the Meilisearch server, such as "https://search.example.com"'],
    ['index', 'the uid of the index, such as "docs"'],
    ['searchKey', 'a key that can only search the index'],
  ],
  typesense: [
    ['host', 'the address of the Typesense server, such as "https://search.example.com"'],
    ['collection', 'the name of the alias the upload points at each new collection, such as "docs"'],
    ['searchKey', 'a key that can only search the collection'],
  ],
};

const SERVICE_EXAMPLE = '{"name": "meilisearch", "host": "https://search.example.com", "index": "docs", "searchKey": "…"}';

/**
 * Index and alias names: letters, digits, `-` and `_`, as all three services take them, and `.`
 * for Algolia and Typesense. They are short enough to leave room for the upload's temporary names.
 */
const INDEX_NAME = { dotted: /^[A-Za-z\d_.-]{1,100}$/, plain: /^[A-Za-z\d_-]{1,100}$/ };

/** Reads `search.service`: which service, where its index is, and the key that can only search it. */
function readSearchService(value: unknown): SearchService {
  if (!isObject(value)) throw new Error(`${CONFIG_FILE}: "search.service" must be an object, such as ${SERVICE_EXAMPLE}.`);
  const name = value.name;
  if (typeof name !== 'string' || !(SEARCH_SERVICES as readonly string[]).includes(name)) {
    const given = name === undefined ? 'it has none' : `not ${JSON.stringify(name)}`;
    throw new Error(`${CONFIG_FILE}: "search.service.name" must be "algolia", "meilisearch" or "typesense"; ${given}.`);
  }
  const service = name as SearchService['name'];
  const label = SEARCH_SERVICE_LABELS[service];
  const keys = SERVICE_KEYS[service];
  const allowed = ['name', ...keys.map(([key]) => key)];
  for (const key of Object.keys(value)) {
    if (allowed.includes(key)) continue;
    // A key that can write would be in every page, so it gets a message of its own.
    if (/key|secret|token|password/i.test(key)) {
      throw new Error(
        `${CONFIG_FILE}: "search.service" has "${key}". The key that can write never goes in ${CONFIG_FILE}, since every page carries "search.service": ` +
          'plainnib search upload reads it from an environment variable named with --key-env. The settings hold only "searchKey", a key that can only search.',
      );
    }
    throw new Error(`${CONFIG_FILE}: "search.service" for ${label} has "${key}", which isn't one of its settings: ${allowed.map((k) => `"${k}"`).join(', ')}.`);
  }
  const read: Record<string, string> = { name: service };
  for (const [key, what] of keys) {
    const written = value[key];
    if (typeof written !== 'string' || written.trim() === '') {
      throw new Error(`${CONFIG_FILE}: "search.service" for ${label} needs "${key}": ${what}.`);
    }
    read[key] = written.trim();
  }
  const at = (key: string) => `${CONFIG_FILE}: "search.service.${key}"`;
  if (service === 'algolia' && !/^[A-Za-z\d]{1,40}$/.test(read.app ?? '')) {
    throw new Error(`${at('app')} must be Algolia's application ID, letters and digits such as "LATIN1", not ${JSON.stringify(read.app)}.`);
  }
  if (read.host !== undefined) read.host = readServiceHost(read.host, label);
  const indexKey = service === 'typesense' ? 'collection' : 'index';
  const pattern = service === 'meilisearch' ? INDEX_NAME.plain : INDEX_NAME.dotted;
  if (!pattern.test(read[indexKey] ?? '')) {
    const chars = service === 'meilisearch' ? 'letters, digits, "-" and "_"' : 'letters, digits, "-", "_" and "."';
    throw new Error(`${at(indexKey)} must be made of ${chars}, at most 100 of them, such as "docs", not ${JSON.stringify(read[indexKey])}.`);
  }
  if (!/^[\x21-\x7e]{1,500}$/.test(read.searchKey ?? '')) {
    throw new Error(`${at('searchKey')} has a space, a line break or another character a key can't hold. Copy the search-only key again.`);
  }
  return read as unknown as SearchService;
}

/**
 * A service's `host`: an `https://` address, or `http://` to this computer for testing, without a
 * user name, a password, `?` or `#`. Written without the `/` at its end, so paths join it as `${host}/indexes`.
 */
function readServiceHost(written: string, label: string): string {
  const url = searchAddress(written);
  if (!url) {
    throw new Error(
      `${CONFIG_FILE}: "search.service.host" must be the full https:// address of the ${label} server, such as "https://search.example.com", ` +
        `or http://localhost for testing, not ${JSON.stringify(written)}.`,
    );
  }
  if (url.username || url.password) {
    throw new Error(`${CONFIG_FILE}: "search.service.host" has a user name or password in it, which would be in every page. Give the address alone; pages send the search key.`);
  }
  if (/[?#]/.test(written)) throw new Error(`${CONFIG_FILE}: "search.service.host" must be the server's address alone, without "?" or "#".`);
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
}

const SOCIAL_IMAGES_EXAMPLE = 'true, or {"font": "fonts/NotoSansJP.ttf"}';

/**
 * Reads `socialImages`: `true` or `false`, or `{"font": …}` with the path of a font file or a list
 * of them. The paths are checked, and the files read, at build time.
 */
function readSocialImages(value: unknown): SocialImagesSetting | undefined {
  if (value === undefined || value === false) return undefined;
  if (value === true) return { fonts: [] };
  if (!isObject(value)) throw new Error(`${CONFIG_FILE}: "socialImages" must be ${SOCIAL_IMAGES_EXAMPLE}.`);
  for (const key of Object.keys(value)) {
    if (key !== 'font') throw new Error(`${CONFIG_FILE}: "socialImages" has "${key}", which isn't one of its settings: "font".`);
  }
  const font = value.font;
  const fonts = font === undefined ? [] : typeof font === 'string' ? [font] : font;
  if (!Array.isArray(fonts) || !fonts.every((path) => typeof path === 'string' && path.trim() !== '')) {
    throw new Error(
      `${CONFIG_FILE}: "socialImages.font" must be the path of a font file in the content folder, written relative to it, ` +
        'such as "fonts/NotoSansJP.ttf", or a list of them.',
    );
  }
  return { fonts: (fonts as string[]).map((path) => path.trim()) };
}

const WEBMCP_EXAMPLE = 'true, or {"trialTokens": ["…"]} with the tokens from Chrome\'s and Edge\'s origin trial pages';
/** An origin trial token as Chrome and Edge give it: base64, in either alphabet. */
const TRIAL_TOKEN = /^[A-Za-z\d+/_-]+={0,2}$/;

/**
 * Reads `webmcp`: `true` or `false`, or `{"trialTokens": […]}`. Each token is written into every
 * page's head, so it must be one token as the trial page gives it, not the whole `<meta>` tag.
 */
function readWebMcp(value: unknown): WebMcpSetting | undefined {
  if (value === undefined || value === false) return undefined;
  if (value === true) return { trialTokens: [] };
  if (!isObject(value)) throw new Error(`${CONFIG_FILE}: "webmcp" must be ${WEBMCP_EXAMPLE}.`);
  for (const key of Object.keys(value)) {
    if (key !== 'trialTokens') throw new Error(`${CONFIG_FILE}: "webmcp" has "${key}", which isn't one of its settings: "trialTokens".`);
  }
  const tokens = value.trialTokens ?? [];
  if (!Array.isArray(tokens) || !tokens.every((token) => typeof token === 'string' && token.trim() !== '')) {
    throw new Error(`${CONFIG_FILE}: "webmcp.trialTokens" must be a list of origin trial tokens, each as Chrome's or Edge's trial page gives it, such as ["A1b2…"].`);
  }
  const trialTokens: string[] = [];
  for (const raw of tokens as string[]) {
    const token = raw.trim();
    if (!TRIAL_TOKEN.test(token)) {
      const shown = token.length > 40 ? `${token.slice(0, 40)}…` : token;
      throw new Error(
        `${CONFIG_FILE}: "webmcp.trialTokens" has ${JSON.stringify(shown)}, which isn't an origin trial token. ` +
          'Write only the token the trial page gives, a long run of letters, digits, "+", "/" and "=", not the whole <meta> tag.',
      );
    }
    if (!trialTokens.includes(token)) trialTokens.push(token);
  }
  return { trialTokens };
}

const I18N_KEYS = ['defaultLanguage', 'languages', 'parser', 'names', 'text'];
const I18N_EXAMPLE = '{"defaultLanguage": "en", "languages": ["en", "vi"]}';

/**
 * Reads `i18n`: the default language, every language as a code, the file layout, the languages'
 * names and the interface's strings. Codes become part of page addresses, so they are checked.
 */
function readI18n(value: unknown): I18nSetting | undefined {
  if (value === undefined) return undefined;
  if (!isObject(value)) throw new Error(`${CONFIG_FILE}: "i18n" must be an object, such as ${I18N_EXAMPLE}.`);
  for (const key of Object.keys(value)) {
    if (!I18N_KEYS.includes(key)) {
      throw new Error(`${CONFIG_FILE}: "i18n" has "${key}", which isn't one of its settings: ${I18N_KEYS.map((k) => `"${k}"`).join(', ')}.`);
    }
  }
  const { languages } = value;
  if (!Array.isArray(languages) || languages.length === 0 || !languages.every((code) => typeof code === 'string')) {
    throw new Error(`${CONFIG_FILE}: "i18n.languages" must be a list of language codes, the default language's included, such as ["en", "vi"].`);
  }
  const seen = new Set<string>();
  for (const code of languages as string[]) {
    if (!LANGUAGE_CODE.test(code)) {
      throw new Error(
        `${CONFIG_FILE}: "i18n.languages" has ${JSON.stringify(code)}, which isn't a language code. Codes become part of page addresses, ` +
          'so each is a language in 2 or 3 small letters, then optionally a script and a region: "vi", "pt-BR", "zh-Hans", "zh-Hant-TW".',
      );
    }
    // Codes are compared without capitals, as addresses are on a Mac or Windows disk.
    if (seen.has(code.toLowerCase())) throw new Error(`${CONFIG_FILE}: "i18n.languages" has "${code}" twice. List each language once.`);
    seen.add(code.toLowerCase());
  }
  const list = (languages as string[]).map((code) => `"${code}"`).join(', ');
  const fallback = value.defaultLanguage;
  if (fallback === undefined) {
    throw new Error(`${CONFIG_FILE}: "i18n" needs "defaultLanguage", the language of files that don't name one: one of ${list}.`);
  }
  if (typeof fallback !== 'string' || !languages.includes(fallback)) {
    throw new Error(`${CONFIG_FILE}: "i18n.defaultLanguage" must be one of the codes in "i18n.languages" (${list}), not ${JSON.stringify(fallback)}.`);
  }
  const parser = value.parser ?? 'dot';
  if (parser !== 'dot' && parser !== 'dir') {
    throw new Error(
      `${CONFIG_FILE}: "i18n.parser" must be "dot", for translations beside their pages (install.vi.md beside install.md), ` +
        `or "dir", for a folder per language (en/install.md and vi/install.md), not ${JSON.stringify(parser)}.`,
    );
  }
  const names: Record<string, string> = {};
  if (value.names !== undefined) {
    if (!isObject(value.names)) throw new Error(`${CONFIG_FILE}: "i18n.names" must be an object of language names, such as {"vi": "Tiếng Việt"}.`);
    for (const [code, name] of Object.entries(value.names)) {
      if (!languages.includes(code)) {
        throw new Error(`${CONFIG_FILE}: "i18n.names" names "${code}", which isn't one of the codes in "i18n.languages" (${list}).`);
      }
      if (typeof name !== 'string' || name.trim() === '') {
        throw new Error(`${CONFIG_FILE}: "i18n.names"."${code}" must be the language's name, such as "Tiếng Việt".`);
      }
      names[code] = name.trim();
    }
  }
  const setting: I18nSetting = { defaultLanguage: fallback, languages: [...(languages as string[])], parser, names };
  // The strings themselves are read and checked at build time, from here or from the file named.
  if (value.text !== undefined) {
    if (typeof value.text === 'string' && value.text.trim() !== '') setting.text = value.text.trim();
    else if (isObject(value.text)) setting.text = value.text;
    else {
      throw new Error(
        `${CONFIG_FILE}: "i18n.text" must be the strings in each language, such as {"vi": {"toc.title": "Trên trang này"}}, ` +
          'or the path of a JSON or YAML file in the content folder that holds them, such as "i18n/text.json".',
      );
    }
  }
  return setting;
}

const VERSION_KEYS = ['name', 'label', 'url', 'default', 'banner', 'noIndex'];

/**
 * Reads a version's `label`: the name the menu and the notices show, or with translations, an
 * object of one for each language, by its code, such as {"en": "Next", "vi": "Bản tiếp theo"}.
 * A language without one shows the default language's, or else the version's name.
 */
function readVersionLabel(value: unknown, at: string, i18n: I18nSetting | undefined): string | Record<string, string> | undefined {
  if (value === undefined) return undefined;
  if (typeof value === 'string' && value.trim() !== '') return value.trim();
  if (i18n && isObject(value)) {
    const labels: Record<string, string> = {};
    for (const [code, label] of Object.entries(value)) {
      if (!i18n.languages.includes(code)) {
        throw new Error(`${CONFIG_FILE}: ${at} has "${code}", which isn't one of the codes in "i18n.languages": ${i18n.languages.map((each) => `"${each}"`).join(', ')}.`);
      }
      if (typeof label !== 'string' || label.trim() === '') throw new Error(`${CONFIG_FILE}: ${at}."${code}" must be the name the version menu shows in that language, such as "Next".`);
      labels[code] = label.trim();
    }
    return labels;
  }
  const each = i18n ? `, or an object with one for each language, such as {"${i18n.languages[0]}": "Next"}` : '';
  throw new Error(`${CONFIG_FILE}: ${at} must be the name the version menu shows, such as "Next"${each}.`);
}
const VERSIONS_EXAMPLE = '[{"name": "2.0"}, {"name": "1.x"}]';

/**
 * Why a name can't be a version's, or `undefined` when it can. Names start their pages' addresses,
 * so they follow the `slug` rules, and can't be `_plainnib`, the name of a file the build writes at
 * the top of the site, or a language's code. Names are compared without capitals, as a Mac or
 * Windows disk compares them. `plainnib version` checks the name it is given with this too.
 */
export function versionNameProblem(name: string, i18n: I18nSetting | undefined): string | undefined {
  const problem = addressPartProblem(name);
  if (problem) return `${problem}. A version's name starts its pages' addresses, so use letters, digits, "-", "_" and ".", such as "1.x"`;
  if (name.toLowerCase() === '_plainnib') return `can't be "${name}": its pages' addresses would start with /${name}/, where plainnib keeps its own files. Choose another name`;
  const file = Object.values(TOP_FILES).find((each) => each.toLowerCase() === name.toLowerCase());
  if (file !== undefined) return `can't be "${name}": its pages would be in a folder /${name}/, where the build writes the file /${file}. Choose another name`;
  const code = i18n?.languages.find((each) => each.toLowerCase() === name.toLowerCase());
  if (code !== undefined) {
    return `is "${name}", the code of a language in "i18n.languages", so its pages' addresses, /${name}/…, would be those of the "${code}" pages. Choose another name`;
  }
  return undefined;
}

/**
 * Reads `versions`: the docs' versions, newest first. The first is the current docs, the content
 * folder's own pages; each other one is a copy in `versions/<name>/`, which must be there, or is
 * hosted elsewhere, at its `url`. Names become part of page addresses, so they are checked as a
 * `slug` is, and against the language codes and each other.
 */
function readVersions(value: unknown, folder: string, i18n: I18nSetting | undefined): VersionSetting[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error(`${CONFIG_FILE}: "versions" must be a list of the docs' versions, newest first, the current docs first, such as ${VERSIONS_EXAMPLE}.`);
  }
  const read = value.map((item, i): VersionSetting & { marked: boolean } => {
    const at = `"versions[${i}]"`;
    if (!isObject(item)) throw new Error(`${CONFIG_FILE}: ${at} must be an object, such as {"name": "1.x"}.`);
    for (const key of Object.keys(item)) {
      if (!VERSION_KEYS.includes(key)) {
        throw new Error(`${CONFIG_FILE}: ${at} has "${key}", which isn't one of its settings: ${VERSION_KEYS.map((k) => `"${k}"`).join(', ')}.`);
      }
    }
    const name = item.name;
    if (typeof name !== 'string' || name.trim() === '') throw new Error(`${CONFIG_FILE}: ${at} needs "name", the version's name, such as "1.x".`);
    const problem = versionNameProblem(name, i18n);
    if (problem) throw new Error(`${CONFIG_FILE}: ${at}."name" ${problem}.`);
    const labels = readVersionLabel(item.label, `${at}."label"`, i18n);
    for (const key of ['default', 'noIndex'] as const) {
      if (item[key] !== undefined && typeof item[key] !== 'boolean') throw new Error(`${CONFIG_FILE}: ${at}."${key}" must be true or false.`);
    }
    const banner = item.banner;
    if (banner !== undefined && banner !== 'none' && banner !== 'unreleased' && banner !== 'unmaintained') {
      throw new Error(
        `${CONFIG_FILE}: ${at}."banner" must be "unreleased", "unmaintained" or "none", for no notice, not ${JSON.stringify(banner)}. ` +
          'Leave it out to have the notice follow the version\'s place: before the default version it is "unreleased", after it "unmaintained".',
      );
    }
    const setting: VersionSetting & { marked: boolean } = {
      name,
      label: (typeof labels === 'string' ? labels : labels?.[i18n?.defaultLanguage ?? '']) ?? name,
      ...(typeof labels === 'object' ? { labels } : {}),
      default: false,
      noIndex: item.noIndex === true,
      marked: item.default === true,
      ...(banner === undefined ? {} : { banner }),
    };
    if (item.url !== undefined) {
      const url = typeof item.url === 'string' ? URL.canParse(item.url.trim()) && new URL(item.url.trim()) : undefined;
      if (!url || (url.protocol !== 'https:' && url.protocol !== 'http:')) {
        throw new Error(`${CONFIG_FILE}: ${at}."url" must be the full address of the site where the version is, such as "https://v1.example.com/", not ${JSON.stringify(item.url)}.`);
      }
      if (i === 0) {
        throw new Error(`${CONFIG_FILE}: ${at} is the current docs, the pages in the content folder, so it can't have "url". List the current docs first, then the other versions.`);
      }
      // Only a version built here has pages, for a notice, a tag for search engines or the addresses without a prefix.
      const own = ['default', 'banner', 'noIndex'].find((key) => item[key] !== undefined && item[key] !== false);
      if (own) {
        throw new Error(`${CONFIG_FILE}: ${at} is hosted elsewhere, at its "url", so "${own}" means nothing for it: only the versions built here have pages. Leave "${own}" out.`);
      }
      setting.url = url.href;
    }
    return setting;
  });

  const seen = new Map<string, string>();
  for (const { name } of read) {
    // Compared as a Mac or Windows disk compares folder names, since names start addresses.
    const key = name.normalize('NFC').toLowerCase();
    const earlier = seen.get(key);
    if (earlier !== undefined) {
      const twice = earlier === name ? `"${name}" twice` : `"${earlier}" and "${name}", which differ only in capitals or in how accented letters are written, so their pages' addresses would be one`;
      throw new Error(`${CONFIG_FILE}: "versions" has ${twice}. Name each version once.`);
    }
    seen.set(key, name);
  }
  const marked = read.filter((version) => version.marked);
  if (marked.length > 1) {
    throw new Error(`${CONFIG_FILE}: "versions" marks ${marked.map((version) => `"${version.name}"`).join(' and ')} as "default". Mark only one of them, the version whose pages' addresses have no prefix.`);
  }
  const chosen = marked[0] ?? read[0];
  if (chosen?.banner === 'unreleased' || chosen?.banner === 'unmaintained') {
    throw new Error(
      `${CONFIG_FILE}: the version "${chosen.name}" is the default, so its pages have no notice to point readers to another version, and "banner": "${chosen.banner}" means nothing for it. ` +
        'Leave "banner" out, or set it on the version it describes.',
    );
  }
  // Each version after the first is a copy of the docs in its folder, unless it is hosted elsewhere.
  for (const [i, version] of read.entries()) {
    if (i === 0 || version.url !== undefined) continue;
    const path = `${VERSIONS_FOLDER}/${version.name}`;
    let link: string | undefined;
    let isFolder = false;
    try {
      // As everywhere in the content folder, a link isn't followed, so no folder outside it can reach the site through one.
      if (lstatSync(join(folder, VERSIONS_FOLDER)).isSymbolicLink()) {
        link = VERSIONS_FOLDER;
      } else {
        const stat = lstatSync(join(folder, VERSIONS_FOLDER, version.name));
        if (stat.isSymbolicLink()) link = path;
        isFolder = stat.isDirectory();
      }
    } catch {
      // Said below.
    }
    if (link) {
      throw new Error(`${CONFIG_FILE}: the version "${version.name}" is read from ${path}/, but ${link} is a link, which plainnib doesn't follow. Put the folder itself there, not a link to it.`);
    }
    if (!isFolder) {
      throw new Error(
        `${CONFIG_FILE}: "versions[${i}]" is the version "${version.name}", whose pages are read from the folder ${path}/ in the content folder, but there is no such folder. ` +
          'Copy the docs of that version there, or give its "url" if it is hosted elsewhere.',
      );
    }
  }
  return read.map(({ marked: _, ...version }) => ({ ...version, default: version.name === chosen?.name }));
}

const FEEDBACK_EXAMPLE ='{"url": "https://example.com/docs-feedback"} or {"github": true}';
/** Hosts `feedback.url` may name with plain `http://`, for testing on this computer. */
const FEEDBACK_LOCAL_HOSTS = new Set(['localhost', '127.0.0.1']);

/**
 * Reads `feedback`: `{"url": …}`, an `https://` address, or `http://localhost` for testing; or
 * `{"github": true}`, which needs the `github` setting to name a repository.
 */
function readFeedback(value: unknown, github: GitHubSetting | undefined): FeedbackSetting | undefined {
  if (value === undefined) return undefined;
  if (!isObject(value)) throw new Error(`${CONFIG_FILE}: "feedback" must be an object: ${FEEDBACK_EXAMPLE}.`);
  for (const key of Object.keys(value)) {
    if (key !== 'url' && key !== 'github') {
      throw new Error(`${CONFIG_FILE}: "feedback" has "${key}", which isn't one of its settings: "url", "github".`);
    }
  }
  if (value.url !== undefined && value.github !== undefined) {
    throw new Error(`${CONFIG_FILE}: "feedback" takes "url" or "github", not both, as answers go to one place.`);
  }
  if (value.github !== undefined) {
    if (value.github !== true) {
      throw new Error(`${CONFIG_FILE}: "feedback.github" can only be true. To turn feedback off, leave "feedback" out.`);
    }
    if (!github?.repo) {
      throw new Error(`${CONFIG_FILE}: "feedback": {"github": true} opens new issues in the project's GitHub repository, so the "github" setting must name it. Add "github": {"repo": "owner/name"}.`);
    }
    return { repo: github.repo };
  }
  if (value.url === undefined) throw new Error(`${CONFIG_FILE}: "feedback" needs "url" or "github": ${FEEDBACK_EXAMPLE}.`);
  const wanted = `${CONFIG_FILE}: "feedback.url" must be a full https:// address, such as "https://example.com/docs-feedback", or http://localhost for testing`;
  let url: URL | undefined;
  try {
    url = typeof value.url === 'string' ? new URL(value.url.trim()) : undefined;
  } catch {
    // Said below.
  }
  const local = url?.protocol === 'http:' && FEEDBACK_LOCAL_HOSTS.has(url.hostname);
  if (!url || (url.protocol !== 'https:' && !local)) throw new Error(`${wanted}, not ${JSON.stringify(value.url)}.`);
  // The address is in every page, and browsers refuse to send to one that holds a password.
  if (url.username || url.password) {
    throw new Error(`${CONFIG_FILE}: "feedback.url" has a user name or password in it, which would be in every page, and browsers won't send to it.`);
  }
  return { url: url.href };
}

function readBanner(value: unknown): Banner {
  if (!isObject(value) || typeof value.text !== 'string') {
    throw new Error(`${CONFIG_FILE}: "banner" must be {"text": …}, with an optional "href" and "id".`);
  }
  for (const key of ['href', 'id'] as const) {
    if (value[key] !== undefined && typeof value[key] !== 'string') {
      throw new Error(`${CONFIG_FILE}: "banner.${key}" must be a string.`);
    }
  }
  const banner: Banner = { text: value.text };
  if (typeof value.href === 'string') banner.href = value.href;
  if (typeof value.id === 'string') banner.id = value.id;
  return banner;
}

/** Turns site paths into links, honouring the sub-path in the site URL. */
export interface SiteUrls {
  /** The sub-path the site lives under, always starting and ending with `/`. */
  base: string;
  /** Root-relative link to a file of the site: `href('llms.txt')` → `/docs/llms.txt`. */
  href(sitePath: string): string;
  /** Root-relative link to a page: `pageHref('guides/setup')` → `/docs/guides/setup/`. */
  pageHref(pagePath: string): string;
  /** Full URL when the site URL is known, otherwise the same as `href`. */
  absolute(sitePath: string): string;
  /** Full URL of a page when the site URL is known, otherwise the same as `pageHref`. */
  absolutePage(pagePath: string): string;
  /** Site path of a page's Markdown copy: `guides/setup.md`, `index.md` for the home page. */
  markdownPath(pagePath: string): string;
  /** A link from the settings or `_meta.json`: full addresses stay, `/paths` get the sub-path. */
  link(href: string): string;
}

export function siteUrls(config: SiteConfig): SiteUrls {
  const url = config.url ? new URL(config.url) : undefined;
  let base = url ? url.pathname : '/';
  if (!base.endsWith('/')) base += '/';
  const origin = url ? url.origin : '';
  const href = (sitePath: string) => base + encodePath(sitePath.replace(/^\/+/, ''));
  const pageHref = (pagePath: string) => (pagePath === '' ? base : `${href(pagePath)}/`);
  return {
    base,
    href,
    pageHref,
    absolute: (sitePath) => origin + href(sitePath),
    absolutePage: (pagePath) => origin + pageHref(pagePath),
    markdownPath: (pagePath) => (pagePath === '' ? TOP_FILES.homeMarkdown : `${pagePath}.md`),
    link: (value) => {
      if (!value.startsWith('/') || value.startsWith('//')) return value;
      const split = /^([^?#]*)(.*)$/.exec(value.replace(/^\/+/, ''));
      return href(split?.[1] ?? '') + (split?.[2] ?? '');
    },
  };
}
