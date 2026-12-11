import type { ApiFiles } from '../api/files.ts';
import { CONFIG_FILE } from '../config.ts';
import { MAX_DATA_FILE_BYTES, MAX_MADE_DEPTH, MAX_MADE_FIELDS, MAX_MADE_VALUES, MAX_NESTING } from '../limits.ts';
import type { LoadedSchema } from './load.ts';
import { isLeaf, isRequired, namedType, typeText, type GqlField, type GqlInputValue, type GqlSchema, type GqlType, type GqlTypeRef, type OperationKind } from './model.ts';
import {
  errorLine,
  errorLines,
  errorText,
  graphQlNeed,
  loadGraphQl,
  type FragmentNode,
  type OperationNode,
  type PackageSchema,
  type SelectionSetNode,
  type TypeNode,
} from './package.ts';

/*
 * The example on each operation's page: a request, its variables, and a sample answer.
 *
 * An entry's `examples` file holds named operations in GraphQL's own language; each is the
 * example on the pages of the fields it selects at its top, shown as written, with the fragments
 * it uses. The file is read and checked against the schema with the `graphql` package, and a
 * mistake in it stops the build, naming its line. An operation no example uses gets one made
 * here: the fields of the type it returns, two levels deep, with scalars and enums only at the
 * last level, and no field that has required arguments past the top. It selects at most
 * `MAX_MADE_FIELDS` fields, with a `# …` line where it leaves some out.
 *
 * Variables and answers are made up from the types: the first value of an enum, and a fixed value
 * for each scalar, so builds stay the same. Made variables hold at most `MAX_MADE_VALUES` values,
 * `MAX_MADE_DEPTH` levels deep; the fields past that are left out.
 */

/** One example of an operation. */
export interface GqlExample {
  /** The operation's name, such as `FindBook`. */
  name: string;
  kind: OperationKind;
  /** Markdown: the description written before the operation in the examples file. */
  description?: string;
  /** The operation as shown and sent, with the fragments it uses. */
  text: string;
  /** Values for its variables, by name; none when it has no variables. */
  variables?: Record<string, unknown>;
  /** A made-up answer, `{ "data": … }`. */
  response: unknown;
  /** The fields it selects at its top, by name, in order. */
  fields: string[];
}

/**
 * What is selected: a field, under its response key, or the fields of a fragment, on the type it
 * names. In a made request, `more` stands where fields are left out to keep it short.
 */
type Pick = { kind: 'field'; key: string; name: string; picks: Pick[] } | { kind: 'on'; type?: string; picks: Pick[] } | { kind: 'more' };

const TYPENAME: Pick = { kind: 'field', key: '__typename', name: '__typename', picks: [] };
const MORE: Pick = { kind: 'more' };
/** How many levels of a type's fields a made example selects. */
const LEVELS = 2;
/** How many fields an examples file's operation may select, fragments counted each time they are used, so a few nested fragments can't make a huge answer. */
const MAX_PICKS = 5000;

/** Sample values of the built-in scalars. */
const SCALARS: Record<string, unknown> = { String: 'string', ID: '1', Int: 0, Float: 0, Boolean: true };
/** Sample values of scalars that many schemas name alike, by their name in lower case. */
const NAMED_SCALARS: Record<string, unknown> = {
  datetime: '2026-01-01T12:00:00Z',
  date: '2026-01-01',
  time: '12:00:00Z',
  url: 'https://example.com',
  uri: 'https://example.com',
  email: 'user@example.com',
  emailaddress: 'user@example.com',
  uuid: 'f81d4fae-7dec-11d0-a765-00a0c91e6bf6',
  json: {},
};

/** The example made for an operation that the examples file doesn't use. */
export function madeExample(schema: GqlSchema, kind: OperationKind, field: GqlField): GqlExample {
  const required = field.args.filter((arg) => !arg.deprecated && isRequired(arg));
  const name = `${field.name.charAt(0).toUpperCase()}${field.name.slice(1)}`;
  const variables = required.map((arg) => `$${arg.name}: ${typeText(arg.type)}`).join(', ');
  const args = required.map((arg) => `${arg.name}: $${arg.name}`).join(', ');
  const picks = within(selectionOf(schema, namedType(field.type), 1), { left: MAX_MADE_FIELDS });
  const lines = [`${kind} ${name}${variables ? `(${variables})` : ''} {`];
  const top = `  ${field.name}${args ? `(${args})` : ''}`;
  if (picks.length === 0) {
    lines.push(top);
  } else {
    lines.push(`${top} {`);
    printPicks(picks, 4, lines);
    lines.push('  }');
  }
  lines.push('}');
  const example: GqlExample = {
    name,
    kind,
    text: lines.join('\n'),
    response: { data: Object.fromEntries([[field.name, outputSample(schema, field.type, picks, 0)]]) },
    fields: [field.name],
  };
  if (required.length > 0) {
    const budget = { left: MAX_MADE_VALUES };
    const values: [string, unknown][] = [];
    for (const arg of required) {
      const value = inputSample(schema, arg.type, 0, new Set(), budget);
      if (value === LEFT_OUT) break;
      values.push([arg.name, value]);
    }
    // fromEntries keeps a name such as `__proto__` an ordinary key.
    example.variables = Object.fromEntries(values);
  }
  return example;
}

/**
 * Each schema's made selections, by level and type, before they are cut to `MAX_MADE_FIELDS`. A
 * type's fields are looked at once for each level, however many examples select them, and each
 * selection is kept once however many fields have its type, so a schema whose types each have
 * hundreds of fields of a type with hundreds more makes them quickly, and in little memory.
 */
const selections = new WeakMap<GqlSchema, Map<string, Pick[]>>();

/** A selection of `selections`, made the first time it is asked for. */
function cached(schema: GqlSchema, key: string, make: () => Pick[]): Pick[] {
  let made = selections.get(schema);
  if (!made) selections.set(schema, (made = new Map()));
  let picks = made.get(key);
  if (!picks) made.set(key, (picks = make()));
  return picks;
}

/** The fields a made example selects of a type, at `level` (the top's own fields are level 1). */
function selectionOf(schema: GqlSchema, typeName: string, level: number): Pick[] {
  return cached(schema, `selection ${level} ${typeName}`, () => {
    const type = schema.byName.get(typeName);
    if (!type || isLeaf(type)) return [];
    if (type.kind === 'UNION') {
      const picks: Pick[] = [TYPENAME];
      for (const member of type.possibleTypes) {
        const inner = fieldsOf(schema, member, level);
        if (inner.length > 0) picks.push({ kind: 'on', type: member, picks: inner });
      }
      return picks;
    }
    const picks = fieldsOf(schema, typeName, level);
    return picks.length > 0 ? picks : [TYPENAME];
  });
}

/** An object's or interface's fields that a made example selects: those without required arguments, and not deprecated. */
function fieldsOf(schema: GqlSchema, typeName: string, level: number): Pick[] {
  return cached(schema, `fields ${level} ${typeName}`, () => {
    const type = schema.byName.get(typeName);
    if (!type || (type.kind !== 'OBJECT' && type.kind !== 'INTERFACE')) return [];
    const picks: Pick[] = [];
    for (const field of type.fields) {
      if (field.deprecated || field.args.some(isRequired)) continue;
      const inner = schema.byName.get(namedType(field.type));
      if (!inner) continue;
      if (isLeaf(inner)) {
        picks.push({ kind: 'field', key: field.name, name: field.name, picks: [] });
      } else if (level < LEVELS) {
        const sub = selectionOf(schema, inner.name, level + 1);
        // A selection of `__typename` alone says little, so the field is left out.
        if (sub.some((pick) => pick !== TYPENAME)) picks.push({ kind: 'field', key: field.name, name: field.name, picks: sub });
      }
    }
    return picks;
  });
}

/**
 * A made selection cut to the fields `budget` has left, each field counting one, with `MORE`
 * where some are left out. A field or fragment whose own fields are all left out goes with them,
 * as GraphQL can't select an object without naming one of its fields.
 */
function within(picks: Pick[], budget: { left: number }): Pick[] {
  const chosen: Pick[] = [];
  for (const pick of picks) {
    if (budget.left <= 0) return [...chosen, MORE];
    if (pick.kind === 'more') continue;
    if (pick.kind === 'field') budget.left--;
    if (pick.picks.length === 0) {
      chosen.push(pick);
      continue;
    }
    const inner = within(pick.picks, budget);
    if (inner.some((each) => each.kind === 'on' || (each.kind === 'field' && each !== TYPENAME))) chosen.push({ ...pick, picks: inner });
    else if (budget.left <= 0) return [...chosen, MORE];
  }
  return chosen;
}

/** Adds a selection to `lines` as GraphQL writes it, indented by `indent` spaces. */
function printPicks(picks: Pick[], indent: number, lines: string[]): void {
  const pad = ' '.repeat(indent);
  for (const pick of picks) {
    if (pick.kind === 'more') {
      lines.push(`${pad}# … more fields left out`);
    } else if (pick.kind === 'on') {
      lines.push(`${pad}... on ${pick.type} {`);
      printPicks(pick.picks, indent + 2, lines);
      lines.push(`${pad}}`);
    } else if (pick.picks.length === 0) {
      lines.push(`${pad}${pick.name}`);
    } else {
      lines.push(`${pad}${pick.name} {`);
      printPicks(pick.picks, indent + 2, lines);
      lines.push(`${pad}}`);
    }
  }
}

// ---- Made-up values --------------------------------------------------------------------------

/** A value of a scalar or an enum. */
function leafSample(type: GqlType): unknown {
  if (type.kind === 'ENUM') return (type.enumValues.find((value) => !value.deprecated) ?? type.enumValues[0])?.name ?? null;
  if (Object.hasOwn(SCALARS, type.name)) return SCALARS[type.name];
  const lower = type.name.toLowerCase();
  return Object.hasOwn(NAMED_SCALARS, lower) ? structuredClone(NAMED_SCALARS[lower]) : 'string';
}

/** Stands for a value left out of made variables, past `MAX_MADE_VALUES` or `MAX_MADE_DEPTH`. */
const LEFT_OUT = Symbol('left out');

const requiredFields = new WeakMap<GqlType, GqlInputValue[]>();

/** An input type's required fields that aren't deprecated, found once for each type, as made variables may fill one type many times. */
function requiredOf(type: GqlType): GqlInputValue[] {
  let fields = requiredFields.get(type);
  if (!fields) requiredFields.set(type, (fields = type.inputFields.filter((field) => !field.deprecated && isRequired(field))));
  return fields;
}

/**
 * A value to send for an argument or a variable: for an input object, its fields two levels
 * deep, then only the required ones, leaving out those with a default and any that would lead
 * back into a type being filled in. Each value made, objects and lists included, takes one from
 * `budget`. Once it is spent, or past `MAX_MADE_DEPTH`, `LEFT_OUT` comes back, and the object being
 * filled in stops there.
 */
function inputSample(schema: GqlSchema, ref: GqlTypeRef, depth: number, open: Set<string>, budget: { left: number }): unknown {
  if (ref.kind === 'NON_NULL') return inputSample(schema, ref.of, depth, open, budget);
  if (depth > MAX_MADE_DEPTH || budget.left <= 0) return LEFT_OUT;
  budget.left--;
  if (ref.kind !== 'NAMED') {
    // A list, of one item.
    const item = inputSample(schema, ref.of, depth + 1, open, budget);
    return item === LEFT_OUT ? [] : [item];
  }
  const type = schema.byName.get(ref.name);
  if (!type) return null;
  if (isLeaf(type)) return leafSample(type);
  if (type.kind !== 'INPUT_OBJECT') return null;
  open.add(type.name);
  const entries: [string, unknown][] = [];
  for (const field of depth >= LEVELS - 1 ? requiredOf(type) : type.inputFields) {
    if (field.deprecated) continue;
    if (!isRequired(field) && (field.defaultValue !== undefined || open.has(namedType(field.type)))) continue;
    const value = inputSample(schema, field.type, depth + 1, open, budget);
    if (value === LEFT_OUT) break;
    entries.push([field.name, value]);
    // `@oneOf` takes exactly one field.
    if (type.oneOf) break;
  }
  open.delete(type.name);
  return Object.fromEntries(entries);
}

/** An answer for a field of the type `ref`, with the fields `picks` selects. */
function outputSample(schema: GqlSchema, ref: GqlTypeRef, picks: Pick[], depth: number): unknown {
  if (depth > MAX_NESTING) return null;
  if (ref.kind !== 'NAMED') return ref.kind === 'NON_NULL' ? outputSample(schema, ref.of, picks, depth) : [outputSample(schema, ref.of, picks, depth + 1)];
  const type = schema.byName.get(ref.name);
  if (!type) return null;
  if (isLeaf(type)) return leafSample(type);
  if (type.kind === 'OBJECT') return objectSample(schema, type, type, picks, depth);
  // An interface or a union is answered by one of its types: the first that a fragment names, else the first.
  const candidates = type.possibleTypes.map((name) => schema.byName.get(name)).filter((found) => found?.kind === 'OBJECT') as GqlType[];
  const named = (candidate: GqlType) => picks.some((pick) => pick.kind === 'on' && pick.type !== undefined && pick.type !== type.name && applies(schema, pick.type, candidate));
  const concrete = candidates.find(named) ?? candidates[0];
  return objectSample(schema, concrete ?? type, type, picks, depth);
}

/** An object's answer: each field picked, under its key, with what fragments on the object's type add. */
function objectSample(schema: GqlSchema, concrete: GqlType, declared: GqlType, picks: Pick[], depth: number): Record<string, unknown> {
  const values = new Map<string, unknown>();
  const add = (key: string, value: unknown) => values.set(key, values.has(key) ? merged(values.get(key), value) : value);
  for (const pick of picks) {
    if (pick.kind === 'more') continue;
    if (pick.kind === 'on') {
      if (!applies(schema, pick.type, concrete) && pick.type !== declared.name) continue;
      for (const [key, value] of Object.entries(objectSample(schema, concrete, declared, pick.picks, depth + 1))) add(key, value);
      continue;
    }
    if (pick.name === '__typename') {
      add(pick.key, concrete.name);
      continue;
    }
    const field = concrete.fields.find((candidate) => candidate.name === pick.name) ?? declared.fields.find((candidate) => candidate.name === pick.name);
    if (field) add(pick.key, outputSample(schema, field.type, pick.picks, depth + 1));
  }
  // fromEntries keeps a key such as `__proto__` an ordinary key.
  return Object.fromEntries(values);
}

/** Two answers for the same key, as GraphQL merges them: objects field by field, lists item by item. */
function merged(a: unknown, b: unknown): unknown {
  if (Array.isArray(a) && Array.isArray(b)) return a.map((item, i) => merged(item, b[i]));
  if (isRecord(a) && isRecord(b)) {
    const all = new Map(Object.entries(a));
    for (const [key, value] of Object.entries(b)) all.set(key, all.has(key) ? merged(all.get(key), value) : value);
    return Object.fromEntries(all);
  }
  return b === undefined ? a : b;
}

/** Whether a fragment on the type `condition` applies to an object of the type `concrete`. */
function applies(schema: GqlSchema, condition: string | undefined, concrete: GqlType): boolean {
  if (condition === undefined || condition === concrete.name) return true;
  const type = schema.byName.get(condition);
  if (type?.kind === 'INTERFACE') return concrete.interfaces.includes(condition) || type.possibleTypes.includes(concrete.name);
  if (type?.kind === 'UNION') return type.possibleTypes.includes(concrete.name);
  return false;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

// ---- The examples file -------------------------------------------------------------------------

/**
 * The examples in an entry's `examples` file, read once per build for each schema. Throws an
 * error naming the file and line when the file can't be read, has an operation without a name, or
 * doesn't fit the schema.
 */
export function fileExamples(apis: ApiFiles, loaded: LoadedSchema, examples: string): GqlExample[] {
  return apis.once(`graphql-examples\n${loaded.schema.file}`, examples, () => readExamples(apis, loaded, examples));
}

function readExamples(apis: ApiFiles, loaded: LoadedSchema, examples: string): GqlExample[] {
  const { schema } = loaded;
  const located = apis.files.locate(examples, CONFIG_FILE);
  if ('problem' in located) throw new Error(`The GraphQL examples file "${examples}" ${located.problem}.`);
  const file = located.file;
  let source: string;
  try {
    source = apis.files.readText(file, MAX_DATA_FILE_BYTES);
  } catch (error) {
    const message = (error as Error).message;
    const prefix = `points to ${file}, which `;
    throw new Error(`The GraphQL examples file ${file} ${message.startsWith(prefix) ? message.slice(prefix.length) : `can't be read: ${message}`}.`);
  }
  const graphql = loadGraphQl(graphQlNeed(apis.files.root, `the "graphql" entry for ${schema.file} in ${CONFIG_FILE} names the examples file ${file}`));
  let built: PackageSchema | undefined = loaded.built;
  if (!built) {
    try {
      built = graphql.buildClientSchema(schema.introspection);
    } catch (error) {
      throw new Error(`The GraphQL file ${schema.file} can't be read by the graphql package, to check the examples in ${file} against it: ${errorText(error)}`);
    }
    const problems = graphql.validateSchema(built);
    if (problems.length > 0) {
      throw new Error(`The GraphQL file ${schema.file} isn't a valid schema, so the examples in ${file} can't be checked against it: ${problems.map(errorText).join(' ')}`);
    }
  }

  let document;
  try {
    document = graphql.parse(source);
  } catch (error) {
    const line = errorLine(error);
    throw new Error(`${file}${line === undefined ? '' : `:${line}`}: ${errorText(error)}`);
  }
  const fragments = new Map<string, FragmentNode>();
  const operations: OperationNode[] = [];
  for (const definition of document.definitions) {
    if (definition.kind === 'FragmentDefinition') fragments.set(definition.name.value, definition);
    else if (definition.kind === 'OperationDefinition') operations.push(definition);
  }
  for (const operation of operations) {
    if (!operation.name) {
      const line = operation.loc?.startToken.line;
      throw new Error(
        `${file}${line === undefined ? '' : `:${line}`}: an operation has no name. Name each operation in an examples file, such as "query FindBook { … }": the name labels its example.`,
      );
    }
  }
  const problems = graphql.validate(built, document);
  if (problems.length > 0) throw new Error(`The examples in ${file} don't fit the schema in ${schema.file}:\n${errorLines(file, problems)}`);

  return operations.map((operation) => {
    const kind = operation.operation;
    const root = schema.byName.get(schema.roots[kind] ?? '');
    const budget = { left: MAX_PICKS };
    const picks = picksOf(operation.selectionSet, fragments, 0, new Set(), budget);
    if (budget.left < 0) apis.warn(`${file}:${operation.loc?.startToken.line ?? 1}: the operation ${operation.name?.value} selects more than ${MAX_PICKS} fields, counting its fragments each time, so its sample answer is cut short.`);
    const example: GqlExample = {
      name: operation.name?.value ?? '',
      kind,
      text: operationText(source, operation, fragments),
      response: { data: root ? objectSample(schema, root, root, picks, 0) : null },
      fields: [...new Set(topFields(picks))],
    };
    const description = operation.description?.value;
    if (description?.trim()) example.description = description;
    const variables = operation.variableDefinitions ?? [];
    if (variables.length > 0) {
      const budget = { left: MAX_MADE_VALUES };
      const values: [string, unknown][] = [];
      for (const definition of variables) {
        const given = definition.defaultValue === undefined ? undefined : graphql.valueFromASTUntyped(definition.defaultValue);
        const ref = refOf(definition.type, 0);
        const value = given !== undefined ? given : ref ? inputSample(schema, ref, 0, new Set(), budget) : null;
        if (value !== LEFT_OUT) values.push([definition.variable.name.value, value]);
      }
      example.variables = Object.fromEntries(values);
    }
    return example;
  });
}

/** What a selection set picks, with each fragment it uses put in its place. */
function picksOf(set: SelectionSetNode, fragments: Map<string, FragmentNode>, depth: number, using: Set<string>, budget: { left: number }): Pick[] {
  if (depth > MAX_NESTING) return [];
  const picks: Pick[] = [];
  for (const selection of set.selections) {
    if (--budget.left < 0) break;
    if (selection.kind === 'Field') {
      const inner = selection.selectionSet ? picksOf(selection.selectionSet, fragments, depth + 1, using, budget) : [];
      picks.push({ kind: 'field', key: selection.alias?.value ?? selection.name.value, name: selection.name.value, picks: inner });
    } else if (selection.kind === 'InlineFragment') {
      const type = selection.typeCondition?.name.value;
      picks.push({ kind: 'on', ...(type === undefined ? {} : { type }), picks: picksOf(selection.selectionSet, fragments, depth + 1, using, budget) });
    } else if (selection.kind === 'FragmentSpread') {
      const name = selection.name.value;
      const fragment = fragments.get(name);
      if (!fragment || using.has(name)) continue;
      using.add(name);
      picks.push({ kind: 'on', type: fragment.typeCondition.name.value, picks: picksOf(fragment.selectionSet, fragments, depth + 1, using, budget) });
      using.delete(name);
    }
  }
  return picks;
}

/** The fields an operation selects at its top, through fragments there. */
function topFields(picks: Pick[]): string[] {
  return picks.flatMap((pick) => (pick.kind === 'on' ? topFields(pick.picks) : pick.kind === 'more' || pick.name === '__typename' ? [] : [pick.name]));
}

/** An operation as written in the file, then each fragment it uses, in the file's order. */
function operationText(source: string, operation: OperationNode, fragments: Map<string, FragmentNode>): string {
  const used = new Set<string>();
  const visit = (set: SelectionSetNode) => {
    for (const selection of set.selections) {
      if (selection.kind === 'FragmentSpread') {
        const name = selection.name.value;
        const fragment = fragments.get(name);
        if (used.has(name) || !fragment) continue;
        used.add(name);
        visit(fragment.selectionSet);
      } else if (selection.selectionSet) {
        visit(selection.selectionSet);
      }
    }
  };
  visit(operation.selectionSet);
  // A description written before a definition is shown above the example, not sent: not every server reads one there.
  const written = (node: OperationNode | FragmentNode) => (node.loc ? source.slice(node.description?.loc?.end ?? node.loc.start, node.loc.end).trimStart() : '');
  const parts = [operation, ...[...fragments.values()].filter((fragment) => used.has(fragment.name.value))];
  parts.sort((a, b) => (a.loc?.start ?? 0) - (b.loc?.start ?? 0));
  return parts.map(written).join('\n\n');
}

/** A variable's type, as the model writes types. */
function refOf(node: TypeNode, depth: number): GqlTypeRef | undefined {
  if (depth > MAX_NESTING) return undefined;
  if (node.kind === 'NamedType') return { kind: 'NAMED', name: node.name.value };
  const of = refOf(node.type, depth + 1);
  return of && { kind: node.kind === 'ListType' ? 'LIST' : 'NON_NULL', of };
}
