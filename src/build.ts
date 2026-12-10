import { copyFile, mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONFIG_FILE, loadConfig, siteUrls, type SiteConfig, type SiteUrls } from './config.ts';
import { readFrontmatterSchema } from './content/frontmatter.ts';
import { loadContent, sourceOf, type Page } from './content/load.ts';
import { gitDates, gitHistory, type FileHistory } from './content/git.ts';
import { editLinks } from './content/github.ts';
import { buildTree, pagesInOrder, sectionNameOf, sectionOf, tabOf, type TreeFolder } from './content/tree.ts';
import { accentWarnings } from './theme/colour.ts';
import { buildFeed, feedPath } from './feed/rss.ts';
import { buildLlmsFull, buildLlmsTxt, llmsSections, type LlmsPage } from './llms/index.ts';
import { changelogEntries } from './markdown/changelog.ts';
import { resolveLink, type LinkTargets } from './markdown/links.ts';
import { MarkdownRenderer, type AnchorLink, type ExternalLink } from './markdown/render.ts';
import { addApiPages, OpenApiFiles } from './openapi/site.ts';
import { DataFiles } from './schema/files.ts';
import { buildSearchFile, type SearchDoc } from './search/index.ts';
import { notFoundHtml, renderPage } from './theme/page.ts';
import { previewPictures } from './theme/social.ts';
import { ASSETS_DIR } from './util.ts';

/** A file of the built site: either its contents, or the path of a file to copy. */
export interface OutputFile {
  data?: string | Uint8Array;
  source?: string;
}

/** One entry of `/_plainnib/pages.json`. */
export interface PageInfo {
  /** URL path relative to the site root, without slashes at either end. `''` is the home page. */
  path: string;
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
}

/** `/_plainnib/pages.json`: the list the MCP server reads. */
export interface PagesFile {
  version: 1;
  title: string;
  description: string;
  url: string | null;
  /** Set when pages ask the search endpoint (`"search": {"server": true}`), so `serve` answers it. */
  searchServer?: true;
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
}

const MINISEARCH_FILE = fileURLToPath(import.meta.resolve('minisearch'));

/** Builds a content folder into the files of a static site, in memory. */
export async function buildSite(folder: string, options: BuildOptions = {}): Promise<SiteBuild> {
  const root = resolve(folder);
  const config = await loadConfig(root);
  const urls = siteUrls(config);
  // Read afresh on every build, so the dev server shows a schema or API file's changes.
  const dataFiles = new DataFiles(root);
  const notes: string[] = [];
  const frontmatter = config.frontmatter === undefined ? undefined : readFrontmatterSchema(config.frontmatter, dataFiles);
  if (frontmatter && frontmatter.unchecked.length > 0) {
    const keywords = frontmatter.unchecked.map((keyword) => `"${keyword}"`);
    const list = keywords.length > 1 ? `${keywords.slice(0, -1).join(', ')} and ${keywords.at(-1)}` : keywords[0];
    notes.push(`The frontmatter schema in ${frontmatter.file} uses ${list}, which plainnib doesn't check, so pages aren't held to ${keywords.length > 1 ? 'them' : 'it'}.`);
  }
  const content = await loadContent(root, { ignore: options.ignore, frontmatter });
  const warnings = content.warnings;
  const apis = new OpenApiFiles(dataFiles, config.openapi, (message) => warnings.push(message));
  // API pages are made before the sidebar, so they take their place in it like written pages.
  addApiPages(content, config.openapi, apis);
  const tree = buildTree(content);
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
  const ordered = pagesInOrder(tree, content.pages);
  // Previous and next links stay inside a page's tab; outside the tabs, they skip the tabs' pages.
  const sequences = new Map<string, Page[]>();
  for (const page of pagesInOrder(tree, [])) {
    const scope = tabOf(tree, page)?.path ?? '';
    sequences.set(scope, [...(sequences.get(scope) ?? []), page]);
  }
  const sequenceOf = (page: Page) => sequences.get(tabOf(tree, page)?.path ?? '') ?? [];
  const targets: LinkTargets = {
    // A page made in memory, such as `reference/api/orders.md`, answers links to `.md` and `.mdx` alike.
    byFile: new Map(content.pages.flatMap((page): [string, Page][] => (page.generated ? [[page.file, page], [`${page.file}x`, page]] : [[page.file, page]]))),
    byPath: new Map(content.pages.map((page) => [page.path, page])),
    assets: new Set(content.assets),
    urls,
  };
  const pictureOf = previewPictures(config, urls, targets.assets, (message) => warnings.push(message));
  const editLink = await editLinks(root, config.github, (message) => warnings.push(message));

  const files = new Map<string, OutputFile>();
  for (const asset of content.assets) files.set(asset, { source: join(root, ...asset.split('/')) });
  const generated = (path: string, file: OutputFile) => {
    if (files.has(path) && files.get(path)?.source) {
      warnings.push(`${path} in the content folder is replaced by a file plainnib makes.`);
    }
    files.set(path, file);
  };

  const renderer = options.renderer ?? new MarkdownRenderer();
  const pages: PageInfo[] = [];
  const llmsPages: LlmsPage[] = [];
  const searchDocs: SearchDoc[] = [];
  const idsByPath = new Map<string, Set<string>>();
  const anchors: AnchorLink[] = [];
  const navLinks = [...settingsLinks(config), ...folderLinks(tree)];
  const externalLinks: ExternalLink[] = navLinks.filter((link) => isWeb(link.url));
  // A snippet many pages include would repeat its warnings once for each page, so a warning another
  // page already gave is left out. Repeats within one page stay: each is a place to fix.
  const pageWarnings = new Set<string>();
  try {
    for (const page of ordered) {
      const fromPage: string[] = [];
      const rendered = await renderer
        .render(page, targets, (message) => fromPage.push(message), { codeCopy: config.codeCopy, files: dataFiles, apis })
        .catch((error: unknown) => {
          // Quotes or lists inside each other thousands deep are more than the Markdown tools can follow.
          if (error instanceof RangeError) throw new Error(`${sourceOf(page)} is nested too deeply to build. Keep quotes and lists within a few dozen levels.`);
          throw error;
        });
      warnings.push(...fromPage.filter((message) => !pageWarnings.has(message)));
      for (const message of fromPage) pageWarnings.add(message);
      idsByPath.set(page.path, rendered.ids);
      anchors.push(...rendered.anchors);
      externalLinks.push(...rendered.external);
      // A page made in memory has no file of its own, so git knows no date for it.
      const lastUpdated = page.generated ? undefined : dates.get(page.file);
      // A home page's buttons are checked like any other link in the page.
      const actions = page.actions.flatMap((action) => {
        const resolved = resolveLink(action.href, page.file, targets);
        if (resolved?.broken) warnings.push(`${page.file}: a button ${resolved.broken}.`);
        return resolved?.refused ? [] : [{ text: action.text, href: resolved?.html ?? action.href }];
      });
      const inSidebar = sequenceOf(page);
      const position = inSidebar.indexOf(page);
      // A changelog page's feed sits beside it. Feed readers need full addresses, so without `url` there is none.
      const feed = page.layout === 'changelog' && config.url ? feedPath(page.path) : undefined;
      if (page.layout === 'changelog' && !config.url) {
        notes.push(`${page.file} is a changelog page, but gets no RSS feed: a feed needs full addresses, so add "url" to ${CONFIG_FILE}.`);
      }
      const html = renderPage({
        config,
        urls,
        tree,
        page,
        html: rendered.html,
        toc: rendered.toc,
        actions,
        lastUpdated,
        // A page made from an OpenAPI file shows that file's history.
        history: history.get(page.generated?.from ?? page.file),
        image: pictureOf(page),
        // A page made from an OpenAPI file links to that file.
        editUrl: editLink?.(page.generated?.from ?? page.file),
        prev: position > 0 ? inSidebar[position - 1] : undefined,
        next: position !== -1 ? inSidebar[position + 1] : undefined,
        tryIt: rendered.tryIt,
        feed: feed && urls.href(feed),
        dev: options.dev,
      });
      generated(htmlPath(page), { data: html });
      if (feed) generated(feed, { data: buildFeed({ config, urls, page, entries: changelogEntries(rendered.html) }) });
      const markdownPath = urls.markdownPath(page.path);
      generated(markdownPath, { data: rendered.markdown });

      const info: PageInfo = {
        path: page.path,
        title: page.title,
        description: page.description,
        section: sectionOf(tree, page),
        sectionName: sectionNameOf(page),
        url: urls.absolutePage(page.path),
        markdown: markdownPath,
        ...(lastUpdated ? { lastUpdated } : {}),
        ...(page.fields ? { fields: page.fields } : {}),
      };
      pages.push(info);
      llmsPages.push({ ...info, markdownUrl: urls.absolute(markdownPath), markdown: rendered.markdown });
      for (const section of rendered.sections) {
        searchDocs.push({
          id: searchDocs.length,
          path: page.path,
          anchor: section.id,
          title: page.title,
          heading: section.heading,
          url: urls.pageHref(page.path) + (section.id ? `#${section.id}` : ''),
          section: info.sectionName,
          text: section.text,
        });
      }
    }
  } finally {
    if (!options.renderer) await renderer.dispose();
  }

  // `#` links can only be checked once every page's ids are known.
  for (const anchor of anchors) {
    if (idsByPath.get(anchor.path)?.has(anchor.fragment) || anchor.fragment === 'top') continue;
    const target = targets.byPath.get(anchor.path);
    const own = target && (anchor.where.startsWith(`${target.file}:`) || anchor.where === sourceOf(target));
    const which = own ? 'this page' : target?.generated ? `the page /${target.path}/ (made from ${target.generated.from})` : (target?.file ?? 'that page');
    warnings.push(`${anchor.where} links to #${anchor.fragment}, but ${which} has no heading or element with that id.`);
  }

  generated('404.html', {
    data: renderPage({ config, urls, tree, html: notFoundHtml(urls), toc: [], dev: options.dev }),
  });
  generated('.nojekyll', { data: '' });
  generated('_plainnib/style.css', { source: join(ASSETS_DIR, 'style.css') });
  generated('_plainnib/app.js', { source: join(ASSETS_DIR, 'app.js') });
  // The "Try it" panel's script and styles: only pages with a panel load them.
  generated('_plainnib/try-it.css', { source: join(ASSETS_DIR, 'try-it.css') });
  generated('_plainnib/try-it.js', { source: join(ASSETS_DIR, 'try-it.js') });
  generated('_plainnib/minisearch.js', { source: MINISEARCH_FILE });
  generated('_plainnib/search.json', { data: JSON.stringify(buildSearchFile(searchDocs)) });
  const pagesFile: PagesFile = {
    version: 1,
    title: config.title,
    description: config.description,
    url: config.url ?? null,
    ...(config.search.server ? { searchServer: true as const } : {}),
    pages,
  };
  generated('_plainnib/pages.json', { data: JSON.stringify(pagesFile, null, 2) });
  generated('llms.txt', { data: buildLlmsTxt(config, urls, llmsPages) });
  generated('llms-full.txt', { data: buildLlmsFull(config, urls, llmsPages) });
  for (const section of llmsSections(llmsPages)) {
    generated(section.file, { data: buildLlmsFull(config, urls, llmsPages, section) });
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
    return [{ url: node.href, where: `${folder.path ? `${folder.path}/` : ''}_meta.json` }];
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
  for (const [path, file] of build.files) {
    const target = targets.get(path) as string;
    const dir = dirname(target);
    if (!made.has(dir)) {
      await mkdir(dir, { recursive: true });
      made.add(dir);
    }
    if (file.source) await copyFile(file.source, target);
    else await writeFile(target, file.data ?? '');
  }
}
