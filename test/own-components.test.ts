// A site's own components: `.mdx` files in `_components/`, each used in `.mdx` pages by its name.

import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildSite, type SiteBuild } from '../src/build.ts';
import { loadContent } from '../src/content/load.ts';
import { DataFiles } from '../src/schema/files.ts';
import { loadOwnComponents } from '../src/markdown/own-components.ts';
import { MarkdownRenderer } from '../src/markdown/render.ts';
import type { TypeScriptService } from '../src/markdown/typescript.ts';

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
    [
      'a built-in name',
      { '_components/Callout.mdx': 'Hi.', 'index.mdx': `${FRONT}Hi.` },
      "_components/Callout.mdx:1: <Callout> is one of plainnib's built-in components, so a file in _components/ can't take its name: a component's name means the same in every site. " +
        'Rename the file, such as MyCallout.mdx, or move it out of _components/ if it is a file for <include>.',
    ],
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

test('an unknown attribute, an unknown frontmatter key and a file named with a capital but not as a component are warnings', async () => {
  const built = await build({
    '_components/A.mdx': '---\nattributes: { label: text }\ncolour: red\n---\n\n{props.label}',
    '_components/My-Part.mdx': 'A part.',
    'index.mdx': `${FRONT}<A label="x" size="2" />`,
  });
  assert.equal(prose(built, 'index.html'), '<p>x</p>');
  assert.deepEqual(built.warnings, [
    `_components/A.mdx:3: "colour" isn't read in a component's frontmatter, so it is ignored. It can set attributes, required, empty, inline, styles and scripts.`,
    "_components/My-Part.mdx isn't read as a component, since a component's name is a capital letter, then letters and digits, such as Badge.mdx. Rename it, or move it out of _components/ if it is a file for <include>.",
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

// ---- Links, growing values, file attributes and files that aren't components ----------------------

test('a link in _components/ is not followed, to a folder or a file, and nothing outside the content folder reaches the site', async () => {
  const outside = await mkdtemp(join(scratch, 'outside-'));
  await writeFile(join(outside, 'Secret.mdx'), 'SECRET-FROM-OUTSIDE');
  await writeFile(join(outside, 'Secret.md'), 'SECRET-FORM-FROM-OUTSIDE');
  await writeFile(join(outside, 'secret.css'), '.secret { content: "SECRET-STYLE" }');
  const everything = (built: SiteBuild) => [...built.files.values()].map((file) => String(file.data ?? '')).join('\n');

  // The folder is a link.
  const folder = await site({ 'index.mdx': `${FRONT}Hi.` });
  await symlink(outside, join(folder, '_components'));
  const built = await buildSite(folder, { renderer });
  assert.deepEqual(built.warnings, ["_components is a link, which plainnib doesn't follow, so the components in _components/ aren't read. Put the folder itself in the content folder, not a link to it."]);
  assert.doesNotMatch(everything(built), /SECRET/);
  // A page that uses one is told why there is none.
  await writeFile(join(folder, 'index.mdx'), `${FRONT}<Secret />`);
  await assert.rejects(buildSite(folder, { renderer }), (error: Error) => {
    assert.match(error.message, /^index\.mdx:5:1: <Secret> isn't one of plainnib's components\. .* _components is a link, which plainnib doesn't follow, so the components in _components\/ aren't read\.$/);
    return true;
  });

  // Files in the folder are links: a component, its Markdown form and a stylesheet.
  const files = await site({
    '_components/Open.mdx': '---\nstyles: [./secret.css]\n---\n\nOpen.',
    'index.mdx': `${FRONT}Hi.`,
  });
  await symlink(join(outside, 'Secret.mdx'), join(files, '_components', 'Secret.mdx'));
  await symlink(join(outside, 'Secret.md'), join(files, '_components', 'Open.md'));
  await symlink(join(outside, 'secret.css'), join(files, '_components', 'secret.css'));
  await assert.rejects(buildSite(files, { renderer }), {
    message: `_components/Open.mdx:2: "styles" names ./secret.css, but _components/secret.css is a link, which plainnib doesn't follow. Put the file itself there, not a link to it.`,
  });
  await writeFile(join(files, '_components', 'Open.mdx'), 'Open.');
  const linked = await buildSite(files, { renderer });
  assert.deepEqual(linked.warnings, [
    "_components/Open.md is a link, which plainnib doesn't follow, so it isn't read as a component. Put the file itself in _components/, not a link to it.",
    "_components/Secret.mdx is a link, which plainnib doesn't follow, so it isn't read as a component. Put the file itself in _components/, not a link to it.",
  ]);
  assert.doesNotMatch(everything(linked), /SECRET/);

  // With a folder per language, a language's _components folder that is a link.
  const dir = await site({
    'plainnib.json': JSON.stringify({ title: 'T', url: 'https://example.com/', i18n: { defaultLanguage: 'en', languages: ['en', 'vi'], parser: 'dir', text: { vi: {} } } }),
    'en/index.mdx': `${FRONT}Hi.`,
    'vi/index.mdx': `${FRONT}Chào.`,
  });
  await symlink(outside, join(dir, 'vi', '_components'));
  const languages = await buildSite(dir, { renderer });
  assert.deepEqual(languages.warnings.filter((warning) => warning.includes('link')), ["vi/_components is a link, which plainnib doesn't follow, so the components in vi/_components/ aren't read. Put the folder itself in the content folder, not a link to it."]);
  assert.doesNotMatch(everything(languages), /SECRET/);
});

/** Components L1 to L`levels`, each passing its value on to the next written `repeat` times inside backticks; the last one shows it. */
function growing(levels: number, repeat: number): Record<string, string> {
  const files: Record<string, string> = { 'index.mdx': `${FRONT}<L1 x="0123456789" />` };
  for (let i = 1; i <= levels; i++) {
    const body = i < levels ? `<L${i + 1} x={\`${'${props.x}'.repeat(repeat)}\`} />` : '{props.x}';
    files[`_components/L${i}.mdx`] = `---\nattributes: { x: text }\nempty: true\n---\n\n${body}`;
  }
  return files;
}

test('values passed down through components count toward what a page can hold, so they stop the build before they grow large', async () => {
  // Four levels give 10 × 40³ characters, 640 KB, which a page can hold.
  const four = await build(growing(4, 40));
  assert.equal(prose(four, 'index.html').length, 640_000 + '<p></p>'.length);
  // Five would give 25 MB, and six 1 GB, from 2 KB of files: both stop where the fourth would place 40 copies of 625 KB.
  const stop =
    '_components/L3.mdx:6:1 (in <L3> at _components/L2.mdx:6:1, in <L2> at _components/L1.mdx:6:1, in <L1> at index.mdx:5:1): ' +
    "<L4> would give index.mdx more than 5 MB of components and included text, counting a component's file, and the values it places, each time it is used. " +
    'A page can have at most 5 MB in all. _components/L4.mdx:6 places "x", 625 KB long, 40 times. Place it fewer times, or pass a shorter value: ' +
    'a value written more than once inside backticks, and passed on to another component, grows with each component it goes through.';
  for (const levels of [5, 6]) await assert.rejects(build(growing(levels, 40)), { message: stop });

  // A Markdown form's values count too, and so do those of an .mdx file a component includes.
  const long = 'x'.repeat(30_000);
  const times = (written: string, n: number) => Array.from({ length: n }, () => written).join('\n\n');
  await assert.rejects(
    build({ '_components/Big.mdx': '---\nattributes: { x: text }\nempty: true\n---\n\n{props.x}', '_components/Big.md': times('{props.x}', 200), 'index.mdx': `${FRONT}<Big x="${long}" />` }),
    (error: Error) => {
      assert.match(error.message, /^index\.mdx:5:1: <Big> would give index\.mdx more than 5 MB of components and included text, .* _components\/Big\.md:1 places "x", 29 KB long, 200 times\. /);
      return true;
    },
  );
  await assert.rejects(
    build({
      '_components/Inc.mdx': '---\nattributes: { x: text }\nempty: true\n---\n\n<include>../_parts/many.mdx</include>',
      '_parts/many.mdx': times('{props.x}', 200),
      'index.mdx': `${FRONT}<Inc x="${long}" />`,
    }),
    (error: Error) => {
      assert.match(
        error.message,
        /^_components\/Inc\.mdx:6:1 \(in <Inc> at index\.mdx:5:1\): <include>\.\.\/_parts\/many\.mdx<\/include> would give index\.mdx more than 5 MB of included text, counting a file again each time it is included, and the values it places\. .* _parts\/many\.mdx:1 places "x", 29 KB long, 200 times\. /,
      );
      return true;
    },
  );
});

test("only a stack overflow is reported as a page nested too deeply; other errors keep their own message", async () => {
  const dir = await site({ 'index.md': `${FRONT}Hi.` });
  const failing = (error: Error) => ({ render: async () => Promise.reject(error) }) as unknown as MarkdownRenderer;
  await assert.rejects(buildSite(dir, { renderer: failing(new RangeError('Invalid string length')) }), { message: 'Invalid string length' });
  await assert.rejects(buildSite(dir, { renderer: failing(new RangeError('Maximum call stack size exceeded')) }), {
    message: 'index.md is nested too deeply to build. Keep quotes and lists within a few dozen levels.',
  });
});

test("each built-in component's file is read the way it reads it, in a page, in a component, or passed from a page through a component", async () => {
  const tags = (schema: string, tools: string, spec: string, types: string) =>
    `<Schema src=${schema} />\n\n<McpTools src=${tools} />\n\n<APIOperation file=${spec} operation="listPets" />\n\n<AutoTypeTable path=${types} name="Options" />`;
  const dir = await site({
    'api/pets.yaml': await readFile(fileURLToPath(new URL('./fixtures/frames/api/pets.yaml', import.meta.url)), 'utf8'),
    'data/order.json': JSON.stringify({ type: 'object', properties: { orderId: { type: 'string' } } }),
    'data/tools.json': JSON.stringify({ tools: [{ name: 'find_orders', description: 'Finds orders.' }] }),
    // Written in the component: <Schema>, <McpTools> and <AutoTypeTable> read from its file, <APIOperation> from the top.
    '_components/Fixed.mdx': `---\nempty: true\n---\n\n${tags('"../data/order.json"', '"../data/tools.json"', '"api/pets.yaml"', '"../data/gone.ts"')}`,
    // Passed from the page: read as the page would read them.
    '_components/Pass.mdx': `---\nattributes: { schema: text, tools: text, spec: text, types: text }\nempty: true\n---\n\n${tags('{props.schema}', '{props.tools}', '{props.spec}', '{props.types}')}`,
    'index.mdx': `${FRONT}${tags('"./data/order.json"', '"data/tools.json"', '"api/pets.yaml"', '"./data/gone.ts"')}\n\n<Fixed />\n\n<Pass schema="./data/order.json" tools="data/tools.json" spec="api/pets.yaml" types="./data/gone.ts" />`,
    'guides/deep/page.mdx':
      `${FRONT}${tags('"../../data/order.json"', '"../../data/tools.json"', '"api/pets.yaml"', '"../../data/gone.ts"')}\n\n<Fixed />\n\n` +
      '<Pass schema="../../data/order.json" tools="../../data/tools.json" spec="api/pets.yaml" types="../../data/gone.ts" />',
  });
  // A stand-in for TypeScript, which is never asked to read a file, since data/gone.ts isn't there: the table says so, naming the file it looked for.
  const typescript = { startBuild() {}, start: async () => ({}), settings: () => ({ options: {} }), close() {} } as unknown as TypeScriptService;
  const built = await buildSite(dir, { renderer, typescript });
  const gone = (at: string, path: string) => `${at}: <AutoTypeTable path="${path}"> points to data/gone.ts, which isn't there.`;
  assert.deepEqual(built.warnings, [
    gone('index.mdx:11:1', './data/gone.ts'),
    gone('_components/Fixed.mdx:11:1 (in <Fixed> at index.mdx:13:1)', '../data/gone.ts'),
    gone('_components/Pass.mdx:12:1 (in <Pass> at index.mdx:15:1)', '../data/gone.ts'),
    gone('guides/deep/page.mdx:11:1', '../../data/gone.ts'),
    gone('_components/Fixed.mdx:11:1 (in <Fixed> at guides/deep/page.mdx:13:1)', '../data/gone.ts'),
    gone('_components/Pass.mdx:12:1 (in <Pass> at guides/deep/page.mdx:15:1)', '../data/gone.ts'),
  ]);
  for (const page of ['index.html', 'guides/deep/page/index.html']) {
    const html = prose(built, page);
    // Each of the three shows the schema, the tool and the operation; only the type tables are placeholders.
    assert.equal(html.match(/<code class="schema-name">orderId<\/code>/g)?.length, 3, page);
    assert.equal(html.match(/<h2 id="find_orders(?:-\d)?"/g)?.length, 3, page);
    assert.equal(html.match(/<h2 class="api-operation-title" id="listpets(?:-\d)?">List pets/g)?.length, 3, page);
    const direct = page === 'index.html' ? './data/gone.ts' : '../../data/gone.ts';
    assert.deepEqual(html.match(/Couldn't read [^<]*/g), [direct, '../data/gone.ts', '../data/gone.ts'].map((path) => `Couldn't read Options from ${path}.`), page);
  }
});

test('an .mdx file in _components/ whose name starts with a small letter is left for pages to include, with no warning', async () => {
  const files = {
    '_components/badge.mdx': '---\ntitle: A part\n---\n\nA part for <kbd>every</kbd> page.',
    '_components/_setup.mdx': 'Setup.',
    'index.mdx': `${FRONT}<include>./_components/badge.mdx</include>\n\n<include>./_components/_setup.mdx</include>`,
  };
  const built = await build(files);
  assert.deepEqual(built.warnings, []);
  assert.equal(prose(built, 'index.html'), '<p>A part for <kbd>every</kbd> page.</p>\n<p>Setup.</p>');
  // A page that writes <Badge> is told why that isn't the file, alone or beside the site's components.
  const why = "_components/badge.mdx isn't a component, since component files are named with a capital letter, as in Badge.mdx. Rename it to use it as <Badge>.";
  await assert.rejects(build({ ...files, 'index.mdx': `${FRONT}<Badge />` }), (error: Error) => {
    assert.ok(error.message.startsWith("index.mdx:5:1: <Badge> isn't one of plainnib's components. "), error.message);
    assert.ok(error.message.endsWith(`Lowercase tags such as <kbd> are kept as HTML. ${why}`), error.message);
    return true;
  });
  await assert.rejects(build({ ...files, '_components/Note.mdx': 'Note.', 'index.mdx': `${FRONT}<Badge />` }), (error: Error) => {
    assert.ok(error.message.endsWith(`${why} This site's own are: Note.`), error.message);
    return true;
  });
});
