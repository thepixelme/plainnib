import { MAX_NESTING } from '../limits.ts';

/*
 * A Python package as griffe 2.x writes it with `griffe dump --full`: modules, classes, functions,
 * attributes, type aliases, and the names a module imports. Read from the JSON with `readDump`,
 * which keeps only what pages show, and never the absolute paths a dump holds (`filepath`, and the
 * folder it was made in): an object's file is `relative_package_filepath`, the path inside the
 * package, such as `geometry/shapes.py`, and only when it is one.
 *
 * Expressions (annotations, bases, default values) stay as griffe writes them, as source text or
 * an object such as `{"cls": "ExprName", "name": "float"}`, for expr.ts to show.
 */

/** An expression as griffe writes it: source text, or an object naming its class in `cls`. */
export type PyExpr = string | { cls: string; [key: string]: unknown };

/** A docstring: its whole text, and the sections griffe parsed it into, when the dump has them. */
export interface PyDocstring {
  text: string;
  /**
   * The sections, with `--full`. With a style given by `--docstyle`, a docstring is split into
   * its text, parameters, returns and the rest; without one, it is a single text section.
   */
  sections?: PySection[];
}

/** One section of a parsed docstring, in griffe's words: `text`, `parameters`, `returns`, `examples`… */
export interface PySection {
  kind: string;
  /** The title written in the docstring, when it has its own, such as an admonition's. */
  title?: string;
  /** A text section's text. */
  text?: string;
  /** The items of a list section, such as parameters or exceptions raised. */
  items?: PyDocItem[];
  /** An examples section: prose, and code to type at Python's prompt (`>>>`), in order. */
  examples?: { code: boolean; text: string }[];
  /** A `deprecated` or `admonition` section's one item: the version or kind, and the text. */
  note?: PyDocItem;
}

/** An item of a docstring section: a parameter, a value returned, an exception raised… */
export interface PyDocItem {
  /** Its name; a value returned may have none. */
  name?: string;
  annotation?: PyExpr;
  description: string;
  /** A parameter's default, or an attribute's value. */
  value?: PyExpr;
}

/** What every object of a package has. */
interface PyBase {
  name: string;
  /** Its dotted path, such as `geometry.shapes.Point`. */
  path: string;
  /** The module or class it is in; none for a package at the top of the dump. */
  parent?: PyModule | PyClass;
  docstring?: PyDocstring;
  /** Its first and last lines in its file. */
  lineno?: number;
  endlineno?: number;
  /** Its file, inside the package, such as `geometry/shapes.py`. Only in a dump made with `--full`. */
  file?: string;
  /** Why it is deprecated, or `true` when it says no more. */
  deprecated?: string | true;
  /** griffe's words for what it is, such as `property`, `classmethod` or `instance-attribute`. */
  labels: string[];
}

export interface PyModule extends PyBase {
  kind: 'module';
  /** Its members, by name, in the dump's order. */
  members: Map<string, PyMember>;
  /** The names `__all__` lists, when the module has one. */
  exports?: string[];
  /** The names it imports, each with the path of what it imports, such as `Point` → `geometry.shapes.Point`. */
  imports: Map<string, string>;
}

export interface PyClass extends PyBase {
  kind: 'class';
  members: Map<string, PyMember>;
  bases: PyExpr[];
  decorators: PyExpr[];
  typeParameters: PyTypeParameter[];
}

export interface PyFunction extends PyBase {
  kind: 'function';
  parameters: PyParameter[];
  returns?: PyExpr;
  decorators: PyExpr[];
  typeParameters: PyTypeParameter[];
}

export interface PyAttribute extends PyBase {
  kind: 'attribute';
  annotation?: PyExpr;
  value?: PyExpr;
}

export interface PyTypeAlias extends PyBase {
  kind: 'type alias';
  value?: PyExpr;
  typeParameters: PyTypeParameter[];
}

/** A name a module or class imports, or inherits, from elsewhere. */
export interface PyAlias {
  kind: 'alias';
  name: string;
  path: string;
  parent: PyModule | PyClass;
  /** The path of what it stands for, such as `geometry.shapes.Point`. */
  target: string;
  /** Whether it is a member a class inherits, rather than one it imports. */
  inherited: boolean;
  lineno?: number;
}

export type PyObject = PyModule | PyClass | PyFunction | PyAttribute | PyTypeAlias;
export type PyMember = PyObject | PyAlias;

/** The kinds of parameter, in griffe's words. */
export type ParameterKind = 'positional-only' | 'positional or keyword' | 'variadic positional' | 'keyword-only' | 'variadic keyword';

export interface PyParameter {
  name: string;
  kind: ParameterKind;
  annotation?: PyExpr;
  default?: PyExpr;
}

/** A type parameter (PEP 695), such as `T` in `def first[T](items: list[T]) -> T`. */
export interface PyTypeParameter {
  name: string;
  /** `type-var`, `type-var-tuple` (`*Ts`) or `param-spec` (`**P`). */
  kind: string;
  /** Its bound or constraints. */
  annotation?: PyExpr;
  default?: PyExpr;
}

/** A dump, read. */
export interface PyDump {
  /** The file, relative to the content folder. */
  file: string;
  /** The packages at its top, in its order. */
  packages: PyModule[];
  /** Whether it was made with `--full`, which gives parsed docstrings and files. */
  full: boolean;
}

/** The kinds of object griffe 2.x writes. */
const OBJECT_KINDS = new Set(['module', 'class', 'function', 'attribute', 'type alias', 'alias']);
const PARAMETER_KINDS = new Set<string>(['positional-only', 'positional or keyword', 'variadic positional', 'keyword-only', 'variadic keyword']);

// The fields of griffe 2.x's JSON, for each kind of thing it writes. A field not here warns once.
const OBJECT_FIELDS = [
  'kind', 'name', 'runtime', 'public', 'deprecated', 'lineno', 'endlineno', 'docstring', 'type_parameters', 'labels', 'members',
  'analysis', 'git_info', 'source_link', 'extra', 'path', 'filepath', 'relative_filepath', 'relative_package_filepath',
  'is_public', 'is_deprecated', 'is_private', 'is_class_private', 'is_special', 'is_imported', 'is_exported', 'is_wildcard_exposed',
];
const KNOWN_FIELDS: Record<string, Set<string>> = {
  module: new Set([...OBJECT_FIELDS, 'exports', 'imports']),
  class: new Set([...OBJECT_FIELDS, 'exports', 'imports', 'bases', 'decorators', 'keywords']),
  function: new Set([...OBJECT_FIELDS, 'exports', 'imports', 'decorators', 'parameters', 'returns']),
  attribute: new Set([...OBJECT_FIELDS, 'exports', 'imports', 'value', 'annotation']),
  'type alias': new Set([...OBJECT_FIELDS, 'exports', 'imports', 'value']),
  alias: new Set(['kind', 'name', 'target_path', 'runtime', 'inherited', 'public', 'deprecated', 'lineno', 'endlineno', 'analysis', 'path', ...OBJECT_FIELDS.filter((field) => field.startsWith('is_'))]),
  docstring: new Set(['value', 'lineno', 'endlineno', 'parsed', 'parser', 'parser_options']),
  parameter: new Set(['name', 'annotation', 'kind', 'default', 'docstring']),
  'type parameter': new Set(['name', 'kind', 'annotation', 'default']),
  decorator: new Set(['value', 'lineno', 'endlineno']),
  section: new Set(['kind', 'value', 'title']),
  item: new Set(['name', 'annotation', 'description', 'value']),
};

/** The kinds of docstring section griffe 2.x writes, and how each holds its items. */
const SECTION_KINDS: Record<string, 'text' | 'items' | 'examples' | 'note'> = {
  text: 'text',
  parameters: 'items',
  'other parameters': 'items',
  'type parameters': 'items',
  raises: 'items',
  warns: 'items',
  returns: 'items',
  yields: 'items',
  receives: 'items',
  attributes: 'items',
  functions: 'items',
  classes: 'items',
  'type aliases': 'items',
  modules: 'items',
  examples: 'examples',
  deprecated: 'note',
  admonition: 'note',
};

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);
const stringOf = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined);
const lineOf = (value: unknown): number | undefined => (typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : undefined);

/**
 * An expression from the dump: source text, or an object with its class in `cls`. Anything else,
 * such as `null`, is none.
 */
function exprOf(value: unknown): PyExpr | undefined {
  if (typeof value === 'string') return value;
  if (isObject(value) && typeof value.cls === 'string') return value as PyExpr;
  return undefined;
}

/**
 * A file inside the package, such as `geometry/shapes.py`, when the dump's is one: a relative path
 * that stays inside the package. Anything else, such as an absolute path or a list of them (a
 * namespace package), gives none, so no path from the computer the dump was made on reaches a page.
 */
function packageFile(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const path = value.replaceAll('\\', '/');
  if (path === '' || path.startsWith('/') || /^[a-z]:/i.test(path) || /[\0-\x1f]/.test(path)) return undefined;
  const parts = path.split('/');
  if (parts.some((part) => part === '' || part === '.' || part === '..')) return undefined;
  return path;
}

/**
 * Reads griffe's JSON: an object holding each package by its name. Throws an error naming the
 * file when it isn't that. Warns once, through `warn`, for each kind of trouble in it: fields
 * griffe 2.x doesn't write, which may mean a newer griffe, naming its version when the file says
 * it; a dump made without `--full`; and packages nested more than `MAX_NESTING` levels deep.
 */
export function readDump(data: unknown, file: string, warn: (message: string) => void): PyDump {
  const how = `Make it with griffe, such as "griffe dump mypackage --full -o ${file}".`;
  if (!isObject(data)) throw new Error(`${file} isn't griffe's JSON for a Python package: it should hold an object, with each package by its name. ${how}`);
  const tops = Object.entries(data).filter(([, value]) => isObject(value) && value.kind === 'module');
  if (tops.length === 0) {
    throw new Error(`${file} isn't griffe's JSON for a Python package: it has no package, written as {"mypackage": {"kind": "module", …}}. ${how}`);
  }

  let unknown: { field: string; where: string } | undefined;
  let deep: string | undefined;
  const note = (object: Json, kind: string, where: string) => {
    if (unknown) return;
    const known = KNOWN_FIELDS[kind];
    const field = Object.keys(object).find((key) => !known?.has(key));
    if (field !== undefined) unknown = { field, where };
  };
  let full = false;

  const docstringOf = (value: unknown, where: string): PyDocstring | undefined => {
    if (!isObject(value) || typeof value.value !== 'string') return undefined;
    note(value, 'docstring', where);
    const docstring: PyDocstring = { text: value.value };
    if (Array.isArray(value.parsed)) {
      full = true;
      docstring.sections = value.parsed.flatMap((section) => sectionOf(section, where));
    }
    return docstring;
  };

  const itemOf = (value: unknown, where: string): PyDocItem | undefined => {
    if (!isObject(value)) return undefined;
    note(value, 'item', where);
    const item: PyDocItem = { description: stringOf(value.description) ?? '' };
    const name = stringOf(value.name);
    if (name) item.name = name;
    const annotation = exprOf(value.annotation);
    if (annotation !== undefined) item.annotation = annotation;
    const shown = exprOf(value.value);
    if (shown !== undefined) item.value = shown;
    return item;
  };

  const sectionOf = (value: unknown, where: string): PySection[] => {
    if (!isObject(value) || typeof value.kind !== 'string') return [];
    note(value, 'section', where);
    const kind = value.kind;
    const shape = SECTION_KINDS[kind];
    if (shape === undefined && !unknown) unknown = { field: `a "${kind}" section`, where };
    const section: PySection = { kind };
    const title = stringOf(value.title);
    if (title) section.title = title;
    if (shape === 'text' || (shape === undefined && typeof value.value === 'string')) {
      section.text = stringOf(value.value) ?? '';
    } else if (shape === 'items' && Array.isArray(value.value)) {
      section.items = value.value.flatMap((item) => itemOf(item, where) ?? []);
    } else if (shape === 'examples' && Array.isArray(value.value)) {
      section.examples = value.value.flatMap((part) =>
        Array.isArray(part) && typeof part[1] === 'string' ? [{ code: part[0] === 'examples', text: part[1] }] : [],
      );
    } else if (shape === 'note') {
      const item = itemOf(value.value, where);
      if (item) section.note = item;
    } else {
      return [];
    }
    return [section];
  };

  const typeParametersOf = (value: unknown, where: string): PyTypeParameter[] =>
    (Array.isArray(value) ? value : []).flatMap((param) => {
      if (!isObject(param) || typeof param.name !== 'string') return [];
      note(param, 'type parameter', where);
      const read: PyTypeParameter = { name: param.name, kind: stringOf(param.kind) ?? 'type-var' };
      const annotation = exprOf(param.annotation);
      if (annotation !== undefined) read.annotation = annotation;
      const fallback = exprOf(param.default);
      if (fallback !== undefined) read.default = fallback;
      return [read];
    });

  const decoratorsOf = (value: unknown, where: string): PyExpr[] =>
    (Array.isArray(value) ? value : []).flatMap((decorator) => {
      if (!isObject(decorator)) return [];
      note(decorator, 'decorator', where);
      const expr = exprOf(decorator.value);
      return expr === undefined ? [] : [expr];
    });

  /** What every object has, read from its JSON. */
  const baseOf = (value: Json, name: string, path: string, parent: PyModule | PyClass | undefined) => {
    const base: Omit<PyBase, never> = { name, path, labels: Array.isArray(value.labels) ? value.labels.filter((label) => typeof label === 'string') : [] };
    if (parent) base.parent = parent;
    const docstring = docstringOf(value.docstring, path);
    if (docstring) base.docstring = docstring;
    const lineno = lineOf(value.lineno);
    if (lineno !== undefined) base.lineno = lineno;
    const endlineno = lineOf(value.endlineno);
    if (endlineno !== undefined && (lineno === undefined || endlineno >= lineno)) base.endlineno = endlineno;
    const file = packageFile(value.relative_package_filepath) ?? parent?.file;
    if (file !== undefined) base.file = file;
    if (typeof value.deprecated === 'string' && value.deprecated.trim()) base.deprecated = value.deprecated;
    else if (value.deprecated === true) base.deprecated = true;
    return base;
  };

  const membersOf = (value: Json, owner: PyModule | PyClass, depth: number): Map<string, PyMember> => {
    const members = new Map<string, PyMember>();
    if (!isObject(value.members)) return members;
    if (depth >= MAX_NESTING) {
      deep ??= owner.path;
      return members;
    }
    for (const [key, member] of Object.entries(value.members)) {
      if (!isObject(member)) continue;
      const name = stringOf(member.name) ?? key;
      const read = memberOf(member, name, `${owner.path}.${name}`, owner, depth + 1);
      if (read) members.set(name, read);
    }
    return members;
  };

  const memberOf = (value: Json, name: string, path: string, parent: PyModule | PyClass | undefined, depth: number): PyMember | undefined => {
    const kind = stringOf(value.kind);
    if (kind === undefined) return undefined;
    if (!OBJECT_KINDS.has(kind)) {
      if (!unknown) unknown = { field: `the kind "${kind}"`, where: path };
      return undefined;
    }
    note(value, kind, path);
    if (kind === 'alias') {
      const target = stringOf(value.target_path);
      if (target === undefined || !parent) return undefined;
      const alias: PyAlias = { kind: 'alias', name, path, parent, target, inherited: value.inherited === true };
      const lineno = lineOf(value.lineno);
      if (lineno !== undefined) alias.lineno = lineno;
      return alias;
    }
    const base = baseOf(value, name, path, parent);
    switch (kind) {
      case 'module': {
        const module: PyModule = { ...base, kind: 'module', members: new Map(), imports: new Map() };
        if (Array.isArray(value.exports)) {
          // griffe writes each name as text; an older one wrote some as expressions with a name.
          module.exports = value.exports.flatMap((name) => (typeof name === 'string' ? [name] : isObject(name) && typeof name.name === 'string' ? [name.name] : []));
        }
        if (isObject(value.imports)) {
          for (const [local, target] of Object.entries(value.imports)) if (typeof target === 'string') module.imports.set(local, target);
        }
        module.members = membersOf(value, module, depth);
        return module;
      }
      case 'class': {
        const owner: PyClass = {
          ...base,
          kind: 'class',
          members: new Map(),
          bases: (Array.isArray(value.bases) ? value.bases : []).flatMap((item) => exprOf(item) ?? []),
          decorators: decoratorsOf(value.decorators, path),
          typeParameters: typeParametersOf(value.type_parameters, path),
        };
        owner.members = membersOf(value, owner, depth);
        return owner;
      }
      case 'function': {
        const parameters = (Array.isArray(value.parameters) ? value.parameters : []).flatMap((param): PyParameter[] => {
          if (!isObject(param) || typeof param.name !== 'string') return [];
          note(param, 'parameter', path);
          const kind = stringOf(param.kind) ?? 'positional or keyword';
          const read: PyParameter = { name: param.name, kind: (PARAMETER_KINDS.has(kind) ? kind : 'positional or keyword') as ParameterKind };
          const annotation = exprOf(param.annotation);
          if (annotation !== undefined) read.annotation = annotation;
          const fallback = exprOf(param.default);
          if (fallback !== undefined) read.default = fallback;
          return [read];
        });
        const fn: PyFunction = { ...base, kind: 'function', parameters, decorators: decoratorsOf(value.decorators, path), typeParameters: typeParametersOf(value.type_parameters, path) };
        const returns = exprOf(value.returns);
        if (returns !== undefined) fn.returns = returns;
        return fn;
      }
      case 'attribute': {
        const attribute: PyAttribute = { ...base, kind: 'attribute' };
        const annotation = exprOf(value.annotation);
        if (annotation !== undefined) attribute.annotation = annotation;
        const shown = exprOf(value.value);
        if (shown !== undefined) attribute.value = shown;
        return attribute;
      }
      case 'type alias': {
        const alias: PyTypeAlias = { ...base, kind: 'type alias', typeParameters: typeParametersOf(value.type_parameters, path) };
        const shown = exprOf(value.value);
        if (shown !== undefined) alias.value = shown;
        return alias;
      }
    }
    return undefined;
  };

  const packages: PyModule[] = [];
  for (const [key, value] of tops) {
    const object = value as Json;
    const name = stringOf(object.name) ?? key;
    const read = memberOf(object, name, name, undefined, 0);
    if (read?.kind === 'module') packages.push(read);
    // `relative_package_filepath` and `path` are only in a full dump, with or without a docstring style.
    if (typeof object.path === 'string' || object.relative_package_filepath !== undefined) full = true;
  }

  if (unknown) {
    // griffe 2.x writes no version, but a later one may.
    const version = Object.entries(data).find(([key, value]) => /version/i.test(key) && typeof value === 'string')?.[1] as string | undefined;
    const made = version === undefined ? 'a griffe newer than 2.x' : `griffe ${version.trim().slice(0, 40)}, which plainnib doesn't read yet`;
    const what = unknown.field.includes(' ') ? unknown.field : `the field "${unknown.field}"`;
    warn(`${file}: plainnib doesn't know ${what}, on ${unknown.where}, so the file may be from ${made}. Its pages show what plainnib knows.`);
  }
  if (!full) {
    warn(`${file} was made without --full, so docstrings are shown whole and nothing links to its source. Make it with "griffe dump mypackage --full", adding "--docstyle google" or the style your docstrings are in.`);
  }
  if (deep !== undefined) warn(`${file}: ${deep} is nested more than ${MAX_NESTING} levels deep, so what is inside it is left out.`);
  return { file, packages, full };
}
