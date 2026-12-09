import { compareTitles, humanize } from '../util.ts';
import { META_FILE, type Content, type Page } from './load.ts';

export interface TreePage {
  type: 'page';
  page: Page;
}

export interface TreeFolder {
  type: 'folder';
  /** Folder path relative to the content folder, `''` for the root. */
  path: string;
  title: string;
  /** The folder's `index.md`, which the folder's label links to. */
  index?: Page;
  children: TreeNode[];
}

export type TreeNode = TreePage | TreeFolder;

const REST = '...';

/** Builds the sidebar from the folders, ordered by each folder's `_meta.json`, otherwise by title. */
export function buildTree(content: Content): TreeFolder {
  const folderOf = (file: string) => (file.includes('/') ? file.slice(0, file.lastIndexOf('/')) : '');
  const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1);

  const folders = new Map<string, TreeFolder>();
  const getFolder = (path: string): TreeFolder => {
    let folder = folders.get(path);
    if (!folder) {
      folder = { type: 'folder', path, title: '', children: [] };
      folders.set(path, folder);
      if (path !== '') getFolder(folderOf(path)).children.push(folder);
    }
    return folder;
  };

  getFolder('');
  for (const page of content.pages) {
    const dir = folderOf(page.file);
    const isIndex = nameOf(page.file).toLowerCase() === 'index.md';
    if (isIndex && dir !== '') getFolder(dir).index = page;
    else getFolder(dir).children.push({ type: 'page', page });
  }

  const order = (folder: TreeFolder) => {
    const meta = content.metas.get(folder.path);
    folder.title = meta?.title ?? folder.index?.title ?? humanize(nameOf(folder.path));
    for (const child of folder.children) if (child.type === 'folder') order(child);
    // Folders with no pages at any depth don't belong in the sidebar.
    folder.children = folder.children.filter((child) => child.type === 'page' || hasPages(child));

    const label = (node: TreeNode) => (node.type === 'page' ? node.page.title : node.title);
    const key = (node: TreeNode) =>
      node.type === 'page' ? nameOf(node.page.file).replace(/\.md$/i, '') : nameOf(node.path);
    const isHome = (node: TreeNode) => node.type === 'page' && node.page.path === '';
    const byTitle = (a: TreeNode, b: TreeNode) =>
      Number(isHome(b)) - Number(isHome(a)) || compareTitles(label(a), label(b));

    if (!meta?.pages) {
      folder.children.sort(byTitle);
      return;
    }
    const byKey = new Map(folder.children.map((node) => [key(node), node]));
    const listed = new Set<TreeNode>();
    const result: (TreeNode | typeof REST)[] = [];
    for (const name of meta.pages) {
      if (name === REST) {
        result.push(REST);
        continue;
      }
      const node = byKey.get(name.replace(/\.md$/i, ''));
      if (!node) {
        if (!(folder.path !== '' && name === 'index')) {
          const where = folder.path ? `${folder.path}/${META_FILE}` : META_FILE;
          content.warnings.push(`${where} lists "${name}", but there is no such page or folder.`);
        }
        continue;
      }
      if (listed.has(node)) continue;
      listed.add(node);
      result.push(node);
    }
    const rest = folder.children.filter((node) => !listed.has(node)).sort(byTitle);
    folder.children = result.flatMap((item) => (item === REST ? rest : [item]));
  };

  const root = getFolder('');
  order(root);
  return root;
}

function hasPages(folder: TreeFolder): boolean {
  return folder.index !== undefined || folder.children.some((c) => c.type === 'page' || hasPages(c));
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
      else visit(child);
    }
  };
  visit(root);
  const seen = new Set(ordered);
  return [...ordered, ...all.filter((page) => !seen.has(page))];
}

/** Title of the top-level folder a page sits in, or `''` for pages at the top level. */
export function sectionOf(root: TreeFolder, page: Page): string {
  const top = page.file.includes('/') ? page.file.slice(0, page.file.indexOf('/')) : '';
  if (top === '') return '';
  const folder = root.children.find((c): c is TreeFolder => c.type === 'folder' && c.path === top);
  return folder?.title ?? humanize(top);
}
