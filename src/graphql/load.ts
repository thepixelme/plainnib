import type { ApiFiles } from '../api/files.ts';
import { readApiFile } from '../api/files.ts';
import { namedOnCommandLine } from '../api/site.ts';
import { CONFIG_FILE } from '../config.ts';
import { MAX_DATA_FILE_BYTES } from '../limits.ts';
import { readIntrospection, type GqlSchema, type LineOf } from './model.ts';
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
  return { schema: readIntrospection(read.data, read.file, apis.warn, jsonLines(read.text)) };
}

const QUOTE = 0x22;
const BACKSLASH = 0x5c;
const NEWLINE = 0x0a;
const OPEN_OBJECT = 0x7b;
const CLOSE_OBJECT = 0x7d;
const OPEN_LIST = 0x5b;
const CLOSE_LIST = 0x5d;
const COMMA = 0x2c;
const COLON = 0x3a;

/** Where a value starts in the text, and the line it is on. */
interface Place {
  at: number;
  line: number;
}

/**
 * Finds the line where the value at a path starts in valid JSON text, such as `["__schema",
 * "types", 2]` for the third type, for warnings. The file was parsed already, and a large one
 * would take seconds and gigabytes to parse again in a way that keeps where each value is, so the
 * text is scanned only along the paths asked for, from the first warning on. Where each item of a
 * list or object it passes through starts is kept, so each is scanned once, however many warnings
 * are about what it holds.
 */
function jsonLines(text: string): LineOf {
  /** The items of each list or object scanned, by its index or key, by where the list or object starts. */
  const scanned = new Map<number, Map<string | number, Place>>();
  let i = 0;
  let line = 1;

  /** Moves past spaces, tabs and line breaks. */
  const space = () => {
    for (; i < text.length; i++) {
      const c = text.charCodeAt(i);
      if (c === NEWLINE) line++;
      else if (c !== 0x20 && c !== 0x09 && c !== 0x0d) return;
    }
  };
  /** Moves past the string that starts at `i`. A string in JSON has no line breaks of its own. */
  const string = () => {
    for (i++; i < text.length; i++) {
      const c = text.charCodeAt(i);
      if (c === BACKSLASH) i++;
      else if (c === QUOTE) break;
    }
    i++;
  };
  /** Moves past the value that starts at `i`: a string, a list or object with all it holds, or a number, `true`, `false` or `null`. */
  const value = () => {
    const first = text.charCodeAt(i);
    if (first === QUOTE) return string();
    if (first !== OPEN_OBJECT && first !== OPEN_LIST) {
      // A number, `true`, `false` or `null` ends where the list or object it is in goes on.
      while (i < text.length && !/[\s,\]}]/.test(text.charAt(i))) i++;
      return;
    }
    let depth = 0;
    while (i < text.length) {
      const c = text.charCodeAt(i);
      if (c === QUOTE) {
        string();
        continue;
      }
      i++;
      if (c === NEWLINE) line++;
      else if (c === OPEN_OBJECT || c === OPEN_LIST) depth++;
      else if ((c === CLOSE_OBJECT || c === CLOSE_LIST) && --depth === 0) return;
    }
  };
  /** Where each item of the list or object at `place` starts. */
  const itemsOf = (place: Place) => {
    let items = scanned.get(place.at);
    if (items) return items;
    items = new Map();
    scanned.set(place.at, items);
    const open = text.charCodeAt(place.at);
    if (open !== OPEN_OBJECT && open !== OPEN_LIST) return items;
    i = place.at + 1;
    line = place.line;
    for (let index = 0; i < text.length; index++) {
      space();
      const c = text.charCodeAt(i);
      if (c === CLOSE_OBJECT || c === CLOSE_LIST) break;
      let key: string | number = index;
      if (open === OPEN_OBJECT) {
        const start = i;
        string();
        key = JSON.parse(text.slice(start, i)) as string;
        space();
        if (text.charCodeAt(i) !== COLON) break;
        i++;
        space();
      }
      // A key given twice is read as JSON.parse reads it: the last one counts.
      items.set(key, { at: i, line });
      value();
      space();
      if (text.charCodeAt(i) !== COMMA) break;
      i++;
    }
    return items;
  };

  let top: Place | undefined;
  return (path) => {
    if (!top) {
      i = 0;
      line = 1;
      space();
      top = { at: i, line };
    }
    let place: Place | undefined = top;
    for (const key of path) {
      place = itemsOf(place).get(key);
      if (!place) return undefined;
    }
    return place.line;
  };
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
  // A site made from API files has no settings entry to name: the file was named on the command line.
  const why = namedOnCommandLine(apis.files)
    ? `${path} is a schema in GraphQL's own language`
    : `the "graphql" entry in ${CONFIG_FILE} names ${path}, a schema in GraphQL's own language`;
  const graphql = loadGraphQl(graphQlNeed(apis.files.root, why));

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
