import { readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { CONFIG_FILE } from './config.ts';

/*
 * The packages behind optional features, such as Temml for math. plainnib doesn't list them as
 * dependencies, not even optional ones: a site that turns a feature on installs its package itself.
 * The package is looked for only then, and its version is checked. Its code is loaded while the
 * build runs, and the parts used are described by types of our own, so plainnib builds and
 * type-checks without it.
 *
 * It is looked for from the site's project, the nearest folder at or above the content folder that
 * has a `package.json`, as Node would look for it from there: in the project's `node_modules`, then
 * in each folder's above it. Then beside plainnib. Never in a `node_modules` inside the content
 * folder, unless the content folder is the project itself: the walker leaves such a folder out of
 * the site, and a package placed there, by a pull request say, isn't one the project installed.
 */

/** A package an optional feature needs: the oldest version that works, and what to install. */
export interface ExtraPackage {
  name: string;
  /**
   * The oldest version that works. Newer ones work up to the next major version, or for a 0.x
   * package, the next minor one, which may break things as a major one does.
   */
  minimum: string;
  /** What `npm i -D` is given, such as `temml@^0.14.1`. */
  install: string;
  /**
   * Whether its release candidates are taken as well as its releases: a pre-release whose tag is
   * `rc`, or `rc.` and a number, such as `7.1.1-rc` or `7.1.2-rc.1`, of `minimum`'s version or
   * newer. Other pre-releases, such as betas, nightly builds and `7.1.1-rc-nightly.1`, are still
   * refused, as is `7.1.1-RC`.
   */
  releaseCandidates?: boolean;
}

export const TEMML: ExtraPackage = { name: 'temml', minimum: '0.14.0', install: 'temml@^0.14.1' };
export const MERMAID: ExtraPackage = { name: 'mermaid', minimum: '12.0.0', install: 'mermaid@^12.4.1' };
export const TAKUMI: ExtraPackage = { name: 'takumi-js', minimum: '2.22.0', install: 'takumi-js@^2.22.1' };
/** The `graphql` package, which reads schemas and examples written in GraphQL's own language. */
export const GRAPHQL: ExtraPackage = { name: 'graphql', minimum: '17.0.0', install: 'graphql@^17.1.0' };
/** The `parse5` package, which reads the HTML files of the `html` setting's folders as browsers read them. */
export const PARSE5: ExtraPackage = { name: 'parse5', minimum: '8.0.0', install: 'parse5@^8.1.1' };
/**
 * TypeScript 7.1, whose reader (`typescript/sync`) the TypeScript features use. Its release
 * candidate is taken too: 7.1's reader was settled by then, and its stable release hadn't come.
 */
export const TYPESCRIPT: ExtraPackage = { name: 'typescript', minimum: '7.1.0', install: 'typescript@^7.1.1-rc', releaseCandidates: true };

/**
 * Why a package is wanted, for the message when it can't be used: the setting that turned its
 * feature on, or, for a feature no setting turns on, what in a page asked for it.
 */
export type ExtraNeed = {
  /** The feature, as a sentence starts it: `Math`. */
  feature: string;
  /** The content folder, which holds the settings file. The package is looked for from its project. */
  folder: string;
} & (
  | {
      /** The setting that turned it on, as written in the settings file: `"math": true`. */
      setting: string;
      reason?: undefined;
    }
  | {
      /** What asked for it, said after "because": ``guide.md:12 has a `ts ts2js` block``. */
      reason: string;
      setting?: undefined;
    }
);

/** A package found, of a version that works. */
export interface FoundExtra {
  name: string;
  version: string;
  /** The package's folder. */
  folder: string;
  /** The file `import` loads, from its `exports` or `main`. */
  entry: string;
}

/** plainnib's own folder, the same depth from `src/` and `lib/`. */
const OWN_FOLDER = fileURLToPath(new URL('../', import.meta.url));

/**
 * Finds a feature's package and checks its version. Missing, of a version plainnib doesn't
 * work with, or with no file to load, it stops the build with a message naming the feature, the
 * setting, what was found and the command that installs it, in the folder to run it in.
 */
export function findExtra(extra: ExtraPackage, need: ExtraNeed): FoundExtra {
  const result = locateExtra(extra, need);
  if ('problem' in result) throw new Error(result.problem);
  return result.found;
}

/** Like `findExtra`, but gives nothing, instead of stopping the build, when the package can't be used. */
export function findExtraIfInstalled(extra: ExtraPackage, need: ExtraNeed): FoundExtra | undefined {
  const result = locateExtra(extra, need);
  return 'found' in result ? result.found : undefined;
}

/** The package, or why it can't be used. */
function locateExtra(extra: ExtraPackage, need: ExtraNeed): { found: FoundExtra } | { problem: string } {
  const project = projectFolder(need.folder);
  const found = (project === undefined ? undefined : lookFor(extra.name, project)) ?? lookFor(extra.name, OWN_FOLDER);
  const line = lineOf(extra.minimum) ?? extra.minimum;
  const because = need.reason ?? `${CONFIG_FILE} has ${need.setting}`;
  const why = `${need.feature} needs the package ${extra.name} ${extra.minimum} or a newer ${line}.x, because ${because}`;
  const install = installIn(project, need.folder, `npm i -D ${extra.install}`);
  if (!found) {
    const where =
      project === undefined
        ? `no folder from ${need.folder} up has a package.json, so it was looked for only beside plainnib`
        : `it was looked for from ${project}, which holds the site's package.json, and beside plainnib`;
    return { problem: `${why}, but it isn't installed: ${where}. To install it, ${install}` };
  }
  const { folder, manifest } = found;
  const version = typeof manifest.version === 'string' ? manifest.version : undefined;
  const fit = version === undefined ? 'unreadable' : fits(version, extra.minimum, extra.releaseCandidates);
  if (version === undefined || fit !== 'yes') {
    const releases = extra.releaseCandidates ? 'releases and release candidates' : 'releases';
    const problem =
      fit === 'unreadable'
        ? `the one found is one whose version can't be read, in ${folder}. To update it, ${install}`
        : fit === 'older'
          ? `the one found is ${version}, in ${folder}. To update it, ${install}`
          : fit === 'newer'
            ? `the one found is ${version}, in ${folder}, and plainnib works with ${extra.name} ${line}. To install that, ${install}`
            : `the one found is ${version}, a pre-release, in ${folder}, and plainnib works with ${releases} of ${extra.name} ${line}. To install one, ${install}`;
    return { problem: `${why}, but ${problem}` };
  }
  const entry = entryOf(manifest);
  if (entry === undefined) {
    return { problem: `${why}, but ${extra.name} ${version} in ${folder} names no file to load, so it may be damaged. To install it again, ${install}` };
  }
  return { found: { name: extra.name, version, folder, entry: join(folder, entry) } };
}

/**
 * Where a message tells the reader to run an install: in the site's project, or, without one, in a
 * new one made in the folder above the content folder. Never in the content folder itself, where
 * `npm init` would put a `package.json` among the pages.
 */
function installIn(project: string | undefined, folder: string, command: string): string {
  if (project !== undefined) return `run this in ${project}: ${command}`;
  const above = dirname(resolve(folder));
  const make = `npm init -y && ${command}`;
  return above === resolve(folder)
    ? `the site needs a package.json: in a folder that holds the content folder, run ${make}`
    : `the site needs a package.json, which lists the packages it uses: for example, run this in ${above}, the folder above the content folder: ${make}`;
}

/**
 * A package's folder and `package.json`, looked for as an optional feature's is, from the site's
 * project and then beside plainnib, without checking its version. Used for themes.
 */
export function locatePackage(name: string, folder: string): { folder: string; manifest: Record<string, unknown> } | undefined {
  const project = projectFolder(folder);
  return (project === undefined ? undefined : lookFor(name, project)) ?? lookFor(name, OWN_FOLDER);
}

/** What a message tells the reader to do to run an install command for the site in `folder`, the content folder. */
export function installAdvice(folder: string, command: string): string {
  return installIn(projectFolder(folder), folder, command);
}

/** The site's project: the nearest folder at or above the content folder that has a `package.json`. */
export function projectFolder(folder: string): string | undefined {
  let at = resolve(folder);
  for (;;) {
    if (isFile(join(at, 'package.json'))) return at;
    const above = dirname(at);
    if (above === at) return undefined;
    at = above;
  }
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/** Loads a package found by `findExtra`. */
export async function importExtra(found: FoundExtra): Promise<unknown> {
  return import(pathToFileURL(found.entry).href);
}

/**
 * Loads another of a found package's entry points, such as `./node` for `takumi-js/node`, from the
 * file its `exports` give `import`. Without one, the package may be damaged, and the build stops.
 */
export async function importExtraPath(found: FoundExtra, subpath: `./${string}`): Promise<unknown> {
  let exports: unknown;
  try {
    exports = (JSON.parse(readFileSync(join(found.folder, 'package.json'), 'utf8')) as Record<string, unknown>).exports;
  } catch {
    // Said below.
  }
  const file = isObject(exports) ? pick(exports[subpath]) : undefined;
  if (file === undefined) {
    throw new Error(`${found.name} ${found.version} in ${found.folder} has no ${found.name}/${subpath.slice(2)} to load, so it may be damaged. Install it again, or another version.`);
  }
  return import(pathToFileURL(join(found.folder, file)).href);
}

/**
 * The package's folder and `package.json`, from the first of the folders Node looks in from the
 * folder `from`: its `node_modules`, then each folder's above it, then the global ones. None is
 * below `from`.
 */
function lookFor(name: string, from: string): { folder: string; manifest: Record<string, unknown> } | undefined {
  const folders = createRequire(join(from, 'package.json')).resolve.paths(name) ?? [];
  for (const modules of folders) {
    const folder = join(modules, name);
    let text: string;
    try {
      text = readFileSync(join(folder, 'package.json'), 'utf8');
    } catch {
      continue;
    }
    let manifest: unknown;
    try {
      manifest = JSON.parse(text);
    } catch {
      manifest = {};
    }
    // A package.json that isn't this package's, such as a folder of the same name, isn't it.
    if (isObject(manifest) && manifest.name !== undefined && manifest.name !== name) continue;
    return { folder, manifest: isObject(manifest) ? manifest : {} };
  }
  return undefined;
}

const VERSION = /^v?(\d+)\.(\d+)\.(\d+)(-[\w.-]+)?(?:\+[\w.-]+)?$/;

/**
 * Whether a version is `minimum` or newer, read as `major.minor.patch`. A pre-release, such as
 * `13.0.0-beta.5`, is older than the release it comes before.
 */
export function atLeast(version: string, minimum: string): boolean {
  const have = VERSION.exec(version.trim());
  const want = VERSION.exec(minimum.trim());
  if (!have || !want) return false;
  for (let i = 1; i <= 3; i++) {
    const difference = Number(have[i]) - Number(want[i]);
    if (difference !== 0) return difference > 0;
  }
  return have[4] === undefined || want[4] !== undefined;
}

/**
 * The line of releases a version belongs to, within which nothing should break: its major
 * version, `12`, or for a 0.x version, its minor one too, `0.14`.
 */
export function lineOf(version: string): string | undefined {
  const read = VERSION.exec(version.trim());
  if (!read) return undefined;
  return read[1] === '0' ? `0.${Number(read[2])}` : `${Number(read[1])}`;
}

/**
 * Whether a version is one plainnib works with: a release, `minimum` or newer, in the same
 * line as `minimum`. `13.0.0` is newer than `12.0.0` allows, and so is `0.15.0` for `0.14.0`.
 * A pre-release, such as `12.5.0-rc.1`, is refused: it may change before its release. With
 * `candidates`, a release candidate (the tag `rc`, or `rc.` and a number) is taken as the release
 * it comes before: `7.1.1-rc` and `7.2.0-rc.1` fit `7.1.0`, and `7.1.0-beta`, `7.2.0-dev.1` and
 * `7.1.1-rc-nightly.1` still don't.
 */
export function fits(version: string, minimum: string, candidates = false): 'yes' | 'older' | 'newer' | 'pre-release' | 'unreadable' {
  const read = VERSION.exec(version.trim());
  if (!read) return 'unreadable';
  const candidate = candidates && read[4] !== undefined && /^-rc(?:\.\d+)?$/.test(read[4]);
  if (!atLeast(candidate ? `${read[1]}.${read[2]}.${read[3]}` : version, minimum)) return 'older';
  if (lineOf(version) !== lineOf(minimum)) return 'newer';
  return read[4] === undefined || candidate ? 'yes' : 'pre-release';
}

/** The file `import` loads, relative to the package's folder: from `exports` as Node reads it for `import`, or else `main`. */
function entryOf(manifest: Record<string, unknown>): string | undefined {
  const { exports } = manifest;
  if (exports === undefined || exports === null) return typeof manifest.main === 'string' ? manifest.main : 'index.js';
  // `exports` is either the main entry itself, or a map of paths, `.` being the main one.
  const paths = isObject(exports) && Object.keys(exports).some((key) => key.startsWith('.'));
  return pick(paths ? (exports as Record<string, unknown>)['.'] : exports);
}

/** The first target that fits `import` in Node: conditions are read in the order the package writes them. */
function pick(target: unknown): string | undefined {
  if (typeof target === 'string') return target;
  if (Array.isArray(target)) {
    for (const item of target) {
      const found = pick(item);
      if (found !== undefined) return found;
    }
    return undefined;
  }
  if (!isObject(target)) return undefined;
  for (const [condition, inner] of Object.entries(target)) {
    if (condition !== 'import' && condition !== 'node' && condition !== 'default') continue;
    const found = pick(inner);
    if (found !== undefined) return found;
  }
  return undefined;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
