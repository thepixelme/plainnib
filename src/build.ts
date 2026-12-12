import { readdir, readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SiteWriter } from './build/writer.ts';
import { addApiPages, apiEditFile } from './api/pages.ts';
import { readApiSite, type ApiSite, type ApiSiteFiles } from './api/site.ts';
import { CONFIG_FILE, loadConfig, siteUrls, TOP_FILES, VERSIONS_FOLDER, type NavLink, type SearchService, type SiteConfig, type SiteUrls, type VersionSetting } from './config.ts';
import { readFrontmatterSchema } from './content/frontmatter.ts';
import { addUntranslatedPages, Languages } from './content/i18n.ts';
import { DEFAULT_LANGUAGE, loadContent, servedPath, slashed, sourceOf, type Content, type Page } from './content/load.ts';
import { gitDates, gitHistory, type FileHistory } from './content/git.ts';
import { editLinks } from './content/github.ts';
import { buildTree, pagesInOrder, sectionNameOf, sectionOf, tabOf, tabsOf, titleWithValues, type SiteTree, type TreeFolder } from './content/tree.ts';
import { addVariantPages } from './content/variants.ts';
import { inFolder, Versions, type VersionPlace } from './content/versions.ts';
import { accentNotes } from './theme/colour.ts';
import { backgroundsOf, colourOf, loadTheme, themeColourNotes, themeHead } from './theme/themes.ts';
import { buildFeed, feedPath } from './feed/rss.ts';
import { GRAPH_CSS, GRAPH_SCRIPT, graphHtml, graphMarkdown, graphOf, MOST_PAGES, tooLargeHtml, tooLargeMarkdown, type Graph, type GraphPage } from './graph/view.ts';
import { llmsFiles, type LlmsPage, type LlmsVersion, type LlmsVersions } from './llms/index.ts';
import { TypeFiles } from './markdown/auto-type-table.ts';
import { changelogEntries } from './markdown/changelog.ts';
import { followLead } from './markdown/include.ts';
import { resolveLink, type LinkTargets } from './markdown/links.ts';
import { drawTitles, loadMath, MATH_CSS } from './markdown/math.ts';
import { loadMermaid } from './markdown/mermaid.ts';
import { loadOwnComponents } from './markdown/own-components.ts';
import { MarkdownRenderer, type AnchorLink, type ExternalLink, type RenderedPage } from './markdown/render.ts';
import { TypeScriptService } from './markdown/typescript.ts';
import { OpenApiFiles } from './openapi/site.ts';
import { DataFiles } from './schema/files.ts';
import { buildSearchFile, searchFilePath, serviceScript, type SearchDoc } from './search/index.ts';
import { notFoundHtml, renderPage, type LanguageVersion, type VersionLink, type VersionView } from './theme/page.ts';
import { previewPictures } from './theme/social.ts';
import { loadSocialImages, socialFontFiles } from './theme/social-images.ts';
import { listOf, readSiteText } from './theme/text.ts';
import { ASSETS_DIR, licenceComment, readLicence } from './util.ts';

/** A file of the built site: either its contents, or the path of a file to copy. */
export interface OutputFile {
  data?: string | Uint8Array;
  source?: string;
  /** Makes the contents when the site is written, such as a preview picture, so a build doesn't hold them all. */
  make?: () => Promise<Uint8Array>;
}

/**
 * Where a build puts each file as soon as it is made: `buildSite` keeps them in memory, and
 * `plainnib build` writes them to disk (see src/build/writer.ts), so it needn't hold the whole site.
 */
export interface OutputSink {
  /** Takes one file, keyed by its path relative to the site root. A file given again at the same path replaces the earlier one. */
  add(path: string, file: OutputFile): void;
}

/** One entry of `/_plainnib/pages.json`. */
export interface PageInfo {
  /** URL path relative to the site root, without slashes at either end. `''` is the home page. */
  path: string;
  /** The page's language: a code from the `i18n` setting, or `en` without one. */
  language: string;
  title: string;
  description: string;
  /** Title of the top-level folder, as readers see it; `''` for pages at the top level. */
  section: string;
  /** Name of the top-level folder, used to filter search; `''` for pages at the top level. */
  sectionName: string;
  /** Full URL of the page, or a path from the domain root when the site URL is unknown. */
  url: string;
  /** Path of the page's Markdown copy, relative to the site root. */
  markdown: string;
  /** The day the page was last committed (`2026-12-08`), when `lastUpdated` is on and git knows it. */
  lastUpdated?: string;
  /**
   * With a `frontmatter` schema set, the keys in its `properties` that the page's frontmatter sets,
   * with their values as plain JSON. Left out for pages that set none.
   */
  fields?: Record<string, unknown>;
  /**
   * For a page made once for each value of the `[name]` folders it is in, its values, such as
   * `{ "framework": "astro" }`. Left out for other pages.
   */
  props?: Record<string, string>;
  /** With the `versions` setting, the name of the page's version, such as `1.x`. Left out without it. */
  version?: string;
}

/** One of the site's languages, in `/_plainnib/pages.json`. */
export interface LanguageInfo {
  /** Its code, such as `vi`, which starts its pages' addresses, except in the default language. */
  code: string;
  /** Its name, from `names` in the `i18n` setting, or else its code. */
  name: string;
  /** Set on the default language, whose pages' addresses have no prefix. */
  default?: true;
}

/** One of the docs' versions, in `/_plainnib/pages.json`. */
export interface VersionInfo {
  /** Its name, which starts its pages' addresses, after the language's code, unless it is the default. */
  name: string;
  /** What the version menu calls it. */
  label: string;
  /** Set on the default version, whose pages' addresses have no prefix. */
  default?: true;
  /** For a version hosted elsewhere, its address; it has no pages here. */
  url?: string;
}

/** `/_plainnib/pages.json`: the list the MCP server reads. */
export interface PagesFile {
  version: 1;
  title: string;
  description: string;
  url: string | null;
  /** Set when pages ask the search endpoint (`"search": {"server": true}`), so `serve` answers it. */
  searchServer?: true;
  /**
   * With `search.service`, the service pages ask, as the setting names it, so `plainnib search
   * upload` knows where to send the records. It holds only the key that can search.
   */
  searchService?: SearchService;
  /**
   * With the `i18n` setting, every language, the default first. Without it, and in files made
   * before languages were listed, the site has one language: its pages'.
   */
  languages?: LanguageInfo[];
  /** With the `versions` setting, every version, newest first, as the setting lists them. */
  versions?: VersionInfo[];
  pages: PageInfo[];
}

export interface SiteBuild {
  root: string;
  config: SiteConfig;
  urls: SiteUrls;
  /** Every output file, keyed by its path relative to the site root. */
  files: Map<string, OutputFile>;
  pages: PageInfo[];
  /** Problems worth fixing; `--strict` fails on any of them. */
  warnings: string[];
  /** Things worth knowing that need no fixing. */
  notes: string[];
  /** Every link to another site, with where it is written, for `plainnib check`. */
  externalLinks: ExternalLink[];
}

export interface BuildOptions {
  /** Paths inside the content folder to skip, such as the output folder. */
  ignore?: string[];
  /** Adds the live-reload script to each page. */
  dev?: boolean;
  /** Reuse a renderer between builds (keeps code highlighting warm in `dev`). */
  renderer?: MarkdownRenderer;
  /**
   * Keep TypeScript running between builds, as `dev` does, which closes it when it stops. Without
   * it, a build starts TypeScript when a page first needs it, and closes it when the build ends.
   */
  typescript?: TypeScriptService;
  /**
   * With `socialImages`, what is done about the preview pictures, which takumi-js draws. `draw`,
   * the default, as `build` does: takumi-js must be installed, and the pictures are drawn as the
   * site is written. `check`, as `check` does: takumi-js is used only when it is installed, for its
   * warnings about characters no font draws. `skip`, as the MCP server does, and `dev` always:
   * takumi-js isn't looked for, and no picture is made.
   */
  pictures?: 'draw' | 'check' | 'skip';
  /**
   * With the `versions` setting, build only the version of this name, at its own addresses, as
   * `plainnib dev --only-version` does for speed on a large site. A name that isn't one of the
   * versions built here stops the build.
   */
  onlyVersion?: string;
  /**
   * Make the site from API files alone, read from `folder`, which must be their `root`: their
   * pages, and nothing else from the folder (see src/api/site.ts).
   */
  api?: ApiSiteFiles;
}

const MINISEARCH_FILE = fileURLToPath(import.meta.resolve('minisearch'));
let minisearch: Promise<Uint8Array> | undefined;

/**
 * MiniSearch's module, which the browser loads to search, as sites serve it: the file as it is,
 * after a comment holding MiniSearch's licence, as MIT asks of every copy. The licence is the file
 * beside its package.json; without one, the comment names the licence its package.json gives.
 * Made once, for every build, `dev` and `build` alike.
 */
function minisearchScript(): Promise<Uint8Array> {
  if (minisearch) return minisearch;
  const made = (async () => {
    const code = await readFile(MINISEARCH_FILE);
    const found = await packageHolding(MINISEARCH_FILE, 'minisearch');
    const named = found?.version ? `MiniSearch ${found.version}` : 'MiniSearch';
    const licence = found && (await readLicence(found.folder));
    const text = licence ? `${named}, under this licence, from its file ${licence.file}:\n\n${licence.text}` : `${named}${found?.license ? `, ${found.license} licence` : ''}.`;
    return Buffer.concat([Buffer.from(licenceComment(text)), code]);
  })();
  minisearch = made;
  // A failed read isn't kept, so the next build in a `dev` process tries again.
  made.catch(() => {
    if (minisearch === made) minisearch = undefined;
  });
  return made;
}

/** The package named `name` whose folder holds `file`: the folder, and the version and licence its package.json gives. */
async function packageHolding(file: string, name: string): Promise<{ folder: string; version?: string; license?: string } | undefined> {
  for (let at = dirname(file); ; at = dirname(at)) {
    const manifest = await readFile(join(at, 'package.json'), 'utf8')
      .then((text) => JSON.parse(text) as Record<string, unknown>)
      .catch(() => undefined);
    if (manifest?.name === name) {
      const text = (value: unknown) => (typeof value === 'string' ? value : undefined);
      return { folder: at, version: text(manifest.version), license: text(manifest.license) };
    }
    if (dirname(at) === at) return undefined;
  }
}

/** Builds a content folder into the files of a static site, in memory. */
export async function buildSite(folder: string, options: BuildOptions = {}): Promise<SiteBuild> {
  const files = new Map<string, OutputFile>();
  const { root, config, urls, pages, warnings, notes, externalLinks } = await buildSiteTo(folder, { add: (path, file) => void files.set(path, file) }, options);
  return { root, config, urls, files, pages, warnings, notes, externalLinks };
}

/**
 * Builds a content folder into the files of a static site, giving each file to `sink` as soon as
 * it is made, so a page is never held longer than it takes to make it. Pages with a graph are the
 * exception: they are finished once every page's links are known.
 */
export async function buildSiteTo(folder: string, sink: OutputSink, options: BuildOptions = {}): Promise<Omit<SiteBuild, 'files'>> {
  const root = resolve(folder);
  // A site made from API files reads them, and the settings file beside the first, and nothing else.
  const apiSite = options.api ? await readApiSite({ ...options.api, root }) : undefined;
  const config = apiSite?.config ?? (await loadConfig(root));
  const urls = siteUrls(config);
  // The theme. Its folder, when it is in the content folder, holds a theme.json, so the content walk leaves it out.
  const theme = loadTheme(config.theme, root);
  const themeOfPages = themeHead(theme, (path) => urls.href(path));
  // A package a feature needs is looked for only when the feature is on, before anything else is read.
  const math = config.math ? await loadMath(root) : undefined;
  const mermaid = config.mermaid ? await loadMermaid(root) : undefined;
  // Read afresh on every build, so the dev server shows a schema or API file's changes.
  const dataFiles = apiSite?.files ?? new DataFiles(root);
  const notes: string[] = [];
  const frontmatter = config.frontmatter === undefined ? undefined : readFrontmatterSchema(config.frontmatter, dataFiles);
  if (frontmatter && frontmatter.unchecked.length > 0) {
    const keywords = frontmatter.unchecked.map((keyword) => `"${keyword}"`);
    const list = keywords.length > 1 ? `${keywords.slice(0, -1).join(', ')} and ${keywords.at(-1)}` : keywords[0];
    notes.push(`The frontmatter schema in ${frontmatter.file} uses ${list}, which plainnib doesn't check, so pages aren't held to ${keywords.length > 1 ? 'them' : 'it'}.`);
  }
  const languages = config.i18n ? new Languages(config.i18n) : undefined;
  const versions = config.versions ? new Versions(config.versions, languages) : undefined;
  // The fonts for preview pictures aren't part of the site.
  const leaveOutFonts = fontsLeftOut(config, dataFiles);
  /**
   * The content of each version built here, the default first: each is a site within the site,
   * read from its own folder, with its own sidebar, home page and components. Without versions, the
   * content folder's.
   */
  const parts: Content[] = [];
  const built = options.onlyVersion === undefined ? versions?.local : [onlyVersionOf(config.versions, options.onlyVersion)];
  for (const version of built ?? [undefined]) {
    const part = apiSite?.content ?? (await loadContent(root, { ignore: options.ignore, frontmatter, i18n: languages, html: config.html, ...(version ? { version: versions?.place(version.name) } : {}) }));
    leaveOutFonts(part);
    // A page in `[name]` folders becomes a page for each value, before API pages and copies of untranslated pages take their addresses.
    addVariantPages(part);
    parts.push(part);
  }
  // The versions share one list of warnings, in the order they are read.
  const warnings = (parts[0] as Content).warnings;
  for (const part of parts.slice(1)) {
    warnings.push(...part.warnings);
    part.warnings = warnings;
  }
  notes.push(...(await unlistedVersions(root, versions)));
  // The words plainnib writes into pages, in each language.
  const textIn = readSiteText(config.i18n, dataFiles, (message) => warnings.push(message), config);
  const apis = new OpenApiFiles(dataFiles, config.openapi, (message) => warnings.push(message));
  for (const part of parts) {
    // API pages are made before the sidebar, so they take their place in it like written pages.
    addApiPages(part, config, versions, apis);
    apiSite?.finish(part);
    // Then each page not yet translated into a language is shown there as it is, so every language has every page.
    addUntranslatedPages(part);
  }
  // A file a reader keeps out of the site, such as griffe's JSON, stays out of every version, whichever version's entry read it.
  if (parts.length > 1) for (const part of parts) apis.leaveOutHidden(part);
  // A version without pages has no home page for the version menu's link to it to go to.
  for (const part of versions ? parts : []) {
    if (part.pages.length > 0) continue;
    const place = part.version as VersionPlace;
    const where = place.folder ? `${place.folder}/, the folder of the version "${place.name}", has` : `The current docs, the version "${place.name}", have`;
    const fix = place.folder ? 'Copy the docs of that version there' : 'Write its pages in the content folder';
    warnings.push(`${where} no pages, so the version menu's link to it goes to a page that isn't there. ${fix}, or take it out of "versions" in ${CONFIG_FILE}.`);
  }
  /** The default version's content, the only one without versions. */
  const main = parts[0] as Content;
  // The default version's addresses have no prefix, so none may start where another version's pages are.
  // (With `onlyVersion`, the default version may not be built.)
  if (versions && main.version?.prefix === '') {
    for (const page of main.pages) versions.checkPage(page);
    for (const file of main.assets) versions.checkAsset(file, servedPath(main, file));
  }
  /** Every page, of every version. */
  const allPages = parts.length === 1 ? main.pages : parts.flatMap((part) => part.pages);
  /** Every file that isn't a page, of every version. */
  const allAssets = parts.length === 1 ? main.assets : parts.flatMap((part) => part.assets);
  /** The content each page is in: its version's. */
  const partOf = (page: Page) => (page.version === undefined ? main : (parts.find((part) => part.version?.name === page.version) ?? main));
  /** The languages, the default first. */
  const codes = languages?.all ?? [DEFAULT_LANGUAGE];
  /** Where a sidebar is kept: by version and language. */
  const scope = (version: string | undefined, code: string) => (version === undefined ? code : `${version}\n${code}`);
  const trees = new Map(parts.flatMap((part) => codes.map((code): [string, SiteTree] => [scope(part.version?.name, code), buildTree(part, code)])));
  /** The default language's sidebar in the default version, which the "not found" page shows. */
  const tree = trees.get(scope(main.version?.name, codes[0] ?? DEFAULT_LANGUAGE)) as SiteTree;
  const treeOf = (page: Page) => trees.get(scope(page.version, page.language)) ?? tree;
  // Tabs in the header have a label of their own, wanted in each language once the site has tabs.
  if (config.frame.tabs === 'header' && [...trees.values()].some((each) => tabsOf(each).length > 0)) textIn.use('headerTabs');
  // In a version, the sidebar's links starting with `/` are read from the version's top, as the links in its pages are.
  if (versions) for (const part of parts) for (const code of codes) versionLinks(trees.get(scope(part.version?.name, code)) as SiteTree, versions, part);
  const pagesIn = (part: Content, code: string) => (languages ? part.pages.filter((page) => page.language === code) : part.pages);
  warnings.push(...theme.warnings);
  // The colours, and what a theme loads from other sites, are choices: notes, which never stop a build.
  notes.push(...theme.notes, ...themeColourNotes(theme, config.accent), ...accentNotes(config.accent, backgroundsOf(theme)));
  let dates = new Map<string, string>();
  let history = new Map<string, FileHistory>();
  if (config.pageHistory) {
    // One `git log` gives both: the history follows renames, and the dates stay as `gitDates` gives them.
    const git = await gitHistory(root, config.lastUpdated);
    if (config.lastUpdated) dates = git.dates;
    history = git.history;
    if (git.warning) warnings.push(git.warning);
  } else if (config.lastUpdated) {
    const git = await gitDates(root);
    dates = git.dates;
    if (git.warning) warnings.push(git.warning);
  }
  // Each version's pages, the default version's first, and in each, each language's pages in its sidebar's order, the default language's first.
  const ordered = parts.flatMap((part) => codes.flatMap((code) => pagesInOrder(trees.get(scope(part.version?.name, code)) as SiteTree, pagesIn(part, code))));
  // Previous and next links stay inside a page's version, language and tab; outside the tabs, they skip the tabs' pages.
  const sequences = new Map<string, Page[]>();
  const scopeOf = (page: Page) => `${scope(page.version, page.language)}\n${tabOf(treeOf(page), page)?.path ?? ''}`;
  for (const part of parts) {
    for (const code of codes) {
      for (const page of pagesInOrder(trees.get(scope(part.version?.name, code)) as SiteTree, [])) {
        sequences.set(scopeOf(page), [...(sequences.get(scopeOf(page)) ?? []), page]);
      }
    }
  }
  const sequenceOf = (page: Page) => sequences.get(scopeOf(page)) ?? [];
  // A page made in memory, such as `reference/api/orders.md`, answers links to `.md` and `.mdx` alike.
  const fileKeys = (page: Page, file: string) => (page.generated ? [file, `${file}x`] : [file]);
  /** A file of a page's version, written inside its folder, as a path in the content folder. */
  const fileOf = (page: Page, file: string) => inFolder(partOf(page).version?.folder, file);
  const byFile = new Map<string, Page>();
  for (const page of allPages) {
    if (!page.untranslated) for (const key of fileKeys(page, page.file)) byFile.set(key, page);
  }
  // With translations, a link can name a page's file in any language, `install.vi.md` or `vi/install.md`, translated yet or not.
  // A page made for a value is named by the file it is made from, `[framework]/install.vi.md`.
  for (const page of languages ? allPages : []) {
    for (const key of fileKeys(page, languages ? fileOf(page, languages.fileIn(page.language, page.variant?.file ?? page.baseFile)) : page.file)) {
      if (!byFile.has(key)) byFile.set(key, page);
    }
  }
  // With a folder per language, the default language's files are served without its folder; in a version, under its prefix.
  const assetPaths = new Map(parts.flatMap((part) => part.assets.flatMap((file): [string, string][] => {
    const served = servedPath(part, file);
    return served === file ? [] : [[file, served]];
  })));
  // The site's own stylesheets and scripts, at the addresses their files are served at.
  const servedPaths = new Set(allAssets.map((file) => assetPaths.get(file) ?? file));
  const siteFile = (key: 'styles' | 'scripts') =>
    config[key].map((file) => {
      const served = assetPaths.get(file) ?? file;
      if (!servedPaths.has(served)) {
        throw new Error(`${CONFIG_FILE}: "${key}" names ${file}, but the content folder has no such file.`);
      }
      return served;
    });
  /**
   * The settings as pages show them. With versions, the current docs' files are served where their
   * version's are, under its prefix when it isn't the default, so the logo, a file of the current
   * docs, is shown from there.
   */
  const logo = config.logo;
  const shown: SiteConfig = versions && logo ? { ...config, logo: { light: assetPaths.get(logo.light) ?? logo.light, dark: assetPaths.get(logo.dark) ?? logo.dark } } : config;
  const siteStyles = siteFile('styles');
  const siteScripts = siteFile('scripts');
  // The site's own components, from `_components/`, and the stylesheets and scripts of those a page uses, which come first, so the site's own can change them.
  // Each version has its own, in its folder.
  const componentsIn = new Map<string | undefined, Awaited<ReturnType<typeof loadOwnComponents>>>();
  // A site made from API files has no components of its own, and its folder's `_components/` isn't read.
  for (const part of apiSite ? [] : parts) {
    const folder = part.version?.folder;
    componentsIn.set(
      part.version?.name,
      await loadOwnComponents(root, { languages, assets: allAssets, files: dataFiles, math: math !== undefined, ...(folder ? { folder } : {}), warn: (message) => warnings.push(message) }),
    );
  }
  const withOwn = (own: string[], site: string[]) => (own.length === 0 ? site : [...new Set([...own.map((file) => assetPaths.get(file) ?? file), ...site])]);
  const targets: LinkTargets = {
    byFile,
    byPath: new Map(allPages.map((page) => [page.path, page])),
    assets: new Set(allAssets),
    ...(assetPaths.size > 0 ? { assetPaths } : {}),
    urls,
  };
  /**
   * What links in a version's pages go to: with versions, a link starting with `/` is read from the
   * version's top, its folder for files and its first address for pages, so a copied version keeps
   * working as it was. The current docs, when they are the default version, need nothing more.
   */
  const versionTargets = new Map<string | undefined, LinkTargets>();
  const targetsOfVersion = (page: Page): LinkTargets => {
    if (!versions) return targets;
    let found = versionTargets.get(page.version);
    if (!found) {
      const place = partOf(page).version as VersionPlace;
      const name = place.name;
      found = place.folder || place.prefix ? { ...targets, top: { folder: place.folder, address: (path) => versions.address(name, path), outside: (path) => versions.outside(path) } } : targets;
      versionTargets.set(page.version, found);
    }
    return found;
  };
  /** Each page in each language, by language and address without the language's prefix: its translations, in its version. */
  const translations = new Map(allPages.map((page) => [`${page.language}\n${page.basePath}`, page]));
  /** The address of the home page of a page's version, without the language's prefix: `''` in the default version, else the version's name. */
  const homeBase = (page: Page) => partOf(page).version?.prefix ?? '';
  /**
   * With more than one language, a page in each, for the language menu and the links for search
   * engines: its version, or where it has none, such as a page written only in Vietnamese, the
   * language's home page.
   */
  const languageVersions = (page: Page): LanguageVersion[] | undefined => {
    if (!languages || languages.all.length < 2) return undefined;
    return languages.all.flatMap((code): LanguageVersion[] => {
      const version = translations.get(`${code}\n${page.basePath}`);
      if (version) return [{ code, path: version.path, translated: !version.untranslated }];
      const home = translations.get(`${code}\n${homeBase(page)}`);
      return home ? [{ code, path: home.path, translated: false }] : [];
    });
  };
  /** Each page by its version, language and file inside its version, for the version menu: the same page in another version has the same file. */
  const byPlace = new Map(allPages.map((page) => [`${scope(page.version, page.language)}\n${page.baseFile}`, page]));
  /**
   * With versions, what a page shows of its version: the menu, with this page in each version, or
   * that version's home page where it isn't; the notice; and whether search engines may list it.
   * On the "not found" page, only the default version's name and home page.
   */
  const versionView = (page: Page | undefined): VersionView | undefined => {
    if (!versions) return undefined;
    const language = page?.language ?? codes[0] ?? DEFAULT_LANGUAGE;
    const current = versions.get(page?.version) ?? versions.default;
    const labelOf = (version: VersionSetting) => version.labels?.[language] ?? version.label;
    /** A version's home page in the page's language: the page at its first address, or else the first page in its sidebar. */
    const homeIn = (name: string): string => {
      const prefix = versions.place(name).prefix;
      const sidebar = trees.get(scope(name, language));
      const home = translations.get(`${language}\n${prefix}`) ?? (sidebar && pagesInOrder(sidebar, [])[0]);
      return home ? home.path : (languages?.address(language, prefix) ?? prefix);
    };
    const sameIn = (name: string) => (page ? byPlace.get(`${scope(name, language)}\n${page.baseFile}`) : undefined);
    const menu = page
      ? versions.all.map((version): VersionLink => {
          const label = labelOf(version);
          if (version.url !== undefined) return { name: version.name, label, href: version.url, samePage: false };
          const same = sameIn(version.name);
          return { name: version.name, label, href: urls.pageHref(same?.path ?? homeIn(version.name)), samePage: same !== undefined };
        })
      : [];
    const kind = page ? versions.notice(current.name) : undefined;
    const main = versions.default;
    return {
      name: current.name,
      label: labelOf(current),
      home: urls.pageHref(homeIn(current.name)),
      menu,
      ...(kind ? { notice: { kind, label: labelOf(main), href: urls.pageHref(sameIn(main.name)?.path ?? homeIn(main.name)) } } : {}),
      noIndex: current.noIndex,
    };
  };
  const idsByPath = new Map<string, Set<string>>();
  /** For each language other than the default, what links name its pages written only in it by, besides their own. */
  const ownTargets = new Map<string, { byFile: Map<string, Page>; byPath: Map<string, Page> }>();
  const languageTargets = new Map<string, LinkTargets>();
  /**
   * What links in a page go to: in another language than the default, a link to a default-language
   * page goes to its version in the page's language, so readers stay in their language. A link to
   * a page in another language stays as written.
   */
  const languageTargetsFor = (page: Page): LinkTargets => {
    const base = targetsOfVersion(page);
    if (!languages || page.language === languages.default) return base;
    const copy = page.untranslated === true;
    const key = `${scope(page.version, page.language)}\n${copy}`;
    let found = languageTargets.get(key);
    if (!found) {
      const language = page.language;
      let own = ownTargets.get(language);
      if (!own) {
        // A page written only in this language also answers to its address without the prefix, and
        // with translations beside their pages, to its file's name without the language: `tips.md` for `tips.vi.md`.
        own = { byFile: new Map(byFile), byPath: new Map(targets.byPath) };
        for (const part of parts) {
          for (const each of pagesIn(part, language)) {
            if (each.untranslated || translations.has(`${languages.default}\n${each.basePath}`)) continue;
            if (!own.byPath.has(each.basePath)) own.byPath.set(each.basePath, each);
            if (languages.parser !== 'dot') continue;
            for (const key of fileKeys(each, fileOf(each, each.variant?.file ?? each.baseFile))) if (!own.byFile.has(key)) own.byFile.set(key, each);
          }
        }
        ownTargets.set(language, own);
      }
      found = {
        ...base,
        byFile: own.byFile,
        byPath: own.byPath,
        localize: (target, fragment) => {
          if (target.language !== languages.default) return target;
          const version = translations.get(`${language}\n${target.basePath}`);
          if (!version) return target;
          // In a copy, a `#` part the translation lacks goes to the original: the copy's readers can't fix it.
          // Copies are built last, so every translation's ids are known by then.
          if (copy && fragment && fragment !== 'top' && !version.untranslated && !idsByPath.get(version.path)?.has(fragment)) return target;
          return version;
        },
      };
      languageTargets.set(key, found);
    }
    return found;
  };
  /** The pages made from each file in `[name]` folders, by version, language and that file, in the order of their values. */
  const madeFrom = new Map<string, Page[]>();
  const madeKey = (page: Page) => `${scope(page.version, page.language)}\n${page.variant?.file}`;
  for (const page of allPages) {
    if (!page.variant) continue;
    const key = madeKey(page);
    madeFrom.set(key, [...(madeFrom.get(key) ?? []), page]);
  }
  for (const made of madeFrom.values()) made.sort((a, b) => (a.variant?.index ?? 0) - (b.variant?.index ?? 0));
  /**
   * What links in a page go to. With `[name]` folders, a link to a file in one goes to the page made
   * for the linking page's values. When the linking page has no value for one of the file's
   * folders, or values the file isn't made for, it goes to the first of the pages that fit, with a
   * warning that names an address to link instead.
   */
  const targetsFor = (page: Page): LinkTargets => {
    const base = languageTargetsFor(page);
    if (madeFrom.size === 0) return base;
    const own = page.props ?? {};
    const has = (name: string) => Object.hasOwn(own, name);
    return {
      ...base,
      variant: (found, fragment) => {
        const made = madeFrom.get(madeKey(found)) ?? [found];
        const names = Object.keys(found.props ?? {});
        const missing = names.filter((name) => !has(name));
        const agree = made.filter((each) => names.every((name) => !has(name) || each.props?.[name] === own[name]));
        const choices = agree.length > 0 ? agree : made;
        const shown = (each: Page) => base.localize?.(each, fragment) ?? each;
        const chosen = shown(choices[0] ?? found);
        // Without a warning: the page for the linking page's values, or the only page that fits.
        if (agree.length > 0 && (choices.length < 2 || missing.length === 0)) return { page: chosen };
        const why =
          agree.length === 0
            ? `which has no page for ${names.filter(has).map((name) => `${name} "${own[name]}"`).join(' and ')}`
            : `which is a page for each ${missing.join(' and ')}`;
        // When the file makes only one page, its address is the one to name.
        const other = shown(choices[1] ?? choices[0] ?? found);
        return { page: chosen, note: `${why}, so it goes to the first, ${slashed(chosen.path)}. To choose one, link its address instead, such as ${slashed(other.path)}` };
      },
    };
  };
  // In a version, a page's `image` starting with `/` is read from the version's top, as its links are.
  const pictureOf = previewPictures(config, urls, targets.assets, (message) => warnings.push(message), assetPaths, versions ? (page) => targetsOfVersion(page).top : undefined);
  // Preview pictures are drawn by `build`, not `dev`, which keeps its rebuilds fast, nor `check` or the MCP server, which write no site.
  const pictures = options.dev ? 'skip' : (options.pictures ?? 'draw');
  const social =
    config.socialImages && pictures !== 'skip'
      ? await loadSocialImages({
          config,
          colours: { background: colourOf(theme, 'light', 'bg'), text: colourOf(theme, 'light', 'fg'), muted: colourOf(theme, 'light', 'muted'), accent: colourOf(theme, 'light', 'accent') },
          setting: config.socialImages,
          urls,
          folder: root,
          files: dataFiles,
          assets: allAssets,
          assetPaths,
          warn: (message) => warnings.push(message),
          note: (message) => notes.push(message),
          ifInstalled: pictures === 'check',
        })
      : undefined;
  const editLink = await editLinks(root, config.github, (message) => warnings.push(message));
  /** Where a page's edit link goes: its file, the file it is made from, or the file its reader names (see `ReaderPage.edit`). */
  const editUrlOf = (page: Page): string | undefined => {
    if (!editLink) return undefined;
    const own = apiEditFile(page);
    if (own === null) return undefined;
    return own === undefined ? editLink(page.generated?.from ?? page.file) : editLink(own, true);
  };

  /** The path of every file given to the sink, for the check of links to site paths at the end. */
  const made = new Set<string>();
  /** The paths whose file, for now, is copied as it is, such as the content folder's own. */
  const copied = new Set<string>();
  const output = (path: string, file: OutputFile) => {
    made.add(path);
    if (file.source) copied.add(path);
    else copied.delete(path);
    sink.add(path, file);
  };
  for (const asset of allAssets) output(assetPaths.get(asset) ?? asset, { source: join(root, ...asset.split('/')) });
  const generated = (path: string, file: OutputFile) => {
    if (copied.has(path)) {
      warnings.push(`${path} in the content folder is replaced by a file plainnib makes.`);
    }
    output(path, file);
  };

  const renderer = options.renderer ?? new MarkdownRenderer();
  // TypeScript starts only when a page needs it, and is closed with the renderer below.
  const typescript = options.typescript ?? new TypeScriptService(root);
  // The TypeScript files `<AutoTypeTable>`s read, each read once in the build.
  const typeFiles = new TypeFiles(root, config.typeSources);
  // TypeScript may read pages' files from the `typeSources` too, and warns about tsconfig.json again.
  typescript.startBuild(typeFiles.roots);
  const pages: PageInfo[] = [];
  const llmsPages: LlmsPage[] = [];
  const searchDocs: SearchDoc[] = [];
  const anchors: AnchorLink[] = [];
  const navLinks = [...settingsLinks(config), ...folderLinks(tree)];
  // Another language's sidebar repeats the default's `_meta.json` links where it has no `_meta` file of its own.
  const seen = new Set(navLinks.map((link) => `${link.where}\n${link.url}`));
  for (const other of trees.values()) {
    if (other === tree) continue;
    for (const link of folderLinks(other)) {
      const key = `${link.where}\n${link.url}`;
      if (seen.has(key)) continue;
      seen.add(key);
      navLinks.push(link);
    }
  }
  const externalLinks: ExternalLink[] = navLinks.filter((link) => isWeb(link.url));
  // A snippet many pages include would repeat its warnings once for each page, so a warning another
  // page already gave is left out. Repeats within one page stay: each is a place to fix.
  const pageWarnings = new Set<string>();
  let hasMath = false;
  let hasMermaid = false;
  // Math in titles is drawn in the pages' headings, the sidebar, the breadcrumbs and the pager.
  const titles = ordered.filter((page) => !page.untranslated).map((page) => ({ title: page.title, where: sourceOf(page) }));
  const titleMath = math ? await drawTitles(titles, math, (message) => warnings.push(message)) : undefined;
  // Copies of untranslated pages come last, so a link in one can check the ids of the translations it goes to.
  const renderOrder = [...ordered.filter((page) => !page.untranslated), ...ordered.filter((page) => page.untranslated)];
  /** The other pages each page links to, by address, for graphs of the pages. */
  const linksOf = new Map<string, Set<string>>();
  /** The pages with a graph, which are finished once every page is rendered and every page's links are known. */
  const held: { page: Page; rendered: RenderedPage; actions: NavLink[]; lastUpdated: string | undefined }[] = [];
  let hasGraph = false;
  /**
   * Writes a rendered page: its HTML, and unless it is a copy of an untranslated page, its feed,
   * Markdown copy, search entries and place in the page lists. `graph` says it shows a graph.
   */
  const finish = (page: Page, rendered: RenderedPage, actions: NavLink[], lastUpdated: string | undefined, graph = false) => {
    const copy = page.untranslated === true;
    const pageTree = treeOf(page);
    const inSidebar = sequenceOf(page);
    const position = inSidebar.indexOf(page);
    // A changelog page's feed sits beside it; a copy links to its original's. Feed readers need full addresses, so without `url` there is none.
    const feed = page.layout === 'changelog' && config.url ? feedPath(copy ? page.basePath : page.path) : undefined;
    if (page.layout === 'changelog' && !config.url && !copy) {
      notes.push(`${page.file} is a changelog page, but gets no RSS feed: a feed needs full addresses, so add "url" to ${CONFIG_FILE}.`);
    }
    // A page without an `image` of its own gets a picture drawn for it, which names a variant's values.
    const drawn = social?.imageFor(page, titleWithValues(pageTree, page));
    const html = renderPage({
      config: shown,
      urls,
      tree: pageTree,
      page,
      html: rendered.html,
      toc: rendered.toc,
      actions,
      lastUpdated,
      // A page made from an OpenAPI file shows that file's history.
      history: history.get(page.generated?.from ?? page.file),
      image: drawn?.url ?? pictureOf(page),
      imageDetails: drawn,
      // A page made from an OpenAPI file links to that file; a Python page, to its module's source, or nowhere.
      editUrl: editUrlOf(page),
      prev: position > 0 ? inSidebar[position - 1] : undefined,
      next: position !== -1 ? inSidebar[position + 1] : undefined,
      tryIt: rendered.tryIt,
      math: rendered.math,
      titleHtml: titleMath && ((title) => titleMath.get(title)),
      mermaid: rendered.mermaid,
      graph,
      feed: feed && urls.href(feed),
      dev: options.dev,
      text: textIn(page.language),
      languages: languageVersions(page),
      versions: versionView(page),
      theme: themeOfPages,
      styles: withOwn(rendered.styles, siteStyles),
      scripts: withOwn(rendered.scripts, siteScripts),
    });
    generated(htmlPath(page), { data: html });
    hasMath ||= rendered.math;
    hasMermaid ||= rendered.mermaid;
    hasGraph ||= graph;
    // Strings no setting asks for are asked for once a page uses them.
    if (rendered.javascriptTabs) textIn.use('ts2js');
    if (rendered.hoverInfo) textIn.use('twoslash');
    // A copy has no feed, Markdown copy, search entries or place in the page lists of its own: they hold only real translations.
    if (copy) return;
    if (feed) generated(feed, { data: buildFeed({ config, urls, page, entries: changelogEntries(rendered.html) }) });
    const markdownPath = urls.markdownPath(page.path);
    generated(markdownPath, { data: rendered.markdown });

    const info: PageInfo = {
      path: page.path,
      language: page.language,
      title: page.title,
      description: page.description,
      section: sectionOf(pageTree, page),
      sectionName: sectionNameOf(page),
      url: urls.absolutePage(page.path),
      markdown: markdownPath,
      ...(lastUpdated ? { lastUpdated } : {}),
      ...(page.fields ? { fields: page.fields } : {}),
      ...(page.props ? { props: page.props } : {}),
      ...(page.version !== undefined ? { version: page.version } : {}),
    };
    pages.push(info);
    // Search results and llms.txt name the values of a page made for each, so its pages can be told apart: "Install (Astro)".
    const title = titleWithValues(pageTree, page);
    llmsPages.push({ ...info, title, markdownUrl: urls.absolute(markdownPath), markdown: rendered.markdown });
    for (const section of rendered.sections) {
      searchDocs.push({
        id: searchDocs.length,
        path: page.path,
        anchor: section.id,
        title,
        heading: section.heading,
        url: urls.pageHref(page.path) + (section.id ? `#${section.id}` : ''),
        section: info.sectionName,
        text: section.text,
      });
    }
  };

  try {
    for (const page of renderOrder) {
      // A copy shows its original's words, whose problems the original's page reports.
      const copy = page.untranslated === true;
      const pageTargets = targetsFor(page);
      const fromPage: string[] = [];
      // A copy's content is its original's, so the words plainnib adds to it, such as a callout's label, are too.
      const contentLanguage = copy && languages ? languages.default : page.language;
      const components = componentsIn.get(page.version);
      const renderOptions = { codeCopy: config.codeCopy, files: dataFiles, apis, language: contentLanguage, text: textIn(contentLanguage), math, mermaid: config.mermaid, typescript, typeFiles, components };
      const rendered = await renderer
        .render(page, pageTargets, (message) => fromPage.push(message), renderOptions)
        .catch((error: unknown) => {
          // Quotes or lists inside each other thousands deep are more than the Markdown tools can follow.
          // Only that is a stack overflow; any other RangeError, such as a string too long, keeps its own message.
          if (error instanceof RangeError && /call stack/i.test(error.message)) {
            throw new Error(`${sourceOf(page)} is nested too deeply to build. Keep quotes and lists within a few dozen levels.`);
          }
          throw error;
        });
      if (!copy) {
        warnings.push(...fromPage.filter((message) => !pageWarnings.has(message)));
        for (const message of fromPage) pageWarnings.add(message);
        anchors.push(...rendered.anchors);
        externalLinks.push(...rendered.external);
      }
      idsByPath.set(page.path, rendered.ids);
      // A page made in memory has no file of its own, so git knows no date for it.
      const lastUpdated = page.generated ? undefined : dates.get(page.file);
      // A home page's buttons are checked like any other link in the page.
      const actions = page.actions.flatMap((action) => {
        const resolved = resolveLink(action.href, page.file, pageTargets);
        if (resolved?.broken && !copy) warnings.push(`${page.file}: a button ${resolved.broken}.`);
        // A button to another page is a link to it in a graph of the pages, as any other link is.
        if (resolved?.page && !resolved.refused && resolved.page.path !== page.path) rendered.links.add(resolved.page.path);
        return resolved?.refused ? [] : [{ text: action.text, href: resolved?.html ?? action.href }];
      });
      linksOf.set(page.path, rendered.links);
      // A graph needs every page's links, known once every page is rendered, so a page with one is finished last.
      if (rendered.graphs.length > 0) held.push({ page, rendered, actions, lastUpdated });
      else finish(page, rendered, actions, lastUpdated);
    }
  } finally {
    // TypeScript is closed with the build, unless it was given to the build to keep.
    typeFiles.close();
    if (!options.typescript) typescript.close();
    if (!options.renderer) await renderer.dispose();
  }
  // Every page is made, so each API file with HTML in its descriptions is warned about once, with how many.
  apis.warnHtml();

  // Pages with a graph are finished last, now that every page's links are known.
  if (held.length > 0) {
    /** Each version's sections: the folders at the top of its folder, by name. Without versions, the content folder's. */
    const sectionsIn = new Map(parts.map((part) => [part.version?.name, [...new Set(part.pages.map(sectionNameOf).filter((name) => name !== ''))]]));
    /** Each graph, laid out once for every page that shows it; or, when it has too many pages to draw, how many. */
    const graphs = new Map<string, Graph | number>();
    const graphPage = (each: Page): GraphPage => ({
      path: each.path,
      title: titleWithValues(treeOf(each), each),
      description: each.description,
      href: urls.pageHref(each.path),
      markdownHref: urls.absolute(urls.markdownPath(each.untranslated ? each.basePath : each.path)),
      links: linksOf.get(each.path) ?? [],
    });
    for (const { page, rendered, actions, lastUpdated } of held) {
      const copy = page.untranslated === true;
      const sections = sectionsIn.get(page.version) ?? [];
      // A graph's words are those of the page's content, which in a copy is its original's.
      const words = textIn(copy && languages ? languages.default : page.language);
      let drawn = false;
      for (const request of rendered.graphs) {
        const { section } = request;
        if (section !== undefined && !sections.includes(section)) {
          const named = sections.map((name) => `"${name}"`);
          // In a version, the sections are its own: a graph shows its version's pages only.
          const folder = partOf(page).version?.folder;
          const [site, top] = folder ? [`the version "${page.version}"`, `${folder}/`] : ['the site', 'the content folder'];
          throw new Error(
            `${request.at}: "section" on <GraphView> is "${section}", but ${site} has no section by that name. ` +
              (named.length > 0 ? `Its sections, the folders at the top of ${top}, are ${listOf(named, 'en')}.` : `It has no sections, which are the folders at the top of ${top}.`) +
              ' Leave "section" out to draw every page.',
          );
        }
        // A graph draws the pages in the page's version and language: every one, or one section's.
        const key = `${scope(page.version, page.language)}\n${section ?? ''}`;
        let graph = graphs.get(key);
        if (graph === undefined) {
          const shown = ordered.filter(
            (each) => each.version === page.version && each.language === page.language && (section === undefined || sectionNameOf(each) === section),
          );
          graph = shown.length > MOST_PAGES ? shown.length : graphOf(shown.map(graphPage));
          graphs.set(key, graph);
        }
        let html: string;
        let markdown: string;
        if (typeof graph === 'number') {
          if (!copy) {
            warnings.push(
              `${request.at}: <GraphView> would draw ${graph.toLocaleString('en-US')} pages, more than the ${MOST_PAGES.toLocaleString('en-US')} a graph can show, so the page shows a note in its place. ` +
                `Draw one section with "section", such as <GraphView section="${sections[0] ?? 'guides'}" />.`,
            );
          }
          html = tooLargeHtml(words);
          markdown = tooLargeMarkdown(words);
        } else {
          drawn = true;
          html = graphHtml(graph, { here: page.path, height: request.height, text: words, number: rendered.graphs.indexOf(request) + 1 });
          markdown = graphMarkdown(graph, words);
        }
        rendered.html = rendered.html.replace(request.marker, () => html);
        const at = rendered.markdown.indexOf(request.marker);
        if (at !== -1) rendered.markdown = rendered.markdown.slice(0, at) + followLead(markdown, rendered.markdown, at) + rendered.markdown.slice(at + request.marker.length);
      }
      finish(page, rendered, actions, lastUpdated, drawn);
    }
    textIn.use('graph');
    // pages.json, the llms files and search list pages in the sidebar's order, as if each page were finished in turn.
    const place = new Map(renderOrder.map((page, i) => [page.path, i]));
    const placeOf = (path: string | undefined) => place.get(path ?? '') ?? 0;
    // The two lists have an entry for each page, in the same order.
    const order = pages.map((_, i) => i).sort((a, b) => placeOf(pages[a]?.path) - placeOf(pages[b]?.path));
    const [infos, llms] = [order.map((i) => pages[i] as PageInfo), order.map((i) => llmsPages[i] as LlmsPage)];
    pages.splice(0, pages.length, ...infos);
    llmsPages.splice(0, llmsPages.length, ...llms);
    searchDocs.sort((a, b) => placeOf(a.path) - placeOf(b.path));
    searchDocs.forEach((doc, i) => {
      doc.id = i;
    });
  }

  // `#` links can only be checked once every page's ids are known.
  // The pages made from one file in `[name]` folders hold the same links, so a warning they share is given once.
  const anchorWarnings = new Set<string>();
  for (const anchor of anchors) {
    if (idsByPath.get(anchor.path)?.has(anchor.fragment) || anchor.fragment === 'top') continue;
    const target = targets.byPath.get(anchor.path);
    const own = target && (anchor.where.startsWith(`${target.file}:`) || anchor.where === sourceOf(target));
    let which = own ? 'this page' : target?.generated ? `the page /${target.path}/ (made from ${target.generated.from})` : (target?.file ?? 'that page');
    // When some of the pages made from a file in `[name]` folders have the id, such as by <show>, the one that doesn't is named by its address.
    const made = target?.variant ? (madeFrom.get(madeKey(target)) ?? []) : [];
    if (made.some((each) => idsByPath.get(each.path)?.has(anchor.fragment))) {
      which = own ? `this page at /${target?.path}/` : `the page /${target?.path}/ (made from ${target?.file})`;
    }
    const message = `${anchor.where} links to #${anchor.fragment}, but ${which} has no heading or element with that id.`;
    if (target?.variant && anchorWarnings.has(message)) continue;
    anchorWarnings.add(message);
    warnings.push(message);
  }

  // One "not found" page, in the default language.
  const notFoundText = textIn(codes[0] ?? DEFAULT_LANGUAGE);
  generated(TOP_FILES.notFound, {
    data: renderPage({
      config: shown,
      urls,
      tree,
      html: notFoundHtml(urls, notFoundText),
      toc: [],
      dev: options.dev,
      text: notFoundText,
      versions: versionView(undefined),
      theme: themeOfPages,
      styles: siteStyles,
      scripts: siteScripts,
    }),
  });
  generated(TOP_FILES.noJekyll, { data: '' });
  generated('_plainnib/style.css', { source: join(ASSETS_DIR, 'style.css') });
  generated('_plainnib/app.js', { source: join(ASSETS_DIR, 'app.js') });
  // The theme's files: its stylesheets, and its fonts with their licences.
  for (const [path, source] of theme.files) generated(path, { source });
  // The stylesheet of the layout named in `frame`, which every page links (see src/theme/page.ts). The default, `docs`, has none.
  const frame = config.frame.name;
  if (frame !== 'docs') generated(`_plainnib/frames/${frame}.css`, { source: join(ASSETS_DIR, 'frames', `${frame}.css`) });
  // The "Try it" panel's script and styles: only pages with a panel load them.
  generated('_plainnib/try-it.css', { source: join(ASSETS_DIR, 'try-it.css') });
  generated('_plainnib/try-it.js', { source: join(ASSETS_DIR, 'try-it.js') });
  // The graph's script and styles, when a page draws a graph: only those pages load them.
  if (hasGraph) {
    generated(GRAPH_CSS, { source: join(ASSETS_DIR, 'graph.css') });
    generated(GRAPH_SCRIPT, { source: join(ASSETS_DIR, 'graph.js') });
  }
  generated('_plainnib/minisearch.js', { data: await minisearchScript() });
  // With `search.service`, the script that asks that service, which app.js loads when a reader first searches. The index is built either way, for the fallback.
  const service = config.search.service?.name;
  if (service) generated(serviceScript(service), { source: join(ASSETS_DIR, 'search', `${service}.js`) });
  // Math's stylesheet, once, when a page has math.
  if (math && (hasMath || (titleMath?.size ?? 0) > 0)) generated(MATH_CSS, { data: math.css });
  // Our diagram script and Mermaid's files, once, when a page has a diagram.
  for (const file of mermaid && hasMermaid ? mermaid.files : []) generated(file.path, { source: file.source });
  if (social) {
    warnings.push(...(await social.check()));
    for (const [path, file] of social.files()) generated(path, file);
  }
  // Each language has its own search index, of its real translations: `search.json` for the default language, `search.vi.json` for Vietnamese.
  // With versions, those are the default version's, and each other version has its own: `versions/1.x/search.json`, `versions/1.x/search.vi.json`.
  const languageOfPage = new Map(pages.map((page) => [page.path, page.language]));
  const versionOfPage = new Map(pages.map((page) => [page.path, page.version]));
  for (const part of versions ? parts : [main]) {
    const place = part.version;
    const inVersion = place ? searchDocs.filter((doc) => versionOfPage.get(doc.path) === place.name) : searchDocs;
    for (const code of codes) {
      const docs = languages ? inVersion.filter((doc) => languageOfPage.get(doc.path) === code) : inVersion;
      generated(searchFilePath(code === codes[0] ? undefined : code, place?.prefix || undefined), { data: JSON.stringify(buildSearchFile(docs)) });
    }
  }
  const pagesFile: PagesFile = {
    version: 1,
    title: config.title,
    description: config.description,
    url: config.url ?? null,
    ...(config.search.server === true ? { searchServer: true as const } : {}),
    ...(config.search.service ? { searchService: config.search.service } : {}),
    ...(languages
      ? { languages: languages.all.map((code): LanguageInfo => ({ code, name: languages.name(code), ...(code === languages.default ? { default: true } : {}) })) }
      : {}),
    ...(versions
      ? {
          versions: versions.all.map(
            (version): VersionInfo => ({
              name: version.name,
              label: version.label,
              ...(version.default ? { default: true as const } : {}),
              ...(version.url !== undefined ? { url: version.url } : {}),
            }),
          ),
        }
      : {}),
    pages,
  };
  generated('_plainnib/pages.json', { data: JSON.stringify(pagesFile, null, 2) });
  if (config.webmcp) {
    generated('_plainnib/webmcp.js', { source: join(ASSETS_DIR, 'webmcp.js') });
    // The tools as the MCP server lists them for this site, so webmcp.js offers them without reading pages.json.
    const { WEBMCP_FILE, webMcpFile } = await import('./mcp/webmcp.ts');
    generated(WEBMCP_FILE, { data: await webMcpFile(pagesFile) });
  }
  // With translations, each language has its own llms files: `llms.txt` for the default language, `vi/llms.txt` for Vietnamese.
  // With versions, each version has its own in each language, at its home page: `1.x/llms.txt`, `vi/1.x/llms.txt`.
  /** A version's home page in a language: `''` for the default version in the default language. */
  const homeIn = (prefix: string, code: string) => languages?.address(code, prefix) ?? prefix;
  for (const part of versions ? parts : [main]) {
    const place = part.version;
    const llmsLanguages = languages?.all.map((code) => ({ code, name: languages.name(code), home: homeIn(place?.prefix ?? '', code) }));
    // The two lists have an entry for each page, in the same order.
    const own = place ? llmsPages.filter((_, i) => pages[i]?.version === place.name) : llmsPages;
    // Each version's files name the others', in the same language, and the address of each version on a site of its own.
    const llmsVersions =
      versions &&
      place &&
      ((code: string | undefined): LlmsVersions => ({
        home: homeIn(place.prefix, code ?? codes[0] ?? DEFAULT_LANGUAGE),
        all: versions.all.map((version): LlmsVersion => {
          const label = (code !== undefined ? version.labels?.[code] : undefined) ?? version.label;
          const home = homeIn(versions.place(version.name).prefix, code ?? codes[0] ?? DEFAULT_LANGUAGE);
          return {
            name: version.name,
            label,
            ...(version.name === place.name ? { current: true as const } : {}),
            ...(version === versions.default ? { default: true as const } : {}),
            href: version.url ?? urls.absolute(`${home ? `${home}/` : ''}llms.txt`),
            ...(version.url !== undefined ? { elsewhere: true as const } : {}),
          };
        }),
      }));
    for (const [path, data] of llmsFiles(config, urls, own, llmsLanguages, llmsVersions)) generated(path, { data });
  }

  // Header, banner and folder-file links are site paths such as `/status/`; check them against every file made.
  for (const link of navLinks) {
    if (!link.url.startsWith('/') || link.url.startsWith('//')) continue;
    let path = link.url.replace(/[?#].*$/, '');
    try {
      path = decodeURIComponent(path);
    } catch {
      // Check it as written.
    }
    path = path.replace(/^\/+|\/+$/g, '');
    if (!made.has(path) && !made.has(path ? `${path}/index.html` : 'index.html')) {
      warnings.push(`${link.where} links to ${link.url}, but there is no such page or file.`);
    }
  }

  if (!config.url && !options.dev) notes.push(noUrlNote(apiSite));
  return { root, config, urls, pages, warnings, notes, externalLinks };
}

const isWeb = (url: string) => /^https?:\/\//i.test(url);

/** Links in the settings: header links, the banner, GitHub and the versions hosted elsewhere. */
function settingsLinks(config: SiteConfig): ExternalLink[] {
  const hrefs = [...config.links.map((link) => link.href), config.banner?.href, config.github?.href, ...(config.versions ?? []).map((version) => version.url)];
  return hrefs.filter((href): href is string => !!href).map((url) => ({ url, where: CONFIG_FILE }));
}

/** Links in `_meta.json` files. */
function folderLinks(folder: TreeFolder): ExternalLink[] {
  return folder.children.flatMap((node) => {
    if (node.type === 'folder') return folderLinks(node);
    if (node.type !== 'link') return [];
    return [{ url: node.href, where: node.where }];
  });
}

/**
 * The note for a site without `url`, saying where to give it: in the settings file, or for a site
 * made from API files with none, in a settings file beside the first file.
 */
function noUrlNote(apiSite: ApiSite | undefined): string {
  const uses = 'so llms.txt, llms-full.txt and the Markdown copies use paths instead of full URLs';
  if (!apiSite) return `${CONFIG_FILE} has no "url", ${uses}.`;
  if (apiSite.settings.found) return `${apiSite.settings.file} has no "url", ${uses}.`;
  return `The site has no "url", ${uses}. To give its address, write {"url": "https://docs.example.com/"} in a ${CONFIG_FILE} beside ${apiSite.settings.beside}.`;
}

/**
 * Leaves out of a version's files the ones that aren't part of the site, though they are in the
 * content folder: the fonts preview pictures are drawn with. Their paths are checked first, so a
 * font outside the content folder stops the build before anything is read. `plainnib version`
 * reads the docs with this too, as the build does.
 */
export function fontsLeftOut(config: SiteConfig, files: DataFiles): (content: Content) => void {
  const fonts = new Set(config.socialImages ? socialFontFiles(config.socialImages, files) : []);
  return (content) => {
    if (fonts.size > 0) content.assets = content.assets.filter((file) => !fonts.has(file));
  };
}

/**
 * Notes for the folders in `versions/` that no entry of the `versions` setting names: they are
 * copies of the docs' versions, read only as the versions the setting lists, and never as pages.
 * Without the setting, `versions/` is a folder of pages like any other.
 */
async function unlistedVersions(root: string, versions: Versions | undefined): Promise<string[]> {
  if (!versions) return [];
  let names: string[];
  try {
    const entries = await readdir(join(root, VERSIONS_FOLDER), { withFileTypes: true });
    names = entries.filter((entry) => entry.isDirectory() && !entry.name.startsWith('.')).map((entry) => entry.name).sort();
  } catch {
    return [];
  }
  const listed = new Set(versions.local.map((version) => version.name));
  const unlisted = names.filter((name) => !listed.has(name));
  if (unlisted.length === 0) return [];
  const folders = listOf(unlisted.map((name) => `${VERSIONS_FOLDER}/${name}/`), 'en');
  return [
    `${folders} ${unlisted.length > 1 ? 'are' : 'is'} left out of the site: the folder ${VERSIONS_FOLDER}/ holds copies of the docs' versions, ` +
      `built only when the "versions" setting in ${CONFIG_FILE} lists them, such as {"name": "${unlisted[0]}"}.`,
  ];
}

/**
 * The version `onlyVersion` names, to build alone: one of the versions built here. Any other name
 * stops the build, listing them.
 */
export function onlyVersionOf(setting: VersionSetting[] | undefined, name: string): VersionSetting {
  if (!setting) throw new Error(`Only the version "${name}" was asked for, but ${CONFIG_FILE} has no "versions" setting, so the docs have no versions.`);
  const local = new Versions(setting).local;
  const found = local.find((version) => version.name === name);
  if (found) return found;
  const elsewhere = setting.some((version) => version.name === name);
  const why = elsewhere ? `The version "${name}" is hosted elsewhere, at its "url", so it has no pages to build here.` : `There is no version "${name}" in ${CONFIG_FILE}.`;
  throw new Error(`${why} The versions built here are ${listOf(local.map((version) => `"${version.name}"`), 'en')}.`);
}

/**
 * Reads the sidebar links starting with `/` in a version's `_meta.json` files from the version's
 * top, as the links in its pages are: `/guides/` in 1.x goes to `/1.x/guides/`.
 */
function versionLinks(folder: TreeFolder, versions: Versions, content: Content): void {
  const name = content.version?.name;
  if (name === undefined || !content.version?.prefix) return;
  for (const node of folder.children) {
    if (node.type === 'folder') versionLinks(node, versions, content);
    if (node.type !== 'link' || node.external || !node.href.startsWith('/') || node.href.startsWith('//')) continue;
    const [, path = '', rest = ''] = /^\/([^?#]*)(.*)$/.exec(node.href) ?? [];
    const trailing = path.endsWith('/') || path === '' ? '/' : '';
    const bare = path.replace(/\/+$/, '');
    if (versions.outside(bare)) continue;
    node.href = `/${versions.address(name, bare)}${trailing}${rest}`;
  }
}

function htmlPath(page: Page): string {
  return page.path === '' ? TOP_FILES.home : `${page.path}/${TOP_FILES.home}`;
}

/**
 * Writes a build to a folder, replacing what was there. To avoid deleting the wrong thing,
 * it only replaces a folder that is empty or holds an earlier plainnib build. The files are
 * written beside it first, or inside it when nothing can be made beside it, so a write that fails
 * leaves the folder as it was (see `SiteWriter`).
 */
export async function writeSite(build: SiteBuild, outDir: string): Promise<void> {
  const writer = await SiteWriter.open(outDir, build.root);
  try {
    for (const [path, file] of build.files) writer.add(path, file);
    await writer.commit();
  } catch (error) {
    await writer.discard();
    throw error;
  }
}
