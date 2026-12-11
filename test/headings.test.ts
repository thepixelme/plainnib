import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { buildSite, type SiteBuild } from '../src/build.ts';
import { MarkdownRenderer, type RenderedPage } from '../src/markdown/render.ts';
import { within } from './time.ts';

const FRONT = '---\ntitle: Page\n---\n\n'; // the body starts on line 5

let scratch: string;
before(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'plainnib-headings-'));
});
after(() => rm(scratch, { recursive: true, force: true }));

/** A renderer that keeps what it rendered, for the table of contents and the search sections. */
class Recorder extends MarkdownRenderer {
  pages = new Map<string, RenderedPage>();
  override async render(...args: Parameters<MarkdownRenderer['render']>): Promise<RenderedPage> {
    const rendered = await super.render(...args);
    this.pages.set(args[0].file, rendered);
    return rendered;
  }
}

/** Builds a site from a list of files, keeping what each page rendered to. */
async function buildFiles(files: Record<string, string>): Promise<{ build: SiteBuild; pages: Map<string, RenderedPage> }> {
  const dir = await mkdtemp(join(scratch, 'site-'));
  for (const [path, data] of Object.entries({ 'plainnib.json': '{ "title": "T", "url": "https://example.com/" }', ...files })) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), data);
  }
  const renderer = new Recorder();
  try {
    return { build: await buildSite(dir, { renderer }), pages: renderer.pages };
  } finally {
    await renderer.dispose();
  }
}

const fileOf = (build: SiteBuild, path: string) => {
  const data = build.files.get(path)?.data;
  assert.ok(data !== undefined, `${path} was not built`);
  return String(data);
};
const prose = (build: SiteBuild, path: string) => /<div class="prose">([^]*?)<\/div>\n<\/article>/.exec(fileOf(build, path))?.[1] ?? '';
const sideToc = (build: SiteBuild, path: string) =>
  [.../<aside class="toc"[^]*?<\/aside>/.exec(fileOf(build, path))?.[0].matchAll(/href="#([^"]*)"/g) ?? []].map((match) => match[1]);
const toc = (page: RenderedPage | undefined) => page?.toc.map((heading) => `${heading.depth}:${heading.id}:${heading.text}`);

const MARKS = [
  '# Guide',
  '',
  'Jump to [the CLI](#install) or [the contents](#contents).',
  '',
  '## Install the CLI [#install]',
  '',
  'Run it.',
  '',
  '## Old notes [!toc]',
  '',
  'Old text.',
  '',
  '## Contents only [#contents] [toc]',
  '',
  'Under contents.',
  '',
  '## Install',
  '',
  '### Deep `code` part [!toc] [#deep_part-2]',
  '',
  '## Escaped \\[toc]',
  '',
  'Last.',
  '',
].join('\n');

test('heading marks in a .md page set ids, and keep headings out of the table of contents or only in it', async () => {
  const { build, pages } = await buildFiles({ 'guide.md': MARKS });
  assert.deepEqual(build.warnings, []);
  const page = pages.get('guide.md');
  assert.deepEqual(toc(page), ['2:install:Install the CLI', '2:contents:Contents only', '2:install-1:Install', '2:escaped-toc:Escaped [toc]']);
  assert.deepEqual(sideToc(build, 'guide/index.html'), ['install', 'contents', 'install-1', 'escaped-toc']);

  const html = prose(build, 'guide/index.html');
  assert.match(html, /<h2 id="install">Install the CLI<a class="anchor" href="#install"/);
  assert.match(html, /<h2 id="old-notes">Old notes<a class="anchor"/);
  assert.match(html, /<p>Old text\.<\/p>\n<a id="contents"><\/a>\n<p>Under contents\.<\/p>/, 'a heading only in the contents leaves an empty anchor');
  assert.match(html, /<h2 id="install-1">Install<a class="anchor"/, 'an automatic id moves past the one set by hand');
  assert.match(html, /<h3 id="deep_part-2">Deep <code>code<\/code> part<a class="anchor"/);
  assert.match(html, /<h2 id="escaped-toc">Escaped \[toc\]<a class="anchor"/, 'an escaped mark stays as text');
  assert.doesNotMatch(html, /Contents only|\[#|\[!toc\]/);

  // The copy is the source with the marks taken out; a heading only in the contents leaves it altogether.
  assert.equal(
    fileOf(build, 'guide.md'),
    [
      '# Guide',
      '',
      'Jump to [the CLI](#install) or [the contents](#contents).',
      '',
      '## Install the CLI',
      '',
      'Run it.',
      '',
      '## Old notes',
      '',
      'Old text.',
      '',
      'Under contents.',
      '',
      '## Install',
      '',
      '### Deep `code` part',
      '',
      '## Escaped \\[toc]',
      '',
      'Last.',
      '',
    ].join('\n'),
  );
  assert.match(fileOf(build, 'llms-full.txt'), /\n## Install the CLI\n[^]*\n## Old notes\n[^]*\nOld text\.\n\nUnder contents\.\n/);

  // Search: a [!toc] heading is still searched, a [toc] heading isn't; its text joins the section before it.
  assert.deepEqual(
    page?.sections.map((section) => [section.id, section.heading, section.text]),
    [
      ['', '', 'Jump to the CLI or the contents.'],
      ['install', 'Install the CLI', 'Run it.'],
      ['old-notes', 'Old notes', 'Old text. Under contents.'],
      ['install-1', 'Install', ''],
      ['deep_part-2', 'Deep code part', ''],
      ['escaped-toc', 'Escaped [toc]', 'Last.'],
    ],
  );
  assert.doesNotMatch(fileOf(build, '_plainnib/search.json'), /Contents only|\[#|!toc/);
});

test('heading marks in an .mdx page work the same, inside components too', async () => {
  const source = [
    `${FRONT}## Install the CLI [#install]`,
    '',
    '<Tabs items={["a", "b"]}>',
    '<Tab>',
    '',
    '### In a tab [!toc]',
    '',
    'Tab text.',
    '',
    '</Tab>',
    '<Tab>',
    '',
    '### Only listed [toc]',
    '',
    '</Tab>',
    '</Tabs>',
    '',
    '## Install',
    '',
  ].join('\n');
  const { build, pages } = await buildFiles({ 'page.mdx': source });
  assert.deepEqual(build.warnings, []);
  assert.deepEqual(toc(pages.get('page.mdx')), ['2:install:Install the CLI', '3:only-listed:Only listed', '2:install-1:Install']);
  const html = prose(build, 'page/index.html');
  assert.match(html, /<h2 id="install">Install the CLI<a class="anchor"/);
  assert.match(html, /<h3 id="in-a-tab">In a tab<a class="anchor"/);
  assert.match(html, /<p class="tab-label">b<\/p><a id="only-listed"><\/a><\/div>/);
  const copy = fileOf(build, 'page.md');
  assert.match(copy, /\n## Install the CLI\n\n\*\*a\*\*\n\n### In a tab\n\nTab text\.\n\n\*\*b\*\*\n\n## Install\n/);
  assert.doesNotMatch(copy, /Only listed|\[#|toc\]/);
  assert.deepEqual(
    pages.get('page.mdx')?.sections.map((section) => section.heading),
    ['Install the CLI', 'In a tab', 'Install'],
  );
});

test('links from other pages to ids set by hand are checked like any other', async () => {
  const { build } = await buildFiles({
    'a.md': '# A\n\n[one](b.md#install) [two](b.md#nope) [three](b.md#listed) [four](b.md#install-the-cli)\n',
    'b.md': '# B\n\n## Install the CLI [#install]\n\n## Listed [toc]\n',
  });
  assert.deepEqual(build.warnings, [
    'a.md:3 links to #nope, but b.md has no heading or element with that id.',
    'a.md:3 links to #install-the-cli, but b.md has no heading or element with that id.',
  ]);
});

test('two ids set by hand the same stop the build, naming the file and line', async () => {
  await assert.rejects(
    buildFiles({ 'page.md': '# Page\n\n## One [#same]\n\nText.\n\n## Two [#same]\n' }),
    { message: 'page.md:7: the heading "Two" sets the id "same", which is already used at page.md:3. Each id on a page must be different.' },
  );
  await assert.rejects(
    buildFiles({ 'page.mdx': `${FRONT}<Accordions>\n<Accordion title="A" id="setup">x</Accordion>\n</Accordions>\n\n## Setup [#setup]\n` }),
    { message: 'page.mdx:9: the heading "Setup" sets the id "setup", which is already used at page.mdx:6:1. Each id on a page must be different.' },
  );
  // An automatic id never clashes: it moves past an id set by hand, wherever on the page that is.
  const { build } = await buildFiles({ 'page.mdx': `${FRONT}## Setup\n\n<div id="setup" />\n\n## Other [#setup-1]\n\n## Setup\n` });
  assert.deepEqual(build.warnings, []);
  assert.deepEqual([...prose(build, 'page/index.html').matchAll(/ id="([^"]*)"/g)].map((match) => match[1]), ['setup-2', 'setup', 'setup-1', 'setup-3']);
});

test('a bad id is a warning and stays as text; [toc] on a heading the contents don\'t list is a warning', async () => {
  const { build, pages } = await buildFiles({
    'page.md': '# Page\n\n## Spaces [#not ok]\n\n## Empty [#]\n\n## Dots [#a.b]\n\n#### Small [toc]\n\nText.\n',
  });
  assert.deepEqual(build.warnings, [
    'page.md:3: the heading id "not ok" can have only letters, digits, - and _, so [#not ok] is kept as text.',
    'page.md:5: [#] needs an id after the #, so it is kept as text.',
    'page.md:7: the heading id "a.b" can have only letters, digits, - and _, so [#a.b] is kept as text.',
    'page.md:9: [toc] puts a heading only in the table of contents, which lists only ## and ### headings, so "Small" (a #### heading) is shown nowhere.',
  ]);
  assert.deepEqual(toc(pages.get('page.md')), ['2:spaces-not-ok:Spaces [#not ok]', '2:empty-:Empty [#]', '2:dots-ab:Dots [#a.b]']);
  const html = prose(build, 'page/index.html');
  assert.match(html, /<h2 id="spaces-not-ok">Spaces \[#not ok\]<a/);
  assert.match(html, /<a id="small"><\/a>/);
  assert.doesNotMatch(html, /Small/);
  assert.match(fileOf(build, 'page.md'), /\n## Spaces \[#not ok\]\n[^]*\n## Dots \[#a\.b\]\n\nText\.\n$/);
  // Letters of any language are letters.
  const other = await buildFiles({ 'page.md': '# Page\n\n## Grüße [#grüße_2]\n' });
  assert.deepEqual(other.build.warnings, []);
  assert.deepEqual(toc(other.pages.get('page.md')), ['2:grüße_2:Grüße']);
});

test('a mark on its own, or one a link reference uses, stays as text', async () => {
  const { build, pages } = await buildFiles({ 'page.md': '# Page\n\n## [toc]\n\n## See [#ref]\n\n[#ref]: https://example.com/\n' });
  assert.deepEqual(build.warnings, []);
  assert.deepEqual(toc(pages.get('page.md')), ['2:toc:[toc]', '2:see-ref:See #ref']);
  assert.match(prose(build, 'page/index.html'), /<h2 id="see-ref">See <a href="https:\/\/example\.com\/">#ref<\/a>/);
});

test('<InlineTOC> lists the page\'s table of contents inside the page, and as a list of links in the copy', async () => {
  const source = [
    `${FRONT}Intro.`,
    '',
    '<InlineTOC items={toc}>Contents of this page</InlineTOC>',
    '',
    '### Before any section',
    '',
    '## Install the CLI [#install]',
    '',
    '### Steps',
    '',
    '## Old notes [!toc]',
    '',
    '### Old step',
    '',
    '## Contents only [toc]',
    '',
    '## Install',
    '',
    '<InlineTOC />',
    '',
  ].join('\n');
  const { build, pages } = await buildFiles({ 'page.mdx': source });
  assert.deepEqual(build.warnings, []);
  const list =
    '<ul><li><a href="#before-any-section">Before any section</a></li>' +
    '<li><a href="#install">Install the CLI</a><ul><li><a href="#steps">Steps</a></li><li><a href="#old-step">Old step</a></li></ul></li>' +
    '<li><a href="#contents-only">Contents only</a></li><li><a href="#install-1">Install</a></li></ul>';
  const html = prose(build, 'page/index.html');
  assert.ok(html.includes(`<details class="inline-toc" open><summary>Contents of this page</summary>${list}</details>`), html);
  assert.ok(html.includes(`<details class="inline-toc" open><summary>On this page</summary>${list}</details>`), html);
  assert.deepEqual(sideToc(build, 'page/index.html'), ['before-any-section', 'install', 'steps', 'old-step', 'contents-only', 'install-1']);

  const links = [
    '- [Before any section](#before-any-section)',
    '- [Install the CLI](#install)',
    '  - [Steps](#steps)',
    '  - [Old step](#old-step)',
    '- [Contents only](#contents-only)',
    '- [Install](#install-1)',
  ].join('\n');
  const copy = fileOf(build, 'page.md');
  assert.ok(copy.startsWith(`# Page\n\nIntro.\n\n${links}\n\n### Before any section\n`), copy);
  assert.ok(copy.endsWith(`\n## Install\n\n${links}\n`), copy);
  // It adds nothing to search: the headings are searched where they are.
  assert.deepEqual(
    pages.get('page.mdx')?.sections.map((section) => [section.heading, section.text]),
    [
      ['', 'Intro.'],
      ['Before any section', ''],
      ['Install the CLI', ''],
      ['Steps', ''],
      ['Old notes', ''],
      ['Old step', ''],
      ['Install', ''],
    ],
  );
});

test('<InlineTOC> on a page without headings shows nothing, and holds only its label', async () => {
  const { build } = await buildFiles({ 'page.mdx': `${FRONT}Text.\n\n<InlineTOC />\n` });
  assert.deepEqual(build.warnings, []);
  assert.equal(prose(build, 'page/index.html').trim(), '<p>Text.</p>');
  assert.equal(fileOf(build, 'page.md'), '# Page\n\nText.\n');
  await assert.rejects(buildFiles({ 'page.mdx': `${FRONT}<InlineTOC>\n\n## Inside\n\n</InlineTOC>\n` }), {
    message: 'page.mdx:7:1: <InlineTOC> holds only its label, as text, such as <InlineTOC>Contents</InlineTOC>.',
  });
  // `items` may hold anything, since it is never read; other attributes are warned about, as on any component.
  const other = await buildFiles({ 'page.mdx': `${FRONT}<InlineTOC items={toc.filter((x) => x.depth < 3)} open={false} />\n\n## A\n` });
  assert.deepEqual(other.build.warnings, ['page.mdx:5:1: <InlineTOC> has no "open" attribute, so it is ignored.']);
});

test('marks at the end of the page title are left out of the title', async () => {
  const { parsePage } = await import('../src/content/load.ts');
  assert.equal(parsePage('intro.md', '# Getting started [#start]\n\nText.\n')?.title, 'Getting started');
  assert.equal(parsePage('intro.md', '# Notes [!toc] [#n]\n')?.title, 'Notes');
  assert.equal(parsePage('intro.md', '# [toc]\n')?.title, '[toc]');
  assert.equal(parsePage('intro.md', '# Closed [#c] ##\n')?.title, 'Closed');
  assert.equal(parsePage('intro.md', '# A [b] [c[d] [toc]\n')?.title, 'A [b] [c[d]');
  assert.equal(parsePage('intro.md', '# Tight[toc]\n')?.title, 'Tight[toc]');
});

test('a long first heading is read for the title without slowing the build', async () => {
  const { parsePage } = await import('../src/content/load.ts');
  const headings = [`# a${' [#x]'.repeat(20_000)} z`, `# a${' '.repeat(50_000)}x`, `# a${' \t'.repeat(25_000)}x ##`];
  for (const heading of headings) {
    const started = performance.now();
    const page = parsePage('intro.md', `${heading}\n\nText.\n`);
    const ms = performance.now() - started;
    assert.ok(ms < within(100), `${JSON.stringify(heading.slice(0, 20))}… took ${Math.round(ms)} ms`);
    assert.equal(page?.body, '\nText.\n');
  }
});
