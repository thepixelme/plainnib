import { CONFIG_FILE } from '../config.ts';
import type { DataFiles } from '../schema/files.ts';

/*
 * The `frontmatter` setting: a JSON Schema for the keys a site adds to its pages, such as
 * `audience` or `product`. The checks are our own and cover the keywords such a schema mostly
 * needs. The build names any other keyword the schema uses, since nothing checks it.
 */

/**
 * The frontmatter keys plainnib reads itself, in `parsePage`. Keep this in step with it: with
 * a schema set, a key that is neither one of these nor in the schema's `properties` is warned about.
 */
export const BUILT_IN_FRONTMATTER: readonly string[] = ['title', 'description', 'icon', 'image', 'layout', 'actions', 'draft', 'slug', 'feedback', 'staticParams'];

const BUILT_IN = new Set(BUILT_IN_FRONTMATTER);

/** The keywords that are checked. */
const CHECKED = new Set([
  'type', 'required', 'enum', 'const', 'properties', 'items', 'additionalProperties',
  'minimum', 'maximum', 'minLength', 'maxLength', 'pattern',
]);
/** Keywords that describe a value rather than check it, so leaving them unchecked needs no note. */
const DESCRIBING = new Set([
  '$schema', '$id', '$comment', 'title', 'description', 'default', 'examples', 'deprecated', 'readOnly', 'writeOnly', '$defs', 'definitions',
]);
const TYPE_NAMES: Record<string, string> = {
  string: 'text', number: 'a number', integer: 'a whole number', boolean: 'true or false', array: 'a list', object: 'an object', null: 'null',
};

/** A schema read once: `true` allows anything, `false` nothing. */
type Rule = boolean | RuleObject;

interface RuleObject {
  types?: string[];
  required?: string[];
  enum?: unknown[];
  const?: { value: unknown };
  properties?: Map<string, Rule>;
  items?: Rule;
  additionalProperties?: Rule;
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  pattern?: RegExp;
}

export interface FrontmatterSchema {
  /** The file the schema is in: its own, or `plainnib.json` for one written in the settings. */
  file: string;
  root: Rule;
  /** The keywords it uses that aren't checked, each once, in the order they were met. */
  unchecked: string[];
}

/** Something a page's frontmatter breaks: where, as keys and list positions, and what, as a sentence. */
export interface FrontmatterProblem {
  path: (string | number)[];
  message: string;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Reads the `frontmatter` setting: a schema written in the settings, or the path of a JSON or YAML
 * file in the content folder, read with the same rules as other data files. Stops the build when
 * the file can't be read or the schema can't be used.
 */
export function readFrontmatterSchema(setting: string | Record<string, unknown>, files: DataFiles): FrontmatterSchema {
  if (typeof setting !== 'string') return compileFrontmatterSchema(setting, CONFIG_FILE, '/frontmatter');
  const located = files.locate(setting, CONFIG_FILE);
  if ('problem' in located) throw new Error(`${CONFIG_FILE}: "frontmatter" ${located.problem}.`);
  let data: unknown;
  try {
    data = files.read(located.file).data;
  } catch (error) {
    throw new Error(`${CONFIG_FILE}: "frontmatter" ${(error as Error).message}.`);
  }
  return compileFrontmatterSchema(data, located.file, '');
}

/** Reads a schema into rules, compiling each `pattern` once. `pointer` is where the schema sits in `file`. */
export function compileFrontmatterSchema(schema: unknown, file: string, pointer = ''): FrontmatterSchema {
  const unchecked = new Set<string>();
  const open = new Set<object>();
  const at = (where: string) => (where ? `at #${where}` : 'at the top');
  const bad = (where: string, keyword: string, what: string) => new Error(`${file}: "${keyword}" ${at(where)} must be ${what}.`);
  const below = (where: string, ...keys: string[]) => where + keys.map((key) => `/${key.replaceAll('~', '~0').replaceAll('/', '~1')}`).join('');

  const compile = (value: unknown, where: string): Rule => {
    if (typeof value === 'boolean') return value;
    if (!isObject(value)) throw new Error(`${file}: the schema ${at(where)} must be an object, or true or false.`);
    // A YAML file can hold itself through an alias; following it would never end.
    if (open.has(value)) throw new Error(`${file}: the schema ${at(where)} holds itself, through a YAML alias, which a frontmatter schema can't.`);
    open.add(value);
    const rule: RuleObject = {};
    for (const [keyword, raw] of Object.entries(value)) {
      if (!CHECKED.has(keyword)) {
        if (!DESCRIBING.has(keyword)) unchecked.add(keyword);
        continue;
      }
      if (keyword === 'type') {
        const types = typeof raw === 'string' ? [raw] : raw;
        if (!Array.isArray(types) || types.length === 0 || !types.every((type) => typeof type === 'string' && Object.hasOwn(TYPE_NAMES, type))) {
          throw bad(where, keyword, `one of ${Object.keys(TYPE_NAMES).map((type) => `"${type}"`).join(', ')}, or a list of them`);
        }
        rule.types = types as string[];
      } else if (keyword === 'required') {
        if (!Array.isArray(raw) || !raw.every((key) => typeof key === 'string')) throw bad(where, keyword, 'a list of keys');
        rule.required = raw as string[];
      } else if (keyword === 'enum') {
        if (!Array.isArray(raw)) throw bad(where, keyword, 'a list of the values allowed');
        rule.enum = raw;
      } else if (keyword === 'const') {
        rule.const = { value: raw };
      } else if (keyword === 'properties') {
        if (!isObject(raw)) throw bad(where, keyword, 'an object, with a schema for each key');
        rule.properties = new Map(Object.entries(raw).map(([key, item]) => [key, compile(item, below(where, 'properties', key))]));
      } else if (keyword === 'items' || keyword === 'additionalProperties') {
        if (Array.isArray(raw)) throw bad(where, keyword, 'one schema');
        rule[keyword] = compile(raw, below(where, keyword));
      } else if (keyword === 'minimum' || keyword === 'maximum') {
        if (typeof raw !== 'number' || !Number.isFinite(raw)) throw bad(where, keyword, 'a number');
        rule[keyword] = raw;
      } else if (keyword === 'minLength' || keyword === 'maxLength') {
        if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 0) throw bad(where, keyword, 'a whole number, 0 or more');
        rule[keyword] = raw;
      } else if (keyword === 'pattern') {
        if (typeof raw !== 'string') throw bad(where, keyword, 'a regular expression, written as text');
        try {
          rule.pattern = new RegExp(raw, 'u');
        } catch (error) {
          throw new Error(`${file}: "pattern" ${at(where)} isn't a regular expression plainnib can read (${(error as Error).message}).`);
        }
      }
    }
    open.delete(value);
    return rule;
  };

  return { file, root: compile(schema, pointer), unchecked: [...unchecked] };
}

/**
 * Checks a page's frontmatter against the schema. Returns what it breaks, each key that is neither
 * built in nor in the schema's `properties`, and the page's `fields`: the keys in `properties` that
 * the page sets, as plain JSON, or nothing when there are none.
 */
export function checkFrontmatter(schema: FrontmatterSchema, data: Record<string, unknown>): { problems: FrontmatterProblem[]; fields?: Record<string, unknown> } {
  const problems: FrontmatterProblem[] = [];
  const { root } = schema;
  check(root, data, [], problems);
  const listed = typeof root === 'object' ? root.properties : undefined;
  // With `additionalProperties` a schema (or true), the schema says which other keys a page may
  // have. Otherwise a key nothing reads is most likely a typo.
  const othersAllowed = typeof root === 'object' && root.additionalProperties !== undefined && root.additionalProperties !== false;
  for (const key of Object.keys(data)) {
    if (BUILT_IN.has(key) || listed?.has(key) || othersAllowed) continue;
    problems.push({ path: [key], message: `"${key}" in the frontmatter isn't a key plainnib reads or the frontmatter schema lists, so nothing uses it.` });
  }
  const fields = [...(listed?.keys() ?? [])].filter((key) => Object.hasOwn(data, key)).map((key) => [key, plainJson(data[key], new Set())]);
  return fields.length > 0 ? { problems, fields: Object.fromEntries(fields) } : { problems };
}

function check(rule: Rule, value: unknown, path: (string | number)[], problems: FrontmatterProblem[]): void {
  if (rule === true) return;
  const say = (message: string, where = path) => problems.push({ path: where, message: `the frontmatter schema says ${message}.` });
  const name = named(path);
  if (rule === false) return void say(`${name} can't be set`);
  if (rule.types && !rule.types.some((type) => isType(type, value))) {
    // The other checks would only repeat this one.
    return void say(`${name} must be ${or(rule.types.map((type) => TYPE_NAMES[type] ?? type))}, not ${shown(value)}`);
  }
  if (rule.const && !sameJson(rule.const.value, value)) say(`${name} must be ${json(rule.const.value)}, not ${shown(value)}`);
  if (rule.enum && !rule.enum.some((allowed) => sameJson(allowed, value))) {
    say(`${name} must be ${rule.enum.length > 1 ? 'one of ' : ''}${or(rule.enum.map(json))}, not ${shown(value)}`);
  }
  if (typeof value === 'number') {
    if (rule.minimum !== undefined && value < rule.minimum) say(`${name} must be at least ${rule.minimum}, not ${value}`);
    if (rule.maximum !== undefined && value > rule.maximum) say(`${name} must be at most ${rule.maximum}, not ${value}`);
  }
  if (typeof value === 'string') {
    // Counted in characters (Unicode code points), as JSON Schema counts them, not in UTF-16 units.
    const length = [...value].length;
    const characters = (count: number) => `${count} character${count === 1 ? '' : 's'}`;
    if (rule.minLength !== undefined && length < rule.minLength) say(`${name} must be at least ${characters(rule.minLength)} long, not ${length}`);
    if (rule.maxLength !== undefined && length > rule.maxLength) say(`${name} must be at most ${characters(rule.maxLength)} long, not ${length}`);
    if (rule.pattern && !rule.pattern.test(value)) say(`${name} must match the pattern ${rule.pattern.source}, and ${shown(value)} doesn't`);
  }
  if (Array.isArray(value) && rule.items !== undefined) {
    const items = rule.items;
    value.forEach((item, i) => check(items, item, [...path, i], problems));
  }
  if (!isObject(value)) return;
  for (const key of rule.required ?? []) {
    if (!Object.hasOwn(value, key)) say(path.length === 0 ? `every page needs "${key}", and this one has none` : `${name} needs "${key}"`);
  }
  const others = rule.additionalProperties;
  for (const [key, item] of Object.entries(value)) {
    const own = rule.properties?.get(key);
    if (own !== undefined) check(own, item, [...path, key], problems);
    // At the top, built-in keys are plainnib's own, and `checkFrontmatter` names each unlisted key once.
    else if (path.length === 0 && (BUILT_IN.has(key) || others === false)) continue;
    else if (others === false) say(`${name} can't have "${key}", which it doesn't list`, [...path, key]);
    else if (others !== undefined) check(others, item, [...path, key], problems);
  }
}

function isType(type: string, value: unknown): boolean {
  if (type === 'string') return typeof value === 'string';
  if (type === 'number') return typeof value === 'number' && Number.isFinite(value);
  if (type === 'integer') return Number.isInteger(value);
  if (type === 'boolean') return typeof value === 'boolean';
  if (type === 'array') return Array.isArray(value);
  if (type === 'object') return isObject(value);
  return value === null;
}

/** Whether two values are the same as JSON: `enum` and `const` compare this way. */
function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((item, i) => sameJson(item, b[i]));
  if (!isObject(a) || !isObject(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => Object.hasOwn(b, key) && sameJson(a[key], b[key]));
}

/**
 * A frontmatter value as plain JSON, for `pages.json`: numbers JSON can't hold, such as YAML's
 * `.inf`, become null, and so does a list or object that holds itself through a YAML alias.
 */
function plainJson(value: unknown, open: Set<object>): unknown {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' || typeof value === 'boolean' || value === null) return value;
  if (typeof value !== 'object' || open.has(value)) return null;
  open.add(value);
  const plain = Array.isArray(value)
    ? value.map((item) => plainJson(item, open))
    : Object.fromEntries(Object.entries(value).map(([key, item]) => [key, plainJson(item, open)]));
  open.delete(value);
  return plain;
}

/** A key's place in the frontmatter, quoted, such as `"links[1].href"`. */
function named(path: (string | number)[]): string {
  if (path.length === 0) return 'the frontmatter';
  return `"${path.map((step, i) => (typeof step === 'number' ? `[${step}]` : i === 0 ? step : `.${step}`)).join('')}"`;
}

/** A value as JSON, cut short when long. */
function json(value: unknown): string {
  const text = JSON.stringify(value) ?? String(value);
  return text.length > 60 ? `${text.slice(0, 59)}…` : text;
}

/** A value a page gave, for messages: lists and objects by their kind. */
const shown = (value: unknown) => (Array.isArray(value) ? 'a list' : isObject(value) ? 'an object' : json(value));

const or = (items: string[]) => (items.length < 2 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} or ${items.at(-1)}`);
