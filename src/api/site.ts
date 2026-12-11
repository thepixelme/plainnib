import { realpathSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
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
  const entries = API_SETTING_NAMES.filter((name) => config[name].length > 0);
  if (entries.length > 0) {
    warnings.push(
      `${settingsFile}: ${quoted(entries)} ${entries.length === 1 ? 'is' : 'are'} ignored, since this site is made from the API files named, not from the settings' entries.`,
    );
  }
  // Every API setting, including any added later, is emptied; the files named fill them in again.
  for (const name of API_SETTING_NAMES) Object.assign(config, { [name]: [] });

  const ignored: string[] = [];
  const isWeb = (value: string) => /^https?:\/\//i.test(value);
  if (config.logo && !(isWeb(config.logo.light) && isWeb(config.logo.dark))) {
    delete config.logo;
    ignored.push('logo');
  }
  if (config.image !== undefined && !isWeb(config.image)) {
    delete config.image;
    ignored.push('image');
  }
  for (const key of ['styles', 'scripts', 'typeSources'] as const) {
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

/** A file named on the command line, and its folder, relative to the folder the site is read from. */
interface Named {
  file: string;
  folder: string;
}

/**
 * The files of a site made from API files: only the files named, and the files their `$ref`s
 * reach, each of which must be inside the folder that holds the file it is reached from, whether
 * through `..` or a link (symlink). The rules of `DataFiles` hold as well.
 */
class ApiSiteDataFiles extends DataFiles {
  readonly #named: Named[];
  /** Each folder of a file named, after following links, by the folder. */
  readonly #realFolders = new Map<string, string | undefined>();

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
    const owners = this.#ownersOf(fromFile);
    const target = 'file' in located ? located.file : plainPath(path, fromFile);
    if (owners.length > 0 && target !== undefined && !owners.some((owner) => isWithin(target, owner.folder))) {
      return { problem: `points outside the folder that holds ${owners[0]?.file}, and a site made from API files reads nothing outside it` };
    }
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

  /** The files named whose folder holds a file. */
  #ownersOf(file: string): Named[] {
    return this.#named.filter((named) => isWithin(file, named.folder));
  }

  /**
   * Stops a link (symlink) from leading out of the folder of the files named that holds a file.
   * Throws an error worded to follow the path, as `DataFiles` does; a file that isn't there is
   * left for `DataFiles` to say so.
   */
  #checkLinks(file: string): void {
    const owners = this.#ownersOf(file);
    if (owners.length === 0) return;
    let real: string;
    try {
      real = realpathSync(join(this.root, ...file.split('/')));
    } catch {
      return;
    }
    const inside = owners.some((owner) => {
      const folder = this.#realFolder(owner.folder);
      return folder !== undefined && (real === folder || inFolder(folder, real));
    });
    if (!inside) throw new Error(`points to ${file}, which is a link to a file outside the folder that holds ${owners[0]?.file}`);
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
