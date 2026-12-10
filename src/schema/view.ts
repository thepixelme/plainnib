import { cutNote, MAX_NESTING, plain, printed, type Cut } from '../limits.ts';
import { el, inlineCode, paragraph, strong, text, type MdNode, type Position } from '../markdown/nodes.ts';
import { markdownBlocks } from '../markdown/snippet.ts';
import type { DataFiles } from './files.ts';
import { isObject, resolveRef, type Resolved, type SchemaSource } from './resolve.ts';

/*
 * A view of a JSON Schema (drafts 2020-12 and 07, and OpenAPI's schemas): a tree of fields with
 * each one's name, type, whether it's required, description, allowed values, default and examples.
 *
 * The view is built in two steps. `schemaView` reads the schema into nodes of the page's Markdown
 * tree, with each description as Markdown blocks, so the page reads their links and code like its
 * own. Then `schemaViewHtml` and `schemaViewMarkdown` draw those nodes for the page and for its
 * Markdown copy. Objects and lists inside open and close with `<details>`, so no script is needed.
 *
 * Every word from a schema becomes a text node, so it is escaped like any text. Descriptions are
 * Markdown, but any HTML in them is shown as text and only web, relative and `#` links are kept.
 */

/** What the view needs to read a schema. */
export interface SchemaContext {
  /** The file the schema is in, and the document its `#/…` refs point into. */
  source: SchemaSource;
  /** Reads the other files that `$ref`s point to. Without it, only refs inside the document work. */
  files?: DataFiles;
  /** Hears of each broken `$ref`, worded as `file:line: …`. */
  warn: (message: string) => void;
  /** Where the view is shown, such as `api.mdx:12:1`, for warnings. */
  shownAt?: string;
  /** Where the view is shown in the page. Descriptions get it, so warnings about their links point there. */
  position?: Position;
}

export interface SchemaViewOptions {
  /** Shown at the top, beside the schema's type. `''` shows no top line at all. */
  label?: string;
  /**
   * The schema's JSON pointer in `source.document`, such as `/components/schemas/Order`, so a
   * `$ref` back to it links to the top instead of showing it again.
   */
  pointer?: string;
  /**
   * Which way the value goes, for an API's bodies: a request leaves out the properties marked
   * `readOnly`, which only the API sends, and a response those marked `writeOnly`. Without it, every
   * property is shown, with its tag.
   */
  direction?: 'request' | 'response';
}

/** What one field of the view shows, apart from its description and what's inside it. */
export interface SchemaFieldFacts {
  /** A property's name, shown as code. */
  name?: string;
  /** Shown where a property has its name: "Each item", "Option 1", "Any other key". */
  label?: string;
  /** Such as `string`, `array of Order`, `Order or null` or `Status (string)`. */
  type: string;
  format?: string;
  required?: boolean;
  readOnly?: boolean;
  writeOnly?: boolean;
  deprecated?: boolean;
  /** A later field refers back to this one; the number makes the link's target. */
  anchor?: number;
  /** This field is the schema of an earlier one again, so it links back instead of repeating it. */
  refersTo?: number;
  /** Shown in place of the field's contents when its schema can't be read. */
  missing?: string;
}

/** A field as it is being built. */
interface Shown {
  facts: SchemaFieldFacts;
  text: MdNode[];
  /** Allowed values, default, examples and the like: inline nodes, or one code block. */
  details: { label: string; nodes: MdNode[] }[];
  fields: Shown[];
  choices: { label: string; options: Shown[] }[];
}

interface State {
  context: SchemaContext;
  /** The fields being built, by the key of each `$ref` they show and by their schema object. */
  open: Map<unknown, SchemaFieldFacts>;
  /** The source of schema objects that came from another file than the one around them. */
  origins: WeakMap<object, SchemaSource>;
  warned: Set<string>;
  anchors: number;
  count: number;
  /** While above 0, broken refs aren't reported: they are reported where their field is built. */
  quiet: number;
  direction?: 'request' | 'response';
  /** How many times an `allOf` was nested too deeply to follow. */
  tooDeep: number;
}

/** Past this many fields, or this deep, the view stops opening things up, so a huge schema still makes a usable page. */
const MAX_FIELDS = 2000;
const MAX_DEPTH = 32;
const MAX_HOPS = 32;

/** Builds the view of a schema, as a node to put in a page's Markdown tree before the page is rendered. */
export function schemaView(schema: unknown, context: SchemaContext, options: SchemaViewOptions = {}): MdNode {
  const state: State = { context, open: new Map(), origins: new WeakMap(), warned: new Set(), anchors: 0, count: 0, quiet: 0, tooDeep: 0 };
  if (options.direction) state.direction = options.direction;
  const own = options.pointer === undefined
    ? undefined
    : { key: `${context.source.file}#${options.pointer}`, name: options.pointer.split('/').at(-1)?.replaceAll('~1', '/').replaceAll('~0', '~') || undefined };
  const root = buildField(schema, context.source, {}, state, 0, own);
  return viewNode(toNode(root), options.label, context.position);
}

/**
 * A schema's type in words, as the view writes it: `string`, `array of Order`, `Status (string)`.
 * For a type shown on its own, such as a parameter's in a table. Broken `$ref`s read as `unknown`, quietly.
 */
export function schemaTypeLabel(schema: unknown, context: SchemaContext): string {
  const state: State = { context, open: new Map(), origins: new WeakMap(), warned: new Set(), anchors: 0, count: 0, quiet: 1, tooDeep: 0 };
  return shallowLabel(schema, context.source, state, 0);
}

/** A view that shows only a short note, for a schema that couldn't be read at all. */
export function schemaPlaceholder(message: string, options: { label?: string; position?: Position } = {}): MdNode {
  return viewNode({ type: 'schemaField', data: { schemaField: { type: '', missing: message } }, children: [] }, options.label, options.position);
}

function viewNode(root: MdNode, label: string | undefined, position: Position | undefined): MdNode {
  return { type: 'schemaView', data: { schemaView: label === undefined ? {} : { label } }, children: [root], position };
}

/**
 * Reads the schema that a `src` written in `fromFile` points to: a file in the content folder,
 * with an optional `#pointer` into it. Returns why it can't, worded to follow `src="…"`.
 */
export function readSchemaFile(src: string, fromFile: string, files: DataFiles): Resolved | { problem: string } {
  if (src === '' || src.startsWith('#')) return { problem: 'needs a file, such as ./order.schema.json' };
  return resolveRef(src, { file: fromFile, document: undefined }, files);
}

// ---- Reading the schema ----------------------------------------------------------------------

/** Builds one field. `own` names the schema when it is known by a pointer, such as the view's top. */
function buildField(input: unknown, from: SchemaSource, base: Partial<SchemaFieldFacts>, state: State, depth: number, own?: { key: string; name?: string }): Shown {
  const shown: Shown = { facts: { type: 'any', ...base }, text: [], details: [], fields: [], choices: [] };
  const facts = shown.facts;
  state.count += 1;
  const opened: unknown[] = [];
  const open = (key: unknown) => {
    if (state.open.has(key)) return;
    state.open.set(key, facts);
    opened.push(key);
  };
  try {
    if (own) open(own.key);
    let schema = input;
    let source = sourceOf(input, from, state);
    let name = own?.name;
    for (let hops = 0; isObject(schema) && typeof schema.$ref === 'string'; hops++) {
      const ref = schema.$ref;
      const target = hops < MAX_HOPS ? resolveRef(ref, source, state.context.files) : { problem: 'leads through too many other $refs' };
      if ('problem' in target) {
        report(state, source, ref, target.problem);
        facts.type = '';
        facts.missing = `Couldn't read ${ref}.`;
        return shown;
      }
      const earlier = state.open.get(target.key) ?? state.open.get(target.schema);
      if (earlier) return refersBack(shown, earlier, target, state);
      open(target.key);
      open(target.schema);
      name = target.name;
      schema = withSiblings(target, schema, source, state);
      source = target.source;
    }
    if (schema === undefined || schema === true) return shown;
    if (schema === false) {
      facts.type = 'nothing';
      return shown;
    }
    if (!isObject(schema)) {
      facts.type = '';
      facts.missing = "This isn't a schema.";
      notSchema(state, source, facts.name ?? facts.label, schema);
      return shown;
    }
    const earlier = state.open.get(schema);
    if (earlier && earlier !== facts) return refersBack(shown, earlier, { schema, name: name ?? 'object' }, state);
    open(schema);
    const named: string[] = [];
    const tooDeep = state.tooDeep;
    const merged = mergeAllOf(schema, source, state, new Set(), named);
    // `allOf: [{ $ref }]` beside a description is how OpenAPI 3.0 describes a $ref, so it keeps the ref's name.
    describe(shown, merged, source, name ?? (named.length === 1 ? named[0] : undefined), state);
    if (state.tooDeep > tooDeep) shown.text.push(paragraph([text('Not shown here: this schema is nested too deeply to show in full.')]));
    if (depth >= MAX_DEPTH || state.count > MAX_FIELDS) {
      if (hasInside(merged)) shown.text.push(paragraph([text('Not shown here: this schema is too large to show in full.')]));
      return shown;
    }
    addInside(shown, merged, source, state, depth);
    return shown;
  } finally {
    for (const key of opened) state.open.delete(key);
  }
}

/** A field whose schema is an earlier field's again: a link back up, instead of the same tree forever. */
function refersBack(shown: Shown, earlier: SchemaFieldFacts, target: { schema: unknown; name: string }, state: State): Shown {
  earlier.anchor ??= ++state.anchors;
  shown.facts.refersTo = earlier.anchor;
  const title = isObject(target.schema) && typeof target.schema.title === 'string' ? target.schema.title.trim() : '';
  shown.facts.type = title || target.name;
  return shown;
}

/** Fills in a field's type, its tags, its description and its details. */
function describe(shown: Shown, schema: Record<string, unknown>, source: SchemaSource, name: string | undefined, state: State): void {
  const facts = shown.facts;
  facts.type = typeLabel(schema, source, name, state, 0);
  if (typeof schema.format === 'string' && schema.format) facts.format = schema.format;
  if (schema.readOnly === true) facts.readOnly = true;
  if (schema.writeOnly === true) facts.writeOnly = true;
  if (schema.deprecated === true) facts.deprecated = true;
  if (typeof schema.description === 'string' && schema.description.trim() !== '') {
    const tooDeep = () => warnOnce(state, source, 'a description is nested too deeply to show as Markdown, so it is shown as text');
    shown.text = markdownBlocks(schema.description, { untrusted: true, position: state.context.position, tooDeep });
  }
  const details = shown.details;
  if (Array.isArray(schema.enum) && schema.enum.length > 0) {
    details.push({ label: 'Allowed values', nodes: joined(schema.enum.map((value) => inlineCode(json(plain(value))))) });
  }
  if (Object.hasOwn(schema, 'const')) details.push(valueDetail('Value', schema.const, source, state));
  if (Object.hasOwn(schema, 'default')) details.push(valueDetail('Default', schema.default, source, state));
  const examples = [...(Array.isArray(schema.examples) ? schema.examples : []), ...(Object.hasOwn(schema, 'example') ? [schema.example] : [])];
  if (examples.length > 0 && examples.every((example) => isShort(json(plain(example))))) {
    details.push({ label: examples.length > 1 ? 'Examples' : 'Example', nodes: joined(examples.map((example) => inlineCode(json(plain(example))))) });
  } else {
    for (const example of examples) details.push(valueDetail('Example', example, source, state));
  }
  const limits = limitsOf(schema);
  if (limits.length > 0) details.push({ label: 'Limits', nodes: limits.flatMap((limit, i) => (i > 0 ? [text(', '), ...limit] : limit)) });
  if (schema.additionalProperties === false) details.push({ label: 'Other keys', nodes: [text('not allowed')] });
}

/** What sits inside a field: an object's properties, a list's items, and the options of "one of". */
function addInside(shown: Shown, schema: Record<string, unknown>, source: SchemaSource, state: State, depth: number): void {
  const child = (sub: unknown, base: Partial<SchemaFieldFacts>) => buildField(sub, source, base, state, depth + 1);
  const required = new Set(Array.isArray(schema.required) ? schema.required.filter((key) => typeof key === 'string') : []);
  if (isObject(schema.properties)) {
    for (const [name, sub] of Object.entries(schema.properties)) {
      const field = child(sub, { name, required: required.has(name) });
      // A request body doesn't hold what only the API sends, and an answer doesn't hold what only the caller sends.
      if (state.direction === 'request' ? field.facts.readOnly : state.direction === 'response' && field.facts.writeOnly) continue;
      shown.fields.push(field);
    }
  }
  if (isObject(schema.additionalProperties)) shown.fields.push(child(schema.additionalProperties, { label: 'Any other key' }));

  const tuple = Array.isArray(schema.prefixItems) ? schema.prefixItems : Array.isArray(schema.items) ? schema.items : undefined;
  if (tuple) {
    tuple.forEach((sub, i) => shown.fields.push(child(sub, { label: `Item ${i + 1}` })));
    const rest = Array.isArray(schema.prefixItems) ? schema.items : schema.additionalItems;
    if (isObject(rest)) shown.fields.push(child(rest, { label: 'Other items' }));
  } else if (isObject(schema.items)) {
    const item = child(schema.items, { label: 'Each item' });
    // A list of an earlier field's schema links back from its own line.
    if (item.facts.refersTo && !item.facts.missing) shown.facts.refersTo = item.facts.refersTo;
    // A list of objects shows the objects' fields itself, rather than one more level to open.
    const canLift = (item.fields.length > 0 || item.choices.length > 0) && !item.facts.missing && !(item.facts.anchor && shown.facts.anchor);
    if (canLift) {
      shown.fields.push(...item.fields);
      shown.choices.push(...item.choices);
      if (shown.text.length === 0) shown.text = item.text;
      shown.details.push(...item.details);
      shown.facts.anchor ??= item.facts.anchor;
    } else if (item.text.length > 0 || item.details.length > 0 || item.facts.missing || item.fields.length > 0 || item.choices.length > 0) {
      shown.fields.push(item);
    }
  }

  // anyOf is shown as "one of" too: what readers need is the shapes a value can take.
  for (const key of ['oneOf', 'anyOf'] as const) {
    const options = schema[key];
    if (!Array.isArray(options) || options.length === 0) continue;
    shown.choices.push({ label: 'One of', options: options.map((sub, i) => child(sub, { label: `Option ${i + 1}` })) });
  }
}

function hasInside(schema: Record<string, unknown>): boolean {
  return ['properties', 'additionalProperties', 'items', 'prefixItems', 'oneOf', 'anyOf'].some((key) => isObject(schema[key]) || Array.isArray(schema[key]));
}

/** The file a schema object came from, when it isn't the one around it. */
function sourceOf(schema: unknown, fallback: SchemaSource, state: State): SchemaSource {
  return (typeof schema === 'object' && schema !== null && state.origins.get(schema)) || fallback;
}

/** Notes which file each schema inside this one came from, before they are mixed with others'. */
function markInside(schema: Record<string, unknown>, source: SchemaSource, state: State): void {
  const mark = (value: unknown) => {
    if (typeof value === 'object' && value !== null && !state.origins.has(value)) state.origins.set(value, source);
  };
  if (isObject(schema.properties)) Object.values(schema.properties).forEach(mark);
  for (const key of ['additionalProperties', 'items', 'additionalItems']) mark(schema[key]);
  for (const key of ['prefixItems', 'items', 'oneOf', 'anyOf', 'allOf']) {
    const list = schema[key];
    if (Array.isArray(list)) list.forEach(mark);
  }
}

/** A `$ref`'s target with the words written beside the `$ref`, which win (OpenAPI 3.1 and JSON Schema 2020-12 allow them). */
function withSiblings(target: Resolved, written: Record<string, unknown>, source: SchemaSource, state: State): unknown {
  const { $ref: _, ...siblings } = written;
  if (Object.keys(siblings).length === 0 || !isObject(target.schema)) return target.schema;
  return merge([{ schema: target.schema, source: target.source }, { schema: siblings, source }], state);
}

/**
 * Merges `allOf` into one schema: its parts in order, then the schema's own words, which win.
 * `named` hears the name of each part that is a `$ref`.
 */
function mergeAllOf(
  schema: Record<string, unknown>,
  source: SchemaSource,
  state: State,
  seen = new Set<unknown>(),
  named: string[] = [],
  depth = 0,
): Record<string, unknown> {
  if (!Array.isArray(schema.allOf)) return schema;
  if (depth >= MAX_NESTING) {
    state.tooDeep += 1;
    warnOnce(state, source, `a schema's allOf is nested more than ${MAX_NESTING} levels deep, so what is deeper is left out`);
    const { allOf: _, ...own } = schema;
    return own;
  }
  seen.add(schema);
  const parts: { schema: Record<string, unknown>; source: SchemaSource }[] = [];
  for (const member of schema.allOf) {
    let part: unknown = member;
    let partSource = sourceOf(member, source, state);
    for (let hops = 0; isObject(part) && typeof part.$ref === 'string'; hops++) {
      const ref = part.$ref;
      const target = hops < MAX_HOPS ? resolveRef(ref, partSource, state.context.files) : { problem: 'leads through too many other $refs' };
      if ('problem' in target) {
        report(state, partSource, ref, target.problem);
        part = undefined;
        break;
      }
      // An allOf that takes in itself adds nothing more.
      if (seen.has(target.key)) {
        part = undefined;
        break;
      }
      seen.add(target.key);
      if (hops === 0) named.push(target.name);
      part = withSiblings(target, part, partSource, state);
      partSource = target.source;
    }
    if (isObject(part) && !seen.has(part)) parts.push({ schema: mergeAllOf(part, partSource, state, seen, [], depth + 1), source: partSource });
  }
  const { allOf: _, ...own } = schema;
  parts.push({ schema: own, source });
  return merge(parts, state);
}

/** Merges schemas: properties and required are combined, and later words win over earlier ones. */
function merge(parts: { schema: Record<string, unknown>; source: SchemaSource }[], state: State): Record<string, unknown> {
  const entries = new Map<string, unknown>();
  const properties = new Map<string, unknown>();
  const required = new Set<string>();
  let hasProperties = false;
  let hasRequired = false;
  for (const { schema, source } of parts) {
    markInside(schema, source, state);
    for (const [key, value] of Object.entries(schema)) {
      if (key === 'properties' && isObject(value)) {
        hasProperties = true;
        for (const [name, sub] of Object.entries(value)) {
          const before = properties.get(name);
          properties.set(name, before === undefined ? sub : { allOf: [before, sub] });
        }
      } else if (key === 'required' && Array.isArray(value)) {
        hasRequired = true;
        for (const name of value) if (typeof name === 'string') required.add(name);
      } else {
        entries.set(key, value);
      }
    }
  }
  if (hasProperties) entries.set('properties', Object.fromEntries(properties));
  if (hasRequired) entries.set('required', [...required]);
  return Object.fromEntries(entries);
}

// ---- Types -------------------------------------------------------------------------------------

const PLURALS: Record<string, string> = {
  string: 'strings',
  integer: 'integers',
  number: 'numbers',
  boolean: 'booleans',
  object: 'objects',
  array: 'arrays',
  null: 'nulls',
  any: 'any values',
};

/** A schema's type in words, with its name when it has one: `Order`, `array of Order`, `Status (string)`. */
function typeLabel(schema: unknown, source: SchemaSource, refName: string | undefined, state: State, depth: number): string {
  if (schema === undefined || schema === true) return 'any';
  if (schema === false) return 'nothing';
  if (!isObject(schema)) return 'unknown';
  const title = typeof schema.title === 'string' && schema.title.trim() !== '' ? schema.title.trim() : refName;
  const types = typesOf(schema);
  if (types.length === 0) {
    if (title) return title;
    const options = Array.isArray(schema.oneOf) ? schema.oneOf : Array.isArray(schema.anyOf) ? schema.anyOf : undefined;
    if (!options || depth >= 3) return 'any';
    const labels = unique(options.map((option) => shallowLabel(option, source, state, depth + 1)));
    return labels.length <= 4 ? labels.join(' or ') : 'one of several';
  }
  const labels = unique(types.map((type) => (type === 'array' ? arrayLabel(schema, source, state, depth) : type === 'object' && title ? title : type)));
  const label = labels.join(' or ');
  return title && !types.includes('object') ? `${title} (${label})` : label;
}

function arrayLabel(schema: Record<string, unknown>, source: SchemaSource, state: State, depth: number): string {
  const items = schema.items;
  if (depth >= 3 || Array.isArray(schema.prefixItems) || Array.isArray(items) || items === undefined || items === true) return 'array';
  const inner = shallowLabel(items, source, state, depth + 1);
  return `array of ${PLURALS[inner] ?? (inner.includes(' or ') ? `(${inner})` : inner)}`;
}

/** The type of a schema that isn't shown as a field of its own, such as a list's items. */
function shallowLabel(schema: unknown, from: SchemaSource, state: State, depth: number): string {
  let current = schema;
  let source = sourceOf(schema, from, state);
  let name: string | undefined;
  for (let hops = 0; isObject(current) && typeof current.$ref === 'string'; hops++) {
    const target = hops < MAX_HOPS ? resolveRef(current.$ref, source, state.context.files) : undefined;
    if (!target || 'problem' in target) return 'unknown';
    current = target.schema;
    source = target.source;
    name = target.name;
  }
  if (isObject(current) && Array.isArray(current.allOf)) {
    const named: string[] = [];
    state.quiet += 1;
    current = mergeAllOf(current, source, state, new Set(), named);
    state.quiet -= 1;
    name ??= named.length === 1 ? named[0] : undefined;
  }
  return typeLabel(current, source, name, state, depth);
}

/** The JSON types a schema allows: from `type`, or worked out from its other words. `nullable` adds `null`. */
function typesOf(schema: Record<string, unknown>): string[] {
  let types =
    typeof schema.type === 'string'
      ? [schema.type]
      : Array.isArray(schema.type)
        ? schema.type.filter((type): type is string => typeof type === 'string')
        : [];
  if (types.length === 0) {
    if (Object.hasOwn(schema, 'const')) types = [jsonType(schema.const)];
    else if (Array.isArray(schema.enum) && schema.enum.length > 0) types = schema.enum.map(jsonType);
    else if (isObject(schema.properties) || isObject(schema.additionalProperties)) types = ['object'];
    else if (schema.items !== undefined || Array.isArray(schema.prefixItems)) types = ['array'];
  }
  if (schema.nullable === true && types.length > 0) types.push('null');
  return unique(types);
}

function jsonType(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (typeof value === 'number') return Number.isInteger(value) ? 'integer' : 'number';
  return typeof value;
}

const unique = <T>(values: T[]): T[] => [...new Set(values)];

// ---- Details -----------------------------------------------------------------------------------

/** A value as JSON. A value JSON can't hold (YAML can make one that holds itself) is shown in words. */
function json(value: unknown): string {
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

const isShort = (value: string) => value.length <= 60 && !value.includes('\n');

/**
 * A default, constant or example: short ones as code in the line, longer ones as a JSON block,
 * cut short with a note under it when it is nested too deeply or is too long.
 */
function valueDetail(label: 'Value' | 'Default' | 'Example', value: unknown, source: SchemaSource, state: State): { label: string; nodes: MdNode[] } {
  const short = json(plain(value));
  if (isShort(short)) return { label, nodes: [inlineCode(short)] };
  const cut: Cut = {};
  const code = printed(value, cut);
  const nodes: MdNode[] = [{ type: 'code', lang: 'json', meta: null, value: code, position: state.context.position, data: { code: { lang: 'json', code, lines: [] } } }];
  if (cut.deep) {
    const what = label === 'Example' ? 'an example' : label === 'Default' ? 'a default' : 'a value';
    warnOnce(state, source, `${what} is nested more than ${MAX_NESTING} levels deep, so it is cut short there`);
  }
  const note = cutNote(cut);
  if (note) nodes.push(paragraph([text(note)]));
  return { label, nodes };
}

/** The limits on a value, such as "at least 1" and "matches `^[a-z]+$`", each one's nodes. */
function limitsOf(schema: Record<string, unknown>): MdNode[][] {
  const number = (key: string) => (typeof schema[key] === 'number' ? (schema[key] as number) : undefined);
  const words: string[] = [];
  const minimum = number('minimum');
  const maximum = number('maximum');
  // Draft 04 and OpenAPI 3.0 write `exclusiveMinimum: true` beside `minimum`.
  if (minimum !== undefined) words.push(`${schema.exclusiveMinimum === true ? 'more than' : 'at least'} ${minimum}`);
  if (number('exclusiveMinimum') !== undefined) words.push(`more than ${number('exclusiveMinimum')}`);
  if (maximum !== undefined) words.push(`${schema.exclusiveMaximum === true ? 'less than' : 'at most'} ${maximum}`);
  if (number('exclusiveMaximum') !== undefined) words.push(`less than ${number('exclusiveMaximum')}`);
  if (number('multipleOf') !== undefined) words.push(`a multiple of ${number('multipleOf')}`);
  const range = (min: number | undefined, max: number | undefined, unit: string) => {
    const units = (n: number) => `${n} ${unit}${n === 1 ? '' : 's'}`;
    if (min !== undefined && max !== undefined) words.push(min === max ? `exactly ${units(min)}` : `${min} to ${units(max)}`);
    else if (min !== undefined) words.push(`at least ${units(min)}`);
    else if (max !== undefined) words.push(`at most ${units(max)}`);
  };
  range(number('minLength'), number('maxLength'), 'character');
  range(number('minItems'), number('maxItems'), 'item');
  range(number('minProperties'), number('maxProperties'), 'key');
  if (schema.uniqueItems === true) words.push('no item twice');
  const limits = words.map((word) => [text(word)]);
  if (typeof schema.pattern === 'string') limits.push([text('matches '), inlineCode(schema.pattern)]);
  return limits;
}

/** Nodes joined by commas. */
function joined(nodes: MdNode[]): MdNode[] {
  return nodes.flatMap((node, i) => (i > 0 ? [text(', '), node] : [node]));
}

// ---- Problems ----------------------------------------------------------------------------------

/** Warns of a broken `$ref` once per view, at its line in its file when that can be found. */
function report(state: State, source: SchemaSource, ref: string, problem: string): void {
  if (state.quiet > 0) return;
  const id = `${source.file}#${ref}`;
  if (state.warned.has(id)) return;
  state.warned.add(id);
  const line = refLine(state.context.files, source.file, ref);
  const shownAt = state.context.shownAt ? ` (shown at ${state.context.shownAt})` : '';
  state.context.warn(`${source.file}${line ? `:${line}` : ''}: the $ref "${ref}" ${problem}${shownAt}.`);
}

/** Warns once per view of a problem with what a file holds, naming the file. */
function warnOnce(state: State, source: SchemaSource, problem: string): void {
  if (state.quiet > 0) return;
  const id = `${source.file}: ${problem}`;
  if (state.warned.has(id)) return;
  state.warned.add(id);
  state.context.warn(`${id}${state.context.shownAt ? ` (shown at ${state.context.shownAt})` : ''}.`);
}

function notSchema(state: State, source: SchemaSource, name: string | undefined, value: unknown): void {
  const shownAt = state.context.shownAt ? ` (shown at ${state.context.shownAt})` : '';
  const what = name ? `the schema of "${name}"` : 'a schema';
  state.context.warn(`${source.file}: ${what} is ${json(value).slice(0, 40)}, which isn't a schema: it should be an object, or true or false${shownAt}.`);
}

/** The line of a file where a `$ref` is written, found by looking for it in the text. */
function refLine(files: DataFiles | undefined, file: string, ref: string): number | undefined {
  let source: string;
  try {
    source = files?.read(file).text ?? '';
  } catch {
    return undefined;
  }
  const quoted = JSON.stringify(ref);
  const at = source.split('\n').findIndex((line) => line.includes('$ref') && (line.includes(quoted) || line.includes(ref)));
  return at === -1 ? undefined : at + 1;
}

// ---- Nodes -------------------------------------------------------------------------------------

function toNode(shown: Shown): MdNode {
  const children: MdNode[] = [];
  if (shown.text.length > 0) children.push({ type: 'schemaText', children: shown.text });
  for (const detail of shown.details) children.push({ type: 'schemaFact', data: { schemaFact: { label: detail.label } }, children: detail.nodes });
  for (const field of shown.fields) children.push(toNode(field));
  for (const choice of shown.choices) {
    children.push({ type: 'schemaChoice', data: { schemaChoice: { label: choice.label } }, children: choice.options.map(toNode) });
  }
  return { type: 'schemaField', data: { schemaField: shown.facts }, children };
}

interface Parts {
  facts: SchemaFieldFacts;
  text: MdNode[];
  details: MdNode[];
  fields: MdNode[];
  choices: MdNode[];
}

function partsOf(node: MdNode | undefined): Parts {
  const children = node?.children ?? [];
  return {
    facts: node?.data?.schemaField ?? { type: 'any' },
    text: children.find((child) => child.type === 'schemaText')?.children ?? [],
    details: children.filter((child) => child.type === 'schemaFact'),
    fields: children.filter((child) => child.type === 'schemaField'),
    choices: children.filter((child) => child.type === 'schemaChoice'),
  };
}

/** Whether the top line, with the label and the type, is worth showing. */
function showTop(label: string | undefined, parts: Parts): boolean {
  if (label === '') return false;
  if (label !== undefined) return true;
  const nothingElse = parts.fields.length === 0 && parts.choices.length === 0 && parts.text.length === 0 && parts.details.length === 0;
  return (parts.facts.type !== 'object' && parts.facts.type !== 'any' && parts.facts.type !== '') || (nothingElse && !parts.facts.missing);
}

/** The short words beside a field's type, and the class each one gets. */
function tagsOf(facts: SchemaFieldFacts): [string, string][] {
  const tags: [string, string][] = [];
  if (facts.format) tags.push([facts.format, 'format']);
  if (facts.required) tags.push(['required', 'required']);
  if (facts.readOnly) tags.push(['read-only', 'access']);
  if (facts.writeOnly) tags.push(['write-only', 'access']);
  if (facts.deprecated) tags.push(['deprecated', 'deprecated']);
  return tags;
}

// ---- HTML --------------------------------------------------------------------------------------

/**
 * Draws a view for the page. `base` starts the ids of the fields that others link back to, and
 * must be unique on the page. `convert` gets descriptions ready for HTML like the rest of the page.
 */
export function schemaViewHtml(view: MdNode, base: string, convert: (nodes: MdNode[]) => MdNode[]): MdNode {
  const label = view.data?.schemaView?.label;
  const parts = partsOf(view.children?.[0]);
  const top = showTop(label, parts)
    ? [el('p', { className: ['schema-top'] }, spaced([...(label ? [el('strong', {}, [text(label)])] : []), ...row(parts.facts, base, false)]))]
    : [];
  return el('div', { className: ['schema'], id: anchorId(parts.facts, base) }, [...top, ...bodyHtml(parts, convert), ...nestedHtml(parts, base, convert)], view);
}

function fieldHtml(node: MdNode, base: string, convert: (nodes: MdNode[]) => MdNode[]): MdNode {
  const parts = partsOf(node);
  const id = anchorId(parts.facts, base);
  const body = bodyHtml(parts, convert);
  const nested = nestedHtml(parts, base, convert);
  const line = spaced(row(parts.facts, base, true));
  if (nested.length === 0) {
    return el('li', { className: ['schema-field'], id }, [
      el('div', { className: ['schema-row'] }, line),
      ...(body.length > 0 ? [el('div', { className: ['schema-body'] }, body)] : []),
    ]);
  }
  return el('li', { className: ['schema-field'], id }, [
    el('details', {}, [el('summary', { className: ['schema-row'] }, line), el('div', { className: ['schema-body'] }, [...body, ...nested])]),
  ]);
}

function row(facts: SchemaFieldFacts, base: string, named: boolean): MdNode[] {
  const parts: MdNode[] = [];
  if (named && facts.name !== undefined) {
    const name = el('code', { className: ['schema-name'] }, [text(facts.name)]);
    parts.push(facts.deprecated ? el('s', {}, [name]) : name);
  } else if (named && facts.label) {
    parts.push(el('span', { className: ['schema-label'] }, [text(facts.label)]));
  }
  if (facts.type) parts.push(el('span', { className: ['schema-type'] }, [text(facts.type)]));
  for (const [tag, kind] of tagsOf(facts)) parts.push(el('span', { className: ['schema-tag', `schema-tag-${kind}`] }, [text(tag)]));
  if (facts.refersTo) parts.push(el('a', { className: ['schema-back'], href: `#${base}-${facts.refersTo}` }, [text('see above')]));
  return parts;
}

function bodyHtml(parts: Parts, convert: (nodes: MdNode[]) => MdNode[]): MdNode[] {
  const body: MdNode[] = [];
  if (parts.facts.missing) body.push(el('p', { className: ['schema-missing'] }, [text(parts.facts.missing)]));
  if (parts.text.length > 0) body.push(el('div', { className: ['schema-text'] }, convert(parts.text)));
  if (parts.details.length > 0) {
    body.push(
      el(
        'dl',
        { className: ['schema-details'] },
        parts.details.map((detail) => el('div', {}, [el('dt', {}, [text(detail.data?.schemaFact?.label ?? '')]), el('dd', {}, convert(detail.children ?? []))])),
      ),
    );
  }
  return body;
}

function nestedHtml(parts: Parts, base: string, convert: (nodes: MdNode[]) => MdNode[]): MdNode[] {
  const nested: MdNode[] = [];
  if (parts.fields.length > 0) nested.push(el('ul', { className: ['schema-fields'] }, parts.fields.map((field) => fieldHtml(field, base, convert))));
  for (const choice of parts.choices) {
    nested.push(
      el('div', { className: ['schema-choice'] }, [
        el('p', { className: ['schema-choice-label'] }, [text(choice.data?.schemaChoice?.label ?? 'One of')]),
        el('ul', { className: ['schema-fields'] }, (choice.children ?? []).map((option) => fieldHtml(option, base, convert))),
      ]),
    );
  }
  return nested;
}

const anchorId = (facts: SchemaFieldFacts, base: string) => (facts.anchor ? `${base}-${facts.anchor}` : undefined);

/** Puts a space between inline parts, so the line reads right without the stylesheet too. */
function spaced(parts: MdNode[]): MdNode[] {
  return parts.flatMap((part, i) => (i > 0 ? [text(' '), part] : [part]));
}

// ---- The Markdown copy -------------------------------------------------------------------------

/** Writes a view as Markdown: a nested list of fields. `convert` gets descriptions ready for the copy. */
export function schemaViewMarkdown(view: MdNode, convert: (nodes: MdNode[]) => MdNode[]): MdNode[] {
  const label = view.data?.schemaView?.label;
  const parts = partsOf(view.children?.[0]);
  const out: MdNode[] = [];
  if (showTop(label, parts)) {
    const words = summary(parts.facts);
    out.push(paragraph(label ? [strong(label), ...(words ? [text(` (${words})`)] : [])] : [strong(words)]));
  }
  if (parts.facts.missing) out.push(paragraph([text(parts.facts.missing)]));
  out.push(...convert(parts.text), ...detailsMarkdown(parts.details, convert), ...nestedMarkdown(parts, convert));
  return out;
}

/** The type and tags of a field in words, such as `string, uuid, required`. */
function summary(facts: SchemaFieldFacts): string {
  const words = [facts.type, ...tagsOf(facts).map(([tag]) => tag)].filter(Boolean);
  if (facts.refersTo) words.push('see above');
  return words.join(', ');
}

function itemMarkdown(node: MdNode, convert: (nodes: MdNode[]) => MdNode[]): MdNode {
  const parts = partsOf(node);
  const { facts } = parts;
  const words = summary(facts);
  const head = [facts.name !== undefined ? inlineCode(facts.name) : text(facts.label ?? ''), ...(words ? [text(` (${words})`)] : [])];
  const blocks = convert(parts.text);
  const first = blocks[0]?.type === 'paragraph' ? blocks.shift() : undefined;
  return {
    type: 'listItem',
    spread: false,
    children: [
      paragraph([...head, ...(first ? [text(': '), ...(first.children ?? [])] : [])]),
      ...(facts.missing ? [paragraph([text(facts.missing)])] : []),
      ...blocks,
      ...detailsMarkdown(parts.details, convert),
      ...nestedMarkdown(parts, convert),
    ],
  };
}

/** Short details in one line, such as "Default: `10`. Allowed values: `1`, `10`.", then any JSON blocks. */
function detailsMarkdown(details: MdNode[], convert: (nodes: MdNode[]) => MdNode[]): MdNode[] {
  const line: MdNode[] = [];
  const blocks: MdNode[] = [];
  for (const detail of details) {
    const label = detail.data?.schemaFact?.label ?? '';
    const nodes = convert(detail.children ?? []);
    if (nodes[0]?.type === 'code') blocks.push(paragraph([text(`${label}:`)]), ...nodes);
    else line.push(...(line.length > 0 ? [text(' ')] : []), text(`${label}: `), ...nodes, text('.'));
  }
  return [...(line.length > 0 ? [paragraph(line)] : []), ...blocks];
}

function nestedMarkdown(parts: Parts, convert: (nodes: MdNode[]) => MdNode[]): MdNode[] {
  const items = [
    ...parts.fields.map((field) => itemMarkdown(field, convert)),
    ...parts.choices.map(
      (choice): MdNode => ({
        type: 'listItem',
        spread: false,
        children: [
          paragraph([text(`${choice.data?.schemaChoice?.label ?? 'One of'}:`)]),
          { type: 'list', ordered: false, spread: false, children: (choice.children ?? []).map((option) => itemMarkdown(option, convert)) },
        ],
      }),
    ),
  ];
  return items.length > 0 ? [{ type: 'list', ordered: false, spread: false, children: items }] : [];
}
