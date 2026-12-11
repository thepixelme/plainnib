import { posix } from 'node:path';
import type { Found, RefReader } from '../api/refs.ts';
import { MAX_NESTING } from '../limits.ts';
import { isObject } from '../schema/resolve.ts';

/*
 * Traits, which AsyncAPI applies to operations and messages before anything else reads them: each
 * trait is merged into those before it with JSON Merge Patch (RFC 7396), in the order they are
 * listed, and the object's own keys are merged in last, so a trait never overrides what the object
 * says itself. Where both sides hold an object, the two are merged key by key, as Merge Patch does;
 * when one side is a `$ref` and the other isn't, the `$ref` is followed first, so a trait's headers
 * and a message's own are merged as the schemas they stand for. When both are `$ref`s, the object's
 * own wins whole, as Merge Patch over the file's text would have it, so a `$ref` to a channel stays
 * one. A list, such as `tags`, is replaced whole.
 */

type Obj = Record<string, unknown>;

/**
 * An operation or message with its traits applied, as one object whose `$ref`s are all read from
 * `target`'s file. A trait written in another file has its `$ref`s rewritten to point to the same
 * places from there, so a `$ref` that leads outside the content folder still does.
 */
export function applyTraits(target: Found, traits: Found[], refs: RefReader): Obj {
  const file = target.source.file;
  const here = { source: target.source, pointer: '' };
  /** A value with a `$ref` followed to what it stands for, read from `file`; the value itself when the `$ref` is broken. */
  const followed = (value: Obj): Obj => {
    if (!isRef(value)) return value;
    const found = refs.deref(value, here);
    return found ? (rebase(found.value, found.source.file, file) as Obj) : value;
  };
  const merge = (base: Obj, patch: Obj, depth: number): Obj => {
    const result = new Map(Object.entries(base));
    for (const [key, value] of Object.entries(patch)) {
      const earlier = result.get(key);
      if (value === null) result.delete(key);
      else if (isObject(earlier) && isObject(value) && !(isRef(earlier) && isRef(value)) && depth < MAX_NESTING) {
        result.set(key, merge(followed(earlier), followed(value), depth + 1));
      } else result.set(key, value);
    }
    // fromEntries makes a key such as `__proto__` an ordinary key.
    return Object.fromEntries(result);
  };
  const { traits: _, ...own } = target.value;
  let merged: Obj = {};
  for (const trait of traits) merged = merge(merged, rebase(trait.value, trait.source.file, file) as Obj, 0);
  return merge(merged, own, 0);
}

const isRef = (value: Obj): boolean => typeof value.$ref === 'string';

/**
 * A value from file `from` with each `$ref` in it rewritten to be read from file `to`: `#/a` in
 * `api/traits.yaml`, read from `api/events.yaml`, is `traits.yaml#/a`. Web addresses and absolute
 * paths are left as they are, since they are refused wherever they are read from.
 */
export function rebase(value: unknown, from: string, to: string): unknown {
  if (from === to) return value;
  const copies = new Map<object, unknown>();
  const copy = (item: unknown, depth: number): unknown => {
    if (typeof item !== 'object' || item === null || depth > MAX_NESTING) return item;
    const earlier = copies.get(item);
    if (earlier !== undefined) return earlier;
    if (Array.isArray(item)) {
      const list: unknown[] = [];
      copies.set(item, list);
      for (const inner of item) list.push(copy(inner, depth + 1));
      return list;
    }
    const object: Obj = {};
    copies.set(item, object);
    for (const [key, inner] of Object.entries(item)) {
      const moved = key === '$ref' && typeof inner === 'string' ? movedRef(inner, from, to) : copy(inner, depth + 1);
      Object.defineProperty(object, key, { value: moved, enumerable: true, writable: true, configurable: true });
    }
    return object;
  };
  return copy(value, 0);
}

/** A `$ref` written in file `from`, as file `to` would write it. */
function movedRef(ref: string, from: string, to: string): string {
  const hash = ref.indexOf('#');
  const path = hash === -1 ? ref : ref.slice(0, hash);
  const fragment = hash === -1 ? '' : ref.slice(hash);
  if (/^[a-z][a-z\d+.-]*:/i.test(path) || path.startsWith('/') || path.startsWith('\\')) return ref;
  let decoded = path;
  try {
    decoded = decodeURIComponent(path);
  } catch {
    // Keep it as written, as the reader of files does.
  }
  decoded = decoded.replaceAll('\\', '/');
  if (decoded.startsWith('/')) return ref;
  const target = decoded === '' ? from : posix.normalize(posix.join(posix.dirname(from), decoded));
  // Written so that reading it decodes it back to the same path, and a `#` in a name isn't read as the fragment.
  return `${relativePath(posix.dirname(to), target).replaceAll('%', '%25').replaceAll('#', '%23')}${fragment}`;
}

/**
 * The path to `file` from the folder `folder`, both relative to the content folder. `file` may
 * start with `..`, when it is outside; the path keeps it outside. Worked out from the names alone,
 * since `path.relative` would read them from the current folder, and stop at the top of the disk.
 */
function relativePath(folder: string, file: string): string {
  const from = folder === '.' || folder === '' ? [] : folder.split('/');
  const to = file.split('/');
  let same = 0;
  while (same < from.length && same < to.length && from[same] === to[same] && to[same] !== '..') same++;
  return [...from.slice(same).map(() => '..'), ...to.slice(same)].join('/');
}
