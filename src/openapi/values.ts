import type { DataFiles } from '../schema/files.ts';
import { isObject, resolveRef, type SchemaSource } from '../schema/resolve.ts';
import type { ApiExample, ApiSchema } from './model.ts';

/*
 * Values for the code samples and the "Try it" panel: the examples a file gives, or values made
 * up from a schema by its type, and a few facts about a schema (its type, its fields, whether it
 * is a file). Schemas are read here only as far as these need; the JSON Schema view shows them.
 */

type Obj = Record<string, unknown>;

/** A request leaves out read-only fields; a response leaves out write-only ones. */
export type Direction = 'request' | 'response';

const SKIP = Symbol('skip');
type Made = unknown;

const MAX_HOPS = 32;
/** How deep a made-up value goes, and how many values it may hold, so a huge schema still gives a short sample. */
const MAX_DEPTH = 8;
const MAX_VALUES = 300;
/** How many values a copy of an example may hold. */
const MAX_COPY = 10_000;

/** Made-up strings for each `format`, all fixed so builds stay the same. */
const STRING_FORMATS: Record<string, string> = {
  'date-time': '2026-01-01T12:00:00Z',
  date: '2026-01-01',
  time: '12:00:00Z',
  duration: 'P1D',
  email: 'user@example.com',
  'idn-email': 'user@example.com',
  hostname: 'example.com',
  'idn-hostname': 'example.com',
  ipv4: '192.0.2.1',
  ipv6: '2001:db8::1',
  uri: 'https://example.com',
  url: 'https://example.com',
  iri: 'https://example.com',
  'uri-reference': '/example',
  'iri-reference': '/example',
  'uri-template': 'https://example.com/{id}',
  uuid: 'f81d4fae-7dec-11d0-a765-00a0c91e6bf6',
  byte: 'aGVsbG8=',
  binary: '',
  password: 'password',
  'json-pointer': '/example',
  'relative-json-pointer': '0',
  regex: '^.*$',
};

/** The first example given, as a JSON-safe copy, else a value made up from the schema. */
export function exampleValue(examples: ApiExample[], schema: ApiSchema | undefined, files: DataFiles | undefined, direction: Direction = 'request'): unknown {
  const given = examples.find((example) => Object.hasOwn(example, 'value'));
  if (given) return plain(given.value);
  return sampleValue(schema, files, direction);
}

/**
 * A value made up from a schema: its `const`, first example, default or first allowed value when
 * it has one, else a value of its type (`format` picks the string). `$ref`s are followed; a schema
 * that refers back to itself stops there. `undefined` when nothing can be made.
 */
export function sampleValue(schema: ApiSchema | undefined, files: DataFiles | undefined, direction: Direction = 'request'): unknown {
  if (!schema) return undefined;
  const made = make(schema.schema, schema.source, { files, direction, count: 0 }, 0, new Set());
  return made === SKIP ? undefined : made;
}

interface MakeState {
  files: DataFiles | undefined;
  direction: Direction;
  count: number;
}

function make(input: unknown, from: SchemaSource, state: MakeState, depth: number, open: Set<unknown>): Made {
  const opened: unknown[] = [];
  const enter = (key: unknown) => {
    open.add(key);
    opened.push(key);
  };
  try {
    let schema = input;
    let source = from;
    for (let hops = 0; isObject(schema) && typeof schema.$ref === 'string'; hops++) {
      if (hops >= MAX_HOPS) return SKIP;
      const target = resolveRef(schema.$ref, source, state.files);
      if ('problem' in target || open.has(target.key)) return SKIP;
      enter(target.key);
      const { $ref: _, ...beside } = schema;
      schema = Object.keys(beside).length > 0 && isObject(target.schema) ? { ...target.schema, ...beside } : target.schema;
      source = target.source;
    }
    if (schema === true) return {};
    if (!isObject(schema) || open.has(schema)) return SKIP;
    enter(schema);
    if (depth > MAX_DEPTH || ++state.count > MAX_VALUES) return SKIP;
    if (depth > 0 && (state.direction === 'request' ? schema.readOnly === true : schema.writeOnly === true)) return SKIP;

    if (Object.hasOwn(schema, 'const')) return plain(schema.const);
    if (Array.isArray(schema.examples) && schema.examples.length > 0) return plain(schema.examples[0]);
    if (Object.hasOwn(schema, 'example')) return plain(schema.example);
    if (Object.hasOwn(schema, 'default')) return plain(schema.default);
    if (Array.isArray(schema.enum) && schema.enum.length > 0) return plain(schema.enum[0]);

    const inner = (sub: unknown, level = depth + 1) => make(sub, source, state, level, open);
    if (Array.isArray(schema.allOf) && schema.allOf.length > 0) {
      const { allOf, ...rest } = schema;
      return combine([...allOf.map((part) => inner(part, depth)), hasShape(rest) ? inner(rest, depth) : SKIP]);
    }
    for (const key of ['oneOf', 'anyOf'] as const) {
      const options = schema[key];
      if (!Array.isArray(options) || options.length === 0) continue;
      const { [key]: _, ...rest } = schema;
      return combine([hasShape(rest) ? inner(rest, depth) : SKIP, inner(options[0], depth)]);
    }

    const type = typeOf(schema);
    switch (type) {
      case 'object': {
        const entries: [string, unknown][] = [];
        if (isObject(schema.properties)) {
          for (const [name, sub] of Object.entries(schema.properties)) {
            const value = inner(sub);
            if (value !== SKIP) entries.push([name, value]);
          }
        } else if (isObject(schema.additionalProperties)) {
          const value = inner(schema.additionalProperties);
          if (value !== SKIP) entries.push(['key', value]);
        }
        return Object.fromEntries(entries);
      }
      case 'array': {
        const tuple = Array.isArray(schema.prefixItems) ? schema.prefixItems : Array.isArray(schema.items) ? schema.items : undefined;
        if (tuple) return tuple.map((sub) => inner(sub)).map((value) => (value === SKIP ? null : value));
        if (schema.items === undefined) return [];
        const item = inner(schema.items);
        return item === SKIP ? [] : [item];
      }
      case 'string':
        return stringSample(schema);
      case 'integer':
      case 'number':
        return numberSample(schema, type);
      case 'boolean':
        return true;
      case 'null':
        return null;
      default:
        return {};
    }
  } finally {
    for (const key of opened) open.delete(key);
  }
}

/** Objects made from parts are merged; otherwise the last value made wins. */
function combine(values: Made[]): Made {
  let merged: Obj | undefined;
  let other: Made = SKIP;
  for (const value of values) {
    if (isObject(value)) merged = { ...merged, ...value };
    else if (value !== SKIP) other = value;
  }
  return merged ?? other;
}

/** Whether a schema says anything about its value's shape, beyond `allOf`, `oneOf` or `anyOf`. */
function hasShape(schema: Obj): boolean {
  return ['type', 'properties', 'additionalProperties', 'items', 'prefixItems', 'format', 'const', 'enum', 'example', 'examples', 'default'].some((key) =>
    Object.hasOwn(schema, key),
  );
}

function stringSample(schema: Obj): string {
  if (typeof schema.format === 'string' && Object.hasOwn(STRING_FORMATS, schema.format)) return STRING_FORMATS[schema.format] ?? '';
  if (schema.contentEncoding === 'base64') return 'aGVsbG8=';
  if (typeof schema.contentMediaType === 'string') return '';
  let value = 'string';
  if (typeof schema.minLength === 'number' && schema.minLength > value.length) value = value.padEnd(Math.min(schema.minLength, 64), 'x');
  if (typeof schema.maxLength === 'number' && schema.maxLength >= 0 && schema.maxLength < value.length) value = value.slice(0, schema.maxLength);
  return value;
}

function numberSample(schema: Obj, type: 'integer' | 'number'): number {
  let value = 0;
  if (typeof schema.minimum === 'number') value = schema.minimum + (schema.exclusiveMinimum === true ? 1 : 0);
  else if (typeof schema.exclusiveMinimum === 'number') value = schema.exclusiveMinimum + 1;
  else if (typeof schema.maximum === 'number' && schema.maximum < 0) value = schema.maximum - (schema.exclusiveMaximum === true ? 1 : 0);
  else if (typeof schema.exclusiveMaximum === 'number' && schema.exclusiveMaximum <= 0) value = schema.exclusiveMaximum - 1;
  return type === 'integer' ? Math.ceil(value) : value;
}

/**
 * A schema's type: `type` (the first that isn't `null` when there are several), or what its
 * keywords imply, such as `object` for one with `properties`.
 */
export function typeOf(schema: Obj): string | undefined {
  if (typeof schema.type === 'string') return schema.type;
  if (Array.isArray(schema.type)) {
    const types = schema.type.filter((type) => typeof type === 'string');
    return types.find((type) => type !== 'null') ?? types[0];
  }
  if (isObject(schema.properties) || isObject(schema.additionalProperties) || Array.isArray(schema.required)) return 'object';
  if (schema.items !== undefined || Array.isArray(schema.prefixItems)) return 'array';
  if (typeof schema.format === 'string' || typeof schema.minLength === 'number' || typeof schema.pattern === 'string') return 'string';
  if (typeof schema.minimum === 'number' || typeof schema.maximum === 'number') return 'number';
  return undefined;
}

/**
 * A JSON-safe copy of a value from the file: what isn't JSON becomes `null`, a value that holds
 * itself (YAML can do that) stops there, and a very large one is cut short.
 */
export function plain(value: unknown): unknown {
  let budget = MAX_COPY;
  const seen = new Set<object>();
  const copy = (item: unknown): unknown => {
    if (--budget < 0) return null;
    if (item === null || typeof item === 'string' || typeof item === 'boolean') return item;
    if (typeof item === 'number') return Number.isFinite(item) ? item : null;
    if (typeof item === 'bigint') return item.toString();
    if (item instanceof Date) return Number.isNaN(item.getTime()) ? null : item.toISOString();
    if (typeof item !== 'object' || seen.has(item)) return null;
    seen.add(item);
    try {
      if (Array.isArray(item)) return item.map(copy);
      // fromEntries makes a key such as `__proto__` an ordinary key.
      return Object.fromEntries(Object.entries(item).map(([key, inner]) => [key, copy(inner)]));
    } finally {
      seen.delete(item);
    }
  };
  return copy(value);
}

// ---- Facts about a schema ----------------------------------------------------------------------

/** What the samples and the panel need to know about a schema. */
export interface SchemaFacts {
  /** `string`, `integer`, `array` and so on; `''` when the schema doesn't say. */
  type: string;
  /** For a list, its items' type. */
  itemType?: string;
  format?: string;
  enum?: unknown[];
  /** A file's contents: `format: binary`, or `contentMediaType` without `contentEncoding`. For a list, its items are. */
  file: boolean;
  readOnly: boolean;
  writeOnly: boolean;
}

/** The facts of a schema, through its `$ref`s and `allOf`. */
export function schemaFacts(schema: ApiSchema | undefined, files: DataFiles | undefined): SchemaFacts {
  const facts: SchemaFacts = { type: '', file: false, readOnly: false, writeOnly: false };
  const flat = schema && flatten(schema.schema, schema.source, files);
  if (!flat) return facts;
  const { value } = flat;
  facts.type = typeOf(value) ?? '';
  if (typeof value.format === 'string') facts.format = value.format;
  if (Array.isArray(value.enum)) facts.enum = plain(value.enum) as unknown[];
  facts.readOnly = value.readOnly === true;
  facts.writeOnly = value.writeOnly === true;
  facts.file = isFile(value);
  if (facts.type === 'array' && value.items !== undefined && !Array.isArray(value.items)) {
    const items = schemaFacts({ schema: value.items, source: flat.source }, files);
    if (items.type) facts.itemType = items.type;
    if (items.file) facts.file = true;
  }
  return facts;
}

function isFile(schema: Obj): boolean {
  return schema.format === 'binary' || (typeof schema.contentMediaType === 'string' && schema.contentEncoding === undefined);
}

/** A field of an object schema, for form and multipart bodies. */
export interface SchemaField {
  name: string;
  schema: ApiSchema;
  required: boolean;
}

/** The fields of an object schema, through its `$ref`s and `allOf`, in order. */
export function objectFields(schema: ApiSchema | undefined, files: DataFiles | undefined): SchemaField[] {
  if (!schema) return [];
  const fields = new Map<string, ApiSchema>();
  const required = new Set<string>();
  const visit = (raw: unknown, from: SchemaSource, depth: number, seen: Set<string>) => {
    const found = follow(raw, from, files, seen);
    if (!found || depth > MAX_DEPTH) return;
    const { value, source } = found;
    if (Array.isArray(value.allOf)) for (const part of value.allOf) visit(part, source, depth + 1, seen);
    if (isObject(value.properties)) {
      for (const [name, sub] of Object.entries(value.properties)) fields.set(name, { schema: sub, source });
    }
    if (Array.isArray(value.required)) for (const name of value.required) if (typeof name === 'string') required.add(name);
  };
  visit(schema.schema, schema.source, 0, new Set());
  return [...fields].map(([name, field]) => ({ name, schema: field, required: required.has(name) }));
}

/** A schema with its `$ref`s followed and its `allOf` parts merged into it, one level down: for its `default`, `enum` and the like. */
export function flatSchema(schema: ApiSchema | undefined, files: DataFiles | undefined): { value: Record<string, unknown>; source: SchemaSource } | undefined {
  return schema && flatten(schema.schema, schema.source, files);
}

/** A schema with its `$ref`s followed and its `allOf` parts merged into it, one level down. */
function flatten(raw: unknown, from: SchemaSource, files: DataFiles | undefined): { value: Obj; source: SchemaSource } | undefined {
  const seen = new Set<string>();
  const found = follow(raw, from, files, seen);
  if (!found || !Array.isArray(found.value.allOf)) return found;
  let merged: Obj = {};
  for (const part of found.value.allOf) {
    const flat = follow(part, found.source, files, seen);
    if (flat) merged = { ...merged, ...flat.value };
  }
  const { allOf: _, ...own } = found.value;
  return { value: { ...merged, ...own }, source: found.source };
}

/** Follows `$ref`s to an object schema. */
function follow(raw: unknown, from: SchemaSource, files: DataFiles | undefined, seen: Set<string>): { value: Obj; source: SchemaSource } | undefined {
  let schema = raw;
  let source = from;
  for (let hops = 0; isObject(schema) && typeof schema.$ref === 'string'; hops++) {
    if (hops >= MAX_HOPS) return undefined;
    const target = resolveRef(schema.$ref, source, files);
    if ('problem' in target || seen.has(target.key)) return undefined;
    seen.add(target.key);
    schema = target.schema;
    source = target.source;
  }
  return isObject(schema) ? { value: schema, source } : undefined;
}
