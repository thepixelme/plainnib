import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildSite, type SiteBuild } from '../src/build.ts';
import { findRegion, readIncludeTag } from '../src/markdown/include.ts';
import { MarkdownRenderer, type RenderedPage } from '../src/markdown/render.ts';
import { within } from './time.ts';

const FIXTURE = fileURLToPath(new URL('./fixtures/include', import.meta.url));
const FRONT = '---\ntitle: Page\n---\n\n'; // the body starts on line 5

let scratch: string;
before(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'plainnib-include-'));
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

async function buildWith(folder: string): Promise<{ build: SiteBuild; pages: Map<string, RenderedPage> }> {
  const renderer = new Recorder();
  try {
    return { build: await buildSite(folder, { renderer }), pages: renderer.pages };
  } finally {
    await renderer.dispose();
  }
}

/** Writes a content folder from a list of files, inside a folder of its own so `..` has somewhere to go. */
async function site(files: Record<string, string>): Promise<string> {
  const outer = await mkdtemp(join(scratch, 'outer-'));
  const dir = join(outer, 'content');
  for (const [path, data] of Object.entries({ 'plainnib.json': '{ "title": "T", "url": "https://example.com/" }', ...files })) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), data);
  }
  return dir;
}

const fileOf = (build: SiteBuild, path: string) => {
  const data = build.files.get(path)?.data;
  assert.ok(data !== undefined, `${path} was not built`);
  return String(data);
};
const prose = (build: SiteBuild, path: string) => /<div class="prose">([^]*?)<\/div>\n<\/article>/.exec(fileOf(build, path))?.[1] ?? '';
const toc = (page: RenderedPage | undefined) => page?.toc.map((heading) => `${heading.depth}:${heading.id}:${heading.text}`);
/** Every file of a build as text, to check something never reaches the site. */
const everything = (build: SiteBuild) => [...build.files.values()].map((file) => String(file.data ?? '')).join('\n');

test('a .md page includes a whole file, a section, a code region and a code file, with nested includes', async () => {
  const { build, pages } = await buildWith(FIXTURE);
  assert.deepEqual(build.warnings, []);
  const html = prose(build, 'index.html');

  // A whole file, its frontmatter left out, its links and image read from where it is.
  assert.match(html, /<h2 id="prerequisites">Prerequisites<a class="anchor"/);
  assert.match(html, /<p>You need Node 24\. See <a href="\/guides\/start\/">the start guide<\/a> and <img src="\/_snippets\/diagram\.svg" alt="a diagram" width="8" height="8" loading="lazy" decoding="async">\.<\/p>/);
  assert.doesNotMatch(html, /Not a page|&#x3C;include|<include/);

  // A section, by its automatic id: the heading and what is under it, up to the next heading of its level.
  assert.match(html, /<h2 id="set-the-port">Set the port<a[^]*<h3 id="port-range">Port range<a[^]*From 1 to 65535\./);
  // A section by an id set with [#id].
  assert.match(html, /<h2 id="limits">Other limits<a class="anchor"[^]*?<p>At most 10\.<\/p>/);
  assert.doesNotMatch(html, /Options|Not included|id="after"/);

  // A code region: only the lines between #region and #endregion.
  const blocks = [...html.matchAll(/<figure class="code-block">[^]*?<\/figure>/g)].map((match) => match[0]);
  assert.equal(blocks.length, 2);
  const region = blocks[0]?.replace(/<[^>]+>/g, '') ?? '';
  assert.match(region, /export const options = \{\n {2}port: 4180,\n\};/);
  assert.doesNotMatch(region, /import|#region|#endregion|export default/);
  // A whole code file, with lang and meta.
  assert.match(blocks[1] ?? '', /<figcaption class="code-title">config\.js<\/figcaption><pre class="[^"]*line-numbers/);
  assert.match(blocks[1]?.replace(/<[^>]+>/g, '') ?? '', /^config\.jsimport \{ defaults \}[^]*export default options;Copy code$/);

  // An include in a list stays in the list; an include inside an include works, links read from the innermost file.
  assert.match(html, /<li>\n<p>In a list:<\/p>\n<p>A note in a list\.<\/p>\n<p>Second paragraph\.<\/p>\n<\/li>/);
  assert.match(html, /<h2 id="outer">Outer<a[^]*<h3 id="inner-part">Inner part<a[^]*<a href="\/guides\/start\/">a link<\/a>/);

  // Headings from included files are in the table of contents and in search.
  const page = pages.get('index.md');
  assert.deepEqual(toc(page), [
    '2:prerequisites:Prerequisites',
    '2:configure:Configure',
    '2:set-the-port:Set the port',
    '3:port-range:Port range',
    '2:limits:Other limits',
    '2:outer:Outer',
    '3:inner-part:Inner part',
  ]);
  assert.deepEqual(
    page?.sections.map((section) => [section.id, section.text]),
    [
      ['', 'Intro text.'],
      ['prerequisites', 'You need Node 24. See the start guide and a diagram.'],
      ['configure', ''],
      ['set-the-port', 'Use port.'],
      ['port-range', 'From 1 to 65535.'],
      [
        'limits',
        'At most 10. export const options = { port: 4180, }; config.js import { defaults } from \'./defaults\'; // #region options export const options = { port: 4180, }; // #endregion export default options; In a list: A note in a list. Second paragraph.',
      ],
      ['outer', ''],
      ['inner-part', 'Text from deep inside, with a link.'],
    ],
  );

  // The Markdown copy shows the content, not the tags, with links made full and the list kept together.
  assert.equal(
    fileOf(build, 'index.md'),
    [
      '# Home',
      '',
      'Intro text.',
      '',
      '## Prerequisites',
      '',
      'You need Node 24. See [the start guide](https://example.com/guides/start.md) and ![a diagram](https://example.com/_snippets/diagram.svg).',
      '',
      '## Configure',
      '',
      '## Set the port',
      '',
      'Use `port`.',
      '',
      '### Port range',
      '',
      'From 1 to 65535.',
      '',
      '## Other limits',
      '',
      'At most 10.',
      '',
      '```ts',
      'export const options = {',
      '  port: 4180,',
      '};',
      '```',
      '',
      '**config.js**',
      '',
      '```js',
      "import { defaults } from './defaults';",
      '',
      '// #region options',
      'export const options = {',
      '  port: 4180,',
      '};',
      '// #endregion',
      '',
      'export default options;',
      '```',
      '',
      '- In a list:',
      '',
      '  A note in a list.',
      '',
      '  Second paragraph.',
      '',
      '## Outer',
      '',
      '### Inner part',
      '',
      'Text from deep inside, with [a link](https://example.com/guides/start.md).',
      '',
    ].join('\n'),
  );
  assert.match(fileOf(build, 'llms-full.txt'), /## Prerequisites\n\nYou need Node 24\./);
  assert.match(fileOf(build, '_plainnib/search.json'), /Text from deep inside/);
});

test('a snippet included from a page in another folder keeps its links and image', async () => {
  const { build } = await buildWith(FIXTURE);
  const html = prose(build, 'guides/start/index.html');
  assert.match(html, /<p>You need Node 24\. See <a href="\/guides\/start\/">the start guide<\/a> and <img src="\/_snippets\/diagram\.svg" alt="a diagram" width="8" height="8" loading="lazy" decoding="async">\.<\/p>/);
  assert.match(fileOf(build, 'guides/start.md'), /\]\(https:\/\/example\.com\/_snippets\/diagram\.svg\)/);
  // The image in the `_` folder is copied with the site, so the link works.
  assert.ok(build.files.has('_snippets/diagram.svg'));
});

test('an .mdx page includes an .mdx file by <section id> and by heading, and a .md file', async () => {
  const { build, pages } = await buildWith(FIXTURE);
  const html = prose(build, 'guides/components/index.html');
  assert.match(html, /^<h2 id="install">Install<a class="anchor"[^]*<div class="callout callout-info"[^]*Run the installer\./);
  assert.match(html, /<h2 id="configure">Configure it<a class="anchor"[^]*See <a href="\/guides\/start\/">the start<\/a>\./);
  assert.match(html, /<h2 id="prerequisites">Prerequisites[^]*<img src="\/_snippets\/diagram\.svg" alt="a diagram" width="8" height="8" loading="lazy" decoding="async">/);
  assert.doesNotMatch(html, /Setup|Hidden|<section|include/);
  assert.deepEqual(toc(pages.get('guides/components.mdx')), ['2:install:Install', '2:configure:Configure it', '2:prerequisites:Prerequisites']);
  assert.equal(
    fileOf(build, 'guides/components.md'),
    [
      '# Components',
      '',
      '## Install',
      '',
      '> **Note**',
      '>',
      '> Run the installer.',
      '',
      '## Configure it',
      '',
      'Set things in `plainnib.json`. See [the start](https://example.com/guides/start.md).',
      '',
      '## Prerequisites',
      '',
      'You need Node 24. See [the start guide](https://example.com/guides/start.md) and ![a diagram](https://example.com/_snippets/diagram.svg).',
      '',
    ].join('\n'),
  );
  assert.deepEqual(
    pages.get('guides/components.mdx')?.sections.map((section) => section.heading),
    ['Install', 'Configure it', 'Prerequisites'],
  );
});

test('a section inside <show> is included only where it shows, in the page, its Markdown copy and search', async () => {
  const dir = await site({
    'index.md': '# Home\n',
    'guides/[framework]/_meta.json': '{ "staticParams": [{ "framework": "next" }, { "framework": "astro" }] }',
    'guides/[framework]/install.mdx': [
      '---',
      'title: Install',
      '---',
      '',
      'Steps for {props.framework}.',
      '',
      '<include>./_parts.mdx#setup</include>',
      '',
      '<include>./_parts.mdx#astro-only</include>',
      '',
      '<include>./_parts.mdx#steps</include>',
      '',
      '<include>./_parts.mdx#nowhere</include>',
      '',
    ].join('\n'),
    'guides/[framework]/_parts.mdx': [
      "<show when={props.framework === 'astro'}>",
      '<section id="setup">',
      'Astro setup words.',
      '</section>',
      '</show>',
      '',
      "<show when={props.framework === 'astro'}>",
      '## Astro only',
      '',
      'Astro heading words.',
      '</show>',
      '',
      // The same heading in each variant: each page includes the one it shows, by the id it has there.
      "<show when={props.framework === 'next'}>",
      '## Steps',
      '',
      'Next steps words.',
      '</show>',
      '',
      "<show when={props.framework === 'astro'}>",
      '## Steps',
      '',
      'Astro steps words.',
      '</show>',
      '',
    ].join('\n'),
  });
  const build = await buildSite(dir);
  // A section hidden on a page gives nothing there, quietly; one no variant has still warns.
  assert.deepEqual(build.warnings, [
    'guides/[framework]/install.mdx:13:1: <include>./_parts.mdx#nowhere</include> names the section "nowhere", ' +
      'but guides/[framework]/_parts.mdx has no heading or <section> with that id.',
  ]);
  const search = Object.values((JSON.parse(fileOf(build, '_plainnib/search.json')) as { index: { storedFields: Record<string, { path: string; text: string }> } }).index.storedFields);
  const searched = (path: string) => search.filter((section) => section.path === path).map((section) => section.text).join('\n');

  const nextCopy = fileOf(build, 'guides/next/install.md');
  for (const output of [prose(build, 'guides/next/install/index.html'), nextCopy, searched('guides/next/install')]) {
    assert.match(output, /Steps for next\.[^]*Next steps words\./);
    assert.doesNotMatch(output, /Astro/);
  }
  assert.equal(nextCopy, "# Install\n\nSteps for next.\n\n## Steps\n\nNext steps words.\n\nCouldn't include ./\\_parts.mdx#nowhere.\n");

  const astroHtml = prose(build, 'guides/astro/install/index.html');
  for (const output of [astroHtml, fileOf(build, 'guides/astro/install.md'), searched('guides/astro/install')]) {
    assert.match(output, /Steps for astro\.[^]*Astro setup words\.[^]*Astro heading words\.[^]*Astro steps words\./);
    assert.doesNotMatch(output, /Next/);
  }
  assert.match(astroHtml, /<h2 id="astro-only">Astro only<a[^]*<h2 id="steps">Steps<a/);
});

test('a section on one line, an include in a quote, and HTML from an included file in an .mdx page', async () => {
  const build = await buildSite(
    await site({
      'page.md': `${FRONT}> Quote:\n>\n> <include>./_s/html.md</include>\n`,
      'page2.mdx': `${FRONT}<include>./_s/short.mdx#short</include>\n\n<include>./_s/html.md</include>\n`,
      '_s/short.mdx': 'Before.\n\n<section id="short">Short *words*.</section>\n',
      '_s/html.md': 'One.\n\n<img src="../img.svg" alt="i">\n',
      'img.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>',
    }),
  );
  assert.deepEqual(build.warnings, []);
  assert.equal(fileOf(build, 'page.md'), '# Page\n\n> Quote:\n>\n> One.\n>\n> <img src="https://example.com/img.svg" alt="i">\n');
  assert.match(prose(build, 'page2/index.html'), /^<p>Short <em>words<\/em>\.<\/p>\n<p>One\.<\/p>\n<img src="\/img\.svg" alt="i">$/);
  assert.equal(fileOf(build, 'page2.md'), '# Page\n\nShort *words*.\n\nOne.\n\n<img src="https://example.com/img.svg" alt="i">\n');
});

test('a Markdown or MDX file with lang is shown as written, as a code block; meta alone is ignored', async () => {
  const build = await buildSite(
    await site({
      'page.md': [
        FRONT.trimEnd(),
        '',
        `<include lang="md" meta='title="lib.md"'>./_lib.md</include>`,
        '',
        '<include lang="mdx">./_part.mdx</include>',
        '',
        '<include lang="md">./page.md</include>',
        '',
        '<include meta="lineNumbers">./_lib.md</include>',
        '',
      ].join('\n'),
      '_lib.md': '---\ntitle: Lib\n---\n\n## Lib heading\n\n<include>./_other.md</include>\n',
      '_part.mdx': '<Callout>Hi</Callout>\n',
    }),
  );
  // Only the last include reads the Markdown, so only its heading is a heading, and only it reads _other.md.
  assert.deepEqual(build.warnings, [
    'page.md:11: "meta" works with "lang", which shows _lib.md as a code block, such as lang="md"; without it, the Markdown is shown, so "meta" is ignored.',
    "_lib.md:7: <include>./_other.md</include> points to _other.md, which isn't there.",
  ]);
  const html = prose(build, 'page/index.html');
  const blocks = [...html.matchAll(/<figure class="code-block">[^]*?<\/figure>/g)].map((match) => match[0].replace(/<[^>]+>/g, ''));
  assert.equal(blocks.length, 3);
  assert.equal(blocks[0], 'lib.md---\ntitle: Lib\n---\n\n## Lib heading\n\n&#x3C;include>./_other.md&#x3C;/include>Copy code');
  assert.equal(blocks[1], '&#x3C;Callout>Hi&#x3C;/Callout>Copy code', 'an .mdx file shown as code can go in a .md page');
  assert.match(blocks[2] ?? '', /^---\ntitle: Page\n---\n\n&#x3C;include lang="md"/, 'a page can show its own source without making a loop');
  assert.match(html, /<h2 id="lib-heading">Lib heading<a class="anchor"/);
  assert.equal((html.match(/id="lib-heading/g) ?? []).length, 1);
  const copy = fileOf(build, 'page.md');
  assert.match(copy, /\n\*\*lib\.md\*\*\n\n```md\n---\ntitle: Lib\n---\n\n## Lib heading\n\n<include>\.\/_other\.md<\/include>\n```\n\n```mdx\n<Callout>Hi<\/Callout>\n```\n/);
});

test('a file that is not text is refused', async () => {
  const build = await buildSite(
    await site({
      'page.md': `${FRONT}<include>./logo.png</include>\n\n<include lang="md">./_odd.md</include>\n`,
      'logo.png': '\x89PNG\r\n\x1a\n\0\0\0\rIHDR',
      '_odd.md': `# Odd\n${'x'.repeat(100)}\0\n`,
    }),
  );
  assert.deepEqual(build.warnings, [
    "page.md:5: <include>./logo.png</include> points to logo.png, which isn't a text file.",
    "page.md:7: <include>./_odd.md</include> points to _odd.md, which isn't a text file.",
  ]);
  assert.match(prose(build, 'page/index.html'), /<p class="placeholder">Couldn't include \.\/logo\.png\.<\/p>/);
  assert.ok(build.files.has('logo.png'), 'the file itself is still copied, like any other');
});

test('Markdown files named _… or in _… folders are not pages and are not copied; other files there are', async () => {
  const { build } = await buildWith(FIXTURE);
  assert.deepEqual(build.pages.map((page) => page.path), ['', 'guides/start', 'guides/components']);
  for (const path of build.files.keys()) assert.doesNotMatch(path, /_notes|_snippets\/.*\.mdx?$|prerequisites/);
  assert.ok(build.files.has('_snippets/diagram.svg'));
  assert.ok(build.files.has('examples/config.ts'));
  // `_meta.json` keeps its meaning.
  assert.deepEqual(build.pages.map((page) => page.section), ['', 'The guides', 'The guides']);
  assert.doesNotMatch(fileOf(build, 'index.html'), /Not a page|Notes/);
});

test('an included file that includes itself, directly or through others, stops the build', async () => {
  await assert.rejects(
    buildSite(await site({ 'page.md': `${FRONT}<include>./_a.md</include>\n`, '_a.md': 'A.\n\n<include>./_b.md</include>\n', '_b.md': '<include>./_a.md</include>\n' })),
    { message: "_b.md:1: <include>./_a.md</include> makes a loop: page.md includes _a.md includes _b.md includes _a.md. A file can't include itself, directly or through other files." },
  );
  await assert.rejects(buildSite(await site({ 'page.mdx': `${FRONT}<include>./page.mdx</include>\n` })), {
    message: "page.mdx:5:1: <include>./page.mdx</include> makes a loop: page.mdx includes page.mdx. A file can't include itself, directly or through other files.",
  });
});

test('includes nest at most 10 deep', async () => {
  const files: Record<string, string> = { 'page.md': `${FRONT}<include>./_1.md</include>\n` };
  for (let i = 1; i <= 10; i++) files[`_${i}.md`] = `Level ${i}.\n\n<include>./_${i + 1}.md</include>\n`;
  files['_11.md'] = 'Too deep.\n';
  await assert.rejects(buildSite(await site(files)), (error: Error) => {
    assert.match(error.message, /^_10\.md:3: <include>\.\/_11\.md<\/include> is nested 11 deep: page\.md includes _1\.md includes [^]* includes _11\.md\. Includes can nest at most 10 deep\.$/);
    return true;
  });
  // Ten deep is fine.
  files['_10.md'] = 'Level 10.\n';
  const build = await buildSite(await site(files));
  assert.deepEqual(build.warnings, []);
  assert.match(fileOf(build, 'page.md'), /Level 1\.\n\nLevel 2\.[^]*Level 10\.\n$/);
});

test('a page has at most 1000 includes in all, counting repeats, and the build stops before the page grows', async () => {
  // 10 includes of a file that includes another 99 times: 1000 in all.
  const files: Record<string, string> = {
    'page.md': `${FRONT}${'<include>./_b.md</include>\n\n'.repeat(10)}`,
    '_b.md': '<include>./_leaf.md</include>\n\n'.repeat(99),
    '_leaf.md': 'Leaf.\n',
  };
  const build = await buildSite(await site(files));
  assert.deepEqual(build.warnings, []);
  assert.equal(fileOf(build, 'page.md').match(/Leaf\./g)?.length, 990);
  // One more stops the build, at the include past the limit.
  files['page.md'] += '<include>./_leaf.md</include>\n';
  await assert.rejects(buildSite(await site(files)), {
    message: 'page.md:25: <include>./_leaf.md</include> would give page.md more than 1000 includes, counting each time a file is included, through other files too. A page can have at most 1000.',
  });
  // Files that each include the next 8 times would make 8^6 copies of the last; the build stops at once.
  const fanout: Record<string, string> = { 'page.md': `${FRONT}<include>./_1.md</include>\n`, '_7.md': 'Leaf.\n' };
  for (let i = 1; i <= 6; i++) fanout[`_${i}.md`] = `## Level ${i}\n\n${`<include>./_${i + 1}.md</include>\n\n`.repeat(8)}`;
  const started = performance.now();
  await assert.rejects(buildSite(await site(fanout)), /^Error: _5\.md:\d+: <include>\.\/_6\.md<\/include> would give page\.md more than 1000 includes/);
  const ms = performance.now() - started;
  assert.ok(ms < within(5000), `stopping the build took ${Math.round(ms)} ms`);
});

test('a page includes at most 5 MB of text in all, counting a file again each time', async () => {
  const big = `${'x'.repeat(99)}\n`.repeat(10_000); // 1,000,000 bytes, under the 1 MB a file can be
  const dir = await site({ 'page.md': `${FRONT}${'<include>./_big.txt</include>\n\n'.repeat(6)}`, '_big.txt': big });
  await assert.rejects(buildSite(dir), {
    message:
      'page.md:15: <include>./_big.txt</include> would give page.md more than 5 MB of included text, counting a file again each time it is included. ' +
      'A page can include at most 5 MB in all.',
  });
  // Five times is fine.
  await writeFile(join(dir, 'page.md'), `${FRONT}${'<include>./_big.txt</include>\n\n'.repeat(5)}`);
  const build = await buildSite(dir);
  assert.deepEqual(build.warnings, []);
});

test('a [toc] heading that ends an included section is left out of the Markdown copy', async () => {
  const { build, pages } = await buildWith(
    await site({
      'page.md': `${FRONT}<include>./_b.md#sec</include>\n\nAfter.\n`,
      'only.md': `${FRONT}<include>./_b.md#only</include>\n\nAfter.\n`,
      '_b.md': '## Sec\n\ntext\n\n### Hidden [toc]\n\n## Next\n\nmore\n\n## Only [toc]\n\n## Last\n',
    }),
  );
  assert.deepEqual(build.warnings, []);
  assert.equal(fileOf(build, 'page.md'), '# Page\n\n## Sec\n\ntext\n\nAfter.\n');
  assert.deepEqual(toc(pages.get('page.md')), ['2:sec:Sec', '3:hidden:Hidden']);
  // A section that is only its heading, shown only in the table of contents, leaves nothing in the copy.
  assert.equal(fileOf(build, 'only.md'), '# Page\n\nAfter.\n');
  assert.deepEqual(toc(pages.get('only.md')), ['2:only:Only']);
  assert.doesNotMatch(fileOf(build, 'llms-full.txt'), /\[toc\]/);
});

test('paths outside the folder, through . names or node_modules, and from / are refused, naming the file and line', async () => {
  const dir = await site({
    'page.md': [
      FRONT.trimEnd(),
      '',
      '<include>./.env</include>',
      '',
      '<include>./node_modules/pkg/README.md</include>',
      '',
      '<include>../outside.md</include>',
      '',
      '<include>./link.md</include>',
      '',
      '<include>/etc/hosts</include>',
      '',
      '<include>./missing.md</include>',
      '',
      '<include>./.git/config</include>',
      '',
    ].join('\n'),
    '.env': 'SECRET=env-secret\n',
    'node_modules/pkg/README.md': 'module-secret\n',
    '.git/config': 'git-secret\n',
  });
  await writeFile(join(dir, '..', 'outside.md'), 'outside-secret\n');
  await symlink(join(dir, '..', 'outside.md'), join(dir, 'link.md'));
  const build = await buildSite(dir);
  const hidden = 'and plainnib reads no file or folder whose name starts with "." or is node_modules, since the build leaves them out of the site';
  assert.deepEqual(build.warnings, [
    `page.md:5: <include>./.env</include> goes through .env, ${hidden}.`,
    `page.md:7: <include>./node_modules/pkg/README.md</include> goes through node_modules, ${hidden}.`,
    'page.md:9: <include>../outside.md</include> points outside the content folder.',
    'page.md:11: <include>./link.md</include> points to link.md, which is a link to a file outside the content folder.',
    'page.md:13: <include>/etc/hosts</include> is an absolute path. Write it relative to page.md, inside the content folder.',
    "page.md:15: <include>./missing.md</include> points to missing.md, which isn't there.",
    `page.md:17: <include>./.git/config</include> goes through .git, ${hidden}.`,
  ]);
  assert.doesNotMatch(everything(build), /secret/);
  // Each shows a placeholder, in the page and its copy.
  assert.match(prose(build, 'page/index.html'), /<p class="placeholder">Couldn't include \.\/\.env\.<\/p>/);
  assert.match(fileOf(build, 'page.md'), /\nCouldn't include \.\/\.env\.\n\nCouldn't include \.\/node_modules\/pkg\/README\.md\.\n/);
});

test('an .mdx file into a .md page, a file over 1 MB, and a missing section or region are refused', async () => {
  const dir = await site({
    'page.md': `${FRONT}<include>./_part.mdx</include>\n\n<include>./_big.txt</include>\n\n<include>./_part.md#nope</include>\n\n<include>./code.ts#nope</include>\n`,
    '_part.mdx': '<Callout>Hi</Callout>\n',
    '_part.md': '## Yes\n',
    '_big.txt': 'x'.repeat(1024 * 1024 + 1),
    'code.ts': '// #region yes\nconst a = 1;\n// #endregion\n',
  });
  const build = await buildSite(dir);
  assert.deepEqual(build.warnings, [
    "page.md:5: <include>./_part.mdx</include> is an .mdx file, which only an .mdx page can include, because a .md page can't show components.",
    'page.md:7: <include>./_big.txt</include> points to _big.txt, which is larger than 1 MB, the most a file read here can be.',
    'page.md:9: <include>./_part.md#nope</include> names the section "nope", but _part.md has no heading with that id.',
    'page.md:11: <include>./code.ts#nope</include> names the region "nope", but code.ts has no "#region nope" line.',
  ]);
  assert.doesNotMatch(everything(build), /xxxxxxxx/);
});

test('cwd is an error with a hint, in .md and .mdx pages', async () => {
  await assert.rejects(buildSite(await site({ 'page.mdx': `${FRONT}<include cwd lang="ts">./src/index.ts</include>\n` })), {
    message:
      "page.mdx:5:1: <include cwd> reads its path from the project folder, which can be outside the content folder, so plainnib doesn't take it. " +
      'Write the path relative to page.mdx, inside the content folder, and leave out cwd.',
  });
  await assert.rejects(buildSite(await site({ 'guide/page.md': `${FRONT}Text.\n\n<include cwd>./a.ts</include>\n` })), /^Error: guide\/page\.md:7: <include cwd> reads its path from the project folder/);
});

test('::include stays as text, with a warning to write <include>', async () => {
  const build = await buildSite(await site({ 'page.md': `${FRONT}Text.\n\n::include[./_a.md]\n`, 'other.mdx': `${FRONT}::include[../b.md]\n`, '_a.md': 'A.\n' }));
  assert.deepEqual(build.warnings, [
    "other.mdx:5: ::include is kept as text, because plainnib doesn't read :: directives. Write <include>../b.md</include> instead.",
    "page.md:7: ::include is kept as text, because plainnib doesn't read :: directives. Write <include>./_a.md</include> instead.",
  ]);
  assert.match(prose(build, 'page/index.html'), /<p>::include\[.\/_a.md\]<\/p>/);
});

test('problems inside an included file name that file and its line', async () => {
  const build = await buildSite(
    await site({
      'page.md': `${FRONT}<include>./_parts/a.md</include>\n`,
      '_parts/a.md': '---\ntitle: A\n---\n\nText.\n\nA [broken link](./missing.md) and [a good one](../page.md#nope).\n\n## Bad id [#a b]\n',
    }),
  );
  assert.deepEqual(build.warnings, [
    '_parts/a.md:9: the heading id "a b" can have only letters, digits, - and _, so [#a b] is kept as text.',
    '_parts/a.md:7 links to ./missing.md, but there is no such page (or it is a draft)',
    '_parts/a.md:7 links to #nope, but page.md has no heading or element with that id.',
  ]);
  await assert.rejects(buildSite(await site({ 'page.mdx': `${FRONT}<include>./_a.mdx</include>\n`, '_a.mdx': 'Text.\n\n<Nope />\n' })), /^Error: _a\.mdx:3:1: <Nope> isn't one of plainnib's components/);
  // Words in `meta` are written on the tag, so a message about them points there.
  const words = await buildSite(await site({ 'page.md': `${FRONT}<include meta="nope">./a.py#main</include>\n`, 'a.py': 'x = 1\n#region main\ny = 2\n#endregion\n' }));
  assert.deepEqual(words.warnings, [`page.md:5: "nope" isn't something plainnib reads after a code block's language, so it is ignored.`]);
  // Ids set by hand are checked across the page and what it includes.
  await assert.rejects(buildSite(await site({ 'page.md': `${FRONT}## One [#same]\n\n<include>./_a.md</include>\n`, '_a.md': 'Text.\n\n## Two [#same]\n' })), {
    message: '_a.md:3: the heading "Two" sets the id "same", which is already used at page.md:5. Each id on a page must be different.',
  });
});

test('<include> must have a line of its own', async () => {
  const build = await buildSite(await site({ 'page.md': `${FRONT}See <include>./_a.md</include> here.\n`, '_a.md': 'A.\n' }));
  assert.deepEqual(build.warnings, ['page.md:5: <include> works only in a paragraph of its own, with nothing else in it, so this one is kept as HTML.']);
  await assert.rejects(buildSite(await site({ 'page.mdx': `${FRONT}See <include>./_a.md</include> here.\n`, '_a.md': 'A.\n' })), {
    message: 'page.mdx:5:5: <include> has to be on a line of its own, with a blank line before and after it.',
  });
});

test('the tag, sections and regions are read as written', () => {
  assert.deepEqual(readIncludeTag(`<include lang="ts" meta='title="a b"' cwd>./a.ts#x</include>`), {
    path: './a.ts#x',
    props: { lang: 'ts', meta: 'title="a b"', cwd: true },
  });
  assert.deepEqual(readIncludeTag('<include>\n./_setup_.md\n</include>'), { path: './_setup_.md', props: {} });
  assert.equal(readIncludeTag('<include>./a.md</include> and more'), undefined);
  assert.equal(readIncludeTag('<includes>./a.md</includes>'), undefined);

  const code = [
    'a',
    '# #region one',
    'b',
    '  /* #region inner */',
    '  c',
    '  /* #endregion inner */',
    '<!-- #endregion one -->',
    '#region two',
    'd',
    '-- #region three',
    'e',
  ].join('\n');
  assert.deepEqual(findRegion(code, 'one'), { code: 'b\n  c', line: 3, closed: true });
  assert.deepEqual(findRegion(code, 'inner'), { code: '  c', line: 5, closed: true });
  assert.deepEqual(findRegion(code, 'two'), { code: 'd\ne', line: 9, closed: false });
  assert.equal(findRegion(code, 'missing'), undefined);
  assert.equal(findRegion('x = "#region one"\n', 'one'), undefined, 'a #region inside other words is not a mark');
});

test('a broken link in a snippet warns once, however many pages include it', async () => {
  const { mkdtemp, writeFile, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { buildSite } = await import('../src/build.ts');
  const dir = await mkdtemp(join(tmpdir(), 'plainnib-include-'));
  try {
    await writeFile(join(dir, '_broken.md'), 'See [nowhere](./missing.md).\n');
    await writeFile(join(dir, 'a.md'), '# A\n\n<include>./_broken.md</include>\n');
    await writeFile(join(dir, 'b.md'), '# B\n\n<include>./_broken.md</include>\n');
    const build = await buildSite(dir);
    assert.equal(build.warnings.filter((message) => message.includes('missing.md')).length, 1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
