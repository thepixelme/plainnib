import { readdir, readFile } from 'node:fs/promises';
import { join, relative, resolve, sep } from 'node:path';
import { isMap, isScalar, isSeq, parse as parseYaml, parseDocument, type Node } from 'yaml';
import { CONFIG_FILE, isPictureForm, readLinks, type NavLink } from '../config.ts';
import type { ExpandContext } from '../markdown/expand.ts';
import type { MdNode } from '../markdown/nodes.ts';
import { humanize } from '../util.ts';
import { checkFrontmatter, type FrontmatterSchema } from './frontmatter.ts';

export const META_FILE = '_meta.json';
/** Files that become pages. */
export const PAGE_FILE = /\.mdx?$/i;

export interface Page {
  /** Path of the Markdown file, relative to the content folder, with `/` separators. */
  file: string;
  /** URL path relative to the site root, without slashes at either end. `''` is the home page. */
  path: string;
  title: string;
  description: string;
  /** `icon` from the frontmatter: a path to an image, or short text such as an emoji. */
  icon?: string;
  /** `image` from the frontmatter: the picture link previews show, a file written relative to the page or a full `https://` address. */
  image?: string;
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
}

/** What a page made in memory shows, and what it is made from. */
export interface GeneratedPage {
  /** The file it is made from, relative to the content folder, such as `api/openapi.yaml`. */
  from: string;
  /** What it is, for messages, such as `the API page for the tag "Orders"`. */
  what: string;
  /** Makes its content: the blocks an `.mdx` page would hold once its components are expanded. */
  expand: (context: ExpandContext) => MdNode[];
}

/** Where a page's words come from, for messages: its file, or for a page made in memory, the file it is made from and its address. */
export function sourceOf(page: Page): string {
  return page.generated ? `${page.generated.from} (on the page /${page.path}${page.path ? '/' : ''})` : page.file;
}

export interface FolderMeta {
  title?: string;
  pages?: string[];
  icon?: string;
  description?: string;
  /** The folder starts open in the sidebar. */
  defaultOpen?: boolean;
  /** A top-level folder that is a tab of its own in the sidebar. */
  root?: boolean;
}

const META_KEYS = new Set(['title', 'pages', 'icon', 'description', 'defaultOpen', 'root', '$schema']);

export interface Content {
  root: string;
  pages: Page[];
  /** Other files (images and the like), relative paths with `/` separators. */
  assets: string[];
  /** `_meta.json` of each folder, keyed by folder path (`''` for the root). */
  metas: Map<string, FolderMeta>;
  warnings: string[];
}

export interface LoadOptions {
  /** Absolute paths to skip, such as an output folder inside the content folder. */
  ignore?: string[];
  /** The `frontmatter` setting's schema, which every page's frontmatter is checked against. */
  frontmatter?: FrontmatterSchema;
}

/**
 * Reads a content folder: every `.md` and `.mdx` file becomes a page, other files are kept as
 * assets. Markdown files named `_…`, or inside a folder named `_…`, are left out (see `isPartFile`).
 */
export async function loadContent(folder: string, options: LoadOptions = {}): Promise<Content> {
  const root = resolve(folder);
  const ignore = new Set((options.ignore ?? []).map((path) => resolve(path)));
  const content: Content = { root, pages: [], assets: [], metas: new Map(), warnings: [] };
  const byPath = new Map<string, Page>();
  const pageOptions: PageOptions = { frontmatter: options.frontmatter, warn: (message) => content.warnings.push(message) };

  async function walk(dir: string): Promise<void> {
    const entries = await readdir(dir, { withFileTypes: true });
    entries.sort((a, b) => (a.name < b.name ? -1 : 1));
    for (const entry of entries) {
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
      const full = join(dir, entry.name);
      if (ignore.has(full)) continue;
      const rel = relative(root, full).split(sep).join('/');
      if (entry.isDirectory()) {
        await walk(full);
      } else if (entry.isFile()) {
        if (rel === CONFIG_FILE) continue;
        if (entry.name === META_FILE) {
          const folderPath = rel.slice(0, -META_FILE.length).replace(/\/$/, '');
          content.metas.set(folderPath, await readMeta(full, rel, (message) => content.warnings.push(message)));
        } else if (isPartFile(rel)) {
          // A snippet for pages to include: neither a page nor a file of the site.
          continue;
        } else if (PAGE_FILE.test(entry.name)) {
          const page = parsePage(rel, await readFile(full, 'utf8'), pageOptions);
          if (!page) continue;
          const clash = byPath.get(page.path);
          if (clash !== undefined) {
            // A page whose address isn't its file's has a `slug`, which may be the thing to change.
            const slugged = [clash, page].some((each) => each.path !== pathOfFile(each.file));
            throw new Error(`${clash.file} and ${rel} would both be the page at /${page.path}. Rename one of them${slugged ? ', or change its "slug"' : ''}.`);
          }
          byPath.set(page.path, page);
          content.pages.push(page);
        } else {
          content.assets.push(rel);
        }
      }
    }
  }

  await walk(root);
  return content;
}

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
  for (const key of Object.keys(meta)) {
    if (!META_KEYS.has(key)) warn(`${rel}: "${key}" isn't a setting plainnib knows, so it is ignored.`);
  }
  return {
    title: meta.title as string | undefined,
    pages: meta.pages as string[] | undefined,
    icon: meta.icon as string | undefined,
    description: meta.description as string | undefined,
    defaultOpen: meta.defaultOpen as boolean | undefined,
    root: meta.root as boolean | undefined,
  };
}

/** A folder named in brackets, such as `(start)`, groups pages without adding to their URL. */
export function isGroupFolder(name: string): boolean {
  return /^\(.+\)$/.test(name);
}

/**
 * The URL path of the page a Markdown file makes: without its extension, without folders in
 * brackets, and `index` stands for its folder. `guides/(basics)/setup.md` → `guides/setup`.
 */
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
}

/** One part of a page's address, as `slug` sets it: letters of any language, digits, `-`, `_` and `.`. */
const SLUG = /^[\p{L}\p{M}\p{Nd}_.-]+$/u;

/** Splits frontmatter from Markdown and works out the page's URL path and title. Returns nothing for drafts. */
export function parsePage(file: string, source: string, options: PageOptions = {}): Page | undefined {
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
    const heading = /^(?:[ \t]*\r?\n)*[ \t]{0,3}#[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*(?:\r?\n|$)/.exec(text);
    if (heading?.[1]) {
      // Marks for headings, such as `[#intro]` or `[!toc]`, mean nothing on the page's title.
      title = heading[1].replace(/(?:[ \t]+\[(?:#[^\]\s]*|!?toc)\])+$/, '').trim() || heading[1].trim();
      text = text.slice(heading[0].length);
    }
  }

  const segments = pathOfFile(file).split('/').filter(Boolean);
  const name = file.replace(PAGE_FILE, '').split('/').at(-1) ?? '';
  const isIndex = name.toLowerCase() === 'index';
  const fallbackTitle = isIndex ? (segments.length > 0 ? humanize(segments.at(-1) ?? '') : 'Home') : humanize(name);
  const lineOf = frontmatterLines(source);

  if (data.feedback !== undefined && typeof data.feedback !== 'boolean') {
    throw new Error(`${file}${lineAt(lineOf(['feedback']))}: "feedback" in the frontmatter must be true or false.`);
  }

  if (data.slug !== undefined) {
    const at = `${file}${lineAt(lineOf(['slug']))}`;
    if (isIndex) {
      throw new Error(`${at}: "slug" can't be set on an index page, because its address is its folder's. Rename the folder instead.`);
    }
    const slug = data.slug;
    if (typeof slug !== 'string') {
      const quote = typeof slug === 'number' ? `; write a number in quotes, such as slug: "${slug}"` : '';
      throw new Error(`${at}: "slug" in the frontmatter must be text${quote}.`);
    }
    const allowed = 'Use letters, digits, "-", "_" and ".", such as "intro"';
    if (slug === '.' || slug === '..') {
      throw new Error(`${at}: "slug" in the frontmatter can't be "${slug}", which names a folder rather than a page. ${allowed}.`);
    }
    // `index` would give the page an address like a folder's own page, whose Markdown copy is the folder's.
    if (slug.toLowerCase() === 'index') {
      throw new Error(`${at}: "slug" in the frontmatter can't be "${slug}", the name of a folder's own page. ${allowed}.`);
    }
    if (!SLUG.test(slug)) {
      throw new Error(`${at}: "slug" in the frontmatter must be one part of an address, not ${JSON.stringify(slug)}. ${allowed}.`);
    }
    // Names starting with `.` are left out everywhere else, and many hosts hide them.
    if (slug.startsWith('.')) {
      throw new Error(`${at}: "slug" in the frontmatter can't start with ".", as files and folders whose names do are left out of the site. ${allowed}.`);
    }
    // Only the last part changes: the page stays in its folder, as its file does.
    segments[segments.length - 1] = slug;
  }

  const page: Page = {
    file,
    path: segments.join('/'),
    title: title ?? fallbackTitle,
    description: (data.description as string | undefined) ?? '',
    icon: data.icon as string | undefined,
    ...(image ? { image } : {}),
    layout: data.layout === 'home' || data.layout === 'changelog' ? data.layout : 'docs',
    actions,
    ...(data.feedback === false ? { feedback: false } : {}),
    format: /\.mdx$/i.test(file) ? 'mdx' : 'md',
    body: text,
    bodyLine: source.slice(0, source.length - text.length).split('\n').length,
  };
  if (options.frontmatter) {
    const checked = checkFrontmatter(options.frontmatter, data);
    for (const problem of checked.problems) options.warn?.(`${file}${lineAt(lineOf(problem.path))}: ${problem.message}`);
    if (checked.fields) page.fields = checked.fields;
  }
  return page;
}

const lineAt = (line: number | undefined) => (line === undefined ? '' : `:${line}`);

/**
 * Finds where things are written in a file's frontmatter, for messages: the line of the file
 * where the key or list item at `path` is, such as `['slug']` or `['tags', 2]`. When the path goes
 * deeper than what is written, the line of the deepest part that is. The frontmatter is read
 * again, keeping positions, only when a line is asked for.
 */
function frontmatterLines(source: string): (path: (string | number)[]) => number | undefined {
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
