import { closeSync, fstatSync, openSync, readFileSync, readSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, join, posix, relative, resolve, sep } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { MAX_DATA_FILE_BYTES } from '../limits.ts';

/*
 * The JSON and YAML files that pages show, such as JSON Schemas, and the files pages include, read
 * from the content folder. They stay ordinary files of the folder (copied into the site like an
 * image), and the dev server's watch on the whole folder rebuilds the site when one changes.
 */

/** A file read and parsed. */
export interface DataFile {
  /** Its path relative to the content folder, with `/` separators. */
  file: string;
  /** Its text, for finding the line a `$ref` is on. */
  text: string;
  data: unknown;
}

/** The path a reference points to, or why it can't be used, worded to follow "the $ref "…"". */
export type Located = { file: string } | { problem: string };

const HAS_SCHEME = /^[a-z][a-z\d+.-]*:/i;

/** Why a file or folder named like `.env` or `node_modules` is refused, worded to follow its name. */
const LEFT_OUT = 'and plainnib reads no file or folder whose name starts with "." or is node_modules, since the build leaves them out of the site';

/**
 * The first file or folder of a path, relative to the content folder, whose name starts with `.`
 * or is `node_modules`. The build leaves those out of the site, so a page can't show them either:
 * without this, `<Schema src="./.env" />` could publish a secrets file.
 */
function hiddenPart(file: string): string | undefined {
  // Any case, since `Node_Modules` reaches the same folder on a Mac or Windows.
  return file.split('/').find((part) => part.startsWith('.') || part.toLowerCase() === 'node_modules');
}

/** A size in bytes as megabytes, such as `1 MB`. */
function megabytes(bytes: number): string {
  return `${Number((bytes / (1024 * 1024)).toFixed(1))} MB`;
}

/**
 * Reads data files from the content folder, each once per build. A path that leads outside the
 * folder is refused, whether through `..`, an absolute path or a link (symlink), and so is one
 * through a file or folder whose name starts with `.` or is `node_modules`.
 */
export class DataFiles {
  readonly root: string;
  #realRoot: string | undefined;
  #cache = new Map<string, DataFile | Error>();
  #texts = new Map<string, string | Error>();

  constructor(root: string) {
    this.root = resolve(root);
  }

  /**
   * Where a path written in `fromFile` points, relative to the content folder. The path is read
   * from `fromFile`'s folder; `%20` and the like are decoded, and `\` counts as `/`.
   */
  locate(path: string, fromFile: string): Located {
    if (HAS_SCHEME.test(path) || path.startsWith('//')) {
      return { problem: 'is a web address, and plainnib reads these files only from the content folder' };
    }
    let decoded = path;
    try {
      decoded = decodeURIComponent(path);
    } catch {
      // Keep it as written.
    }
    decoded = decoded.replaceAll('\\', '/');
    if (decoded.startsWith('/') || isAbsolute(decoded)) {
      return { problem: `is an absolute path. Write it relative to ${fromFile}, inside the content folder` };
    }
    const fromDir = posix.dirname(fromFile);
    const file = posix.normalize(posix.join(fromDir === '.' ? '' : fromDir, decoded));
    if (file === '..' || file.startsWith('../')) return { problem: 'points outside the content folder' };
    if (file === '.' || file.endsWith('/')) return { problem: 'names a folder, not a file' };
    const hidden = hiddenPart(file);
    if (hidden) return { problem: `goes through ${hidden}, ${LEFT_OUT}` };
    return { file };
  }

  /** Reads and parses a file: JSON for `.json`, YAML otherwise. Throws an error worded to follow "the $ref "…"". */
  read(file: string): DataFile {
    let cached = this.#cache.get(file);
    if (!cached) {
      try {
        cached = this.#load(file);
      } catch (error) {
        cached = error as Error;
      }
      this.#cache.set(file, cached);
    }
    if (cached instanceof Error) throw cached;
    return cached;
  }

  /**
   * Reads a file as text, such as one a page includes. A file over `maxBytes` is refused. Throws an
   * error worded to follow the path, as `read` does.
   */
  readText(file: string, maxBytes: number): string {
    const key = `${maxBytes}:${file}`;
    let cached = this.#texts.get(key);
    if (cached === undefined) {
      try {
        const real = this.#real(file);
        if (statSync(real).size > maxBytes) {
          throw new Error(`points to ${file}, which is larger than ${megabytes(maxBytes)}, the most a file read here can be`);
        }
        cached = readFileSync(real, 'utf8').replace(/^﻿/, '');
      } catch (error) {
        cached = error as Error;
      }
      this.#texts.set(key, cached);
    }
    if (cached instanceof Error) throw cached;
    return cached;
  }

  /**
   * Reads at most `maxBytes` from the start of a file, such as an image's header, and says
   * whether that is the whole file. Throws an error worded to follow the path, as `read` does.
   */
  readStart(file: string, maxBytes: number): { bytes: Uint8Array; whole: boolean } {
    const handle = openSync(this.#real(file), 'r');
    try {
      const size = fstatSync(handle).size;
      const bytes = new Uint8Array(Math.min(size, maxBytes));
      let read = 0;
      while (read < bytes.length) {
        const count = readSync(handle, bytes, read, bytes.length - read, read);
        if (count === 0) break;
        read += count;
      }
      return { bytes: bytes.subarray(0, read), whole: read === size };
    } finally {
      closeSync(handle);
    }
  }

  /**
   * The real path of a file of the folder, after following links. Throws when it isn't there, isn't
   * a file, or leads outside the folder or through a name the build leaves out.
   */
  #real(file: string): string {
    const full = join(this.root, ...file.split('/'));
    let real: string;
    try {
      real = realpathSync(full);
    } catch {
      throw new Error(`points to ${file}, which isn't there`);
    }
    this.#realRoot ??= realpathSync(this.root);
    const inside = relative(this.#realRoot, real);
    if (inside === '' || inside === '..' || inside.startsWith(`..${sep}`) || isAbsolute(inside)) {
      throw new Error(`points to ${file}, which is a link to a file outside the content folder`);
    }
    const hidden = hiddenPart(inside.split(sep).join('/'));
    if (hidden) throw new Error(`points to ${file}, which leads through a link to ${hidden}, ${LEFT_OUT}`);
    if (!statSync(real).isFile()) throw new Error(`points to ${file}, which isn't a file`);
    return real;
  }

  #load(file: string): DataFile {
    const real = this.#real(file);
    if (statSync(real).size > MAX_DATA_FILE_BYTES) {
      throw new Error(`points to ${file}, which is larger than ${megabytes(MAX_DATA_FILE_BYTES)}, the most a data file read here can be`);
    }
    const text = readFileSync(real, 'utf8').replace(/^﻿/, '');
    const json = /\.json$/i.test(file);
    try {
      return { file, text, data: json ? JSON.parse(text) : parseYaml(text) };
    } catch (error) {
      const problem = error as { message: string; linePos?: { line: number }[] };
      const line = problem.linePos?.[0]?.line ?? /\(line (\d+) column \d+\)/.exec(problem.message)?.[1];
      const reason = problem.message.split('\n')[0]?.replace(/\s*\(line \d+ column \d+\)/, '').replace(/ at line \d+, column \d+:?$/, '');
      throw new Error(`points to ${file}, which isn't valid ${json ? 'JSON' : 'YAML'}${line ? ` (line ${line})` : ''}: ${reason}`);
    }
  }
}
