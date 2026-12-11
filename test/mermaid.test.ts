import assert from 'node:assert/strict';
import { mkdir, mkdtemp, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { buildSite } from '../src/build.ts';
import { loadConfig } from '../src/config.ts';
import { findExtra, MERMAID } from '../src/extras.ts';
import { elkRequest, loadMermaid } from '../src/markdown/mermaid.ts';
import { within } from './time.ts';

/*
 * Diagrams without Mermaid: the setting, finding the package and the messages when it can't be
 * used, the HTML a diagram becomes, the files copied, and the ELK layout left out, with a stand-in
 * for Mermaid's browser build. The tests with Mermaid itself are in test/extras/, run by
 * `npm run test:extras`; drawing happens in the browser, by assets/mermaid.js.
 */

let scratch: string;
before(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'plainnib-mermaid-'));
});
after(() => rm(scratch, { recursive: true, force: true }));

let count = 0;
/** A new folder holding these files. */
async function folder(files: Record<string, string>): Promise<string> {
  const dir = join(scratch, `site-${++count}`);
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), content);
  }
  return dir;
}

const NEED = { feature: 'Diagrams', setting: '"mermaid": true' };

/**
 * A package laid out as Mermaid's is: its browser build's entry, its chunks, one of them ELK's, and
 * source maps. The site's folder is its project, with a package.json, so the package is found there.
 */
const FAKE_MERMAID = {
  'package.json': '{"private": true}',
  'node_modules/mermaid/package.json': JSON.stringify({ name: 'mermaid', version: '12.4.1', exports: { '.': { import: './dist/mermaid.core.mjs' } } }),
  'node_modules/mermaid/LICENSE': 'The MIT License (MIT)\n',
  'node_modules/mermaid/THIRD_PARTY_NOTICES': 'Notices\n',
  'node_modules/mermaid/README.md': '# mermaid\n',
  'node_modules/mermaid/dist/mermaid.core.mjs': 'export default {};\n',
  'node_modules/mermaid/dist/mermaid.esm.min.mjs': 'import "./chunks/mermaid.esm.min/chunk-A.mjs";\n',
  'node_modules/mermaid/dist/mermaid.esm.min.mjs.map': '{}',
  'node_modules/mermaid/dist/chunks/mermaid.esm.min/chunk-A.mjs': 'export const a = () => import("./elk-X.mjs");\n',
  'node_modules/mermaid/dist/chunks/mermaid.esm.min/chunk-A.mjs.map': '{}',
  'node_modules/mermaid/dist/chunks/mermaid.esm.min/flowDiagram-B.mjs': 'export const b = 1;\n',
  'node_modules/mermaid/dist/chunks/mermaid.esm.min/elk-X.mjs': 'export const elk = "org.eclipse.elk.alg.layered";\n',
  'node_modules/mermaid/dist/chunks/mermaid.core/chunk-C.mjs': 'export const c = 1;\n',
};

/** The files a site with diagrams gets, from the stand-in. */
const COPIED = [
  '_plainnib/mermaid.css',
  '_plainnib/mermaid.js',
  '_plainnib/mermaid/LICENSE',
  '_plainnib/mermaid/THIRD_PARTY_NOTICES',
  '_plainnib/mermaid/chunks/mermaid.esm.min/chunk-A.mjs',
  '_plainnib/mermaid/chunks/mermaid.esm.min/flowDiagram-B.mjs',
  '_plainnib/mermaid/mermaid.esm.min.mjs',
];

/** The site's files under `_plainnib/mermaid`, or our script and stylesheet. */
function diagramFiles(files: Map<string, unknown>): string[] {
  return [...files.keys()].filter((path) => path.startsWith('_plainnib/mermaid')).sort();
}

const NOTE = 'data-note="This diagram couldn&#39;t be drawn, so its source is shown."';
const LINKS = /<link rel="stylesheet" href="\/_plainnib\/mermaid\.css">[^]*<script type="module" src="\/_plainnib\/mermaid\.js"><\/script>/;

// ---- The setting and the package -----------------------------------------------------------------

test('"mermaid" is off by default, and takes only true or false', async () => {
  assert.equal((await loadConfig(await folder({ 'plainnib.json': '{}' }))).mermaid, false);
  assert.equal((await loadConfig(await folder({ 'plainnib.json': '{"mermaid": true}' }))).mermaid, true);
  await assert.rejects(loadConfig(await folder({ 'plainnib.json': '{"mermaid": "yes"}' })), {
    message: 'plainnib.json: "mermaid" must be true or false.',
  });
});

test('a missing package stops the build with a message naming the feature, the setting and the command', async () => {
  const dir = await folder({ 'plainnib.json': '{"mermaid": true}', 'index.md': '# Home\n\n```mermaid\nflowchart LR\n  A --> B\n```\n' });
  const message =
    `Diagrams needs the package mermaid 12.0.0 or a newer 12.x, because plainnib.json has "mermaid": true, but it isn't installed: ` +
    `no folder from ${dir} up has a package.json, so it was looked for only beside plainnib. To install it, the site needs a package.json, ` +
    `which lists the packages it uses: for example, run this in ${dirname(dir)}, the folder above the content folder: npm init -y && npm i -D mermaid@^12.4.1`;
  assert.throws(() => findExtra(MERMAID, { ...NEED, folder: dir }), { message });
  await assert.rejects(buildSite(dir), { message });
});

test('a package too old stops the build with what was found and where', async () => {
  const dir = await folder({
    'package.json': '{}',
    'plainnib.json': '{"mermaid": true}',
    'node_modules/mermaid/package.json': '{"name": "mermaid", "version": "11.12.0", "main": "dist/mermaid.core.mjs"}',
  });
  await assert.rejects(buildSite(dir), {
    message: `Diagrams needs the package mermaid 12.0.0 or a newer 12.x, because plainnib.json has "mermaid": true, but the one found is 11.12.0, in ${join(dir, 'node_modules', 'mermaid')}. To update it, run this in ${dir}: npm i -D mermaid@^12.4.1`,
  });
});

test('a package without its browser build stops the build and says so', async () => {
  const dir = await folder({
    'package.json': '{}',
    'plainnib.json': '{"mermaid": true}',
    'node_modules/mermaid/package.json': FAKE_MERMAID['node_modules/mermaid/package.json'],
    'node_modules/mermaid/dist/mermaid.core.mjs': 'export default {};\n',
  });
  const at = join(dir, 'node_modules', 'mermaid');
  await assert.rejects(loadMermaid(dir), {
    message: `mermaid 12.4.1 in ${at} lacks dist/mermaid.esm.min.mjs or dist/chunks/mermaid.esm.min/, its browser build, which pages with diagrams load. Install it again, or another version.`,
  });
});

test("a site that doesn't turn diagrams on never looks for Mermaid, and its mermaid code stays code", async () => {
  const dir = await folder({
    'plainnib.json': '{}',
    'index.md': '# Home\n\n```mermaid\n---\nconfig:\n  layout: elk\n---\nflowchart LR\n  A --> B\n```\n',
    // Too old, so a build that looked would stop.
    'node_modules/mermaid/package.json': '{"name": "mermaid", "version": "0.0.1"}',
  });
  const site = await buildSite(dir);
  const html = String(site.files.get('index.html')?.data);
  assert.match(html, /<figure class="code-block"><pre class="shiki/);
  assert.doesNotMatch(html, /class="diagram"|data-mermaid|mermaid\.(js|css)/);
  assert.deepEqual(diagramFiles(site.files), []);
  assert.deepEqual(site.warnings, [], 'no ELK warning without diagrams');
});

// ---- A build with a stand-in for Mermaid ------------------------------------------------------------

test('with "mermaid": true, mermaid code blocks become diagrams that show their code until drawn', async () => {
  const dir = await folder({
    ...FAKE_MERMAID,
    'plainnib.json': JSON.stringify({
      mermaid: true,
      i18n: {
        defaultLanguage: 'en',
        languages: ['en', 'vi'],
        text: { vi: { 'diagram.failed': 'Không vẽ được sơ đồ này, nên mã nguồn của nó được hiển thị.' } },
      },
    }),
    'index.md': '# Home\n\nNo diagrams here.\n\n```js\nconst mermaid = 1;\n```\n',
    'guide.md': [
      '# Guide',
      '',
      'A flowchart:',
      '',
      '```mermaid',
      'flowchart LR',
      '  Start --> Done',
      '```',
      '',
      '```Mermaid title="Steps"',
      'sequenceDiagram',
      '  Reader->>Site: opens',
      '```',
      '',
      '> [!NOTE]',
      '> ```mermaid',
      '> pie title Pages',
      '>   "Guides" : 3',
      '> ```',
      '',
      '<include>./_parts/part.md</include>',
      '',
      '```mmd',
      'graph TD',
      '```',
    ].join('\n'),
    '_parts/part.md': 'Included:\n\n```mermaid\nstateDiagram-v2\n  [*] --> Included\n```\n',
    'more.mdx': [
      '# More',
      '',
      '<Callout>',
      '```mermaid',
      'flowchart TD',
      '  Callout --> Diagram',
      '```',
      '</Callout>',
      '',
      '<Tabs items={["One", "Two"]}>',
      '<Tab value="One">',
      '',
      'Text.',
      '',
      '</Tab>',
      '<Tab value="Two">',
      '',
      '```mermaid',
      'classDiagram',
      '  class InTab',
      '```',
      '',
      '</Tab>',
      '</Tabs>',
      '',
    ].join('\n'),
    '[framework]/_meta.json': '{"staticParams": [{"framework": "next"}, {"framework": "astro"}]}',
    '[framework]/setup.mdx': [
      '---',
      'title: Setup for {props.framework}',
      '---',
      '',
      'Set up {props.framework}.',
      '',
      "<show when={props.framework === 'next'}>",
      '```mermaid',
      'flowchart LR',
      '  Next --> Shown',
      '```',
      '</show>',
      '',
    ].join('\n'),
    'guide.vi.md': '# Hướng dẫn\n\n```mermaid\nflowchart LR\n  Viết --> Xong\n```\n',
  });
  const site = await buildSite(dir);
  assert.deepEqual(site.warnings.filter((warning) => /mermaid|diagram|ELK/i.test(warning)), []);

  // A diagram is its highlighted code block inside the wrapper the script finds, with the note in the page's language.
  const guide = String(site.files.get('guide/index.html')?.data);
  assert.match(guide, new RegExp(`<p>A flowchart:</p>\\n<div class="diagram" data-mermaid ${NOTE}><figure class="code-block"><pre class="shiki[^>]*><code><span class="line"><span[^>]*>flowchart</span>`));
  assert.match(guide, /Start <\/span>[^]*?Done<\/span><\/span><\/code><\/pre><button type="button" class="code-copy"[^]*?<\/button><\/figure><\/div>/);
  // Its language is read as any other, in any case; a title stays on the code block.
  assert.match(guide, new RegExp(`<div class="diagram" data-mermaid ${NOTE}><figure class="code-block"><figcaption class="code-title">Steps</figcaption>`));
  // In a note, and from an included file.
  assert.match(guide, new RegExp(`<div class="callout-content">[^]*?<div class="diagram" data-mermaid ${NOTE}>[^]*?pie`));
  assert.match(guide, new RegExp(`<p>Included:</p>\\n<div class="diagram" data-mermaid ${NOTE}>[^]*?stateDiagram-v2`));
  // Only `mermaid` code is a diagram: `mmd` is highlighted as Mermaid, but stays code.
  assert.equal(guide.match(/class="diagram"/g)?.length, 4);
  assert.match(guide, /<\/div>\n<figure class="code-block"><pre class="shiki[^>]*><code><span class="line"><span[^>]*>graph<\/span><span[^>]*> TD<\/span>/);
  // The page loads our stylesheet and script, and not Mermaid itself, which the script loads.
  assert.match(guide, LINKS);
  assert.doesNotMatch(guide, /mermaid\.esm/);

  const more = String(site.files.get('more/index.html')?.data);
  assert.match(more, new RegExp(`<div class="callout-content"><div class="diagram" data-mermaid ${NOTE}>`));
  assert.match(more, new RegExp(`<div class="tab-panel"[^>]*data-value="Two"><p class="tab-label">Two</p><div class="diagram" data-mermaid ${NOTE}>[^]*?classDiagram`));
  assert.match(more, LINKS);

  // In `<show>`: the page made for "next" has the diagram and loads the script; the one for "astro" has neither.
  const next = [...site.files.keys()].find((path) => /next\/setup\/index\.html$/.test(path));
  const astro = [...site.files.keys()].find((path) => /astro\/setup\/index\.html$/.test(path));
  assert.ok(next && astro, 'both variants are built');
  assert.match(String(site.files.get(next)?.data), new RegExp(`<div class="diagram" data-mermaid ${NOTE}>[^]*?Next`));
  assert.match(String(site.files.get(next)?.data), LINKS);
  assert.doesNotMatch(String(site.files.get(astro)?.data), /class="diagram"|mermaid\.(js|css)/);

  // A translated page has its own note.
  const vi = String(site.files.get('vi/guide/index.html')?.data);
  assert.match(vi, /<div class="diagram" data-mermaid data-note="Không vẽ được sơ đồ này, nên mã nguồn của nó được hiển thị\.">/);
  assert.match(vi, /<link rel="stylesheet" href="\/_plainnib\/mermaid\.css">/);

  // Pages without diagrams load nothing for them.
  const home = String(site.files.get('index.html')?.data);
  assert.doesNotMatch(home, /mermaid\.(js|css)|class="diagram"/);

  // Mermaid's browser build is copied once, without the ELK chunk, source maps or the bundlers' build.
  assert.deepEqual(diagramFiles(site.files), COPIED);
  assert.equal(
    (site.files.get('_plainnib/mermaid/mermaid.esm.min.mjs') as { source?: string })?.source,
    await realpath(join(dir, 'node_modules', 'mermaid', 'dist', 'mermaid.esm.min.mjs')),
  );
  // The project's package.json, at the top of the content folder, isn't a file of the site.
  assert.equal(site.files.has('package.json'), false);

  // The copies, llms-full.txt and search keep the source as written.
  assert.match(String(site.files.get('guide.md')?.data), /A flowchart:\n\n```mermaid\nflowchart LR\n {2}Start --> Done\n```\n\n\*\*Steps\*\*\n\n```Mermaid\nsequenceDiagram/);
  assert.match(String(site.files.get('more.md')?.data), /```mermaid\nclassDiagram\n {2}class InTab\n```/);
  assert.match(String(site.files.get('llms-full.txt')?.data), /```mermaid\nflowchart LR\n {2}Start --> Done\n```/);
  const search = String(site.files.get('_plainnib/search.json')?.data);
  assert.match(search, /"text":"A flowchart: flowchart LR Start --> Done /);
  assert.match(search, /class InTab/);
});

test('a site with diagrams turned on but no diagram writes none of their files', async () => {
  const dir = await folder({ ...FAKE_MERMAID, 'plainnib.json': '{"mermaid": true}', 'index.md': '# Home\n\n```js\nlet x;\n```\n' });
  const site = await buildSite(dir);
  assert.deepEqual(diagramFiles(site.files), []);
  assert.doesNotMatch(String(site.files.get('index.html')?.data), /mermaid/);
});

// ---- The ELK layout -------------------------------------------------------------------------------

test('a diagram asking for the ELK layout is named in a warning, with its line, and marked to be drawn without it', async () => {
  const dir = await folder({
    ...FAKE_MERMAID,
    'plainnib.json': '{"mermaid": true}',
    'index.md': [
      '# Home',
      '',
      '```mermaid',
      '---',
      'config:',
      '  layout: elk',
      '---',
      'flowchart LR',
      '  A --> B',
      '```',
      '',
      '```mermaid',
      '%%{init: {"flowchart": {"layout": "elk.stress"}}}%%',
      'flowchart LR',
      '  C --> D',
      '```',
      '',
      '```mermaid',
      'flowchart-elk TD',
      '  E --> F',
      '```',
      '',
      '```mermaid',
      '---',
      'config:',
      '  layout: dagre',
      '---',
      'flowchart LR',
      '  G --> H',
      '```',
      '',
    ].join('\n'),
    'inc.mdx': '# Included\n\n<include>./_parts/elk.md</include>\n',
    '_parts/elk.md': 'Text.\n\n```mermaid\n%%{ init: { \'layout\': \'elk\' } }%%\nstateDiagram-v2\n  [*] --> X\n```\n',
  });
  const site = await buildSite(dir);
  const why = "which isn't copied into the site, as it is licensed EPL-2.0 or GPL-3.0, unlike the rest of Mermaid. It is drawn with Mermaid's dagre layout instead.";
  assert.deepEqual(site.warnings, [
    `index.md:3: the diagram asks for Mermaid's ELK layout (layout: elk), ${why}`,
    `index.md:12: the diagram asks for Mermaid's ELK layout (layout: elk.stress), ${why}`,
    `index.md:18: the diagram asks for Mermaid's ELK layout (flowchart-elk), ${why}`,
    `_parts/elk.md:3: the diagram asks for Mermaid's ELK layout (layout: elk), ${why}`,
  ]);
  const html = String(site.files.get('index.html')?.data);
  assert.deepEqual(
    [...html.matchAll(/<div class="diagram"[^>]*>/g)].map((match) => match[0].includes(' data-default-layout ')),
    [true, true, true, false],
  );
  assert.match(String(site.files.get('inc/index.html')?.data), /<div class="diagram" data-mermaid data-default-layout data-note=/);
  // The source is kept as written.
  assert.match(String(site.files.get('index.md')?.data), /```mermaid\n---\nconfig:\n {2}layout: elk\n---\nflowchart LR/);
});

// ---- Mermaid's files ------------------------------------------------------------------------------

/** A site with a diagram and the stand-in for Mermaid, and the stand-in's folder. */
async function diagramSite(): Promise<{ dir: string; mermaid: string }> {
  const dir = await folder({ ...FAKE_MERMAID, 'plainnib.json': '{"mermaid": true}', 'index.md': '# Home\n\n```mermaid\nflowchart LR\n  A --> B\n```\n' });
  return { dir, mermaid: join(dir, 'node_modules', 'mermaid') };
}

const sourceOf = (files: Map<string, unknown>, path: string) => (files.get(path) as { source?: string } | undefined)?.source;

test("Mermaid's files are copied only from inside its own folder: a link out of it, or to nothing, stops the build", async () => {
  const secret = await realpath(join(await folder({ 'secret.env': 'TOKEN=1\n' }), 'secret.env'));
  const outside = (mermaid: string, name: string, target: string) =>
    `mermaid 12.4.1 in ${mermaid}: ${name} is a link to ${target}, outside the package's folder, so it isn't copied into the site. Install mermaid again.`;
  // A new chunk, the entry or the licence, as a link to a file elsewhere.
  for (const name of ['dist/chunks/mermaid.esm.min/chunk-SECRET.mjs', 'dist/mermaid.esm.min.mjs', 'LICENSE']) {
    const { dir, mermaid } = await diagramSite();
    await rm(join(mermaid, name), { force: true });
    await symlink(secret, join(mermaid, name));
    await assert.rejects(buildSite(dir), { message: outside(mermaid, name, secret) });
  }
  // The folder of chunks, as a link to a folder elsewhere.
  const elsewhere = await realpath(await folder({ 'chunk-X.mjs': 'export {};\n' }));
  const linked = await diagramSite();
  await rm(join(linked.mermaid, 'dist', 'chunks', 'mermaid.esm.min'), { recursive: true });
  await symlink(elsewhere, join(linked.mermaid, 'dist', 'chunks', 'mermaid.esm.min'));
  await assert.rejects(buildSite(linked.dir), { message: outside(linked.mermaid, 'dist/chunks/mermaid.esm.min/chunk-X.mjs', join(elsewhere, 'chunk-X.mjs')) });
  // A link to nothing.
  const dangling = await diagramSite();
  await rm(join(dangling.mermaid, 'THIRD_PARTY_NOTICES'));
  await symlink(join(dangling.dir, 'gone'), join(dangling.mermaid, 'THIRD_PARTY_NOTICES'));
  await assert.rejects(buildSite(dangling.dir), {
    message: `mermaid 12.4.1 in ${dangling.mermaid}: THIRD_PARTY_NOTICES is a link to a file that isn't there, so it can't be copied into the site. Install mermaid again.`,
  });
  // A link to another of the package's own files is copied from that file.
  const own = await diagramSite();
  await rm(join(own.mermaid, 'LICENSE'));
  await symlink('README.md', join(own.mermaid, 'LICENSE'));
  const ownSite = await buildSite(own.dir);
  assert.equal(sourceOf(ownSite.files, '_plainnib/mermaid/LICENSE'), await realpath(join(own.mermaid, 'README.md')));
  // A package that is itself a link, as pnpm installs one, is copied from where it is.
  const pnpm = await diagramSite();
  const store = join(await realpath(await folder({ 'store/mermaid@12.4.1/README.md': '' })), 'store', 'mermaid@12.4.1', 'mermaid');
  await rename(pnpm.mermaid, store);
  await symlink(store, pnpm.mermaid);
  const pnpmSite = await buildSite(pnpm.dir);
  assert.deepEqual(diagramFiles(pnpmSite.files), COPIED);
  assert.equal(sourceOf(pnpmSite.files, '_plainnib/mermaid/mermaid.esm.min.mjs'), join(store, 'dist', 'mermaid.esm.min.mjs'));
});

// ---- Reading a diagram ----------------------------------------------------------------------------

test('a diagram is read for the ELK layout in time that grows with its size, not its square', () => {
  const size = 1024 * 1024;
  const cases: [string, string][] = [
    // Before, 400 KB of this took seconds.
    ['settings that never close, one to a line', '%%{\n'.repeat(size / 4)],
    ['settings that never close, on one line', '%%{'.repeat(size / 3)],
    ['frontmatter that never closes', `---\n${'a: b\n'.repeat(size / 5)}`],
    ['a setting full of layouts without a value', `%%{${'layout '.repeat(size / 7)}}%%`],
    ['comments', '%% x\n'.repeat(size / 5)],
  ];
  for (const [label, code] of cases) {
    const started = performance.now();
    elkRequest(code);
    const ms = performance.now() - started;
    assert.ok(ms < within(200), `${label} took ${Math.round(ms)} ms`);
  }
  // Settings that close after many that don't are still read, and so are settings side by side.
  assert.equal(elkRequest(`${'%%{ '.repeat(1000)}init: {"layout": "elk"}}%%\nflowchart LR`), 'layout: elk');
  assert.equal(elkRequest('%%{init: {}}%%%%{init: {"layout": "elk"}}%%\nflowchart LR'), 'layout: elk');
  assert.equal(elkRequest('%%{init: {"layout": "elk"}\nflowchart LR'), undefined);
});

test('the ELK layout is found where Mermaid reads a layout, and nowhere else', () => {
  assert.equal(elkRequest('---\nconfig:\n  layout: elk\n---\nflowchart LR\n  A --> B'), 'layout: elk');
  assert.equal(elkRequest('---\ntitle: T\nconfig:\n  flowchart:\n    layout: elk.mrtree\n---\nflowchart LR'), 'layout: elk.mrtree');
  assert.equal(elkRequest('  ---  \r\nconfig:\r\n  layout: "elk"\r\n---\r\nflowchart LR'), 'layout: elk');
  assert.equal(elkRequest('%%{init: {"layout": "elk"}}%%\nflowchart LR'), 'layout: elk');
  assert.equal(elkRequest("%%{ initialize: { 'state': { 'layout': 'elk.force' } } }%%\nstateDiagram-v2"), 'layout: elk.force');
  assert.equal(elkRequest('flowchart-elk TD\n  A --> B'), 'flowchart-elk');
  assert.equal(elkRequest('%% a comment\n\n  flowchart-elk LR\n  A --> B'), 'flowchart-elk');
  // Other layouts, and words in the diagram itself, are not asks.
  assert.equal(elkRequest('---\nconfig:\n  layout: dagre\n---\nflowchart LR'), undefined);
  assert.equal(elkRequest('---\nconfig:\n  layout: elkhorn\n---\nflowchart LR'), undefined);
  assert.equal(elkRequest('flowchart LR\n  A[layout: elk] --> B'), undefined);
  assert.equal(elkRequest('flowchart LR\n  flowchart-elk --> B'), undefined);
  assert.equal(elkRequest('sequenceDiagram\n  A->>B: --- layout: elk ---'), undefined);
});
