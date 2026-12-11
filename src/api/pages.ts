import { API_SETTING_NAMES, API_SETTINGS, CONFIG_FILE, type ApiEntry, type ApiSettingName, type ApiSettings } from '../config.ts';
import type { Languages } from '../content/i18n.ts';
import { addressKey, DEFAULT_LANGUAGE, pathOfFile, sameFolder, type Content, type GeneratedPage, type Page } from '../content/load.ts';
import { inFolder, withPrefix, type VersionPlace, type Versions } from '../content/versions.ts';
import { encodePath } from '../util.ts';
import type { ApiFiles } from './files.ts';
import type { ApiReader, ReaderLinks, ReaderPage, ReaderSite } from './reader.ts';
import { API_READERS } from './readers.ts';

/*
 * The pages of every API setting (`openapi` and the rest), made in memory at build time, so
 * nothing goes stale when an API file changes: the pages a reader makes from each entry's file, in
 * the entry's folder, and the folder's own page unless the folder has an `index.md` or
 * `index.mdx`. They join the content's pages before the sidebar is built, so they are in the
 * sidebar (where a `_meta.json` in the folder still orders and labels them), search, `llms.txt`,
 * `pages.json`, the MCP server and the link check, like pages written by hand, each with its
 * Markdown copy. Each reader only reads its files and says which pages they make (see reader.ts).
 */

/**
 * What the edit link of each page made here opens, when its reader says (see `ReaderPage.edit`),
 * by the page's `generated`, which a copy of the page in another language shares.
 */
const edits = new WeakMap<GeneratedPage, string | null>();

/**
 * What a page's edit link opens, when it was made from an API file by a reader that says: a file
 * by its path from the top of the repository, or `null` for none. For any other page, nothing,
 * and the link opens the page's file, or the file it was made from.
 */
export function apiEditFile(page: Page): string | null | undefined {
  return page.generated && edits.get(page.generated);
}

/**
 * Makes the pages of every API setting's entries in `content`'s version (all of them, without
 * versions), and adds them to `content.pages`, in the order of `API_SETTINGS`. Stops the build
 * with an error naming both when a page would get the address of another page, written or made,
 * and when a setting has entries but no reader yet. `settings` may also hold the site's settings a
 * reader needs, such as `github` (see `ReaderSite`).
 */
export function addApiPages(content: Content, settings: ApiSettings & ReaderSite, versions: Versions | undefined, apis: ApiFiles): void {
  const site: ReaderSite = settings.github ? { github: settings.github } : {};
  const readers = new Map<ApiSettingName, ApiReader>();
  for (const name of API_SETTING_NAMES) {
    if (settings[name].length === 0) continue;
    const reader = API_READERS[name] as ApiReader | undefined;
    if (!reader) {
      throw new Error(
        `${CONFIG_FILE}: "${name}" makes pages from ${API_SETTINGS[name].kind} files, which plainnib can't do yet. Take "${name}" out of ${CONFIG_FILE} for now.`,
      );
    }
    readers.set(name, reader);
  }

  /** Which page has each address, compared as a Mac or Windows disk compares folder names. */
  const taken = new Map<string, Page>(content.pages.map((page) => [addressKey(page.path), page]));
  /** The setting and entry each page made here comes from. */
  const settingOf = new Map<Page, ApiSettingName>();
  const entryOf = new Map<Page, ApiEntry>();
  /** Folders whose order plainnib set, because they have no `_meta.json`. */
  const ordered = new Set<string>();
  const claim = (page: Page, name: ApiSettingName, entry: ApiEntry) => {
    content.i18n?.checkPage(page);
    const earlier = taken.get(addressKey(page.path));
    if (earlier) {
      const where =
        earlier.path === page.path ? `would both be the page at /${page.path}` : `would be the pages at /${earlier.path} and /${page.path}, ${sameFolder}`;
      // Two pages of one entry: something in its file is named twice, or two names make one address.
      if (entryOf.get(earlier) === entry && earlier.generated && page.generated) {
        throw new Error(`${earlier.generated.what} and ${page.generated.what} ${where}. ${renameIn(page.generated.from, madeFor(earlier), madeFor(page))}`);
      }
      const other = settingOf.get(earlier);
      const hint = !earlier.generated
        ? `Rename or move the file, or put the API pages in another folder with "folder" in the ${name} setting.`
        : other === undefined || other === name
          ? `Give each ${name} entry a folder of its own, or rename one of the two.`
          : `Give the ${other} entry and the ${name} entry folders of their own.`;
      throw new Error(`${describe(earlier)} and ${describe(page)} ${where}. ${hint}`);
    }
    taken.set(addressKey(page.path), page);
    settingOf.set(page, name);
    entryOf.set(page, entry);
  };

  for (const [name, reader] of readers) {
    const all: ApiEntry[] = settings[name];
    const entries = versions ? apiEntriesIn(all, name, versions, content.version as VersionPlace) : all;
    for (const entry of entries) addEntryPages(content, name, entry, reader, apis, site, claim, ordered);
  }
  // The files a reader keeps out of the site, under any name the content folder has for them.
  apis.leaveOutHidden(content);
}

/** Makes the pages of one entry. */
function addEntryPages(
  content: Content,
  name: ApiSettingName,
  entry: ApiEntry,
  reader: ApiReader,
  apis: ApiFiles,
  site: ReaderSite,
  claim: (page: Page, name: ApiSettingName, entry: ApiEntry) => void,
  ordered: Set<string>,
): void {
  const languages = content.i18n;
  const version = content.version;
  // With a folder per language, API pages are made in the default language's, and shown untranslated in the others.
  const main = languages?.default;
  const inner = innerOf(version, entry.folder);
  if (languages?.parser === 'dir' && inner !== main && !inner.startsWith(`${main}/`)) {
    throw new Error(
      `${CONFIG_FILE}: the "${name}" entry for ${entry.file} makes its pages in ${entry.folder}, outside the "${inFolder(version?.folder, main ?? '')}" folder. ` +
        `With "parser": "dir" in the "i18n" setting, API pages go in the default language's folder, such as "${inFolder(version?.folder, `${main}/${inner}`)}".`,
    );
  }
  const made = reader.pages(entry, apis, site);
  if (made.hideFile) apis.hide(made.from);
  const folder = tidyFolder(entry.folder);
  // A site made from one API file has its pages at the top, in the folder `''` (see site.ts).
  const within = (path: string) => (folder ? `${folder}/${path}` : path);
  const fileOf = (slug: string) => within(`${slug === '' ? 'index' : slug}.md`);

  const indexFile = fileOf('');
  const indexPath = withPrefix(version?.prefix, pathOfFile(baseFileOf(languages, version, indexFile)));
  const written = content.pages.find(
    (page) => !page.generated && page.language === (main ?? DEFAULT_LANGUAGE) && page.basePath === indexPath && /(^|\/)index\.mdx?$/i.test(page.baseFile),
  );
  const links: ReaderLinks = {
    to: (slug, anchor) => encodePath(`/${slug === '' && written ? written.file : fileOf(slug)}`) + (anchor ? `#${encodeURIComponent(anchor)}` : ''),
  };
  const page = (file: string, spec: Omit<ReaderPage, 'slug'>) => {
    const generated: GeneratedPage = { from: made.from, what: spec.what, expand: (context) => spec.blocks(context, links) };
    if (spec.edit !== undefined) edits.set(generated, spec.edit);
    return generatedPage(languages, version, file, spec.title, spec.description, generated);
  };
  const pages = made.pages.map((spec) => page(fileOf(spec.slug), spec));
  if (!written && made.overview) pages.unshift(page(indexFile, made.overview));

  for (const each of pages) claim(each, name, entry);
  content.pages.push(...pages);
  // In the reader's order, unless the folder has a _meta.json of its own; pages written in the folder come after.
  const orders = new Map<string, Set<string>>([['', new Set()]]);
  for (const spec of made.pages) {
    const parts = spec.slug.split('/');
    parts.forEach((part, i) => {
      const at = parts.slice(0, i).join('/');
      const names = orders.get(at) ?? new Set<string>();
      orders.set(at, names.add(part));
    });
  }
  for (const [at, names] of orders) {
    const metaFolder = baseFileOf(languages, version, at ? within(at) : folder);
    const meta = content.metas.get(metaFolder);
    if (!meta) {
      const title = at ? made.folders?.[at] : undefined;
      content.metas.set(metaFolder, { ...(title === undefined ? {} : { title }), pages: [...names, '...'] });
      ordered.add(metaFolder);
    } else if (ordered.has(metaFolder) && meta.pages) {
      meta.pages.splice(meta.pages.length - 1, 0, ...names);
    }
  }
}

/**
 * The entries of an API setting whose pages are in a version: those whose file is in the
 * version's folder, and for the current docs, those whose file is in no version's. Each makes its
 * pages in that same version, so an entry whose `folder` is in another stops the build. The build
 * and `plainnib version` both choose with this.
 */
export function apiEntriesIn<Entry extends ApiEntry>(entries: Entry[], name: ApiSettingName, versions: Versions, place: VersionPlace): Entry[] {
  const folders = versions.local.map((version) => versions.place(version.name).folder).filter((folder) => folder !== '');
  const inside = (path: string, folder: string) => path === folder || path.startsWith(`${folder}/`);
  const versionOf = (path: string) => folders.find((folder) => inside(path, folder)) ?? '';
  return entries.filter((entry) => {
    if (versionOf(entry.file) !== place.folder) return false;
    if (versionOf(entry.folder) !== place.folder) {
      const rules = API_SETTINGS[name];
      const where = place.folder ? `in ${place.folder}/, the version "${place.name}"` : 'in the current docs, outside the versions\' folders';
      const example = inFolder(place.folder, rules.folder);
      const article = rules.article === 'an' ? 'An' : 'A';
      throw new Error(
        `${CONFIG_FILE}: the "${name}" entry for ${entry.file} makes its pages in ${entry.folder}, but its file is ${where}. ` +
          `${article} ${rules.kind} file's pages are made in its own version, so write a folder there, such as "${example}".`,
      );
    }
    return true;
  });
}

/** A folder from the settings, without empty parts or `.`, and without slashes at either end. */
function tidyFolder(folder: string): string {
  return folder.replaceAll('\\', '/').split('/').filter((part) => part !== '' && part !== '.').join('/');
}

/** A file or folder inside a version's folder, as the version names it: `versions/1.x/api` is `api`. */
function innerOf(version: VersionPlace | undefined, file: string): string {
  if (!version?.folder) return file;
  return file === version.folder ? '' : file.slice(version.folder.length + 1);
}

/**
 * A file or folder as the default language names it: without the default language's folder, with
 * a folder per language, and without its version's folder.
 */
function baseFileOf(languages: Languages | undefined, version: VersionPlace | undefined, file: string): string {
  const inner = innerOf(version, file);
  if (languages?.parser !== 'dir') return inner;
  return inner === languages.default ? '' : inner.slice(languages.default.length + 1);
}

/** A page made in memory, in the default language. */
function generatedPage(
  languages: Languages | undefined,
  version: VersionPlace | undefined,
  file: string,
  title: string,
  description: string,
  generated: NonNullable<Page['generated']>,
): Page {
  const baseFile = baseFileOf(languages, version, file);
  const path = withPrefix(version?.prefix, pathOfFile(baseFile));
  const language = languages?.default ?? DEFAULT_LANGUAGE;
  const page: Page = { file, path, language, basePath: path, baseFile, title, description, layout: 'docs', actions: [], format: 'mdx', body: '', bodyLine: 1, generated };
  if (version) page.version = version.name;
  return page;
}

function describe(page: Page): string {
  return page.generated ? `${page.generated.what} (made from ${page.generated.from})` : page.file;
}

/**
 * What in its file a page made from an API file is for, from what the reader says the page is:
 * `the tag "Orders"` for `the API page for the tag "Orders"`. None for a page made for the whole
 * file, such as its overview, which has nothing to rename.
 */
function madeFor(page: Page): string | undefined {
  return /\bpage for (.+)$/.exec(page.generated?.what ?? '')?.[1];
}

/** What to rename in `file` so that two of its pages, made for `a` and `b`, get addresses of their own. */
function renameIn(file: string, a: string | undefined, b: string | undefined): string {
  if (a !== undefined && a === b) return `Both are made from ${file}, which has ${a} twice: rename one of them.`;
  const names = [a, b].filter((name) => name !== undefined);
  const which = names.length === 0 ? 'one of the two' : names.join(' or ');
  return `Both are made from ${file}: rename ${which} there.`;
}
