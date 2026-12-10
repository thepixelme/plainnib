import type { DataFiles } from './files.ts';

/** Where a schema was found: the file it is in, and the document its `#/…` refs point into. */
export interface SchemaSource {
  /** The file, relative to the content folder. Refs to other files are read from its folder. */
  file: string;
  /**
   * The document `#/…` points into: usually the whole file, but for a schema inside another
   * file, such as an MCP tool's `inputSchema`, that schema alone.
   */
  document: unknown;
  /** What a `$ref` to the document's root calls it, when the document isn't the whole file. Default: the file's name. */
  name?: string;
}

/** A `$ref` followed to its target. */
export interface Resolved {
  schema: unknown;
  source: SchemaSource;
  /** Names the target uniquely, as `file#pointer`, to spot a schema that refers back to itself. */
  key: string;
  /** The target's own name: the last part of its pointer, or the file's name. */
  name: string;
}

export const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Follows a `$ref`: `#/$defs/Order` and any other JSON pointer (with `~0` and `~1`), `#name` for
 * an `$anchor`, and a relative path to another file with or without a `#…` part. Returns why it
 * can't, worded to follow "the $ref "…"". Without `files`, only refs inside the document work.
 */
export function resolveRef(ref: string, from: SchemaSource, files: DataFiles | undefined): Resolved | { problem: string } {
  const hash = ref.indexOf('#');
  const path = hash === -1 ? ref : ref.slice(0, hash);
  const fragment = hash === -1 ? '' : ref.slice(hash + 1);
  let source = from;
  if (path !== '') {
    if (!files) return { problem: 'points to another file, which can\'t be read here' };
    const located = files.locate(path, from.file);
    if ('problem' in located) return located;
    try {
      source = { file: located.file, document: files.read(located.file).data };
    } catch (error) {
      return { problem: (error as Error).message };
    }
  }
  let decoded = fragment;
  try {
    decoded = decodeURIComponent(fragment);
  } catch {
    // Keep it as written.
  }
  const fileName = source.file.split('/').at(-1)?.replace(/\.(?:schema\.)?(?:json|ya?ml)$/i, '') ?? source.file;
  if (decoded === '' || decoded.startsWith('/')) {
    const parts = decoded === '' ? [] : decoded.slice(1).split('/').map((part) => part.replaceAll('~1', '/').replaceAll('~0', '~'));
    const schema = pointTo(source.document, parts);
    if (schema === undefined) return { problem: `points to nothing in ${source.file}` };
    const key = `${source.file}#${parts.map((part) => `/${part.replaceAll('~', '~0').replaceAll('/', '~1')}`).join('')}`;
    return { schema, source, key, name: parts.at(-1) ?? source.name ?? fileName };
  }
  const anchored = findAnchor(source.document, decoded);
  if (anchored === undefined) return { problem: `points to nothing in ${source.file}: no schema there has "$anchor": "${decoded}"` };
  return { schema: anchored, source, key: `${source.file}#${decoded}`, name: decoded };
}

/** The value a JSON pointer's parts lead to, looking only at a value's own keys. */
function pointTo(document: unknown, parts: string[]): unknown {
  let value = document;
  for (const part of parts) {
    if (Array.isArray(value) && /^(?:0|[1-9]\d*)$/.test(part)) value = value[Number(part)];
    else if (isObject(value) && Object.hasOwn(value, part)) value = value[part];
    else return undefined;
  }
  return value;
}

/**
 * The schema with `"$anchor": name`, or draft 07's `"$id": "#name"`: the first in the document's
 * order. It keeps its own list of what is left to look at, so a document of any depth can be searched.
 */
function findAnchor(document: unknown, name: string): unknown {
  const seen = new Set<unknown>();
  const left: unknown[] = [document];
  while (left.length > 0) {
    const value = left.pop();
    if (typeof value !== 'object' || value === null || seen.has(value)) continue;
    seen.add(value);
    if (isObject(value) && (value.$anchor === name || value.$id === `#${name}`)) return value;
    const children = Object.values(value);
    for (let i = children.length - 1; i >= 0; i--) left.push(children[i]);
  }
  return undefined;
}
