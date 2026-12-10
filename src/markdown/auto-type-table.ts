import { realpathSync, statSync } from 'node:fs';
import { dirname, isAbsolute, posix, relative, resolve, sep } from 'node:path';
import { CONFIG_FILE } from '../config.ts';
import { projectFolder } from '../extras.ts';
import { MAX_INCLUDE_BYTES } from '../limits.ts';
import { text, walk, type AutoTypeTableRequest, type MdNode, type TypeField } from './nodes.ts';
import { markdownBlocks } from './snippet.ts';
import { typeTableNode } from './type-table.ts';
import { READ_RULE, refusedFiles, type SiteSettings, type TsChecker, type TsProgram, type TsSymbol, type TsType, type TypeScript, type TypeScriptService } from './typescript.ts';

/*
 * `<AutoTypeTable path="./types.ts" name="Options" />`: a type table (src/markdown/type-table.ts)
 * whose fields TypeScript reads from a file. Each field shows its name, its type as TypeScript
 * writes it, whether it is required, its `@default` (or TSDoc's `@defaultValue`), whether it is
 * `@deprecated`, and its doc comment, read as Markdown, with the `@deprecated` note after it. Fields
 * marked `@internal` are left out.
 *
 * The type is an interface, or a type alias of an object type or of object types joined with `&`,
 * exported from the file, directly or through `export { … } from`. A class, a function, an enum, a
 * union or an array is refused, with a warning; index signatures, such as `[key: string]: unknown`,
 * aren't fields, and are left out.
 *
 * The fields come in TypeScript's order: for an interface, its own in the order written, then those
 * it inherits, base by base. A field's type is as TypeScript 7 writes it, which puts a union's
 * members in an order of its own, not as written: string literals in alphabetical order, numbers in
 * numeric order, `string` before `number`, and `null` and `undefined` last. A type named from
 * another file keeps its name, such as `Size`. A long type is shortened as an editor shortens it,
 * such as `"a" | "b" | ... 98 more ... | "z"`. An optional field's type is shown without the
 * `undefined` TypeScript adds to it.
 *
 * `path` is relative to the file the tag is written in, as for `<include>`. The file must be in the
 * content folder, or in a folder named in the `typeSources` setting, and the rules for the files
 * pages read hold inside each: no name starting with `.`, no `node_modules`, and no link that leads
 * out of them. TypeScript then reads what the file imports as it would for the project, with the
 * project's `tsconfig.json` (see `siteSettings`), but only files it may read for pages (see
 * src/markdown/typescript.ts): a table whose file leads it to another is a placeholder.
 *
 * `prepareMdx` (src/markdown/mdx.ts) checks the tag and notes it. Once the page is read, TypeScript
 * is started for the first table (src/markdown/typescript.ts), the files of the page's tables are
 * read in one program, which is let go when the page is done, and each table becomes its table in
 * its place, so the Markdown copy, search and the MCP server read it as any type table. A file that
 * can't be read, a name it doesn't export, or a type without fields is a warning, with a placeholder
 * in the table's place, as for `<include>` and `<Schema>`.
 *
 * The component's name and its `path` and `name` attributes follow Fumadocs (MIT), so pages can
 * move between the two; Fumadocs reads `path` from the project folder, and plainnib from the page.
 * The code is ours.
 */

const FEATURE = 'Generating type tables';
/** TypeScript's own kinds of file, which types are read from. */
const TYPESCRIPT_FILE = /\.(?:ts|tsx|mts|cts)$/i;
/** The most fields one table shows. */
const MAX_FIELDS = 1000;
/**
 * The longest type shown, in characters. TypeScript shortens long types itself, as an editor
 * does; one still longer, such as an object type with many long names, is cut short with `…`.
 */
const MAX_TYPE_LENGTH = 1000;
const HAS_SCHEME = /^[a-z][a-z\d+.-]*:/i;
/** Why a file or folder named like `.env` or `node_modules` is refused, worded to follow its name. */
const LEFT_OUT = 'and pages read no file or folder whose name starts with "." or is node_modules';
const SHOWS = 'A type table shows the fields of an interface or an object type';

/** What a type table asks of the checker besides what src/markdown/typescript.ts describes. Each is looked for before it is used. */
interface TableChecker extends TsChecker {
  /** What an export such as `export { Options } from './options'` stands for. */
  getAliasedSymbol?(symbol: TsSymbol): TsSymbol;
  isArrayType?(type: TsType): boolean;
  isTupleType?(type: TsType): boolean;
  /** A name as code writes it, such as `[Symbol.iterator]` for a field keyed by a symbol. */
  symbolToString?(symbol: TsSymbol): string;
}

/** A type, with what a type table asks of it. */
interface TableType extends TsType {
  /** Its symbol, such as a class's for the type of its instances. */
  getSymbol?(): TsSymbol | undefined;
  /** The types a union or an intersection joins. */
  getTypes?(): readonly TsType[];
}

/** A field as read from a file: its facts, and its description as Markdown. */
interface ReadField {
  field: TypeField;
  description: string;
}

/** The fields of a type, or why it can't be shown, worded to follow the tag. */
type TableRead = { fields: ReadField[]; file: string; cut: boolean } | { problem: string };

/** A file a table names: its real path, and its path from the content folder, for messages. Or why it can't be read, worded to follow `path="…"`. */
type Located = { full: string; file: string } | { problem: string };

/** TypeScript stopped while reading one table's type: its message names the table. */
class TableStopped extends Error {}

/**
 * The TypeScript files the type tables of one build read: where pages may read them from, and
 * what was read, each type once, however many tables show it. A page's files are read in one
 * TypeScript program, let go once its tables are read, so no program is kept from page to page.
 */
export class TypeFiles {
  /** The content folder. */
  readonly folder: string;
  /** The folders a type may be read from: the content folder, then each one `typeSources` names. */
  readonly roots: string[];
  #realRoots: string[] | undefined;
  #tables = new Map<string, TableRead>();

  /** `typeSources` are folders written relative to the settings file, which is in the content folder. */
  constructor(folder: string, typeSources: readonly string[] = []) {
    this.folder = resolve(folder);
    this.roots = [this.folder, ...typeSources.map((written) => resolve(this.folder, written))];
  }

  /**
   * Where a table's `path`, written in `fromFile`, points. It must name a TypeScript file inside
   * one of the folders, as the path is written and once links are followed, without going through
   * a name that starts with `.` or is `node_modules`, and of at most 1 MB. `%20` and the like are
   * decoded, and `\` counts as `/`, as for the other files pages read.
   */
  locate(path: string, fromFile: string): Located {
    const where = `the content folder${this.roots.length > 1 ? ' or a folder named in "typeSources"' : ''}`;
    if (HAS_SCHEME.test(path) || path.startsWith('//')) return { problem: `is a web address, and types are read only from files in ${where}` };
    let decoded = path;
    try {
      decoded = decodeURIComponent(path);
    } catch {
      // Keep it as written.
    }
    decoded = decoded.replaceAll('\\', '/');
    if (decoded.startsWith('/') || isAbsolute(decoded)) return { problem: `is an absolute path. Write it relative to ${fromFile}` };
    if (decoded === '' || decoded.endsWith('/')) return { problem: 'names a folder, not a file' };
    const full = resolve(this.folder, posix.dirname(fromFile), decoded);
    const file = this.#shown(full);
    const roots = this.roots.filter((root) => isInside(root, full));
    if (roots.length === 0) {
      return {
        problem:
          `points to ${file}, which is outside ${where}. To read types from there, name its folder in ${CONFIG_FILE}, ` +
          `such as "typeSources": [${JSON.stringify(this.#shown(dirname(full)))}]`,
      };
    }
    const hidden = hiddenOnTheWay(roots, full);
    if (hidden) return { problem: `goes through ${hidden}, ${LEFT_OUT}` };
    if (!TYPESCRIPT_FILE.test(full)) return { problem: `points to ${file}, which isn't a TypeScript file: types are read from .ts, .tsx, .mts and .cts files` };
    let real: string;
    try {
      real = realpathSync(full);
    } catch {
      return { problem: `points to ${file}, which isn't there${this.#fumadocsHint(decoded, fromFile, full)}` };
    }
    const realRoots = this.#realRootsOf().filter((root) => isInside(root, real));
    if (realRoots.length === 0) return { problem: `points to ${file}, which is a link to a file outside ${where}` };
    const realHidden = hiddenOnTheWay(realRoots, real);
    if (realHidden) return { problem: `points to ${file}, which leads through a link to ${realHidden}, ${LEFT_OUT}` };
    const stat = statSync(real);
    if (!stat.isFile()) return { problem: `points to ${file}, which isn't a file` };
    if (stat.size > MAX_INCLUDE_BYTES) {
      return { problem: `points to ${file}, which is larger than ${MAX_INCLUDE_BYTES / (1024 * 1024)} MB, the most a file read here can be` };
    }
    return { full: real, file };
  }

  /**
   * The fields of the types a page's tables name, in their order, or why each can't be shown,
   * worded to follow the tag. The files not read yet are read in one program, made with
   * `settings` and let go before this returns. A table whose file leads TypeScript to a file it
   * may not read for pages gets a problem. This asks TypeScript, so a caller closes the service
   * when it fails.
   */
  readPage(typescript: TypeScript, settings: SiteSettings, requests: readonly AutoTypeTableRequest[]): TableRead[] {
    const located = requests.map((request) => this.locate(request.path, request.from));
    const keyOf = (index: number) => {
      const where = located[index];
      return where && !('problem' in where) ? `${where.full}\n${requests[index]?.name}` : undefined;
    };
    const files = new Set<string>();
    located.forEach((where, index) => {
      const key = keyOf(index);
      if (key !== undefined && !this.#tables.has(key) && !('problem' in where)) files.add(where.full);
    });
    if (files.size > 0) {
      const { api, reads } = typescript;
      reads.take();
      const program = api.createProgram([...files], settings.options);
      try {
        const refused = new Map<string, string[]>();
        const missed = reads.take();
        if (missed.length > 0 && files.size === 1) refused.set([...files][0] as string, missed);
        else if (missed.length > 0) {
          // Which files lead to those refused is found by reading each in a program of its own.
          for (const file of files) {
            const alone = api.createProgram([file], settings.options);
            const leads = reads.take();
            dispose(alone);
            if (leads.length > 0) refused.set(file, leads);
          }
        }
        located.forEach((where, index) => {
          const key = keyOf(index);
          if (key === undefined || this.#tables.has(key) || 'problem' in where) return;
          const leads = refused.get(where.full);
          const request = requests[index] as AutoTypeTableRequest;
          let read: TableRead;
          if (leads) read = { problem: `leads TypeScript to ${refusedFiles(typescript, leads)}, which it may not read: ${READ_RULE}` };
          else {
            try {
              read = readType(typescript, program, where, request.name);
            } catch (error) {
              throw new TableStopped(`${request.at}: TypeScript stopped while reading ${request.name} from ${request.path}: ${(error as Error).message}`);
            }
          }
          this.#tables.set(key, read);
        });
      } finally {
        dispose(program);
      }
    }
    return located.map((where, index) => {
      const request = requests[index] as AutoTypeTableRequest;
      if ('problem' in where) return { problem: `<AutoTypeTable path="${request.path}"> ${where.problem}` };
      const read = this.#tables.get(keyOf(index) ?? '') ?? { problem: 'was not read' };
      if ('problem' in read) return { problem: `<AutoTypeTable path="${request.path}" name="${request.name}"> ${read.problem}` };
      return read;
    });
  }

  /** Forgets what was read. A later table reads its file again. */
  close(): void {
    this.#tables.clear();
  }

  /** The folders' real paths, once links are followed. A folder that has gone is left out. */
  #realRootsOf(): string[] {
    this.#realRoots ??= this.roots.flatMap((root) => {
      try {
        return [realpathSync(root)];
      } catch {
        return [];
      }
    });
    return this.#realRoots;
  }

  /** A path as messages show it: from the content folder, with `/`, such as `../src/options.ts`. */
  #shown(full: string): string {
    return relative(this.folder, full).split(sep).join('/') || '.';
  }

  /**
   * For a file that isn't there: when the path names a file from the project folder, which is where
   * Fumadocs reads it from, how to write it for plainnib, which reads it from the page.
   */
  #fumadocsHint(decoded: string, fromFile: string, full: string): string {
    const project = projectFolder(this.folder);
    if (project === undefined) return '';
    const fromProject = resolve(project, decoded);
    if (fromProject === full || !isFile(fromProject)) return '';
    let written = relative(resolve(this.folder, posix.dirname(fromFile)), fromProject).split(sep).join('/');
    if (!written.startsWith('.')) written = `./${written}`;
    return `. Fumadocs reads the path from the project folder, where there is such a file; plainnib reads it from ${fromFile}, so write path="${written}"`;
  }
}

export interface AutoTypeTableOptions {
  /** Starts TypeScript. */
  typescript?: TypeScriptService;
  /** The files the build's tables read. Without them, a table reads only from the content folder, and nothing is kept past this page. */
  files?: TypeFiles;
  warn: (message: string) => void;
  /** Notes that nodes made for a table are written where its tag is, such as in a file the page includes. */
  adopt?: (made: MdNode[], tag: MdNode) => void;
}

/**
 * Turns each `<AutoTypeTable>` in a page's tree into the type table it names, starting TypeScript
 * for the first. Returns how many became tables.
 */
export async function autoTypeTables(tree: MdNode, options: AutoTypeTableOptions): Promise<number> {
  const tables: MdNode[] = [];
  walk(tree, (node) => {
    if (node.data?.autoTypeTable) tables.push(node);
  });
  const first = tables[0]?.data?.autoTypeTable;
  if (!first) return 0;
  const reason = `${first.at} has an <AutoTypeTable>`;
  if (!options.typescript) throw new Error(`${FEATURE} needs TypeScript, because ${reason}, but nothing was given to start it.`);
  const service = options.typescript;
  const typescript = await service.start({ feature: FEATURE, reason });
  const files = options.files ?? new TypeFiles(typescript.folder);
  const requests = tables.map((node) => {
    const request = node.data?.autoTypeTable as AutoTypeTableRequest;
    if (node.data) delete node.data.autoTypeTable;
    return request;
  });
  let made = 0;
  try {
    let reads: TableRead[];
    try {
      reads = files.readPage(typescript, service.settings(typescript, options.warn), requests);
    } catch (error) {
      // The process may have stopped, so it is closed, and the next page or build starts another.
      service.close();
      if (error instanceof TableStopped) throw new Error(error.message);
      throw new Error(`${first.at}: TypeScript stopped while reading the types of this page's type tables: ${(error as Error).message}`);
    }
    for (const [index, node] of tables.entries()) {
      const request = requests[index] as AutoTypeTableRequest;
      const read = reads[index] as TableRead;
      const { position } = node;
      if ('problem' in read) {
        options.warn(`${request.at}: ${read.problem}.`);
        const words = `Couldn't read ${request.name} from ${request.path}.`;
        replace(node, { type: 'paragraph', children: [text(words)], position, data: { hProperties: { className: ['placeholder'] } } });
        continue;
      }
      if (read.cut) options.warn(`${request.at}: ${request.name} in ${read.file} has more than ${MAX_FIELDS} fields, so the table shows the first ${MAX_FIELDS}.`);
      let deep = false;
      const tooDeep = () => {
        if (!deep) options.warn(`${request.at}: a description in ${request.name} is nested too deeply to show as Markdown, so it is shown as text.`);
        deep = true;
      };
      // The table is the one `<TypeTable>` makes. Descriptions come from a file, so their HTML is shown as text, as a JSON Schema's is.
      const fields = read.fields.map(({ field, description }) => ({
        field: { ...field },
        description: description ? markdownBlocks(description, { untrusted: true, position, tooDeep }) : [],
      }));
      replace(node, typeTableNode(fields, { position }));
      options.adopt?.(node.children ?? [], node);
      made++;
    }
  } finally {
    if (!options.files) files.close();
  }
  return made;
}

/** Lets the process forget a program, which it may have done already, having stopped. */
function dispose(program: TsProgram): void {
  try {
    program.dispose();
  } catch {
    // The process has stopped already.
  }
}

/** Puts `made` in a node's place, keeping the node, so what holds it, such as a tab, holds what is made. */
function replace(node: MdNode, made: MdNode): void {
  for (const key of Object.keys(node)) delete (node as unknown as Record<string, unknown>)[key];
  Object.assign(node, made);
}

/** Reads the fields of the type `name`, exported from a file, or says why they can't be shown, worded to follow the tag. */
function readType(typescript: TypeScript, program: TsProgram, located: { full: string; file: string }, name: string): TableRead {
  const { ts } = typescript;
  const { full, file } = located;
  const checker = program.getProject().checker as TableChecker;
  const source = program.getSourceFile(full);
  const module = source && checker.getSymbolAtLocation(source);
  if (!source || !module) return { problem: `finds nothing exported from ${file}, as TypeScript can't read it as a module` };
  const types = ts.SymbolFlags.Interface | ts.SymbolFlags.TypeAlias;
  const follow = (symbol: TsSymbol) => (symbol.flags & ts.SymbolFlags.Alias && checker.getAliasedSymbol ? checker.getAliasedSymbol(symbol) : symbol);
  const exported = checker.getExportsOfModule(module);
  const found = exported.find((symbol) => symbol.name === name);
  if (!found) {
    const names = exported.filter((symbol) => (follow(symbol).flags & types) !== 0).map((symbol) => symbol.name);
    const listed = names.length > 0 ? `The types it exports are ${list(names)}` : 'It exports no interfaces or types';
    return { problem: `finds no "${name}" exported from ${file}. ${listed}` };
  }
  const symbol = follow(found);
  if ((symbol.flags & types) === 0) {
    const flags = symbol.flags;
    if (flags & ts.SymbolFlags.Class) return { problem: `names a class. ${SHOWS}, such as the type of the options its constructor takes` };
    if (flags & ts.SymbolFlags.Function) return { problem: `names a function. ${SHOWS}, such as the type of its options` };
    if (flags & ts.SymbolFlags.Enum) return { problem: `names an enum. ${SHOWS}` };
    if (flags & ts.SymbolFlags.Alias) return { problem: `names an export TypeScript can't follow to what it stands for. ${SHOWS}` };
    return { problem: `names a value, not a type. ${SHOWS}` };
  }
  const type = checker.getDeclaredTypeOfSymbol(symbol) as TableType;
  const shape = notAnObject(typescript, checker, type);
  if (shape) return { problem: `${shape}. ${SHOWS}` };

  // A long type is shortened by TypeScript, as in an editor, rather than written out in full first.
  const format = ts.TypeFormatFlags.UseAliasDefinedOutsideCurrentScope;
  const fields: ReadField[] = [];
  let internal = 0;
  let cut = false;
  for (const property of checker.getPropertiesOfType(type)) {
    const tags = checker.getJsDocTagsOfSymbol(property);
    if (tags.some((tag) => tag.name === 'internal')) {
      internal++;
      continue;
    }
    if (fields.length === MAX_FIELDS) {
      cut = true;
      break;
    }
    const fieldType = checker.getTypeOfSymbol(property);
    const optional = (property.flags & ts.SymbolFlags.Optional) !== 0;
    let written = checker.typeToString(fieldType, source, format);
    if (optional && fieldType.flags & ts.TypeFlags.Union) written = withoutUndefined(written);
    const deprecated = tags.find((tag) => tag.name === 'deprecated');
    const field: TypeField = { name: fieldName(property, checker), type: shortened(written), required: !optional, deprecated: deprecated !== undefined };
    const value = defaultOf(tags);
    if (value !== undefined) field.default = value;
    // The deprecation's note, such as "Use `count`.", follows the description, under the row marked deprecated.
    const description = [checker.getDocumentationCommentOfSymbol(property).trim(), deprecated?.text?.trim() ?? ''].filter(Boolean).join('\n\n');
    fields.push({ field, description });
  }
  if (fields.length === 0) {
    return { problem: internal > 0 ? `names a type whose fields are all marked @internal, so it has none to show` : `names a type with no fields. ${SHOWS}` };
  }
  return { fields, file, cut };
}

/** Why a type isn't one a table can show, or nothing when it is: an object type, or object types joined with `&`. */
function notAnObject(typescript: TypeScript, checker: TableChecker, type: TableType): string | undefined {
  const { ts } = typescript;
  if (type.flags & ts.TypeFlags.Union) return 'names a union of types, which has no one set of fields';
  if (type.flags & ts.TypeFlags.Object) {
    if (checker.isArrayType?.(type) || checker.isTupleType?.(type)) return 'names an array or a tuple, whose fields are its items';
    if ((type.getSymbol?.()?.flags ?? 0) & ts.SymbolFlags.Class) return "names the type of a class's instances";
    return undefined;
  }
  // `Intersection` is read where it is used, as src/markdown/typescript.ts doesn't check it.
  const intersection = (ts.TypeFlags as Readonly<Record<string, number | undefined>>).Intersection;
  if (typeof intersection === 'number' && type.flags & intersection) {
    const joined = type.getTypes?.() ?? [];
    if (joined.length > 0 && joined.every((part) => part.flags & ts.TypeFlags.Object)) return undefined;
    return "names types joined with & that aren't all object types";
  }
  return "names a type that isn't an object type, so it has no fields";
}

/** A field's name as code writes it: a field keyed by a symbol, which TypeScript names `__@iterator@12`, is `[Symbol.iterator]`. */
function fieldName(property: TsSymbol, checker: TableChecker): string {
  return property.name.startsWith('__@') && checker.symbolToString ? checker.symbolToString(property) : property.name;
}

/**
 * An optional field's type without the `undefined` TypeScript adds to it, since the table says
 * which fields are required: `string | undefined` is `string`, and `(() => void) | undefined` is
 * `() => void`. TypeScript 7 writes `undefined` last in a union.
 */
function withoutUndefined(written: string): string {
  const end = ' | undefined';
  if (!written.endsWith(end)) return written;
  const rest = written.slice(0, -end.length);
  return enclosed(rest) ? rest.slice(1, -1) : rest;
}

/** Whether a type is written in one pair of brackets, as TypeScript writes a function type in a union: `(() => void)`. */
function enclosed(written: string): boolean {
  if (!written.startsWith('(') || !written.endsWith(')')) return false;
  let depth = 0;
  for (let i = 0; i < written.length; i++) {
    const char = written[i];
    if (char === '(') depth++;
    else if (char === ')' && --depth === 0 && i < written.length - 1) return false;
  }
  return depth === 0;
}

/** A type cut short past `MAX_TYPE_LENGTH` characters, with `…`. */
function shortened(written: string): string {
  if (written.length <= MAX_TYPE_LENGTH) return written;
  return `${written.slice(0, MAX_TYPE_LENGTH).replace(/[\uD800-\uDBFF]$/, '')}…`;
}

/** A field's `@default`, or TSDoc's `@defaultValue`, without the backticks or the code fence around it. */
function defaultOf(tags: readonly { name: string; text?: string }[]): string | undefined {
  const value = tags.find((tag) => tag.name === 'default' || tag.name === 'defaultValue')?.text?.trim();
  if (!value) return undefined;
  const fenced = /^(`{3,})[^\n]*\n([\s\S]*?)\n\1$/.exec(value);
  if (fenced) return fenced[2];
  return /^`([^`]+)`$/.exec(value)?.[1] ?? value;
}

/** Names as a list in words, with at most ten: "A, B and C". */
function list(names: string[]): string {
  const shown = names.slice(0, 10);
  if (names.length > shown.length) return `${shown.join(', ')} and ${names.length - shown.length} more`;
  return shown.length > 1 ? `${shown.slice(0, -1).join(', ')} and ${shown.at(-1)}` : (shown[0] ?? '');
}

/** Whether `path` is `folder` or inside it. */
function isInside(folder: string, path: string): boolean {
  const inside = relative(folder, path);
  return inside !== '..' && !inside.startsWith(`..${sep}`) && !isAbsolute(inside);
}

/**
 * The first file or folder on the way to `path` whose name starts with `.` or is `node_modules`,
 * from the deepest of the folders that hold it. Nothing when one of the folders has none on the way.
 */
function hiddenOnTheWay(folders: string[], path: string): string | undefined {
  let found: string | undefined;
  for (const folder of [...folders].sort((a, b) => b.length - a.length)) {
    // Any case, since `Node_Modules` reaches the same folder on a Mac or Windows.
    const part = relative(folder, path).split(sep).find((name) => name.startsWith('.') || name.toLowerCase() === 'node_modules');
    if (part === undefined) return undefined;
    found ??= part;
  }
  return found;
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}
