import type { ApiFiles } from '../api/files.ts';
import { readApiFile } from '../api/files.ts';
import { CONFIG_FILE } from '../config.ts';
import { MAX_DATA_FILE_BYTES } from '../limits.ts';
import { lineIn } from '../markdown/expand.ts';
import { readIntrospection, type GqlSchema } from './model.ts';
import { errorLine, errorLines, errorText, graphQlNeed, loadGraphQl, type PackageSchema } from './package.ts';

/*
 * Reads a `graphql` entry's file into the model of model.ts. A `.json` file is an introspection
 * result, read by our own code. A `.graphql` or `.gql` file is a schema in GraphQL's own language:
 * the `graphql` package reads and checks it, and gives the introspection result a server with
 * that schema would give, which is then read as a `.json` file is. So the same schema gives the
 * same pages either way.
 */

/** A schema, read, and the package's own form of it when the package read the file. */
export interface LoadedSchema {
  schema: GqlSchema;
  /** The schema as the package built it, for checking examples against, when it read the file. */
  built?: PackageSchema;
}

/** The file names a schema in GraphQL's own language has. */
const LANGUAGE_FILE = /\.(graphql|gql)$/i;

/** The schema of a `graphql` entry's file, read once per build. Throws an error naming the file when it can't be read. */
export function loadSchema(apis: ApiFiles, file: string): LoadedSchema {
  return apis.once('graphql', file, () => readSchema(apis, file));
}

function readSchema(apis: ApiFiles, file: string): LoadedSchema {
  if (LANGUAGE_FILE.test(file)) return readLanguageFile(apis, file);
  if (!/\.json$/i.test(file)) {
    throw new Error(
      `The GraphQL file ${file} must be a schema in GraphQL's own language, in a .graphql or .gql file, or an introspection result, in a .json file.`,
    );
  }
  const read = readApiFile('GraphQL', file, apis.files);
  return { schema: readIntrospection(read.data, read.file, apis.warn, (path) => lineIn(read, path)) };
}

/** Reads a schema in GraphQL's own language with the `graphql` package. */
function readLanguageFile(apis: ApiFiles, file: string): LoadedSchema {
  const located = apis.files.locate(file, CONFIG_FILE);
  if ('problem' in located) throw new Error(`The GraphQL file "${file}" ${located.problem}.`);
  const path = located.file;
  let source: string;
  try {
    source = apis.files.readText(path, MAX_DATA_FILE_BYTES);
  } catch (error) {
    const message = (error as Error).message;
    const prefix = `points to ${path}, which `;
    throw new Error(`The GraphQL file ${path} ${message.startsWith(prefix) ? message.slice(prefix.length) : `can't be read: ${message}`}.`);
  }
  const graphql = loadGraphQl(graphQlNeed(apis.files.root, `the "graphql" entry in ${CONFIG_FILE} names ${path}, a schema in GraphQL's own language`));

  let document;
  try {
    document = graphql.parse(source);
  } catch (error) {
    const line = errorLine(error);
    throw new Error(`${path}${line === undefined ? '' : `:${line}`}: ${errorText(error)}`);
  }
  let built: PackageSchema;
  try {
    built = graphql.buildASTSchema(document);
  } catch (error) {
    const line = errorLine(error);
    throw new Error(`${path}${line === undefined ? '' : `:${line}`}: ${errorText(error)}`);
  }
  const problems = graphql.validateSchema(built);
  if (problems.length > 0) throw new Error(`The GraphQL file ${path} isn't a valid schema:\n${errorLines(path, problems)}`);

  let introspection: unknown;
  try {
    introspection = graphql.introspectionFromSchema(built);
  } catch (error) {
    throw new Error(`The GraphQL file ${path} can't be read: ${errorText(error)}`);
  }
  return { schema: readIntrospection(introspection, path, apis.warn), built };
}
