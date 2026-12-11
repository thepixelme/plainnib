import type { PageInfo, PagesFile, VersionInfo } from '../build.ts';
import { defaultLanguage, languagesOf, listed } from './languages.ts';

/*
 * The versions of a site's docs, as the MCP tools see them, from pages.json alone. The default
 * version's addresses have no prefix; each other version built with the site starts its own with
 * its name, after the language's code: `1.x/guides/install`, `vi/1.x/guides/install`. A version
 * hosted elsewhere, at its `url`, has no pages here.
 *
 * The tools read one version at a time, as a site of its own (see `versionSite`), so each finds
 * pages in a version as it finds them in a site without versions.
 */

const oneLine = (value: string) => value.replace(/\s+/g, ' ').trim();

/** Whether the site has the `versions` setting, so the tools take a version and name the versions. */
export const isVersioned = (site: PagesFile): boolean => (site.versions?.length ?? 0) > 0;

/** The site's versions, newest first, as the setting lists them; none without the setting. */
export const versionsOf = (site: PagesFile): VersionInfo[] => site.versions ?? [];

/** The versions built with the site, whose pages the tools read: all but those hosted elsewhere. */
export const localVersions = (site: PagesFile): VersionInfo[] => versionsOf(site).filter((version) => version.url === undefined);

/** The default version, whose pages' addresses have no prefix. */
export function defaultVersion(site: PagesFile): VersionInfo | undefined {
  return versionsOf(site).find((version) => version.default) ?? localVersions(site)[0];
}

/**
 * How a version is named in answers: `` `1.x` ``, or `Next (`next`)` for a version with a label.
 * With `full`, the default version says so, and a version hosted elsewhere gives its address:
 * `` `2.0` (the default) ``, `` `0.9` (on its own site, https://v0-9.example.com/) ``.
 */
export function versionLabel(version: VersionInfo, full = false): string {
  const label = oneLine(version.label);
  const notes = full ? [...(version.default ? ['the default'] : []), ...(version.url !== undefined ? [`on its own site, ${version.url}`] : [])] : [];
  if (label && label !== version.name) return `${label} (${[`\`${version.name}\``, ...notes].join(', ')})`;
  return `\`${version.name}\`${notes.length > 0 ? ` (${notes.join(', ')})` : ''}`;
}

/** Every version of a site, for answers: `Versions: Next (`next`), `2.0` (the default), `1.x`.` */
export function versionsLine(site: PagesFile): string {
  return `Versions: ${versionsOf(site).map((version) => versionLabel(version, true)).join(', ')}.`;
}

/**
 * The version a tool was asked for, matched without regard to capitals, or the default one when
 * none was asked for; nothing for docs without versions, when none was. An unknown name is an error
 * that lists the versions, and a version hosted elsewhere is one that says where it is.
 */
export function pickVersion(site: PagesFile, name: string | undefined): VersionInfo | { error: string } | undefined {
  if (!isVersioned(site)) return name === undefined ? undefined : { error: 'These docs have no versions, so leave out version.' };
  if (name === undefined) return defaultVersion(site);
  const found = versionsOf(site).find((version) => version.name.toLowerCase() === name.trim().toLowerCase());
  if (!found) return { error: `There is no version ${JSON.stringify(name)}. ${versionsLine(site)}` };
  if (found.url !== undefined) {
    return { error: `The version ${versionLabel(found)} isn't part of these docs: it is on a site of its own, at ${found.url}. ${versionsLine(site)}` };
  }
  return found;
}

/**
 * For an address that starts with the name of a version on a site of its own, after the
 * language's code, such as `0.9/guides/install`, the message that says where that version is.
 */
export function hostedAt(site: PagesFile, path: string): { error: string } | undefined {
  const code = languageAt(site, path);
  const first = ((code === undefined ? path : path.slice(code.length + 1)).split('/')[0] ?? '').toLowerCase();
  const away = versionsOf(site).find((version) => version.url !== undefined && version.name.toLowerCase() === first);
  const picked = away && pickVersion(site, away.name);
  return picked && 'error' in picked ? picked : undefined;
}

/** The code of a language other than the default that a path starts with, as it is written there. */
function languageAt(site: PagesFile, path: string): string | undefined {
  const first = path.split('/')[0] ?? '';
  const main = defaultLanguage(site).code;
  const found = languagesOf(site).find((language) => language.code !== main && language.code.toLowerCase() === first.toLowerCase());
  return found && first;
}

/**
 * An address without the name of a version other than the default that starts it, after the
 * language's code: `vi/1.x/guides/install` is `vi/guides/install` in 1.x. `version` says which
 * version's name to take out; without it, any version built with the site, and the answer names
 * the version, or the default one when the address names none.
 */
export function splitVersion(site: PagesFile, path: string, version?: VersionInfo): { version: VersionInfo | undefined; path: string } {
  const code = languageAt(site, path);
  const rest = code === undefined ? path : path.slice(code.length + 1);
  const first = (rest.split('/')[0] ?? '').toLowerCase();
  const main = defaultVersion(site);
  const named = (version ? [version] : localVersions(site)).find((each) => each !== main && each.name.toLowerCase() === first && each.url === undefined);
  if (!named) return { version: version ?? main, path };
  const after = rest.slice(first.length + 1);
  return { version: named, path: code === undefined ? after : after ? `${code}/${after}` : code };
}

/**
 * A version's pages as a site of their own, each at its address without the version's name, so
 * the tools find them as they find the pages of a site without versions: in 1.x,
 * `1.x/guides/install` is `guides/install`. Everything else of each page stays: its URL and its
 * Markdown copy are its own.
 */
export function versionSite(site: PagesFile, version: VersionInfo): PagesFile {
  const pages = site.pages
    .filter((page) => (page as Partial<PageInfo>).version === version.name)
    .map((page) => ({ ...page, path: splitVersion(site, page.path, version).path }));
  return { ...site, pages };
}

/** The other versions built with the site that have a page at the same address as `path` in `version`, in the site's order. */
export function versionsWith(site: PagesFile, version: VersionInfo, has: (pages: PagesFile) => boolean): VersionInfo[] {
  return localVersions(site).filter((other) => other !== version && has(versionSite(site, other)));
}

/** The line under a page's URL that names its version and the other versions it is in. */
export function versionNote(version: VersionInfo, others: VersionInfo[]): string {
  const also = others.length > 0 ? ` Also in ${listed(others.map((other) => versionLabel(other, true)))}: pass version to read one.` : ' Only in this version.';
  return `Version: ${versionLabel(version, true)}.${also}`;
}

/**
 * Where an answer's pages are, after "in": the language, the version, or both, as in
 * `in English (`en`), version `2.0` (the default)`. Nothing for docs in one language without versions.
 */
export function whereIn(language: string | undefined, version: VersionInfo | undefined): string {
  const parts = [...(language ? [language] : []), ...(version ? [`version ${versionLabel(version, true)}`] : [])];
  return parts.length > 0 ? ` in ${parts.join(', ')}` : '';
}
