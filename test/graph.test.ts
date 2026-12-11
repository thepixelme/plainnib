// A graph of the pages: `<GraphView />` draws a dot for each page and a line for each link between two.

import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildSite, type SiteBuild } from '../src/build.ts';
import { layoutGraph } from '../src/graph/layout.ts';
import { graphHtml, graphOf, type GraphPage } from '../src/graph/view.ts';
import { MarkdownRenderer } from '../src/markdown/render.ts';
import { within } from './time.ts';

const FIXTURE = fileURLToPath(new URL('./fixtures/graph', import.meta.url));
const CONFIG = '{ "title": "T", "url": "https://example.com/" }';

let scratch: string;
let fixture: SiteBuild;
// One renderer for every build, so code highlighting starts once.
const renderer = new MarkdownRenderer();

before(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'plainnib-graph-'));
  fixture = await buildSite(FIXTURE, { renderer });
});
after(async () => {
  await renderer.dispose();
  await rm(scratch, { recursive: true, force: true });
});

/** Writes a content folder from a list of files. */
async function site(files: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(join(scratch, 'site-'));
  for (const [path, data] of Object.entries({ 'plainnib.json': CONFIG, ...files })) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), data);
  }
  return dir;
}

const build = async (files: Record<string, string>) => buildSite(await site(files), { renderer });
const fileOf = (built: SiteBuild, path: string) => {
  const data = built.files.get(path)?.data;
  assert.ok(data !== undefined, `${path} was not built`);
  return String(data);
};
/** The stylesheets and scripts a page loads, in order. */
const loads = (built: SiteBuild, path: string) =>
  [...fileOf(built, path).matchAll(/<link rel="stylesheet" href="([^"]+)">|<script type="module" src="([^"]+)">/g)].map((match) => match[1] ?? match[2]);
/** A page's graph drawing. */
const drawingOf = (built: SiteBuild, path: string) => /<svg class="graph-drawing"[^]*?<\/svg>/.exec(fileOf(built, path))?.[0] ?? '';
/** The addresses of a drawing's dots, in order. */
const dotsOf = (svg: string) => [...svg.matchAll(/<a(?: class="graph-quiet")? href="([^"]*)" aria-label=/g)].map((match) => match[1]);
/** A place in the drawing, as a dot's middle: `x y`, to tenths. */
const placeAt = (x: number, y: number) => `${Math.round(x * 10) / 10} ${Math.round(y * 10) / 10}`;
/**
 * A drawing's lines, each as the addresses of the two pages it joins, sorted. Each line is a path:
 * a move to the middle of one dot and a step to the middle of another.
 */
const linesOf = (svg: string) => {
  const dots = new Map([...svg.matchAll(/<a(?: class="graph-quiet")? href="([^"]*)"[^]*?<circle cx="([-\d.]+)" cy="([-\d.]+)"/g)].map((match) => [placeAt(Number(match[2]), Number(match[3])), match[1]]));
  const group = /<g class="graph-lines" aria-hidden="true">((?:<path d="[^"]*"\/>)*)<\/g>/.exec(svg);
  assert.ok(group, 'the lines are paths, and nothing else');
  const steps = [...(group[1] ?? '').matchAll(/<path d="M(-?[\d.]+) ?(-?[\d.]+)l(-?[\d.]+) ?(-?[\d.]+)"\/>/g)];
  assert.equal(steps.map((step) => step[0]).join(''), group[1], 'each line is a move and a step');
  return steps
    .map((step) => {
      const [x, y, dx, dy] = step.slice(1).map(Number) as [number, number, number, number];
      return [dots.get(placeAt(x, y)), dots.get(placeAt(x + dx, y + dy))].sort().join(' – ');
    })
    .sort();
};

test('the fixture builds with no warnings, so --strict passes, and loads the graph files only on pages with a graph', () => {
  assert.deepEqual(fixture.warnings, []);
  assert.ok(fixture.files.has('_plainnib/graph.css'));
  assert.ok(fixture.files.has('_plainnib/graph.js'));
  for (const path of ['index.html', 'vi/index.html', 'reference/index.html', 'vi/reference/index.html']) {
    const loaded = loads(fixture, path);
    assert.ok(loaded.includes('/_plainnib/graph.css') && loaded.includes('/_plainnib/graph.js'), path);
  }
  for (const path of ['guides/install/index.html', 'about/index.html', 'vi/guides/install/index.html']) {
    assert.ok(!loads(fixture, path).some((file) => file?.includes('graph')), path);
    assert.doesNotMatch(fileOf(fixture, path), /graph-drawing/);
  }
});

test('a graph draws every page in its language, and a section\'s graph only that section', () => {
  const english = ['/', '/about/', '/guides/deploy/', '/guides/install/', '/guides/setup/', '/reference/', '/reference/settings/'];
  assert.deepEqual(dotsOf(drawingOf(fixture, 'index.html')), english);
  // The Vietnamese pages, two translations and copies of the rest, in their sidebar's order, where "Cài đặt" comes before "Deploy".
  assert.deepEqual(dotsOf(drawingOf(fixture, 'vi/index.html')), ['/', '/about/', '/guides/install/', '/guides/deploy/', '/guides/setup/', '/reference/', '/reference/settings/'].map((href) => `/vi${href}`));
  assert.deepEqual(dotsOf(drawingOf(fixture, 'reference/index.html')), ['/guides/deploy/', '/guides/install/', '/guides/setup/']);
  assert.match(drawingOf(fixture, 'reference/index.html'), /height="300"/);
  // In the Vietnamese graph, Install links only to Set up, as its translation does.
  assert.deepEqual(linesOf(drawingOf(fixture, 'vi/index.html')), [
    '/vi/ – /vi/guides/install/',
    '/vi/guides/deploy/ – /vi/guides/setup/',
    '/vi/guides/deploy/ – /vi/reference/settings/',
    '/vi/guides/install/ – /vi/guides/setup/',
    '/vi/guides/install/ – /vi/reference/settings/',
    '/vi/guides/setup/ – /vi/reference/settings/',
  ]);
  // Its words are the page's language's.
  assert.match(fileOf(fixture, 'vi/index.html'), /aria-label="Biểu đồ các trang và các liên kết giữa chúng"[^]*<summary>Các trang và liên kết của chúng<\/summary>/);
  assert.match(fileOf(fixture, 'index.html'), /aria-label="A graph of the pages and the links between them"[^]*<summary>Pages and their links<\/summary>/);
});

test('links of every kind make lines: Markdown, a card, <a href>, an included file and a site\'s own component', () => {
  assert.deepEqual(linesOf(drawingOf(fixture, 'index.html')), [
    // Home's Markdown link.
    '/ – /guides/install/',
    // Deploy's included file.
    '/guides/deploy/ – /reference/settings/',
    // Set up's card.
    '/guides/deploy/ – /guides/setup/',
    // Install's <a href>.
    '/guides/install/ – /reference/',
    // Settings' Markdown link back to Install.
    '/guides/install/ – /reference/settings/',
    // Install's Markdown link.
    '/guides/install/ – /guides/setup/',
    // Set up's own component.
    '/guides/setup/ – /reference/settings/',
  ].sort());
  // Install's links to itself and to another site make no line, and About, which no page links to, has none.
  assert.ok(!linesOf(drawingOf(fixture, 'index.html')).some((line) => line.includes('/about/') || line.includes('example.org')));
});

test('every dot links to its page, says its title and description, and the page showing the graph is marked', () => {
  const svg = drawingOf(fixture, 'index.html');
  const dots = [...svg.matchAll(/<a(?: class="graph-quiet")? href[^]*?<\/a>/g)].map((match) => match[0]);
  assert.equal(dots.length, 7);
  assert.equal((svg.match(/<circle /g) ?? []).length, 7);
  for (const dot of dots) assert.match(dot, /^<a(?: class="graph-quiet")? href="\/[^"]*" aria-label="[^"]+"/);
  assert.match(svg, /<a href="\/guides\/install\/" aria-label="Install"><title>Install\nGet it onto your computer\.<\/title><circle [^>]+\/><text [^>]+>Install<\/text><\/a>/);
  assert.match(svg, /<a href="\/" aria-label="Home" aria-current="page">/);
  assert.equal((svg.match(/aria-current/g) ?? []).length, 1);
  assert.match(svg, /^<svg class="graph-drawing" viewBox="[-\d]+ [-\d]+ \d+ \d+" width="100%" height="400" role="group" aria-label="[^"]+"/);
});

test('the list of pages and their links is in the page and its Markdown copy, closed, and not searched', () => {
  const html = fileOf(fixture, 'index.html');
  assert.match(html, /<details class="graph-list" id="plainnib-graph-1"><summary>Pages and their links<\/summary><ul><li><a href="\/">Home<\/a><ul><li><a href="\/guides\/install\/">Install<\/a><\/li><\/ul><\/li><li><a href="\/about\/">About<\/a><\/li>/);
  const markdown = fileOf(fixture, 'index.md');
  assert.ok(
    markdown.includes(
      '**Pages and their links**\n\n- [Home](https://example.com/index.md)\n  - [Install](https://example.com/guides/install.md)\n- [About](https://example.com/about.md)\n- [Deploy](https://example.com/guides/deploy.md)\n  - [Settings](https://example.com/reference/settings.md)\n',
    ),
    markdown,
  );
  assert.doesNotMatch(markdown, /plainnib-graph|GraphView/);
  assert.match(fileOf(fixture, 'llms-full.txt'), /\*\*Pages and their links\*\*/);
  // A copy's list links to its original's Markdown copy, as a copy has none of its own.
  assert.match(fileOf(fixture, 'vi.md'), /- \[Deploy\]\(https:\/\/example\.com\/guides\/deploy\.md\)/);
  for (const path of ['_plainnib/search.json', '_plainnib/search.vi.json']) {
    assert.doesNotMatch(fileOf(fixture, path), /Pages and their links|Các trang và liên kết|Skip the graph|Bỏ qua biểu đồ|plainnib-graph|graph-/, path);
  }
  // The pages are listed in the sidebar's order, though pages with a graph are finished last.
  const pages = JSON.parse(fileOf(fixture, '_plainnib/pages.json')) as { pages: { path: string }[] };
  assert.deepEqual(
    pages.pages.map((page) => page.path),
    ['', 'about', 'guides/deploy', 'guides/install', 'guides/setup', 'reference', 'reference/settings', 'vi', 'vi/guides/install'],
  );
});

test('a link before each drawing goes past it, to its list, in the page\'s language, and two graphs on a page have lists of their own', async () => {
  assert.match(fileOf(fixture, 'index.html'), /<div class="graph" data-graph><a class="graph-skip" href="#plainnib-graph-1">Skip the graph<\/a><svg class="graph-drawing"[^]*<\/svg><details class="graph-list" id="plainnib-graph-1">/);
  assert.match(fileOf(fixture, 'vi/index.html'), /<a class="graph-skip" href="#plainnib-graph-1">Bỏ qua biểu đồ<\/a><svg/);
  const built = await build({
    'index.mdx': '---\ntitle: Home\n---\n\n<GraphView />\n\nThe guides:\n\n<GraphView section="guides" />\n',
    'guides/a.md': '---\ntitle: A\n---\n\nSee [b](b.md).\n',
    'guides/b.md': '---\ntitle: B\n---\n\nB.\n',
  });
  const html = fileOf(built, 'index.html');
  assert.deepEqual([...html.matchAll(/class="graph-skip" href="#([^"]+)"/g)].map((match) => match[1]), ['plainnib-graph-1', 'plainnib-graph-2']);
  assert.deepEqual([...html.matchAll(/class="graph-list" id="([^"]+)"/g)].map((match) => match[1]), ['plainnib-graph-1', 'plainnib-graph-2']);
  // The link is out of sight until it has the focus, and isn't printed.
  const css = await readFile(new URL('../assets/graph.css', import.meta.url), 'utf8');
  assert.match(css, /\.prose \.graph-skip:not\(:focus\) \{ position: absolute; width: 1px; height: 1px;/);
  assert.match(css, /\.graph-info, \.graph-skip \{ display: none; \}/);
});

test('a dot whose label there isn\'t room for shows it while it has the focus, without the script', async () => {
  const css = await readFile(new URL('../assets/graph.css', import.meta.url), 'utf8');
  assert.match(css, /\n\.graph-quiet:not\(\.is-lit\):not\(:focus\) text \{ display: none; \}/);
  assert.doesNotMatch(css, /\.graph-quiet:not\(\.is-lit\) text/);
});

test('two builds draw the same graph, byte for byte', async () => {
  const again = await buildSite(FIXTURE, { renderer });
  for (const path of ['index.html', 'vi/index.html', 'reference/index.html', 'index.md']) assert.equal(fileOf(again, path), fileOf(fixture, path), path);
  // The layout starts from each page's address, never at random.
  const keys = ['a', 'b', 'c', 'd'];
  const lines: [number, number][] = [[0, 1], [1, 2], [2, 3]];
  const [one, two] = [layoutGraph(keys, lines), layoutGraph(keys, lines)];
  assert.deepEqual([...one.x], [...two.x]);
  assert.deepEqual([...one.y], [...two.y]);
});

/** A made-up site of `count` pages in sections of about 40, each linking to a few in its section and now and then to another. */
function madeUpSite(count: number): GraphPage[] {
  let seed = 1;
  const next = () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
  const pages: GraphPage[] = [];
  for (let i = 0; i < count; i++) {
    const section = Math.floor(i / 40);
    const links = [`s${section}/p${section * 40}`];
    for (let k = 0; k < 2; k++) links.push(`s${section}/p${section * 40 + Math.floor(next() * 40)}`);
    if (next() < 0.2) {
      const other = Math.floor(next() * count);
      links.push(`s${Math.floor(other / 40)}/p${other}`);
    }
    pages.push({ path: `s${section}/p${i}`, title: `Page ${i}`, description: '', href: `/s${section}/p${i}/`, markdownHref: '', links });
  }
  return pages;
}

test('a graph of 1,000 pages is laid out and drawn in under a second', (t) => {
  const pages = madeUpSite(1000);
  const start = performance.now();
  const graph = graphOf(pages);
  const laid = performance.now() - start;
  const svg = graphHtml(graph, { here: 's0/p0' });
  const took = performance.now() - start;
  t.diagnostic(`1,000 pages and ${graph.lines.length} lines laid out in ${Math.round(laid)} ms, and drawn in ${Math.round(took - laid)} ms more`);
  assert.ok(took < within(1000), `took ${Math.round(took)} ms`);
  assert.equal(dotsOf(svg).length, 1000);
  // Past 300 pages, only the 300 most linked are labelled.
  assert.equal(graph.labelled.filter(Boolean).length, 300);
  assert.ok(graph.x.every(Number.isFinite) && graph.y.every(Number.isFinite));
  // It is written small: a short path for each line, saying nothing of the pages it joins, dots
  // with no class unless their label is hidden, and places in whole units, as a tenth of a unit is
  // far less than a pixel here, even zoomed in.
  assert.equal(linesOf(svg).length, graph.lines.length);
  assert.doesNotMatch(svg, /<line|data-a|graph-dot[" ]/);
  assert.match(svg, /<a href="\/s0\/p0\/" aria-label="Page 0" aria-current="page">/);
  const numbers = [...svg.matchAll(/ (?:cx|cy|r|x|y)="([^"]+)"| d="([^"]+)"/g)].flatMap((match) => (match[1] ?? match[2] ?? '').match(/-?[\d.]+/g) ?? []);
  assert.ok(numbers.length > 5000 && numbers.every((number) => /^-?\d+$/.test(number)), numbers.find((number) => !/^-?\d+$/.test(number)));
  t.diagnostic(`the drawing is ${Math.round(svg.length / 1024)} KB`);
});

test('a small graph places its dots to tenths of a unit, as a whole unit could be seen', () => {
  const svg = graphHtml(graphOf(madeUpSite(10)), {});
  assert.match(svg, / cx="-?\d+\.\d"/);
  assert.equal(linesOf(svg).length, graphOf(madeUpSite(10)).lines.length);
});

test('past 2,000 pages a graph is not drawn: the build warns, naming the page and line, and the page shows a note', async () => {
  const files: Record<string, string> = { 'index.mdx': '---\ntitle: Home\n---\n\nAll of them:\n\n<GraphView />\n' };
  for (let i = 0; i < 2000; i++) files[`notes/n${i}.md`] = `---\ntitle: Note ${i}\n---\n\nNote.\n`;
  const built = await build(files);
  assert.deepEqual(built.warnings, [
    'index.mdx:7: <GraphView> would draw 2,001 pages, more than the 2,000 a graph can show, so the page shows a note in its place. Draw one section with "section", such as <GraphView section="notes" />.',
  ]);
  const html = fileOf(built, 'index.html');
  assert.match(html, /<div class="callout callout-info graph-too-large" role="note">[^]*There are too many pages here to draw a graph of them\./);
  assert.doesNotMatch(html, /graph-drawing/);
  assert.match(fileOf(built, 'index.md'), /> There are too many pages here to draw a graph of them\./);
  // With nothing drawn, no page loads the graph's files, and they aren't written.
  assert.ok(!loads(built, 'index.html').some((file) => file?.includes('graph')));
  assert.ok(!built.files.has('_plainnib/graph.js'));
});

test('a section the site does not have, or a height out of range, stops the build, naming the page and line', async () => {
  await assert.rejects(
    build({ 'index.mdx': '---\ntitle: Home\n---\n\n<GraphView section="guide" />\n', 'guides/a.md': '---\ntitle: A\n---\n\nA.\n' }),
    {
      message:
        'index.mdx:5: "section" on <GraphView> is "guide", but the site has no section by that name. Its sections, the folders at the top of the content folder, are "guides". Leave "section" out to draw every page.',
    },
  );
  await assert.rejects(build({ 'index.mdx': '---\ntitle: Home\n---\n\n<GraphView height={50} />\n' }), /^Error: index\.mdx:5:1: "height" on <GraphView> is a number of pixels from 160 to 1600, such as height=\{480\}, not 50\.$/);
});

test('a site with no graph writes no graph files and no graph markup', async () => {
  const built = await build({ 'index.md': '---\ntitle: Home\n---\n\nSee [a](a.md).\n', 'a.md': '---\ntitle: A\n---\n\nBack [home](index.md).\n' });
  assert.deepEqual(built.warnings, []);
  assert.ok(![...built.files.keys()].some((path) => path.includes('graph')));
  for (const path of ['index.html', 'a/index.html', 'index.md']) assert.doesNotMatch(fileOf(built, path), /graph/i, path);
});
