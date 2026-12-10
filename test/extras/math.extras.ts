import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { buildSite, writeSite, type SiteBuild } from '../../src/build.ts';
import { createDocsMcpHandler } from '../../src/mcp/http.ts';

/*
 * Math drawn by Temml itself. The site is in test/extras/sites/math, so plainnib finds Temml as
 * Node would from there: in test/extras/node_modules, installed by `npm install` in test/extras.
 * Run with `npm run test:extras`.
 */

const SITE = new URL('./sites/math/', import.meta.url).pathname;
let site: SiteBuild;
let tmp: string;

before(async () => {
  site = await buildSite(SITE);
  tmp = await mkdtemp(join(tmpdir(), 'plainnib-math-extras-'));
});
after(() => rm(tmp, { recursive: true, force: true }));

const html = (path: string) => String(site.files.get(path)?.data ?? '');
/** What a page shows: its article, from the title to the end. */
const article = (path: string) => /<article>[\s\S]*<\/article>/.exec(html(path))?.[0] ?? '';

test('Temml draws inline math in line, and $$ lines, a $$…$$ paragraph and math code blocks as blocks', () => {
  const page = article('formulas/index.html');
  assert.match(page, /<p>Inline <math><mrow><mi>E<\/mi><mo>=<\/mo><mi>m<\/mi><msup><mi>c<\/mi><mn[^>]*>2<\/mn><\/msup><\/mrow><\/math> and a block:<\/p>/);
  const blocks = page.match(/<div class="math-display"><math display="block" class="tml-display" style="display:block math;">/g) ?? [];
  assert.equal(blocks.length, 3);
  assert.match(page, /<div class="math-display"><math display="block"[^>]*><mrow><msubsup><mo movablelimits="false">∫<\/mo>/);
  assert.match(page, /<p>A block on one line:<\/p>\n<div class="math-display"><math display="block"[^>]*><mrow><mrow><munderover><mo movablelimits="false">∑/);
  // No math code block is left for the code highlighter.
  assert.doesNotMatch(page, /a\^2 \+ b\^2/);
});

test('prices, escaped dollar signs and code keep their dollars', () => {
  const page = article('formulas/index.html');
  assert.match(page, /<p>Prices stay text: \$5 and \$10, and US\$20\. A \$ sign written \$x\$ stays text too\.<\/p>/);
  assert.match(page, /<p>Code keeps its dollars: <code>\$x\$<\/code>, and<\/p>/);
  assert.match(page, />\$HOME<\/span>.*>\$5<\/span>/);
});

test('a heading with math has an id without it, and shows the TeX in the table of contents', () => {
  const page = html('formulas/index.html');
  assert.match(page, /<h2 id="the-parameter">The <math><mi>α<\/mi><\/math> parameter<a class="anchor" href="#the-parameter"/);
  assert.match(page, /<li class="depth-2"><a href="#the-parameter">The \\alpha parameter<\/a><\/li>/);
});

test('a formula Temml cannot read is shown as code, with a warning naming the file and line', () => {
  assert.deepEqual(
    site.warnings.filter((warning) => warning.includes('Temml')),
    [`formulas.md:30: Temml can't read the formula $\\frac{1}{$: Unexpected end of input in a macro argument, expected '}' at end of input. It is shown as code.`],
  );
  assert.match(article('formulas/index.html'), /<p>A broken formula: <code>\\frac\{1\}\{<\/code> here\.<\/p>/);
});

test('math works in tables, alerts, included files, MDX components and translated pages', () => {
  const page = article('formulas/index.html');
  assert.match(page, /<td><math><mfrac><mi>a<\/mi><mi>b<\/mi><\/mfrac><\/math><\/td>/);
  assert.match(page, /<p>Inside a callout, <math><msup><mi>x<\/mi>/);
  assert.match(page, /<p>Included from a Markdown file: <math><mrow><msup><mi>a<\/mi>/);

  const mdx = article('components/index.html');
  // In MDX, braces and `<` inside math are TeX.
  assert.match(mdx, /<math><mrow><mo fence="true" form="prefix" stretchy="false">\{<\/mo><mi>x<\/mi>.*<mo>&lt;<\/mo><mn>1<\/mn>/);
  assert.match(mdx, /<div class="callout-content"><p>A callout with <math><msqrt><mn>2<\/mn><\/msqrt><\/math>\.<\/p>/);
  assert.match(mdx, /<p>A tab with <math><msub><mi>x<\/mi><mn>1<\/mn><\/msub><\/math>\.<\/p>/);
  assert.match(mdx, /data-value="Block"[^>]*>(?:<p class="tab-label">Block<\/p>)?<div class="math-display"><math display="block"/);
  assert.match(mdx, /Kept HTML with <math><msup><mi>y<\/mi>/);
  assert.match(mdx, /<p>Included from an MDX file: <math><mrow><mo fence="true">\(<\/mo><mfrac linethickness="0px">/);

  assert.match(article('vi/formulas/index.html'), /<p>Công thức <math><mrow><mi>E<\/mi>/);
});

test('only pages with math load the stylesheet, which is copied once, without Temml\'s font', () => {
  const link = '<link rel="stylesheet" href="/docs/_plainnib/math/math.css">';
  for (const path of ['formulas/index.html', 'components/index.html', 'vi/formulas/index.html']) assert.ok(html(path).includes(link), path);
  for (const path of ['index.html', 'vi/index.html']) assert.ok(!html(path).includes('math.css'), path);
  const css = html('_plainnib/math/math.css');
  assert.match(css, /^\/\* Temml 0\.14\.\d+, MIT licence, Copyright \(c\) 2020 Ron Kok: its stylesheet Temml-Local\.css\. \*\/\n/);
  assert.doesNotMatch(css, /@font-face|url\(['"]?Temml\.woff2/);
  assert.match(css, /\.math-display \{/);
  assert.equal(site.files.has('_plainnib/math/Temml.woff2'), false);
  assert.equal([...site.files.keys()].filter((path) => path.startsWith('_plainnib/math/')).length, 1);
});

test('the Markdown copies, llms-full.txt and the MCP server keep the TeX as written; search leaves it out', async () => {
  const copy = html('formulas.md');
  for (const written of ['Inline $E = mc^2$ and a block:', '$$\n\\int_0^1 x^2 \\, dx\n$$', '```math\na^2 + b^2 = c^2\n```', '$$\\sum_{i=1}^{n} i$$', '## The $\\alpha$ parameter', '| Ratio | $\\frac{a}{b}$ |', '> Inside a callout, $x^2$.', 'Included from a Markdown file: $a^2 + b^2 = c^2$.']) {
    assert.ok(copy.includes(written), written);
  }
  const mdxCopy = html('components.md');
  for (const written of ['Braces and angle brackets are TeX here: $\\{x \\mid x < 1\\}$.', '> A callout with $\\sqrt{2}$.', '$$\n\\sum_{i=1}^{n} i = \\frac{n(n+1)}{2}\n$$', '<div>Kept HTML with $y^2$.</div>', 'Included from an MDX file: ${n \\choose k}$.']) {
    assert.ok(mdxCopy.includes(written), written);
  }
  assert.ok(html('llms-full.txt').includes('Inline $E = mc^2$ and a block:'));

  const search = html('_plainnib/search.json');
  for (const tex of ['mc^2', '\\\\int', 'a^2', '\\\\alpha', '\\\\frac{a}', '\\\\sqrt', 'x_1', 'choose']) assert.ok(!search.includes(tex), tex);
  assert.ok(search.includes('Prices stay text: $5 and $10'));

  const dist = join(tmp, 'dist');
  await writeSite(site, dist);
  const handler = createDocsMcpHandler({ site: dist });
  try {
    const response = await handler.fetch(
      new Request('http://localhost/mcp', {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'read_page', arguments: { url: 'formulas' } } }),
      }),
    );
    const body = await response.text();
    const json = body.startsWith('{') ? body : (/^data: (.*)$/m.exec(body)?.[1] ?? 'null');
    const text = (JSON.parse(json) as { result?: { content: { text: string }[] } }).result?.content[0]?.text ?? '';
    assert.ok(text.includes('Inline $E = mc^2$ and a block:'), text);
  } finally {
    await handler.close();
  }
});
