import { copyFile, mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONFIG_FILE, loadConfig, siteUrls, type NavLink, type SiteConfig, type SiteUrls } from './config.ts';
import { readFrontmatterSchema } from './content/frontmatter.ts';
import { addUntranslatedPages, Languages } from './content/i18n.ts';
import { DEFAULT_LANGUAGE, loadContent, slashed, sourceOf, type Page } from './content/load.ts';
import { gitDates, gitHistory, type FileHistory } from './content/git.ts';
import { editLinks } from './content/github.ts';
import { buildTree, pagesInOrder, sectionNameOf, sectionOf, tabOf, titleWithValues, type SiteTree, type TreeFolder } from './content/tree.ts';
import { addVariantPages } from './content/variants.ts';
import { accentWarnings } from './theme/colour.ts';
import { buildFeed, feedPath } from './feed/rss.ts';
import { GRAPH_CSS, GRAPH_SCRIPT, graphHtml, graphMarkdown, graphOf, MOST_PAGES, tooLargeHtml, tooLargeMarkdown, type Graph, type GraphPage } from './graph/view.ts';
import { llmsFiles, type LlmsPage } from './llms/index.ts';
import { TypeFiles } from './markdown/auto-type-table.ts';
import { changelogEntries } from './markdown/changelog.ts';
import { followLead } from './markdown/include.ts';
import { resolveLink, type LinkTargets } from './markdown/links.ts';
import { drawTitles, loadMath, MATH_CSS } from './markdown/math.ts';
import { loadMermaid } from './markdown/mermaid.ts';
import { loadOwnComponents } from './markdown/own-components.ts';
import { MarkdownRenderer, type AnchorLink, type ExternalLink, type RenderedPage } from './markdown/render.ts';
import { TypeScriptService } from './markdown/typescript.ts';
import { addApiPages, OpenApiFiles } from './openapi/site.ts';
import { DataFiles } from './schema/files.ts';
import { buildSearchFile, searchFilePath, type SearchDoc } from './search/index.ts';
import { notFoundHtml, renderPage, type LanguageVersion } from './theme/page.ts';
import { previewPictures } from './theme/social.ts';
import { loadSocialImages, socialFontFiles } from './theme/social-images.ts';
import { listOf, readSiteText } from './theme/text.ts';
import { ASSETS_DIR } from './util.ts';

/** A file of the built site: either its contents, or the path of a file to copy. */
export interface OutputFile {
  data?: string | Uint8Array;
  source?: string;
  /** Makes the contents when the site is written, such as a preview picture, so a build doesn't hold them all. */
  make?: () => Promise<Uint8Array>;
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

/** `/_plainnib/pages.json`: the list the MCP server reads. */
export interface PagesFile {
  version: 1;
  title: string;
  description: string;
  url: string | null;
  /** Set when pages ask the search endpoint (`"search": {"server": true}`), so `serve` answers it. */
  searchServer?: true;
  /**
   * With the `i18n` setting, every language, the default first. Without it, and in files made
   * before languages were listed, the site has one language: its pages'.
   */
  languages?: LanguageInfo[];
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
}

const MINISEARCH_FILE = fileURLToPath(import.meta.resolve('minisearch'));

/** Builds a content folder into the files of a static site, in memory. */
export async function buildSite(folder: string, options: BuildOptions = {}): Promise<SiteBuild> {
  const root = resolve(folder);
  const config = await loadConfig(root);
  const urls = siteUrls(config);
  // A package a feature needs is looked for only when the feature is on, before anything else is read.
  const math = config.math ? await loadMath(root) : undefined;
  const mermaid = config.mermaid ? await loadMermaid(root) : undefined;
  // Read afresh on every build, so the dev server shows a schema or API file's changes.
  const dataFiles = new DataFiles(root);
  const notes: string[] = [];
  const frontmatter = config.frontmatter === undefined ? undefined : readFrontmatterSchema(config.frontmatter, dataFiles);
  if (frontmatter && frontmatter.unchecked.length > 0) {
    const keywords = frontmatter.unchecked.map((keyword) => `"${keyword}"`);
    const list = keywords.length > 1 ? `${keywords.slice(0, -1).join(', ')} and ${keywords.at(-1)}` : keywords[0];
    notes.push(`The frontmatter schema in ${frontmatter.file} uses ${list}, which plainnib doesn't check, so pages aren't held to ${keywords.length > 1 ? 'them' : 'it'}.`);
  }
  const languages = config.i18n ? new Languages(config.i18n) : undefined;
  const content = await loadContent(root, { ignore: options.ignore, frontmatter, i18n: languages });
  // The fonts for preview pictures aren't part of the site.
  const fonts = new Set(config.socialImages ? socialFontFiles(config.socialImages, dataFiles) : []);
  if (fonts.size > 0) content.assets = content.assets.filter((file) => !fonts.has(file));
  // A page in `[name]` folders becomes a page for each value, before API pages and copies of untranslated pages take their addresses.
  addVariantPages(content);
  const warnings = content.warnings;
  // The words plainnib writes into pages, in each language.
  const textIn = readSiteText(config.i18n, dataFiles, (message) => warnings.push(message), config);
  const apis = new OpenApiFiles(dataFiles, config.openapi, (message) => warnings.push(message));
  // API pages are made before the sidebar, so they take their place in it like written pages.
  addApiPages(content, config.openapi, apis);
  // Then each page not yet translated into a language is shown there as it is, so every language has every page.
  addUntranslatedPages(content);
  /** The languages, the default first. */
  const codes = languages?.all ?? [DEFAULT_LANGUAGE];
  const trees = new Map(codes.map((code) => [code, buildTree(content, code)]));
  /** The default language's sidebar, which the "not found" page shows. */
  const tree = trees.get(codes[0] ?? DEFAULT_LANGUAGE) as SiteTree;
  const treeOf = (page: Page) => trees.get(page.language) ?? tree;
  const pagesIn = (code: string) => (languages ? content.pages.filter((page) => page.language === code) : content.pages);
  warnings.push(...accentWarnings(config.accent));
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
  // Each language's pages in its sidebar's order, the default language's first.
  const ordered = codes.flatMap((code) => pagesInOrder(trees.get(code) as SiteTree, pagesIn(code)));
  // Previous and next links stay inside a page's language and tab; outside the tabs, they skip the tabs' pages.
  const sequences = new Map<string, Page[]>();
  const scopeOf = (page: Page) => `${page.language}\n${tabOf(treeOf(page), page)?.path ?? ''}`;
  for (const code of codes) {
    for (const page of pagesInOrder(trees.get(code) as SiteTree, [])) {
      sequences.set(scopeOf(page), [...(sequences.get(scopeOf(page)) ?? []), page]);
    }
  }
  const sequenceOf = (page: Page) => sequences.get(scopeOf(page)) ?? [];
  // A page made in memory, such as `reference/api/orders.md`, answers links to `.md` and `.mdx` alike.
  const fileKeys = (page: Page, file: string) => (page.generated ? [file, `${file}x`] : [file]);
  const byFile = new Map<string, Page>();
  for (const page of content.pages) {
    if (!page.untranslated) for (const key of fileKeys(page, page.file)) byFile.set(key, page);
  }
  // With translations, a link can name a page's file in any language, `install.vi.md` or `vi/install.md`, translated yet or not.
  // A page made for a value is named by the file it is made from, `[framework]/install.vi.md`.
  for (const page of languages ? content.pages : []) {
    for (const key of fileKeys(page, languages?.fileIn(page.language, page.variant?.file ?? page.baseFile) ?? page.file)) {
      if (!byFile.has(key)) byFile.set(key, page);
    }
  }
  // With a folder per language, the default language's files are served without its folder.
  const assetPaths = new Map(content.assets.flatMap((file): [string, string][] => {
    const served = languages?.assetPath(file) ?? file;
    return served === file ? [] : [[file, served]];
  }));
  // The site's own stylesheets and scripts, at the addresses their files are served at.
  const servedPaths = new Set(content.assets.map((file) => assetPaths.get(file) ?? file));
  const siteFile = (key: 'styles' | 'scripts') =>
    config[key].map((file) => {
      const served = assetPaths.get(file) ?? file;
      if (!servedPaths.has(served)) {
        throw new Error(`${CONFIG_FILE}: "${key}" names ${file}, but the content folder has no such file.`);
      }
      return served;
    });
  const siteStyles = siteFile('styles');
  const siteScripts = siteFile('scripts');
  // The site's own components, from `_components/`, and the stylesheets and scripts of those a page uses, which come first, so the site's own can change them.
  const components = await loadOwnComponents(root, { languages, assets: content.assets, files: dataFiles, math: math !== undefined, warn: (message) => warnings.push(message) });
  const withOwn = (own: string[], site: string[]) => (own.length === 0 ? site : [...new Set([...own.map((file) => assetPaths.get(file) ?? file), ...site])]);
  const targets: LinkTargets = {
    byFile,
    byPath: new Map(content.pages.map((page) => [page.path, page])),
    assets: new Set(content.assets),
    ...(assetPaths.size > 0 ? { assetPaths } : {}),
    urls,
  };
  /** Each page's version in each language, by language and address without the prefix. */
  const versions = new Map(content.pages.map((page) => [`${page.language}\n${page.basePath}`, page]));
  /**
   * With more than one language, a page in each, for the language menu and the links for search
   * engines: its version, or where it has none, such as a page written only in Vietnamese, the
   * language's home page.
   */
  const languageVersions = (page: Page): LanguageVersion[] | undefined => {
    if (!languages || languages.all.length < 2) return undefined;
    return languages.all.flatMap((code): LanguageVersion[] => {
      const version = versions.get(`${code}\n${page.basePath}`);
      if (version) return [{ code, path: version.path, translated: !version.untranslated }];
      const home = versions.get(`${code}\n`);
      return home ? [{ code, path: home.path, translated: false }] : [];
    });
  };
  const idsByPath = new Map<string, Set<string>>();
  const languageTargets = new Map<string, LinkTargets>();
  /**
   * What links in a page go to: in another language than the default, a link to a default-language
   * page goes to its version in the page's language, so readers stay in their language. A link to
   * a page in another language stays as written.
   */
  const languageTargetsFor = (page: Page): LinkTargets => {
    if (!languages || page.language === languages.default) return targets;
    const copy = page.untranslated === true;
    const key = `${page.language}\n${copy}`;
    let found = languageTargets.get(key);
    if (!found) {
      const language = page.language;
      // A page written only in this language also answers to its address without the prefix, and
      // with translations beside their pages, to its file's name without the language: `tips.md` for `tips.vi.md`.
      const ownFiles = new Map(byFile);
      const ownPaths = new Map(targets.byPath);
      for (const each of pagesIn(language)) {
        if (each.untranslated || versions.has(`${languages.default}\n${each.basePath}`)) continue;
        if (!ownPaths.has(each.basePath)) ownPaths.set(each.basePath, each);
        if (languages.parser !== 'dot') continue;
        for (const key of fileKeys(each, each.variant?.file ?? each.baseFile)) if (!ownFiles.has(key)) ownFiles.set(key, each);
      }
      found = {
        ...targets,
        byFile: ownFiles,
        byPath: ownPaths,
        localize: (target, fragment) => {
          if (target.language !== languages.default) return target;
          const version = versions.get(`${language}\n${target.basePath}`);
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
  /** The pages made from each file in `[name]` folders, by language and that file, in the order of their values. */
  const madeFrom = new Map<string, Page[]>();
  for (const page of content.pages) {
    if (!page.variant) continue;
    const key = `${page.language}\n${page.variant.file}`;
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
        const made = madeFrom.get(`${found.language}\n${found.variant?.file}`) ?? [found];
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
  const pictureOf = previewPictures(config, urls, targets.assets, (message) => warnings.push(message), assetPaths);
  // Preview pictures are drawn by `build`, not `dev`, which keeps its rebuilds fast, nor `check` or the MCP server, which write no site.
  const pictures = options.dev ? 'skip' : (options.pictures ?? 'draw');
  const social =
    config.socialImages && pictures !== 'skip'
      ? await loadSocialImages({
          config,
          setting: config.socialImages,
          urls,
          folder: root,
          files: dataFiles,
          assets: content.assets,
          assetPaths,
          warn: (message) => warnings.push(message),
          note: (message) => notes.push(message),
          ifInstalled: pictures === 'check',
        })
      : undefined;
  const editLink = await editLinks(root, config.github, (message) => warnings.push(message));

  const files = new Map<string, OutputFile>();
  for (const asset of content.assets) files.set(assetPaths.get(asset) ?? asset, { source: join(root, ...asset.split('/')) });
  const generated = (path: string, file: OutputFile) => {
    if (files.has(path) && files.get(path)?.source) {
      warnings.push(`${path} in the content folder is replaced by a file plainnib makes.`);
    }
    files.set(path, file);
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
  for (const code of codes.slice(1)) {
    for (const link of folderLinks(trees.get(code) as SiteTree)) {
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
      config,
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
      // A page made from an OpenAPI file links to that file.
      editUrl: editLink?.(page.generated?.from ?? page.file),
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

  // Pages with a graph are finished last, now that every page's links are known.
  if (held.length > 0) {
    /** The site's sections: the folders at the top of the content folder, by name. */
    const sections = [...new Set(content.pages.map(sectionNameOf).filter((name) => name !== ''))];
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
      // A graph's words are those of the page's content, which in a copy is its original's.
      const words = textIn(copy && languages ? languages.default : page.language);
      let drawn = false;
      for (const request of rendered.graphs) {
        const { section } = request;
        if (section !== undefined && !sections.includes(section)) {
          const named = sections.map((name) => `"${name}"`);
          throw new Error(
            `${request.at}: "section" on <GraphView> is "${section}", but the site has no section by that name. ` +
              (named.length > 0 ? `Its sections, the folders at the top of the content folder, are ${listOf(named, 'en')}.` : 'It has no sections, which are the folders at the top of the content folder.') +
              ' Leave "section" out to draw every page.',
          );
        }
        // A graph draws the pages in the page's language: every one, or one section's.
        const key = `${page.language}\n${section ?? ''}`;
        let graph = graphs.get(key);
        if (graph === undefined) {
          const shown = ordered.filter((each) => each.language === page.language && (section === undefined || sectionNameOf(each) === section));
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
    const made = target?.variant ? (madeFrom.get(`${target.language}\n${target.variant.file}`) ?? []) : [];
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
  generated('404.html', {
    data: renderPage({ config, urls, tree, html: notFoundHtml(urls, notFoundText), toc: [], dev: options.dev, text: notFoundText, styles: siteStyles, scripts: siteScripts }),
  });
  generated('.nojekyll', { data: '' });
  generated('_plainnib/style.css', { source: join(ASSETS_DIR, 'style.css') });
  generated('_plainnib/app.js', { source: join(ASSETS_DIR, 'app.js') });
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
  generated('_plainnib/minisearch.js', { source: MINISEARCH_FILE });
  // Math's stylesheet, once, when a page has math.
  if (math && (hasMath || (titleMath?.size ?? 0) > 0)) generated(MATH_CSS, { data: math.css });
  // Our diagram script and Mermaid's files, once, when a page has a diagram.
  for (const file of mermaid && hasMermaid ? mermaid.files : []) generated(file.path, { source: file.source });
  if (social) {
    warnings.push(...(await social.check()));
    for (const [path, file] of social.files()) generated(path, file);
  }
  // Each language has its own search index, of its real translations: `search.json` for the default language, `search.vi.json` for Vietnamese.
  const languageOfPage = new Map(pages.map((page) => [page.path, page.language]));
  for (const code of codes) {
    const docs = languages ? searchDocs.filter((doc) => languageOfPage.get(doc.path) === code) : searchDocs;
    generated(searchFilePath(code === codes[0] ? undefined : code), { data: JSON.stringify(buildSearchFile(docs)) });
  }
  const pagesFile: PagesFile = {
    version: 1,
    title: config.title,
    description: config.description,
    url: config.url ?? null,
    ...(config.search.server ? { searchServer: true as const } : {}),
    ...(languages
      ? { languages: languages.all.map((code): LanguageInfo => ({ code, name: languages.name(code), ...(code === languages.default ? { default: true } : {}) })) }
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
  const llmsLanguages = languages?.all.map((code) => ({ code, name: languages.name(code), home: languages.address(code, '') }));
  for (const [path, data] of llmsFiles(config, urls, llmsPages, llmsLanguages)) generated(path, { data });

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
    if (!files.has(path) && !files.has(path ? `${path}/index.html` : 'index.html')) {
      warnings.push(`${link.where} links to ${link.url}, but there is no such page or file.`);
    }
  }

  if (!config.url && !options.dev) {
    notes.push(
      'plainnib.json has no "url", so llms.txt, llms-full.txt and the Markdown copies use paths instead of full URLs.',
    );
  }
  return { root, config, urls, files, pages, warnings, notes, externalLinks };
}

const isWeb = (url: string) => /^https?:\/\//i.test(url);

/** Links in the settings: header links, the banner and GitHub. */
function settingsLinks(config: SiteConfig): ExternalLink[] {
  const hrefs = [...config.links.map((link) => link.href), config.banner?.href, config.github?.href];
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

function htmlPath(page: Page): string {
  return page.path === '' ? 'index.html' : `${page.path}/index.html`;
}

/**
 * Writes a build to a folder, replacing what was there. To avoid deleting the wrong thing,
 * it only replaces a folder that is empty or holds an earlier plainnib build.
 */
export async function writeSite(build: SiteBuild, outDir: string): Promise<void> {
  const out = resolve(outDir);
  const inside = (parent: string, child: string) => {
    const rel = relative(parent, child);
    return rel === '' || (!rel.startsWith('..') && !rel.startsWith(sep) && rel !== '..');
  };
  if (inside(out, build.root)) {
    throw new Error(`The output folder ${outDir} holds the content folder. Pick another output folder.`);
  }
  // Every file goes inside the output folder, checked before anything there is touched.
  const targets = new Map<string, string>();
  for (const path of build.files.keys()) {
    const target = join(out, ...path.split('/'));
    const rel = relative(out, target);
    if (rel === '' || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
      throw new Error(`The build would write "${path}" outside the output folder ${outDir}, so nothing was written.`);
    }
    targets.set(path, target);
  }
  const entries = await readdir(out).catch(() => undefined);
  if (entries && entries.length > 0) {
    const previous = await stat(join(out, '_plainnib', 'pages.json')).catch(() => undefined);
    if (!previous) {
      throw new Error(
        `${outDir} already has files that plainnib didn't make. Empty it or pick another output folder.`,
      );
    }
    await rm(out, { recursive: true, force: true });
  }
  await mkdir(out, { recursive: true });
  const made = new Set<string>();
  const later: [string, () => Promise<Uint8Array>][] = [];
  for (const [path, file] of build.files) {
    const target = targets.get(path) as string;
    const dir = dirname(target);
    if (!made.has(dir)) {
      await mkdir(dir, { recursive: true });
      made.add(dir);
    }
    if (file.make) later.push([target, file.make]);
    else if (file.source) await copyFile(file.source, target);
    else await writeFile(target, file.data ?? '');
  }
  // Files made as they are written, such as preview pictures, a few at a time: each is written as soon as it is made.
  let next = 0;
  const worker = async () => {
    while (next < later.length) {
      const [target, make] = later[next++] as [string, () => Promise<Uint8Array>];
      await writeFile(target, await make());
    }
  };
  await Promise.all(Array.from({ length: Math.min(later.length, MAKE_AT_ONCE) }, worker));
}

/** How many files `writeSite` makes at once. Takumi draws on Node's thread pool, of four threads unless set otherwise. */
const MAKE_AT_ONCE = Math.max(2, Math.min(8, availableParallelism()));
