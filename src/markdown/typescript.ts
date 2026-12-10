import { mkdirSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { findExtra, importExtraPath, projectFolder, TYPESCRIPT, type FoundExtra } from '../extras.ts';

/*
 * TypeScript 7.1's own reader, for the features built on it: JavaScript tabs (`ts2js` code
 * blocks, see src/markdown/ts2js.ts), hover info (`twoslash` code blocks, see
 * src/markdown/hover.ts), and in time generated type tables. No setting
 * turns these on: a page asks for TypeScript by using one, so a site that uses none never looks for
 * the package, and builds as it did before.
 *
 * The reader, `typescript/sync`, runs TypeScript as a process of its own, and its answers are
 * synchronous. A build starts the process at the first page that needs it and closes it when the
 * build ends, also when the build stops on an error; `dev` keeps it between rebuilds and closes it
 * when it stops.
 *
 * The package is found as the other optional packages are (src/extras.ts), from the site's
 * project. The parts of it used here are described by the types below, so plainnib type-checks
 * without it. The reader takes settings that are names in a `tsconfig.json`, such as `"target":
 * "esnext"`, as numbers, which the package's enums give (`ScriptTarget.ESNext`); they are read from
 * the package, never written here, since a number may change between versions. A word where a
 * number belongs stops the process.
 */

/**
 * The enums plainnib reads from the package, and the members it uses. Each is checked when the
 * package is loaded, so a feature that needs another member adds it here, and a package without it
 * is named before any page is read with it.
 */
const ENUMS = {
  ScriptTarget: ['ESNext'],
  ModuleKind: ['ESNext', 'NodeNext', 'Preserve'],
  ModuleResolutionKind: ['Bundler', 'NodeNext'],
  ModuleDetectionKind: ['Force'],
  JsxEmit: ['Preserve', 'ReactJSX'],
  NewLineKind: ['LF'],
  DiagnosticCategory: ['Error', 'Warning', 'Suggestion', 'Message'],
  SymbolFlags: ['Property', 'Optional', 'Method', 'Function', 'Variable', 'Class', 'Interface', 'TypeAlias', 'Enum', 'Alias'],
  TypeFlags: ['Any', 'Undefined', 'Union', 'Object'],
  TypeFormatFlags: ['NoTruncation', 'UseAliasDefinedOutsideCurrentScope'],
} as const;

/** One of the package's enums: names, such as `ESNext`, and the numbers they stand for. */
export type TsEnum<Name extends string> = { readonly [Member in Name]: number };
type Enums = { readonly [Name in keyof typeof ENUMS]: TsEnum<(typeof ENUMS)[Name][number]> };

/** The parts of `typescript/sync` that plainnib uses: `API`, which starts the process, and the enums. */
export interface TsModule extends Enums {
  API: new (options: TsApiOptions) => TsApi;
}

export interface TsApiOptions {
  /** The folder relative file names are read from. */
  cwd?: string;
  /** Whether a project's settings may make TypeScript run other programs they name. Never, here. */
  runExternalCode?: false;
}

/**
 * Settings, as the reader takes them: those that are names in a `tsconfig.json` are numbers from
 * the enums, such as `{ target: ts.ScriptTarget.ESNext, strict: true }`.
 */
export type TsCompilerOptions = Readonly<Record<string, unknown>>;

/** A running TypeScript process. Each call waits for its answer. */
export interface TsApi {
  /** JavaScript from one file's TypeScript, with its types taken out and nothing checked. */
  transpileModule(input: string, options?: TsTranspileOptions): TsTranspileOutput;
  /** Reads a `tsconfig.json`, and the files and settings it gives, with any errors in it. */
  parseConfigFile(file: string): TsParsedConfig;
  /** A program of these files, the files they import, and TypeScript's own types, as they are on disk. */
  createProgram(rootFiles: readonly string[], options: TsCompilerOptions): TsProgram;
  /** Ends the process. */
  close(): void;
}

export interface TsTranspileOptions {
  /** The file's name, whose extension says whether it may hold JSX: `block.tsx`. */
  fileName?: string;
  /** Also gives the syntax errors. */
  reportDiagnostics?: boolean;
  compilerOptions?: TsCompilerOptions;
}

export interface TsTranspileOutput {
  outputText: string;
  diagnostics?: readonly TsDiagnostic[];
}

export interface TsParsedConfig {
  fileNames: readonly string[];
  options: TsCompilerOptions;
  errors: readonly TsDiagnostic[];
}

/** An error or a note about a file. */
export interface TsDiagnostic {
  fileName?: string;
  /** Where it starts and ends in the file, counted in UTF-16 code units. */
  pos: number;
  end: number;
  /** Where it starts, counted from 0. */
  startPosition?: { line: number; character: number };
  /** Its number, as in `TS2322`. */
  code: number;
  /** One of `DiagnosticCategory`: an error, a warning, a suggestion or a message. */
  category: number;
  text: string;
}

export interface TsProgram {
  getSyntacticDiagnostics(file?: string): readonly TsDiagnostic[];
  getSemanticDiagnostics(file?: string): readonly TsDiagnostic[];
  getSourceFile(file: string): TsNode | undefined;
  /** The project the program belongs to, whose `checker` answers questions about types. */
  getProject(): { checker: TsChecker };
  /** Lets the process forget the program. */
  dispose(): void;
}

/** A node of a file's syntax tree, such as the file itself. */
export interface TsNode {
  readonly kind: number;
  readonly pos: number;
  readonly end: number;
}

/** A name TypeScript knows: a variable, a property, a type and so on. */
export interface TsSymbol {
  readonly name: string;
  /** What it is, as `SymbolFlags`. */
  readonly flags: number;
}

export interface TsType {
  /** What it is, as `TypeFlags`. */
  readonly flags: number;
}

/** Answers about the types in a program. Positions count UTF-16 code units from the start of the file. */
export interface TsChecker {
  getSymbolAtPosition(file: string, position: number): TsSymbol | undefined;
  /** For a file's node, the file's own symbol, whose exports `getExportsOfModule` lists. */
  getSymbolAtLocation(node: TsNode): TsSymbol | undefined;
  getTypeAtPosition(file: string, position: number): TsType | undefined;
  /** The type of a value, such as a variable or a property. */
  getTypeOfSymbol(symbol: TsSymbol): TsType;
  /** The type a type's name stands for, such as an interface. */
  getDeclaredTypeOfSymbol(symbol: TsSymbol): TsType;
  getPropertiesOfType(type: TsType): readonly TsSymbol[];
  getExportsOfModule(symbol: TsSymbol): readonly TsSymbol[];
  /** A type as TypeScript writes it: `string | undefined`. `flags` are `TypeFormatFlags`. */
  typeToString(type: TsType, enclosingDeclaration?: TsNode, flags?: number): string;
  /** The words of a symbol's doc comment, without its tags. */
  getDocumentationCommentOfSymbol(symbol: TsSymbol): string;
  /** A symbol's doc comment tags, such as `{ name: 'default', text: '3' }` for `@default 3`. */
  getJsDocTagsOfSymbol(symbol: TsSymbol): readonly { name: string; text?: string }[];
}

/** TypeScript, started for a site. */
export interface TypeScript {
  /** The package: its version and folder. */
  found: FoundExtra;
  /** `typescript/sync` as loaded: `API` and the enums settings are written with. */
  ts: TsModule;
  /** The running process. */
  api: TsApi;
  /** The content folder. */
  folder: string;
  /**
   * The site's project: the nearest folder at or above the content folder with a `package.json`,
   * whose `node_modules` holds the site's packages. The process runs in it, or without one, in the
   * content folder.
   */
  project: string | undefined;
}

/** Why a page needs TypeScript, for the message when it can't be used. */
export interface TypeScriptNeed {
  /** The feature, as a sentence starts it: `Writing JavaScript from TypeScript`. */
  feature: string;
  /** What in a page asked for it, said after "because": ``guide.md:12 has a `ts ts2js` block``. */
  reason: string;
}

/**
 * Starts TypeScript for a site when a page first needs it, and keeps it until `close`. A build
 * makes one and closes it when it ends; `dev` makes one for all its builds.
 */
export class TypeScriptService {
  /** The content folder. */
  readonly folder: string;
  #starting: Promise<TypeScript> | undefined;
  #running: TypeScript | undefined;
  /** The folder made for code from pages, removed by `close`. */
  #codeFolder: string | undefined;
  /** Counts the closes, so a process that finishes starting after one is closed at once. */
  #closes = 0;

  constructor(folder: string) {
    this.folder = resolve(folder);
  }

  /** TypeScript, if it is running, without starting it. */
  get running(): TypeScript | undefined {
    return this.#running;
  }

  /**
   * TypeScript, started now if it isn't yet. Without the package, or with a version plainnib
   * doesn't work with, it throws an error that names the feature, what in the page needs it, and
   * the command that installs the package. A start that fails is tried again by the next page
   * that needs TypeScript, so `dev` picks up a package installed while it runs.
   */
  async start(need: TypeScriptNeed): Promise<TypeScript> {
    if (this.#running) return this.#running;
    const starting = (this.#starting ??= this.#start(need));
    try {
      return await starting;
    } catch (error) {
      if (this.#starting === starting) this.#starting = undefined;
      throw error;
    }
  }

  /**
   * A folder for code from pages that TypeScript reads as files, such as hover info's code blocks,
   * made when first asked for and removed by `close`. It is in the site's project's
   * `node_modules/.cache/plainnib/`, so code in it imports the project's packages as the project's
   * own files do. A site without a project, run through `npx`, gets a temporary folder, where only
   * TypeScript's own types are found. Each start gets a folder of its own, so a build and `dev`
   * running in one project at once don't write over each other's files.
   */
  codeFolder(typescript: TypeScript): string {
    if (this.#codeFolder !== undefined) return this.#codeFolder;
    const { project } = typescript;
    let parent = join(tmpdir(), 'plainnib-');
    if (project !== undefined) {
      const cache = join(project, 'node_modules', '.cache', 'plainnib');
      mkdirSync(cache, { recursive: true });
      parent = join(cache, 'code-');
    }
    this.#codeFolder = mkdtempSync(parent);
    return this.#codeFolder;
  }

  /** Ends the process, if one is running, and removes the folder of code. A page that needs TypeScript later starts it again. */
  close(): void {
    this.#closes++;
    const running = this.#running;
    this.#running = undefined;
    this.#starting = undefined;
    if (running) stop(running.api);
    const folder = this.#codeFolder;
    this.#codeFolder = undefined;
    try {
      if (folder !== undefined) rmSync(folder, { recursive: true, force: true });
    } catch {
      // Left for the system to clear, as a temporary folder is, or for the next install to replace.
    }
  }

  async #start(need: TypeScriptNeed): Promise<TypeScript> {
    const closes = this.#closes;
    const found = findExtra(TYPESCRIPT, { feature: need.feature, reason: need.reason, folder: this.folder });
    const ts = readModule(await importExtraPath(found, './sync'), found);
    const project = projectFolder(this.folder);
    let api: TsApi;
    try {
      api = new ts.API({ cwd: project ?? this.folder, runExternalCode: false });
    } catch (error) {
      throw new Error(`typescript ${found.version} in ${found.folder} couldn't start: ${(error as Error).message}. Install it again, or another version.`);
    }
    if (closes !== this.#closes) {
      stop(api);
      throw new Error('TypeScript was closed while it started.');
    }
    this.#running = { found, ts, api, folder: this.folder, project };
    return this.#running;
  }
}

/** The settings code from a page is read with, and where they come from. */
export interface SiteSettings {
  /** Settings for `createProgram`, as numbers where TypeScript wants them. */
  options: TsCompilerOptions;
  /** The `tsconfig.json` read, or none when the site's project has none. */
  file: string | undefined;
  /** What was wrong in it, as `file:line: message`, each to be warned about once. */
  problems: string[];
}

/** The settings read from a project's `tsconfig.json`, kept while the file is unchanged. */
const settingsRead = new WeakMap<TsApi, { file: string; changed: number; settings: SiteSettings }>();

/**
 * The settings for reading code from pages, such as a hover info block or the file a type table
 * reads. They are the site's project's own `tsconfig.json`, so its `paths`, `types` and `jsx` work,
 * without what would write files or tie code to one folder (`outDir`, `rootDir`, `composite`,
 * `declaration` and the like), since nothing is written and the code is read from elsewhere. Without
 * a `tsconfig.json`, they are strict, for today's JavaScript, with modules found as a bundler finds
 * them. Either way each file is its own module, so names in two code blocks never clash, and the
 * packages' own type files aren't checked.
 */
export function siteSettings(typescript: TypeScript): SiteSettings {
  const { ts, api, project } = typescript;
  const always = { noEmit: true, skipLibCheck: true, moduleDetection: ts.ModuleDetectionKind.Force };
  const file = project === undefined ? undefined : join(project, 'tsconfig.json');
  const changed = file === undefined ? undefined : modified(file);
  if (file === undefined || changed === undefined) {
    const options = { strict: true, target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, jsx: ts.JsxEmit.ReactJSX, ...always };
    return { options, file: undefined, problems: [] };
  }
  const kept = settingsRead.get(api);
  if (kept && kept.file === file && kept.changed === changed) return kept.settings;
  const parsed = api.parseConfigFile(file);
  const options: Record<string, unknown> = { ...parsed.options, ...always };
  for (const name of UNUSED_SETTINGS) delete options[name];
  const problems = parsed.errors
    // "No inputs were found": its `include` is for the project's own files, which aren't read here.
    .filter((error) => error.code !== 18003)
    .map((error) => `${error.fileName ?? file}${error.startPosition ? `:${error.startPosition.line + 1}` : ''}: ${error.text.trim()}`);
  const settings: SiteSettings = { options, file, problems };
  settingsRead.set(api, { file, changed, settings });
  return settings;
}

/** Settings of a `tsconfig.json` left out when reading code from pages: they write files, or tie code to the project's own folders. */
const UNUSED_SETTINGS = [
  'composite',
  'declaration',
  'declarationDir',
  'declarationMap',
  'emitDeclarationOnly',
  'incremental',
  'outDir',
  'outFile',
  'rootDir',
  'sourceMap',
  'inlineSourceMap',
  'tsBuildInfoFile',
  'plugins',
];

/** When a file was last changed, or none if there's no such file. */
function modified(file: string): number | undefined {
  try {
    const stat = statSync(file);
    return stat.isFile() ? stat.mtimeMs : undefined;
  } catch {
    return undefined;
  }
}

/** Ends a process, which may have stopped already. */
function stop(api: TsApi): void {
  try {
    api.close();
  } catch {
    // It has stopped already.
  }
}

/** Checks that the loaded module has what plainnib uses: `API`, and the enums' members. */
function readModule(loaded: unknown, found: FoundExtra): TsModule {
  const module = (typeof loaded === 'object' && loaded !== null ? loaded : {}) as Record<string, unknown>;
  const missing: string[] = typeof module.API === 'function' ? [] : ['API'];
  for (const [name, members] of Object.entries(ENUMS)) {
    const values = module[name] as Record<string, unknown> | undefined;
    for (const member of members) if (typeof values?.[member] !== 'number') missing.push(`${name}.${member}`);
  }
  if (missing.length > 0) {
    const list = missing.length > 1 ? `${missing.slice(0, -1).join(', ')} and ${missing.at(-1)}` : missing[0];
    throw new Error(`typescript ${found.version} in ${found.folder} has no ${list} in typescript/sync, which plainnib uses. Install it again, or another version.`);
  }
  return module as unknown as TsModule;
}
