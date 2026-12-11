import { posix } from 'node:path';
import type { Found, RefReader } from '../api/refs.ts';
import { MAX_NESTING } from '../limits.ts';
import { isObject } from '../schema/resolve.ts';

/*
 * Traits, which AsyncAPI applies to operations and messages before anything else reads them: each
 * trait is merged into those before it with JSON Merge Patch (RFC 7396), in the order they are
 * listed, and the object's own keys are merged in last, so a trait never overrides what the object
 * says itself. Where both sides hold an object, the two are merged key by key, as Merge Patch does.
 * A list, such as `tags`, is replaced whole.
 *
 * Traits are shallow: they fill in the object's own keys, such as its headers or bindings. So for
 * those keys alone, when one side is a `$ref` and the other isn't, the `$ref` is followed first,
 * and a trait's headers and a message's own are merged as the schemas they stand for. Deeper down,
 * and when both sides are `$ref`s, the object's own value wins whole, as Merge Patch over the
 * file's text would have it, so a `$ref` to a channel stays one, and schemas that refer to
 * themselves are never followed round and round. A value that holds itself (YAML can do that) is
 * merged once on each way down, and the whole merge has a budget of keys; past it, the object's
 * own values are kept as they are, and `tooLarge` hears of it once.
 */

type Obj = Record<string, unknown>;

/** How many keys the traits of one operation or message may merge in all, before the rest is left as the object has it. */
export const MOST_TRAIT_KEYS = 10_000;

/**
 * An operation or message with its traits applied, as one object whose `$ref`s are all read from
 * `target`'s file. A trait written in another file has its `$ref`s rewritten to point to the same
 * places from there, so a `$ref` that leads outside the content folder still does. `tooLarge`
 * hears, once, when the merge runs past `MOST_TRAIT_KEYS` keys.
 */
export function applyTraits(target: Found, traits: Found[], refs: RefReader, tooLarge: () => void = () => {}): Obj {
  const file = target.source.file;
  const here = { source: target.source, pointer: '' };
  /** A value with a `$ref` followed to what it stands for, read from `file`; the value itself when the `$ref` is broken. */
  const followed = (value: Obj): Obj => {
    if (!isRef(value)) return value;
    const found = refs.deref(value, here);
    return found ? (rebase(found.value, found.source.file, file) as Obj) : value;
  };
  let left = MOST_TRAIT_KEYS;
  let heard = false;
  /** The pairs of objects being merged on the way down to the current one. */
  const merging = new Map<Obj, Set<Obj>>();
  const merge = (base: Obj, patch: Obj, depth: number): Obj => {
    const result = new Map(Object.entries(base));
    const entries = Object.entries(patch);
    left -= result.size + entries.length;
    for (const [key, value] of entries) {
      const earlier = result.get(key);
      if (value === null) {
        result.delete(key);
        continue;
      }
      if (!isObject(earlier) || !isObject(value) || depth >= MAX_NESTING) {
        result.set(key, value);
        continue;
      }
      // A `$ref` is followed only for the object's own keys, and only when the other side isn't one too.
      if ((isRef(earlier) || isRef(value)) && (depth > 0 || (isRef(earlier) && isRef(value)))) {
        result.set(key, value);
        continue;
      }
      const from = followed(earlier);
      const onto = followed(value);
      // The same two objects again on the way down: values that hold themselves.
      if (merging.get(from)?.has(onto)) {
        result.set(key, value);
        continue;
      }
      if (left <= 0) {
        if (!heard) tooLarge();
        heard = true;
        result.set(key, value);
        continue;
      }
      const pairs = merging.get(from) ?? new Set<Obj>();
      merging.set(from, pairs.add(onto));
      result.set(key, merge(from, onto, depth + 1));
      pairs.delete(onto);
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
