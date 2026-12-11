import { CONFIG_FILE } from '../config.ts';
import { MAX_DATA_FILE_BYTES } from '../limits.ts';
import { firstLineOf, hasHtml } from '../markdown/expand.ts';
import type { DataFile, DataFiles } from '../schema/files.ts';

/*
 * The API files of a build: each read once, however many entries and pages use it, and read
 * again on the next build, so the dev server shows a file's changes. Every file must be inside the
 * content folder, as must every file a `$ref` reaches (see src/schema/files.ts).
 *
 * Pages show HTML in a file's descriptions as text, whichever reader made them. The build warns
 * once for each file that has any, once every page is made, saying how many descriptions and the
 * first line it can find one on, rather than once for each description or each page that shows it.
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
  /** The files read with `once`, by the one name `located` gives each. */
  readonly #apiFiles = new Set<string>();
  /** Whether each description noted so far has HTML in it, by its text. */
  readonly #html = new Map<string, boolean>();
  /** Each API file's descriptions with HTML in them, without the spaces at either end. */
  readonly #withHtml = new Map<string, Set<string>>();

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
    const located = this.located(file);
    this.#apiFiles.add(located);
    const key = `${kind}\n${located}`;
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

  /**
   * Hears of a description a page shows from `file`, as `fileMarkdown` reads it, so `warnHtml`
   * can warn about the file when the description has HTML in it. A description from a file that
   * isn't an API file, such as the tools file `<McpTools>` reads, is passed over.
   */
  noteDescription(file: string, description: string): void {
    if (!description.includes('<') || !this.#apiFiles.has(file)) return;
    let html = this.#html.get(description);
    if (html === undefined) {
      html = hasHtml(description);
      this.#html.set(description, html);
    }
    if (!html) return;
    const found = this.#withHtml.get(file) ?? new Set<string>();
    this.#withHtml.set(file, found.add(description.trim()));
  }

  /**
   * Warns once for each API file with HTML in the descriptions pages show from it, saying how many
   * and the first line it can find one on, such as `api/shop.yaml:12: 3 descriptions have HTML in
   * them, …`. Called once every page is made, so each file's count is whole.
   */
  warnHtml(): void {
    for (const [file, descriptions] of this.#withHtml) {
      const line = this.#firstLine(file, descriptions);
      const count = descriptions.size;
      const which = count === 1 ? 'a description has HTML in it' : `${count.toLocaleString('en-US')} descriptions have HTML in them`;
      this.warn(`${file}${line === undefined ? '' : `:${line}`}: ${which}, which pages show as text. Write Markdown instead.`);
    }
    this.#withHtml.clear();
  }

  /**
   * The first line of an API file with one of `descriptions` on it: in a JSON or YAML file, as a
   * value; in any other, such as a schema in GraphQL's own language, as the first line of one,
   * written alone on its line or in quotes. A description from another file, reached by a `$ref`, has none.
   */
  #firstLine(file: string, descriptions: Set<string>): number | undefined {
    if (/\.(?:json|ya?ml)$/i.test(file)) {
      try {
        return firstLineOf(this.files.read(file), descriptions);
      } catch {
        return undefined;
      }
    }
    let text: string;
    try {
      text = this.files.readText(file, MAX_DATA_FILE_BYTES);
    } catch {
      return undefined;
    }
    const starts = new Set([...descriptions].map((description) => description.split('\n')[0]?.trim() ?? '').filter((start) => start !== ''));
    const at = text.split('\n').findIndex((line) => starts.has(line.trim().replace(/^"{1,3}|"{1,3}$/g, '').trim()));
    return at === -1 ? undefined : at + 1;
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
