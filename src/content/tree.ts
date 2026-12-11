import { posix } from 'node:path';
import { compareTitles, humanize, isScriptUrl } from '../util.ts';
import { isGroupFolder, META_FILE, servedPath, variantFolderName, type Content, type FolderMeta, type Page } from './load.ts';
import { valueTitle } from './variants.ts';
import { inFolder } from './versions.ts';

/** An icon from `_meta.json` or frontmatter: text such as an emoji, or an image in the content folder. */
export type Icon = { kind: 'text'; text: string } | { kind: 'image'; path: string; mask: boolean };

export interface TreePage {
  type: 'page';
  page: Page;
  icon?: Icon;
}

export interface TreeFolder {
  type: 'folder';
  /** Folder path relative to the content folder, `''` for the root. */
  path: string;
  title: string;
  description: string;
  icon?: Icon;
  /** The folder's `index.md` or `index.mdx`, which the folder's label links to. */
  index?: Page;
  defaultOpen: boolean;
  /** A top-level folder shown as a tab of its own (`"root": true`). */
  tab: boolean;
  /** Set on a folder made for one value of a `[name]` folder, such as `guides/astro` for `guides/[framework]`. */
  variant?: { name: string; value: string };
  children: TreeNode[];
}

export interface TreeSeparator {
  type: 'separator';
  title: string;
}

export interface TreeLink {
  type: 'link';
  title: string;
  /** A full address, or a path inside the site starting with `/`. */
  href: string;
  external: boolean;
  /** The `_meta` file it is written in, for messages. */
  where: string;
}

export type TreeNode = TreePage | TreeFolder | TreeSeparator | TreeLink;

/** The root of the sidebar, plus every folder by its path (including folders moved by `...folder`). */
export interface SiteTree extends TreeFolder {
  folders: Map<string, TreeFolder>;
}

const REST = '...';
const REST_REVERSED = 'z...a';

/**
 * Builds the sidebar from the folders, ordered by each folder's `_meta.json`, otherwise by title.
 * With translations, each language has a sidebar of its own: the default language's shape, with
 * each page in that language (translated, or a copy), plus the pages written only in it. Labels
 * and order come from the language's `_meta` files, each setting falling back to the default
 * language's.
 */
export function buildTree(content: Content, language = content.i18n?.default): SiteTree {
  const folderOf = (file: string) => (file.includes('/') ? file.slice(0, file.lastIndexOf('/')) : '');
  const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1);
  const assets = new Set(content.assets);
  const pages = content.i18n ? content.pages.filter((page) => page.language === language) : content.pages;
  const other = content.i18n !== undefined && language !== content.i18n.default;
  const own = other ? content.languageMetas?.get(language ?? '') : undefined;
  // Another language's sidebar falls back to the default's `_meta.json` files, whose problems the default's sidebar has said.
  // The folders made for a `[name]` folder's values share its `_meta.json`, whose problems are said once.
  const warn = (message: string) => {
    if (!(other || content.variants) || !content.warnings.includes(message)) content.warnings.push(message);
  };
  /**
   * The `_meta` files a folder's settings come from, each one's settings replacing the ones before:
   * the default language's, then the language's own. A folder made for a value of a `[name]` folder
   * first takes that folder's settings, then the value, capitalized, as its title.
   */
  const layersOf = (path: string): (FolderMeta | undefined)[] => {
    const written = [content.metas.get(path), own?.get(path)];
    const variant = content.variants?.get(path);
    if (!variant) return written;
    const shared = [content.metas.get(variant.folder), own?.get(variant.folder)].map((meta) => meta && { ...meta, title: undefined });
    return [...shared, { title: valueTitle(variant.value) }, ...written];
  };
  /** A folder's settings, each from the language's `_meta` file if it has it, or else the default's. */
  const metaOf = (path: string): FolderMeta | undefined => {
    const layers = layersOf(path).filter((meta) => meta !== undefined);
    if (layers.length < 2) return layers[0];
    const merged: FolderMeta = {};
    for (const layer of layers) for (const [key, value] of Object.entries(layer)) if (value !== undefined) Object.assign(merged, { [key]: value });
    return merged;
  };
  /** The `_meta` file a folder's setting comes from, for messages and for icons written relative to it. */
  const fileOf = (path: string, key: keyof FolderMeta): string => {
    const meta = layersOf(path).findLast((layer) => layer?.[key] !== undefined && layer.file !== undefined) ?? content.metas.get(path);
    return meta?.file ?? inFolder(content.version?.folder, path ? `${path}/${META_FILE}` : META_FILE);
  };
  /** The folders made for a `[name]` folder's values, such as `next` and `astro` for `[framework]`, among a folder's children, in the values' order. */
  const valueFolders = (parent: TreeFolder, entry: string): TreeFolder[] => {
    if (!content.variants || variantFolderName(entry) === undefined) return [];
    const folder = [content.variants.get(parent.path)?.folder ?? parent.path, entry].filter(Boolean).join('/');
    return parent.children
      .filter((node): node is TreeFolder => node.type === 'folder' && content.variants?.get(node.path)?.folder === folder)
      .sort((a, b) => (content.variants?.get(a.path)?.index ?? 0) - (content.variants?.get(b.path)?.index ?? 0));
  };
  /** Nodes with the folders made for one `[name]` folder's values put in the values' order, in the places those folders had. */
  const inValueOrder = (nodes: TreeNode[]): TreeNode[] => {
    if (!content.variants) return nodes;
    const valueOf = (node: TreeNode) => (node.type === 'folder' ? content.variants?.get(node.path) : undefined);
    const groups = new Map<string, TreeNode[]>();
    for (const node of nodes) {
      const value = valueOf(node);
      if (value) groups.set(value.folder, [...(groups.get(value.folder) ?? []), node]);
    }
    for (const group of groups.values()) group.sort((a, b) => (valueOf(a)?.index ?? 0) - (valueOf(b)?.index ?? 0));
    return nodes.map((node) => {
      const value = valueOf(node);
      return (value && groups.get(value.folder)?.shift()) || node;
    });
  };
  // With translations in language folders, a file in the default language's folder is served without it, and a version's files under its prefix.
  const served = (file: string) => servedPath(content, file);
  /** The version's folder in the content folder, which icons starting with `/` are read from: `''` for the content folder. */
  const top = content.version?.folder ?? '';

  const folders = new Map<string, TreeFolder>();
  const getFolder = (path: string): TreeFolder => {
    let folder = folders.get(path);
    if (!folder) {
      folder = { type: 'folder', path, title: '', description: '', defaultOpen: false, tab: false, children: [] };
      folders.set(path, folder);
      if (path !== '') getFolder(folderOf(path)).children.push(folder);
    }
    return folder;
  };

  getFolder('');
  for (const page of pages) {
    const dir = folderOf(page.baseFile);
    const isIndex = /^index\.mdx?$/i.test(nameOf(page.baseFile));
    if (isIndex && dir !== '') {
      getFolder(dir).index = page;
    } else {
      // An icon is read from the page's own folder, which is its file's, not the sidebar's.
      const icon = resolveIcon(page.icon, folderOf(page.file), assets, page.file, warn, served, top);
      getFolder(dir).children.push(icon ? { type: 'page', page, icon } : { type: 'page', page });
    }
  }

  const order = (folder: TreeFolder) => {
    const meta = metaOf(folder.path);
    const where = fileOf(folder.path, 'pages');
    const name = nameOf(folder.path);
    folder.title = meta?.title ?? folder.index?.title ?? humanize(isGroupFolder(name) ? name.slice(1, -1) : name);
    const value = content.variants?.get(folder.path);
    if (value) folder.variant = { name: value.name, value: value.value };
    folder.description = meta?.description ?? '';
    folder.defaultOpen = meta?.defaultOpen ?? false;
    const iconFile = fileOf(folder.path, 'icon');
    folder.icon = resolveIcon(meta?.icon, folderOf(iconFile), assets, iconFile, warn, served, top);
    if (meta?.root) {
      if (folder.path === '' || folder.path.includes('/') || isGroupFolder(name)) {
        warn(`${fileOf(folder.path, 'root')}: only a top-level folder can be a tab, so "root" is ignored here.`);
      } else {
        folder.tab = true;
      }
    }
    for (const child of folder.children) if (child.type === 'folder') order(child);
    // Folders with no pages at any depth don't belong in the sidebar.
    folder.children = folder.children.filter((child) => child.type !== 'folder' || hasPages(child));

    const label = (node: TreeNode) => (node.type === 'page' ? node.page.title : node.title);
    // A translation is listed by its original's name: `install`, for `install.vi.md` too.
    const key = (node: TreeNode) =>
      node.type === 'page' ? nameOf(node.page.baseFile).replace(/\.mdx?$/i, '') : node.type === 'folder' ? nameOf(node.path) : '';
    const isHome = (node: TreeNode) => node.type === 'page' && node.page.basePath === (content.version?.prefix ?? '');
    const byTitle = (a: TreeNode, b: TreeNode) =>
      Number(isHome(b)) - Number(isHome(a)) || compareTitles(label(a), label(b));

    if (!meta?.pages) {
      folder.children = inValueOrder(folder.children.sort(byTitle));
      return;
    }
    const byKey = new Map(folder.children.map((node) => [key(node), node]));
    // A folder made for one value can lack a page made only for other values, which its `[name]` folder's list names.
    const template = content.variants?.get(folder.path)?.folder;
    const inAnother = (name: string) =>
      template !== undefined &&
      [...folders.values()].some((other) => content.variants?.get(other.path)?.folder === template && other.children.some((node) => key(node) === name));
    const find = (entry: string, raw: string) => {
      const name = entry.replace(/^\.\//, '').replace(/\.mdx?$/i, '');
      const node = byKey.get(name);
      if (!node && !(folder.path !== '' && entry === 'index') && !inAnother(name)) {
        warn(`${where} lists "${raw}", but there is no such page or folder.`);
      }
      return node;
    };

    const excluded = new Set<TreeNode>();
    for (const entry of meta.pages) {
      if (entry.startsWith('!')) {
        const values = valueFolders(folder, entry.slice(1));
        for (const node of values.length > 0 ? values : [find(entry.slice(1), entry)]) if (node) excluded.add(node);
      }
    }
    const listed = new Set<TreeNode>();
    const result: (TreeNode | typeof REST | typeof REST_REVERSED)[] = [];
    for (const entry of meta.pages) {
      if (entry === REST || entry === REST_REVERSED) {
        result.push(entry);
        continue;
      }
      if (entry.startsWith('!')) continue;
      const separator = /^---(.*)---$/.exec(entry);
      if (separator) {
        result.push({ type: 'separator', title: (separator[1] ?? '').trim() });
        continue;
      }
      const link = /^\[([^\]]+)\]\((\S+)\)$/.exec(entry);
      if (link) {
        const href = link[2] ?? '';
        if (isScriptUrl(href)) {
          warn(`${where}: the link "${link[1]}" is a javascript: link, which would run code, so it is left out.`);
          continue;
        }
        const external = /^[a-z][a-z\d+.-]*:/i.test(href);
        if (!external && !href.startsWith('/')) {
          warn(`${where}: the link "${entry}" needs a full address, or a path starting with /.`);
          continue;
        }
        result.push({ type: 'link', title: link[1] ?? '', href, external, where });
        continue;
      }
      if (entry.startsWith('...')) {
        const node = find(entry.slice(3), entry);
        if (!node) continue;
        if (node.type !== 'folder') {
          warn(`${where}: "${entry}" can only open a folder, and ${entry.slice(3)} isn't one.`);
          continue;
        }
        listed.add(node);
        if (node.index) result.push({ type: 'page', page: node.index });
        result.push(...node.children);
        continue;
      }
      // `[framework]` stands for the folders made for its values.
      const values = valueFolders(folder, entry);
      for (const node of values.length > 0 ? values : [find(entry, entry)]) {
        if (!node || listed.has(node)) continue;
        listed.add(node);
        result.push(node);
      }
    }
    const rest = inValueOrder(folder.children.filter((node) => !listed.has(node) && !excluded.has(node)).sort(byTitle));
    const reversed = [...rest].sort((a, b) => Number(isHome(b)) - Number(isHome(a)) || compareTitles(label(b), label(a)));
    folder.children = result.flatMap((item) => (item === REST ? rest : item === REST_REVERSED ? reversed : [item]));
  };

  const root = getFolder('');
  order(root);
  return Object.assign(root, { folders });
}

function hasPages(folder: TreeFolder): boolean {
  return folder.index !== undefined || folder.children.some((c) => c.type === 'page' || (c.type === 'folder' && hasPages(c)));
}

/**
 * Reads an icon setting. A value starting with `/`, `./` or `../` is an image in the content folder;
 * anything else is text. SVG icons take the text colour, unless the file name ends in `.color.svg`.
 * A value starting with `/` is read from `top`, the version's folder, or else the content folder.
 */
function resolveIcon(
  value: string | undefined,
  fromFolder: string,
  assets: Set<string>,
  where: string,
  warn: (message: string) => void,
  served: (file: string) => string,
  top: string,
): Icon | undefined {
  if (!value) return undefined;
  if (!/^\.{0,2}\//.test(value)) return { kind: 'text', text: value };
  // A path starting with `/` is made plain before it is read from the version's folder, as links are, so `/../` can't leave it.
  const path = value.startsWith('/') ? posix.join(top, posix.normalize(value).slice(1)) : posix.join(fromFolder, value);
  if (path.startsWith('..') || !assets.has(path)) {
    warn(`${where}: the icon ${value} isn't a file in ${top ? `${top}/, the folder of its version` : 'the content folder'}.`);
    return undefined;
  }
  const lower = path.toLowerCase();
  return { kind: 'image', path: served(path), mask: lower.endsWith('.svg') && !lower.endsWith('.color.svg') };
}

/**
 * Every page in sidebar order: a folder's own page first, then its children.
 * Pages left out of the sidebar by a `_meta.json` come last, so nothing is lost.
 */
export function pagesInOrder(root: TreeFolder, all: Page[]): Page[] {
  const ordered: Page[] = [];
  const visit = (folder: TreeFolder) => {
    if (folder.index) ordered.push(folder.index);
    for (const child of folder.children) {
      if (child.type === 'page') ordered.push(child.page);
      else if (child.type === 'folder') visit(child);
    }
  };
  visit(root);
  const seen = new Set(ordered);
  return [...ordered, ...all.filter((page) => !seen.has(page))];
}

/** The top-level folder a page sits in, or nothing for pages at the top level or in a bracketed group. */
/** The name of the top-level folder a page sits in (its section), or `''` for pages outside one. */
export function sectionNameOf(page: Page): string {
  return topFolderName(page);
}

function topFolderName(page: Page): string {
  const file = page.baseFile;
  const top = file.includes('/') ? file.slice(0, file.indexOf('/')) : '';
  return isGroupFolder(top) ? '' : top;
}

/** Title of the top-level folder a page sits in, or `''` for pages at the top level. */
export function sectionOf(root: TreeFolder, page: Page): string {
  const top = topFolderName(page);
  if (top === '') return '';
  const folder = root.children.find((c): c is TreeFolder => c.type === 'folder' && c.path === top);
  return folder?.title ?? humanize(top);
}

/** The folders shown as tabs, in sidebar order. */
export function tabsOf(root: TreeFolder): TreeFolder[] {
  return root.children.filter((c): c is TreeFolder => c.type === 'folder' && c.tab);
}

/** The tab a page belongs to, if any. */
export function tabOf(root: TreeFolder, page: Page): TreeFolder | undefined {
  const top = topFolderName(page);
  return top === '' ? undefined : tabsOf(root).find((tab) => tab.path === top);
}

/** The page a folder's link opens: its index page, or else its first page. */
export function firstPage(folder: TreeFolder): Page | undefined {
  return pagesInOrder(folder, [])[0];
}

/** The folders above a page, outermost first, for its breadcrumbs. A folder's own page doesn't list the folder. */
export function breadcrumbsOf(tree: SiteTree, page: Page): TreeFolder[] {
  const parts = page.baseFile.split('/').slice(0, -1);
  const crumbs: TreeFolder[] = [];
  for (let i = 1; i <= parts.length; i++) {
    const folder = tree.folders.get(parts.slice(0, i).join('/'));
    if (folder && folder.index !== page) crumbs.push(folder);
  }
  return crumbs;
}

/**
 * A page's title, and for a page made for some values, the titles of their folders after it, in
 * brackets, unless the title names the value already: `Install (Astro)`. It tells apart the pages
 * made from one file, in search results and lists.
 */
export function titleWithValues(tree: SiteTree, page: Page): string {
  if (!page.props) return page.title;
  const parts = page.baseFile.split('/');
  const named: string[] = [];
  for (let i = 1; i < parts.length; i++) {
    const folder = tree.folders.get(parts.slice(0, i).join('/'));
    if (folder?.variant && !mentions(page.title, folder.variant.value)) named.push(folder.title);
  }
  return named.length > 0 ? `${page.title} (${named.join(', ')})` : page.title;
}

/** Whether a title has a word, without regard to capitals: `Install for Astro` has `astro`. */
function mentions(title: string, word: string): boolean {
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, 'iu').test(title);
}
