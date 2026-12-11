import { createRequire } from 'node:module';
import { findExtra, GRAPHQL, type ExtraNeed } from '../extras.ts';

/*
 * The `graphql` package, which reads GraphQL's own language: schemas in `.graphql` and `.gql`
 * files, and the examples file. A site installs it only for these; an introspection result needs
 * no package. It is loaded the way Node's `require` loads it, at once, since a reader makes its
 * pages without waiting, and the parts plainnib uses are described by types of our own, so
 * plainnib builds and type-checks without it.
 */

/** A schema the package built. plainnib only hands it back to the package. */
export interface PackageSchema {
  readonly __packageSchema?: never;
}

/** An error the package gives, with where it is in the text it read. */
export interface PackageError {
  message: string;
  locations?: readonly { line: number; column: number }[];
}

/** Where a node is in the text it was read from. */
export interface NodeLoc {
  start: number;
  end: number;
  startToken: { line: number };
}

interface Named {
  value: string;
  loc?: NodeLoc;
}

/** A document of operations and fragments, as the package reads it. Only the parts plainnib uses are described. */
export interface DocumentNode {
  definitions: readonly DefinitionNode[];
}

export type DefinitionNode = OperationNode | FragmentNode | { kind: 'Other'; loc?: NodeLoc };

export interface OperationNode {
  kind: 'OperationDefinition';
  operation: 'query' | 'mutation' | 'subscription';
  name?: Named;
  /** GraphQL lets an operation have a description, written before it. */
  description?: Named;
  variableDefinitions?: readonly VariableNode[];
  selectionSet: SelectionSetNode;
  loc?: NodeLoc;
}

export interface FragmentNode {
  kind: 'FragmentDefinition';
  name: Named;
  description?: Named;
  typeCondition: { name: Named };
  selectionSet: SelectionSetNode;
  loc?: NodeLoc;
}

export interface VariableNode {
  variable: { name: Named };
  type: TypeNode;
  defaultValue?: unknown;
}

export type TypeNode = { kind: 'NamedType'; name: Named } | { kind: 'ListType' | 'NonNullType'; type: TypeNode };

export interface SelectionSetNode {
  selections: readonly SelectionNode[];
}

export type SelectionNode =
  | { kind: 'Field'; alias?: Named; name: Named; selectionSet?: SelectionSetNode }
  | { kind: 'FragmentSpread'; name: Named }
  | { kind: 'InlineFragment'; typeCondition?: { name: Named }; selectionSet: SelectionSetNode };

/** The parts of the package plainnib uses. */
export interface GraphQlPackage {
  version: string;
  /** Reads a document. Throws an error with `locations` when it can't. */
  parse(source: string): DocumentNode;
  /** Builds a schema from a document of type definitions. Throws when they don't make one. */
  buildASTSchema(document: DocumentNode): PackageSchema;
  /** Builds a schema from an introspection result. */
  buildClientSchema(introspection: unknown): PackageSchema;
  /** The introspection result a server with the schema would give. */
  introspectionFromSchema(schema: PackageSchema): unknown;
  /** What is wrong with a schema, such as a type that doesn't have the fields its interface asks for. */
  validateSchema(schema: PackageSchema): readonly PackageError[];
  /** What is wrong with a document of operations, checked against a schema. */
  validate(schema: PackageSchema, document: DocumentNode): readonly PackageError[];
  /** A value written in GraphQL's own language, such as a variable's default, as plain data. */
  valueFromASTUntyped(node: unknown): unknown;
}

const FUNCTIONS = ['parse', 'buildASTSchema', 'buildClientSchema', 'introspectionFromSchema', 'validateSchema', 'validate', 'valueFromASTUntyped'] as const;

/** Each package loaded, by the file it was loaded from, so a build loads it once. */
const loaded = new Map<string, GraphQlPackage>();

/**
 * Finds the `graphql` package from the site's project (see src/extras.ts) and loads it. Without
 * it, or with a version plainnib doesn't work with, the build stops and says how to install it.
 */
export function loadGraphQl(need: ExtraNeed): GraphQlPackage {
  const found = findExtra(GRAPHQL, need);
  const ready = loaded.get(found.entry);
  if (ready) return ready;
  let module: unknown;
  try {
    module = createRequire(import.meta.url)(found.entry);
  } catch (error) {
    throw new Error(`graphql ${found.version} in ${found.folder} couldn't be loaded (${(error as Error).message}). Install it again, or another version.`);
  }
  const parts = (typeof module === 'object' && module !== null ? module : {}) as Record<string, unknown>;
  const missing = FUNCTIONS.find((name) => typeof parts[name] !== 'function');
  if (missing) throw new Error(`graphql ${found.version} in ${found.folder} has no ${missing}, which plainnib uses to read GraphQL. Install it again, or another version.`);
  const call = (name: (typeof FUNCTIONS)[number]) => parts[name] as (...args: unknown[]) => unknown;
  const graphql: GraphQlPackage = {
    version: found.version,
    parse: (source) => call('parse')(source) as DocumentNode,
    buildASTSchema: (document) => call('buildASTSchema')(document) as PackageSchema,
    buildClientSchema: (introspection) => call('buildClientSchema')(introspection) as PackageSchema,
    introspectionFromSchema: (schema) => call('introspectionFromSchema')(schema),
    validateSchema: (schema) => call('validateSchema')(schema) as readonly PackageError[],
    validate: (schema, document) => call('validate')(schema, document) as readonly PackageError[],
    valueFromASTUntyped: (node) => call('valueFromASTUntyped')(node),
  };
  loaded.set(found.entry, graphql);
  return graphql;
}

/** The line an error of the package is on, when it says. */
export function errorLine(error: unknown): number | undefined {
  const locations = (error as PackageError | undefined)?.locations;
  return Array.isArray(locations) ? locations[0]?.line : undefined;
}

/** What the package says, in one line. */
export function errorText(error: unknown): string {
  const message = error instanceof Error || (typeof error === 'object' && error !== null && 'message' in error) ? String((error as { message: unknown }).message) : String(error);
  return message.replace(/\s+/g, ' ').trim();
}

/** Each of a list of the package's errors as `file:line: message`, at most `most` of them, then how many more there are. */
export function errorLines(file: string, errors: readonly PackageError[], most = 5): string {
  const lines = errors.slice(0, most).map((error) => {
    const line = errorLine(error);
    return `${file}${line === undefined ? '' : `:${line}`}: ${errorText(error)}`;
  });
  if (errors.length > most) lines.push(`…and ${errors.length - most} more.`);
  return lines.join('\n');
}

/** Why the package is needed, for the message when it can't be used: the entry that needs it, in the content folder `folder`. */
export function graphQlNeed(folder: string, reason: string): ExtraNeed {
  return { feature: 'Reading GraphQL files', reason, folder };
}
