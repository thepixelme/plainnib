import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import remarkGfm from 'remark-gfm';
import remarkMdx from 'remark-mdx';
import remarkParse from 'remark-parse';
import { unified } from 'unified';
import { buildSite } from '../src/build.ts';
import { loadConfig } from '../src/config.ts';
import { atLeast, findExtra, importExtra, TEMML } from '../src/extras.ts';
import { MATH_MEMORY_MB, MAX_MATH_HTML, MAX_MATH_TEX, MAX_PAGE_MATH_HTML } from '../src/limits.ts';
import { mathSyntax } from '../src/markdown/math-syntax.ts';
import { walk, type MdNode } from '../src/markdown/nodes.ts';
import { within } from './time.ts';

/*
 * Math without Temml: the setting, finding the package and the messages when it can't be used,
 * the syntax, and a build drawn by a stand-in for Temml. The tests that draw with Temml itself are
 * in test/extras/, run by `npm run test:extras`.
 */

let scratch: string;
before(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'plainnib-math-'));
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

const NEED = { feature: 'Math', setting: '"math": true' };

// ---- The setting and the package -----------------------------------------------------------------

test('"math" is off by default, and takes only true or false', async () => {
  assert.equal((await loadConfig(await folder({ 'plainnib.json': '{}' }))).math, false);
  assert.equal((await loadConfig(await folder({ 'plainnib.json': '{"math": true}' }))).math, true);
  await assert.rejects(loadConfig(await folder({ 'plainnib.json': '{"math": "yes"}' })), {
    message: 'plainnib.json: "math" must be true or false.',
  });
});

test('a missing package stops with a message naming the feature, the setting, where it was looked for, and the command', async () => {
  const dir = await folder({ 'plainnib.json': '{"math": true}', 'index.md': '# Home\n\n$x$\n' });
  const message =
    `Math needs the package temml 0.14.0 or a newer 0.14.x, because plainnib.json has "math": true, but it isn't installed: ` +
    `no folder from ${dir} up has a package.json, so it was looked for only beside plainnib. To install it, the site needs a package.json, ` +
    `which lists the packages it uses: for example, run this in ${dirname(dir)}, the folder above the content folder: npm init -y && npm i -D temml@^0.14.1`;
  assert.throws(() => findExtra(TEMML, { ...NEED, folder: dir }), { message });
  // The build stops with it, before reading any page.
  await assert.rejects(buildSite(dir), { message });
});

test('a package too old, or with no version, stops with what was found and where', async () => {
  const dir = await folder({ 'package.json': '{}', 'node_modules/temml/package.json': '{"name": "temml", "version": "0.13.2"}' });
  const at = join(dir, 'node_modules', 'temml');
  assert.throws(() => findExtra(TEMML, { ...NEED, folder: dir }), {
    message: `Math needs the package temml 0.14.0 or a newer 0.14.x, because plainnib.json has "math": true, but the one found is 0.13.2, in ${at}. To update it, run this in ${dir}: npm i -D temml@^0.14.1`,
  });
  const broken = await folder({ 'package.json': '{}', 'node_modules/temml/package.json': 'not json' });
  assert.throws(() => findExtra(TEMML, { ...NEED, folder: broken }), /the one found is one whose version can't be read, in .*node_modules\/temml\. To update it/);
});

test('versions are compared by number, and a pre-release is older than its release', () => {
  assert.equal(atLeast('0.14.1', '0.14.0'), true);
  assert.equal(atLeast('0.14.0', '0.14.0'), true);
  assert.equal(atLeast('0.13.10', '0.14.0'), false);
  assert.equal(atLeast('0.140.0', '0.14.0'), true);
  assert.equal(atLeast('13.0.0-beta.5', '12.0.0'), true);
  assert.equal(atLeast('12.0.0-rc.1', '12.0.0'), false);
  assert.equal(atLeast('12.0.0+build.7', '12.0.0'), true);
  assert.equal(atLeast('1.0', '1.0.0'), false);
});

test('a package is found as Node finds it, in a node_modules above the site, and loaded from the file its exports give import', async () => {
  const dir = await folder({
    'package.json': '{}',
    'docs/plainnib.json': '{"math": true}',
    'node_modules/temml/package.json': JSON.stringify({
      name: 'temml',
      version: '0.14.2',
      exports: { '.': { require: './main.cjs', types: './main.d.ts', import: './main.mjs' }, './*': './*' },
    }),
    'node_modules/temml/main.mjs': 'export default { picked: "import" };\n',
  });
  const found = findExtra(TEMML, { ...NEED, folder: join(dir, 'docs') });
  assert.equal(found.version, '0.14.2');
  assert.equal(found.folder, join(dir, 'node_modules', 'temml'));
  assert.equal(found.entry, join(dir, 'node_modules', 'temml', 'main.mjs'));
  assert.deepEqual(((await importExtra(found)) as { default: unknown }).default, { picked: 'import' });
  // A folder of the same name holding another package isn't it.
  const other = await folder({ 'package.json': '{}', 'node_modules/temml/package.json': '{"name": "not-temml", "version": "9.0.0"}' });
  assert.throws(() => findExtra(TEMML, { ...NEED, folder: other }), /isn't installed/);
});

test("a site that doesn't turn math on never looks for Temml, and its dollar signs stay text", async () => {
  const dir = await folder({
    'plainnib.json': '{}',
    'index.md': '# Home\n\nInline $x^2$ and\n\n$$\ny\n$$\n',
    // Too old, so a build that looked would stop.
    'package.json': '{}',
    'node_modules/temml/package.json': '{"name": "temml", "version": "0.0.1"}',
  });
  const site = await buildSite(dir);
  const html = String(site.files.get('index.html')?.data);
  assert.match(html, /Inline \$x\^2\$ and<\/p>\n<p>\$\$\ny\n\$\$<\/p>/);
  assert.doesNotMatch(html, /<math|math\.css/);
  assert.equal(site.files.has('_plainnib/math/math.css'), false);
});

// ---- A build drawn by a stand-in for Temml ----------------------------------------------------------

/**
 * A package that answers as Temml does: its TeX as MathML, or an error with Temml's kind of
 * message for `\bad`. As Temml does, `\label{x}` gives an id and `\ref{x}` an empty link. To test
 * the limits, `\grow` takes memory until the thread stops, `\deep` runs out of stack, and
 * `\big{n}` draws n characters.
 */
const FAKE_TEMML = {
  // The site's folder is its project, so Temml is found in its node_modules.
  'package.json': '{}',
  'node_modules/temml/package.json': JSON.stringify({ name: 'temml', version: '0.14.1', exports: { '.': { import: './fake.mjs' } } }),
  'node_modules/temml/fake.mjs': String.raw`
const kept = [];
export default {
  renderToString(tex, options) {
    if (tex.includes('\\bad')) throw new Error(' Undefined control sequence: \\bad at position 3: \n\u0332x');
    if (tex.includes('\\grow')) for (;;) kept.push(new Array(100000).fill(kept.length));
    if (tex.includes('\\deep')) throw new RangeError('Maximum call stack size exceeded');
    const big = /\\big\{(\d+)\}/.exec(tex);
    if (big) return '<math>' + 'x'.repeat(Number(big[1])) + '</math>';
    const shown = tex
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/\\label\{(\w+)\}/g, '<mrow id="$1"></mrow>')
      .replace(/\\(eq)?ref\{(\w+)\}/g, "<a href='#$2' class=\"tml-ref\"></a>");
    return options.displayMode ? '<math display="block">' + shown + '</math>' : '<math>' + shown + '</math>';
  },
};
`,
  'node_modules/temml/dist/Temml-Local.css': 'math { font-family: math; }\n',
};

test('with "math": true, math is drawn by Temml, loads its stylesheet only where used, and stays TeX in the copies and out of search', async () => {
  const dir = await folder({
    ...FAKE_TEMML,
    'plainnib.json': '{"math": true}',
    'index.md': '# Home\n\nNo math here: $5 and $10.\n',
    'guide.md': [
      '# Guide',
      '',
      'Inline $E = mc^2$, and prices $5 and $10.',
      '',
      'Code `$x$`.',
      '',
      '$$',
      'a < b',
      '$$',
      '',
      '```math',
      'c^2',
      '```',
      '',
      '## The $\\alpha$ value',
      '',
      'A bad one: $x \\bad$.',
      '',
      '$$',
      '\\bad',
      '$$',
      '',
      '```math',
      'y \\bad',
      '```',
      '',
      '$$',
      'unclosed',
    ].join('\n'),
    'more.mdx': '# More\n\nBraces $\\{x\\}$ and <kbd>$k$</kbd>.\n\n<Callout>\n$$\nz\n$$\n</Callout>\n',
  });
  const site = await buildSite(dir);
  assert.deepEqual(site.warnings, [
    'guide.md:17: Temml can\'t read the formula $x \\bad$: Undefined control sequence: \\bad at position 3. It is shown as code.',
    'guide.md:19: Temml can\'t read the formula $$\\bad$$: Undefined control sequence: \\bad at position 3. It is shown as code.',
    'guide.md:27: a line of $$ opens a math block that no line of $$ closes, so it runs to the end of what holds it.',
    'guide.md:23: Temml can\'t read the formula ```math y \\bad ```: Undefined control sequence: \\bad at position 3. It is shown as code.',
  ]);
  // A math block left open is drawn to the end of the page.
  assert.match(String(site.files.get('guide/index.html')?.data), /<math display="block">unclosed<\/math>/);
  const guide = String(site.files.get('guide/index.html')?.data);
  assert.match(guide, /<p>Inline <math>E = mc\^2<\/math>, and prices \$5 and \$10.<\/p>\n<p>Code <code>\$x\$<\/code>.<\/p>/);
  assert.match(guide, /<div class="math-display"><math display="block">a &lt; b<\/math><\/div>\n<div class="math-display"><math display="block">c\^2<\/math><\/div>/);
  // Math is left out of a heading's id, and drawn in the table of contents too.
  assert.match(guide, /<h2 id="the-value">The <math>\\alpha<\/math> value<a class="anchor"/);
  assert.match(guide, /<a href="#the-value">The <math>\\alpha<\/math> value<\/a>/);
  assert.match(guide, /A bad one: <code>x \\bad<\/code>\.<\/p>/);
  assert.match(guide, /<pre[^>]*><code><span class="line"><span>\\bad<\/span><\/span><\/code><\/pre>/);
  assert.match(guide, /<link rel="stylesheet" href="\/_plainnib\/math\/math\.css">/);

  const more = String(site.files.get('more/index.html')?.data);
  assert.match(more, /Braces <math>\\\{x\\\}<\/math> and <kbd><math>k<\/math><\/kbd>\./);
  assert.match(more, /<div class="callout-content"><div class="math-display"><math display="block">z<\/math><\/div><\/div>/);
  assert.doesNotMatch(String(site.files.get('index.html')?.data), /math\.css/);

  // The stand-in has no licence file, so a line names Temml's licence.
  const css = String(site.files.get('_plainnib/math/math.css')?.data);
  assert.match(css, /^\/\* Temml 0\.14\.1, MIT licence, Copyright \(c\) 2020 Ron Kok: its stylesheet Temml-Local\.css\. \*\/\nmath \{ font-family: math; \}\n\n\/\* plainnib:/);
  assert.match(css, /\.math-display \{/);
  // Math fonts draw small, so math is drawn a little larger than the text around it, after Temml's own rules.
  assert.match(css, /\nmath \{\n {2}font-size: 1\.15em;\n\}\n$/);
  assert.equal(site.files.has('_plainnib/math/Temml.woff2'), false, 'the font that says no commercial use is not copied');

  // The copies keep the TeX as written; search has none of it.
  const copy = String(site.files.get('guide.md')?.data);
  assert.match(copy, /Inline \$E = mc\^2\$, and prices \$5 and \$10\.\n\nCode `\$x\$`\./);
  assert.match(copy, /\$\$\na < b\n\$\$\n\n```math\nc\^2\n```/);
  assert.equal(String(site.files.get('more.md')?.data), '# More\n\nBraces $\\{x\\}$ and <kbd>$k$</kbd>.\n\n> **Note**\n>\n> $$\n> z\n> $$\n');
  assert.match(String(site.files.get('llms-full.txt')?.data), /Inline \$E = mc\^2\$/);
  const search = String(site.files.get('_plainnib/search.json')?.data);
  assert.doesNotMatch(search, /mc\^2|a < b|c\^2|alpha|\\\\\{x/);
  assert.match(search, /Inline , and prices \$5 and \$10\. Code \$x\$\./);
});

/** A site drawn by the stand-in for Temml, with these pages. */
async function mathSite(files: Record<string, string>, settings = '{"math": true}'): Promise<string> {
  return folder({ ...FAKE_TEMML, 'plainnib.json': settings, ...files });
}

test("math.css starts with the text of Temml's licence file, which can't end the comment early", async () => {
  const site = await buildSite(await mathSite({ 'node_modules/temml/LICENSE': 'MIT License\n\nCopyright (c) A */ math { color: red }\n', 'index.md': '# Home\n\n$x$\n' }));
  const css = String(site.files.get('_plainnib/math/math.css')?.data);
  const licence = 'MIT License\n\nCopyright (c) A * / math { color: red }';
  assert.ok(css.startsWith(`/*!\nTemml 0.14.1: its stylesheet Temml-Local.css, under this licence, from its file LICENSE:\n\n${licence}\n*/\nmath { font-family: math; }\n`), css);
});

test('a formula past the limits is shown as code, with a warning naming its file, line and the limit, and the rest is drawn', async () => {
  const long = 'x'.repeat(MAX_MATH_TEX + 1);
  const dir = await mathSite({
    'index.md': [
      '# Home',
      '',
      `Too long: $${long}$.`,
      '',
      `Too large: $\\big{${MAX_MATH_HTML}}$.`,
      '',
      'Too much memory: $\\grow$, then $a$ is drawn.',
      '',
      'Too deep: $\\deep$.',
      '',
      '$$',
      '\\grow',
      '$$',
      '',
      'And after: $b$.',
    ].join('\n'),
  });
  const site = await buildSite(dir);
  assert.deepEqual(site.warnings, [
    `index.md:3: the formula $${'x'.repeat(57)}…$ is ${(MAX_MATH_TEX + 1).toLocaleString('en-US')} characters long, more than the ${MAX_MATH_TEX.toLocaleString('en-US')} a formula can have. It is shown as code.`,
    `index.md:5: the formula $\\big{${MAX_MATH_HTML}}$ draws ${(MAX_MATH_HTML + 13).toLocaleString('en-US')} characters of MathML, more than the ${MAX_MATH_HTML.toLocaleString('en-US')} a formula can draw. It is shown as code.`,
    `index.md:7: the formula $\\grow$ needs more than ${MATH_MEMORY_MB} MB of memory to draw, the most a formula can use. It is shown as code.`,
    "index.md:9: Temml can't draw the formula $\\deep$: it is nested too deeply, or its macros grow too large. It is shown as code.",
    `index.md:11: the formula $$\\grow$$ needs more than ${MATH_MEMORY_MB} MB of memory to draw, the most a formula can use. It is shown as code.`,
  ]);
  const html = String(site.files.get('index.html')?.data);
  assert.match(html, /<p>Too much memory: <code>\\grow<\/code>, then <math>a<\/math> is drawn\.<\/p>/);
  assert.match(html, /<p>Too deep: <code>\\deep<\/code>\.<\/p>/);
  assert.match(html, /<pre[^>]*><code><span class="line"><span>\\grow<\/span><\/span><\/code><\/pre>/);
  assert.match(html, /<p>And after: <math>b<\/math>\.<\/p>/);
  assert.ok(html.length < 100_000, `the page is ${html.length} characters`);
});

test('a page holds a limited amount of MathML: past it, its formulas are shown as code, with one warning', async () => {
  // Each formula draws as much as one can; the page holds a whole number of them.
  const each = MAX_MATH_HTML - 13;
  const fit = Math.floor(MAX_PAGE_MATH_HTML / MAX_MATH_HTML);
  const lines = Array.from({ length: fit + 1 }, () => `$\\big{${each}}$`);
  const dir = await mathSite({ 'index.md': ['# Home', '', ...lines.flatMap((line) => [line, '']), '$c$', ''].join('\n') });
  const site = await buildSite(dir);
  assert.deepEqual(site.warnings, [
    `index.md:${2 * fit + 3}: the formulas on this page draw more than ${MAX_PAGE_MATH_HTML.toLocaleString('en-US')} characters of MathML, the most a page can hold, so this one and those after it are shown as code.`,
  ]);
  const html = String(site.files.get('index.html')?.data);
  assert.equal(html.match(/<math>/g)?.length, fit);
  assert.match(html, new RegExp(`<p><code>\\\\big\\{${each}\\}</code></p>\\n<p><code>c</code></p>`));
});

test('\\ref and \\eqref are shown as code with a warning; an id from \\label moves past the ids of headings and other labels', async () => {
  const dir = await mathSite({
    'index.md': [
      '# Home',
      '',
      '$$',
      'E = mc^2 \\label{energy}',
      '$$',
      '',
      'As $\\eqref{energy}$ shows, and $\\ref{energy}$.',
      '',
      '$$',
      'F = ma \\label{energy}',
      '$$',
      '',
      '## Energy',
      '',
      '## Install [#setup]',
      '',
      '$x \\label{setup}$',
      '',
      '## Mass $m \\label{mass}$',
    ].join('\n'),
  });
  const site = await buildSite(dir);
  const refs = "which plainnib doesn't support: Temml fills those in only with a script that pages don't load. It is shown as code.";
  assert.deepEqual(site.warnings, [
    `index.md:7: the formula $\\eqref{energy}$ uses \\ref or \\eqref, ${refs}`,
    `index.md:7: the formula $\\ref{energy}$ uses \\ref or \\eqref, ${refs}`,
  ]);
  const html = String(site.files.get('index.html')?.data);
  assert.match(html, /<p>As <code>\\eqref\{energy\}<\/code> shows, and <code>\\ref\{energy\}<\/code>\.<\/p>/);
  assert.match(html, /<math display="block">E = mc\^2 <mrow id="energy-1"><\/mrow><\/math>/);
  assert.match(html, /<math display="block">F = ma <mrow id="energy-2"><\/mrow><\/math>/);
  assert.match(html, /<h2 id="energy">Energy/);
  assert.match(html, /<math>x <mrow id="setup-1"><\/mrow><\/math>/);
  assert.match(html, /<h2 id="mass">Mass <math>m <mrow id="mass-1"><\/mrow><\/math>/);
  // The table of contents shows the heading's math without its id, which the heading keeps.
  assert.match(html, /<a href="#mass">Mass <math>m <mrow><\/mrow><\/math><\/a>/);
  const ids = [...html.matchAll(/\sid="([^"]*)"/g)].map((match) => match[1]);
  assert.deepEqual(ids.filter((id, i) => ids.indexOf(id) !== i), [], 'each id once');
});

test('the table of contents draws math, beside the page and in <InlineTOC>, also for a heading shown only there', async () => {
  const dir = await mathSite({
    'index.mdx': ['# Home', '', '<InlineTOC />', '', '## The $\\alpha$ value', '', '## Only $\\beta$ here [toc]', '', '### A $\\bad$ one', ''].join('\n'),
  });
  const site = await buildSite(dir);
  assert.deepEqual(site.warnings, ["index.mdx:9: Temml can't read the formula $\\bad$: Undefined control sequence: \\bad at position 3. It is shown as code."]);
  const html = String(site.files.get('index.html')?.data);
  const side = /<aside class="toc"[^]*?<\/aside>/.exec(html)?.[0] ?? '';
  assert.match(side, /<a href="#the-value">The <math>\\alpha<\/math> value<\/a>/);
  assert.match(side, /<a href="#only-here">Only <math>\\beta<\/math> here<\/a>/);
  // A formula that can't be drawn is its TeX there.
  assert.match(side, /<a href="#a-one">A \\bad one<\/a>/);
  const inline = /<details class="inline-toc"[^]*?<\/details>/.exec(html)?.[0] ?? '';
  assert.match(inline, /<a href="#the-value">The <math>\\alpha<\/math> value<\/a>/);
  assert.match(inline, /<a href="#only-here">Only <math>\\beta<\/math> here<\/a>/);
});

test('math in a title is drawn in the page heading, the sidebar, the pager and the breadcrumbs, and is its TeX elsewhere', async () => {
  const dir = await mathSite(
    {
      'index.md': '# Home\n\nNo math here.\n',
      'guide/index.md': '---\ntitle: The $r$ rate\ndescription: How $r$ grows, from $5.\n---\n\nText.\n',
      'guide/speed.md': '# Speed $v$, not $5\n\nText.\n',
      'guide/zz-bad.md': '# Zero $\\bad$ title\n\nText.\n',
    },
    '{"math": true, "url": "https://example.com/"}',
  );
  const site = await buildSite(dir);
  assert.deepEqual(site.warnings, ["guide/zz-bad.md, in the title: Temml can't read the formula $\\bad$: Undefined control sequence: \\bad at position 3. It is shown as code."]);
  const html = (path: string) => String(site.files.get(path)?.data);
  const rate = html('guide/index.html');
  assert.match(rate, /<h1>The <math>r<\/math> rate<\/h1><p class="lead">How \$r\$ grows, from \$5\.<\/p>/);
  assert.match(rate, /<title>The \$r\$ rate \| Documentation<\/title>/);
  assert.match(rate, /<meta property="og:title" content="The \$r\$ rate">/);
  const speed = html('guide/speed/index.html');
  assert.match(speed, /<h1>Speed <math>v<\/math>, not \$5<\/h1>/);
  assert.match(speed, /<li><a href="\/guide\/">The <math>r<\/math> rate<\/a><\/li><\/ol><\/nav>/, 'the breadcrumbs');
  assert.match(speed, /<a class="prev" rel="prev" href="\/guide\/"><small>Previous<\/small>The <math>r<\/math> rate<\/a>/);
  assert.match(html('guide/zz-bad/index.html'), /<h1>Zero <code>\\bad<\/code> title<\/h1>/);
  // A page without math of its own loads the stylesheet when its sidebar shows math.
  const home = html('index.html');
  assert.match(home, /<summary><a href="\/guide\/">The <math>r<\/math> rate<\/a><\/summary>/);
  assert.match(home, /<a href="\/guide\/speed\/">Speed <math>v<\/math>, not \$5<\/a>/);
  assert.match(home, /<link rel="stylesheet" href="\/_plainnib\/math\/math\.css">/);
  assert.ok(site.files.has('_plainnib/math/math.css'));

  // Text-only places have the TeX as written.
  assert.match(html('llms.txt'), /\[The \$r\$ rate\]\(https:\/\/example\.com\/guide\.md\)/);
  assert.match(html('_plainnib/search.json'), /"title":"The \$r\$ rate"/);
  assert.match(html('_plainnib/pages.json'), /"title": "Speed \$v\$, not \$5"/);
  // The copy keeps the title's math as math, and the lead as the text it is shown as.
  assert.match(html('guide.md'), /^# The \$r\$ rate\n\n> How \\\$r\\\$ grows, from \\\$5\.\n/);
});

test('without math in any title, pages without math of their own load nothing for it', async () => {
  const dir = await mathSite({ 'index.md': '# Home\n\nCosts $5.\n', 'other.md': '# Other\n\n$x$\n' });
  const site = await buildSite(dir);
  assert.doesNotMatch(String(site.files.get('index.html')?.data), /math\.css|<math/);
  assert.match(String(site.files.get('other/index.html')?.data), /math\.css/);
});

/** The words, code and math of a page, as read with math, in order: what its Markdown copy must read back as. */
function readAs(text: string, parser = md): string[] {
  const found: string[] = [];
  walk(parser.parse(text) as unknown as MdNode, (node) => {
    const entry = node.type === 'image' ? `image: ${node.alt}` : node.value !== undefined && node.type !== 'html' ? `${node.type}: ${node.value}` : undefined;
    // Text split in two by kept HTML reads the same as text in one piece.
    if (entry?.startsWith('text: ') && found.at(-1)?.startsWith('text: ')) found[found.length - 1] += entry.slice(6);
    else if (entry !== undefined) found.push(entry);
  });
  return found;
}

test("an .mdx page's Markdown copy writes a dollar sign in text as \\$, so it reads back as the page does", async () => {
  const page = [
    '# Copy',
    '',
    'Write \\$x\\$ for dollars and $y$ for math. Price \\$5 and $z$ here, or $5 and $10.',
    '',
    '## Costs \\$5 and $\\alpha$',
    '',
    '- A list with \\$a\\$ and $b$.',
    '',
    '| Name | Value |',
    '|---|---|',
    '| Abs | $\\|x\\|$ and \\$y\\$ |',
    '',
    '[A \\$1 link with $q$](#costs-5-and) and ![alt $w$ and \\$v\\$](https://example.com/a.png).',
    '',
    '*Stress \\$e\\$* and `code $c$` and <kbd>\\$k\\$</kbd>.',
    '',
    '$$',
    'a \\$ b',
    '$$',
    '',
  ].join('\n');
  const dir = await mathSite({ 'index.mdx': page, 'same.md': page });
  const site = await buildSite(dir);
  assert.deepEqual(site.warnings, []);
  const copy = String(site.files.get('index.md')?.data);
  assert.match(copy, /^Write \\\$x\\\$ for dollars and \$y\$ for math\. Price \\\$5 and \$z\$ here, or \\\$5 and \\\$10\.$/m);
  assert.match(copy, /^\| Abs {2}\| \$\\\|x\\\|\$ and \\\$y\\\$ \|$/m);
  assert.match(copy, /<kbd>&#36;k&#36;<\/kbd>/);
  // Every copy, read back, says what its page says.
  const expected = readAs(page, mdx);
  assert.ok(expected.includes('lgInlineMath: |x|') && expected.includes('image: alt $w$ and $v$'), expected.join('\n'));
  assert.deepEqual(readAs(copy), expected);
  assert.deepEqual(readAs(String(site.files.get('same.md')?.data)), readAs(page));
});

// ---- The syntax ------------------------------------------------------------------------------------

const md = unified().use(remarkParse).use(remarkGfm).use(mathSyntax);
const mdx = unified().use(remarkParse).use(remarkMdx).use(remarkGfm).use(mathSyntax);

/** The math in a page, as `type:value`, with `!` for math drawn as a block. */
function mathIn(text: string, parser = md): string[] {
  const found: string[] = [];
  walk(parser.parse(text) as unknown as MdNode, (node) => {
    if (node.type === 'lgMath' || node.type === 'lgInlineMath') found.push(`${node.data?.math?.display ? '!' : ''}${node.value}`);
  });
  return found;
}

test('$…$ is math, but prices, escaped dollars and code stay as they are', () => {
  assert.deepEqual(mathIn('Inline $E = mc^2$ here.'), ['E = mc^2']);
  assert.deepEqual(mathIn('Costs $5 and $10 today, or US$20.'), []);
  assert.deepEqual(mathIn('$ x$ opens nothing, $x $ closes nothing, and $x$5 neither.'), []);
  assert.deepEqual(mathIn('A \\$ sign, \\$x\\$, and code `$x$` stay text.'), []);
  assert.deepEqual(mathIn('```\n$x$\n```\n\n    $y$\n'), []);
  assert.deepEqual(mathIn('Inside math, $a \\$ b$ and $\\\\$ are TeX; \\$$c$ follows a dollar sign.'), ['a \\$ b', '\\\\', 'c']);
  assert.deepEqual(mathIn('Across lines: $a\nb$, and in a quote:\n\n> $c\n> d$'), ['a\nb', 'c\nd']);
  assert.deepEqual(mathIn('| a | b |\n|---|---|\n| $x$ | $5 |'), ['x']);
  assert.deepEqual(mathIn('$$ $$ and $$$x$$$ and $$$$ are text.'), []);
  assert.deepEqual(mathIn('*$a*b$* and [$c$](#d)'), ['a*b', 'c']);
});

test('$$ draws a block: on lines of its own, alone in a paragraph, or within one', () => {
  assert.deepEqual(mathIn('$$\n\\int_0^1 x^2\n\n+ 1\n$$\n\nafter'), ['!\\int_0^1 x^2\n\n+ 1']);
  assert.deepEqual(mathIn('$$$\na\n$$\nb\n$$$$'), ['!a\n$$\nb']);
  const tree = md.parse('$$x^2$$\n\nsee $$y$$ here') as unknown as MdNode;
  assert.deepEqual(tree.children?.map((node) => node.type), ['lgMath', 'paragraph']);
  assert.deepEqual(mathIn('$$x^2$$\n\nsee $$y$$ here'), ['!x^2', '!y']);
  // Lines inside are TeX, never a list or a quote; a lazy line ends the block, as it ends a code fence.
  assert.deepEqual(mathIn('- item\n  $$\n  - x\n  > y\n  $$\n- next'), ['!- x\n> y']);
  const lazy = md.parse('> $$\n> a\nlazy') as unknown as MdNode;
  assert.deepEqual(lazy.children?.map((node) => node.type), ['blockquote', 'paragraph']);
  assert.equal(lazy.children?.[0]?.children?.[0]?.data?.math?.unclosed, true);
  // ```math stays a code block here; it is drawn later.
  assert.deepEqual(mathIn('```math\na\n```'), []);
});

test('in .mdx pages, braces and angle brackets inside math are TeX, not code or tags', () => {
  assert.deepEqual(mathIn('Braces $\\frac{a}{b} < c$ ok, and {props.x}.', mdx), ['\\frac{a}{b} < c']);
  assert.deepEqual(mathIn('$$\n\\{x\\} <b> {\n$$', mdx), ['!\\{x\\} <b> {']);
  assert.deepEqual(mathIn('<Callout>\n$$\nx\n$$\n</Callout>\n\nA price, $5 {props.y}.', mdx), ['!x']);
});

test("an image's alt text keeps its math as written, dollar signs and all, while a link's words keep it as math", () => {
  const alts = (text: string, parser = md) => {
    const found: (string | null | undefined)[] = [];
    walk(parser.parse(text) as unknown as MdNode, (node) => {
      if (node.type === 'image' || node.type === 'imageReference') found.push(node.alt);
    });
    return found;
  };
  assert.deepEqual(alts('![alt $w$ img](a.png) and ![$$x$$](b.png)'), ['alt $w$ img', '$$x$$']);
  assert.deepEqual(alts('![a *b* [c $x$](u) \\$5](i.png)'), ['a b c $x$ $5']);
  assert.deepEqual(alts('![by $y$ ref][r]\n\n[r]: i.png'), ['by $y$ ref']);
  assert.deepEqual(alts('![alt $w$ img](a.png) {props.x}', mdx), ['alt $w$ img']);
  assert.deepEqual(mathIn('[A $q$ link](#x) and [![alt $w$](i.png) $z$](#y)'), ['q', 'z']);
});

test('in a table, \\| inside math is a |, as GFM has it in code; \\\\ stays, and outside a table \\| is TeX', () => {
  assert.deepEqual(mathIn('| a | b |\n|---|---|\n| $\\|x\\|$ | $a \\\\ b \\\\\\| c$ |'), ['|x|', 'a \\\\ b \\\\| c']);
  assert.deepEqual(mathIn('| a |\n|---|\n| $$\\|y\\|$$ |', mdx), ['!|y|']);
  assert.deepEqual(mathIn('Outside a table, $\\|x\\|$ is a double bar.\n\n> | q |\n> |---|\n> | $\\|z\\|$ |'), ['\\|x\\|', '|z|']);
});

// ---- Hostile input ---------------------------------------------------------------------------------

test('many unclosed dollar signs and long runs of them take no time to read', (t) => {
  // Each about 50 KB, in one paragraph unless it says otherwise. Read one dollar sign at a time,
  // trying each as an opener to the end of the paragraph, the first would take minutes.
  const inputs: Record<string, string> = {
    'unclosed $ before numbers': '$1'.repeat(25_000),
    'unclosed $ after spaces': '$a '.repeat(17_000),
    'unclosed $ over lines': '$a\n'.repeat(5_000),
    'unclosed $$': '$$a $'.repeat(10_000),
    'a run of $': '$'.repeat(50_000),
    'runs of $ and letters': '$$$a'.repeat(12_000),
    'escaped $': '\\$'.repeat(25_000),
    'lines of $$, each a block': '$$\n'.repeat(17_000),
    'an unclosed block': `$$\n${'x\n'.repeat(25_000)}`,
    'pairs': '$a$ '.repeat(12_000),
    'a quote': '> $a\n'.repeat(5_000),
    'paragraphs': '$a\n\n'.repeat(12_000),
  };
  for (const [name, text] of Object.entries(inputs)) {
    for (const [kind, parser] of [['.md', md], ['.mdx', mdx]] as const) {
      // The faster of two, as a pause to collect garbage can land in either.
      let ms = Infinity;
      for (let round = 0; round < 2; round++) {
        const started = performance.now();
        parser.parse(text);
        ms = Math.min(ms, performance.now() - started);
      }
      t.diagnostic(`${name} (${kind}, ${Math.round(text.length / 1000)} KB): ${Math.round(ms)} ms`);
      assert.ok(ms < within(1000), `${name} in an ${kind} page took ${Math.round(ms)} ms`);
    }
  }
});
