import { VERSIONS_FOLDER, type VersionSetting } from '../config.ts';
import type { Languages } from './i18n.ts';
import { isGroupFolder, PAGE_FILE, type Page } from './load.ts';

/*
 * The docs' versions, from the `versions` setting. The first entry is the current docs, the
 * content folder's own pages; each other one is a copy in `versions/<name>/`, holding a whole
 * content tree of its own, or a version hosted elsewhere, which is only in the menu. Each version
 * built here is a site within the site, with its own sidebar, home page and links. The default
 * version's addresses have no prefix; the others start with their name, after the language's code
 * when there is one: `/1.x/guides/install/`, `/vi/1.x/guides/install/`.
 */

/** Where a version built here is read from, and where its pages go. */
export interface VersionPlace {
  name: string;
  /** Its folder, relative to the content folder: `''` for the current docs, `versions/1.x` for a copy. */
  folder: string;
  /** What its pages' addresses start with, after the language: `''` for the default version, else its name. */
  prefix: string;
}

/** The versions, and the addresses and folders of those built here. */
export class Versions {
  /** Every version, in the setting's order: newest first. */
  readonly all: VersionSetting[];
  /** The default version, whose pages' addresses have no prefix. */
  readonly default: VersionSetting;
  /** The versions built here, the default first, then the others in the setting's order. */
  readonly local: VersionSetting[];
  readonly #languages: Languages | undefined;
  readonly #byName: Map<string, VersionSetting>;
  /** The names of the versions built here that start their addresses, without capitals, as a Mac or Windows disk compares them. */
  readonly #prefixes: Set<string>;

  constructor(setting: VersionSetting[], languages?: Languages) {
    this.all = setting;
    this.default = setting.find((version) => version.default) ?? (setting[0] as VersionSetting);
    this.local = [this.default, ...setting.filter((version) => version !== this.default && version.url === undefined)];
    this.#languages = languages;
    this.#byName = new Map(setting.map((version) => [version.name, version]));
    this.#prefixes = new Set(this.local.filter((version) => version !== this.default).map((version) => version.name.toLowerCase()));
  }

  /** A version by its name. */
  get(name: string | undefined): VersionSetting | undefined {
    return name === undefined ? undefined : this.#byName.get(name);
  }

  /** Where a version built here is read from, and what its addresses start with. */
  place(name: string): VersionPlace {
    const first = this.all[0]?.name;
    return { name, folder: name === first ? '' : `${VERSIONS_FOLDER}/${name}`, prefix: name === this.default.name ? '' : name };
  }

  /** The notice on a version's pages: set by `banner`, or else by its place before or after the default version. */
  notice(name: string): 'unreleased' | 'unmaintained' | undefined {
    const version = this.get(name);
    if (!version || version.url !== undefined) return undefined;
    if (version.banner) return version.banner === 'none' ? undefined : version.banner;
    const place = this.all.indexOf(version);
    const main = this.all.indexOf(this.default);
    return place < main ? 'unreleased' : place > main ? 'unmaintained' : undefined;
  }

  /**
   * An address in a version, written from the version's top as if it were a site of its own:
   * `guides/install` in 1.x is `1.x/guides/install`, and `vi/guides/install` is `vi/1.x/guides/install`,
   * since the language comes first. An address that goes elsewhere stays as it is (see `outside`).
   */
  address(name: string, path: string): string {
    const prefix = this.place(name).prefix;
    if (prefix === '' || this.outside(path)) return path;
    const code = this.#codeAt(path);
    if (code === undefined) return path ? `${prefix}/${path}` : prefix;
    const rest = path.slice(code.length + 1);
    return rest ? `${code}/${prefix}/${rest}` : `${code}/${prefix}`;
  }

  /**
   * Whether a path written from a version's top goes outside the version, and so is read from the
   * site's top as it is: to plainnib's own files; to a file by its path in the content folder,
   * such as `versions/2.0/api/orders.md`, as API pages link theirs; or to another version's pages,
   * after the language's code if it has one.
   */
  outside(path: string): boolean {
    const code = this.#codeAt(path);
    const first = ((code === undefined ? path : path.slice(code.length + 1)).split('/')[0] ?? '').toLowerCase();
    if (code === undefined && (first === '_plainnib' || first === VERSIONS_FOLDER)) return true;
    return this.#prefixes.has(first);
  }

  /**
   * Stops the build when a page of the default version would have an address that starts with
   * another version's name, where that version's pages are: a folder `1.x/` at the top of the docs.
   */
  checkPage(page: Page): void {
    const first = page.basePath.split('/')[0] ?? '';
    const version = this.#versionAt(first);
    if (version === undefined) return;
    const where = page.generated ? `${page.generated.what} (made from ${page.generated.from})` : page.file;
    const parts = page.baseFile.split('/').filter((part, i, all) => i === all.length - 1 || !isGroupFolder(part));
    const inFolder = parts.length > 1;
    const slugged = !inFolder && page.basePath !== parts[0]?.replace(PAGE_FILE, '');
    const fix = inFolder ? `Rename the folder "${first}", or the version` : slugged ? 'Change its "slug", or rename the version' : 'Rename the file, or the version';
    throw new Error(`${where}: its address /${page.basePath}/ would start with /${first}/, where the pages of the version "${version}" are. ${fix}.`);
  }

  /** Like `checkPage`, for a file of the default version that isn't a page, such as an image, by the path it is served at. */
  checkAsset(file: string, served: string): void {
    const first = served.split('/')[0] ?? '';
    const version = this.#versionAt(first);
    if (version === undefined) return;
    const what = served.includes('/') ? `the folder "${first}"` : 'the file';
    throw new Error(`${file}: it would be served at /${served}, among the pages of the version "${version}". Rename ${what}, or the version.`);
  }

  /** The version built here, other than the default, whose name the first part of an address is, compared without capitals. */
  #versionAt(part: string): string | undefined {
    if (!this.#prefixes.has(part.toLowerCase())) return undefined;
    return this.local.find((version) => version.name.toLowerCase() === part.toLowerCase())?.name;
  }

  /** The code of a language other than the default whose addresses the path starts with. */
  #codeAt(path: string): string | undefined {
    const first = path.split('/')[0] ?? '';
    return this.#languages?.others.find((code) => code.toLowerCase() === first.toLowerCase());
  }
}

/** A path inside a version's folder, relative to the content folder: `guides/install.md` in 1.x is `versions/1.x/guides/install.md`. */
export function inFolder(folder: string | undefined, path: string): string {
  if (!folder) return path;
  return path ? `${folder}/${path}` : folder;
}

/** An address with a version's prefix before it: `guides/install` in 1.x is `1.x/guides/install`. */
export function withPrefix(prefix: string | undefined, path: string): string {
  if (!prefix) return path;
  return path ? `${prefix}/${path}` : prefix;
}
