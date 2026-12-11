import type { DataFiles } from '../schema/files.ts';
import { isObject, resolveRef, type SchemaSource } from '../schema/resolve.ts';

/*
 * Following the `$ref`s of an API file outside its schemas: to parameters, messages, channels and
 * the like, in the same file or another one inside the content folder. `$ref`s inside schemas are
 * left for the JSON Schema view, which follows them itself.
 *
 * A `$ref` that leads outside the content folder, to nothing, back to itself, or through more than
 * `MAX_REF_HOPS` other `$ref`s is passed to `warn` once, as `file:line: the $ref "…" …`, and what
 * it stands for is left out, so a broken or hostile file never stops the build.
 */

type Obj = Record<string, unknown>;

/** Where something is written: its file, and its JSON pointer there. */
export interface Here {
  source: SchemaSource;
  pointer: string;
}

/** An object found by following `$ref`s, with where it is written. */
export interface Found extends Here {
  value: Obj;
}

/** How many `$ref`s in a row are followed before giving up. */
export const MAX_REF_HOPS = 32;

/** Follows the `$ref`s of one API file, and those of the files they reach. */
export class RefReader {
  readonly #files: DataFiles;
  readonly #warn: (message: string) => void;
  readonly #beside: readonly string[];
  readonly #warned = new Set<string>();

  /**
   * `beside` names the keys that may be written beside a `$ref` and win over the target's, such
   * as OpenAPI 3.1's `summary` and `description`. Formats whose `$ref`s take no other keys leave it out.
   */
  constructor(files: DataFiles, warn: (message: string) => void, options: { beside?: readonly string[] } = {}) {
    this.#files = files;
    this.#warn = warn;
    this.#beside = options.beside ?? [];
  }

  /** Follows `$ref`s to an object. Broken refs are reported and give `undefined`, as does a value that isn't an object. */
  deref(value: unknown, here: Here): Found | undefined {
    let current = value;
    let { source, pointer } = here;
    const seen = new Set<string>();
    let beside: Obj = {};
    for (let hops = 0; isObject(current) && typeof current.$ref === 'string'; hops++) {
      const ref = current.$ref;
      const target = hops < MAX_REF_HOPS ? resolveRef(ref, source, this.#files) : { problem: 'leads through too many other $refs' };
      if ('problem' in target) {
        this.report(source, ref, target.problem);
        return undefined;
      }
      if (seen.has(target.key)) {
        this.report(source, ref, 'leads back to itself');
        return undefined;
      }
      seen.add(target.key);
      const written: Obj = {};
      for (const key of this.#beside) if (typeof current[key] === 'string') written[key] = current[key];
      beside = { ...written, ...beside };
      current = target.schema;
      source = target.source;
      const fragment = target.key.slice(target.source.file.length + 1);
      pointer = fragment.startsWith('/') ? fragment : '';
    }
    if (!isObject(current)) return undefined;
    return { value: Object.keys(beside).length > 0 ? { ...current, ...beside } : current, source, pointer };
  }

  /** Passes on a problem with a `$ref`, once for each `$ref` of each file, as `file:line: the $ref "…" problem.` */
  report(source: SchemaSource, ref: string, problem: string): void {
    const id = `${source.file}#${ref}`;
    if (this.#warned.has(id)) return;
    this.#warned.add(id);
    const line = refLine(this.#files, source.file, ref);
    this.#warn(`${source.file}${line ? `:${line}` : ''}: the $ref "${ref}" ${problem}.`);
  }
}

/** The top of a file: where its own `#/…` refs start. */
export function topOf(source: SchemaSource): Here {
  return { source, pointer: '' };
}

/** A place inside another, by its keys: `child(here, 'paths', '/orders')`. */
export function child(here: Here, ...keys: string[]): Here {
  return { source: here.source, pointer: here.pointer + keys.map((key) => `/${key.replaceAll('~', '~0').replaceAll('/', '~1')}`).join('') };
}

/** Each item of a list, with where it is written. */
export function listAt(list: unknown, here: Here, key: string): { raw: unknown; here: Here }[] {
  if (!Array.isArray(list)) return [];
  return list.map((raw, i) => ({ raw, here: child(here, key, String(i)) }));
}

/** Text from a file, or `undefined` when there is none. */
export function words(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

/** A string, number or true/false from a file as text, or `undefined` for anything else. */
export function scalarText(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return undefined;
}

/** The line of a file where a `$ref` is written, found by looking for it in the text. */
export function refLine(files: DataFiles, file: string, ref: string): number | undefined {
  let text: string;
  try {
    text = files.read(file).text;
  } catch {
    return undefined;
  }
  const quoted = JSON.stringify(ref);
  const at = text.split('\n').findIndex((line) => line.includes('$ref') && (line.includes(quoted) || line.includes(ref)));
  return at === -1 ? undefined : at + 1;
}
