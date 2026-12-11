import type { LanguageInfo, PageInfo, PagesFile, VersionInfo } from '../build.ts';
import type { SearchHit, SearchIndex } from '../search/index.ts';
import type { LoadedDocs } from './source.ts';

/*
 * The languages of a site's docs, as the MCP tools see them, from pages.json alone. The default
 * language's addresses have no prefix; each other language's start with its code: `vi/guides/install`.
 */

/** The language of pages that don't name one, in files made before pages had a language. */
const FIRST_LANGUAGE = 'en';

const languageOf = (page: PageInfo) => (page as Partial<PageInfo>).language ?? FIRST_LANGUAGE;

/** Whether the site has the `i18n` setting, so the tools filter by language and name the languages. */
export const isTranslated = (site: PagesFile): boolean => (site.languages?.length ?? 0) > 0;

/** The site's languages, the default first. A site without translations has one: its pages'. */
export function languagesOf(site: PagesFile): LanguageInfo[] {
  if (site.languages && site.languages.length > 0) return site.languages;
  const code = site.pages[0] ? languageOf(site.pages[0]) : FIRST_LANGUAGE;
  return [{ code, name: code, default: true }];
}

export function defaultLanguage(site: PagesFile): LanguageInfo {
  const languages = languagesOf(site);
  return languages.find((language) => language.default) ?? (languages[0] as LanguageInfo);
}

/**
 * How a language is named in answers: `Tiếng Việt (`vi`)`, or `` `ja` `` for a language without a
 * name. With `withDefault`, the default language says so: `English (`en`, the default)`.
 */
export function languageLabel(language: LanguageInfo, withDefault = false): string {
  const name = language.name.replace(/\s+/g, ' ').trim();
  const mark = withDefault && language.default ? ', the default' : '';
  if (name && name !== language.code) return `${name} (\`${language.code}\`${mark})`;
  return `\`${language.code}\`${mark ? ' (the default)' : ''}`;
}

/** `a`, `a and b`, `a, b and c`. */
export function listed(items: string[]): string {
  return items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items.at(-1)}` : (items[0] ?? '');
}

/** Every language of a site, for answers: `Languages: English (`en`, the default), Tiếng Việt (`vi`), `ja`.` */
export function languagesLine(site: PagesFile): string {
  return `Languages: ${languagesOf(site).map((language) => languageLabel(language, true)).join(', ')}.`;
}

/**
 * The language a tool was asked for, matched without regard to capitals, or the default one when
 * none was asked for. An unknown code is an error that lists the codes.
 */
export function pickLanguage(site: PagesFile, code: string | undefined): LanguageInfo | { error: string } {
  if (code === undefined) return defaultLanguage(site);
  const languages = languagesOf(site);
  const found = languages.find((language) => language.code.toLowerCase() === code.trim().toLowerCase());
  if (found) return found;
  const valid = isTranslated(site) ? languagesLine(site) : 'These docs are in one language, so leave out language.';
  return { error: `There is no language ${JSON.stringify(code)}. ${valid}` };
}

/** A page's language, as the site lists it. */
export function pageLanguage(site: PagesFile, page: PageInfo): LanguageInfo {
  const code = languageOf(page);
  return languagesOf(site).find((language) => language.code === code) ?? { code, name: code };
}

/** The pages in a language, in pages.json's order: its sidebar's. */
export function pagesIn(site: PagesFile, language: LanguageInfo): PageInfo[] {
  return site.pages.filter((page) => languageOf(page) === language.code);
}

/** A page's address in its language, without the prefix: the same for a page and its translations. */
export function basePathOf(site: PagesFile, page: PageInfo): string {
  const language = languageOf(page);
  if (language === defaultLanguage(site).code) return page.path;
  if (page.path === language) return '';
  return page.path.startsWith(`${language}/`) ? page.path.slice(language.length + 1) : page.path;
}

/**
 * Splits an address that starts with a language other than the default, `vi/guides/setup`, into
 * that language and the rest. No address without a prefix starts with a language's code.
 */
export function splitAddress(site: PagesFile, path: string): { language: LanguageInfo; basePath: string } | undefined {
  const first = (path.split('/')[0] ?? '').toLowerCase();
  const main = defaultLanguage(site);
  const language = languagesOf(site).find((each) => each.code !== main.code && each.code.toLowerCase() === first);
  return language && { language, basePath: path.slice(first.length + 1) };
}

/** The address a page with `basePath` has in a language. */
export function addressIn(site: PagesFile, language: LanguageInfo, basePath: string): string {
  if (language.code === defaultLanguage(site).code) return basePath;
  return basePath ? `${language.code}/${basePath}` : language.code;
}

/** The page at an address in a language, matched as written, then without regard to capitals. */
export function pageIn(site: PagesFile, language: LanguageInfo, basePath: string): PageInfo | undefined {
  const path = addressIn(site, language, basePath);
  const pages = pagesIn(site, language);
  return pages.find((page) => page.path === path) ?? pages.find((page) => page.path.toLowerCase() === path.toLowerCase());
}

/** The languages a page is translated into, besides its own, in the site's order. */
export function translationsOf(site: PagesFile, page: PageInfo): LanguageInfo[] {
  const basePath = basePathOf(site, page);
  return languagesOf(site).filter((language) => language.code !== languageOf(page) && pageIn(site, language, basePath));
}

/**
 * The search index of a language's pages: `docs.search` for the default language; each other has
 * its own. With `version`, other than the default one, that version's, which has one for each language.
 */
export function searchIndexOf(docs: LoadedDocs, language: LanguageInfo, version?: VersionInfo): Promise<SearchIndex> {
  if (version !== undefined && !version.default) return docs.languageSearch(language.code, version.name);
  return language.code === defaultLanguage(docs.site).code ? Promise.resolve(docs.search) : docs.languageSearch(language.code);
}

/** Searches the pages of one language, in the language's own index, and with `version`, in that version's. */
export async function searchIn(docs: LoadedDocs, language: LanguageInfo, query: string, limit: number, section?: string, version?: VersionInfo): Promise<SearchHit[]> {
  return (await searchIndexOf(docs, language, version)).search(query, limit, section);
}
