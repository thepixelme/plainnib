import type { I18nSetting } from '../config.ts';
import { addressKey, isGroupFolder, META_FILE, PAGE_FILE, type Content, type Page } from './load.ts';
import { inFolder } from './versions.ts';

/*
 * Translated content, from the `i18n` setting. With `"parser": "dot"`, a translation sits beside its
 * page, `install.vi.md` beside `install.md`, and `_meta.vi.json` beside `_meta.json`. With `"dir"`,
 * each language has a top-level folder, `en/install.md` and `vi/install.md`, holding its own
 * `_meta.json` files. The default language's addresses have no prefix; the others start with their
 * code, `/vi/install/`. A page not yet translated into a language is shown there anyway, as a copy
 * of the default language's page.
 */

/** Which language each file is in, and the addresses each language's pages get. */
export class Languages {
  readonly setting: I18nSetting;
  /** The default language's code. */
  readonly default: string;
  /** Every language's code, the default first, then the others in the setting's order. */
  readonly all: string[];
  /** The languages other than the default, in the setting's order. */
  readonly others: string[];
  readonly parser: 'dot' | 'dir';
  readonly #codes: Set<string>;
  /** Codes without capitals, for addresses, which a Mac or Windows disk compares that way. */
  readonly #lower: Map<string, string>;

  constructor(setting: I18nSetting) {
    this.setting = setting;
    this.default = setting.defaultLanguage;
    this.others = setting.languages.filter((code) => code !== setting.defaultLanguage);
    this.all = [this.default, ...this.others];
    this.parser = setting.parser;
    this.#codes = new Set(setting.languages);
    this.#lower = new Map(setting.languages.map((code) => [code.toLowerCase(), code]));
  }

  /** A language's name, as `languageName` gives it. */
  name(code: string): string {
    return languageName(this.setting, code);
  }

  /** A page's address in a language: the default language's has no prefix, the others start with their code. */
  address(language: string, basePath: string): string {
    if (language === this.default) return basePath;
    return basePath ? `${language}/${basePath}` : language;
  }

  /**
   * The language a page's file is in, and the file as the default language names it:
   * `guides/install.vi.md` or `vi/guides/install.md` → `vi` and `guides/install.md`. With
   * `"parser": "dir"`, nothing for a file outside the language folders.
   */
  pageFile(file: string): { language: string; baseFile: string } | undefined {
    if (this.parser === 'dir') {
      const slash = file.indexOf('/');
      const top = slash === -1 ? '' : file.slice(0, slash);
      return this.#codes.has(top) ? { language: top, baseFile: file.slice(slash + 1) } : undefined;
    }
    const extension = PAGE_FILE.exec(file)?.[0] ?? '';
    const stem = file.slice(0, file.length - extension.length);
    const dot = stem.lastIndexOf('.');
    const code = stem.slice(dot + 1);
    // A suffix that isn't a language's code is part of the name: `notes.v2.md` is the page `notes.v2`.
    if (dot === -1 || stem.slice(stem.lastIndexOf('/') + 1, dot) === '' || !this.#codes.has(code)) {
      return { language: this.default, baseFile: file };
    }
    return { language: code, baseFile: stem.slice(0, dot) + extension };
  }

  /**
   * Reads a `_meta` file's name: the language it is for, and its folder as the default language
   * names it. Nothing when the file isn't one, such as `_meta.fr.json` when `fr` isn't a language.
   * With `"parser": "dir"`, `language` is unset for a `_meta.json` outside the language folders.
   */
  metaFile(file: string): { language?: string; folder: string } | undefined {
    const slash = file.lastIndexOf('/');
    const folder = slash === -1 ? '' : file.slice(0, slash);
    const name = file.slice(slash + 1);
    if (this.parser === 'dir') {
      if (name !== META_FILE) return undefined;
      const top = folder.split('/')[0] ?? '';
      if (!this.#codes.has(top)) return { folder };
      return { language: top, folder: folder.slice(top.length + 1) };
    }
    if (name === META_FILE) return { language: this.default, folder };
    const code = /^_meta\.(.+)\.json$/.exec(name)?.[1];
    return code !== undefined && this.#codes.has(code) ? { language: code, folder } : undefined;
  }

  /** The file a page of `baseFile` has in a language: `install.vi.md` beside `install.md`, or `vi/install.md`. */
  fileIn(language: string, baseFile: string): string {
    if (this.parser === 'dir') return `${language}/${baseFile}`;
    if (language === this.default) return baseFile;
    const extension = PAGE_FILE.exec(baseFile)?.[0] ?? '';
    return `${baseFile.slice(0, baseFile.length - extension.length)}.${language}${extension}`;
  }

  /**
   * Where a file that isn't a page is served. With `"parser": "dir"`, a file in a language's folder
   * moves with that language's pages, so relative links keep working: `vi/img/a.png` is served at
   * `vi/img/a.png` and `en/img/a.png`, in the default language's folder, at `img/a.png`.
   */
  assetPath(file: string): string {
    if (this.parser !== 'dir' || !file.startsWith(`${this.default}/`)) return file;
    return file.slice(this.default.length + 1);
  }

  /**
   * Stops the build when a page's address, without its language's prefix, or a file's, would start
   * with a language's code, among that language's pages: a folder `vi/` in the default language.
   */
  checkPage(page: Page): void {
    const code = this.#codeAt(page.basePath);
    if (code === undefined) return;
    const first = page.basePath.split('/')[0] ?? '';
    const parts = page.baseFile.split('/').filter((part, i, all) => i === all.length - 1 || !isGroupFolder(part));
    const inFolder = parts.length > 1;
    const slugged = !inFolder && page.basePath !== parts[0]?.replace(PAGE_FILE, '');
    const where = page.generated ? `${page.generated.what} (made from ${page.generated.from})` : page.file;
    if (!inFolder) {
      const fix = slugged ? 'Change its "slug"' : 'Rename the file';
      throw new Error(`${where}: its address /${page.basePath}/ would be the address of the "${code}" home page. ${fix}.`);
    }
    // In the dot layout, a folder named for a language may be meant to hold that language's translations.
    const hint = this.parser === 'dot' && code !== this.default ? ` A translation goes beside its page, with the language in its name, such as install.${code}.md beside install.md.` : '';
    throw new Error(`${where}: its address /${page.basePath}/ would start with /${first}/, where the "${code}" pages are. Rename the folder "${first}".${hint}`);
  }

  /** Like `checkPage`, for a file that isn't a page, such as an image. `shown` is the file as messages name it, when it is in a version's folder. */
  checkAsset(file: string, shown = file): void {
    const inFolder = this.parser === 'dir' && this.#codes.has(file.split('/')[0] ?? '');
    const base = inFolder ? file.slice(file.indexOf('/') + 1) : file;
    const code = this.#codeAt(base);
    if (code === undefined) return;
    const first = base.split('/')[0] ?? '';
    const what = base.includes('/') ? `the folder "${first}"` : 'the file';
    throw new Error(`${shown}: it would be served at /${this.assetPath(file)}, among the "${code}" pages. Rename ${what}.`);
  }

  /** The language whose code the first part of a path is, compared without capitals. */
  #codeAt(path: string): string | undefined {
    return this.#lower.get((path.split('/')[0] ?? '').toLowerCase());
  }
}

/**
 * Adds a copy of each default-language page to each language it isn't translated into: the home
 * page and API pages too, so every page has an address in every language. A copy shows the
 * original's content, with `untranslated` set; it keeps the original's `file`, so its edit link,
 * history and date are the original's. Stops the build when a copy would take the address of a
 * page written only in that language.
 */
export function addUntranslatedPages(content: Content): void {
  const languages = content.i18n;
  if (!languages) return;
  // A translation is named after its original's file. A page that is only at its address, such as through a "slug", isn't one.
  const stem = (file: string) => file.replace(PAGE_FILE, '');
  const originals = new Map(content.pages.filter((page) => page.language === languages.default).map((page) => [page.basePath, page]));
  const translated = new Set(
    content.pages
      .filter((page) => page.language !== languages.default && stem(page.baseFile) === stem(originals.get(page.basePath)?.baseFile ?? ''))
      .map((page) => `${page.language}\n${page.basePath}`),
  );
  const taken = new Map(content.pages.map((page) => [addressKey(page.path), page]));
  const copies: Page[] = [];
  for (const language of languages.others) {
    for (const page of content.pages) {
      if (page.language !== languages.default || translated.has(`${language}\n${page.basePath}`)) continue;
      const copy: Page = { ...page, path: languages.address(language, page.basePath), language, untranslated: true };
      const clash = taken.get(addressKey(copy.path));
      if (clash) {
        const original = page.generated ? `${page.generated.what} (made from ${page.generated.from})` : page.file;
        throw new Error(
          `${clash.file} would be the page at /${clash.path}/, where ${original} is shown until it is translated into "${language}". ` +
            `If it is that translation, name it ${inFolder(content.version?.folder, languages.fileIn(language, page.baseFile))}; if not, rename it or change its "slug".`,
        );
      }
      taken.set(addressKey(copy.path), copy);
      copies.push(copy);
    }
  }
  content.pages.push(...copies);
}

/**
 * A language's name, as readers of that language write it: from `names`, or else the name the
 * language gives itself, as Node and browsers know it (`vi` is "Tiếng Việt", `ja` is "日本語"), or
 * else its code.
 */
export function languageName(setting: I18nSetting | undefined, code: string): string {
  const given = setting?.names[code];
  if (given !== undefined) return given;
  if (Intl.DisplayNames.supportedLocalesOf([code]).length === 0) return code;
  const own = new Intl.DisplayNames([code], { type: 'language', fallback: 'none' }).of(code);
  // A menu of names starts each with a capital, as in "Français" and "Português (Brasil)".
  return own ? own.charAt(0).toLocaleUpperCase(code) + own.slice(1) : code;
}
