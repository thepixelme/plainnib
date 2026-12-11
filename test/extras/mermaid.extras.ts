import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, posix } from 'node:path';
import { after, before, test } from 'node:test';
import { buildSite, writeSite, type SiteBuild } from '../../src/build.ts';
import { createDocsMcpHandler } from '../../src/mcp/http.ts';

/*
 * Diagrams with Mermaid itself. The site is in test/extras/sites/mermaid, whose project is
 * test/extras, the nearest folder above it with a package.json, so plainnib finds Mermaid as
 * Node would from there: in test/extras/node_modules, installed by `npm install` in test/extras. The diagrams are drawn in the browser, so these tests check what the build gives the
 * browser: the HTML, and Mermaid's files, without the ELK layout. Run with `npm run test:extras`.
 */

const SITE = new URL('./sites/mermaid/', import.meta.url).pathname;
const MODULES = new URL('./node_modules/', import.meta.url).pathname;
const DIST = join(MODULES, 'mermaid', 'dist');
const CHUNKS = join(DIST, 'chunks', 'mermaid.esm.min');
let site: SiteBuild;
let tmp: string;

before(async () => {
  site = await buildSite(SITE);
  tmp = await mkdtemp(join(tmpdir(), 'plainnib-mermaid-extras-'));
});
after(() => rm(tmp, { recursive: true, force: true }));

const html = (path: string) => String(site.files.get(path)?.data ?? '');
/** What a page shows: its article, from the title to the end. */
const article = (path: string) => /<article>[\s\S]*<\/article>/.exec(html(path))?.[0] ?? '';
const diagramsIn = (path: string) => article(path).match(/<div class="diagram" data-mermaid/g)?.length ?? 0;
/** The site's copies of Mermaid's files, by where the site serves them. */
const copied = () => [...site.files.keys()].filter((path) => path.startsWith('_plainnib/mermaid/')).sort();
const sourceOf = (path: string) => (site.files.get(path) as { source?: string } | undefined)?.source ?? '';

/**
 * The licence of each package whose code is in the files copied, as its package.json gives it,
 * found from their source maps. `@mermaid-js/parser` bundles langium, chevrotain-allstar,
 * path-browserify, vscode-jsonrpc, vscode-languageserver-protocol, -textdocument and -types, and
 * vscode-uri, all MIT. A package not listed fails the test, so a new Mermaid is looked at again.
 */
const LICENCES: Record<string, string> = {
  mermaid: 'MIT',
  '@mermaid-js/parser': 'MIT',
  '@braintree/sanitize-url': 'MIT',
  '@chevrotain/gast': 'Apache-2.0',
  '@chevrotain/regexp-to-ast': 'Apache-2.0',
  '@chevrotain/utils': 'Apache-2.0',
  '@iconify/utils': 'MIT',
  '@upsetjs/venn.js': 'MIT',
  chevrotain: 'Apache-2.0',
  'cose-base': 'MIT',
  cytoscape: 'MIT',
  'cytoscape-cose-bilkent': 'MIT',
  'cytoscape-fcose': 'MIT',
  'd3-array': 'ISC',
  'd3-axis': 'ISC',
  'd3-brush': 'ISC',
  'd3-color': 'ISC',
  'd3-dispatch': 'ISC',
  'd3-ease': 'BSD-3-Clause',
  'd3-format': 'ISC',
  'd3-hierarchy': 'ISC',
  'd3-interpolate': 'ISC',
  'd3-path': 'ISC',
  'd3-sankey': 'BSD-3-Clause',
  'd3-scale': 'ISC',
  'd3-scale-chromatic': 'ISC',
  'd3-selection': 'ISC',
  'd3-shape': 'ISC',
  'd3-time': 'ISC',
  'd3-time-format': 'ISC',
  'd3-timer': 'ISC',
  'd3-transition': 'ISC',
  'd3-zoom': 'ISC',
  'dagre-d3-es': 'MIT',
  dayjs: 'MIT',
  dompurify: '(MPL-2.0 OR Apache-2.0)',
  'es-toolkit': 'MIT',
  fastdom: 'MIT',
  internmap: 'ISC',
  'js-yaml': 'MIT',
  katex: 'MIT',
  // Its package.json names none; its licence file is MIT.
  khroma: 'MIT',
  'layout-base': 'MIT',
  'lodash-es': 'MIT',
  marked: 'MIT',
  roughjs: 'MIT',
  stylis: 'MIT',
  'ts-dedent': 'MIT',
};
const PERMISSIVE = new Set(['MIT', 'ISC', 'BSD-3-Clause', 'Apache-2.0', '(MPL-2.0 OR Apache-2.0)']);

test('mermaid code blocks become diagrams in Markdown and MDX pages, notes, callouts, tabs, included files and translations', () => {
  assert.equal(diagramsIn('diagrams/index.html'), 10);
  assert.equal(diagramsIn('components/index.html'), 4);
  assert.equal(diagramsIn('vi/diagrams/index.html'), 1);
  assert.match(article('diagrams/index.html'), /<div class="callout-content">[^]*?<div class="diagram" data-mermaid[^]*?>pie</);
  assert.match(article('diagrams/index.html'), /<p>Included from a Markdown file:<\/p>\n<div class="diagram" data-mermaid/);
  assert.match(article('components/index.html'), /<div class="callout-content"><p>A diagram in a callout:<\/p>\n?<div class="diagram" data-mermaid/);
  assert.match(article('components/index.html'), /data-value="Diagram"><p class="tab-label">Diagram<\/p><div class="diagram" data-mermaid/);
  assert.match(article('components/index.html'), /<p>Included from an MDX file:<\/p>\n<div class="diagram" data-mermaid/);
  // A title stays on the code block, for the script to show above the diagram.
  assert.match(article('diagrams/index.html'), /<div class="diagram" data-mermaid data-note="[^"]*"><figure class="code-block"><figcaption class="code-title">Build steps<\/figcaption>/);
});

test('without JavaScript a diagram is its highlighted source, and pages without one load nothing for them', () => {
  const page = html('diagrams/index.html');
  assert.match(page, /<div class="diagram" data-mermaid data-note="This diagram couldn&#39;t be drawn, so its source is shown\."><figure class="code-block"><pre class="shiki[^>]*><code><span class="line"><span[^>]*>flowchart<\/span>/);
  assert.match(page, /<link rel="stylesheet" href="\/docs\/_plainnib\/mermaid\.css">/);
  assert.match(page, /<script type="module" src="\/docs\/_plainnib\/mermaid\.js"><\/script>/);
  // The page loads our script, which loads Mermaid when it runs.
  assert.doesNotMatch(page, /mermaid\.esm/);
  for (const path of ['index.html', 'vi/index.html']) assert.doesNotMatch(html(path), /mermaid|class="diagram"/, path);
});

test('a diagram asking for the ELK layout gets a warning naming its file and line, and is marked to be drawn without it', () => {
  const why = "which isn't copied into the site, as it is licensed EPL-2.0 or GPL-3.0, unlike the rest of Mermaid. It is drawn with Mermaid's dagre layout instead.";
  assert.deepEqual(
    site.warnings.filter((warning) => warning.includes('ELK')),
    [
      `diagrams.md:71: the diagram asks for Mermaid's ELK layout (layout: elk), ${why}`,
      `diagrams.md:83: the diagram asks for Mermaid's ELK layout (layout: elk.stress), ${why}`,
    ],
  );
  assert.equal(article('diagrams/index.html').match(/data-default-layout/g)?.length, 2);
});

test("Mermaid's browser build is copied once, without the ELK layout or source maps", async (t) => {
  const chunks = (await readdir(CHUNKS)).filter((name) => name.endsWith('.mjs')).sort();
  const elk: string[] = [];
  for (const name of chunks) if ((await readFile(join(CHUNKS, name), 'latin1')).includes('org.eclipse.elk')) elk.push(name);
  assert.equal(elk.length, 1, 'one chunk holds the ELK layout');
  assert.match(elk[0] ?? '', /^elk-\w+\.mjs$/);

  const expected = [
    '_plainnib/mermaid/LICENSE',
    '_plainnib/mermaid/THIRD_PARTY_NOTICES',
    ...chunks.filter((name) => !elk.includes(name)).map((name) => `_plainnib/mermaid/chunks/mermaid.esm.min/${name}`),
    '_plainnib/mermaid/mermaid.esm.min.mjs',
  ].sort();
  assert.deepEqual(copied(), expected);
  assert.ok(site.files.has('_plainnib/mermaid.js') && site.files.has('_plainnib/mermaid.css'));
  for (const path of copied()) {
    const text = await readFile(sourceOf(path), 'latin1');
    assert.ok(!/org\.eclipse\.elk|Eclipse Public License|GNU General Public License/.test(text), path);
  }

  let bytes = 0;
  for (const path of copied()) bytes += (await stat(sourceOf(path))).size;
  // What a page with a flowchart loads at first: the entry and what it imports, before the parts for each kind of diagram.
  const first = new Set<string>();
  const visit = async (path: string) => {
    if (first.has(path)) return;
    first.add(path);
    for (const [, spec, dynamic] of importsOf(await readFile(sourceOf(path), 'latin1'))) if (!dynamic) await visit(posix.join(posix.dirname(path), spec ?? ''));
  };
  await visit('_plainnib/mermaid/mermaid.esm.min.mjs');
  let firstBytes = 0;
  for (const path of first) firstBytes += (await stat(sourceOf(path))).size;
  t.diagnostic(`Mermaid's files: ${copied().length}, ${(bytes / 1e6).toFixed(2)} MB; the entry and its static imports: ${first.size} files, ${(firstBytes / 1e3).toFixed(0)} KB`);
});

test("a site with diagrams serves Mermaid's LICENSE and THIRD_PARTY_NOTICES as the package has them", async () => {
  for (const name of ['LICENSE', 'THIRD_PARTY_NOTICES']) {
    const served = await readFile(sourceOf(`_plainnib/mermaid/${name}`), 'utf8');
    assert.equal(served, await readFile(join(MODULES, 'mermaid', name), 'utf8'), name);
  }
  assert.match(await readFile(sourceOf('_plainnib/mermaid/LICENSE'), 'utf8'), /^The MIT License \(MIT\)\n\nCopyright \(c\) \d{4}/);
});

/** Each `import … from "./x.mjs"`, `export … from`, `import "./x.mjs"` and `import("./x.mjs")` in minified code, and whether it is dynamic. */
function importsOf(code: string): [string, string | undefined, boolean][] {
  return [...code.matchAll(/\b(from|import)\s*(\()?\s*"(\.\.?\/[^"]+\.mjs)"/g)].map((match) => [match[0], match[3], match[2] === '(']);
}

test('every file the copied files import is copied, but the ELK layout', async () => {
  const files = new Set(copied());
  const missing = new Set<string>();
  for (const path of copied().filter((name) => name.endsWith('.mjs'))) {
    for (const [, spec] of importsOf(await readFile(sourceOf(path), 'latin1'))) {
      const target = posix.join(posix.dirname(path), spec ?? '');
      if (!files.has(target)) missing.add(posix.basename(target));
    }
  }
  assert.equal(missing.size, 1);
  assert.match([...missing][0] ?? '', /^elk-\w+\.mjs$/);
});

test('the copied files hold only code under permissive licences', async () => {
  const found = new Set<string>();
  for (const path of copied().filter((name) => name.endsWith('.mjs'))) {
    const map = JSON.parse(await readFile(`${sourceOf(path)}.map`, 'utf8')) as { sources: string[] };
    for (const source of map.sources) {
      const parts = source.split('/');
      const at = parts.lastIndexOf('node_modules');
      if (at !== -1) found.add(parts[at + 1]?.startsWith('@') ? `${parts[at + 1]}/${parts[at + 2]}` : (parts[at + 1] ?? ''));
      else if (source.includes('/parser/dist/')) found.add('@mermaid-js/parser');
      else if (/^(\.\.\/)+src\//.test(source)) found.add('mermaid');
      else assert.fail(`${path} holds ${source}, from no known package`);
    }
  }
  const unknown = [...found].filter((name) => !(name in LICENCES));
  assert.deepEqual(unknown, [], 'packages not looked at yet');
  for (const name of found) assert.ok(PERMISSIVE.has(LICENCES[name] ?? ''), `${name}: ${LICENCES[name]}`);
  // The licences listed are the packages' own, where they are installed.
  for (const name of found) {
    const manifest = await readFile(join(MODULES, name, 'package.json'), 'utf8').then((text) => JSON.parse(text) as { license?: string }, () => undefined);
    if (manifest?.license) assert.equal(manifest.license, LICENCES[name], name);
  }
});

test('the Markdown copies, llms-full.txt, search and the MCP server keep the source as written', async () => {
  const copy = html('diagrams.md');
  for (const written of ['```mermaid\nflowchart LR\n  A[Write Markdown] --> B{Build}', '```mermaid\n---\nconfig:\n  layout: elk\n---\nflowchart LR', '> ```mermaid\n> pie title Pages', 'Included from a Markdown file:\n\n```mermaid\nflowchart LR\n  Include --> Diagram\n```']) {
    assert.ok(copy.includes(written), written);
  }
  assert.ok(html('components.md').includes('```mermaid\nstateDiagram-v2\n  [*] --> Included\n```'));
  assert.ok(html('llms-full.txt').includes('```mermaid\nsequenceDiagram\n  participant Reader'));
  assert.ok(html('_plainnib/search.json').includes('sequenceDiagram participant Reader participant Site'));

  const dist = join(tmp, 'dist');
  await writeSite(site, dist);
  const handler = createDocsMcpHandler({ site: dist });
  try {
    const response = await handler.fetch(
      new Request('http://localhost/mcp', {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'read_page', arguments: { url: 'diagrams' } } }),
      }),
    );
    const body = await response.text();
    const json = body.startsWith('{') ? body : (/^data: (.*)$/m.exec(body)?.[1] ?? 'null');
    const text = (JSON.parse(json) as { result?: { content: { text: string }[] } }).result?.content[0]?.text ?? '';
    assert.ok(text.includes('```mermaid\nclassDiagram\n  class Page {'), text);
  } finally {
    await handler.close();
  }
});
