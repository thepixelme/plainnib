import { MAX_NESTING } from '../limits.ts';
import { isObject } from '../schema/resolve.ts';

/*
 * A GraphQL schema as plainnib reads it: the named types, their fields, arguments and values,
 * and which types the operations start from. Both kinds of file become this one model: an
 * introspection result (`.json`, the answer a GraphQL server gives about itself) is read here by
 * our own code, and a schema in GraphQL's own language is first turned into an introspection
 * result by the `graphql` package (see package.ts), then read here too. So both give the same pages.
 *
 * Everything is checked as it is read, since a file may be broken or hostile: a type or a field
 * that isn't the right shape is left out with a warning naming the file, a name that isn't a
 * GraphQL name is refused, a type, field, argument or enum value listed twice is read once, and a
 * type written more than `MAX_NESTING` lists deep is cut there.
 */

/** The kinds of named type a page is made for. Built-in `__` types are left out. */
export type GqlKind = 'OBJECT' | 'INTERFACE' | 'UNION' | 'ENUM' | 'INPUT_OBJECT' | 'SCALAR';

/** A type as a field or an argument has it: a named type, a list of one, or one that can't be null. */
export type GqlTypeRef = { kind: 'NAMED'; name: string } | { kind: 'LIST' | 'NON_NULL'; of: GqlTypeRef };

/** What can be deprecated: fields, arguments, input fields and enum values. */
interface Deprecatable {
  deprecated: boolean;
  /** Markdown from the file, when it gives a reason. */
  deprecationReason?: string;
}

/** An argument or an input object's field. */
export interface GqlInputValue extends Deprecatable {
  name: string;
  /** Markdown from the file. */
  description?: string;
  type: GqlTypeRef;
  /** Its default, written in GraphQL's own language, such as `10`, `"text"` or `ASC`. */
  defaultValue?: string;
}

/** A field of an object or interface type. */
export interface GqlField extends Deprecatable {
  name: string;
  description?: string;
  args: GqlInputValue[];
  type: GqlTypeRef;
}

/** A value of an enum. */
export interface GqlEnumValue extends Deprecatable {
  name: string;
  description?: string;
}

/** A named type. Each list is empty when its kind has none. */
export interface GqlType {
  kind: GqlKind;
  name: string;
  description?: string;
  /** For a scalar, the address of the document that specifies it. */
  specifiedBy?: string;
  /** For an input object marked `@oneOf`: exactly one of its fields is given. */
  oneOf: boolean;
  /** An object's or interface's fields, in the file's order. */
  fields: GqlField[];
  /** An input object's fields. */
  inputFields: GqlInputValue[];
  /** The interfaces an object or interface implements, by name. */
  interfaces: string[];
  /** A union's members, or the types that implement an interface, by name. */
  possibleTypes: string[];
  enumValues: GqlEnumValue[];
}

/** The kinds of operation, in the order their pages are listed. */
export const OPERATION_KINDS = ['query', 'mutation', 'subscription'] as const;
export type OperationKind = (typeof OPERATION_KINDS)[number];

/** A schema, read. */
export interface GqlSchema {
  /** The file it was read from, relative to the content folder. */
  file: string;
  /** Markdown from the file. */
  description?: string;
  /** The type each kind of operation starts from, by name, such as `Query`. */
  roots: Partial<Record<OperationKind, string>>;
  /** The named types, without the built-in `__` ones, sorted by name. */
  types: GqlType[];
  byName: ReadonlyMap<string, GqlType>;
  /** The introspection result as read, `{ "__schema": … }`, for the `graphql` package to check examples against. */
  introspection: { __schema: Record<string, unknown> };
}

/** The scalars every GraphQL schema has. They get no page of their own. */
export const BUILT_IN_SCALARS: ReadonlySet<string> = new Set(['String', 'Int', 'Float', 'Boolean', 'ID']);

/** A GraphQL name: letters, digits and `_`, not starting with a digit. */
const NAME = /^[_A-Za-z][_0-9A-Za-z]*$/;
const KINDS: ReadonlySet<string> = new Set(['OBJECT', 'INTERFACE', 'UNION', 'ENUM', 'INPUT_OBJECT', 'SCALAR']);
/** What GraphQL says when a deprecation gives no reason. */
const NO_REASON = 'No longer supported';

/** Says where a value of the file is, as a JSON path, for warnings: its line, when it can be found. */
export type LineOf = (path: (string | number)[]) => number | undefined;

/**
 * Reads an introspection result: `{ "__schema": … }`, or the whole answer a server gives,
 * `{ "data": { "__schema": … } }`. Throws an error naming the file when it isn't one; anything a
 * page can be shown without goes to `warn` as `file:line: …`.
 */
export function readIntrospection(data: unknown, file: string, warn: (message: string) => void, lineOf: LineOf = () => undefined): GqlSchema {
  const wrapped = isObject(data) && isObject(data.data) && isObject(data.data.__schema);
  const schema = isObject(data) ? (wrapped ? (data.data as Record<string, unknown>).__schema : data.__schema) : undefined;
  if (!isObject(schema)) {
    const failed = isObject(data) && Array.isArray(data.errors) && data.errors.length > 0 ? firstError(data.errors) : undefined;
    if (failed !== undefined) throw new Error(`The GraphQL file ${file} is the answer to an introspection query that failed: ${failed}`);
    throw new Error(
      `The GraphQL file ${file} isn't an introspection result: it needs "__schema" at the top, or inside "data", as a GraphQL server answers the introspection query. ` +
        `A schema in GraphQL's own language goes in a .graphql or .gql file.`,
    );
  }
  const at: (string | number)[] = wrapped ? ['data', '__schema'] : ['__schema'];
  if (!Array.isArray(schema.types)) throw new Error(`The GraphQL file ${file} isn't an introspection result: its "__schema" has no list of "types".`);

  const where = (path: (string | number)[]) => {
    const line = lineOf([...at, ...path]);
    return line === undefined ? file : `${file}:${line}`;
  };
  const reader = new TypeReader(file, where, warn);
  const types = new Map<string, GqlType>();
  schema.types.forEach((raw, i) => {
    const type = reader.type(raw, ['types', i]);
    if (!type) return;
    if (types.has(type.name)) {
      warn(`${where(['types', i])}: the type "${type.name}" is listed twice, so the second is left out.`);
      return;
    }
    types.set(type.name, type);
  });

  // Every name a type refers to should be a type of the file; one that isn't is shown without a link.
  const missing = new Set<string>();
  const check = (ref: GqlTypeRef, what: string) => {
    const name = namedType(ref);
    if (types.has(name) || missing.has(name)) return;
    missing.add(name);
    warn(`${file}: ${what} has the type "${name}", which the file doesn't define.`);
  };
  for (const type of types.values()) {
    for (const field of type.fields) {
      check(field.type, `the field ${type.name}.${field.name}`);
      for (const arg of field.args) check(arg.type, `the argument ${type.name}.${field.name}(${arg.name}:)`);
    }
    for (const field of type.inputFields) check(field.type, `the input field ${type.name}.${field.name}`);
    const keep = (names: string[], wanted: GqlKind, what: string) =>
      names.filter((name) => {
        if (types.get(name)?.kind === wanted) return true;
        warn(`${file}: ${type.name} ${what} "${name}", which isn't ${wanted === 'INTERFACE' ? 'an interface' : 'an object type'} of the file, so it is left out.`);
        return false;
      });
    type.interfaces = keep(type.interfaces, 'INTERFACE', 'implements');
    type.possibleTypes = keep(type.possibleTypes, 'OBJECT', type.kind === 'UNION' ? 'has the member' : 'is implemented by');
  }

  const roots: GqlSchema['roots'] = {};
  for (const kind of OPERATION_KINDS) {
    const key = `${kind}Type`;
    const named = schema[key];
    if (named === null || named === undefined) continue;
    const name = isObject(named) ? named.name : undefined;
    if (typeof name !== 'string' || types.get(name)?.kind !== 'OBJECT') {
      warn(`${where([key])}: "${key}" doesn't name an object type of the file, so the schema has no ${kind === 'query' ? 'queries' : `${kind}s`}.`);
      continue;
    }
    roots[kind] = name;
  }

  const sorted = [...types.values()].sort((a, b) => compareNames(a.name, b.name));
  const read: GqlSchema = { file, roots, types: sorted, byName: new Map(sorted.map((type) => [type.name, type])), introspection: { __schema: schema } };
  const description = text(schema.description);
  if (description !== undefined) read.description = description;
  return read;
}

/** Reads the parts of each type, warning about what it leaves out. */
class TypeReader {
  readonly #file: string;
  readonly #where: (path: (string | number)[]) => string;
  readonly #warn: (message: string) => void;

  constructor(file: string, where: (path: (string | number)[]) => string, warn: (message: string) => void) {
    this.#file = file;
    this.#where = where;
    this.#warn = warn;
  }

  /** A named type, or `undefined` for a built-in `__` type or one that can't be read. */
  type(raw: unknown, path: (string | number)[]): GqlType | undefined {
    if (!isObject(raw) || typeof raw.kind !== 'string' || typeof raw.name !== 'string') {
      this.#warn(`${this.#where(path)}: a type without a "kind" and a "name" is left out.`);
      return undefined;
    }
    if (raw.name.startsWith('__')) return undefined;
    if (!this.#named(raw.name, 'a type', path)) return undefined;
    if (!KINDS.has(raw.kind)) {
      this.#warn(`${this.#where(path)}: the type "${raw.name}" is of the kind "${raw.kind}", which isn't a kind of named type, so it is left out.`);
      return undefined;
    }
    const kind = raw.kind as GqlKind;
    const type: GqlType = { kind, name: raw.name, oneOf: raw.isOneOf === true, fields: [], inputFields: [], interfaces: [], possibleTypes: [], enumValues: [] };
    const description = text(raw.description);
    if (description !== undefined) type.description = description;
    const specifiedBy = text(raw.specifiedByURL) ?? text(raw.specifiedByUrl);
    if (kind === 'SCALAR' && specifiedBy !== undefined) type.specifiedBy = specifiedBy;
    const owner = `the type ${raw.name}`;
    const name = raw.name;
    if (kind === 'OBJECT' || kind === 'INTERFACE') {
      const fields = this.#each(raw.fields, [...path, 'fields'], (item, at) => this.#field(item, at, name));
      type.fields = this.#once(fields, (field) => `the field ${name}.${field}`);
      type.interfaces = this.#names(raw.interfaces, [...path, 'interfaces'], owner);
    }
    if (kind === 'INTERFACE' || kind === 'UNION') type.possibleTypes = this.#names(raw.possibleTypes, [...path, 'possibleTypes'], owner);
    if (kind === 'INPUT_OBJECT') {
      const fields = this.#each(raw.inputFields, [...path, 'inputFields'], (item, at) => this.#inputValue(item, at, `the input field of ${name}`));
      type.inputFields = this.#once(fields, (field) => `the input field ${name}.${field}`);
    }
    if (kind === 'ENUM') {
      const values = this.#each(raw.enumValues, [...path, 'enumValues'], (item, at) => {
        if (!isObject(item) || typeof item.name !== 'string' || !this.#named(item.name, `a value of ${name}`, at)) return undefined;
        return { name: item.name, ...this.#about(item) };
      });
      type.enumValues = this.#once(values, (value) => `the value ${name}.${value}`);
    }
    return type;
  }

  #field(raw: unknown, path: (string | number)[], owner: string): GqlField | undefined {
    if (!isObject(raw) || typeof raw.name !== 'string') {
      this.#warn(`${this.#where(path)}: a field of ${owner} without a name is left out.`);
      return undefined;
    }
    if (!this.#named(raw.name, `a field of ${owner}`, path)) return undefined;
    const type = this.#ref(raw.type, [...path, 'type'], `the field ${owner}.${raw.name}`);
    if (!type) return undefined;
    const name = raw.name;
    const args = this.#each(raw.args, [...path, 'args'], (item, at) => this.#inputValue(item, at, `an argument of ${owner}.${name}`));
    return { name, args: this.#once(args, (arg) => `the argument ${owner}.${name}(${arg}:)`), type, ...this.#about(raw) };
  }

  #inputValue(raw: unknown, path: (string | number)[], what: string): GqlInputValue | undefined {
    if (!isObject(raw) || typeof raw.name !== 'string') {
      this.#warn(`${this.#where(path)}: ${what} without a name is left out.`);
      return undefined;
    }
    if (!this.#named(raw.name, what, path)) return undefined;
    const type = this.#ref(raw.type, [...path, 'type'], `"${raw.name}", ${what},`);
    if (!type) return undefined;
    const value: GqlInputValue = { name: raw.name, type, ...this.#about(raw) };
    if (typeof raw.defaultValue === 'string') value.defaultValue = raw.defaultValue;
    return value;
  }

  /** A description, and whether it is deprecated and why. */
  #about(raw: Record<string, unknown>): { description?: string } & Deprecatable {
    const about: { description?: string } & Deprecatable = { deprecated: raw.isDeprecated === true };
    const description = text(raw.description);
    if (description !== undefined) about.description = description;
    if (about.deprecated) about.deprecationReason = text(raw.deprecationReason) ?? NO_REASON;
    return about;
  }

  /** A type as a field has it, through its lists and non-nulls. */
  #ref(raw: unknown, path: (string | number)[], what: string): GqlTypeRef | undefined {
    const wraps: ('LIST' | 'NON_NULL')[] = [];
    let current = raw;
    while (isObject(current) && (current.kind === 'LIST' || current.kind === 'NON_NULL')) {
      if (wraps.length >= MAX_NESTING) {
        this.#warn(`${this.#where(path)}: the type of ${what} is nested more than ${MAX_NESTING} levels deep, so it is left out.`);
        return undefined;
      }
      // Two non-nulls in a row aren't a type: the inner one is read as the only one.
      if (!(current.kind === 'NON_NULL' && wraps.at(-1) === 'NON_NULL')) wraps.push(current.kind);
      current = current.ofType;
    }
    if (!isObject(current) || typeof current.name !== 'string' || !NAME.test(current.name)) {
      this.#warn(`${this.#where(path)}: the type of ${what} can't be read, so it is left out.`);
      return undefined;
    }
    let ref: GqlTypeRef = { kind: 'NAMED', name: current.name };
    for (const wrap of wraps.reverse()) ref = { kind: wrap, of: ref };
    return ref;
  }

  /** The names in a list of `{ "name": … }`, such as a type's interfaces. */
  #names(raw: unknown, path: (string | number)[], owner: string): string[] {
    const names = this.#each(raw, path, (item, at) => {
      if (!isObject(item) || typeof item.name !== 'string' || !NAME.test(item.name)) {
        this.#warn(`${this.#where(at)}: a type named by ${owner} can't be read, so it is left out.`);
        return undefined;
      }
      return item.name;
    });
    return names.map(({ value }) => value);
  }

  /** Each item of a list that reads, in order, with where it is in the file. Anything but a list is no items. */
  #each<T>(raw: unknown, path: (string | number)[], read: (item: unknown, at: (string | number)[]) => T | undefined): { value: T; at: (string | number)[] }[] {
    if (!Array.isArray(raw)) return [];
    const found: { value: T; at: (string | number)[] }[] = [];
    raw.forEach((item, i) => {
      const at = [...path, i];
      const value = read(item, at);
      if (value !== undefined) found.push({ value, at });
    });
    return found;
  }

  /**
   * Items read by `#each`, each name once. GraphQL lists each name once, so one listed again is
   * left out with a warning, as a type listed twice is: two queries of one name can't share a page.
   */
  #once<T extends { name: string }>(items: { value: T; at: (string | number)[] }[], what: (name: string) => string): T[] {
    const seen = new Set<string>();
    const kept: T[] = [];
    for (const { value, at } of items) {
      if (seen.has(value.name)) {
        this.#warn(`${this.#where(at)}: ${what(value.name)} is listed twice, so the second is left out.`);
        continue;
      }
      seen.add(value.name);
      kept.push(value);
    }
    return kept;
  }

  /** Whether a name is a GraphQL name; one that isn't is refused with a warning. */
  #named(name: string, what: string, path: (string | number)[]): boolean {
    if (NAME.test(name)) return true;
    this.#warn(`${this.#where(path)}: ${what} is named ${JSON.stringify(name.length > 80 ? `${name.slice(0, 79)}…` : name)}, which isn't a GraphQL name, so it is left out of ${this.#file}'s pages.`);
    return false;
  }
}

/** The named type inside lists and non-nulls: `Book` for `[Book!]!`. */
export function namedType(ref: GqlTypeRef): string {
  let current = ref;
  while (current.kind !== 'NAMED') current = current.of;
  return current.name;
}

/** A type as GraphQL writes it: `[Book!]!`. */
export function typeText(ref: GqlTypeRef): string {
  if (ref.kind === 'NAMED') return ref.name;
  if (ref.kind === 'LIST') return `[${typeText(ref.of)}]`;
  return `${typeText(ref.of)}!`;
}

/** Whether an argument or input field must be given: it can't be null and has no default. */
export function isRequired(value: GqlInputValue): boolean {
  return value.type.kind === 'NON_NULL' && value.defaultValue === undefined;
}

/** Whether a type is a scalar or an enum, which a query selects no fields of. */
export function isLeaf(type: GqlType | undefined): boolean {
  return type?.kind === 'SCALAR' || type?.kind === 'ENUM';
}

/** Names in a fixed order, whatever the computer's language: by letters first, then by case. */
export function compareNames(a: string, b: string): number {
  const x = a.toLowerCase();
  const y = b.toLowerCase();
  if (x !== y) return x < y ? -1 : 1;
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Text from the file, or `undefined` when there is none. */
function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

/** The first message of a GraphQL answer's `errors`, in one line. */
function firstError(errors: unknown[]): string {
  const [first] = errors;
  const message = isObject(first) && typeof first.message === 'string' ? first.message : 'no message given';
  const line = message.replace(/\s+/g, ' ').trim();
  return line.length > 200 ? `${line.slice(0, 199)}…` : line;
}
