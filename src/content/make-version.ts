import { randomUUID } from 'node:crypto';
import { constants, rmdirSync, rmSync } from 'node:fs';
import { copyFile, lstat, mkdir, readdir, readFile, rename, rm, rmdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileOnDisk } from '../api/files.ts';
import { addApiPages } from '../api/pages.ts';
import { fontsLeftOut } from '../build.ts';
import { API_SETTING_NAMES, API_SETTINGS, CONFIG_FILE, htmlFoldersOnDisk, loadConfig, versionNameProblem, VERSIONS_FOLDER, type ApiEntry, type SiteConfig, type VersionSetting } from '../config.ts';
import { OpenApiFiles } from '../openapi/site.ts';
import { DataFiles } from '../schema/files.ts';
import { Languages } from './i18n.ts';
import { addressKey, holdsTheme, loadContent, servedPath, walkLeavesOut } from './load.ts';
import { addVariantPages } from './variants.ts';
import { Versions, type VersionPlace } from './versions.ts';

/*
 * `plainnib version <name>`: copies the current docs into `versions/<name>/` and adds the version
 * to the `versions` setting, so the copy is kept as it is while the current docs move on.
 */

export interface MakeVersionOptions {
  /** Absolute paths to leave out, such as the output folder, as the build leaves them out. */
  ignore?: string[];
  /** Make the new version the default one, whose pages' addresses have no prefix. */
  makeDefault?: boolean;
}

export interface MadeVersion {
  /** The version's folder, relative to the content folder: `versions/2.0`. */
  folder: string;
  /** How many files were copied into it. */
  files: number;
  /** What changed in the settings, each in a sentence. */
  changes: string[];
  /** The folders left out because each holds an earlier build of the site, relative to the content folder: `public`. */
  builds: string[];
}

/** A JSON object, as the settings file holds it. */
type Settings = Record<string, unknown>;

/**
 * Copies the current docs into `versions/<name>/`: the files the build reads from the content
 * folder, by the content walk's own rules (see `walkLeavesOut`), so what the build leaves out stays
 * out, and no folder that holds an earlier build of the site. Then adds the version to `versions`
 * after the first entry, copies the entries of every API setting (`openapi` and the rest) whose
 * files it copied, and writes the settings file back. It refuses, changing nothing, when the name
 * can't be a version's, when the folder is already there, when the settings can't be read, when
 * `versions/` holds pages of docs without versions, or when the build would stop on the name or on
 * the API entries of the docs it reads (see `checkDefaultVersion`). The files go into a hidden
 * folder beside the version's, which takes its place once they are all copied, so a copy that
 * fails or is stopped leaves nothing behind.
 */
export async function makeVersion(folder: string, name: string, options: MakeVersionOptions = {}): Promise<MadeVersion> {
  const root = resolve(folder);
  const settingsFile = join(root, CONFIG_FILE);
  let text: string;
  try {
    text = await readFile(settingsFile, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error(`Could not read ${CONFIG_FILE}: ${(error as Error).message}`);
    // Without settings, the folder may not be a site at all, such as a home folder, which isn't to be copied.
    throw new Error(`${root} has no ${CONFIG_FILE}, so it isn't a site's content folder. Give the folder that holds ${CONFIG_FILE}, or write {} in a ${CONFIG_FILE} there first.`);
  }
  // Every setting is checked as the build checks it, so the file written back is one the build reads.
  const config = await loadConfig(root);
  const settings = JSON.parse(text) as Settings;

  const problem = versionNameProblem(name, config.i18n);
  if (problem) throw new Error(`The version's name ${problem}.`);

  const place = `${VERSIONS_FOLDER}/${name}`;
  const holder = join(root, VERSIONS_FOLDER);
  const holderStat = await lstat(holder).catch(() => undefined);
  if (holderStat?.isSymbolicLink()) throw new Error(`${VERSIONS_FOLDER} is a link, which plainnib doesn't follow. Put the folder itself there, not a link to it.`);
  if (holderStat && !holderStat.isDirectory()) throw new Error(`${VERSIONS_FOLDER} is a file, where the versions' folders go. Rename or move it.`);
  if (holderStat) {
    // Without the setting, the build reads `versions/` as any other folder, so its pages would become a version's copies.
    if (!config.versions && (await holdsFiles(holder))) {
      throw new Error(
        `${VERSIONS_FOLDER}/ holds pages of the current docs today, at /${VERSIONS_FOLDER}/…, since ${CONFIG_FILE} has no "versions" setting. ` +
          `With versions, that folder holds only the versions' copies, so rename it first, then make the version.`,
      );
    }
    // Compared as a Mac or Windows disk compares folder names.
    const taken = (await readdir(holder)).find((entry) => addressKey(entry) === addressKey(name));
    if (taken !== undefined) throw new Error(`${VERSIONS_FOLDER}/${taken}/ is already there. Choose another name, or remove that folder first.`);
  }

  const versions = config.versions ? (settings.versions as Settings[]) : [firstEntry(options.makeDefault === true)];
  // Compared as the setting compares them, without capitals.
  const same = versions.find((version) => addressKey(String(version.name)) === addressKey(name));
  if (same) {
    if (!config.versions) {
      throw new Error(
        `The current docs would be called "${same.name}" in the new "versions" setting, so the new version can't be. ` +
          `Choose another name, or add "versions" to ${CONFIG_FILE} first, with the current docs under a name of your own, such as {"versions": [{"name": "main"}]}.`,
      );
    }
    throw new Error(`${CONFIG_FILE} already lists the version "${same.name}" in "versions". Choose another name.`);
  }

  const ignore = new Set((options.ignore ?? []).map((path) => resolve(path)));
  const { files, builds } = await docsFiles(root, ignore);
  await checkDefaultVersion(root, config, name, options.makeDefault === true, [...ignore, ...builds.map((build) => join(root, ...build.split('/')))]);

  // The version's place in the setting: after the first entry, the current docs.
  const entry: Settings = { name, ...(options.makeDefault ? { default: true } : {}) };
  const first = versions[0] as Settings;
  const changes: string[] = [];
  if (config.versions) {
    changes.push(`Added the version "${name}" to "versions", after the current docs, "${first.name}".`);
  } else {
    changes.push(`Added "versions", with the current docs first, named "${first.name}", then the version "${name}".`);
  }
  if (options.makeDefault) {
    // The version that was the default: the one marked, or else the first, the current docs.
    const before = config.versions?.find((version) => version.default)?.name ?? String(first.name);
    for (const version of versions) delete version.default;
    const which = before === String(first.name) ? 'the current docs' : `"${before}"`;
    changes.push(`Made "${name}" the default version, so its pages' addresses have no prefix, and those of ${which} start with /${before}/.`);
  }
  versions.splice(1, 0, entry);
  if (!config.versions) settings.versions = versions;

  // Each API entry whose file was copied makes its pages in the new version too, from the copy, as do the files it names besides.
  // A file named through a link, or in other capitals, is the file copied that it leads to, so a reader
  // that keeps its file out of the site, such as the `python` one, keeps the copy out too.
  const copiedAs = sameFileIn(root, files);
  for (const name of API_SETTING_NAMES) {
    const rules = API_SETTINGS[name];
    const added: Settings[] = [];
    for (const [i, api] of (config[name] as ApiEntry[]).entries()) {
      const file = copiedAs(api.file);
      if (file === undefined) continue;
      const raw = (settings[name] as Settings[])[i] as Settings;
      const copy: Settings = { ...raw, file: `${place}/${file}`, folder: `${place}/${api.folder}` };
      for (const key of rules.paths) {
        const path = (api as unknown as Record<string, unknown>)[key];
        const copiedPath = typeof path === 'string' ? copiedAs(path) : undefined;
        if (copiedPath !== undefined) copy[key] = `${place}/${copiedPath}`;
      }
      added.push(copy);
      changes.push(`Added ${rules.article} "${name}" entry for ${copy.file}, with its pages in ${copy.folder}.`);
    }
    if (added.length > 0) (settings[name] as Settings[]).push(...added);
  }
  // Each folder of HTML pages whose files were copied makes its pages in the new version too, from the copy. Its files are
  // matched as the content walk matches them, with accented letters written one way, and it is named as the disk names it.
  const html = htmlFoldersOnDisk(config.html, root)
    .filter((folder) => files.some((file) => file.normalize('NFC').startsWith(`${folder.normalize('NFC')}/`)))
    .map((folder) => `${place}/${folder}`);
  if (html.length > 0) {
    (settings.html as string[]).push(...html);
    for (const folder of html) changes.push(`Added ${folder} to "html", so its HTML files are pages in the new version too.`);
  }

  const target = join(holder, name);
  const temp = join(holder, `.${name}-${randomUUID().slice(0, 8)}`);
  const madeHolder = !holderStat;
  // Stopped by Ctrl+C, the copy is removed as the process ends, and `versions/` if it made it.
  const leftover = () => {
    rmSync(temp, { recursive: true, force: true });
    if (!madeHolder) return;
    try {
      rmdirSync(holder);
    } catch {
      // It holds something else by now, so it stays.
    }
  };
  process.once('exit', leftover);
  try {
    await mkdir(temp, { recursive: true });
    const made = new Set<string>();
    for (const file of files) {
      const to = join(temp, ...file.split('/'));
      const dir = dirname(to);
      if (!made.has(dir)) {
        await mkdir(dir, { recursive: true });
        made.add(dir);
      }
      await copyFile(join(root, ...file.split('/')), to, constants.COPYFILE_EXCL);
    }
    await rename(temp, target);
  } catch (error) {
    await rm(temp, { recursive: true, force: true });
    if (madeHolder) await rmdir(holder).catch(() => {});
    throw new Error(`Could not copy the docs into ${place}/, so nothing was changed: ${(error as Error).message}`);
  } finally {
    process.off('exit', leftover);
  }

  // The settings are written beside the file, then put in its place, so a write that fails leaves it as it was.
  const written = join(root, `.${CONFIG_FILE}-${randomUUID().slice(0, 8)}`);
  try {
    await writeFile(written, `${JSON.stringify(settings, null, 2)}\n`);
    await rename(written, settingsFile);
  } catch (error) {
    await rm(written, { force: true });
    await rm(target, { recursive: true, force: true });
    if (madeHolder) await rmdir(holder).catch(() => {});
    throw new Error(`Could not write ${CONFIG_FILE}, so the copy in ${place}/ was removed and nothing was changed: ${(error as Error).message}`);
  }
  return { folder: place, files: files.length, changes, builds };
}

/**
 * Stops, as the build would and with its words, when a page or file of the default version, with
 * the new version added, would have an address that starts with another version's name, where that
 * version's pages are: a folder `guides/` at the top of the docs, for the version "guides" (see
 * `Versions.checkPage`). The default version is read as the build reads it, with the pages of
 * `[name]` folders and of API entries. With `--default`, the new version is the default, and the
 * current docs, which it will copy, are read in its place.
 */
async function checkDefaultVersion(root: string, config: SiteConfig, name: string, makeDefault: boolean, ignore: string[]): Promise<void> {
  const first = firstEntry(makeDefault);
  const listed: VersionSetting[] = config.versions ?? [{ name: String(first.name), label: String(first.label), default: true, noIndex: false }];
  const setting = listed.map((version) => (makeDefault ? { ...version, default: false } : version));
  setting.splice(1, 0, { name, label: name, default: makeDefault, noIndex: false });
  const languages = config.i18n ? new Languages(config.i18n) : undefined;
  const versions = new Versions(setting, languages);
  const main = versions.default;
  const place: VersionPlace = main.name === name ? { name, folder: '', prefix: '' } : versions.place(main.name);

  const content = await loadContent(root, { ignore, i18n: languages, version: place });
  const dataFiles = new DataFiles(root);
  // As the build reads the version: without the fonts for preview pictures, with the pages of `[name]` folders, then those of its API entries.
  fontsLeftOut(config, dataFiles)(content);
  addVariantPages(content);
  addApiPages(content, config, versions, new OpenApiFiles(dataFiles, config.openapi, () => {}));

  for (const page of content.pages) versions.checkPage(page);
  for (const file of content.assets) versions.checkAsset(file, servedPath(content, file));
}

/**
 * Finds, for a file a setting names, the file of `files`, those copied, that it is on disk: itself
 * when it was copied, or for a name through a link (which the copy leaves out) or in other
 * capitals, the file copied that it leads to. Nothing when it leads to none of them.
 */
function sameFileIn(root: string, files: string[]): (file: string) => string | undefined {
  const copied = new Set(files);
  /** The files copied, by what each is on disk, found only once a name isn't one of them. */
  let byIdentity: Map<string, string> | undefined;
  return (file) => {
    if (copied.has(file)) return file;
    const wanted = fileOnDisk(root, file);
    if (wanted === undefined) return undefined;
    byIdentity ??= new Map(files.flatMap((each): [string, string][] => {
      const identity = fileOnDisk(root, each);
      return identity === undefined ? [] : [[identity, each]];
    }));
    return byIdentity.get(wanted);
  };
}

/**
 * The first entry of a new `versions` setting: the current docs. With `--default`, the new version
 * is the default one and the current docs are the next release's, at `/next/`, as Docusaurus calls
 * them. Otherwise they stay the default, the newest docs, at the addresses they have.
 */
function firstEntry(makeDefault: boolean): Settings {
  return makeDefault ? { name: 'next', label: 'Next' } : { name: 'latest', label: 'Latest' };
}

/**
 * The files of the current docs, relative to the content folder, as the content walk finds them:
 * pages, `_meta.json` files, components, snippets and every other file the build reads. A folder
 * that holds an earlier build of the site, at any depth and by any name, isn't part of the docs, and
 * is left out and listed in `builds`: an output folder other than `dist`, such as `public`, which
 * the next build would read as pages if it were copied.
 */
async function docsFiles(root: string, ignore: Set<string>): Promise<{ files: string[]; builds: string[] }> {
  const files: string[] = [];
  const builds: string[] = [];
  const walk = async (dir: string, rel: string): Promise<void> => {
    const entries = await readdir(dir, { withFileTypes: true });
    // A theme's folder is the site's, not one version's: the copy leaves it out, as the build does.
    if (dir !== root && holdsTheme(entries)) return;
    for (const entry of entries) {
      if (walkLeavesOut(entry, dir === root)) continue;
      const full = join(dir, entry.name);
      if (ignore.has(full)) continue;
      const path = rel ? `${rel}/${entry.name}` : entry.name;
      if (!entry.isDirectory()) files.push(path);
      else if (await isBuild(full)) builds.push(path);
      else await walk(full, path);
    }
  };
  await walk(root, '');
  return { files: files.sort(), builds: builds.sort() };
}

/** Whether a folder holds a site plainnib built: it has the list of pages every build writes. */
async function isBuild(dir: string): Promise<boolean> {
  const found = await lstat(join(dir, '_plainnib', 'pages.json')).catch(() => undefined);
  return found?.isFile() === true;
}

/** Whether a folder holds a file the build would read, by the content walk's rules. */
async function holdsFiles(dir: string): Promise<boolean> {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (walkLeavesOut(entry, false)) continue;
    if (!entry.isDirectory() || (await holdsFiles(join(dir, entry.name)))) return true;
  }
  return false;
}
