import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { after, before, test } from 'node:test';
import { buildSite, type SiteBuild } from '../../src/build.ts';
import { TypeScriptService } from '../../src/markdown/typescript.ts';

/*
 * Type tables read by TypeScript itself. The site is in test/extras/sites/type-tables: a package
 * with a package.json at its top, its docs in docs/, the content folder, and its types in src/,
 * which docs/plainnib.json names in "typeSources". plainnib finds TypeScript as Node would from
 * there: in test/extras/node_modules, installed by `npm install` in test/extras. Also checks that a
 * build with TypeScript kept running reads a changed file again, and that no TypeScript process is
 * left running. Run with `npm run test:extras`.
 */

const PROJECT = new URL('./sites/type-tables/', import.meta.url).pathname.replace(/\/$/, '');
const DOCS = join(PROJECT, 'docs');
let site: SiteBuild;
let tmp: string;

before(async () => {
  site = await buildSite(DOCS);
  tmp = await mkdtemp(join(tmpdir(), 'plainnib-type-tables-extras-'));
});
after(() => rm(tmp, { recursive: true, force: true }));

const html = (built: SiteBuild, path: string) => String(built.files.get(path)?.data ?? '');
/** What a page shows: its article, from the title to the end. */
const article = (built: SiteBuild, path: string) => /<article>[\s\S]*<\/article>/.exec(html(built, path))?.[0] ?? '';

/** The processes this test's process started that are still running, as `ps` lists them. */
function children(): string[] {
  return execFileSync('ps', ['-A', '-o', 'pid=,ppid=,stat=,command='], { encoding: 'utf8' })
    .split('\n')
    .map((line) => line.trim().split(/\s+/))
    .filter(([pid, ppid, stat, ...command]) => ppid === String(process.pid) && !stat?.startsWith('Z') && command[0] !== 'ps' && pid)
    .map((line) => line.slice(3).join(' '));
}
/** Waits a moment for a closed process to be gone, as closing doesn't wait for it to end. */
async function noChildren(): Promise<string[]> {
  for (let tries = 0; tries < 40 && children().length > 0; tries++) await sleep(50);
  return children();
}

/** ButtonOptions as its table's Markdown has it, read from src/options.ts directly or through src/index.ts. */
const BUTTON_OPTIONS = [
  '| Field                | Type                                      | Default    | Description                                                                                                                               |',
  '| -------------------- | ----------------------------------------- | ---------- | ----------------------------------------------------------------------------------------------------------------------------------------- |',
  '| `label` (required)   | `string`                                  |            | The words on the button.                                                                                                                  |',
  '| `size`               | `Size`                                    | `"medium"` | How big the button is, as **Size** says:<br>- `small` for toolbars<br>- `large` for [the page\'s main action](https://example.com/actions) |',
  '| `onPress` (required) | `(event: { shiftKey: boolean; }) => void` |            | Runs when the button is pressed.                                                                                                          |',
  '| `onChange`           | `(value: string, old?: string) => void`   |            | Runs with the new value and the old one.                                                                                                  |',
  '| `color` (deprecated) | `string`                                  |            | The button\'s colour.<br>Use `tone`.                                                                                                       |',
  '| `tone`               | `"accent" \\| "danger" \\| "plain"`         | `"plain"`  | How the button stands out.                                                                                                                |',
  '| `note`               | `string`                                  |            | Some \\<b>HTML\\</b>, shown as text, and a link that runs code.                                                                             |',
  '| `id`                 | `string`                                  |            | The control\'s id, for a label to point to.                                                                                                |',
  '| `disabled`           | `boolean`                                 | `false`    | Turns the control off.                                                                                                                    |',
].join('\n');

test("an interface's fields, its own then those it extends, with their types, defaults, notes and Markdown docs", () => {
  const copy = String(site.files.get('index.md')?.data);
  assert.equal(
    copy,
    [
      '# Button',
      '',
      "A button's options.",
      '',
      BUTTON_OPTIONS,
      '',
      '## Themes',
      '',
      '| Field                   | Type                              | Default   | Description                |',
      '| ----------------------- | --------------------------------- | --------- | -------------------------- |',
      "| `background` (required) | `string`                          |           | The page's background.     |",
      '| `text` (required)       | `string`                          |           |                            |',
      '| `tone`                  | `"accent" \\| "danger" \\| "plain"` | `"plain"` | How the button stands out. |',
      '',
      "## From the package's index",
      '',
      BUTTON_OPTIONS,
      '',
    ].join('\n'),
  );
  const page = article(site, 'index.html');
  // TypeScript 7 writes a union's members in an order of its own: these are written 'plain' | 'danger' | 'accent'.
  assert.match(page, /<code class="type-name">tone<\/code><\/th><td><code>"accent" \| "danger" \| "plain"<\/code><\/td><td><code>"plain"<\/code><\/td>/);
  assert.match(page, /<s><code class="type-name">color<\/code><\/s> <span class="type-tag type-tag-deprecated">deprecated<\/span>/);
  assert.match(page, /<p>How big the button is, as <strong>Size<\/strong> says:<\/p><ul>\n<li><code>small<\/code> for toolbars<\/li>/);
  assert.match(page, /<p>Some &#x3C;b>HTML&#x3C;\/b>, shown as text, and a link that runs code\.<\/p>/);
  assert.doesNotMatch(page, /javascript:|secret/);
  // Search reads the table as the copy has it.
  assert.match(html(site, '_plainnib/search.json'), /tone \\"accent\\" \| \\"danger\\" \| \\"plain\\" \\"plain\\" How the button stands out\./);
});

test('a table reads from the content folder too, and from inside a tab, with its links made from the page', () => {
  assert.equal(
    String(site.files.get('guide/local.md')?.data),
    [
      '# Local types',
      '',
      'Types kept with the pages.',
      '',
      '**Settings**',
      '',
      '| Field              | Type          | Default | Description                                                              |',
      '| ------------------ | ------------- | ------- | ------------------------------------------------------------------------ |',
      "| `title` (required) | `string`      |         | The site's name, as [the home page](https://example.com/docs/) shows it. |",
      '| `perPage`          | `1 \\| 2 \\| 3` | `3`     | How many pages a list shows.                                             |',
      '',
    ].join('\n'),
  );
  assert.match(article(site, 'guide/local/index.html'), /<div class="tab-panel"[^>]*><p class="tab-label">Settings<\/p><div class="table-wrap type-table">/);
});

test('a name the file does not export, or a type with no fields to show, is a warning and a placeholder', () => {
  const shows = 'A type table shows the fields of an interface or an object type';
  const at = (line: number, name: string) => `problems.mdx:${line}:1: <AutoTypeTable path="../src/index.ts" name="${name}">`;
  assert.deepEqual(site.warnings, [
    `${at(5, 'Missing')} finds no "Missing" exported from ../src/index.ts. The types it exports are Options, Theme, Size and Nothing.`,
    `${at(7, 'Widget')} names a class. ${shows}, such as the type of the options its constructor takes.`,
    `${at(9, 'Size')} names a union of types, which has no one set of fields. ${shows}.`,
    `${at(11, 'Nothing')} names a type with no fields. ${shows}.`,
    `problems.mdx:13:1: <AutoTypeTable path="../src/gone.ts"> points to ../src/gone.ts, which isn't there.`,
  ]);
  assert.match(article(site, 'problems/index.html'), /<p class="placeholder">Couldn't read Widget from \.\.\/src\/index\.ts\.<\/p>/);
});

test('with TypeScript kept between builds, as dev keeps it, a changed file is read again', async () => {
  const project = join(tmp, 'kept');
  await cp(PROJECT, project, { recursive: true });
  await symlink(new URL('./node_modules', import.meta.url).pathname, join(project, 'node_modules'));
  const docs = join(project, 'docs');
  const typescript = new TypeScriptService(docs);
  try {
    assert.doesNotMatch(article(await buildSite(docs, { typescript }), 'guide/local/index.html'), /theme/);
    await writeFile(
      join(docs, '_types', 'settings.ts'),
      "import type { Theme } from '../../src/options';\n\nexport interface Settings {\n  title: string;\n  /** The site's colours. */\n  theme: Theme;\n}\n",
    );
    const page = article(await buildSite(docs, { typescript }), 'guide/local/index.html');
    assert.match(page, /<code class="type-name">theme<\/code> <span class="type-tag type-tag-required">required<\/span><\/th><td><code>Theme<\/code><\/td>/);
    assert.doesNotMatch(page, /perPage/);
    assert.equal(children().filter((command) => / --api /.test(command)).length, 1, 'one TypeScript process for both builds');
  } finally {
    typescript.close();
  }
});

test('a long type is shortened as an editor shortens it', async () => {
  const project = join(tmp, 'long');
  await mkdir(join(project, 'docs'), { recursive: true });
  await writeFile(join(project, 'package.json'), '{}');
  await symlink(new URL('./node_modules', import.meta.url).pathname, join(project, 'node_modules'));
  const sizes = Array.from({ length: 100 }, (_, index) => `"size${index}"`).join(' | ');
  await writeFile(join(project, 'docs', 'big.ts'), `export interface Big {\n  size: ${sizes};\n}\n`);
  await writeFile(join(project, 'docs', 'index.mdx'), '# Big\n\n<AutoTypeTable path="./big.ts" name="Big" />\n');
  const built = await buildSite(join(project, 'docs'));
  assert.deepEqual(built.warnings, []);
  // TypeScript 7 writes a union of strings in their order as text, and past 160 characters or so, leaves out the middle.
  const shown = /\| `size` \(required\) \| `([^`]*)` \|/.exec(String(built.files.get('index.md')?.data))?.[1];
  const first = ['size0', 'size1', ...Array.from({ length: 10 }, (_, index) => `size1${index}`), 'size2', ...Array.from({ length: 4 }, (_, index) => `size2${index}`)];
  assert.equal(shown, `${first.map((name) => `"${name}"`).join(' \\| ')} \\| ... 82 more ... \\| "size99"`);
});

test('no TypeScript process is left running after the builds', async () => {
  assert.deepEqual(await noChildren(), []);
});
