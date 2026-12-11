import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { buildSite } from '../src/build.ts';
import { siteUrls } from '../src/config.ts';
import { parsePage, type Page } from '../src/content/load.ts';
import type { LinkTargets } from '../src/markdown/links.ts';
import { parseMdx } from '../src/markdown/mdx.ts';
import type { EsNode, MdNode } from '../src/markdown/nodes.ts';
import { MarkdownRenderer, type RenderedPage } from '../src/markdown/render.ts';
import { readWhen } from '../src/markdown/show.ts';
import { within } from './time.ts';

/*
 * `{props.…}` and `<show when>`: what an .mdx page does with the values of the variant folders it
 * sits in. The pages here get their values set directly, as the variant folders will set them.
 */

const FRONT = '---\ntitle: Page\n---\n\n'; // the body starts on line 5
const fence = '```';
const ALLOWED = 'It may use only props.name, text in quotes, ===, !==, &&, ||, ! and brackets, because pages run no code.';

const renderer = new MarkdownRenderer();
const urls = siteUrls({ title: 'T', description: '', links: [], credit: true, lastUpdated: false, pageActions: true, codeCopy: true });
const targets: LinkTargets = { byFile: new Map(), byPath: new Map(), assets: new Set(), urls };
let scratch: string;
before(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'plainnib-show-'));
});
after(async () => {
  await renderer.dispose();
  await rm(scratch, { recursive: true, force: true });
});

/** Renders `guide/page.mdx` with these values, or none. */
async function render(body: string, props?: Record<string, string>, file = 'guide/page.mdx'): Promise<RenderedPage> {
  const page = parsePage(file, `${FRONT}${body}`) as Page;
  if (props) page.props = props;
  return renderer.render(page, targets, () => {});
}
/** The message a page fails with. */
async function failure(body: string, props?: Record<string, string>): Promise<string> {
  try {
    await render(body, props);
  } catch (error) {
    return (error as Error).message;
  }
  assert.fail('the page should not render');
}
const tocOf = (page: RenderedPage) => page.toc.map((heading) => `${heading.id}:${heading.text}`);
const ASTRO = { framework: 'astro', pm: 'pnpm' };
const NEXT = { framework: 'next', pm: 'npm' };

test('{props.name} writes the value as plain text', async () => {
  const page = await render('Use {props.framework} with {props.pm}.\n\n{props.framework}\n', ASTRO);
  assert.match(page.html, /<p>Use astro with pnpm\.<\/p>\n<p>astro<\/p>/);
  assert.match(page.markdown, /\nUse astro with pnpm\.\n\nastro\n/);
  assert.deepEqual(page.sections, [{ id: '', heading: '', text: 'Use astro with pnpm. astro' }]);
  const marked = await render('Use {props.framework}.\n', { framework: '*a* <b>x</b>' });
  assert.match(marked.html, /<p>Use \*a\* &#x3C;b>x&#x3C;\/b>\.<\/p>/, 'the value is text, not Markdown or HTML');
  assert.match(marked.markdown, /Use \\\*a\\\* \\<b>x\\<\/b>\./);
  const code = await render('`{props.framework}` stays as written in code.\n', ASTRO);
  assert.match(code.html, /<code>\{props.framework\}<\/code>/);
});

test('a heading takes the value before its id and the table of contents are made', async () => {
  const page = await render('## Install for {props.framework}\n\n## Set up {props.framework} [#setup]\n\nText.\n', ASTRO);
  assert.deepEqual(tocOf(page), ['install-for-astro:Install for astro', 'setup:Set up astro']);
  assert.match(page.html, /<h2 id="install-for-astro">Install for astro<a class="anchor"/);
  assert.match(page.html, /<h2 id="setup">Set up astro<a class="anchor"/);
  assert.match(page.markdown, /## Install for astro\n\n## Set up astro\n/);
  assert.deepEqual(page.sections.map((section) => `${section.id}:${section.heading}`), ['install-for-astro:Install for astro', 'setup:Set up astro']);
  const next = await render('## Install for {props.framework}\n', NEXT);
  assert.deepEqual(tocOf(next), ['install-for-next:Install for next']);
});

test('an attribute written as {props.name} takes the value', async () => {
  const page = await render(
    [
      '<Callout title={props.framework}>Hi.</Callout>',
      '',
      '<Tabs>',
      '<Tab value={props.pm}>Run it.</Tab>',
      '</Tabs>',
      '',
      'See <abbr title={props.framework}>this</abbr>.',
      '',
    ].join('\n'),
    ASTRO,
  );
  assert.match(page.html, /<p class="callout-title">astro<\/p><p>Hi\.<\/p>/);
  assert.match(page.html, /<button type="button" id="lg-tabs-1-tab-0" aria-controls="lg-tabs-1-0">pnpm<\/button>/);
  assert.match(page.html, /<abbr title="astro">this<\/abbr>/);
  assert.match(page.markdown, /> \*\*astro\*\*\n>\n> Hi\.\n\n\*\*pnpm\*\*\n\nRun it\.\n/);
});

const BLOCKS = [
  'Shared.',
  '',
  "<show when={props.framework === 'astro'}>",
  'Add the integration to `astro.config.mjs`.',
  '</show>',
  '',
  "<show when={props.framework !== 'astro'}>",
  'Edit `next.config.js`.',
  '</show>',
  '',
  "Run <show when={props.pm === 'pnpm'}>pnpm dev</show><show when={props.pm === 'npm'}>npm run dev</show> now.",
  '',
].join('\n');

test('<show> around a block or inline text is unwrapped when its condition holds, and taken out when not', async () => {
  const astro = await render(BLOCKS, ASTRO);
  assert.equal(astro.html, '<p>Shared.</p>\n<p>Add the integration to <code>astro.config.mjs</code>.</p>\n<p>Run pnpm dev now.</p>');
  assert.match(astro.markdown, /Shared\.\n\nAdd the integration to `astro\.config\.mjs`\.\n\nRun pnpm dev now\.\n$/);
  const next = await render(BLOCKS, NEXT);
  assert.equal(next.html, '<p>Shared.</p>\n<p>Edit <code>next.config.js</code>.</p>\n<p>Run npm run dev now.</p>');
  assert.doesNotMatch(next.markdown, /astro|pnpm/);
  assert.doesNotMatch(next.sections.map((section) => section.text).join(' '), /astro|pnpm/);
});

test('a paragraph whose only words are hidden is left out', async () => {
  const page = await render("A.\n\n<show when={props.framework === 'next'}>Next only.</show>\n\nB.\n", ASTRO);
  assert.equal(page.html, '<p>A.</p>\n<p>B.</p>');
});

test('<show> works around steps, and the steps shown are numbered in order', async () => {
  const body = [
    '<Steps>',
    '<Step>',
    '',
    '### Install',
    '',
    '</Step>',
    "<show when={props.framework === 'astro'}>",
    '<Step>',
    '',
    '### Add the integration',
    '',
    '</Step>',
    '</show>',
    '<Step>',
    '',
    '### Run',
    '',
    '</Step>',
    '</Steps>',
    '',
  ].join('\n');
  const astro = await render(body, ASTRO);
  assert.equal(astro.html.match(/class="step"/g)?.length, 3);
  assert.match(astro.markdown, /1\. ### Install\n\n2\. ### Add the integration\n\n3\. ### Run\n/);
  const next = await render(body, NEXT);
  assert.equal(next.html.match(/class="step"/g)?.length, 2);
  assert.match(next.markdown, /1\. ### Install\n\n2\. ### Run\n/);
  assert.deepEqual(tocOf(next), ['install:Install', 'run:Run']);
});

test('<show> works around tabs, which keep their labels from items and the tab defaultIndex names', async () => {
  const body = [
    "<Tabs items={['npm', 'pnpm', 'yarn']} defaultIndex={2}>",
    '<Tab>npm i</Tab>',
    "<show when={props.pm === 'pnpm'}><Tab>pnpm add</Tab></show>",
    '<Tab>yarn add</Tab>',
    '</Tabs>',
    '',
  ].join('\n');
  const buttons = (page: RenderedPage) => [...page.html.matchAll(/<button[^>]*>([^<]*)<\/button>/g)].map((match) => match[1]);
  const selected = (page: RenderedPage) => /data-value="([^"]*)" data-selected=""/.exec(page.html)?.[1];
  const pnpm = await render(body, ASTRO);
  assert.deepEqual(buttons(pnpm), ['npm', 'pnpm', 'yarn']);
  assert.equal(selected(pnpm), 'yarn');
  const npm = await render(body, NEXT);
  assert.deepEqual(buttons(npm), ['npm', 'yarn'], 'the tab after a hidden one keeps its own label');
  assert.equal(selected(npm), 'yarn');
  assert.match(npm.markdown, /\*\*npm\*\*\n\nnpm i\n\n\*\*yarn\*\*\n\nyarn add\n/);

  // When the tab defaultIndex names is hidden, the next one shown opens.
  const hiddenDefault = await render(body.replace('defaultIndex={2}', 'defaultIndex={1}'), NEXT);
  assert.equal(selected(hiddenDefault), 'yarn');
});

test('a tab group with one tab left is kept, and one with none is left out', async () => {
  const body = [
    'Before.',
    '',
    '<Tabs>',
    "<show when={props.framework === 'astro'}>",
    '<Tab value="astro.config.mjs">Astro config.</Tab>',
    '</show>',
    "<show when={props.framework === 'next'}>",
    '<Tab value="next.config.js">Next config.</Tab>',
    '</show>',
    '</Tabs>',
    '',
    'After.',
    '',
  ].join('\n');
  const one = await render(body, ASTRO);
  assert.match(one.html, /<div class="tab-list"><button type="button" id="lg-tabs-1-tab-0" aria-controls="lg-tabs-1-0">astro\.config\.mjs<\/button><\/div>/);
  assert.doesNotMatch(one.html, /Next config/);
  assert.match(one.markdown, /Before\.\n\n\*\*astro\.config\.mjs\*\*\n\nAstro config\.\n\nAfter\.\n/);
  const none = await render(body, { framework: 'remix' });
  assert.equal(none.html, '<p>Before.</p>\n<p>After.</p>');
  assert.match(none.markdown, /Before\.\n\nAfter\.\n$/);
});

test('<show> works around code blocks in a tab group', async () => {
  const body = [
    `${fence}bash tab="npm"`,
    'npm i plainnib',
    fence,
    '',
    "<show when={props.pm === 'pnpm'}>",
    `${fence}bash tab="pnpm"`,
    'pnpm add plainnib',
    fence,
    '</show>',
    '',
    `${fence}bash tab="yarn"`,
    'yarn add plainnib',
    fence,
    '',
  ].join('\n');
  const tabsOf = (page: RenderedPage) => [...page.html.matchAll(/<div class="tabs code-tabs">[^]*?<\/div>/g)].map((group) => [...group[0].matchAll(/<button[^>]*>([^<]*)</g)].map((match) => match[1]));
  const pnpm = await render(body, ASTRO);
  assert.deepEqual(tabsOf(pnpm), [['npm', 'pnpm', 'yarn']], 'the blocks inside and around <show> make one group');
  const npm = await render(body, NEXT);
  assert.deepEqual(tabsOf(npm), [['npm', 'yarn']]);
  assert.doesNotMatch(npm.html + npm.markdown, /pnpm/);

  // A package-install block, which makes its own tabs, can be shown or hidden whole.
  const install = `<show when={props.framework === 'astro'}>\n${fence}package-install\nplainnib\n${fence}\n</show>\n`;
  assert.match((await render(install, ASTRO)).html, /<div class="tabs code-tabs" data-group-id="package-manager" data-persist="">/);
  assert.equal((await render(install, NEXT)).html, '');
});

test('<show> can be nested, and when can join conditions with &&, ||, ! and brackets', async () => {
  const body = [
    "<show when={props.framework === 'astro'}>",
    'Astro.',
    '',
    "<show when={((props.pm) === ('pnpm'))}>",
    'Astro with pnpm.',
    '</show>',
    '</show>',
    '',
    "<show when={!(props.framework === 'next' || props.framework === 'remix') && props.pm !== 'npm'}>",
    'Neither Next nor Remix, and not npm.',
    '</show>',
    '',
    "<show when={'astro' === props.framework && (props.pm === 'npm' || props.pm === 'yarn')}>",
    'Never with pnpm.',
    '</show>',
    '',
  ].join('\n');
  const words = async (props: Record<string, string>) => (await render(body, props)).html.replace(/<\/?p>/g, '').split('\n').filter(Boolean);
  assert.deepEqual(await words(ASTRO), ['Astro.', 'Astro with pnpm.', 'Neither Next nor Remix, and not npm.']);
  assert.deepEqual(await words({ framework: 'astro', pm: 'yarn' }), ['Astro.', 'Neither Next nor Remix, and not npm.', 'Never with pnpm.']);
  assert.deepEqual(await words({ framework: 'remix', pm: 'pnpm' }), []);
  assert.deepEqual(await words(NEXT), []);
});

test('hidden headings are out of the table of contents, the ids, the Markdown copy and search', async () => {
  const body = [
    '## Setup',
    '',
    'Shared words.',
    '',
    "<show when={props.framework === 'next'}>",
    '',
    '## Next only [#next-only]',
    '',
    'Next words.',
    '',
    '</show>',
    '',
    "<show when={props.framework === 'astro'}>",
    '',
    '## Setup',
    '',
    'Astro words.',
    '',
    '</show>',
    '',
  ].join('\n');
  const astro = await render(body, ASTRO);
  assert.deepEqual(tocOf(astro), ['setup:Setup', 'setup-1:Setup']);
  assert.doesNotMatch(astro.html + astro.markdown + JSON.stringify(astro.sections), /Next|next-only/);
  assert.ok(!astro.ids.has('next-only'));
  const next = await render(body, NEXT);
  assert.deepEqual(tocOf(next), ['setup:Setup', 'next-only:Next only']);
  assert.doesNotMatch(next.html + next.markdown + JSON.stringify(next.sections), /Astro|setup-1/);
  assert.deepEqual(next.sections.map((section) => section.heading), ['Setup', 'Next only']);
  // Hidden content sets no ids, so two variants can use the same one.
  const twice = [
    '<Tabs>',
    "<show when={props.framework === 'astro'}>",
    '<Tab value="Astro" id="setup">A.</Tab>',
    '</show>',
    "<show when={props.framework === 'next'}>",
    '<Tab value="Next" id="setup">B.</Tab>',
    '</show>',
    '</Tabs>',
    '',
  ].join('\n');
  assert.match((await render(twice, ASTRO)).html, /<div class="tab-panel" id="setup" data-value="Astro" data-selected="">/);
  assert.match((await render(twice, NEXT)).html, /<div class="tab-panel" id="setup" data-value="Next" data-selected="">/);
});

test('hidden content never reaches the llms files or search, and an included .mdx file reads the page\'s values', async () => {
  const dir = await mkdtemp(join(scratch, 'site-'));
  const files: Record<string, string> = {
    'plainnib.json': '{ "title": "T", "url": "https://example.com/" }',
    'index.md': '# Home\n',
    'guide.mdx': [
      '---',
      'title: Guide',
      '---',
      '',
      '## For {props.framework}',
      '',
      "<show when={props.framework === 'next'}>",
      '',
      '## Secret heading',
      '',
      'Secret words.',
      '',
      '</show>',
      '',
      '<include>./_part.mdx</include>',
      '',
    ].join('\n'),
    '_part.mdx': "Included for {props.framework}.\n\n<show when={props.framework === 'next'}>Secret part.</show>\n",
  };
  for (const [path, data] of Object.entries(files)) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), data);
  }
  /** Renders every page as if it sat in a [framework] folder with the value astro. */
  class Astro extends MarkdownRenderer {
    override render(...[page, ...rest]: Parameters<MarkdownRenderer['render']>): Promise<RenderedPage> {
      return super.render({ ...page, props: { framework: 'astro' } }, ...rest);
    }
  }
  const astro = new Astro();
  try {
    const site = await buildSite(dir, { renderer: astro });
    const file = (path: string) => String(site.files.get(path)?.data ?? '');
    for (const path of ['llms-full.txt', 'guide.md', '_plainnib/search.json', 'guide/index.html']) {
      assert.match(file(path), /For astro/, path);
      assert.match(file(path), /Included for astro/, path);
      assert.doesNotMatch(file(path), /Secret/, path);
    }
  } finally {
    await astro.dispose();
  }
});

test('.md pages are plain Markdown: props and <show> mean nothing there', async () => {
  const page = await render("Use {props.framework}.\n\n<show when={props.framework === 'next'}>Kept.</show>\n", ASTRO, 'guide/page.md');
  assert.match(page.html, /<p>Use \{props.framework\}\.<\/p>/);
  assert.match(page.html, /Kept\./);
  assert.match(page.markdown, /Use \{props.framework\}\.\n\n<show when=\{props.framework === 'next'\}>Kept\.<\/show>\n/);
});

test('a page outside variant folders has no values to read', async () => {
  assert.equal(
    await failure('Use {props.framework}.\n'),
    'guide/page.mdx:5:5: {props.framework} asks for the value "framework", but this page isn\'t inside a [name] folder, so it has no values. ' +
      'Values come from the folders a page sits in, such as [framework]/.',
  );
  assert.equal(
    await failure("<show when={props.framework === 'astro'}>\nAstro.\n</show>\n"),
    'guide/page.mdx:5:13: "when" on <show> asks for the value "framework", but this page isn\'t inside a [name] folder, so it has no values. ' +
      'Values come from the folders a page sits in, such as [framework]/.',
  );
});

test('a name the page doesn\'t have stops the build, in text, attributes and when, shown or hidden', async () => {
  const tail = 'but this page has only "framework" and "pm". Each is named after its folder, without the brackets: [framework]/ gives props.framework.';
  assert.equal(await failure('Hello\n\n## For {props.lang}\n', ASTRO), `guide/page.mdx:7:8: {props.lang} asks for the value "lang", ${tail}`);
  assert.equal(await failure('<Callout title={props.lang}>Hi.</Callout>\n', ASTRO), `guide/page.mdx:5:10: "title" on <Callout> asks for the value "lang", ${tail}`);
  assert.equal(await failure("<show when={props.lang === 'en'}>Hi.</show>\n", ASTRO), `guide/page.mdx:5:13: "when" on <show> asks for the value "lang", ${tail}`);
  // Hidden content is checked too, so the mistake stops every variant's build.
  assert.equal(
    await failure("<show when={props.framework === 'next'}>\n{props.lang}\n</show>\n", ASTRO),
    `guide/page.mdx:6:1: {props.lang} asks for the value "lang", ${tail}`,
  );
  assert.equal(
    await failure("<show when={props.framework === 'next'}>\n<show when={props.lang === 'en'}>Hi.</show>\n</show>\n", ASTRO),
    `guide/page.mdx:6:13: "when" on <show> asks for the value "lang", ${tail}`,
  );
  // Both sides of && are read, though the first is false.
  assert.equal(
    await failure("<show when={props.framework === 'next' && props.lang === 'en'}>Hi.</show>\n", ASTRO),
    `guide/page.mdx:5:43: "when" on <show> asks for the value "lang", ${tail}`,
  );
  const inherited = await failure('Use {props.toString}.\n', ASTRO);
  assert.match(inherited, /asks for the value "toString"/);
});

test('when may use only props.name, text in quotes, ===, !==, &&, ||, ! and brackets', async () => {
  const props = { a: 'b' };
  const cases: [string, string][] = [
    ["props.a.startsWith('b')", "5:13: \"when\" on <show> can't use props.a.startsWith('b'), which calls a function."],
    ["props.a + 'x'", "5:13: \"when\" on <show> can't use + in props.a + 'x'."],
    ['props.a === 1', "5:25: \"when\" on <show> can't use the number 1; write text in quotes, such as '1'."],
    ['1', "5:13: \"when\" on <show> can't use the number 1; write text in quotes, such as '1'."],
    ["props['a'] === 'b'", "5:13: \"when\" on <show> can't use props['a']; write props.a."],
    ["props.a == 'b'", "5:13: \"when\" on <show> can't use == in props.a == 'b'; write === instead."],
    ["props.a === props.a", "5:13: \"when\" on <show> can't use props.a === props.a: === and !== compare one props.name with one text in quotes, such as props.framework === 'astro'."],
    ["!props.a === 'b'", "5:13: \"when\" on <show> can't use !props.a === 'b': === and !== compare one props.name with one text in quotes, such as props.framework === 'astro'."],
    ["props.a ?? 'b'", "5:13: \"when\" on <show> can't use ?? in props.a ?? 'b'."],
    ['props', "5:13: \"when\" on <show> can't use props on its own; name one value, such as props.framework."],
    ['window.a', "5:13: \"when\" on <show> can't use window.a; only props.name can be read, such as props.framework."],
    ["props.a ? 'x' : ''", "5:13: \"when\" on <show> can't use props.a ? 'x' : ''."],
    ['`b`', "5:13: \"when\" on <show> can't use the template `b`; write text in 'quotes' or \"quotes\"."],
    ["props.a === 'b' && (() => true)", "5:33: \"when\" on <show> can't use () => true, which is a function."],
  ];
  for (const [when, message] of cases) {
    assert.equal(await failure(`<show when={${when}}>Hi.</show>\n`, props), `guide/page.mdx:${message} ${ALLOWED}`, when);
  }
  // A long part is cut short.
  const long = await failure(`<show when={props.a === 'b' && ${"f('x') + ".repeat(20)}1}>Hi.</show>\n`, props);
  assert.match(long, /can't use \+ in f\('x'\) \+ f\('x'\) [^]{20,45}\.\.\.\. It may use only/);
});

test('<show> needs a when written in braces, and takes nothing else', async () => {
  const example = "such as <show when={props.framework === 'astro'}>.";
  const props = { a: 'b' };
  assert.equal(await failure('<show>\nHi.\n</show>\n', props), `guide/page.mdx:5:1: <show> needs a "when", ${example}`);
  assert.equal(await failure('Say <show>hi</show>.\n', props), `guide/page.mdx:5:5: <show> needs a "when", ${example}`);
  assert.equal(await failure("<show when={props.a === 'b'} if=\"x\">Hi.</show>\n", props), `guide/page.mdx:5:30: <show> takes only "when", not "if", ${example}`);
  assert.equal(await failure('<show when="astro">Hi.</show>\n', props), `guide/page.mdx:5:7: "when" on <show> needs a condition in braces, ${example}`);
  assert.equal(await failure('<show when>Hi.</show>\n', props), `guide/page.mdx:5:7: "when" on <show> needs a condition in braces, ${example}`);
  assert.equal(
    await failure("<show when={props.a === 'b'} when={props.a === 'c'}>Hi.</show>\n", props),
    'guide/page.mdx:5:30: <show> has "when" twice. Join the conditions with && or || in one "when".',
  );
  assert.equal(
    await failure('<show {...props}>Hi.</show>\n', props),
    "guide/page.mdx:5:1: <show> takes its attributes one by one; {...} can't be used, because pages run no code.",
  );
});

test('anything but props.name on its own in {…} is still code', async () => {
  const props = { a: 'b' };
  const hint = ' Only props.name on its own is read, as the value of the [name] folder the page sits in.';
  assert.equal(
    await failure("Use {props.a + 'x'}.\n", props),
    `guide/page.mdx:5:5: a {…} expression is code, and plainnib pages run no code. Write the text out, or use {/* … */} for a comment.${hint}`,
  );
  assert.equal(
    await failure('Use {name}.\n', props),
    'guide/page.mdx:5:5: a {…} expression is code, and plainnib pages run no code. Write the text out, or use {/* … */} for a comment.',
    'the hint is only for code that reads props',
  );
  assert.equal(
    await failure("<Callout title={props.a.toUpperCase()}>Hi.</Callout>\n", props),
    'guide/page.mdx:5:10: the value of "title" is code, and plainnib pages run no code: it calls a function. ' +
      `Use plain data: text ("…"), numbers ({2}), true, false, null, lists ({['a', 'b']}) and objects ({{ a: 1 }}).${hint}`,
  );
});

test('a when with deep brackets or many terms is read quickly', async () => {
  const props = { a: 'b' };
  const nested = (depth: number) => `${'('.repeat(depth)}props.a === 'b'${')'.repeat(depth)}`;
  const many = (terms: number) => Array.from({ length: terms }, (_, i) => (i % 2 ? `!(props.a !== 'b')` : `props.a === 'b'`)).join(' && ');
  for (const when of [nested(200), many(500), `!${nested(200)} || ${many(500)}`]) {
    const start = performance.now();
    const page = await render(`<show when={${when}}>Shown.</show>\n`, props);
    const took = performance.now() - start;
    assert.equal(page.html, '<p>Shown.</p>');
    assert.ok(took < within(500), `a page with a when of ${when.length} characters took ${Math.round(took)} ms`);
  }
  // The reader itself takes time in step with the condition's length. (The MDX parser before it
  // takes longer for long expressions, in any attribute.)
  for (const when of [nested(800), many(2000)]) {
    const page = parsePage('page.mdx', `<show when={${when}}>Shown.</show>\n`) as Page;
    const expression = onlyExpression(parseMdx(page));
    const start = performance.now();
    assert.equal(readWhen(expression, page.body, () => 'b'), true);
    const took = performance.now() - start;
    assert.ok(took < within(50), `reading a when of ${when.length} characters took ${Math.round(took)} ms`);
  }
});

/** The expression of the first attribute of the first element in a tree, written inline. */
function onlyExpression(tree: MdNode): EsNode {
  const element = tree.children?.[0]?.children?.[0];
  const value = element?.attributes?.[0]?.value;
  const expression = typeof value === 'object' ? value?.data?.estree?.body[0]?.expression : undefined;
  assert.ok(expression, 'the page has an attribute written in braces');
  return expression;
}
