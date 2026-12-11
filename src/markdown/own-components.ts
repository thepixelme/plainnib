import { lstatSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { Languages } from '../content/i18n.ts';
import { DEFAULT_LANGUAGE, frontmatterLines, PAGE_FILE, readFrontmatter, type Page } from '../content/load.ts';
import { MAX_INCLUDE_BYTES } from '../limits.ts';
import type { DataFiles } from '../schema/files.ts';
import { esc } from '../util.ts';
import { resolveLink, rewriteHtmlLinks, type LinkTargets, type ResolvedLink } from './links.ts';
import { COMPONENTS, COMPONENTS_FOLDER, parseMdx, type AttributeKind } from './mdx.ts';
import { mdText, type MdNode, type Props } from './nodes.ts';
import { listed, PROP_IN_TEXT } from './show.ts';

/*
 * A site's own components: `.mdx` files in `_components/`, at the top of the content folder, each
 * named after its file, such as `_components/Badge.mdx` for `<Badge>`. A component is read like a
 * page and never run. Its frontmatter lists its attributes and their kinds, which are checked as
 * the built-in components' are; its body is MDX, where `{props.name}` is one of its attributes and
 * `{props.children}` places what its tag holds. A page that uses one gets its content in the tag's
 * place, as an included file's (see `src/markdown/include.ts`), and loads its styles and scripts.
 *
 * Components of the site's own, used in any page without an import, are borrowed from Fumadocs'
 * `getMDXComponents` and Docusaurus' `MDXComponents` (both MIT), where they are React code. Writing
 * them as MDX files, read and never run, with checked attributes and a Markdown form, is ours.
 */

/** One of the site's own components, read from its file. */
export interface OwnComponent {
  /** Its name, which its file gives: `Badge` for `Badge.mdx`. */
  name: string;
  /** Its file, relative to the content folder, with `/` separators. */
  file: string;
  /** The file after its frontmatter, and the line of the file where that starts, counted from 1. */
  body: string;
  bodyLine: number;
  /** Its attributes and their kinds, from `attributes` in its frontmatter. */
  attributes: Record<string, AttributeKind>;
  /** The attributes it can't do without, from `required`. */
  required: string[];
  /** It holds nothing, and is written `<Name … />` (`empty: true`). */
  empty: boolean;
  /** It may sit inside a sentence, and its body is words (`inline: true`). */
  inline: boolean;
  /** Its stylesheets and scripts, as files of the content folder, loaded only on the pages that use it. */
  styles: string[];
  scripts: string[];
  /** Its Markdown form, a `.md` file beside it of the same name, which the Markdown copy shows in its place. */
  markdown?: { file: string; body: string; bodyLine: number };
}

/** What one use of a component reads as `props`, and where it is, for the page made to read it. */
export interface ComponentValues {
  component: OwnComponent;
  /** The attributes its tag gives, of the kinds the component lists. */
  values: Props;
  /** The file each value is written in, so an address in one is read from there. */
  origins: Record<string, string>;
  /** `{props.children}` can be used: in the component's own file, but not in a file it includes. */
  children: boolean;
  /**
   * Where it is used, which messages add after the line of the component's file:
   * `in <Badge> at guides/intro.mdx:12:1`, then where that is, when it is in another component.
   */
  trail: string;
}

/** A tag of one of the site's own components, read and checked by `prepareMdx`, before its content is put in its place. */
export interface ComponentUse {
  component: OwnComponent;
  values: Props;
  origins: Record<string, string>;
  /** Where the tag is, as `file:line:column`. */
  spot: string;
  /** When the tag is in another component, that component's trail. */
  trail?: string;
  /** Where the tag is, for messages: `spot`, with the trail. */
  at: string;
}

/**
 * What in `_components/` isn't read as a component, for the message about a tag that isn't one:
 * each file by its name in lowercase, such as `badge` for `_components/badge.mdx`, whose name
 * doesn't start with a capital letter, or a file that is a link, with why, in words, for the tag;
 * and why each folder that is a link isn't read.
 */
export interface Unread {
  files: Map<string, (tag: string) => string>;
  folders: string[];
}

/** The site's own components that the pages in one language use, by name. */
export class LanguageComponents extends Map<string, OwnComponent> {
  readonly #unread: Unread;

  constructor(components: Iterable<[string, OwnComponent]>, unread: Unread) {
    super(components);
    this.#unread = unread;
  }

  /** Why there is no component `<name>` when a file in `_components/` could have been one, in words. */
  whyNot(name: string): string | undefined {
    const file = this.#unread.files.get(name.toLowerCase());
    if (file) return file(name);
    return this.#unread.folders.length > 0 ? this.#unread.folders.join(' ') : undefined;
  }
}

/** The site's own components, in each language. */
export class OwnComponents {
  readonly #main: LanguageComponents;
  readonly #languages = new Map<string, LanguageComponents>();

  constructor(main: Map<string, OwnComponent>, translated: Map<string, Map<string, OwnComponent>>, unread: Unread = { files: new Map(), folders: [] }) {
    this.#main = new LanguageComponents(main, unread);
    for (const [language, own] of translated) this.#languages.set(language, new LanguageComponents([...main, ...own], unread));
  }

  /** The components a page in `language` uses: the language's own files, and the default language's where it has none. */
  in(language: string | undefined): LanguageComponents {
    return (language === undefined ? undefined : this.#languages.get(language)) ?? this.#main;
  }
}

export interface LoadComponentsOptions {
  /** The `i18n` setting's languages, which components' files name as pages' files do. */
  languages?: Languages;
  /** The content folder's other files, among which each component's styles and scripts must be. */
  assets: string[];
  /** Finds the files a component's frontmatter names, inside the content folder. */
  files: DataFiles;
  /** With the `math` setting, components are read with math, as pages are. */
  math?: boolean;
  /** With versions, the folder of the version whose components to read, such as `versions/1.x`: each version has its own. */
  folder?: string;
  warn: (message: string) => void;
}

/** A component's name: a capital letter, then letters and digits. */
const NAME = /^[A-Z][A-Za-z0-9]*$/;
/** An attribute's name, which the component reads as `props.name`. */
const ATTRIBUTE_NAME = /^[A-Za-z][A-Za-z0-9_]*$/;
const KINDS: AttributeKind[] = ['text', 'number', 'boolean', 'list', 'object'];
const KEYS = ['attributes', 'required', 'empty', 'inline', 'styles', 'scripts'];
const KEY_LIST = `${KEYS.slice(0, -1).join(', ')} and ${KEYS.at(-1)}`;
const lineAt = (line: number | undefined) => (line === undefined ? '' : `:${line}`);

/** A file found in a `_components` folder. */
interface Found {
  file: string;
  /** Its name, without its extension or its language. */
  name: string;
  language: string;
  markdown: boolean;
}

/**
 * Reads the site's own components: each `.mdx` file in `_components/` at the top of the content
 * folder, and with translations, `Badge.vi.mdx` beside `Badge.mdx`, or with a folder per language,
 * `vi/_components/Badge.mdx` (the default language's may be in `_components/` or its own folder).
 * A `.md` file beside one, of the same name, is its Markdown form. A file whose name doesn't start
 * with a capital letter isn't a component, and is left for pages to include, as before components
 * were read from the folder. Returns nothing when the folder holds no Markdown, so a site without
 * components builds as before.
 *
 * As everywhere in the content folder, a link (symlink) is not followed, to a folder or a file, so
 * no file outside the folder can reach the site through one. The content walk leaves links out
 * without a word, but a link here is a warning, since a page that uses its component would
 * otherwise be told only that there is no such component.
 */
export async function loadOwnComponents(root: string, options: LoadComponentsOptions): Promise<OwnComponents | undefined> {
  const { languages, warn } = options;
  const main = languages?.default ?? DEFAULT_LANGUAGE;
  /** A path in the version's folder, or in the content folder. */
  const inTop = (path: string) => (options.folder ? `${options.folder}/${path}` : path);
  const folders: { folder: string; language?: string }[] = [{ folder: inTop(COMPONENTS_FOLDER) }];
  if (languages?.parser === 'dir') for (const code of languages.all) folders.push({ folder: inTop(`${code}/${COMPONENTS_FOLDER}`), language: code });

  const found: Found[] = [];
  const unread: Unread = { files: new Map(), folders: [] };
  const skip = (name: string, why: (tag: string) => string) => {
    if (!unread.files.has(name.toLowerCase())) unread.files.set(name.toLowerCase(), why);
  };
  for (const { folder, language } of folders) {
    const link = linkOnTheWay(root, folder);
    if (link) {
      const why = `${link} is a link, which plainnib doesn't follow, so the components in ${folder}/ aren't read.`;
      warn(`${why} Put the folder itself in the content folder, not a link to it.`);
      unread.folders.push(why);
      continue;
    }
    const entries = await readdir(join(root, ...folder.split('/')), { withFileTypes: true }).catch(() => []);
    entries.sort((a, b) => (a.name < b.name ? -1 : 1));
    for (const entry of entries) {
      if (entry.name.startsWith('.') || !PAGE_FILE.test(entry.name)) continue;
      const file = `${folder}/${entry.name}`;
      // With translations beside their files, `Badge.vi.mdx` is the Vietnamese `Badge.mdx`.
      const place = languages?.parser === 'dot' ? languages.pageFile(file) : undefined;
      const base = (place?.baseFile ?? file).slice(folder.length + 1);
      const name = base.replace(PAGE_FILE, '');
      const markdown = !/\.mdx$/i.test(entry.name);
      // Not a component: a file for pages to include, such as `_components/note.mdx`, left as it is.
      if (!/^[A-Z]/.test(name)) {
        if (!markdown && entry.isFile()) {
          skip(name, (tag) => `${file} isn't a component, since component files are named with a capital letter, as in ${tag}.mdx. Rename it to use it as <${tag}>.`);
        }
        continue;
      }
      if (entry.isSymbolicLink()) {
        const why = `${file} is a link, which plainnib doesn't follow, so it isn't read as a component.`;
        warn(`${why} Put the file itself in ${folder}/, not a link to it.`);
        if (!markdown) skip(name, () => why);
        continue;
      }
      if (!entry.isFile()) continue;
      found.push({ file, name, language: place?.language ?? language ?? main, markdown });
    }
  }
  if (found.length === 0 && unread.files.size === 0 && unread.folders.length === 0) return undefined;

  const assets = new Set(options.assets);
  /** Each language's components, by name. */
  const byLanguage = new Map<string, Map<string, OwnComponent>>();
  for (const each of found) {
    if (each.markdown) continue;
    if (!NAME.test(each.name)) {
      warn(
        `${each.file} isn't read as a component, since a component's name is a capital letter, then letters and digits, such as Badge.mdx. ` +
          `Rename it, or move it out of ${COMPONENTS_FOLDER}/ if it is a file for <include>.`,
      );
      continue;
    }
    if (COMPONENTS[each.name]) {
      throw new Error(
        `${each.file}:1: <${each.name}> is one of plainnib's built-in components, so a file in ${COMPONENTS_FOLDER}/ can't take its name: a component's name means the same in every site. ` +
          `Rename the file, such as My${each.name}.mdx, or move it out of ${COMPONENTS_FOLDER}/ if it is a file for <include>.`,
      );
    }
    const own = byLanguage.get(each.language) ?? new Map<string, OwnComponent>();
    byLanguage.set(each.language, own);
    const earlier = own.get(each.name);
    if (earlier) throw new Error(`${earlier.file} and ${each.file} are both <${each.name}> in "${each.language}". Keep one of them.`);
    own.set(each.name, readComponent(root, each, assets, options));
  }

  // A Markdown form goes with the component of its name and language.
  for (const each of found) {
    if (!each.markdown || !NAME.test(each.name)) continue;
    const component = byLanguage.get(each.language)?.get(each.name);
    if (!component) {
      warn(`${each.file} is a Markdown form, but there is no component ${each.name}.mdx in its language beside it, so it is ignored.`);
      continue;
    }
    const { text: body, bodyLine } = readBody(each.file, readText(each.file, options.files));
    component.markdown = { file: each.file, body, bodyLine };
  }

  const ownMain = byLanguage.get(main) ?? new Map<string, OwnComponent>();
  for (const [language, own] of byLanguage) {
    if (language === main) continue;
    for (const component of own.values()) {
      const original = ownMain.get(component.name);
      if (!original) {
        throw new Error(
          `${component.file}: <${component.name}> has no file in the default language, "${main}", which pages in every other language fall back on. ` +
            `Add ${inTop(languages?.fileIn(main, `${COMPONENTS_FOLDER}/${component.name}.mdx`) ?? `${COMPONENTS_FOLDER}/${component.name}.mdx`)}.`,
        );
      }
      // Pages use a component the same way in every language, so its translations take the same attributes.
      for (const key of ['attributes', 'required', 'empty', 'inline'] as const) {
        if (JSON.stringify(component[key]) !== JSON.stringify(original[key])) {
          throw new Error(
            `${component.file}: "${key}" differs from ${original.file}'s. A translated component is used the same way in every language, so its frontmatter has the same attributes, required, empty and inline.`,
          );
        }
      }
    }
  }
  // With no components, why files weren't read is still kept, for the message about a tag that isn't one.
  if (byLanguage.size === 0 && unread.files.size === 0 && unread.folders.length === 0) return undefined;
  return new OwnComponents(ownMain, new Map([...byLanguage].filter(([language]) => language !== main)), unread);
}

/**
 * The first folder or file on the way to `file`, a path relative to the content folder, that is a
 * link, which plainnib doesn't follow. Nothing when there is none, or when the path isn't there.
 */
function linkOnTheWay(root: string, file: string): string | undefined {
  const parts = file.split('/');
  for (let i = 1; i <= parts.length; i++) {
    try {
      if (lstatSync(join(root, ...parts.slice(0, i))).isSymbolicLink()) return parts.slice(0, i).join('/');
    } catch {
      return undefined;
    }
  }
  return undefined;
}

/**
 * Reads a file of the content folder as text, as the files pages include are: refused when its
 * real path is outside the folder, or when it is larger than an included file can be.
 */
function readText(file: string, files: DataFiles): string {
  try {
    return files.readText(file, MAX_INCLUDE_BYTES);
  } catch (error) {
    // The message follows the path, as "points to _components/Badge.mdx, which is larger than 1 MB, …".
    const message = (error as Error).message;
    const prefix = `points to ${file}, which `;
    throw new Error(`${file} ${message.startsWith(prefix) ? message.slice(prefix.length) : `can't be read: ${message}`}.`);
  }
}

/** A file's text after its frontmatter, and the line of the file where that starts. */
function readBody(file: string, source: string): { data: Record<string, unknown>; text: string; bodyLine: number } {
  const { data, text } = readFrontmatter(file, source);
  return { data, text, bodyLine: source.slice(0, source.length - text.length).split('\n').length };
}

/** Reads a component's file: its frontmatter checked, and its body read once as MDX, so a mistake in it stops the build even where no page uses it. */
function readComponent(root: string, found: Found, assets: Set<string>, options: LoadComponentsOptions): OwnComponent {
  const { file, name } = found;
  const source = readText(file, options.files);
  const { data, text: body, bodyLine } = readBody(file, source);
  const lineOf = frontmatterLines(source);
  const at = (path: (string | number)[]) => `${file}${lineAt(lineOf(path))}`;
  const fail = (path: (string | number)[], message: string): never => {
    throw new Error(`${at(path)}: ${message}`);
  };

  for (const key of Object.keys(data)) {
    if (!KEYS.includes(key)) options.warn(`${at([key])}: "${key}" isn't read in a component's frontmatter, so it is ignored. It can set ${KEY_LIST}.`);
  }

  const attributes: Record<string, AttributeKind> = {};
  const listedAttributes = data.attributes;
  if (listedAttributes !== undefined && listedAttributes !== null) {
    if (typeof listedAttributes !== 'object' || Array.isArray(listedAttributes)) {
      fail(['attributes'], '"attributes" lists each attribute with its kind, such as attributes: { label: text, count: number }.');
    }
    for (const [key, kind] of Object.entries(listedAttributes as Record<string, unknown>)) {
      if (key === 'children') {
        fail(['attributes', key], '"children" is what the component holds, placed with {props.children}, so it isn\'t listed as an attribute.');
      }
      if (!ATTRIBUTE_NAME.test(key)) {
        fail(['attributes', key], `"attributes" has "${key}", which the component can't read as props.${key}. An attribute's name starts with a letter, then has letters, digits or "_".`);
      }
      if (typeof kind !== 'string' || !KINDS.includes(kind as AttributeKind)) {
        fail(['attributes', key], `"attributes" gives "${key}" the kind ${JSON.stringify(kind) ?? String(kind)}. The kinds are ${listed(KINDS).replaceAll('"', '')}.`);
      }
      attributes[key] = kind as AttributeKind;
    }
  }

  const required: string[] = [];
  if (data.required !== undefined && data.required !== null) {
    if (!Array.isArray(data.required) || !data.required.every((item) => typeof item === 'string')) {
      fail(['required'], '"required" lists the attributes a page must give, such as required: [label].');
    }
    (data.required as string[]).forEach((key, i) => {
      if (!Object.hasOwn(attributes, key)) fail(['required', i], `"required" has "${key}", which isn't in "attributes". List it there, with its kind.`);
      required.push(key);
    });
  }

  const flag = (key: 'empty' | 'inline'): boolean => {
    const value = data[key];
    if (value === undefined || value === null) return false;
    if (typeof value !== 'boolean') fail([key], `"${key}" must be true or false.`);
    return value as boolean;
  };

  /** The `styles` or `scripts` it names, as files of the content folder. */
  const sideFiles = (key: 'styles' | 'scripts'): string[] => {
    const value = data[key];
    if (value === undefined || value === null) return [];
    const [pattern, kind, example] = key === 'styles' ? [/\.css$/i, 'CSS files', './badge.css'] : [/\.m?js$/i, 'JavaScript files (.js or .mjs)', './badge.js'];
    if (!Array.isArray(value) || !value.every((item) => typeof item === 'string')) {
      fail([key], `"${key}" must be a list of ${kind} beside the component, written relative to it, such as ${key}: [${example}].`);
    }
    const files: string[] = [];
    (value as string[]).forEach((written, i) => {
      const located = options.files.locate(written.trim(), file);
      if ('problem' in located) fail([key, i], `"${key}" has "${written}", which ${located.problem}.`);
      const path = (located as { file: string }).file;
      if (!pattern.test(path)) fail([key, i], `"${key}" has "${written}", but it takes ${kind}.`);
      if (!assets.has(path)) {
        // The content folder's files leave out links, so one is named as such rather than missing.
        const link = linkOnTheWay(root, path);
        if (link) {
          fail([key, i], `"${key}" names ${written}, but ${link === path ? `${path} is a link` : `${path} goes through ${link}, a link`}, which plainnib doesn't follow. Put the file itself there, not a link to it.`);
        }
        fail([key, i], `"${key}" names ${written}, but there is no such file: ${path}. Write it relative to ${file}.`);
      }
      if (!files.includes(path)) files.push(path);
    });
    return files;
  };

  const component: OwnComponent = {
    name,
    file,
    body,
    bodyLine,
    attributes,
    required,
    empty: flag('empty'),
    inline: flag('inline'),
    styles: sideFiles('styles'),
    scripts: sideFiles('scripts'),
  };
  parseMdx(componentPage(component), { math: options.math });
  return component;
}

/** The page made for reading a component's file, or a file it includes, where the page `on` uses it. */
export function componentPage(component: OwnComponent, on?: Page, values?: ComponentValues): Page {
  return {
    file: component.file,
    path: on?.path ?? '',
    language: on?.language ?? DEFAULT_LANGUAGE,
    basePath: on?.basePath ?? '',
    baseFile: on?.baseFile ?? component.file,
    title: on?.title ?? component.name,
    description: on?.description ?? '',
    layout: on?.layout ?? 'docs',
    actions: on?.actions ?? [],
    format: 'mdx',
    body: component.body,
    bodyLine: component.bodyLine,
    ...(values ? { component: values } : {}),
  };
}

/** `props.name` wherever a file writes it: in text, as an attribute's value, inside backticks or in `<show when>`. */
const PROP_NAME = /(?<![\w$.])props\.([A-Za-z_$][\w$]*)/g;

/** The value a file places most, by size and times placed, and where the file first names it. */
export interface MostPlaced {
  name: string;
  size: number;
  times: number;
  /** Where in the file's text the first `props.name` is. */
  index: number;
}

/**
 * How much text a file places from a component's values, in bytes: each value's size, each time
 * the file names it. A component's tag can pass a value on to another component, written several
 * times inside backticks, so values could otherwise grow many times over with each component they
 * pass through, from a few lines of the site's files. It is counted as written, whether a `<show>`
 * hides it or not, and before the values are placed, so it can stop the build before they grow.
 */
export function placedText(written: string, values: Props): { bytes: number; most?: MostPlaced } {
  const counts = new Map<string, { times: number; index: number }>();
  for (const match of written.matchAll(PROP_NAME)) {
    const name = match[1] ?? '';
    if (!Object.hasOwn(values, name)) continue;
    const count = counts.get(name);
    if (count) count.times++;
    else counts.set(name, { times: 1, index: match.index });
  }
  let bytes = 0;
  let most: MostPlaced | undefined;
  for (const [name, { times, index }] of counts) {
    const value = values[name];
    const size = typeof value === 'string' ? Buffer.byteLength(value) : value === undefined || value === null ? 0 : typeof value === 'object' ? JSON.stringify(value).length : String(value).length;
    bytes += size * times;
    if (size * times > (most ? most.size * most.times : 0)) most = { name, size, times, index };
  }
  return most ? { bytes, most } : { bytes };
}

export interface FormContext {
  targets: LinkTargets;
  noteLink: (url: string, resolved: ResolvedLink | undefined, where: string) => void;
  /** Reads Markdown, with math when the site has it. */
  parse: (markdown: string) => MdNode;
}

/** `{props.name}` as a link's whole address, which is read from the file its value is written in. */
const WHOLE_PROP = /^\{props\.([A-Za-z_$][\w$]*)\}$/;
const CHILDREN = '{props.children}';

/**
 * What the Markdown copy shows for one use of a component with a Markdown form: the form, with
 * `{props.name}` in its words, code and addresses taken by the values the tag gives, and
 * `{props.children}` by what the tag holds (`held`, the same nodes the page shows, whose copy is
 * written with the page's), or in code, by its words. Its links take the copy's form, read from the form's file, or for an
 * address that is all one value, from the file the value is written in. For a component inside a
 * sentence, its words.
 */
export function markdownForm(use: ComponentValues, held: MdNode[], context: FormContext): MdNode[] {
  const { component } = use;
  const form = component.markdown;
  if (!form) return [];
  const tree = context.parse(form.body);
  const tag = `<${component.name}>`;
  const place = (node: MdNode) => `${form.file}:${(node.position?.start.line ?? 1) + form.bodyLine - 1} (${use.trail})`;
  const fail = (node: MdNode, message: string): never => {
    throw new Error(`${place(node)}: ${message}`);
  };
  const valueText = (name: string, node: MdNode): string => {
    // In code, and the like, what the tag holds is its words.
    if (name === 'children') return held.map((child) => mdText(child)).join(' ');
    if (!Object.hasOwn(component.attributes, name)) {
      fail(node, `{props.${name}} asks for "${name}", but ${tag} has no such attribute. ${component.file} lists its attributes.`);
    }
    const value = use.values[name];
    if (value === undefined || value === null) return '';
    if (typeof value === 'object') fail(node, `{props.${name}} writes "${name}" as text, but it is ${Array.isArray(value) ? 'a list' : 'an object'}.`);
    return String(value);
  };
  const fill = (written: string, node: MdNode, escape = false) =>
    written.replace(PROP_IN_TEXT, (_whole, name: string) => (escape ? esc(valueText(name, node)) : valueText(name, node)));

  let placed = 0;
  const holdsHere = (node: MdNode) => {
    if (++placed > 1) fail(node, `${CHILDREN} is here a second time. What ${tag} holds can be placed once.`);
    return held;
  };
  const visit = (parent: MdNode) => {
    parent.children = (parent.children ?? []).flatMap((node): MdNode[] => {
      // `{props.children}` on a line of its own: what the tag holds, as blocks.
      if (!component.inline && node.type === 'paragraph' && node.children?.length === 1 && node.children[0]?.type === 'text' && node.children[0].value?.trim() === CHILDREN) {
        return holdsHere(node);
      }
      if (node.type === 'text' && node.value?.includes(CHILDREN)) {
        if (!component.inline) fail(node, `${CHILDREN} has to be on a line of its own, since what ${tag} holds is blocks, such as paragraphs and lists.`);
        const parts = node.value.split(CHILDREN);
        return parts.flatMap((part, i) => [...(i > 0 ? holdsHere(node) : []), ...(part ? [{ ...node, value: fill(part, node) }] : [])]);
      }
      if (node.type === 'text' || node.type === 'inlineCode' || node.type === 'code') node.value = fill(node.value ?? '', node);
      if (node.type === 'html') {
        const where = place(node);
        node.value = rewriteHtmlLinks(fill(node.value ?? '', node, true), form.file, context.targets, 'markdown', (url, resolved) => context.noteLink(url, resolved, where));
      }
      if (node.alt) node.alt = fill(node.alt, node);
      if (node.title) node.title = fill(node.title, node);
      if ((node.type === 'link' || node.type === 'image' || node.type === 'definition') && node.url) {
        const whole = WHOLE_PROP.exec(node.url)?.[1];
        const url = fill(node.url, node);
        const from = (whole !== undefined ? use.origins[whole] : undefined) ?? form.file;
        const resolved = resolveLink(url, from, context.targets);
        context.noteLink(url, resolved, place(node));
        node.url = resolved?.refused ? url : (resolved?.markdown ?? url);
        if (resolved?.refused) node.data = { ...node.data, refused: true };
      }
      visit(node);
      return [node];
    });
  };
  visit(tree);

  const blocks = tree.children ?? [];
  if (!component.inline) return blocks;
  const [first, second] = blocks;
  if (second || (first && first.type !== 'paragraph')) {
    fail(second ?? (first as MdNode), `${tag} sits inside a sentence ("inline: true"), so its Markdown form is words, with no blank lines, lists or headings.`);
  }
  return first?.children ?? [];
}
