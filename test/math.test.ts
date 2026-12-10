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
import { mathSyntax } from '../src/markdown/math-syntax.ts';
import { walk, type MdNode } from '../src/markdown/nodes.ts';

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

/** A package that answers as Temml does: MathML, or an error with Temml's kind of message for "\bad". */
const FAKE_TEMML = {
  // The site's folder is its project, so Temml is found in its node_modules.
  'package.json': '{}',
  'node_modules/temml/package.json': JSON.stringify({ name: 'temml', version: '0.14.1', exports: { '.': { import: './fake.mjs' } } }),
  'node_modules/temml/fake.mjs': [
    'export default {',
    '  renderToString(tex, options) {',
    "    if (tex.includes('\\\\bad')) throw new Error(' Undefined control sequence: \\\\bad at position 3: \\n\\u0332x');",
    "    const shown = tex.replace(/&/g, '&amp;').replace(/</g, '&lt;');",
    '    return options.displayMode ? `<math display="block">${shown}</math>` : `<math>${shown}</math>`;',
    '  },',
    '};',
    '',
  ].join('\n'),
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
  // Math is left out of a heading's id, and shown as its TeX in the table of contents.
  assert.match(guide, /<h2 id="the-value">The <math>\\alpha<\/math> value<a class="anchor"/);
  assert.match(guide, /<a href="#the-value">The \\alpha value<\/a>/);
  assert.match(guide, /A bad one: <code>x \\bad<\/code>\.<\/p>/);
  assert.match(guide, /<pre[^>]*><code><span class="line"><span>\\bad<\/span><\/span><\/code><\/pre>/);
  assert.match(guide, /<link rel="stylesheet" href="\/_plainnib\/math\/math\.css">/);

  const more = String(site.files.get('more/index.html')?.data);
  assert.match(more, /Braces <math>\\\{x\\\}<\/math> and <kbd><math>k<\/math><\/kbd>\./);
  assert.match(more, /<div class="callout-content"><div class="math-display"><math display="block">z<\/math><\/div><\/div>/);
  assert.doesNotMatch(String(site.files.get('index.html')?.data), /math\.css/);

  const css = String(site.files.get('_plainnib/math/math.css')?.data);
  assert.match(css, /^\/\* Temml 0\.14\.1, MIT licence, Copyright \(c\) 2020 Ron Kok: its stylesheet Temml-Local\.css\. \*\/\nmath \{ font-family: math; \}\n\n\/\* plainnib:/);
  assert.match(css, /\.math-display \{/);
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
      assert.ok(ms < 1000, `${name} in an ${kind} page took ${Math.round(ms)} ms`);
    }
  }
});
