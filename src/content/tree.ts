import { posix } from 'node:path';
import { compareTitles, humanize, isScriptUrl } from '../util.ts';
import { isGroupFolder, META_FILE, type Content, type Page } from './load.ts';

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
}

export type TreeNode = TreePage | TreeFolder | TreeSeparator | TreeLink;

/** The root of the sidebar, plus every folder by its path (including folders moved by `...folder`). */
export interface SiteTree extends TreeFolder {
  folders: Map<string, TreeFolder>;
}

const REST = '...';
const REST_REVERSED = 'z...a';

/** Builds the sidebar from the folders, ordered by each folder's `_meta.json`, otherwise by title. */
export function buildTree(content: Content): SiteTree {
  const folderOf = (file: string) => (file.includes('/') ? file.slice(0, file.lastIndexOf('/')) : '');
  const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1);
  const assets = new Set(content.assets);
  const warn = (message: string) => content.warnings.push(message);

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
  for (const page of content.pages) {
    const dir = folderOf(page.file);
    const isIndex = /^index\.mdx?$/i.test(nameOf(page.file));
    if (isIndex && dir !== '') {
      getFolder(dir).index = page;
    } else {
      const icon = resolveIcon(page.icon, dir, assets, page.file, warn);
      getFolder(dir).children.push(icon ? { type: 'page', page, icon } : { type: 'page', page });
    }
  }

  const order = (folder: TreeFolder) => {
    const meta = content.metas.get(folder.path);
    const where = folder.path ? `${folder.path}/${META_FILE}` : META_FILE;
    const name = nameOf(folder.path);
    folder.title = meta?.title ?? folder.index?.title ?? humanize(isGroupFolder(name) ? name.slice(1, -1) : name);
    folder.description = meta?.description ?? '';
    folder.defaultOpen = meta?.defaultOpen ?? false;
    folder.icon = resolveIcon(meta?.icon, folder.path, assets, where, warn);
    if (meta?.root) {
      if (folder.path === '' || folder.path.includes('/') || isGroupFolder(name)) {
        warn(`${where}: only a top-level folder can be a tab, so "root" is ignored here.`);
      } else {
        folder.tab = true;
      }
    }
    for (const child of folder.children) if (child.type === 'folder') order(child);
    // Folders with no pages at any depth don't belong in the sidebar.
    folder.children = folder.children.filter((child) => child.type !== 'folder' || hasPages(child));

    const label = (node: TreeNode) => (node.type === 'page' ? node.page.title : node.title);
    const key = (node: TreeNode) =>
      node.type === 'page' ? nameOf(node.page.file).replace(/\.mdx?$/i, '') : node.type === 'folder' ? nameOf(node.path) : '';
    const isHome = (node: TreeNode) => node.type === 'page' && node.page.path === '';
    const byTitle = (a: TreeNode, b: TreeNode) =>
      Number(isHome(b)) - Number(isHome(a)) || compareTitles(label(a), label(b));

    if (!meta?.pages) {
      folder.children.sort(byTitle);
      return;
    }
    const byKey = new Map(folder.children.map((node) => [key(node), node]));
    const find = (entry: string, raw: string) => {
      const node = byKey.get(entry.replace(/^\.\//, '').replace(/\.mdx?$/i, ''));
      if (!node && !(folder.path !== '' && entry === 'index')) {
        warn(`${where} lists "${raw}", but there is no such page or folder.`);
      }
      return node;
    };

    const excluded = new Set<TreeNode>();
    for (const entry of meta.pages) {
      if (entry.startsWith('!')) {
        const node = find(entry.slice(1), entry);
        if (node) excluded.add(node);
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
        result.push({ type: 'link', title: link[1] ?? '', href, external });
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
      const node = find(entry, entry);
      if (!node || listed.has(node)) continue;
      listed.add(node);
      result.push(node);
    }
    const rest = folder.children.filter((node) => !listed.has(node) && !excluded.has(node)).sort(byTitle);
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
 */
function resolveIcon(
  value: string | undefined,
  fromFolder: string,
  assets: Set<string>,
  where: string,
  warn: (message: string) => void,
): Icon | undefined {
  if (!value) return undefined;
  if (!/^\.{0,2}\//.test(value)) return { kind: 'text', text: value };
  const path = value.startsWith('/') ? posix.normalize(value.slice(1)) : posix.join(fromFolder, value);
  if (path.startsWith('..') || !assets.has(path)) {
    warn(`${where}: the icon ${value} isn't a file in the content folder.`);
    return undefined;
  }
  const lower = path.toLowerCase();
  return { kind: 'image', path, mask: lower.endsWith('.svg') && !lower.endsWith('.color.svg') };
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
  const top = page.file.includes('/') ? page.file.slice(0, page.file.indexOf('/')) : '';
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
  const parts = page.file.split('/').slice(0, -1);
  const crumbs: TreeFolder[] = [];
  for (let i = 1; i <= parts.length; i++) {
    const folder = tree.folders.get(parts.slice(0, i).join('/'));
    if (folder && folder.index !== page) crumbs.push(folder);
  }
  return crumbs;
}
