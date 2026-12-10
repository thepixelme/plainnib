import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { CONFIG_FILE } from './config.ts';

/*
 * The packages behind optional features, such as Temml for math. plainnib doesn't list them as
 * dependencies, not even optional ones: a site that turns a feature on installs its package itself.
 * The package is looked for only then, first from the site's own folder, as Node would look for it
 * from there, then beside plainnib, and its version is checked. Its code is loaded while the
 * build runs, and the parts used are described by types of our own, so plainnib builds and
 * type-checks without it.
 */

/** A package an optional feature needs: the oldest version that works, and what to install. */
export interface ExtraPackage {
  name: string;
  minimum: string;
  /** What `npm i -D` is given, such as `temml@^0.14.1`. */
  install: string;
}

export const TEMML: ExtraPackage = { name: 'temml', minimum: '0.14.0', install: 'temml@^0.14.1' };
export const MERMAID: ExtraPackage = { name: 'mermaid', minimum: '12.0.0', install: 'mermaid@^12.4.1' };
export const TAKUMI: ExtraPackage = { name: 'takumi-js', minimum: '2.22.0', install: 'takumi-js@^2.22.1' };

/** Why a package is wanted, for the message when it can't be used. */
export interface ExtraNeed {
  /** The feature, as a sentence starts it: `Math`. */
  feature: string;
  /** The setting that turned it on, as written in the settings file: `"math": true`. */
  setting: string;
  /** The folder holding the settings file, where the package is looked for first. */
  folder: string;
}

/** A package found, and new enough. */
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
 * Finds a feature's package and checks its version. Missing, too old, or with no file to load, it
 * stops the build with a message naming the feature, the setting, what was found and the command
 * that installs it.
 */
export function findExtra(extra: ExtraPackage, need: ExtraNeed): FoundExtra {
  const found = lookFor(extra.name, need.folder) ?? lookFor(extra.name, OWN_FOLDER);
  const why = `${need.feature} needs the package ${extra.name} ${extra.minimum} or newer, because ${CONFIG_FILE} has ${need.setting}`;
  const command = `run this in the site's folder: npm i -D ${extra.install}`;
  if (!found) {
    throw new Error(`${why}, but it isn't installed: it was looked for from ${need.folder} and from plainnib's own folder. To install it, ${command}`);
  }
  const { folder, manifest } = found;
  const version = typeof manifest.version === 'string' ? manifest.version : undefined;
  if (version === undefined || !atLeast(version, extra.minimum)) {
    const what = version === undefined ? 'one whose version can\'t be read' : `${version}`;
    throw new Error(`${why}, but the one found is ${what}, in ${folder}. To update it, ${command}`);
  }
  const entry = entryOf(manifest);
  if (entry === undefined) {
    throw new Error(`${why}, but ${extra.name} ${version} in ${folder} names no file to load, so it may be damaged. To install it again, ${command}`);
  }
  return { name: extra.name, version, folder, entry: join(folder, entry) };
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
 * The package's folder and `package.json`, from the first of the folders Node looks in from
 * `from`: each `node_modules` from there up, then the global ones.
 */
function lookFor(name: string, from: string): { folder: string; manifest: Record<string, unknown> } | undefined {
  const folders = createRequire(join(from, CONFIG_FILE)).resolve.paths(name) ?? [];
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

/**
 * Whether a version is `minimum` or newer, read as `major.minor.patch`. A pre-release, such as
 * `13.0.0-beta.5`, is older than the release it comes before.
 */
export function atLeast(version: string, minimum: string): boolean {
  const read = (value: string) => /^v?(\d+)\.(\d+)\.(\d+)(-[\w.-]+)?(?:\+[\w.-]+)?$/.exec(value.trim());
  const have = read(version);
  const want = read(minimum);
  if (!have || !want) return false;
  for (let i = 1; i <= 3; i++) {
    const difference = Number(have[i]) - Number(want[i]);
    if (difference !== 0) return difference > 0;
  }
  return have[4] === undefined || want[4] !== undefined;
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
