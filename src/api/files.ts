import { CONFIG_FILE } from '../config.ts';
import type { DataFile, DataFiles } from '../schema/files.ts';

/*
 * The API files of a build: each read once, however many entries and pages use it, and read
 * again on the next build, so the dev server shows a file's changes. Every file must be inside the
 * content folder, as must every file a `$ref` reaches (see src/schema/files.ts).
 */

/**
 * Reads the API files of a build, each once, for the pages of every API setting and for
 * components that show part of one, such as `<APIOperation>`. Warnings are passed on once each,
 * however many pages or views repeat them.
 */
export class ApiFiles {
  readonly files: DataFiles;
  readonly #made = new Map<string, { value: unknown } | { error: unknown }>();
  readonly #heard = new Set<string>();
  readonly #warn: (message: string) => void;

  constructor(files: DataFiles, warn: (message: string) => void) {
    this.files = files;
    this.#warn = warn;
  }

  /** Passes a warning on, unless it already was. */
  readonly warn = (message: string): void => {
    if (this.#heard.has(message)) return;
    this.#heard.add(message);
    this.#warn(message);
  };

  /**
   * What `read` makes of a file, written relative to the content folder, made once per build for
   * each `kind` of reading, such as `openapi`. An error it throws is thrown again each time.
   */
  once<T>(kind: string, file: string, read: () => T): T {
    const key = `${kind}\n${this.located(file)}`;
    let found = this.#made.get(key);
    if (!found) {
      try {
        found = { value: read() };
      } catch (error) {
        found = { error };
      }
      this.#made.set(key, found);
    }
    if ('error' in found) throw found.error;
    return found.value as T;
  }

  /** A file written relative to the content folder, as one name for it: `api/./openapi.yaml` is `api/openapi.yaml`. */
  located(file: string): string {
    const located = this.files.locate(file, CONFIG_FILE);
    return 'problem' in located ? file : located.file;
  }
}

/**
 * Reads an API file that a setting names, relative to the content folder: JSON for `.json`, YAML
 * otherwise. Throws an error naming the file when it is outside the folder, isn't there or can't
 * be parsed, such as `The OpenAPI file api/shop.yaml isn't there.`, with `kind` naming the format.
 */
export function readApiFile(kind: string, file: string, files: DataFiles): DataFile {
  const located = files.locate(file, CONFIG_FILE);
  if ('problem' in located) throw new Error(`The ${kind} file "${file}" ${located.problem}.`);
  try {
    return files.read(located.file);
  } catch (error) {
    const message = (error as Error).message;
    const prefix = `points to ${located.file}, which `;
    const problem = message.startsWith(prefix) ? message.slice(prefix.length) : `can't be read: ${message}`;
    throw new Error(`The ${kind} file ${located.file} ${problem}.`);
  }
}
