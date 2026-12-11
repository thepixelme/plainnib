// A site's own components: `.mdx` files in `_components/`, each used in `.mdx` pages by its name.

import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildSite, type SiteBuild } from '../src/build.ts';
import { loadContent } from '../src/content/load.ts';
import { DataFiles } from '../src/schema/files.ts';
import { loadOwnComponents } from '../src/markdown/own-components.ts';
import { MarkdownRenderer } from '../src/markdown/render.ts';

const FIXTURE = fileURLToPath(new URL('./fixtures/own-components', import.meta.url));
const FRONT = '---\ntitle: Page\n---\n\n'; // the body starts on line 5

let scratch: string;
let fixture: SiteBuild;
// One renderer for every build, so code highlighting starts once.
const renderer = new MarkdownRenderer();

before(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'plainnib-own-components-'));
  fixture = await buildSite(FIXTURE, { renderer });
});
after(async () => {
  await renderer.dispose();
  await rm(scratch, { recursive: true, force: true });
});

/** Writes a content folder from a list of files. */
async function site(files: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(join(scratch, 'site-'));
  for (const [path, data] of Object.entries({ 'plainnib.json': '{ "title": "T", "url": "https://example.com/" }', ...files })) {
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
const prose = (built: SiteBuild, path: string) => /<div class="prose">([^]*?)<\/div>\n<\/article>/.exec(fileOf(built, path))?.[1] ?? '';
/** The stylesheets and scripts a page loads, in order. */
const loads = (built: SiteBuild, path: string) =>
  [...fileOf(built, path).matchAll(/<link rel="stylesheet" href="([^"]+)">|<script type="module" src="([^"]+)">/g)].map((match) => match[1] ?? match[2]);

test('the fixture builds with no warnings, so --strict passes, and no component file is served', () => {
  assert.deepEqual(fixture.warnings, []);
  const served = [...fixture.files.keys()].filter((path) => path.startsWith('_components/'));
  assert.deepEqual(served.sort(), ['_components/badge.css', '_components/note.css', '_components/note.js']);
});

test('a component holds what its tag holds, uses another component, and reads its values', () => {
  const html = prose(fixture, 'index.html');
  // <Note>: its heading from a value, the <Badge> it uses, what the tag holds, and a <show> its value turns on.
  assert.match(html, /<h2 id="before-you-start">Before you start<a class="anchor"/);
  assert.match(html, /<p>Tone: <span class="badge badge-info" title="info">info<\/span><\/p>\n<p>You need <strong>Node 24<\/strong> or later, and a folder of Markdown\.<\/p>/);
  assert.match(html, /<p>This note is open\.<\/p>/);
  // Its heading joins the table of contents.
  assert.match(fileOf(fixture, 'index.html'), /<aside class="toc"[^]*href="#before-you-start"/);
  assert.doesNotMatch(html, /props\.|<Note|<Badge|lgOwn|lgChildren/);
});

test('a component with "inline: true" sits inside a sentence', () => {
  const html = prose(fixture, 'index.html');
  assert.match(html, /<p>Released <span class="badge badge-green" title="New">New<\/span> today\. Press <kbd>Ctrl<\/kbd> and <kbd>K<\/kbd> to search\.<\/p>/);
  assert.match(prose(fixture, 'guides/badge/index.html'), /<p>Only a <span class="badge badge-blue" title="badge">badge<\/span> here\.<\/p>/);
});

test('values are escaped where they are placed, in words and in attributes', () => {
  const html = prose(fixture, 'index.html');
  assert.match(html, /<span class="badge badge-" title="Fish &#x26; <chips> &#x22;today&#x22;">Fish &#x26; &#x3C;chips> "today"<\/span>/);
  assert.doesNotMatch(html, /<chips>"|&#x3C;chips> &#x22;today/);
});

test('an address a page gives is read from the page, and one the component writes from the component', () => {
  // `more="./guides/setup.md"` in index.mdx, `more="../setup.md"` in guides/deep/note.mdx: both the setup page.
  assert.match(prose(fixture, 'index.html'), /<p><a href="\/guides\/setup\/">Read more<\/a><\/p>/);
  const deep = prose(fixture, 'guides/deep/note/index.html');
  assert.match(deep, /<p><a href="\/guides\/setup\/">Read more<\/a><\/p>/);
  // `../guides/setup.md`, written in _components/Note.mdx.
  assert.match(deep, /<p>See <a href="\/guides\/setup\/">the setup guide<\/a> for the rest\.<\/p>/);
  // Without "tone", the <show> around the <Badge> leaves it out.
  assert.doesNotMatch(deep, /badge/);
});

test('the Markdown copy holds what a component expands to, or its Markdown form', () => {
  const copy = fileOf(fixture, 'index.md');
  // <Badge> and <Kbd> have Markdown forms beside them.
  assert.match(copy, /^Released \*\*\\\[New]\*\* today\. Press `Ctrl` and `K` to search\.$/m);
  // <Note> has none, so its content is written out, with what the tag holds.
  assert.match(copy, /^## Before you start\n\nTone: \*\*\\\[info]\*\*\n\nYou need \*\*Node 24\*\* or later, and a folder of Markdown\.\n\nThis note is open\.$/m);
  assert.match(copy, /^See \[the setup guide]\(https:\/\/example\.com\/guides\/setup\.md\) for the rest\.$/m);
  assert.doesNotMatch(copy, /props\.|<Note|<Badge|<Kbd/);
  // So do the llms files, which are made from the copies.
  assert.match(fileOf(fixture, 'llms-full.txt'), /Released \*\*\\\[New]\*\* today/);
});

test('search finds the words inside a component, under its heading', () => {
  const search = fileOf(fixture, '_plainnib/search.json');
  assert.match(search, /"heading":"Before you start","url":"\/#before-you-start","section":"","text":"Tone: \[info] You need Node 24 or later, and a folder of Markdown\. This note is open\./);
});

test("a component's styles and scripts load only on the pages that use it, before the site's own", () => {
  assert.deepEqual(loads(fixture, 'index.html'), [
    '/_plainnib/style.css',
    '/_components/badge.css',
    '/_components/note.css',
    '/theme/site.css',
    '/_plainnib/app.js',
    '/_components/note.js',
    '/theme/site.js',
  ]);
  assert.deepEqual(loads(fixture, 'guides/badge/index.html'), ['/_plainnib/style.css', '/_components/badge.css', '/theme/site.css', '/_plainnib/app.js', '/theme/site.js']);
  for (const page of ['guides/plain/index.html', 'guides/setup/index.html', '404.html']) {
    assert.deepEqual(loads(fixture, page), ['/_plainnib/style.css', '/theme/site.css', '/_plainnib/app.js', '/theme/site.js'], page);
  }
});

test("a page uses its language's component, or the default language's", () => {
  const html = prose(fixture, 'vi/index.html');
  // Note.vi.mdx, with links to the Vietnamese pages.
  assert.match(html, /<p>Kiểu: <span class="badge badge-info" title="info">info<\/span><\/p>/);
  assert.match(html, /<p><a href="\/vi\/guides\/setup\/">Đọc thêm<\/a><\/p>/);
  assert.match(html, /<p>Xem <a href="\/vi\/guides\/setup\/">hướng dẫn cài đặt<\/a>\.<\/p>/);
  // Badge.mdx, which has no translation.
  assert.match(html, /<p>Mới <span class="badge badge-" title="Mới">Mới<\/span> hôm nay\.<\/p>/);
  assert.doesNotMatch(html, /Read more|This note is open/);
});

test('with a folder per language, a language has its own _components folder', async () => {
  const built = await build({
    'plainnib.json': JSON.stringify({ title: 'T', url: 'https://example.com/', i18n: { defaultLanguage: 'en', languages: ['en', 'vi'], parser: 'dir', text: { vi: {} } } }),
    '_components/Hello.mdx': '---\nstyles: [./hello.css]\n---\n\nHello, see [home](../en/index.mdx).',
    '_components/hello.css': '.hello {}',
    'vi/_components/Hello.mdx': '---\nstyles: [./hello.css]\n---\n\nXin chào.',
    'vi/_components/hello.css': '.hello {}',
    'en/_components/Bye.mdx': 'Bye.',
    'en/index.mdx': `${FRONT}<Hello />\n\n<Bye />`,
    'vi/index.mdx': `${FRONT}<Hello />\n\n<Bye />`,
  });
  assert.equal(prose(built, 'index.html'), '<p>Hello, see <a href="/">home</a>.</p>\n<p>Bye.</p>');
  assert.equal(prose(built, 'vi/index.html'), '<p>Xin chào.</p>\n<p>Bye.</p>');
  assert.ok(loads(built, 'index.html').includes('/_components/hello.css'));
  assert.ok(loads(built, 'vi/index.html').includes('/vi/_components/hello.css'));
});

test('a Markdown form places what the tag holds, and reads its links from where they are written', async () => {
  const built = await build({
    '_components/Box.mdx': '---\nattributes: { title: text, href: text }\n---\n\n**{props.title}**\n\n{props.children}',
    '_components/Box.md': '> **{props.title}**, [more]({props.href}), `{props.title}`\n>\n> {props.children}\n',
    'guides/index.mdx': `${FRONT}<Box title="A & <b>" href="./other.md">\nSome *words*, and [a link](./other.md).\n\n- one\n</Box>`,
    'guides/other.md': `${FRONT}Other.`,
  });
  assert.deepEqual(built.warnings, []);
  assert.match(fileOf(built, 'guides.md'), /^> \*\*A & \\<b>\*\*, \[more]\(https:\/\/example\.com\/guides\/other\.md\), `A & <b>`\n>\n> Some \*words\*, and \[a link]\(https:\/\/example\.com\/guides\/other\.md\)\.\n>\n> - one$/m);
  assert.match(prose(built, 'guides/index.html'), /^<p><strong>A &#x26; &#x3C;b><\/strong><\/p>\n<p>Some <em>words<\/em>, and <a href="\/guides\/other\/">a link<\/a>\.<\/p>/);
});

test('a component that holds only some components, such as <Cards>, takes only those', async () => {
  const cards = { '_components/Links.mdx': '<Cards>\n{props.children}\n</Cards>' };
  const built = await build({ ...cards, 'index.mdx': `${FRONT}<Links>\n<Card title="One" href="/a" />\n\n<Card title="Two" />\n</Links>` });
  assert.match(prose(built, 'index.html'), /^<div class="cards"><a class="card" href="\/a"><p class="card-title">One<\/p><\/a><div class="card"><p class="card-title">Two<\/p><\/div><\/div>$/);
  await assert.rejects(build({ ...cards, 'index.mdx': `${FRONT}<Links>\nJust words.\n</Links>` }), {
    message: 'index.mdx:6: <Links> puts what it holds inside <Cards>, which can only hold <Card>, so this can\'t be there.',
  });
});

test('a link that would run code is refused, as in a page', async () => {
  const built = await build({
    '_components/Go.mdx': '---\nattributes: { href: text }\n---\n\n<a href={props.href}>Go</a>',
    'index.mdx': `${FRONT}<Go href="javascript:alert(1)" />`,
  });
  assert.equal(prose(built, 'index.html'), '<p><a>Go</a></p>');
  assert.deepEqual(built.warnings, ['_components/Go.mdx:5:1 (in <Go> at index.mdx:5:1): <a> has a javascript: link, which would run code, so it is not linked.']);
  assert.doesNotMatch([...built.files.values()].map((file) => String(file.data ?? '')).join('\n'), /javascript:/);
});

test("mistakes stop the build, naming the component's file and line, then the page's", async () => {
  const cases: [string, Record<string, string>, string][] = [
    ['a built-in name', { '_components/Callout.mdx': 'Hi.', 'index.mdx': `${FRONT}Hi.` }, "_components/Callout.mdx: <Callout> is one of plainnib's own components, so a component of the site's own can't take its name"],
    [
      'using itself',
      { '_components/A.mdx': '<B />', '_components/B.mdx': 'B.\n\n<A />', 'index.mdx': `${FRONT}<A />` },
      '_components/B.mdx:3:1 (in <B> at _components/A.mdx:1:1, in <A> at index.mdx:5:1): <A> uses itself: index.mdx uses _components/A.mdx uses _components/B.mdx uses _components/A.mdx. ' +
        "A component can't use itself, directly or through other components.",
    ],
    ['a missing attribute', { '_components/A.mdx': '---\nattributes: { label: text }\nrequired: [label]\n---\n\n{props.label}', 'index.mdx': `${FRONT}Hi.\n\n<A />` }, 'index.mdx:7:1: <A> needs a "label".'],
    ['a value of the wrong kind', { '_components/A.mdx': '---\nattributes: { count: number }\n---\n\n{props.count}', 'index.mdx': `${FRONT}<A count="many" />` }, 'index.mdx:5:1: "count" on <A> must be a number'],
    [
      'a block component inside a sentence',
      { '_components/A.mdx': 'A block.', 'index.mdx': `${FRONT}Some <A /> words.` },
      'index.mdx:5:6: <A> has to start on a line of its own, with a blank line before it. To use it inside a sentence, set "inline: true" in _components/A.mdx.',
    ],
    ['a missing stylesheet', { '_components/A.mdx': '---\nstyles: [./a.css]\n---\n\nA.', 'index.mdx': `${FRONT}<A />` }, '_components/A.mdx:2: "styles" names ./a.css, but there is no such file: _components/a.css.'],
    [
      'a value the component does not list',
      { '_components/A.mdx': '---\nattributes: { label: text }\n---\n\n{props.lable}', 'index.mdx': `${FRONT}<A label="x" />` },
      '_components/A.mdx:5:1 (in <A> at index.mdx:5:1): {props.lable} asks for "lable", but <A> has no such attribute: it has "label".',
    ],
    [
      'a list written as words',
      { '_components/A.mdx': '---\nattributes: { items: list }\n---\n\n{props.items}', 'index.mdx': `${FRONT}<A items={['a']} />` },
      '_components/A.mdx:5:1 (in <A> at index.mdx:5:1): {props.items} writes "items" as text, but it is a list.',
    ],
    [
      'a heading in a component that sits inside a sentence',
      { '_components/A.mdx': '---\ninline: true\n---\n\n## Heading', 'index.mdx': `${FRONT}Some <A /> words.` },
      '_components/A.mdx:5:1 (in <A> at index.mdx:5:6): <A> sits inside a sentence ("inline: true" in its frontmatter), so its body is words',
    ],
    ['an attribute of an unknown kind', { '_components/A.mdx': '---\nattributes: { size: big }\n---\n\nA.', 'index.mdx': `${FRONT}<A />` }, '_components/A.mdx:2: "attributes" gives "size" the kind "big".'],
    ['a translation with no original', { 'plainnib.json': JSON.stringify({ title: 'T', url: 'https://example.com/', i18n: { defaultLanguage: 'en', languages: ['en', 'vi'], text: { vi: {} } } }), '_components/A.vi.mdx': 'A.', 'index.mdx': `${FRONT}Hi.` }, '_components/A.vi.mdx: <A> has no file in the default language, "en"'],
    ['children in a component that holds nothing', { '_components/A.mdx': '---\nempty: true\n---\n\nA.', 'index.mdx': `${FRONT}<A>\nInside.\n</A>` }, 'index.mdx:5:1: <A> holds nothing. Write it as <A … />.'],
  ];
  for (const [what, files, message] of cases) {
    await assert.rejects(build(files), (error: Error) => {
      assert.ok(error.message.startsWith(message), `${what}: ${error.message}`);
      return true;
    });
  }
});

test('an unknown attribute, an unknown frontmatter key and a file not named as a component are warnings', async () => {
  const built = await build({
    '_components/A.mdx': '---\nattributes: { label: text }\ncolour: red\n---\n\n{props.label}',
    '_components/note.mdx': 'A part.',
    'index.mdx': `${FRONT}<A label="x" size="2" />`,
  });
  assert.equal(prose(built, 'index.html'), '<p>x</p>');
  assert.deepEqual(built.warnings, [
    `_components/A.mdx:3: "colour" isn't read in a component's frontmatter, so it is ignored. It can set attributes, required, empty, inline, styles and scripts.`,
    "_components/note.mdx isn't read as a component, since a component's name starts with a capital letter, then has letters and digits, such as Badge.mdx. Rename it, or move it out of _components/ if it is a part for pages to include.",
    'index.mdx:5:1: <A> has no "size" attribute, so it is ignored. _components/A.mdx lists its attributes.',
  ]);
});

test("what a tag holds is left out, with a warning, when the component has no {props.children}", async () => {
  const built = await build({ '_components/A.mdx': 'A.', 'index.mdx': `${FRONT}<A>\nInside.\n</A>` });
  assert.equal(prose(built, 'index.html'), '<p>A.</p>');
  assert.deepEqual(built.warnings, ['index.mdx:5:1: <A> holds content, but _components/A.mdx has no {props.children} to place it, so it is left out.']);
});

test('a .md page is read as before: a tag of a component is left as it is', async () => {
  const built = await build({ '_components/A.mdx': 'A.', 'index.md': `${FRONT}<A />` });
  assert.doesNotMatch(prose(built, 'index.html'), /<p>A\.<\/p>/);
});

test('a site with no _components folder, or with components no page uses, builds as before', async () => {
  const files = {
    'index.mdx': `${FRONT}Hello <kbd>Ctrl</kbd>.\n\n<Callout>Note.</Callout>`,
    'guides/setup.md': `${FRONT}Setup.`,
  };
  const dir = await site(files);
  const content = await loadContent(dir);
  assert.equal(await loadOwnComponents(dir, { assets: content.assets, files: new DataFiles(dir), warn: assert.fail }), undefined);
  const plain = await buildSite(dir, { renderer });
  const withUnused = await build({ ...files, '_components/Unused.mdx': '---\nattributes: { label: text }\n---\n\n{props.label}' });
  assert.deepEqual([...withUnused.files.keys()].sort(), [...plain.files.keys()].sort());
  for (const [path, file] of plain.files) assert.deepEqual(withUnused.files.get(path)?.data, file.data, path);
});
