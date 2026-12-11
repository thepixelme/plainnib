import { randomUUID } from 'node:crypto';
import { constants, rmdirSync, rmSync } from 'node:fs';
import { copyFile, lstat, mkdir, readdir, readFile, rename, rm, rmdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { CONFIG_FILE, loadConfig, versionNameProblem, VERSIONS_FOLDER } from '../config.ts';
import { addressKey, walkLeavesOut } from './load.ts';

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
}

/** A JSON object, as the settings file holds it. */
type Settings = Record<string, unknown>;

/**
 * Copies the current docs into `versions/<name>/`: the files the build reads from the content
 * folder, by the content walk's own rules (see `walkLeavesOut`), so what the build leaves out stays
 * out. Then adds the version to `versions` after the first entry, copies the `openapi` entries whose
 * files it copied, and writes the settings file back. It refuses, changing nothing, when the name
 * can't be a version's, when the folder is already there, or when the settings can't be read. The
 * files go into a hidden folder beside the version's, which takes its place once they are all
 * copied, so a copy that fails or is stopped leaves nothing behind.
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
  const files = await docsFiles(root, ignore);
  const copied = new Set(files);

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

  // Each `openapi` entry whose file was copied makes its pages in the new version too, from the copy.
  const added: Settings[] = [];
  for (const [i, api] of config.openapi.entries()) {
    if (!copied.has(api.file)) continue;
    const raw = (settings.openapi as Settings[])[i] as Settings;
    const copy = { ...raw, file: `${place}/${api.file}`, folder: `${place}/${api.folder}` };
    added.push(copy);
    changes.push(`Added an "openapi" entry for ${copy.file}, with its pages in ${copy.folder}.`);
  }
  if (added.length > 0) (settings.openapi as Settings[]).push(...added);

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
  return { folder: place, files: files.length, changes };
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
 * pages, `_meta.json` files, components, snippets and every other file the build reads.
 */
async function docsFiles(root: string, ignore: Set<string>): Promise<string[]> {
  const files: string[] = [];
  const walk = async (dir: string, rel: string): Promise<void> => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (walkLeavesOut(entry, dir === root)) continue;
      const full = join(dir, entry.name);
      if (ignore.has(full)) continue;
      const path = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) await walk(full, path);
      else files.push(path);
    }
  };
  await walk(root, '');
  return files.sort();
}
