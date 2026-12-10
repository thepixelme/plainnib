import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { buildSite, type SiteBuild } from '../src/build.ts';
import { findExtra, TYPESCRIPT } from '../src/extras.ts';
import { MAX_CODE_CHARACTERS, MAX_CODE_LINE_LENGTH, MAX_CODE_LINES, TypeScriptService, type TypeScriptNeed } from '../src/markdown/typescript.ts';
import { startDev } from '../src/server/dev.ts';
import { ENGLISH } from '../src/theme/text.ts';
import { liveReload } from './dev-reload.ts';

/*
 * JavaScript tabs (src/markdown/ts2js.ts) and the TypeScript they start (src/markdown/typescript.ts),
 * with a stand-in for the `typescript` package, written into each site's project: it counts the
 * times it is started and closed, and writes "JavaScript" by taking out a few types and the blank
 * lines, as TypeScript takes them out. test/extras/typescript.extras.ts uses TypeScript itself.
 */

let scratch: string;
before(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'plainnib-ts2js-'));
});
after(() => rm(scratch, { recursive: true, force: true }));

let count = 0;
/** A new folder holding these files. */
async function folder(files: Record<string, string>): Promise<string> {
  const dir = join(scratch, `site-${++count}`);
  await mkdir(dir, { recursive: true });
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), content);
  }
  return dir;
}

/** What a stand-in has done: its starts, closes, and each `transpileModule` call. */
interface FakeState {
  started: number;
  closed: number;
  cwd: string[];
  calls: { input: string; options: { fileName: string; reportDiagnostics: boolean; compilerOptions: Record<string, number> } }[];
}
const states = ((globalThis as { fakeTypeScript?: Record<string, FakeState> }).fakeTypeScript ??= {});

/**
 * A stand-in `typescript` package, as files for a project's node_modules. Its enums have numbers no
 * TypeScript has, so a test can tell they were read from it. A line with `SYNTAX ERROR` is an error.
 */
function fakeTypeScript(label: string, version = '7.1.1-rc'): Record<string, string> {
  const sync = `
const state = (globalThis.fakeTypeScript ??= {})[${JSON.stringify(label)}] ??= { started: 0, closed: 0, cwd: [], calls: [] };
export const ScriptTarget = { ESNext: 9901 };
export const ModuleKind = { ESNext: 9902, NodeNext: 9912, Preserve: 9922 };
export const ModuleResolutionKind = { Bundler: 9931, NodeNext: 9932 };
export const ModuleDetectionKind = { Force: 9941 };
export const JsxEmit = { Preserve: 9903, ReactJSX: 9913 };
export const NewLineKind = { LF: 9904 };
export const DiagnosticCategory = { Warning: 0, Error: 1, Suggestion: 2, Message: 3 };
export const SymbolFlags = { Property: 4, Optional: 16777216, Method: 8192, Function: 16, Variable: 3, Class: 32, Interface: 64, TypeAlias: 524288, Enum: 384, Alias: 2097152 };
export const TypeFlags = { Any: 1, Undefined: 4, Union: 134217728, Object: 1048576 };
export const TypeFormatFlags = { NoTruncation: 1, UseAliasDefinedOutsideCurrentScope: 16384 };
export class API {
  constructor(options) {
    state.started++;
    state.cwd.push(options.cwd);
  }
  transpileModule(input, options) {
    state.calls.push({ input, options });
    const lines = input.split('\\n');
    const bad = lines.findIndex((line) => line.includes('SYNTAX ERROR'));
    if (bad !== -1) {
      const diagnostic = { category: 1, code: 1109, text: 'Expression expected.', pos: 0, end: 1, startPosition: { line: bad, character: 0 } };
      return { outputText: '', diagnostics: [diagnostic] };
    }
    const kept = lines.filter((line) => line.trim() !== '' && !/^(export )?type /.test(line)).map((line) => line.replace(/: (number|string)\\b/g, ''));
    const module = /^(import|export) /m.test(input);
    if (module && kept.length === 0) kept.push('export {};');
    return { outputText: (module ? '' : '"use strict";\\n') + kept.join('\\n') + '\\n', diagnostics: [] };
  }
  close() {
    state.closed++;
  }
}
`;
  return {
    'node_modules/typescript/package.json': manifest(version),
    'node_modules/typescript/index.js': 'export {};\n',
    'node_modules/typescript/sync.js': sync,
    'node_modules/typescript/fs.js': "export const serverFS = { useOS: Symbol('useOS'), noop: Symbol('noop') };\n",
  };
}

/** The stand-in's package.json, at a version. */
const manifest = (version: string) => JSON.stringify({ name: 'typescript', version, type: 'module', exports: { '.': './index.js', './sync': './sync.js', './fs': './fs.js' } });
const stateOf = (label: string): FakeState => states[label] ?? { started: 0, closed: 0, cwd: [], calls: [] };
const html = (site: SiteBuild, path: string) => String(site.files.get(path)?.data ?? '');
/** What a page shows: its article, from the title to the end. */
const article = (site: SiteBuild, path: string) => /<article>[\s\S]*<\/article>/.exec(html(site, path))?.[0] ?? '';
/** Code as a reader sees it, without the highlighter's spans. */
const plain = (value: string) => value.replace(/<span[^>]*>|<\/span>/g, '');

const PAGE = `# Home

Some TypeScript:

\`\`\`ts ts2js title="src/size.ts" lineNumbers
const small: number = 1; // [!code highlight]

export function size(name: string) {
  return name.length * small;
}
\`\`\`
`;

test('a ts2js block becomes TypeScript and JavaScript tabs, in one group remembered across the site', async () => {
  const dir = await folder({ 'package.json': '{}', 'index.md': PAGE, ...fakeTypeScript('tabs') });
  const site = await buildSite(dir);
  assert.deepEqual(site.warnings, []);
  const page = article(site, 'index.html');
  assert.match(page, /<div class="tabs code-tabs" data-group-id="ts2js" data-persist="">/);
  assert.match(page, /<button type="button" id="lg-tabs-1-tab-0" aria-controls="lg-tabs-1-0">TypeScript<\/button><button type="button" id="lg-tabs-1-tab-1" aria-controls="lg-tabs-1-1">JavaScript<\/button>/);
  const [typescript, javascript] = page.split('data-value="JavaScript"');
  // The TypeScript tab is the block as written, with its title, numbers and marks.
  assert.match(typescript ?? '', /<figcaption class="code-title">src\/size\.ts<\/figcaption>/);
  assert.match(plain(typescript ?? ''), /const small: number = 1;/);
  assert.match(typescript ?? '', /class="line highlighted"/);
  // The JavaScript tab: its title made JavaScript's, the same numbers, no marks, and its blank lines kept.
  assert.match(javascript ?? '', /<figcaption class="code-title">src\/size\.js<\/figcaption>/);
  assert.match(plain(javascript ?? ''), /<code>const small = 1;\n\nexport function size\(name\) \{\n  return name\.length \* small;\n\}<\/code>/);
  assert.doesNotMatch(javascript ?? '', /highlighted/);
  for (const tab of [typescript, javascript]) assert.match(tab ?? '', /--line-start:0;--line-digits:1/);
  // The settings are numbers read from the package, never written in plainnib.
  const state = stateOf('tabs');
  assert.deepEqual(state.calls.at(-1)?.options, {
    fileName: 'block.ts',
    reportDiagnostics: true,
    compilerOptions: { target: 9901, module: 9902, jsx: 9903, newLine: 9904 },
  });
  // Started in the site's project, once, and closed when the build ended.
  assert.deepEqual([state.started, state.closed, state.cwd], [1, 1, [dir]]);
});

test("the JavaScript keeps the TypeScript's blank lines, and loses the \"use strict\" TypeScript adds", async () => {
  const dir = await folder({
    'package.json': '{}',
    'index.md': '# Home\n\n```ts ts2js\nconst a: number = 1;\n\n\nconst b: string = "x";\n\nfunction f() {}\n```\n',
    ...fakeTypeScript('blank'),
  });
  const site = await buildSite(dir);
  const markdown = String(site.files.get('index.md')?.data ?? '');
  assert.match(markdown, /\*\*JavaScript\*\*\n\n```js\nconst a = 1;\n\n\nconst b = "x";\n\nfunction f\(\) \{\}\n```/);
  // The blank lines were sent as comments, which TypeScript keeps, and the code without them.
  const inputs = stateOf('blank').calls.map((call) => call.input);
  assert.deepEqual(inputs, [
    'const a: number = 1;\n\n\nconst b: string = "x";\n\nfunction f() {}',
    'const a: number = 1;\n//plainnib-blank-line\n//plainnib-blank-line\nconst b: string = "x";\n//plainnib-blank-line\nfunction f() {}',
  ]);
});

test('tsx blocks give jsx, and the Markdown copy and search treat the tabs as the tab set they are', async () => {
  const dir = await folder({
    'package.json': '{}',
    'index.md': '# Home\n\n```tsx ts2js title="app.tsx"\nexport const app: number = <App />;\n```\n\n- In a list:\n\n  ```ts ts2js\n  export const n: number = 1;\n  ```\n',
    ...fakeTypeScript('tsx'),
  });
  const site = await buildSite(dir);
  assert.equal(stateOf('tsx').calls[0]?.options.fileName, 'block.tsx');
  assert.equal(
    String(site.files.get('index.md')?.data),
    '# Home\n\n**TypeScript**\n\n**app.tsx**\n\n```tsx\nexport const app: number = <App />;\n```\n\n**JavaScript**\n\n**app.jsx**\n\n```jsx\nexport const app = <App />;\n```\n\n' +
      '- In a list:\n\n  **TypeScript**\n\n  ```ts\n  export const n: number = 1;\n  ```\n\n  **JavaScript**\n\n  ```js\n  export const n = 1;\n  ```\n',
  );
  // Search has both tabs' code, labelled, as the copy has.
  const search = String(site.files.get('_plainnib/search.json')?.data);
  assert.match(search, /TypeScript app\.tsx export const app: number = <App \/>; JavaScript app\.jsx export const app = <App \/>;/);
  assert.match(plain(article(site, 'index.html')), /data-value="JavaScript"[\s\S]*<code>export const app = &#x3C;App \/>;<\/code>/);
});

test("a block TypeScript can't read is shown as TypeScript only, with a warning naming the line, past marks on lines of their own", async () => {
  const dir = await folder({
    'package.json': '{}',
    'index.md': '# Home\n\n```ts ts2js\nconst a = 1;\n// [!code focus]\nconst b = SYNTAX ERROR;\n```\n',
    ...fakeTypeScript('broken'),
  });
  const site = await buildSite(dir);
  assert.deepEqual(site.warnings, ["index.md:6: TypeScript can't read the code of this ts2js block: Expression expected. It is shown as TypeScript only."]);
  assert.doesNotMatch(html(site, 'index.html'), /code-tabs/);
  assert.equal(String(site.files.get('index.md')?.data), '# Home\n\n```ts\nconst a = 1;\nconst b = SYNTAX ERROR;\n```\n');
});

test('a block of types alone, which gives no JavaScript, is shown as TypeScript only, with a warning', async () => {
  const dir = await folder({
    'package.json': '{}',
    'index.md': '# Home\n\n```ts ts2js\ntype A = string;\n```\n\n```ts ts2js\nexport type B = number;\n```\n',
    ...fakeTypeScript('types'),
  });
  const site = await buildSite(dir);
  assert.deepEqual(site.warnings, [
    'index.md:3: TypeScript writes no JavaScript from this ts2js block, as it holds only types, so it is shown as TypeScript only.',
    'index.md:7: TypeScript writes no JavaScript from this ts2js block, as it holds only types, so it is shown as TypeScript only.',
  ]);
  assert.doesNotMatch(html(site, 'index.html'), /code-tabs/);
});

test('a block larger than TypeScript is given is shown as TypeScript only, with a warning naming its line and the limit, and is not given to it', async () => {
  const long = `const long = '${'x'.repeat(MAX_CODE_LINE_LENGTH)}';`;
  const lines = Array.from({ length: MAX_CODE_LINES + 1 }, (_, index) => `let l${index} = ${index};`).join('\n');
  const big = Array.from({ length: 100 }, (_, index) => `const big${String(index).padStart(3, '0')}: string = '${'x'.repeat(80)}';`).join('\n');
  assert.ok(big.length > MAX_CODE_CHARACTERS);
  const page = `# Home\n\n\`\`\`ts ts2js\nconst a: number = 1;\n${long}\n\`\`\`\n\n\`\`\`ts ts2js\n${lines}\n\`\`\`\n\n\`\`\`ts ts2js\n${big}\n\`\`\`\n\n\`\`\`ts ts2js\nconst b: number = 2;\n\`\`\`\n`;
  const dir = await folder({ 'package.json': '{}', 'index.md': page, ...fakeTypeScript('limits') });
  const site = await buildSite(dir);
  const at = (text: string) => page.split('\n').findIndex((line) => line.includes(text)) + 1;
  assert.deepEqual(site.warnings, [
    `index.md:${at('const long')}: this ts2js block has a line of ${long.length} characters, longer than the ${MAX_CODE_LINE_LENGTH} TypeScript is given, so it is shown as TypeScript only.`,
    `index.md:${at('let l0 ')}: this ts2js block has ${MAX_CODE_LINES + 1} lines, more than the ${MAX_CODE_LINES} TypeScript is given from one block, so it is shown as TypeScript only.`,
    `index.md:${at('const big000')}: this ts2js block has ${big.length} characters, more than the ${MAX_CODE_CHARACTERS} TypeScript is given from one block, so it is shown as TypeScript only.`,
  ]);
  assert.deepEqual(
    stateOf('limits').calls.map((call) => call.input),
    ['const b: number = 2;'],
  );
  assert.equal(article(site, 'index.html').match(/code-tabs/g)?.length, 1);
});

test('ts2js is read only after a TypeScript language, with no value, and not with tab', async () => {
  const dir = await folder({
    'package.json': '{}',
    'index.md': '# Home\n\n```js ts2js\nconst a = 1;\n```\n\n```ts ts2js=yes\nconst b = 1;\n```\n\n```ts ts2js tab="One" tab-group="g"\nconst c = 1;\n```\n',
    ...fakeTypeScript('words'),
  });
  const site = await buildSite(dir);
  assert.deepEqual(site.warnings, [
    'index.md:3: "ts2js" works with TypeScript code blocks, such as ts or tsx, so it is ignored.',
    'index.md:7: "ts2js" takes no value, so ts2js=yes is ignored.',
    'index.md:11: "ts2js" makes tabs of its own, TypeScript and JavaScript, so "tab" and "tab-group" are ignored.',
  ]);
  // The last becomes TypeScript and JavaScript tabs, and nothing else asked for TypeScript.
  assert.equal(article(site, 'index.html').match(/data-group-id="ts2js"/g)?.length, 1);
  assert.doesNotMatch(article(site, 'index.html'), /data-group-id="g"/);
  assert.equal(stateOf('words').calls.length, 1);
});

test('without the package, or with one plainnib does not work with, the build stops naming the page, the line and the command', async () => {
  const older = await folder({ 'package.json': '{}', 'guide.md': '# Guide\n\nText.\n\n```tsx ts2js\nconst a = 1;\n```\n', ...fakeTypeScript('older', '7.0.2') });
  await assert.rejects(buildSite(older), {
    message:
      'Writing JavaScript from TypeScript needs the package typescript 7.1.0 or a newer 7.x, because guide.md:5 has a `tsx ts2js` block, ' +
      `but the one found is 7.0.2, in ${join(older, 'node_modules', 'typescript')}. To update it, run this in ${older}: npm i -D typescript@^7.1.1-rc`,
  });
  assert.equal(stateOf('older').started, 0);
  const nightly = await folder({ 'package.json': '{}', 'index.md': '# Home\n\n```ts ts2js\nconst a = 1;\n```\n', ...fakeTypeScript('nightly', '7.2.0-dev.20261210.1') });
  await assert.rejects(buildSite(nightly), {
    message:
      'Writing JavaScript from TypeScript needs the package typescript 7.1.0 or a newer 7.x, because index.md:3 has a `ts ts2js` block, ' +
      `but the one found is 7.2.0-dev.20261210.1, a pre-release, in ${join(nightly, 'node_modules', 'typescript')}, and plainnib works with releases and release candidates of typescript 7. ` +
      `To install one, run this in ${nightly}: npm i -D typescript@^7.1.1-rc`,
  });
  // A package that isn't installed is named the same way. (plainnib's own folder has a TypeScript
  // for its type checks, so the message is checked with a name no package has.)
  const project = await folder({ 'package.json': '{}' });
  const need = { feature: 'Writing JavaScript from TypeScript', reason: 'guide.md:5 has a `tsx ts2js` block', folder: project };
  assert.throws(() => findExtra({ ...TYPESCRIPT, name: 'plainnib-test-no-such-package' }, need), {
    message:
      'Writing JavaScript from TypeScript needs the package plainnib-test-no-such-package 7.1.0 or a newer 7.x, because guide.md:5 has a `tsx ts2js` block, ' +
      `but it isn't installed: it was looked for from ${project}, which holds the site's package.json, and beside plainnib. To install it, run this in ${project}: npm i -D typescript@^7.1.1-rc`,
  });
});

test('an included file with ts2js names the include in the message, and its own line in a warning', async () => {
  const dir = await folder({
    'package.json': '{}',
    'index.md': '# Home\n\nIntro.\n\n<include lang="ts" meta="ts2js">_code/a.ts</include>\n',
    '_code/a.ts': 'const a = 1;\nconst b = SYNTAX ERROR;\n',
    ...fakeTypeScript('included', '7.0.9'),
  });
  await assert.rejects(buildSite(dir), /because index\.md:5 has a `ts ts2js` block, but the one found is 7\.0\.9/);
  await writeFile(join(dir, 'node_modules', 'typescript', 'package.json'), manifest('7.1.1-rc'));
  const site = await buildSite(dir);
  assert.deepEqual(site.warnings, ["_code/a.ts:2: TypeScript can't read the code of this ts2js block: Expression expected. It is shown as TypeScript only."]);
});

test('a site that uses no TypeScript feature never looks for the package, nor loads one planted in its project', async () => {
  const marker = join(scratch, 'TYPESCRIPT-LOADED');
  const dir = await folder({
    'package.json': '{}',
    'index.md': '# Home\n\n```ts\nconst a: number = 1;\n```\n\n```tsx title="a.tsx"\n<App />\n```\n\nThe word ts2js in text, and `ts2js` in code.\n',
    'guide.mdx': '# Guide\n\n<Tabs items={["ts2js"]}><Tab>Text</Tab></Tabs>\n',
    'node_modules/typescript/package.json': JSON.stringify({ name: 'typescript', version: 'broken', exports: { './sync': './sync.js' } }),
    'node_modules/typescript/sync.js': `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(marker)}, 'loaded');\n`,
  });
  const starts: TypeScriptNeed[] = [];
  const typescript = new (class extends TypeScriptService {
    override start(need: TypeScriptNeed) {
      starts.push(need);
      return super.start(need);
    }
  })(dir);
  const site = await buildSite(dir, { typescript });
  assert.deepEqual(site.warnings, []);
  assert.deepEqual(starts, []);
  assert.equal(typescript.running, undefined);
  assert.equal(existsSync(marker), false);
  // A version that can't be read would have stopped the build, had the package been looked for.
  await writeFile(join(dir, 'index.md'), '# Home\n\n```ts ts2js\nconst a = 1;\n```\n');
  await assert.rejects(buildSite(dir), /the one found is one whose version can't be read/);
});

test('TypeScript is closed when the build stops on an error after it started', async () => {
  const dir = await folder({
    'package.json': '{}',
    'index.md': '# Home\n\n```ts ts2js\nconst a: number = 1;\n```\n',
    'zz.mdx': '# Broken\n\n<Callout>\n',
    ...fakeTypeScript('stops'),
  });
  await assert.rejects(buildSite(dir));
  assert.deepEqual([stateOf('stops').started, stateOf('stops').closed], [1, 1]);
});

test('a package without what plainnib uses stops the build, saying what it lacks', async () => {
  const files = fakeTypeScript('lacking');
  const dir = await folder({
    'package.json': '{}',
    'index.md': '# Home\n\n```ts ts2js\nconst a = 1;\n```\n',
    ...files,
    'node_modules/typescript/sync.js': 'export const ScriptTarget = { ESNext: 1 };\nexport class API {}\n',
  });
  await assert.rejects(buildSite(dir), (error: Error) => {
    assert.match(error.message, /^typescript 7\.1\.1-rc in .* has no ModuleKind\.ESNext, ModuleKind\.NodeNext, .* and TypeFormatFlags\.UseAliasDefinedOutsideCurrentScope in typescript\/sync, which plainnib uses\./);
    return true;
  });
  await writeFile(join(dir, 'node_modules', 'typescript', 'package.json'), JSON.stringify({ name: 'typescript', version: '7.1.1-rc', exports: { '.': './index.js' } }));
  await assert.rejects(buildSite(dir), /typescript 7\.1\.1-rc in .* has no typescript\/sync to load/);
});

test("the tab labels are strings of their own, asked of each language once a page uses them", async () => {
  const translated = Object.fromEntries(Object.entries(ENGLISH).filter(([key]) => key !== 'code.typescript' && key !== 'code.javascript'));
  const i18n = { defaultLanguage: 'en', languages: ['en', 'vi'], text: { vi: translated } };
  const files = { 'package.json': '{}', 'plainnib.json': JSON.stringify({ i18n }), 'index.md': '# Home\n', 'index.vi.md': '# Trang chủ\n', ...fakeTypeScript('strings') };
  // Not used: not asked for.
  const dir = await folder(files);
  assert.deepEqual((await buildSite(dir)).warnings, []);
  assert.equal(stateOf('strings').started, 0);
  // Used on one page: asked for once, of the languages that lack them.
  await writeFile(join(dir, 'guide.md'), '# Guide\n\n```ts ts2js\nconst a = 1;\n```\n\n```ts ts2js\nconst b = 1;\n```\n');
  await writeFile(join(dir, 'guide.vi.md'), '# Hướng dẫn\n\n```ts ts2js\nconst a = 1;\n```\n');
  assert.deepEqual((await buildSite(dir)).warnings, ['plainnib.json: "i18n.text"."vi" has no string for "code.typescript", "code.javascript", so they are shown in English.']);
  // Given: used in that language's pages.
  const labelled = { ...i18n, text: { vi: { ...translated, 'code.typescript': 'Mã TypeScript', 'code.javascript': 'Mã JavaScript' } } };
  await writeFile(join(dir, 'plainnib.json'), JSON.stringify({ i18n: labelled }));
  const site = await buildSite(dir);
  assert.deepEqual(site.warnings, []);
  assert.match(article(site, 'vi/guide/index.html'), />Mã TypeScript<\/button><button[^>]*>Mã JavaScript<\/button>/);
  assert.match(String(site.files.get('vi/guide.md')?.data), /\*\*Mã JavaScript\*\*/);
  assert.match(article(site, 'guide/index.html'), />TypeScript<\/button><button[^>]*>JavaScript<\/button>/);
});

test('dev keeps TypeScript between rebuilds, and closes it when it stops', async () => {
  const dir = await folder({ 'package.json': '{}', 'index.md': PAGE, ...fakeTypeScript('dev') });
  const dev = await startDev(dir, { port: 0, host: '127.0.0.1', log: () => {} });
  try {
    assert.match(await (await fetch(dev.url)).text(), /data-group-id="ts2js"/);
    const live = await liveReload(dev.url);
    await live.after(
      () => writeFile(join(dir, 'index.md'), PAGE.replace('Some TypeScript', 'Changed TypeScript')),
      async () => /Changed TypeScript/.test(await (await fetch(dev.url)).text()),
    );
    await live.close();
    assert.deepEqual([stateOf('dev').started, stateOf('dev').closed], [1, 0]);
    assert.ok(stateOf('dev').calls.length >= 4, 'each build wrote the JavaScript again');
  } finally {
    await dev.close();
  }
  assert.deepEqual([stateOf('dev').started, stateOf('dev').closed], [1, 1]);
});

test('a service starts once for many pages, tries again after a failed start, and can start again after closing', async () => {
  const dir = await folder({ 'package.json': '{}', ...fakeTypeScript('service', '7.0.0') });
  const need = { feature: 'Testing', reason: 'a test asks' };
  const service = new TypeScriptService(dir);
  await assert.rejects(service.start(need), /because a test asks, but the one found is 7\.0\.0/);
  await writeFile(join(dir, 'node_modules', 'typescript', 'package.json'), manifest('7.1.2-rc.1'));
  const [first, second] = await Promise.all([service.start(need), service.start(need)]);
  assert.equal(first, second);
  assert.equal(first?.found.version, '7.1.2-rc.1');
  assert.equal(first?.project, dir);
  assert.equal(first?.ts.ScriptTarget.ESNext, 9901);
  assert.equal(service.running, first);
  service.close();
  service.close();
  assert.equal(service.running, undefined);
  assert.deepEqual([stateOf('service').started, stateOf('service').closed], [1, 1]);
  await service.start(need);
  service.close();
  assert.deepEqual([stateOf('service').started, stateOf('service').closed], [2, 2]);
});
