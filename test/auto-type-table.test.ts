import assert from 'node:assert/strict';
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { buildSite, type SiteBuild } from '../src/build.ts';
import { loadConfig } from '../src/config.ts';
import { TypeFiles } from '../src/markdown/auto-type-table.ts';
import { TypeScriptService } from '../src/markdown/typescript.ts';

/*
 * Generated type tables (src/markdown/auto-type-table.ts): the `typeSources` setting, the rules for
 * the files a table may read, and tables made with a stand-in for the `typescript` package, written
 * into each project. The stand-in reads a "TypeScript file" as JSON that says what it exports, and
 * counts its starts, programs and closes. test/extras/type-tables.extras.ts uses TypeScript itself.
 */

let scratch: string;
before(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'plainnib-type-tables-'));
});
after(() => rm(scratch, { recursive: true, force: true }));

let count = 0;
/** A new folder holding these files. */
async function folder(files: Record<string, string>): Promise<string> {
  const dir = join(scratch, `project-${++count}`);
  await mkdir(dir, { recursive: true });
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), content);
  }
  return dir;
}

/** What a stand-in has done. */
interface FakeState {
  started: number;
  closed: number;
  /** The files of each program made, in order. */
  programs: string[][];
  disposed: number;
  /** How each type was asked to be written: the file it is written from, and the flags. */
  formats: { from: string | undefined; flags: number }[];
}
const states = ((globalThis as { fakeTypeScript?: Record<string, FakeState> }).fakeTypeScript ??= {});
const stateOf = (label: string): FakeState => states[label] ?? { started: 0, closed: 0, programs: [], disposed: 0, formats: [] };

/**
 * A stand-in `typescript` package, as files for a project's node_modules. Each file a program is
 * made of is JSON: the names it exports, each with its `flags` (as `SymbolFlags` names, joined by
 * `|`), and for a type, its `type` (as `TypeFlags` names) and `fields`. An `Alias` has a `target`.
 * A file's `#imports` are the paths it imports, read as TypeScript reads them, through its `fs`.
 * `failSettings` is how many of its first reads of a tsconfig.json fail, as when its process stopped.
 */
function fakeTypeScript(label: string, version = '7.1.1-rc', { failSettings = 0 } = {}): Record<string, string> {
  const sync = `
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
const state = (globalThis.fakeTypeScript ??= {})[${JSON.stringify(label)}] ??= { started: 0, closed: 0, programs: [], disposed: 0, formats: [] };
export const ScriptTarget = { ESNext: 9901 };
export const ModuleKind = { ESNext: 9902, NodeNext: 9912, Preserve: 9922 };
export const ModuleResolutionKind = { Bundler: 9931, NodeNext: 9932 };
export const ModuleDetectionKind = { Force: 9941 };
export const JsxEmit = { Preserve: 9903, ReactJSX: 9913 };
export const NewLineKind = { LF: 9904 };
export const DiagnosticCategory = { Warning: 0, Error: 1, Suggestion: 2, Message: 3 };
export const SymbolFlags = { Property: 4, Optional: 16777216, Method: 8192, Function: 16, Variable: 3, Class: 32, Interface: 64, TypeAlias: 524288, Enum: 384, Alias: 2097152 };
export const TypeFlags = { Any: 1, Undefined: 4, String: 8, Object: 1048576, Union: 134217728, Intersection: 268435456 };
export const TypeFormatFlags = { NoTruncation: 1, UseAliasDefinedOutsideCurrentScope: 16384 };
const flagsOf = (names, all) => (names ?? '').split('|').filter(Boolean).reduce((flags, name) => flags | all[name], 0);
const symbolOf = (exports, name) => ({ name, flags: flagsOf(exports[name].flags, SymbolFlags), spec: exports[name], exports });
export class API {
  constructor(options) {
    state.started++;
    this.fs = options?.fs;
  }
  parseConfigFile(file) {
    state.settingsRead = (state.settingsRead ?? 0) + 1;
    if (state.settingsRead <= ${failSettings}) throw new Error('EBADF: bad file descriptor, write');
    const error = { fileName: file, pos: 0, end: 1, startPosition: { line: 2, character: 4 }, code: 5023, category: 1, text: "Unknown compiler option 'nope'." };
    return { fileNames: [], options: { strict: true }, errors: [error] };
  }
  createProgram(rootFiles) {
    state.programs.push([...rootFiles]);
    const read = (file) => (this.fs && this.fs.readFile(file) === undefined ? undefined : readFileSync(file, 'utf8'));
    const files = new Map(
      rootFiles.map((file) => {
        const { ['#imports']: imports = [], ...exports } = JSON.parse(read(file) ?? '{}');
        for (const path of imports) read(resolve(dirname(file), path));
        return [file, exports];
      }),
    );
    const checker = {
      getSymbolAtLocation: (node) => ({ name: node.file, flags: 512, exports: files.get(node.file) }),
      getExportsOfModule: (module) => Object.keys(module.exports).map((name) => symbolOf(module.exports, name)),
      getAliasedSymbol: (symbol) => symbolOf(symbol.exports, symbol.spec.target),
      getDeclaredTypeOfSymbol(symbol) {
        const spec = symbol.spec;
        if (spec.crash) throw new Error('the process has stopped');
        return {
          flags: flagsOf(spec.type ?? 'Object', TypeFlags),
          spec,
          getSymbol: () => (spec.instances ? { name: 'Widget', flags: SymbolFlags.Class } : symbol),
          getTypes: () => (spec.parts ?? []).map((part) => ({ flags: flagsOf(part, TypeFlags) })),
        };
      },
      getPropertiesOfType: (type) => (type.spec.fields ?? []).map((field) => ({ name: field.name, flags: SymbolFlags.Property | (field.optional ? SymbolFlags.Optional : 0), field })),
      getTypeOfSymbol: (symbol) => ({ flags: flagsOf(symbol.field.flags ?? 'Object', TypeFlags), text: symbol.field.type }),
      typeToString(type, enclosing, flags) {
        state.formats.push({ from: enclosing?.file, flags });
        return type.text;
      },
      getDocumentationCommentOfSymbol: (symbol) => symbol.field.doc ?? '',
      getJsDocTagsOfSymbol: (symbol) => symbol.field.tags ?? [],
      isArrayType: (type) => type.spec?.array === true,
      isTupleType: () => false,
      symbolToString: (symbol) => symbol.field.shown ?? symbol.name,
    };
    return {
      getSourceFile: (file) => (files.has(file) ? { kind: 308, pos: 0, end: 1, file } : undefined),
      getProject: () => ({ checker }),
      getSyntacticDiagnostics: () => [],
      getSemanticDiagnostics: () => [],
      dispose() {
        state.disposed++;
      },
    };
  }
  close() {
    state.closed++;
  }
}
`;
  return {
    'node_modules/typescript/package.json': JSON.stringify({ name: 'typescript', version, type: 'module', exports: { '.': './index.js', './sync': './sync.js', './fs': './fs.js' } }),
    'node_modules/typescript/index.js': 'export {};\n',
    'node_modules/typescript/sync.js': sync,
    'node_modules/typescript/fs.js': "export const serverFS = { useOS: Symbol('useOS'), noop: Symbol('noop') };\n",
  };
}

/** A "TypeScript file" for the stand-in. */
const types = (exports: Record<string, unknown>) => JSON.stringify(exports, null, 2);

/** An interface with a field of each kind a table shows. */
const OPTIONS = {
  flags: 'Interface',
  fields: [
    { name: 'name', type: 'string', doc: 'The **name**, as [the guide](./guide.mdx) says.' },
    { name: 'size', type: '"large" | "small" | undefined', flags: 'Union', optional: true, tags: [{ name: 'default', text: '"small"' }] },
    { name: 'onChange', type: '((value: string) => void) | undefined', flags: 'Union', optional: true, doc: 'Runs with the new value.' },
    { name: 'color', type: 'string | undefined', flags: 'Union', optional: true, tags: [{ name: 'deprecated', text: 'Use `tone`.' }] },
    { name: 'secret', type: 'number', tags: [{ name: 'internal' }] },
    { name: 'count', type: 'number', tags: [{ name: 'defaultValue', text: '`3`' }] },
    { name: '__@iterator@12', shown: '[Symbol.iterator]', type: '() => Iterator<string>' },
    { name: 'note', type: 'string', optional: true, doc: 'Some <b>HTML</b> and [a link that runs code](javascript:alert(1)).' },
  ],
};

const TYPES = types({
  Options: OPTIONS,
  Renamed: { flags: 'Alias', target: 'Options' },
  Theme: { flags: 'TypeAlias', type: 'Intersection', parts: ['Object', 'Object'], fields: [{ name: 'background', type: 'string' }] },
  Brand: { flags: 'TypeAlias', type: 'Intersection', parts: ['String', 'Object'] },
  Widget: { flags: 'Class' },
  button: { flags: 'Function' },
  Color: { flags: 'Enum' },
  value: { flags: 'Variable' },
  Size: { flags: 'TypeAlias', type: 'Union' },
  List: { flags: 'TypeAlias', array: true },
  Instance: { flags: 'TypeAlias', instances: true },
  Empty: { flags: 'Interface', fields: [] },
  Hidden: { flags: 'Interface', fields: [{ name: 'a', type: 'string', tags: [{ name: 'internal' }] }] },
  Crash: { flags: 'Interface', crash: true },
});

const FRONT = '---\ntitle: Page\n---\n\n';
const html = (site: SiteBuild, path: string) => String(site.files.get(path)?.data ?? '');
/** What a page shows: its article, from the title to the end. */
const article = (site: SiteBuild, path: string) => /<article>[\s\S]*<\/article>/.exec(html(site, path))?.[0] ?? '';

/** A package with its docs in `docs/`, its types in `src/`, and the stand-in. */
async function project(label: string, files: Record<string, string>, settings = '{ "title": "T", "typeSources": ["../src"] }'): Promise<string> {
  return folder({ 'package.json': '{}', 'docs/plainnib.json': settings, 'src/types.ts': TYPES, ...fakeTypeScript(label), ...files });
}

test('"typeSources" is a list of folders, written from the settings file, each of which must be there', async () => {
  const dir = await folder({ 'docs/index.md': '# Home\n', 'src/a.ts': '', 'notes.txt': '' });
  const docs = join(dir, 'docs');
  const settings = (value: unknown) => writeFile(join(docs, 'plainnib.json'), JSON.stringify({ title: 'T', typeSources: value }));
  await settings(undefined);
  assert.deepEqual((await loadConfig(docs)).typeSources, []);
  await settings(['../src', ' ./ ']);
  assert.deepEqual((await loadConfig(docs)).typeSources, ['../src', './']);
  const list = /^Error: plainnib\.json: "typeSources" must be a list of folders that <AutoTypeTable> may read TypeScript files from, written relative to plainnib\.json, such as \["\.\.\/src"\]\.$/;
  for (const value of ['../src', [1], [''], {}, ['../src', null]]) {
    await settings(value);
    await assert.rejects(loadConfig(docs), (error: Error) => list.test(String(error)));
  }
  for (const value of ['/srv/src', 'https://example.com/src', 'C:\\src']) {
    await settings([value]);
    await assert.rejects(loadConfig(docs), {
      message: `plainnib.json: "typeSources" has ${JSON.stringify(value)}, which isn't written relative to plainnib.json. Write each folder from there, such as ["../src"], so the site builds on any computer.`,
    });
  }
  await settings(['../srcc']);
  await assert.rejects(loadConfig(docs), { message: `plainnib.json: "typeSources" has "../srcc", but there is no folder ${join(dir, 'srcc')}.` });
  await settings(['../notes.txt']);
  await assert.rejects(loadConfig(docs), { message: `plainnib.json: "typeSources" has "../notes.txt", but ${join(dir, 'notes.txt')} is a file. Name the folder it is in.` });
  // A bad setting stops the build.
  await assert.rejects(buildSite(docs), /"typeSources" has "\.\.\/notes\.txt"/);
});

test('a table reads TypeScript files in the content folder or a typeSources folder, and nothing hidden or linked out of them', async () => {
  const dir = await folder({
    'package.json': '{}',
    'docs/guide/page.mdx': '',
    'docs/types.ts': '',
    'docs/types.d.ts': '',
    'docs/Types.TSX': '',
    'docs/notes.md': '',
    'docs/.hidden/a.ts': '',
    'docs/node_modules/a.ts': '',
    'docs/Node_Modules/b.ts': '',
    'docs/folder.ts/a.ts': '',
    'docs/my types/a.ts': '',
    'src/a.ts': '',
    'src/.cache/a.ts': '',
    'src/lib/node_modules/a.ts': '',
    'other/a.ts': '',
  });
  const docs = join(dir, 'docs');
  await symlink(join(dir, 'other', 'a.ts'), join(docs, 'out.ts'));
  await symlink(join(dir, 'src', 'a.ts'), join(docs, 'in.ts'));
  await symlink(join(dir, 'src', '.cache', 'a.ts'), join(dir, 'src', 'cached.ts'));
  await symlink(join(dir, 'other'), join(dir, 'src', 'other'));
  await writeFile(join(docs, 'big.ts'), 'x'.repeat(1024 * 1024 + 1));
  const files = new TypeFiles(docs, ['../src']);
  const from = 'guide/page.mdx';
  const found = (path: string) => {
    const located = files.locate(path, from);
    return 'problem' in located ? located.problem : located.file;
  };
  // Inside the folders, written from the page, with `%20` decoded and `\` read as `/`.
  assert.equal(found('../types.ts'), 'types.ts');
  assert.equal(found('../types.d.ts'), 'types.d.ts');
  assert.equal(found('../Types.TSX'), 'Types.TSX');
  assert.equal(found('../../src/a.ts'), '../src/a.ts');
  assert.equal(found('..\\..\\src\\a.ts'), '../src/a.ts');
  assert.equal(found('../my%20types/a.ts'), 'my types/a.ts');
  // A link from the content folder to a typeSources folder stays inside the folders.
  assert.equal(found('../in.ts'), 'in.ts');
  // Out of the folders, as written or through a link.
  assert.equal(
    found('../../other/a.ts'),
    'points to ../other/a.ts, which is outside the content folder or a folder named in "typeSources". To read types from there, name its folder in plainnib.json, such as "typeSources": ["../other"]',
  );
  assert.equal(found('../out.ts'), 'points to out.ts, which is a link to a file outside the content folder or a folder named in "typeSources"');
  assert.equal(found('../../src/other/a.ts'), 'points to ../src/other/a.ts, which is a link to a file outside the content folder or a folder named in "typeSources"');
  // Hidden names and node_modules, in any case, as written or through a link.
  const leftOut = 'and pages read no file or folder whose name starts with "." or is node_modules';
  assert.equal(found('../.hidden/a.ts'), `goes through .hidden, ${leftOut}`);
  assert.equal(found('../node_modules/a.ts'), `goes through node_modules, ${leftOut}`);
  assert.equal(found('../Node_Modules/b.ts'), `goes through Node_Modules, ${leftOut}`);
  assert.equal(found('../../src/.cache/a.ts'), `goes through .cache, ${leftOut}`);
  assert.equal(found('../../src/lib/node_modules/a.ts'), `goes through node_modules, ${leftOut}`);
  assert.equal(found('../../src/cached.ts'), `points to ../src/cached.ts, which leads through a link to .cache, ${leftOut}`);
  // Other files and other kinds of path.
  assert.equal(found('../notes.md'), "points to notes.md, which isn't a TypeScript file: types are read from .ts, .tsx, .mts and .cts files");
  assert.equal(found('../folder.ts'), "points to folder.ts, which isn't a file");
  assert.equal(found('../big.ts'), 'points to big.ts, which is larger than 1 MB, the most a file read here can be');
  assert.equal(found('../nothing.ts'), "points to nothing.ts, which isn't there");
  assert.equal(found('../'), 'names a folder, not a file');
  assert.equal(found('https://example.com/types.ts'), 'is a web address, and types are read only from files in the content folder or a folder named in "typeSources"');
  assert.equal(found('//example.com/types.ts'), 'is a web address, and types are read only from files in the content folder or a folder named in "typeSources"');
  assert.equal(found('/types.ts'), 'is an absolute path. Write it relative to guide/page.mdx');
  // A path written as Fumadocs writes it, from the project folder, is named the way plainnib reads it.
  assert.equal(
    found('src/a.ts'),
    `points to guide/src/a.ts, which isn't there. Fumadocs reads the path from the project folder, where there is such a file; plainnib reads it from guide/page.mdx, so write path="../../src/a.ts"`,
  );
  // Without typeSources, only the content folder.
  assert.deepEqual(new TypeFiles(docs).locate('../../src/a.ts', from), {
    problem: 'points to ../src/a.ts, which is outside the content folder. To read types from there, name its folder in plainnib.json, such as "typeSources": ["../src"]',
  });
});

test("an <AutoTypeTable> becomes the type table of the type it names, in the page, its Markdown copy and search", async () => {
  const dir = await project('fields', {
    'docs/index.mdx': `${FRONT}Options:\n\n<AutoTypeTable path="../src/types.ts" name="Options" />\n\n## Theme\n\n<AutoTypeTable path="../src/types.ts" name="Theme" />\n`,
    'docs/guide.mdx': `${FRONT}<Tabs items={['Options']}>\n<Tab>\n\n<AutoTypeTable path="../src/types.ts" name="Renamed" />\n\n</Tab>\n</Tabs>\n`,
  });
  const site = await buildSite(join(dir, 'docs'));
  assert.deepEqual(site.warnings, []);
  const page = article(site, 'index.html');
  assert.match(page, /<div class="table-wrap type-table"><table><thead><tr><th scope="col">Field<\/th><th scope="col">Type<\/th><th scope="col">Default<\/th><\/tr><\/thead>/);
  assert.match(page, /<th scope="row"><code class="type-name">name<\/code> <span class="type-tag type-tag-required">required<\/span><\/th><td><code>string<\/code><\/td>/);
  assert.match(page, /<p>The <strong>name<\/strong>, as <a href="\/guide\/">the guide<\/a> says\.<\/p>/);
  // The HTML of a description from a file is text, and a link that runs code keeps only its words.
  assert.match(page, /<p>Some &#x3C;b>HTML&#x3C;\/b> and a link that runs code\.<\/p>/);
  assert.doesNotMatch(page, /javascript:|secret/);
  assert.equal(
    String(site.files.get('index.md')?.data),
    [
      '# Page',
      '',
      'Options:',
      '',
      '| Field                          | Type                      | Default   | Description                                   |',
      '| ------------------------------ | ------------------------- | --------- | --------------------------------------------- |',
      '| `name` (required)              | `string`                  |           | The **name**, as [the guide](/guide.md) says. |',
      '| `size`                         | `"large" \\| "small"`      | `"small"` |                                               |',
      '| `onChange`                     | `(value: string) => void` |           | Runs with the new value.                      |',
      '| `color` (deprecated)           | `string`                  |           | Use `tone`.                                   |',
      '| `count` (required)             | `number`                  | `3`       |                                               |',
      '| `[Symbol.iterator]` (required) | `() => Iterator<string>`  |           |                                               |',
      '| `note`                         | `string`                  |           | Some \\<b>HTML\\</b> and a link that runs code. |',
      '',
      '## Theme',
      '',
      '| Field                   | Type     | Default | Description |',
      '| ----------------------- | -------- | ------- | ----------- |',
      '| `background` (required) | `string` |         |             |',
      '',
    ].join('\n'),
  );
  // An export of another name, inside a tab.
  assert.match(article(site, 'guide/index.html'), /<div class="tab-panel"[^>]*><p class="tab-label">Options<\/p><div class="table-wrap type-table">/);
  assert.match(html(site, '_plainnib/search.json'), /size \\"large\\" \| \\"small\\" \\"small\\"/);
  // One TypeScript for the build, and a program for each page with a table not read before, of the
  // files its tables read, let go when the page is done: none is kept for the pages after it.
  const state = stateOf('fields');
  const file = join(await realpath(dir), 'src', 'types.ts');
  assert.deepEqual(state.programs, [[file], [file]]);
  assert.equal(state.disposed, 2);
  assert.deepEqual([state.started, state.closed], [1, 1]);
  // Types are written as an editor writes them, a very long one shortened, with the names of types from other files, from the file itself.
  assert.deepEqual(state.formats[0], { from: file, flags: 16384 });
});

test('a file, name or type a table cannot show is a warning naming the page, line and why, with a placeholder in its place', async () => {
  const names = ['Missing', 'Widget', 'button', 'Color', 'value', 'Size', 'List', 'Instance', 'Brand', 'Empty', 'Hidden'];
  const tags = names.map((name) => `<AutoTypeTable path="../src/types.ts" name="${name}" />`);
  const dir = await project('problems', {
    'docs/index.mdx': `${FRONT}${tags.join('\n\n')}\n\n<AutoTypeTable path="../src/gone.ts" name="Options" />\n\n<AutoTypeTable path="../other.ts" name="Options" />\n`,
  });
  const site = await buildSite(join(dir, 'docs'));
  const at = (line: number, name: string) => `index.mdx:${line}:1: <AutoTypeTable path="../src/types.ts" name="${name}">`;
  const shows = 'A type table shows the fields of an interface or an object type';
  assert.deepEqual(site.warnings, [
    `${at(5, 'Missing')} finds no "Missing" exported from ../src/types.ts. The types it exports are Options, Renamed, Theme, Brand, Size, List, Instance, Empty, Hidden and Crash.`,
    `${at(7, 'Widget')} names a class. ${shows}, such as the type of the options its constructor takes.`,
    `${at(9, 'button')} names a function. ${shows}, such as the type of its options.`,
    `${at(11, 'Color')} names an enum. ${shows}.`,
    `${at(13, 'value')} names a value, not a type. ${shows}.`,
    `${at(15, 'Size')} names a union of types, which has no one set of fields. ${shows}.`,
    `${at(17, 'List')} names an array or a tuple, whose fields are its items. ${shows}.`,
    `${at(19, 'Instance')} names the type of a class's instances. ${shows}.`,
    `${at(21, 'Brand')} names types joined with & that aren't all object types. ${shows}.`,
    `${at(23, 'Empty')} names a type with no fields. ${shows}.`,
    `${at(25, 'Hidden')} names a type whose fields are all marked @internal, so it has none to show.`,
    `index.mdx:27:1: <AutoTypeTable path="../src/gone.ts"> points to ../src/gone.ts, which isn't there.`,
    'index.mdx:29:1: <AutoTypeTable path="../other.ts"> points to ../other.ts, which is outside the content folder or a folder named in "typeSources". ' +
      'To read types from there, name its folder in plainnib.json, such as "typeSources": [".."].',
  ]);
  const page = article(site, 'index.html');
  for (const name of names) assert.match(page, new RegExp(`<p class="placeholder">Couldn't read ${name} from \\.\\./src/types\\.ts\\.</p>`));
  assert.match(page, /<p class="placeholder">Couldn't read Options from \.\.\/other\.ts\.<\/p>/);
  assert.match(String(site.files.get('index.md')?.data), /Couldn't read Widget from \.\.\/src\/types\.ts\./);
  // The file was read once, for all the names.
  assert.equal(stateOf('problems').programs.length, 1);
});

test('problems in the tag itself stop the build, as they do for other components', async () => {
  const stops = async (tag: string, message: string) => {
    const dir = await project(`tag-${++count}`, { 'docs/index.mdx': `${FRONT}${tag}\n` });
    await assert.rejects(buildSite(join(dir, 'docs')), { message });
  };
  const example = 'Name a TypeScript file, written relative to this page, and the type it exports: <AutoTypeTable path="./types.ts" name="Options" />.';
  // Fumadocs' `type` writes the type in the page.
  await stops(
    '<AutoTypeTable path="../src/types.ts" name="Options" type="{ a: string }" />',
    `index.mdx:5:1: <AutoTypeTable> reads a type from a TypeScript file, so it takes no "type". ${example} Or write the table out with <TypeTable>.`,
  );
  await stops('<AutoTypeTable path="../src/types.ts" />', 'index.mdx:5:1: <AutoTypeTable> needs a "name".');
  await stops('<AutoTypeTable name="Options" />', 'index.mdx:5:1: <AutoTypeTable> needs a "path".');
  await stops('<AutoTypeTable path=" " name="Options" />', `index.mdx:5:1: "path" on <AutoTypeTable> is empty. ${example}`);
  await stops('<AutoTypeTable path="../src/types.ts" name="Options">\n\nText.\n\n</AutoTypeTable>', 'index.mdx:5:1: <AutoTypeTable> holds nothing. Write it as <AutoTypeTable … />.');
});

test('TypeScript is looked for only when a page has a table, and the message names the page and line', async () => {
  const dir = await folder({
    'package.json': '{}',
    'docs/index.mdx': `${FRONT}Text.\n`,
    'docs/guide.mdx': `${FRONT}Text.\n\n<AutoTypeTable path="./types.ts" name="Options" />\n`,
    'docs/types.ts': TYPES,
    ...fakeTypeScript('older', '7.0.2'),
  });
  await assert.rejects(buildSite(join(dir, 'docs')), {
    message:
      'Generating type tables needs the package typescript 7.1.0 or a newer 7.x, because guide.mdx:7:1 has an <AutoTypeTable>, ' +
      `but the one found is 7.0.2, in ${join(dir, 'node_modules', 'typescript')}. To update it, run this in ${dir}: npm i -D typescript@^7.1.1-rc`,
  });
  assert.equal(stateOf('older').started, 0);
});

test('a table in an included file reads its path, and its links, from that file', async () => {
  const dir = await project('included', {
    'docs/index.mdx': `${FRONT}Intro.\n\n<include>./_parts/options.mdx</include>\n`,
    'docs/_parts/options.mdx': '<AutoTypeTable path="../../src/types.ts" name="Options" />\n',
    'docs/guide.mdx': `${FRONT}Text.\n`,
  });
  const site = await buildSite(join(dir, 'docs'));
  // The description's `./guide.mdx` is read from _parts/options.mdx, where the tag is, as the included file's own links are.
  assert.deepEqual(site.warnings, ['_parts/options.mdx:1 links to ./guide.mdx, but there is no such page (or it is a draft)']);
  assert.match(article(site, 'index.html'), /<code class="type-name">onChange<\/code>/);
});

test("the project's tsconfig.json problems are warned about once in a build, and a stopped TypeScript stops it", async () => {
  const dir = await project('settings', {
    'tsconfig.json': '{}',
    'docs/index.mdx': `${FRONT}<AutoTypeTable path="../src/types.ts" name="Options" />\n\n<AutoTypeTable path="./more.ts" name="Options" />\n`,
    'docs/more.ts': TYPES,
    'docs/guide.mdx': `${FRONT}Text.\n`,
  });
  const site = await buildSite(join(dir, 'docs'));
  assert.deepEqual(site.warnings, [`${join(dir, 'tsconfig.json')}:3: Unknown compiler option 'nope'.`]);
  // One program for the page, of both files its tables read.
  assert.deepEqual(stateOf('settings').programs.map((files) => files.length), [2]);
  assert.equal(stateOf('settings').disposed, 1);

  const crash = await project('crash', { 'docs/index.mdx': `${FRONT}<AutoTypeTable path="../src/types.ts" name="Crash" />\n` });
  await assert.rejects(buildSite(join(crash, 'docs')), {
    message: 'index.mdx:5:1: TypeScript stopped while reading Crash from ../src/types.ts: the process has stopped',
  });
  assert.deepEqual([stateOf('crash').started, stateOf('crash').closed], [1, 1]);
});

test('with TypeScript kept between builds, as dev keeps it, each build reads the files again', async () => {
  const dir = await project('kept', { 'docs/index.mdx': `${FRONT}<AutoTypeTable path="../src/types.ts" name="Theme" />\n` });
  const docs = join(dir, 'docs');
  const typescript = new TypeScriptService(docs);
  try {
    assert.match(article(await buildSite(docs, { typescript }), 'index.html'), /<code class="type-name">background<\/code>/);
    await writeFile(join(dir, 'src', 'types.ts'), types({ Theme: { flags: 'TypeAlias', fields: [{ name: 'foreground', type: 'string' }] } }));
    const page = article(await buildSite(docs, { typescript }), 'index.html');
    assert.match(page, /<code class="type-name">foreground<\/code>/);
    assert.doesNotMatch(page, /background/);
    const state = stateOf('kept');
    assert.deepEqual([state.started, state.programs.length, state.disposed, state.closed], [1, 2, 2, 0]);
  } finally {
    typescript.close();
  }
});

test('a table whose file leads TypeScript to a file it may not read for pages is a placeholder, with a warning naming that file', async () => {
  const dir = await project('refused', {
    '.private/secret.ts': types({ KEY: { flags: 'Variable' } }),
    'src/leads.ts': JSON.stringify({ '#imports': ['../.private/secret.ts'], Options: OPTIONS }),
    'docs/guide.mdx': `${FRONT}Guide.\n`,
    'docs/index.mdx': `${FRONT}<AutoTypeTable path="../src/leads.ts" name="Options" />\n\n<AutoTypeTable path="../src/types.ts" name="Options" />\n`,
  });
  const site = await buildSite(join(dir, 'docs'));
  assert.deepEqual(site.warnings, [
    'index.mdx:5:1: <AutoTypeTable path="../src/leads.ts" name="Options"> leads TypeScript to .private/secret.ts, which it may not read: it reads for pages only packages in node_modules, and files in the content folder, the project folder and the "typeSources" folders, outside any folder or file whose name starts with ".".',
  ]);
  const page = article(site, 'index.html');
  assert.match(page, /<p class="placeholder">Couldn't read Options from \.\.\/src\/leads\.ts\.<\/p>/);
  // The other table, whose file reads nothing it may not, is made.
  assert.match(page, /<code class="type-name">name<\/code>/);
  // Both files were read in one program, and each again alone, to find which leads to the file.
  assert.deepEqual(stateOf('refused').programs.map((files) => files.length), [2, 1, 1]);
  assert.equal(stateOf('refused').disposed, 3);
});

test('a TypeScript that stops while the settings are read is closed, the message names the page, and the next build starts another', async () => {
  const dir = await folder({
    'package.json': '{}',
    'tsconfig.json': '{}',
    'docs/plainnib.json': '{ "title": "T", "typeSources": ["../src"] }',
    'src/types.ts': TYPES,
    'docs/index.mdx': `${FRONT}<AutoTypeTable path="../src/types.ts" name="Options" />\n`,
    ...fakeTypeScript('stopped', '7.1.1-rc', { failSettings: 1 }),
  });
  const docs = join(dir, 'docs');
  const typescript = new TypeScriptService(docs);
  try {
    await assert.rejects(buildSite(docs, { typescript }), {
      message: "index.mdx:5:1: TypeScript stopped while reading the types of this page's type tables: EBADF: bad file descriptor, write",
    });
    assert.deepEqual([stateOf('stopped').started, stateOf('stopped').closed], [1, 1]);
    assert.match(article(await buildSite(docs, { typescript }), 'index.html'), /<code class="type-name">name<\/code>/);
    assert.deepEqual([stateOf('stopped').started, stateOf('stopped').closed], [2, 1]);
  } finally {
    typescript.close();
  }
});
