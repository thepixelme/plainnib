import { realpathSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { dirname, isAbsolute, join, posix, relative, resolve, sep } from 'node:path';
import {
  API_SETTING_NAMES,
  API_SETTINGS,
  CONFIG_FILE,
  loadConfig,
  type ApiSettingName,
  type AsyncApiSetting,
  type GraphQlSetting,
  type OpenApiSetting,
  type SiteConfig,
} from '../config.ts';
import { DEFAULT_LANGUAGE, type Content, type Page } from '../content/load.ts';
import type { ExpandContext } from '../markdown/expand.ts';
import { paragraph, text, type MdNode } from '../markdown/nodes.ts';
import { DataFiles, type DataFile, type Located } from '../schema/files.ts';
import { isObject } from '../schema/resolve.ts';
import { listOf } from '../theme/text.ts';
import { createSlugger } from '../util.ts';
import { list } from './blocks.ts';
import { readApiFile } from './files.ts';

/*
 * A site made from API files alone, as `plainnib build api/openapi.yaml` or `plainnib dev
 * a.yaml b.graphql` make. Each file's kind is told from what it holds, and its pages are made by
 * its reader, as an entry of the `openapi`, `asyncapi` or `graphql` setting makes them (see
 * pages.ts), so search, the llms files, `pages.json`, the Markdown copies and the MCP tools work
 * as on any site.
 *
 * Only the files named, and the files their `$ref`s reach, are read: every `$ref` must stay
 * inside the folder that holds the file it starts from, and nothing else in that folder is read
 * or copied into the site. The settings file beside the first file is read too, but the settings
 * in it that would read other files, or make pages of their own, are ignored with a warning.
 *
 * With one file, its folder's own page, the overview, is the home page, and its other pages follow
 * at the top of the site. With several, each gets a folder named after it and a tab of its own,
 * and the home page lists them.
 */

/** The API files a site is made from, as the command line names them. */
export interface ApiSiteFiles {
  /**
   * The folder they are read from: the one that holds them, or for files in several folders, the
   * nearest folder that holds them all. Messages name files relative to it.
   */
  root: string;
  /** The files, relative to `root`, with `/` separators, in the order they were named. */
  files: string[];
  /** The site's title, from `--title`. Without it, the settings file's, or else the first file's. */
  title?: string;
}

/** What a site made from API files is built from. */
export interface ApiSite {
  config: SiteConfig;
  /** Reads the files and the files their `$ref`s reach, and no other. */
  files: DataFiles;
  /** The content before the API pages are made: no pages, no other files, and the warnings about the settings file. */
  content: Content;
  /**
   * The settings file the site's settings are read from: the one beside the first file, `beside`,
   * both relative to the folder the site is read from, such as `api/plainnib.json` beside
   * `api/shop.yaml`, and whether it is there.
   */
  settings: { file: string; beside: string; found: boolean };
  /**
   * Once the API pages are made (see `addApiPages`): orders the sidebar, makes the tabs and the
   * home page that lists them, and gives the site the first file's title and description where
   * neither `--title` nor the settings file gives one.
   */
  finish(content: Content): void;
}

/** Names that look like an API file's, for telling a file that isn't there from a folder that isn't. */
export const API_FILE_NAME = /\.(?:json|ya?ml|graphql|gql)$/i;

/** A schema in GraphQL's own language, told by its name. */
const GRAPHQL_LANGUAGE = /\.(?:graphql|gql)$/i;

/** The API settings whose files a site can be made from (see `kindOf`). Any other, such as `python`, needs a content folder. */
const SITE_KINDS: readonly ApiSettingName[] = ['openapi', 'asyncapi', 'graphql'];

/**
 * The files a site is made from, given as paths, relative to the current folder or absolute: the
 * folder they are read from, and each one relative to it. A file named through a link (symlink) is
 * read where the link leads, so its $refs are found beside it. A file named twice stops the command.
 */
export function apiSiteFiles(paths: string[], title?: string): ApiSiteFiles {
  const full = paths.map((path) => {
    try {
      return realpathSync(resolve(path));
    } catch {
      // Not there: reading it says so.
      return resolve(path);
    }
  });
  const twice = full.find((path, i) => full.indexOf(path) !== i);
  if (twice !== undefined) throw new Error(`${paths[full.indexOf(twice)]} is named twice. Name each API file once.`);
  let root = dirname(full[0] ?? resolve('.'));
  for (const path of full.slice(1)) {
    while (!inFolder(root, path)) {
      const up = dirname(root);
      // On Windows, files on two drives have no folder in common.
      if (up === root) throw new Error(`${paths[0]} and ${paths[full.indexOf(path)]} have no folder in common, so they can't be read as one site.`);
      root = up;
    }
  }
  return { root, files: full.map((path) => relative(root, path).split(sep).join('/')), ...(title === undefined ? {} : { title }) };
}

/** Whether an absolute path is inside a folder, at any depth. */
function inFolder(folder: string, path: string): boolean {
  const inside = relative(folder, path);
  return inside !== '' && inside !== '..' && !inside.startsWith(`..${sep}`) && !isAbsolute(inside);
}

/**
 * Reads what a site made from API files needs before its pages are made: the settings file beside
 * the first file, each file's kind, and the folder each file's pages go in. A file that isn't an
 * OpenAPI, AsyncAPI or GraphQL file stops the build, naming it and the three kinds.
 */
export async function readApiSite(input: ApiSiteFiles): Promise<ApiSite> {
  const root = resolve(input.root);
  const files = new ApiSiteDataFiles(root, input.files);
  const first = input.files[0];
  if (first === undefined) throw new Error('Name at least one API file.');
  const beside = folderOf(first);
  const settingsFile = beside ? `${beside}/${CONFIG_FILE}` : CONFIG_FILE;
  const config = await loadConfig(join(root, ...beside.split('/')));
  const written = await writtenKeys(join(root, ...settingsFile.split('/')));
  const found = await stat(join(root, ...settingsFile.split('/'))).then((info) => info.isFile(), () => false);
  const warnings = leaveOutOtherFiles(config, settingsFile);

  const kinds = input.files.map((file) => kindOf(file, files));
  // One file's pages are the site's; several files each get a folder, named after the file.
  const slug = createSlugger();
  const folders = input.files.length === 1 ? [''] : input.files.map((file) => slug(folderName(file)));
  input.files.forEach((file, i) => {
    const folder = folders[i] ?? '';
    const kind = kinds[i];
    if (kind === 'openapi') config.openapi.push({ file, folder, per: 'tag', tryIt: true } satisfies OpenApiSetting);
    else if (kind === 'asyncapi') config.asyncapi.push({ file, folder, per: 'operation' } satisfies AsyncApiSetting);
    // A whole site documents the types too.
    else config.graphql.push({ file, folder, types: true } satisfies GraphQlSetting);
  });
  if (input.title !== undefined) config.title = input.title;

  const content: Content = { root, pages: [], assets: [], metas: new Map(), warnings };
  return {
    config,
    files,
    content,
    settings: { file: settingsFile, beside: first, found },
    finish(made) {
      const overviews = folders.map((folder) => made.pages.find((page) => page.generated && page.file === (folder ? `${folder}/index.md` : 'index.md')));
      const firstOverview = overviews[0];
      if (input.title === undefined && !written.has('title') && firstOverview) config.title = firstOverview.title;
      // With several files, the first one's description isn't the whole site's.
      if (!written.has('description') && folders.length === 1 && firstOverview) config.description = firstOverview.description;
      if (folders.length === 1) {
        // The overview is the home page, so it comes first in the sidebar.
        made.metas.get('')?.pages?.unshift('index');
        return;
      }
      for (const folder of folders) {
        const meta = made.metas.get(folder);
        if (meta) meta.root = true;
      }
      made.metas.set('', { pages: ['index', ...folders] });
      const items = input.files.map((file, i): HomeItem => {
        const overview = overviews[i];
        return { folder: folders[i] ?? '', kind: API_SETTINGS[kinds[i] ?? 'openapi'].kind, title: overview?.title ?? file, description: overview?.description ?? '' };
      });
      made.pages.unshift(homePage(config, items, first));
    },
  };
}

/** The folder a file is in, relative to the same folder, `''` at its top. */
function folderOf(file: string): string {
  const folder = posix.dirname(file);
  return folder === '.' ? '' : folder;
}

/** The keys the settings file writes, so the first file's title fills in only where the file gives none. */
async function writtenKeys(file: string): Promise<Set<string>> {
  try {
    const raw: unknown = JSON.parse(await readFile(file, 'utf8'));
    return new Set(isObject(raw) ? Object.keys(raw) : []);
  } catch {
    // loadConfig read it already, or found none.
    return new Set();
  }
}

/**
 * Takes out of the settings what a site made from API files can't have: the API settings'
 * entries, since the files named are the site's, and the settings that read other files or make
 * pages of their own. Each is named in a warning.
 */
function leaveOutOtherFiles(config: SiteConfig, settingsFile: string): string[] {
  const warnings: string[] = [];
  const quoted = (names: string[]) => listOf(names.map((name) => `"${name}"`), 'en');
  const entries = SITE_KINDS.filter((name) => config[name].length > 0);
  // The entries of a setting whose files can't be named in place of a folder need a content folder, as the settings below do.
  const ignored: string[] = API_SETTING_NAMES.filter((name) => !SITE_KINDS.includes(name) && config[name].length > 0);
  if (entries.length > 0) {
    warnings.push(
      `${settingsFile}: ${quoted(entries)} ${entries.length === 1 ? 'is' : 'are'} ignored, since this site is made from the API files named, not from the settings' entries.`,
    );
  }
  // Every API setting, including any added later, is emptied; the files named fill them in again.
  for (const name of API_SETTING_NAMES) Object.assign(config, { [name]: [] });

  const isWeb = (value: string) => /^https?:\/\//i.test(value);
  if (config.logo && !(isWeb(config.logo.light) && isWeb(config.logo.dark))) {
    delete config.logo;
    ignored.push('logo');
  }
  if (config.image !== undefined && !isWeb(config.image)) {
    delete config.image;
    ignored.push('image');
  }
  for (const key of ['styles', 'scripts', 'typeSources', 'html'] as const) {
    if (config[key].length === 0) continue;
    config[key] = [];
    ignored.push(key);
  }
  if (config.socialImages && config.socialImages.fonts.length > 0) {
    config.socialImages = { ...config.socialImages, fonts: [] };
    ignored.push('socialImages.fonts');
  }
  for (const key of ['frontmatter', 'i18n', 'versions'] as const) {
    if (config[key] === undefined) continue;
    delete config[key];
    ignored.push(key);
  }
  // A theme in a folder is a file of the site's own; a theme package is found as other packages are.
  if (/^\.\.?(?:\/|$)/.test(config.theme.name)) {
    warnings.push(
      `${settingsFile}: "theme" names the folder ${config.theme.name}, which is ignored, since a site made from API files reads no file but them; its pages use Airy. ` +
        'A theme installed as a package works, and so does "theme.accent".',
    );
    config.theme = { ...config.theme, name: 'airy' };
  }
  if (ignored.length > 0) {
    warnings.push(
      `${settingsFile}: ${quoted(ignored)} ${ignored.length === 1 ? 'is' : 'are'} ignored, since a site made from API files has only their pages, ` +
        "and reads no file but them and the files their $refs reach. Logos and pictures can still be full web addresses.",
    );
  }
  return warnings;
}

/**
 * Tells what kind of API file a file is: GraphQL's own language by its name, `.graphql` or
 * `.gql`; otherwise by what it holds: `openapi` (or `swagger`, which the OpenAPI reader refuses
 * with its own message) or `asyncapi` at its top, or an introspection result's `__schema`, at its
 * top or in `data`.
 */
function kindOf(file: string, files: DataFiles): ApiSettingName {
  if (GRAPHQL_LANGUAGE.test(file)) return 'graphql';
  const none = new Error(
    `${file} isn't an OpenAPI, AsyncAPI or GraphQL file. plainnib makes a site from an OpenAPI or AsyncAPI file in JSON or YAML, which starts with "openapi" or "asyncapi", ` +
      'from a GraphQL schema in a .graphql or .gql file, or from a GraphQL introspection result in a .json file, which holds "__schema".',
  );
  let data: unknown;
  try {
    data = readApiFile('API', file, files).data;
  } catch (error) {
    // A file that can't be parsed is said to be what it isn't, unless its name says it is JSON or YAML.
    if (!/\.(?:json|ya?ml)$/i.test(file) && /isn't valid (?:JSON|YAML)/.test((error as Error).message)) throw none;
    throw error;
  }
  if (isObject(data)) {
    if ('openapi' in data || 'swagger' in data) return 'openapi';
    if ('asyncapi' in data) return 'asyncapi';
    if ('__schema' in data || (isObject(data.data) && '__schema' in data.data)) return 'graphql';
  }
  throw none;
}

/** A folder's name from a file's: `shop-api.yaml` makes `shop-api`, and `_events.v2.json` makes `events-v2`. */
function folderName(file: string): string {
  const name = file.slice(file.lastIndexOf('/') + 1).replace(/\.[^.]*$/, '');
  return name.replace(/[._]+/g, ' ').trim() || 'api';
}

/** One API file, as the home page of a site made from several lists it. */
interface HomeItem {
  /** Its folder, which its overview is the page of. */
  folder: string;
  /** Its kind, such as `OpenAPI`. */
  kind: string;
  /** Its overview's title and one-line description. */
  title: string;
  description: string;
}

/** The home page of a site made from several API files: the site's title and description, and a link to each file's overview. */
function homePage(config: SiteConfig, items: HomeItem[], from: string): Page {
  const expand = (context: ExpandContext): MdNode[] => [
    list(
      items.map((item) => {
        const link: MdNode = { type: 'link', url: `/${item.folder}/index.md`, position: context.position, children: [text(item.title)] };
        const words = [link, text(` (${item.kind})${item.description ? `: ${item.description}` : ''}`)];
        return [paragraph(words)];
      }),
    ),
  ];
  return {
    file: 'index.md',
    path: '',
    language: DEFAULT_LANGUAGE,
    basePath: '',
    baseFile: 'index.md',
    title: config.title,
    description: config.description,
    layout: 'home',
    actions: [],
    format: 'mdx',
    body: '',
    bodyLine: 1,
    generated: { from, what: 'the home page, which lists the API files', expand },
  };
}

/**
 * Whether files are those of a site made from API files, which are named on the command line
 * rather than in the settings, for messages that would otherwise name a settings entry.
 */
export function namedOnCommandLine(files: DataFiles): boolean {
  return files instanceof ApiSiteDataFiles;
}

/** A file named on the command line, and its folder, relative to the folder the site is read from. */
interface Named {
  file: string;
  folder: string;
}

/**
 * The files of a site made from API files: only the files named, and the files their `$ref`s
 * reach. Each `$ref` must stay inside the folder that holds the file named that it started from,
 * at every step, whether it leaves through `..` or a link (symlink): a file reached through a
 * `$ref` keeps the folder of the file named that it was reached from, so naming a second file in
 * a folder above the first doesn't let the first one's `$ref`s reach further. A file reached from
 * two files named keeps both folders, and its `$ref`s must stay inside each. The rules of
 * `DataFiles` hold as well.
 */
class ApiSiteDataFiles extends DataFiles {
  readonly #named: Named[];
  /** Each folder of a file named, after following links, by the folder. */
  readonly #realFolders = new Map<string, string | undefined>();
  /** Each file's path after following links, by its path relative to the folder the site is read from. */
  readonly #realFiles = new Map<string, string | undefined>();
  /** The paths each file's `$ref`s name, without their `#…` part. */
  readonly #refPaths = new Map<string, string[]>();
  /**
   * The folders each file the files named reach is kept inside: for a file named, its own folder,
   * and for every file, the folder of each file named whose `$ref`s reach it. Found once, the
   * first time a file other than the settings file is read or followed from (see `#bounds`).
   */
  #reached: Map<string, string[]> | undefined;

  constructor(root: string, files: string[]) {
    super(root);
    this.#named = files.map((file) => ({ file, folder: folderOf(file) }));
  }

  override locate(path: string, fromFile: string): Located {
    const located = super.locate(path, fromFile);
    // The files named are read as the settings name a file, and nothing else is read that way.
    if (fromFile === CONFIG_FILE) {
      if ('file' in located && !this.#named.some((named) => named.file === located.file)) {
        return { problem: 'isn\'t one of the API files named, and a site made from API files reads no other' };
      }
      return located;
    }
    const folders = this.#bounds(fromFile);
    const target = 'file' in located ? located.file : plainPath(path, fromFile);
    if (target === undefined) return located;
    const outside = folders.find((folder) => !isWithin(target, folder));
    if (outside !== undefined) {
      return { problem: `points outside the folder that holds ${this.#namedIn(outside)}, and a site made from API files reads nothing outside it` };
    }
    const leaves = 'file' in located ? this.#leavesThrough(located.file, folders) : undefined;
    if (leaves !== undefined) return { problem: `points to ${target}, which is a link to a file outside the folder that holds ${this.#namedIn(leaves)}` };
    return located;
  }

  override read(file: string): DataFile {
    this.#checkLinks(file);
    return super.read(file);
  }

  override readText(file: string, maxBytes: number): string {
    this.#checkLinks(file);
    return super.readText(file, maxBytes);
  }

  override readStart(file: string, maxBytes: number): { bytes: Uint8Array; whole: boolean } {
    this.#checkLinks(file);
    return super.readStart(file, maxBytes);
  }

  /**
   * The folders a file, and so each `$ref` in it, must stay inside: those of the files named that
   * reach it. A file none of them reaches, such as a page's own file, must stay inside the folder
   * of every file named that holds it, which is the deepest of them.
   */
  #bounds(file: string): string[] {
    return this.#reach().get(file) ?? this.#named.filter((named) => isWithin(file, named.folder)).map((named) => named.folder);
  }

  /**
   * Follows the `$ref`s of each file named, file to file, as far as they stay inside its folder,
   * and notes, for every file reached, the folder of each file named that reaches it. Every `$ref`
   * found in a file counts, wherever it is, so a page can follow none that this didn't, and the
   * folders don't depend on the order the pages are made in.
   */
  #reach(): Map<string, string[]> {
    if (this.#reached) return this.#reached;
    const reached = new Map<string, Set<string>>();
    for (const named of this.#named) {
      const left = [named.file];
      const seen = new Set(left);
      while (left.length > 0) {
        const file = left.pop() as string;
        const folders = reached.get(file) ?? new Set<string>();
        reached.set(file, folders.add(named.folder));
        for (const path of this.#refsIn(file)) {
          const located = super.locate(path, file);
          if (!('file' in located) || seen.has(located.file) || !isWithin(located.file, named.folder)) continue;
          if (this.#leavesThrough(located.file, [named.folder]) !== undefined) continue;
          seen.add(located.file);
          left.push(located.file);
        }
      }
    }
    this.#reached = new Map([...reached].map(([file, folders]) => [file, [...folders]]));
    return this.#reached;
  }

  /** The paths of the other files a file's `$ref`s name, each once. A file that can't be read names none. */
  #refsIn(file: string): string[] {
    let paths = this.#refPaths.get(file);
    if (paths) return paths;
    const found = new Set<string>();
    let data: unknown;
    try {
      // A schema in GraphQL's own language has no $refs.
      if (!GRAPHQL_LANGUAGE.test(file)) data = super.read(file).data;
    } catch {
      // Reading it for a page says why it can't be read.
    }
    // Its own list of what is left to look at, so a file of any depth can be searched.
    const seen = new Set<object>();
    const left: unknown[] = [data];
    while (left.length > 0) {
      const value = left.pop();
      if (typeof value !== 'object' || value === null || seen.has(value)) continue;
      seen.add(value);
      const ref = isObject(value) ? value.$ref : undefined;
      if (typeof ref === 'string') {
        const hash = ref.indexOf('#');
        const path = hash === -1 ? ref : ref.slice(0, hash);
        if (path !== '') found.add(path);
      }
      for (const inner of Object.values(value)) left.push(inner);
    }
    paths = [...found];
    this.#refPaths.set(file, paths);
    return paths;
  }

  /**
   * Stops a link (symlink) from leading out of the folders a file must stay inside. Throws an
   * error worded to follow the path, as `DataFiles` does; a file that isn't there is left for
   * `DataFiles` to say so.
   */
  #checkLinks(file: string): void {
    const leaves = this.#leavesThrough(file, this.#bounds(file));
    if (leaves !== undefined) throw new Error(`points to ${file}, which is a link to a file outside the folder that holds ${this.#namedIn(leaves)}`);
  }

  /** The first of `folders` that a file, after following links, is outside of. Nothing for a file that isn't there. */
  #leavesThrough(file: string, folders: string[]): string | undefined {
    const real = this.#realFile(file);
    if (real === undefined) return undefined;
    return folders.find((folder) => {
      const top = this.#realFolder(folder);
      return top === undefined || !(real === top || inFolder(top, real));
    });
  }

  /** The first file named in a folder, for messages. */
  #namedIn(folder: string): string {
    return this.#named.find((named) => named.folder === folder)?.file ?? folder;
  }

  #realFile(file: string): string | undefined {
    if (!this.#realFiles.has(file)) {
      let real: string | undefined;
      try {
        real = realpathSync(join(this.root, ...file.split('/')));
      } catch {
        real = undefined;
      }
      this.#realFiles.set(file, real);
    }
    return this.#realFiles.get(file);
  }

  #realFolder(folder: string): string | undefined {
    if (!this.#realFolders.has(folder)) {
      let real: string | undefined;
      try {
        real = realpathSync(join(this.root, ...folder.split('/')));
      } catch {
        real = undefined;
      }
      this.#realFolders.set(folder, real);
    }
    return this.#realFolders.get(folder);
  }
}

/** Whether a path, relative to the folder the site is read from, is inside a folder relative to it, `''` being its top. */
function isWithin(path: string, folder: string): boolean {
  if (path === '..' || path.startsWith('../')) return false;
  return folder === '' || path.startsWith(`${folder}/`);
}

/**
 * Where a relative path written in a file points, made plain as `DataFiles.locate` makes it, for
 * telling where a path that `DataFiles` refuses would have gone. Nothing for a web address or an
 * absolute path, which `DataFiles` refuses with words of its own.
 */
function plainPath(path: string, fromFile: string): string | undefined {
  if (/^[a-z][a-z\d+.-]*:/i.test(path) || path.startsWith('//')) return undefined;
  let decoded = path;
  try {
    decoded = decodeURIComponent(path);
  } catch {
    // As written.
  }
  decoded = decoded.replaceAll('\\', '/');
  if (decoded.startsWith('/') || isAbsolute(decoded)) return undefined;
  return posix.normalize(posix.join(folderOf(fromFile), decoded));
}
