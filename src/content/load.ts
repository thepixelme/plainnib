import type { Dirent } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { join, relative, resolve, sep } from 'node:path';
import { isMap, isScalar, isSeq, parse as parseYaml, parseDocument, type Node } from 'yaml';
import { CONFIG_FILE, htmlFoldersOnDisk, isPictureForm, readLinks, VERSIONS_FOLDER, type NavLink } from '../config.ts';
import { HTML_FILE, htmlPageReader } from '../html/pages.ts';
import type { ExpandContext } from '../markdown/expand.ts';
import type { MdNode } from '../markdown/nodes.ts';
import type { ComponentValues } from '../markdown/own-components.ts';
import { missingValue, PROP_IN_TEXT } from '../markdown/show.ts';
import { humanize, THEME_FILE } from '../util.ts';
import { checkFrontmatter, type FrontmatterSchema } from './frontmatter.ts';
import type { Languages } from './i18n.ts';
import { inFolder, withPrefix, type VersionPlace } from './versions.ts';

export const META_FILE = '_meta.json';
/** Files that become pages. */
export const PAGE_FILE = /\.mdx?$/i;
/**
 * A project's package files, left out of the site when they are at the top of the content folder,
 * as they are when the content folder is the site's project: they list its packages, not pages.
 */
const PACKAGE_FILES = new Set(['package.json', 'package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lock', 'bun.lockb']);

export interface Page {
  /** Path of the Markdown file, relative to the content folder, with `/` separators. */
  file: string;
  /** URL path relative to the site root, without slashes at either end. `''` is the home page. */
  path: string;
  /** The page's language: a code from the `i18n` setting, or `'en'` without one. */
  language: string;
  /**
   * The address without the language's prefix: the same for a page and its translations, and `path`
   * in the default language. In a version other than the default, it starts with the version's name.
   */
  basePath: string;
  /**
   * The file as the default language names it, inside its version's folder, which places the page
   * in the sidebar: `guides/install.md` for `guides/install.vi.md`, `vi/guides/install.md` or
   * `versions/1.x/guides/install.md`. `file` without translations or versions.
   */
  baseFile: string;
  /** With the `versions` setting, the name of the page's version. */
  version?: string;
  /**
   * Set on a copy of a default-language page in a language it isn't translated into. It shows the
   * original's content and keeps its `file`, so the edit link, history and date are the original's.
   */
  untranslated?: true;
  title: string;
  description: string;
  /** `icon` from the frontmatter: a path to an image, or short text such as an emoji. */
  icon?: string;
  /** `image` from the frontmatter: the picture link previews show, a file written relative to the page or a full `https://` address. */
  image?: string;
  /** The line of the file where `image` is written, for messages. */
  imageLine?: number;
  /**
   * `layout: home` makes a landing page, without the sidebar or the table of contents.
   * `layout: changelog` makes each `##` an entry on a timeline, and gives the page an RSS feed.
   */
  layout: 'docs' | 'home' | 'changelog';
  /** Buttons under the title of a home page, as written in the frontmatter. */
  actions: NavLink[];
  /** `false` when the frontmatter has `feedback: false`, which leaves "Was this page helpful?" off the page. */
  feedback?: boolean;
  /**
   * With a frontmatter schema set, the keys its `properties` list that the page sets, with their
   * values as plain JSON. Unset when there are none.
   */
  fields?: Record<string, unknown>;
  /** `mdx` for `.mdx` files, which can use the built-in components. */
  format: 'md' | 'mdx';
  /** Markdown after the frontmatter, and without a leading `#` title taken as the page title. */
  body: string;
  /** The line of the file where `body` starts, counted from 1, so messages can point into the file. */
  bodyLine: number;
  /**
   * Set for a page plainnib makes in memory, such as an API page made from an OpenAPI file.
   * Its `file` is where such a page would be written, for the sidebar, `_meta.json` and links,
   * but there is no such file: no "last updated" date, and messages name the file it is made from.
   */
  generated?: GeneratedPage;
  /**
   * The values of the variant folders the page sits in, such as `{ framework: 'astro' }`, read by
   * `{props.framework}` and `<show when>` in `.mdx` pages. Unset outside variant folders.
   */
  props?: Record<string, string>;
  /**
   * Set on each page made from a file in a `[name]` folder, and on a page written for one value
   * that replaces one of them: that file as the default language names it, with its `[name]`
   * folders (`guides/[framework]/install.mdx`), which links to it name, and the page's place
   * among the pages made from it, in the order of their values.
   */
  variant?: { file: string; index: number };
  /** `staticParams` from the frontmatter of a page in `[name]` folders: the values to make it for. Unset on the pages made. */
  staticParams?: Record<string, string>[];
  /**
   * Set on the page made for reading one of the site's own components, or a file it includes:
   * the values its tag gives, which `{props.name}` reads, and where it is used, which messages name
   * after the component's own file and line (see `src/markdown/own-components.ts`).
   */
  component?: ComponentValues;
}

/** What a page made in memory shows, and what it is made from. */
export interface GeneratedPage {
  /** The file it is made from, relative to the content folder, such as `api/openapi.yaml`. */
  from: string;
  /** What it is, for messages, such as `the API page for the tag "Orders"`. */
  what: string;
  /** Makes its content: the blocks an `.mdx` page would hold once its components are expanded. */
  expand: (context: ExpandContext) => MdNode[];
  /** Its blocks carry the lines of `from` they were read from, so messages name them, as `reports/q3.html:12`. */
  lines?: boolean;
}

/**
 * Reads an HTML file of the `html` setting's folders, `file` in the content folder and `full` on
 * disk, into its page's title, description and content (see src/html/pages.ts). Gives nothing
 * when the file is left out, after a warning saying why.
 */
export type HtmlPageReader = (file: string, full: string, warn: (message: string) => void) => Promise<HtmlPageContent | undefined>;

/** What an HTML file gives its page. */
export interface HtmlPageContent {
  /** From `<title>` or the first `<h1>`. Without either, the page is titled from its file's name, as a Markdown page is. */
  title?: string;
  description: string;
  expand: GeneratedPage['expand'];
}

/** Where a page's words come from, for messages: its file, or for a page made in memory, the file it is made from and its address. */
export function sourceOf(page: Page): string {
  return page.generated ? `${page.generated.from} (on the page /${page.path}${page.path ? '/' : ''})` : page.file;
}

export interface FolderMeta {
  /** The `_meta` file, relative to the content folder, for messages. Unset for one plainnib makes. */
  file?: string;
  title?: string;
  pages?: string[];
  icon?: string;
  description?: string;
  /** The folder starts open in the sidebar. */
  defaultOpen?: boolean;
  /** A top-level folder that is a tab of its own in the sidebar. */
  root?: boolean;
  /** In a `[name]` folder's `_meta.json`, its values: `[{ "framework": "next" }, …]`, as written, checked when its pages are made. */
  staticParams?: Record<string, unknown>[];
}

/** A folder made for one value of a `[name]` folder, such as `guides/astro` for `guides/[framework]`. */
export interface ValueFolder {
  /** The `[name]` folder, as the default language names it: `guides/[framework]`. */
  folder: string;
  name: string;
  value: string;
  /** Its place among the folder's values. */
  index: number;
}

const META_KEYS = new Set(['title', 'pages', 'icon', 'description', 'defaultOpen', 'root', 'staticParams', '$schema']);

export interface Content {
  root: string;
  pages: Page[];
  /** Other files (images and the like), relative paths with `/` separators. */
  assets: string[];
  /** `_meta.json` of each folder, keyed by folder path (`''` for the root), as the default language names it. */
  metas: Map<string, FolderMeta>;
  /** With translations: the other languages' `_meta` files, by language, then as `metas`. */
  languageMetas?: Map<string, Map<string, FolderMeta>>;
  /** With translations: the languages, and which language each file is in. */
  i18n?: Languages;
  /** With `[name]` folders: the folder made for each value, by its path as the default language names it, `guides/astro`. */
  variants?: Map<string, ValueFolder>;
  /**
   * With the `versions` setting, the version these pages are: a site within the site, read from its
   * folder, whose paths above (but `root`'s and the files') are inside it.
   */
  version?: VersionPlace;
  warnings: string[];
}

export interface LoadOptions {
  /** Absolute paths to skip, such as an output folder inside the content folder. */
  ignore?: string[];
  /** The `frontmatter` setting's schema, which every page's frontmatter is checked against. */
  frontmatter?: FrontmatterSchema;
  /** The `i18n` setting's languages, which files name in their names or folders. */
  i18n?: Languages;
  /** With the `versions` setting, the version to read: its folder, and what its addresses start with. */
  version?: VersionPlace;
  /**
   * The `html` setting's folders, as paths in the content folder, whose `.html` and `.htm` files
   * become pages instead of being copied. The `parse5` package they are read with is looked for
   * first, before anything else is read.
   */
  html?: string[];
}

/**
 * Reads a content folder: every `.md` and `.mdx` file becomes a page, and so does every `.html`
 * file in the folders of the `html` setting; other files are kept as assets. Markdown files named
 * `_…`, or inside a folder named `_…`, are left out (see `isPartFile`).
 * With the `i18n` setting, each file's name or folder says its language (see `Languages`). With
 * `version`, from the `versions` setting, the folder `versions/` at the top holds copies of the
 * docs' versions, never pages of the docs, and `version` says which to read, as a site of its own.
 * Without it, `versions/` is a folder of pages like any other.
 */
export async function loadContent(folder: string, options: LoadOptions = {}): Promise<Content> {
  const root = resolve(folder);
  // Checked against the folder here, where it is read, and named as they are written on disk.
  const htmlFolders = htmlFoldersOnDisk(options.html ?? [], root);
  const readHtml = htmlFolders.length > 0 ? await htmlPageReader(root, htmlFolders) : undefined;
  // Matched with their accented letters written one way, as a Mac's disk matches names, so a file in them is never copied as it is.
  const htmlPrefixes = htmlFolders.map((html) => `${html.normalize('NFC')}/`);
  const inHtmlFolder = (rel: string) => {
    const letters = rel.normalize('NFC');
    return htmlPrefixes.some((prefix) => letters.startsWith(prefix));
  };
  const ignore = new Set((options.ignore ?? []).map((path) => resolve(path)));
  const languages = options.i18n;
  const main = languages?.default ?? DEFAULT_LANGUAGE;
  const version = options.version;
  const content: Content = { root, pages: [], assets: [], metas: new Map(), warnings: [] };
  if (languages) {
    content.i18n = languages;
    content.languageMetas = new Map(languages.others.map((code) => [code, new Map()]));
  }
  if (version) content.version = version;
  /** The version's top: the content folder, or the version's folder in it. */
  const top = version?.folder ? join(root, ...version.folder.split('/')) : root;
  const warn = (message: string) => content.warnings.push(message);
  const pageOptions: PageOptions = { frontmatter: options.frontmatter, warn, ...(version ? { version } : {}) };
  /**
   * Page files in the order they are found, with their language and their file as the default
   * language names it. An HTML file's is named as a Markdown file's would be, `reports/q3.md` for
   * `reports/q3.html`, so its place in the sidebar, its address and its language are found the same way.
   */
  const found: { rel: string; full: string; language: string; baseFile: string; html?: true }[] = [];

  async function walk(dir: string): Promise<void> {
    const entries = await readdir(dir, { withFileTypes: true });
    if (dir !== top && holdsTheme(entries)) return;
    entries.sort((a, b) => (a.name < b.name ? -1 : 1));
    for (const entry of entries) {
      if (walkLeavesOut(entry, dir === top, version !== undefined)) continue;
      const full = join(dir, entry.name);
      if (ignore.has(full)) continue;
      const rel = relative(root, full).split(sep).join('/');
      /** The file inside its version's folder, which says its language and its place, as the content folder's own files do. */
      const inner = version?.folder ? rel.slice(version.folder.length + 1) : rel;
      if (entry.isDirectory()) {
        await walk(full);
      } else if (entry.isFile()) {
        const meta = languages
          ? languages.metaFile(inner)
          : entry.name === META_FILE
            ? { language: main, folder: inner.slice(0, -META_FILE.length).replace(/\/$/, '') }
            : undefined;
        if (meta) {
          if (meta.language === undefined) {
            warn(`${rel} isn't in a language's folder, so it is ignored. With "parser": "dir" in the "i18n" setting, each language's ${META_FILE} files go in its folder, such as ${inFolder(version?.folder, `${main}/${inner}`)}.`);
            continue;
          }
          const metas = meta.language === main ? content.metas : content.languageMetas?.get(meta.language);
          const earlier = metas?.get(meta.folder);
          if (earlier) {
            // `_meta.json` and `_meta.en.json` beside it, when "en" is the default language.
            throw new Error(`${earlier.file} and ${rel} would both order ${meta.folder ? `the folder ${meta.folder}` : 'the top folder'} in "${main}", the default language. Keep one of them.`);
          }
          const read = await readMeta(full, rel, warn);
          if (read.staticParams) {
            // Values make addresses, which every language shares, so only the default language's count.
            if (variantFolderName(meta.folder.slice(meta.folder.lastIndexOf('/') + 1)) === undefined) {
              warn(`${rel}: "staticParams" gives the values of a [name] folder, and ${meta.folder ? `the folder ${meta.folder}` : 'the top folder'} isn't one, so it is ignored.`);
              delete read.staticParams;
            } else if (meta.language !== main) {
              warn(`${rel}: "staticParams" is read only from the default language's ${META_FILE}, since every language has the same addresses, so it is ignored here.`);
              delete read.staticParams;
            }
          }
          metas?.set(meta.folder, read);
        } else if (isPartFile(rel)) {
          // A snippet for pages to include: neither a page nor a file of the site.
          continue;
        } else if (PAGE_FILE.test(entry.name) || (readHtml && HTML_FILE.test(entry.name) && inHtmlFolder(rel))) {
          const html = !PAGE_FILE.test(entry.name);
          const named = html ? inner.replace(HTML_FILE, '.md') : inner;
          const place = languages ? languages.pageFile(named) : { language: main, baseFile: named };
          if (!place) {
            const [first, second] = (languages?.all ?? []).map((code) => inFolder(version?.folder, `${code}/${inner}`));
            throw new Error(
              `${rel} isn't in a language's folder. With "parser": "dir" in the "i18n" setting, each page goes in the folder of its language, ` +
                `such as ${first}${second ? ` or ${second}` : ''}.`,
            );
          }
          found.push({ rel, full, ...place, ...(html ? { html: true as const } : {}) });
        } else {
          // In a version whose addresses start with its name, a file can't be among a language's pages, which start with the language's code.
          if (!version?.prefix) languages?.checkAsset(inner, rel);
          content.assets.push(rel);
        }
      }
    }
  }

  await walk(top);
  // With a folder per language, `en/img/a.png` is served at `img/a.png`, where a file outside the language folders can be too.
  if (languages?.parser === 'dir') {
    const served = new Map<string, string>();
    for (const file of content.assets) {
      const path = servedPath(content, file);
      const earlier = served.get(path);
      if (earlier !== undefined) throw new Error(`${earlier} and ${file} would both be served at /${path}. Rename or remove one of them.`);
      served.set(path, file);
    }
  }

  // The default language's pages come first, so each translation finds the page it translates.
  const pages = new Map<string, Page>();
  const originals = new Map<string, Page>();
  const stem = (file: string) => file.replace(PAGE_FILE, '').replace(HTML_FILE, '');
  /** A page from a Markdown file, or one made from an HTML file. */
  const readPage = async (file: (typeof found)[number], language: NonNullable<PageOptions['language']>): Promise<Page | undefined> => {
    if (!file.html || !readHtml) return parsePage(file.rel, await readFile(file.full, 'utf8'), { ...pageOptions, language });
    const read = await readHtml(file.rel, file.full, warn);
    if (!read) return undefined;
    // Its address, language and version are found as a Markdown file's, from its name; the rest is the HTML's.
    const page = parsePage(file.rel, '', { warn, language, ...(version ? { version } : {}) }) as Page;
    return {
      ...page,
      title: read.title ?? page.title,
      description: read.description,
      format: 'mdx',
      generated: { from: file.rel, what: 'the HTML page', expand: read.expand, lines: true },
    };
  };
  for (const file of found) {
    if (file.language !== main) continue;
    const page = await readPage(file, { code: main, baseFile: file.baseFile, prefix: '' });
    if (!page) continue;
    const twin = originals.get(stem(file.baseFile));
    // `install.md` and `install.en.md`. Two files that differ only in their extension are left to the address check below.
    if (twin && stem(twin.file) !== stem(page.file)) {
      throw new Error(`${twin.file} and ${page.file} would both be the page at ${slashed(page.basePath)}, since a file without a language in its name is in the default language, "${main}". Keep one of them.`);
    }
    if (!twin) originals.set(stem(file.baseFile), page);
    pages.set(file.rel, page);
  }
  for (const file of found) {
    if (file.language === main) continue;
    // A translation takes its original's address. A page with no original exists only in its own language.
    const original = originals.get(stem(file.baseFile));
    const language = { code: file.language, baseFile: file.baseFile, prefix: file.language, ...(original ? { original } : {}) };
    const page = await readPage(file, language);
    if (page) pages.set(file.rel, page);
  }
  content.pages = found.flatMap((file) => pages.get(file.rel) ?? []);

  for (const page of content.pages) languages?.checkPage(page);
  checkAddresses(content.pages, version?.prefix);
  return content;
}

/**
 * Whether the content walk leaves out an entry of a folder, so the build never reads it: names
 * starting with `.`, `node_modules`, and links, which it doesn't follow; and at the top of the
 * content folder or of a version's folder, the settings file, the package files and, unless
 * `leaveOutVersions` is false, `versions/`, whose copies are read each as a site of its own, never
 * as pages of the docs around them. Without the `versions` setting, `versions/` is a folder of
 * pages like any other, so the build passes `false`. `plainnib version` copies the docs by the
 * same rules, leaving `versions/` out, so a copy holds what the build reads.
 */
export function walkLeavesOut(entry: Dirent, atTop: boolean, leaveOutVersions = true): boolean {
  if (entry.name.startsWith('.') || entry.name === 'node_modules') return true;
  if (entry.isDirectory()) return leaveOutVersions && atTop && entry.name === VERSIONS_FOLDER;
  return !entry.isFile() || (atTop && (entry.name === CONFIG_FILE || PACKAGE_FILES.has(entry.name)));
}

/**
 * Whether a folder's entries make it a theme: it has a `theme.json` at its top. A theme in the
 * content folder, such as the `brand/` that `plainnib theme init` writes, is never part of the docs,
 * whether or not the `theme` setting names it.
 */
export function holdsTheme(entries: Dirent[]): boolean {
  // In any capitals, since a Mac's disk finds `Theme.json` as `theme.json`.
  return entries.some((entry) => entry.isFile() && entry.name.toLowerCase() === THEME_FILE);
}

/**
 * Where a file of the content that isn't a page is served: with a folder per language, a file in
 * the default language's folder is served without it (see `Languages.assetPath`), and in a version,
 * a file is served under the version's prefix: `versions/1.x/img/a.png` at `1.x/img/a.png`.
 */
export function servedPath(content: Content, file: string): string {
  const version = content.version;
  const inner = version?.folder ? file.slice(version.folder.length + 1) : file;
  return withPrefix(version?.prefix, content.i18n?.assetPath(inner) ?? inner);
}

/**
 * Stops the build when two pages would have the same address, or addresses that differ only in
 * capitals. `prefix` is what the pages' version starts their addresses with.
 */
export function checkAddresses(pages: Page[], prefix?: string): void {
  // On a Mac or Windows, /Intro and /intro are one folder, so one page would replace the other.
  const byPath = new Map<string, Page>();
  for (const page of pages) {
    const key = addressKey(page.path);
    const clash = byPath.get(key);
    if (clash !== undefined) {
      // A page whose address isn't its file's has a `slug`, which may be the thing to change.
      const slugged = [clash, page].some((each) => each.basePath !== withPrefix(prefix, pathOfFile(each.baseFile)));
      const where =
        clash.path === page.path
          ? `would both be the page at /${page.path}`
          : `would be the pages at /${clash.path} and /${page.path}, ${sameFolder}`;
      throw new Error(`${clash.file} and ${page.file} ${where}. Rename one of them${slugged ? ', or change its "slug"' : ''}.`);
    }
    byPath.set(key, page);
  }
}

/** An address as readers see it: `/guides/install/`, or `/` for the home page. */
export const slashed = (path: string): string => (path ? `/${path}/` : '/');

async function readMeta(file: string, rel: string, warn: (message: string) => void): Promise<FolderMeta> {
  let raw: unknown;
  try {
    raw = JSON.parse(await readFile(file, 'utf8'));
  } catch (error) {
    throw new Error(`${rel} is not valid JSON: ${(error as Error).message}`);
  }
  const meta = raw as Record<string, unknown>;
  if (typeof meta !== 'object' || meta === null || Array.isArray(meta)) {
    throw new Error(`${rel} must hold a JSON object.`);
  }
  for (const key of ['title', 'icon', 'description'] as const) {
    if (meta[key] !== undefined && typeof meta[key] !== 'string') throw new Error(`${rel}: "${key}" must be a string.`);
  }
  for (const key of ['defaultOpen', 'root'] as const) {
    if (meta[key] !== undefined && typeof meta[key] !== 'boolean') throw new Error(`${rel}: "${key}" must be true or false.`);
  }
  if (meta.pages !== undefined && !(Array.isArray(meta.pages) && meta.pages.every((p) => typeof p === 'string'))) {
    throw new Error(`${rel}: "pages" must be a list of names.`);
  }
  if (meta.staticParams !== undefined && !isListOfObjects(meta.staticParams)) {
    const name = variantFolderName(rel.split('/').at(-2) ?? '') || 'name';
    throw new Error(`${rel}: "staticParams" must be a list with an item for each value, such as [{ "${name}": "one" }, { "${name}": "two" }].`);
  }
  for (const key of Object.keys(meta)) {
    if (!META_KEYS.has(key)) warn(`${rel}: "${key}" isn't a setting plainnib knows, so it is ignored.`);
  }
  return {
    file: rel,
    title: meta.title as string | undefined,
    pages: meta.pages as string[] | undefined,
    icon: meta.icon as string | undefined,
    description: meta.description as string | undefined,
    defaultOpen: meta.defaultOpen as boolean | undefined,
    root: meta.root as boolean | undefined,
    ...(meta.staticParams ? { staticParams: meta.staticParams as Record<string, unknown>[] } : {}),
  };
}

const isListOfObjects = (value: unknown): value is Record<string, unknown>[] =>
  Array.isArray(value) && value.every((item) => typeof item === 'object' && item !== null && !Array.isArray(item));

/** A folder named in brackets, such as `(start)`, groups pages without adding to their URL. */
export function isGroupFolder(name: string): boolean {
  return /^\(.+\)$/.test(name);
}

/*
 * Variant folders: a folder named `[name]`, such as `guides/[framework]/`, makes each page inside
 * it once for each of its values, given by `staticParams` (see `src/content/variants.ts`). These
 * checks are here because a page's frontmatter can give the values too.
 */

/** The name of a `[name]` folder, or nothing for another folder. */
export function variantFolderName(segment: string): string | undefined {
  return /^\[(.*)\]$/.exec(segment)?.[1];
}

/** What a `[name]` folder can be called: pages read its value as `props.name`. */
const VALUE_NAME = /^[A-Za-z][A-Za-z0-9_]*$/;

/**
 * The `[name]` folders a page's file sits in, as the default language names it (`baseFile`): each
 * one's place among the file's parts, and its name. Stops the build when a name can't be read as
 * `props.name`, or when two of the folders have the same name.
 */
export function variantFoldersOf(file: string, baseFile: string): { at: number; name: string }[] {
  if (!baseFile.includes('[')) return [];
  const found: { at: number; name: string }[] = [];
  baseFile.split('/').slice(0, -1).forEach((part, at) => {
    const name = variantFolderName(part);
    if (name === undefined) return;
    if (!VALUE_NAME.test(name)) {
      const fixed = name.replace(/[^A-Za-z0-9_]+/g, '_').replace(/^[^A-Za-z]+/, '').replace(/_+$/, '') || 'framework';
      const why = name ? `whose name pages can't read as props.${name}` : 'which has no name';
      throw new Error(
        `${file} is in the folder [${name}], ${why}. A [name] folder's name starts with a letter, then has letters, digits or "_". ` +
          `Rename the folder, such as [${fixed}].`,
      );
    }
    if (found.some((each) => each.name === name)) {
      throw new Error(`${file} is in two folders named [${name}], so props.${name} would have two values. Rename one of them.`);
    }
    found.push({ at, name });
  });
  return found;
}

/**
 * Checks a `staticParams` list, from a `[name]` folder's `_meta.json` (`for: 'folder'`) or a page's
 * frontmatter (`for: 'page'`), and gives its values: each item has a value for each of `names`,
 * each value can be one part of an address, and no two items make the same addresses. `at(i)` says
 * where item `i` is written, and `at()` where the list is, for messages.
 */
export function checkParams(list: Record<string, unknown>[], names: string[], at: (i?: number) => string, scope: 'folder' | 'page'): Record<string, string>[] {
  const example = `{ ${names.map((name) => `"${name}": "…"`).join(', ')} }`;
  const each = scope === 'folder' ? `Each item gives this folder's value, such as ${example}.` : `Each item gives a value for each [name] folder the page is in, such as ${example}.`;
  if (list.length === 0) throw new Error(`${at()}: "staticParams" is empty, so no page would be made. List an item for each value, such as [${example}].`);
  const shown = (values: Record<string, string>) =>
    names.length === 1 ? JSON.stringify(values[names[0] ?? '']) : `{ ${names.map((name) => `"${name}": ${JSON.stringify(values[name])}`).join(', ')} }`;
  const seen = new Map<string, Record<string, string>>();
  return list.map((item, i) => {
    const where = at(i);
    for (const key of Object.keys(item)) {
      if (names.includes(key)) continue;
      const but = scope === 'folder' ? `this folder is [${names[0]}]` : `the page isn't in a folder [${key}]`;
      throw new Error(`${where}: item ${i + 1} of "staticParams" has "${key}", but ${but}. ${each}`);
    }
    const values: Record<string, string> = {};
    for (const name of names) {
      if (!Object.hasOwn(item, name)) throw new Error(`${where}: item ${i + 1} of "staticParams" has no "${name}". ${each}`);
      const value = item[name];
      if (typeof value !== 'string') {
        const quote = typeof value === 'number' ? `; write it in quotes, such as "${value}"` : '';
        throw new Error(`${where}: in "staticParams", the value of [${name}] must be text, not ${JSON.stringify(value) ?? String(value)}${quote}.`);
      }
      const problem = addressPartProblem(value);
      if (problem) {
        throw new Error(`${where}: in "staticParams", the value of [${name}] ${problem}. Values become part of addresses, so use letters, digits, "-", "_" and ".".`);
      }
      values[name] = value;
    }
    const key = addressKey(names.map((name) => values[name]).join('/'));
    const earlier = seen.get(key);
    if (earlier) {
      const twice = names.every((name) => earlier[name] === values[name]);
      throw new Error(`${where}: "staticParams" lists ${twice ? `${shown(values)} twice` : `${shown(earlier)} and ${shown(values)}, ${sameFolder}`}. Keep one of them.`);
    }
    seen.set(key, values);
    return values;
  });
}

/**
 * Why a value can't be one part of an address, as `slug` and a `[name]` folder's values must be,
 * worded to follow their name ("can't be …", "must be …"). Nothing when it can.
 */
export function addressPartProblem(value: string): string | undefined {
  if (value === '.' || value === '..') return `can't be "${value}", which names a folder rather than a page`;
  // `index` would give the page an address like a folder's own page, whose Markdown copy is the folder's.
  if (value.toLowerCase() === 'index') return `can't be "${value}", the name of a folder's own page`;
  if (!SLUG.test(value)) return `must be one part of an address, not ${JSON.stringify(value)}`;
  // Names starting with `.` are left out everywhere else, and many hosts hide them.
  if (value.startsWith('.')) return `can't start with ".", as files and folders whose names do are left out of the site`;
  return undefined;
}

/**
 * The URL path of the page a Markdown file makes: without its extension, without folders in
 * brackets, and `index` stands for its folder. `guides/(basics)/setup.md` → `guides/setup`.
 */
/**
 * A page's address as a Mac or Windows disk compares folder names: without capitals, and with
 * accented letters written one way (`é` as one character or as `e` and an accent).
 */
export function addressKey(path: string): string {
  return path.normalize('NFC').toLowerCase();
}

/** Says why two addresses whose `addressKey` is the same can't both be pages. */
export const sameFolder =
  'which differ only in capitals or in how accented letters are written, so on a Mac or Windows one would replace the other';

export function pathOfFile(file: string): string {
  const segments = file.replace(PAGE_FILE, '').split('/').filter((segment, i, all) => i === all.length - 1 || !isGroupFolder(segment));
  if ((segments.at(-1) ?? '').toLowerCase() === 'index') segments.pop();
  return segments.join('/');
}

const FRONTMATTER = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;

/**
 * A Markdown file without its frontmatter, such as a file a page includes, with the line of the
 * file where what is left starts, counted from 1.
 */
export function withoutFrontmatter(source: string): { body: string; bodyLine: number } {
  const text = source.replace(/^﻿/, '');
  const fm = FRONTMATTER.exec(text);
  if (!fm) return { body: text, bodyLine: 1 };
  return { body: text.slice(fm[0].length), bodyLine: fm[0].split('\n').length };
}

/**
 * Whether a file is left out of the pages: a Markdown file whose name starts with `_`, or that
 * sits in a folder whose name does, such as `_snippets/setup.md`. Pages include these instead.
 */
export function isPartFile(file: string): boolean {
  return PAGE_FILE.test(file) && file.split('/').some((part) => part.startsWith('_'));
}

/** What `parsePage` checks a page's frontmatter against, and where it sends warnings. */
export interface PageOptions {
  /** The `frontmatter` setting's schema. Without one, keys plainnib doesn't read are let be. */
  frontmatter?: FrontmatterSchema;
  warn?: (message: string) => void;
  /**
   * With translations: the page's language, its file as the default language names it, the part
   * its address starts with (`''` in the default language), and the page it translates, if any,
   * whose address it takes.
   */
  language?: { code: string; baseFile: string; prefix: string; original?: Page };
  /** With versions: the page's version, whose name starts its address unless it is the default. */
  version?: VersionPlace;
}

/** A page's language without the `i18n` setting. */
export const DEFAULT_LANGUAGE = 'en';

/** One part of a page's address, as `slug` sets it: letters of any language, digits, `-`, `_` and `.`. */
const SLUG = /^[\p{L}\p{M}\p{Nd}_.-]+$/u;

/**
 * A file's frontmatter, read as YAML (`{}` when there is none), and the text after it. Stops the
 * build when it isn't YAML, or isn't a set of "key: value" lines.
 */
export function readFrontmatter(file: string, source: string): { data: Record<string, unknown>; text: string } {
  let text = source.replace(/^﻿/, '');
  let data: Record<string, unknown> = {};
  const fm = FRONTMATTER.exec(text);
  if (fm) {
    let parsed: unknown;
    try {
      parsed = parseYaml(fm[1] ?? '');
    } catch (error) {
      throw new Error(`${file}: the frontmatter is not valid YAML: ${(error as Error).message}`);
    }
    if (parsed !== null && parsed !== undefined) {
      if (typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error(`${file}: the frontmatter must be a set of "key: value" lines.`);
      }
      data = parsed as Record<string, unknown>;
    }
    text = text.slice(fm[0].length);
  }
  return { data, text };
}

/** Splits frontmatter from Markdown and works out the page's URL path and title. Returns nothing for drafts. */
export function parsePage(file: string, source: string, options: PageOptions = {}): Page | undefined {
  const read = readFrontmatter(file, source);
  const data = read.data;
  let text = read.text;
  if (data.draft === true) return undefined;
  for (const key of ['title', 'description', 'icon', 'image'] as const) {
    if (data[key] !== undefined && typeof data[key] !== 'string') {
      throw new Error(`${file}: "${key}" in the frontmatter must be text.`);
    }
  }
  const image = ((data.image as string | undefined) ?? '').trim();
  if (image && !isPictureForm(image)) {
    throw new Error(`${file}: "image" in the frontmatter must be a file in the content folder, written relative to the page, or a full https:// address, not ${JSON.stringify(data.image)}.`);
  }

  if (data.layout !== undefined && data.layout !== 'docs' && data.layout !== 'home' && data.layout !== 'changelog') {
    throw new Error(`${file}: "layout" in the frontmatter must be "docs", "home" or "changelog".`);
  }
  const actions = readLinks(data.actions, 'actions', file);

  let title = data.title as string | undefined;
  if (title === undefined) {
    const heading = firstHeading(text);
    if (heading) {
      // Marks for headings, such as `[#intro]` or `[!toc]`, mean nothing on the page's title.
      title = withoutMarks(heading.words).trim() || heading.words.trim();
      text = text.slice(heading.length);
    }
  }

  const place = options.language;
  // A translation's name, such as `install.vi.md`, counts as its original's, `install.md`.
  const baseFile = place?.baseFile ?? file;
  const segments = pathOfFile(baseFile).split('/').filter(Boolean);
  const name = baseFile.replace(PAGE_FILE, '').split('/').at(-1) ?? '';
  const isIndex = name.toLowerCase() === 'index';
  const fallbackTitle = isIndex ? (segments.length > 0 ? humanize(segments.at(-1) ?? '') : 'Home') : humanize(name);
  const lineOf = frontmatterLines(source);
  const imageLine = image ? lineOf(['image']) : undefined;

  if (data.feedback !== undefined && typeof data.feedback !== 'boolean') {
    throw new Error(`${file}${lineAt(lineOf(['feedback']))}: "feedback" in the frontmatter must be true or false.`);
  }

  if (data.slug !== undefined) {
    const at = `${file}${lineAt(lineOf(['slug']))}`;
    if (isIndex) {
      throw new Error(`${at}: "slug" can't be set on an index page, because its address is its folder's. Rename the folder instead.`);
    }
    const original = place?.original;
    if (original) {
      const address = slashed([place.prefix, original.basePath].filter(Boolean).join('/'));
      throw new Error(
        `${at}: "slug" can't be set in a translation, because its address follows the original's: ${original.file} is at ${slashed(original.basePath)}, ` +
          `so this page is at ${address}. To change both, set "slug" in ${original.file}.`,
      );
    }
    const slug = data.slug;
    if (typeof slug !== 'string') {
      const quote = typeof slug === 'number' ? `; write a number in quotes, such as slug: "${slug}"` : '';
      throw new Error(`${at}: "slug" in the frontmatter must be text${quote}.`);
    }
    const problem = addressPartProblem(slug);
    if (problem) throw new Error(`${at}: "slug" in the frontmatter ${problem}. Use letters, digits, "-", "_" and ".", such as "intro".`);
    // Only the last part changes: the page stays in its folder, as its file does.
    segments[segments.length - 1] = slug;
  }

  // In `[name]` folders, the frontmatter can give the values to make the page for, and its title and description can name them.
  const variants = variantFoldersOf(file, baseFile).map((folder) => folder.name);
  let staticParams: Record<string, string>[] | undefined;
  if (data.staticParams !== undefined) {
    const at = (i?: number) => `${file}${lineAt(lineOf(i === undefined ? ['staticParams'] : ['staticParams', i]))}`;
    if (!isListOfObjects(data.staticParams)) {
      const name = variants[0] ?? 'name';
      throw new Error(`${at()}: "staticParams" in the frontmatter must be a list with an item for each page to make, such as [{ "${name}": "one" }, { "${name}": "two" }].`);
    }
    if (variants.length === 0) {
      options.warn?.(`${at()}: "staticParams" in the frontmatter gives the values of the [name] folders a page is in, and this page isn't in one, so it is ignored.`);
    } else {
      staticParams = checkParams(data.staticParams, variants, at, 'page');
    }
  }
  if (variants.length > 0) {
    for (const [key, value] of [['title', title], ['description', data.description]] as const) {
      for (const match of typeof value === 'string' ? value.matchAll(PROP_IN_TEXT) : []) {
        const name = match[1] ?? '';
        if (!variants.includes(name)) throw new Error(`${file}${lineAt(lineOf([key]))}: ${missingValue(`${match[0]} in the ${key}`, name, variants)}`);
      }
    }
  }

  const basePath = place?.original ? place.original.basePath : withPrefix(options.version?.prefix, segments.join('/'));
  const page: Page = {
    file,
    path: [place?.prefix, basePath].filter(Boolean).join('/'),
    language: place?.code ?? DEFAULT_LANGUAGE,
    basePath,
    baseFile,
    ...(options.version ? { version: options.version.name } : {}),
    title: title ?? fallbackTitle,
    description: (data.description as string | undefined) ?? '',
    icon: data.icon as string | undefined,
    ...(image ? { image } : {}),
    ...(imageLine !== undefined ? { imageLine } : {}),
    layout: data.layout === 'home' || data.layout === 'changelog' ? data.layout : 'docs',
    actions,
    ...(data.feedback === false ? { feedback: false } : {}),
    format: /\.mdx$/i.test(file) ? 'mdx' : 'md',
    body: text,
    bodyLine: source.slice(0, source.length - text.length).split('\n').length,
    ...(staticParams ? { staticParams } : {}),
  };
  if (options.frontmatter) {
    const checked = checkFrontmatter(options.frontmatter, data);
    for (const problem of checked.problems) options.warn?.(`${file}${lineAt(lineOf(problem.path))}: ${problem.message}`);
    if (checked.fields) page.fields = checked.fields;
  }
  return page;
}

const lineAt = (line: number | undefined) => (line === undefined ? '' : `:${line}`);

/*
 * The page's title from its first heading. The heading's words and the marks at their end are read
 * by hand, from the ends of the line, rather than with patterns, which tried each place in a long
 * line again from every place before it: a 200 KB heading took seconds.
 */

const isBlank = (char: string | undefined) => char === ' ' || char === '\t';
/** Blank lines, then a `#` with up to three spaces before it and a space or tab after it. */
const HEADING_START = /^(?:[ \t]*\r?\n)*[ \t]{0,3}#(?=[ \t])/;
/** What ends a line. A heading's line must end with `\n`, `\r\n` or the end of the file. */
const LINE_END = /[\n\r\u2028\u2029]/g;

/**
 * A `#` heading starting the page, after any blank lines: its words, without the spaces around
 * them and the `#`s that can close the line, and the length of the text up to the next line.
 */
function firstHeading(text: string): { words: string; length: number } | undefined {
  const start = HEADING_START.exec(text);
  if (!start) return undefined;
  const from = start[0].length;
  LINE_END.lastIndex = from;
  const lineEnd = LINE_END.exec(text)?.index ?? text.length;
  const ending = lineEnd === text.length ? '' : text[lineEnd] === '\n' ? '\n' : text.startsWith('\r\n', lineEnd) ? '\r\n' : undefined;
  if (ending === undefined) return undefined;
  const line = text.slice(from, lineEnd);
  let first = 0;
  while (isBlank(line[first])) first++;
  const length = lineEnd + ending.length;
  // Only spaces after the `#` make an empty title, when there are at least two of them.
  if (first === line.length) return first > 1 ? { words: '', length } : undefined;
  let last = line.length;
  while (isBlank(line[last - 1])) last--;
  // `## Title ##`: the closing `#`s need a space or tab before them.
  let hashes = last;
  while (hashes > first && line[hashes - 1] === '#') hashes--;
  let closing = hashes;
  while (closing > first && isBlank(line[closing - 1])) closing--;
  if (hashes < last && closing < hashes) last = closing;
  return { words: line.slice(first, last), length };
}

/** A title without the marks for headings at its end, such as ` [#intro]`, ` [toc]` or ` [!toc]`, each after a space or tab. */
function withoutMarks(title: string): string {
  let end = title.length;
  while (title[end - 1] === ']') {
    // A mark holds no `]` and no spaces, and its `[` comes after a space or tab.
    let open = end - 1;
    while (open > 0 && !/[\]\s]/.test(title[open - 1] ?? '')) open--;
    const mark = title.slice(open + 1, end - 1);
    if (title[open] !== '[' || !isBlank(title[open - 1]) || !(mark.startsWith('#') || mark === 'toc' || mark === '!toc')) break;
    end = open;
    while (isBlank(title[end - 1])) end--;
  }
  return title.slice(0, end);
}

/**
 * Finds where things are written in a file's frontmatter, for messages: the line of the file
 * where the key or list item at `path` is, such as `['slug']` or `['tags', 2]`. When the path goes
 * deeper than what is written, the line of the deepest part that is. The frontmatter is read
 * again, keeping positions, only when a line is asked for.
 */
export function frontmatterLines(source: string): (path: (string | number)[]) => number | undefined {
  let yaml: { text: string; document: ReturnType<typeof parseDocument> } | null | undefined;
  return (path) => {
    if (yaml === undefined) {
      const fm = FRONTMATTER.exec(source.replace(/^﻿/, ''));
      yaml = fm ? { text: fm[1] ?? '', document: parseDocument(fm[1] ?? '', { uniqueKeys: false }) } : null;
    }
    if (!yaml) return undefined;
    let node: unknown = yaml.document.contents;
    let offset: number | undefined;
    for (const step of path) {
      let at: Node | undefined;
      let next: unknown;
      if (isMap(node)) {
        const pair = node.items.find((item) => isScalar(item.key) && String(item.key.value) === String(step));
        at = pair?.key as Node | undefined;
        next = pair?.value;
      } else if (isSeq(node) && typeof step === 'number') {
        at = node.items[step] as Node | undefined;
        next = at;
      }
      if (!at?.range) break;
      offset = at.range[0];
      node = next;
    }
    // The frontmatter starts on the file's second line, after `---`.
    return offset === undefined ? undefined : yaml.text.slice(0, offset).split('\n').length + 1;
  };
}
