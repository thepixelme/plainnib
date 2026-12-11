import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { parse } from 'parse5';
import { buildSite, type SiteBuild } from '../../src/build.ts';
import { makeVersion } from '../../src/content/make-version.ts';
import { MAX_HTML_FILE_BYTES, MAX_HTML_NODES } from '../../src/html/pages.ts';
import { MarkdownRenderer } from '../../src/markdown/render.ts';
import { createDocsMcpHandler, type DocsMcpHandler } from '../../src/mcp/http.ts';
import { buildSource } from '../../src/mcp/source.ts';
import { within } from '../time.ts';

/*
 * HTML pages read with the parse5 package. The site is in test/extras/sites/html, so plainnib finds
 * the package as Node would from there: in test/extras/node_modules, installed by `npm install` in
 * test/extras. Its reports hold scripts, styles, frames, event handlers, forms, and `javascript:`
 * and `data:` addresses, each with a word in capitals, such as SCRIPT-MARKER, that must not reach
 * the site. Other sites are made in the scratch folder, with the package linked into their
 * node_modules. Run with `npm run test:extras`.
 */

const SITE = new URL('./sites/html/', import.meta.url).pathname;
const PACKAGE = new URL('./node_modules/parse5', import.meta.url).pathname;

let site: SiteBuild;
let tmp: string;
const renderer = new MarkdownRenderer();

before(async () => {
  site = await buildSite(SITE, { renderer });
  tmp = await mkdtemp(join(tmpdir(), 'plainnib-html-extras-'));
});
after(() => rm(tmp, { recursive: true, force: true }));

const text = (build: SiteBuild, path: string) => {
  const data = build.files.get(path)?.data;
  assert.ok(data !== undefined, `the build has ${path}`);
  return typeof data === 'string' ? data : Buffer.from(data).toString('utf8');
};
/** The line of a file of the site that holds these words, for the messages that name it. */
const lineOf = async (file: string, words: string) => (await readFile(join(SITE, file), 'utf8')).split('\n').findIndex((line) => line.includes(words)) + 1;

/** A project in the scratch folder with these files, and the parse5 package linked into its node_modules. */
async function project(files: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(join(tmp, 'project-'));
  const all: Record<string, string> = { 'package.json': '{}\n', 'index.md': '# Home\n', ...files };
  for (const [path, content] of Object.entries(all)) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), content);
  }
  await mkdir(join(dir, 'node_modules'), { recursive: true });
  await symlink(PACKAGE, join(dir, 'node_modules', 'parse5'));
  return dir;
}

let nextId = 1;
async function callTool(handler: DocsMcpHandler, name: string, args: object): Promise<string> {
  const response = await handler.fetch(
    new Request('http://localhost/mcp', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18' },
      body: JSON.stringify({ jsonrpc: '2.0', id: nextId++, method: 'tools/call', params: { name, arguments: args } }),
    }),
  );
  const body = await response.text();
  const message = JSON.parse(body.startsWith('{') ? body : (/^data: (.*)$/m.exec(body)?.[1] ?? 'null')) as { result?: { content: { text: string }[] } };
  return message.result?.content[0]?.text ?? '';
}

// ---- What reaches the site -----------------------------------------------------------------------

/** The files of the site's `reports` folder, and the pages they become. */
const PAGES: Record<string, string> = {
  'reports/index.html': 'reports/index.html',
  'reports/q3.html': 'reports/q3/index.html',
  'reports/unsafe.html': 'reports/unsafe/index.html',
  'reports/frames.html': 'reports/frames/index.html',
  'reports/frameset.html': 'reports/frameset/index.html',
  'reports/forms.html': 'reports/forms/index.html',
  'reports/legacy.htm': 'reports/legacy/index.html',
};

/** Words in the reports that are only in what must be left out: scripts, styles, frames, forms, hidden parts and the page's own header. */
const LEFT_OUT = [
  'SCRIPT-MARKER', 'STYLE-MARKER', 'ONLOAD-MARKER', 'ONCLICK-MARKER', 'ONERROR-MARKER', 'JS-MARKER', 'BODY-SCRIPT-MARKER',
  'NOSCRIPT-MARKER', 'TEMPLATE-MARKER', 'HIDDEN-MARKER', 'SVG-SCRIPT-MARKER', 'SVG-TEXT-MARKER', 'ANNOTATION-MARKER',
  'SRCDOC-MARKER', 'IFRAME-MARKER', 'OBJECT-MARKER', 'VIDEO-MARKER', 'AUDIO-MARKER', 'CANVAS-MARKER', 'DIALOG-MARKER',
  'NOFRAMES-MARKER', 'INPUT-MARKER', 'OPTION-MARKER', 'TEXTAREA-MARKER', 'BUTTON-MARKER', 'SITE-HEADER-MARKER',
  'NAV-MARKER', 'SITE-FOOTER-MARKER', 'ASIDE-MARKER', 'evil.example', 'alert(', 'steal(', 'iVBORw0KGgo',
];

/**
 * The tags a page's content can hold, each with the attributes it can have: those the allow-list
 * keeps, and those plainnib's own steps add, such as a heading's link to itself, a table's
 * scrolling box, a highlighted code block and its copy button.
 */
const ALLOWED: Record<string, string[]> = {
  p: ['id'], h1: ['id'], h2: ['id'], h3: ['id'], h4: ['id'], h5: ['id'], h6: ['id'],
  a: ['href', 'title', 'id', 'class', 'aria-label'],
  img: ['src', 'alt', 'title', 'width', 'height', 'loading', 'decoding'],
  ul: ['id'], ol: ['id', 'start'], li: ['id'], blockquote: ['id'], hr: [], br: [],
  table: ['id'], thead: [], tbody: [], tr: [], th: ['align'], td: ['align'],
  strong: [], em: [], del: [], code: [], kbd: [], mark: [], sub: [], sup: [], small: [], u: [], ins: [], abbr: ['title'],
  figure: ['id', 'class'], figcaption: ['id'], dl: ['id'], dt: ['id'], dd: ['id'], details: ['id', 'open'], summary: ['id'],
  div: ['class'], pre: ['class', 'style', 'tabindex'], span: ['class', 'style', 'aria-live'],
  button: ['type', 'class', 'data-code-copy', 'hidden'],
};
/** The classes plainnib's own steps give, the only ones a page's content can have. */
const CLASSES = new Set(['anchor', 'table-wrap', 'code-block', 'shiki', 'shiki-themes', 'github-light', 'github-dark', 'line', 'code-copy', 'sr-only']);

interface Element {
  nodeName: string;
  tagName?: string;
  attrs?: { name: string; value: string }[];
  childNodes?: Element[];
}

/** The page's content, as the browser reads it: the `<div class="prose">` its words are in. */
function content(html: string): Element {
  const left: Element[] = [parse(html) as unknown as Element];
  for (let next = left.pop(); next; next = left.pop()) {
    if (next.tagName === 'div' && next.attrs?.some((each) => each.name === 'class' && each.value === 'prose')) return next;
    left.push(...(next.childNodes ?? []));
  }
  assert.fail('the page has its content');
}

test('each HTML file becomes a page, and the files themselves are not in the site', async () => {
  assert.deepEqual(site.warnings, [
    `reports/unsafe.html:${await lineOf('reports/unsafe.html', 'An inline chart')}: 2 images are left out, as their addresses aren't a web address or a file of the site, such as a data: address. ` +
      'Save each image as a file in the content folder, and point to it, as in <img src="images/chart.png">.',
    `reports/q3.html:${await lineOf('reports/q3.html', 'missing.html')} links to missing.html, but there is no such file`,
  ]);
  for (const [file, page] of Object.entries(PAGES)) {
    assert.ok(site.files.has(page), `${file} becomes ${page}`);
    // Only the folder's own page is where a file was, and it is the page made from it.
    if (file !== page) assert.ok(!site.files.has(file), `${file} isn't copied`);
  }
  assert.match(text(site, 'reports/index.html'), /<main id="content" class="content">/);
  // Nothing in the site is copied from the content folder, but the image the pages show and the file outside "html".
  const copied = [...site.files.entries()].flatMap(([path, file]) => (file.source?.startsWith(SITE) ? [path] : []));
  assert.deepEqual(copied.sort(), ['extra/standalone.html', 'images/chart.png']);
  // An HTML file outside the folders of "html" is copied as it is.
  assert.equal(site.files.get('extra/standalone.html')?.source, join(SITE, 'extra', 'standalone.html'));
});

test('nothing the allow-list leaves out reaches the site: no script, style, frame, form, handler or unsafe address', async () => {
  // Every file the site has, its pages, Markdown copies, llms files, search index and pages.json alike.
  for (const [path, file] of site.files) {
    if (file.data === undefined) continue;
    const data = typeof file.data === 'string' ? file.data : Buffer.from(file.data).toString('utf8');
    for (const words of LEFT_OUT) assert.ok(!data.includes(words), `${path} has no ${words}`);
  }
  // The reports do have all of these, so the test reads what it means to.
  const reports = (await Promise.all((await readdir(join(SITE, 'reports'))).map((name) => readFile(join(SITE, 'reports', name), 'latin1')))).join('\n');
  for (const words of LEFT_OUT) assert.ok(reports.includes(words), `the reports have ${words}`);
  for (const attribute of ['onclick=', 'onload=', 'onerror=', 'style=', 'class=', 'srcset=', 'formaction=', 'srcdoc=']) assert.ok(reports.includes(attribute), attribute);

  // Each page's content, read as a browser reads it, holds only allowed tags and attributes.
  const seen = new Set<string>();
  for (const page of Object.values(PAGES)) {
    const left = [...(content(text(site, page)).childNodes ?? [])];
    for (let next = left.pop(); next; next = left.pop()) {
      left.push(...(next.childNodes ?? []));
      if (next.tagName === undefined) {
        assert.ok(next.nodeName === '#text', `${page} has only elements and text, not ${next.nodeName}`);
        continue;
      }
      const allowed = ALLOWED[next.tagName];
      assert.ok(allowed, `${page} has no <${next.tagName}>`);
      seen.add(next.tagName);
      for (const { name, value } of next.attrs ?? []) {
        assert.ok(allowed.includes(name), `${page}: <${next.tagName}> has no ${name}="${value}"`);
        if (name === 'class') for (const each of value.split(' ')) assert.ok(CLASSES.has(each), `${page}: <${next.tagName}> has plainnib's own classes only, not ${each}`);
        // Only a highlighted code block has styles, which are its colours.
        if (name === 'style') assert.match(value, /^(--shiki-[a-z-]+:#[0-9a-fA-F]{3,8};?)+$/, `${page}: a style on <${next.tagName}> is a code block's colours`);
        if (name === 'href' || name === 'src') assert.match(value, /^(https?:\/\/|\/|#)/, `${page}: <${next.tagName} ${name}="${value}"> is a web address, a path or an anchor`);
      }
    }
  }
  // What the reports hold is kept.
  for (const tag of ['h1', 'h2', 'h3', 'p', 'a', 'img', 'ul', 'ol', 'li', 'table', 'th', 'td', 'pre', 'strong', 'em', 'code', 'kbd', 'abbr', 'sub', 'mark', 'figure', 'figcaption', 'dl', 'dt', 'dd', 'details', 'summary', 'blockquote', 'hr', 'br']) {
    assert.ok(seen.has(tag), `a report keeps its <${tag}>`);
  }
});

test('links keep their words, and only web addresses, paths and anchors', () => {
  const unsafe = text(site, 'reports/unsafe.md');
  assert.equal(
    unsafe,
    [
      '# Unsafe things',
      '',
      '## Event handlers and styles',
      '',
      'Text with a styled span and **bold words**.',
      '',
      '![A chart](https://example.com/docs/images/chart.png)',
      '',
      '## Addresses',
      '',
      '- a script link',
      '- spaced and capitalised',
      '- with a tab inside',
      '- a VBScript link',
      '- a data link',
      '- an email link',
      '- [a web link](https://example.com/)',
      '',
      'An inline chart',
      '',
      '## Scripts and styles in the content',
      '',
      'Math stays as its text: x+1.',
      '',
      'Kept after them.',
      '',
    ].join('\n'),
  );
  const page = text(site, 'reports/unsafe/index.html');
  assert.match(page, /<li><a href="https:\/\/example\.com\/">a web link<\/a><\/li>/);
  assert.match(page, /<img src="\/docs\/images\/chart\.png" alt="A chart" width="30" height="20" loading="lazy" decoding="async">/);
});

test('the title and description come from the head, and the content from <main>, <article> or <body>', () => {
  const pages = JSON.parse(text(site, '_plainnib/pages.json')) as { pages: { path: string; title: string; description: string }[] };
  const of = (path: string) => pages.pages.find((page) => page.path === path);
  assert.deepEqual(of('reports/q3'), { ...of('reports/q3'), title: 'Sales report, third quarter', description: 'Sales by region and month, from July to September.' });
  assert.deepEqual(of('reports'), { ...of('reports'), title: 'Reports', description: 'Every report, exported from the analytics tool.' });
  assert.equal(of('reports/legacy')?.title, 'Café menu');

  // The <h1> that repeats the title isn't shown again; one that says something else is.
  assert.ok(!content(text(site, 'reports/q3/index.html')).childNodes?.some((node) => node.tagName === 'h1'));
  assert.match(text(site, 'reports/forms.md'), /^# A form\n\n# Sign up\n\nYour details\n\nName Plan\n\nFill in the form above\.\n$/);
  // A frameset has no body, so its page has only its title.
  assert.equal(text(site, 'reports/frameset.md'), '# A frameset\n\n\n');
  // With neither <main> nor <article>, the body without the page's own header, nav and footer, but with a section's.
  // Its character set is read from its <meta>: windows-1252, where 0x96 is a dash and 0x80 the euro sign.
  assert.equal(text(site, 'reports/legacy.md'), '# Café menu\n\nCrème brûlée – €3.50\n\n## Drinks\n\nTea.\n\nServed until five.\n');
});

test('headings get ids, and join the table of contents and search', () => {
  const page = text(site, 'reports/q3/index.html');
  for (const id of ['summary', 'totals', 'by-month', 'method']) assert.match(page, new RegExp(`<h[23] id="${id}">`));
  const toc = /<ul class="toc-list">([^]*?)<\/ul>/.exec(page)?.[1] ?? '';
  assert.deepEqual([...toc.matchAll(/href="#([^"]+)"/g)].map((match) => match[1]), ['summary', 'totals', 'by-month', 'method']);
  // `[#id]` in a heading of the file is its text: everything in it is.
  const stored = Object.values((JSON.parse(text(site, '_plainnib/search.json')) as { index: { storedFields: Record<string, { path: string; anchor: string; heading: string; text: string }> } }).index.storedFields);
  const sections = stored.filter((section) => section.path === 'reports/q3');
  assert.deepEqual(sections.map((section) => section.heading), ['', 'Summary', 'Totals', 'By month', 'Method']);
  assert.match(sections.find((section) => section.anchor === 'totals')?.text ?? '', /North 120 131 140 South \| coast 98 97 105/);
});

test('links are checked and lead to the pages made from HTML files, and code is highlighted', async () => {
  assert.match(text(site, 'index.html'), /<a href="\/docs\/reports\/q3\/">the third quarter<\/a>, and <a href="\/docs\/reports\/q3\/#totals">its totals<\/a>/);
  const page = text(site, 'reports/q3/index.html');
  assert.match(page, /<a href="\/docs\/reports\/forms\/" title="The sign-up form">the sign-up form<\/a>/);
  assert.match(page, /<a href="\/docs\/reports\/unsafe\/#top-id">the unsafe page<\/a>/);
  assert.match(page, /<figcaption>Sales by month, <a href="#totals">as in the table<\/a>\.<\/figcaption>/);
  assert.match(page, /<img src="\/docs\/images\/chart\.png" alt="Sales by month, as bars" title="Sales by month" width="30" height="20"/);
  assert.match(text(site, 'reports/index.html'), /<li><a href="\/docs\/reports\/legacy\/">The café menu<\/a><\/li>/);
  // Highlighted as a Python code block is, with its code as written.
  assert.match(page, /<figure class="code-block"><pre class="shiki shiki-themes github-light github-dark"[^>]*><code><span class="line"><span style="[^"]*">totals <\/span>/);

  // A link to an anchor the page doesn't have is named by its file and line.
  const dir = await project({
    'plainnib.json': '{"html": ["pages"]}',
    'pages/a.html': '<title>A</title>\n<h2 id="here">Here</h2>\n<p><a href="b.html#there">B</a> and <a href="#nowhere">nowhere</a>.</p>\n',
    'pages/b.html': '<title>B</title>\n<h2>There</h2>\n',
  });
  assert.deepEqual((await buildSite(dir, { renderer })).warnings, ['pages/a.html:3 links to #nowhere, but this page has no heading or element with that id.']);
});

test('the Markdown copy is written from what was kept, with tables, lists and code blocks', () => {
  const copy = text(site, 'reports/q3.md');
  assert.match(copy, /^# Sales report, third quarter\n\n> Sales by region and month, from July to September\.\n\nSales grew by \*\*12%\*\* over the second quarter, led by \*the north\*\. The figures are in USD, and CO2 per order is down\. Press `Ctrl` \+ `F` to search for a `region_id`\.\n/);
  assert.ok(
    copy.includes(
      [
        '| Region         |      Month     |        |           |',
        '| -------------- | :------------: | -----: | --------: |',
        '|                |      July      | August | September |',
        '| North          |       120      |    131 |       140 |',
        '| South \\| coast |       98       |     97 |       105 |',
        '| West           | *Not open yet* |        |           |',
        '| All            |       218      |    228 |       245 |',
      ].join('\n'),
    ),
    copy,
  );
  assert.ok(copy.includes('Each month is compared with the same month last year.\\\nJuly was the strongest.\n\nSeptember was close behind.\n\n3. July: up 15%.\n4. August: up 9%.\n   - Two holidays.\n5. September: up 12%.\n'), copy);
  assert.ok(copy.includes('```python\ntotals = {}\nfor row in rows:\n    totals[row.region] = totals.get(row.region, 0) + row.sales\nprint(totals)  # <done>\n```\n'), copy);
  assert.ok(copy.includes('[the sign-up form](https://example.com/docs/reports/forms.md "The sign-up form"), [the unsafe page](https://example.com/docs/reports/unsafe.md#top-id)'), copy);
  assert.match(text(site, 'llms-full.txt'), /# Sales report, third quarter\n/);
});

test('an agent lists, reads and searches the HTML pages through MCP', async () => {
  const handler = createDocsMcpHandler({ site: buildSource(site) });
  try {
    assert.match(await callTool(handler, 'list_pages', {}), /- Sales report, third quarter: https:\/\/example\.com\/docs\/reports\/q3\//);
    const page = await callTool(handler, 'read_page', { url: 'reports/q3' });
    assert.match(page, /^# Sales report, third quarter\n\nURL: https:\/\/example\.com\/docs\/reports\/q3\/\n/);
    assert.match(page, /\| North {10}\| {7}120 {6}\| {4}131 \| {7}140 \|/);
    const hits = await callTool(handler, 'search_docs', { query: 'returns counted', limit: 1 });
    assert.match(hits, /^1\. Sales report, third quarter › Method\n {3}https:\/\/example\.com\/docs\/reports\/q3\/#method/);
  } finally {
    await handler.close?.();
  }
});

test('blocks kept only for their words still start and end a line, on the page, in the Markdown copy and in search', async () => {
  const dir = await project({
    'plainnib.json': '{"html": ["pages"]}',
    'pages/q3.html': [
      '<!doctype html><title>Q3</title>',
      '<div>Revenue: 10</div><div>Cost: 5</div>',
      '<section>North</section><section>South</section>',
      '<h2>Lines</h2>',
      '<div>Line one<br></div><div>Line two</div>',
      '<div>Kept apart</div><div><br></div><div>by an empty line.</div>',
      '<p>Inline <span>spans</span><span>stay</span> together, as in a browser.</p>',
      '<ul><li><div>An item</div><div>on two lines</div></li></ul>',
      '<a href="https://example.com/"><div>A card</div><div>with its words</div></a>',
      '<pre><code><div>x = 1</div><div>y = 2</div></code></pre>',
    ].join('\n'),
  });
  const made = await buildSite(dir, { renderer });
  assert.deepEqual(made.warnings, []);
  assert.equal(
    text(made, 'pages/q3.md'),
    [
      '# Q3',
      '',
      'Revenue: 10\\',
      'Cost: 5\\',
      'North\\',
      'South',
      '',
      '## Lines',
      '',
      // A line break at the end of a block, and a block with nothing in it, add no line; a block of only a line break adds an empty one.
      'Line one\\',
      'Line two\\',
      'Kept apart',
      '',
      'by an empty line.',
      '',
      'Inline spansstay together, as in a browser.',
      '',
      '- An item\\',
      '  on two lines',
      '',
      '[A card\\',
      'with its words](https://example.com/)',
      '',
      '```',
      'x = 1',
      'y = 2',
      '```',
      '',
    ].join('\n'),
  );
  assert.match(text(made, 'pages/q3/index.html'), /<div class="prose"><p>Revenue: 10<br>\nCost: 5<br>\nNorth<br>\nSouth<\/p>/);
  assert.match(text(made, 'pages/q3/index.html'), /<p><a href="https:\/\/example\.com\/">A card<br>\nwith its words<\/a><\/p>/);
  const stored = Object.values((JSON.parse(text(made, '_plainnib/search.json')) as { index: { storedFields: Record<string, { path: string; text: string }> } }).index.storedFields);
  assert.deepEqual(stored.filter((section) => section.path === 'pages/q3').map((section) => section.text), [
    'Revenue: 10 Cost: 5 North South',
    'Line one Line two Kept apart by an empty line. Inline spansstay together, as in a browser. An item on two lines A card with its words x = 1 y = 2',
  ]);
});

test('a block kept only for its words gives its id to what it holds first, or to an anchor on its line', async () => {
  const dir = await project({
    'plainnib.json': '{"html": ["pages"]}',
    'pages/ids.html': '<title>Ids</title><div id="first"><p>Held.</p></div><section id="second"><div><h2>Heading</h2></div></section><p>Before</p><div id="third">Words</div>',
  });
  const page = text(await buildSite(dir, { renderer }), 'pages/ids/index.html');
  assert.match(page, /<p id="first">Held\.<\/p>\n<h2 id="second">Heading/);
  assert.match(page, /<p>Before<\/p>\n<p><a id="third"><\/a>Words<\/p>/);
});

// ---- Settings, versions and limits ---------------------------------------------------------------

test('plainnib version copies the folder of HTML pages, and the version keeps the pages it had', async () => {
  const dir = await mkdtemp(join(tmp, 'versioned-'));
  await cp(SITE, dir, { recursive: true });
  await writeFile(join(dir, 'package.json'), '{}\n');
  await mkdir(join(dir, 'node_modules'));
  await symlink(PACKAGE, join(dir, 'node_modules', 'parse5'));
  const made = await makeVersion(dir, '1.0');
  assert.ok(made.changes.includes('Added versions/1.0/reports to "html", so its HTML files are pages in the new version too.'), made.changes.join('\n'));
  assert.deepEqual((JSON.parse(await readFile(join(dir, 'plainnib.json'), 'utf8')) as { html: string[] }).html, ['reports', 'versions/1.0/reports']);
  // The current report changes; the copy keeps what it had.
  const q3 = join(dir, 'reports', 'q3.html');
  await writeFile(q3, (await readFile(q3, 'utf8')).replace('Sales grew by', 'Sales rose by'));
  const versioned = await buildSite(dir, { renderer });
  assert.match(text(versioned, 'reports/q3.md'), /Sales rose by/);
  assert.match(text(versioned, '1.0/reports/q3.md'), /Sales grew by/);
  assert.ok(!versioned.files.has('versions/1.0/reports/q3.html') && !versioned.files.has('1.0/reports/q3.html'), 'the copy isn\'t served either');
});

test('a Markdown file and an HTML file of the same name would be one page, so the build stops', async () => {
  const dir = await project({ 'plainnib.json': '{"html": ["reports"]}', 'reports/q3.md': '# Q3\n', 'reports/q3.html': '<title>Q3</title>' });
  await assert.rejects(buildSite(dir, { renderer }), { message: /^reports\/q3\.html and reports\/q3\.md would both be the page at \/reports\/q3|^reports\/q3\.md and reports\/q3\.html would both be the page at \/reports\/q3/ });
});

test('a file too large, too deep, too wide or in an unknown character set gets a warning naming it, not a stopped build', async () => {
  const deep = (n: number, open: string, close: string) => `${open.repeat(n)}deep${close.repeat(n)}`;
  const dir = await project({
    'plainnib.json': '{"html": ["pages"]}',
    'pages/huge.html': `<title>Huge</title><script>${'x'.repeat(MAX_HTML_FILE_BYTES)}</script>`,
    'pages/rows.html': `<title>Rows</title><table>${'<tr><td>a</td><td>b</td><td>c</td></tr>'.repeat(Math.ceil(MAX_HTML_NODES / 7) + 1)}</table>`,
    'pages/divs.html': `<title>Divs</title>\n<p>Start.</p>\n${deep(100_000, '<div>', '</div>')}`,
    'pages/lists.html': `<title>Lists</title>\n${deep(1000, '<ul><li>', '</li></ul>')}`,
    'pages/bold.html': `<title>Bold</title>\n<p>${deep(5000, '<b><i>', '</i></b>')}</p>`,
    'pages/spans.html': `<title>Spans</title>\n<table><tr>${'<td colspan="1000" rowspan="1000">x</td>'.repeat(200)}</tr></table>`,
    'pages/charset.html': '<meta charset="x-no-such-set"><title>Charset</title><p>café</p>',
  });
  const started = performance.now();
  const made = await buildSite(dir, { renderer });
  assert.ok(performance.now() - started < within(20_000), 'the build stays quick');
  const deeply = (file: string, line: number) =>
    `${file}:${line}: elements are nested too deeply here: more than 256 elements, 64 lists, quotes and tables, or 16 bold, italic and other inline elements inside each other. What is deeper is shown as plain text.`;
  assert.deepEqual(made.warnings.sort(), [
    deeply('pages/bold.html', 2),
    'pages/charset.html says it is written in the character set "x-no-such-set", which plainnib can\'t read, so it is read as UTF-8. Save it as UTF-8.',
    deeply('pages/divs.html', 3),
    'pages/huge.html is 10 MB, larger than the 10 MB an HTML page can be, so it is left out of the site. Split it into smaller pages.',
    deeply('pages/lists.html', 2),
    'pages/rows.html would make a page of 250,013 parts (headings, paragraphs, table cells, runs of text and the like), more than the 250,000 a page can have, so it is left out of the site. Split it into smaller pages.',
    'pages/spans.html:2: the tables\' colspan and rowspan would add more than 100,000 cells, so from here on they count as 1.',
  ]);
  assert.ok(!made.files.has('pages/huge/index.html') && !made.files.has('pages/rows/index.html'), 'the files too large are left out');
  assert.match(text(made, 'pages/divs.md'), /^# Divs\n\nStart\.\n\ndeep\n$/);
  assert.match(text(made, 'pages/bold.md'), /deep/);
  assert.equal(text(made, 'pages/charset.md'), '# Charset\n\ncafé\n');
});

test('an HTML file in a folder of "html" is never copied as it is, whichever way the setting writes its accents, through a link or in a version', async () => {
  // é as e and an accent on disk, and as one character in the settings, as a Mac's disk finds the folder either way.
  const page = '<title>Q3</title><h2>Totals</h2><p>Up.</p><script>alert("RAW-SCRIPT")</script>';
  const dir = await project({ 'plainnib.json': JSON.stringify({ html: ['rapporté'] }), 'rapporté/q3.html': page });
  const linked = join(tmp, `linked-${Math.random().toString(36).slice(2)}`);
  await symlink(dir, linked);
  const titles = (made: SiteBuild) => (JSON.parse(text(made, '_plainnib/pages.json')) as { pages: { title: string }[] }).pages.map((each) => each.title);
  const noOriginal = (made: SiteBuild) => {
    for (const [path, file] of made.files) {
      assert.ok(!file.source?.endsWith('.html'), `${path} isn't copied from an HTML file`);
      if (file.data !== undefined) assert.ok(!(typeof file.data === 'string' ? file.data : Buffer.from(file.data).toString('utf8')).includes('RAW-SCRIPT'), `${path} has no script`);
    }
  };
  for (const root of [dir, linked]) {
    const made = await buildSite(root, { renderer });
    assert.deepEqual(made.warnings, []);
    noOriginal(made);
    assert.deepEqual(titles(made), ['Home', 'Q3']);
  }
  await makeVersion(dir, '1.0');
  const versioned = await buildSite(dir, { renderer });
  noOriginal(versioned);
  // The version keeps its page, from its copy.
  assert.deepEqual(titles(versioned), ['Home', 'Q3', 'Home', 'Q3']);
});

test('MathML nested thousands deep is cut off at the depth limit, as other elements are, with a warning naming the file', async () => {
  const dir = await project({
    'plainnib.json': '{"html": ["pages"]}',
    'pages/math.html': `<title>Math</title>\n<p>Start.</p>\n<p><math>${'<mrow>'.repeat(4000)}<mi>x</mi>${'</mrow>'.repeat(4000)}</math></p>`,
  });
  const made = await buildSite(dir, { renderer });
  assert.deepEqual(made.warnings, [
    'pages/math.html:3: elements are nested too deeply here: more than 256 elements, 64 lists, quotes and tables, or 16 bold, italic and other inline elements inside each other. What is deeper is shown as plain text.',
  ]);
  assert.equal(text(made, 'pages/math.md'), '# Math\n\nStart.\n\nx\n');
});

test('a long, flat file near the 10 MB limit is read in a few seconds, or left out with a warning naming it', async () => {
  const most = MAX_HTML_FILE_BYTES - 1000;
  const fill = (start: string, piece: string, end: string) => `${start}${piece.repeat(Math.floor((most - start.length - end.length) / piece.length))}${end}`;
  const parts = (file: string, count: string) =>
    `${file} would make a page of ${count} parts (headings, paragraphs, table cells, runs of text and the like), more than the 250,000 a page can have, so it is left out of the site. Split it into smaller pages.`;
  // Each line is a text and a line break, in one paragraph: the paragraph counts one, and the last line has no break.
  const lines = Math.floor((most - '<title>Log</title><div></div>'.length) / 'log line<br>\n'.length);
  const shapes: { file: string; html: string; warnings: string[] }[] = [
    // A log saved as HTML: one <div> of lines, each ending in <br>.
    { file: 'pages/log.html', html: fill('<title>Log</title><div>', 'log line<br>\n', '</div>'), warnings: [parts('pages/log.html', (2 * lines).toLocaleString('en-US'))] },
    // The cells of a table are counted as they are read, so it is left out without reading the rest.
    { file: 'pages/rows.html', html: fill('<title>Rows</title><table>', '<tr><td>1</td></tr>\n', '</table>'), warnings: [parts('pages/rows.html', 'at least 250,001')] },
    // One paragraph of inline elements becomes one paragraph.
    { file: 'pages/spans.html', html: fill('<title>Spans</title><p>', '<span>ab </span>', '</p>'), warnings: [] },
    // One wide row gives every short row below it a cell for each of its columns.
    { file: 'pages/wide.html', html: fill(`<title>Wide</title><table><tr>${'<td>x'.repeat(1000)}`, '<tr><td>1', '</table>'), warnings: [parts('pages/wide.html', 'at least 251,000')] },
    { file: 'pages/spanned.html', html: `<title>Spanned</title><table><tr><td colspan="1000" rowspan="65534">x${'<tr>'.repeat(65_534)}</table>`, warnings: [parts('pages/spanned.html', 'at least 251,000')] },
  ];
  for (const shape of shapes) {
    const dir = await project({ 'plainnib.json': '{"html": ["pages"]}', [shape.file]: shape.html });
    const started = performance.now();
    const made = await buildSite(dir, { renderer });
    const took = performance.now() - started;
    assert.ok(took < within(10_000), `${shape.file} is read in ${Math.round(took)} ms`);
    assert.deepEqual(made.warnings, shape.warnings);
    assert.equal(made.files.has(shape.file.replace(/\.html$/, '/index.html')), shape.warnings.length === 0);
    await rm(dir, { recursive: true, force: true });
  }
});
