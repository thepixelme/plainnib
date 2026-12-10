import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { buildSite, type SiteBuild } from '../src/build.ts';

const TABS = new URL('./fixtures/tabs/', import.meta.url).pathname;
let build: SiteBuild;
const file = (path: string) => {
  const data = build.files.get(path)?.data;
  assert.ok(data !== undefined, `${path} was not built`);
  return String(data);
};
const prose = (path: string) => /<div class="prose">([^]*?)<\/div>\n<\/article>/.exec(file(path))?.[1] ?? '';

let scratch: string;
before(async () => {
  build = await buildSite(TABS);
  scratch = await mkdtemp(join(tmpdir(), 'plainnib-mdx-'));
});
after(() => rm(scratch, { recursive: true, force: true }));

/** Builds a site holding one page, `page.mdx`, and returns the build or its error. */
async function buildPage(source: string, name = 'page.mdx') {
  const dir = await mkdtemp(join(scratch, 'site-'));
  await writeFile(join(dir, name), source);
  await writeFile(join(dir, 'other.md'), '# Other\n');
  return buildSite(dir);
}
const FRONT = '---\ntitle: Page\n---\n\n'; // the body starts on line 5

test('each component becomes its HTML, with links resolved', () => {
  const html = prose('components/index.html');
  assert.match(html, /<p>Intro with <kbd>Ctrl<\/kbd> and a <a href="\/status\/">link<\/a>.<\/p>/);
  assert.match(html, /<div class="callout callout-warn" role="note"><span class="callout-icon"><svg[^]*?<\/svg><\/span><div class="callout-content"><p class="callout-title">Careful<\/p><p>Read the <a href="\/changelog\/">changelog<\/a> first.<\/p><\/div><\/div>/);
  assert.match(html, /<div class="callout callout-info" role="note" aria-label="Note">/);
  assert.match(html, /<div class="callout callout-idea" role="note">[^]*?<p class="callout-title">Tip<\/p><p>Alerts work in MDX too.<\/p>/);
  assert.match(html, /<div class="tabs" data-group-id="pm" data-persist=""><div class="tab-list"><button type="button" id="lg-tabs-1-tab-0" aria-controls="lg-tabs-1-0">npm<\/button><button type="button" id="lg-tabs-1-tab-1" aria-controls="pnpm-way">pnpm<\/button><\/div>/);
  assert.match(html, /<div class="tab-panel" id="lg-tabs-1-0" data-value="npm" data-selected=""><p class="tab-label">npm<\/p><h3 id="with-npm">/);
  assert.match(html, /<div class="tab-panel" id="lg-tabs-2-1" data-value="pnpm" data-selected="">/, 'defaultIndex picks the open tab');
  assert.match(html, /<a class="card" href="\/status\/"><span class="card-icon" aria-hidden="true">⚡<\/span><p class="card-title">Status<\/p><div class="card-body"><p>See whether <strong>everything<\/strong> is up.<\/p><\/div><\/a>/);
  assert.match(html, /<span class="card-icon icon-mask" aria-hidden="true" style="--icon:url\(&#x22;\/img\/help\.svg&#x22;\)"><\/span>/);
  assert.match(html, /<div class="card"><img class="card-icon" src="\/developers\/api\.color\.svg" alt="">/);
  assert.match(html, /<div class="steps"><div class="step"><h3 id="first">/);
  assert.match(html, /<details class="accordion" id="why" name="lg-accordions-1"><summary>Why\?<\/summary><div class="accordion-body"><p>Because.<\/p><\/div><\/details>/);
  assert.match(html, /<details class="files-folder" open><summary><svg[^]*?<\/svg>src<\/summary>/);
  assert.match(html, /<img src="\/img\/help\.svg" alt="Help icon" width="24" height="24" loading="lazy" decoding="async">/);
  assert.doesNotMatch(html, /comment/);
});

test('headings inside components are in the table of contents and split search', () => {
  assert.match(file('components/index.html'), /<a href="#with-npm">With npm<\/a>[^]*<a href="#first">First<\/a>/);
  const search = file('_plainnib/search.json');
  assert.match(search, /"With npm"/);
  assert.match(search, /pnpm again/, 'every tab is searchable, not just the open one');
});

test('the Markdown copy of an MDX page turns components into plain Markdown', () => {
  const copy = file('components.md');
  for (const part of [
    '# Components\n\n> Every built-in component.\n\nIntro with <kbd>Ctrl</kbd> and a [link](https://example.com/status.md).\n',
    '> **Careful**\n>\n> Read the [changelog](https://example.com/changelog.md) first.\n',
    '> **Note**\n>\n> No title here.\n',
    '> **Tip**\n>\n> Alerts work in MDX too.\n',
    '**npm**\n\n### With npm\n\nRun `npm install`.\n\n**pnpm**\n\nRun `pnpm add`.\n',
    '- [Status](https://example.com/status.md): See whether **everything** is up.\n- [Help](https://example.com/help/)\n- **No link**: Just text.\n',
    '1. ### First\n\n   Do this.\n\n2. ### Second\n\n   Then this.\n',
    '**Why?**\n\nBecause.\n\n**How?**\n\nHow indeed.\n',
    '```\nsrc/\n├── index.ts\n└── lib/\n    └── a.ts\npackage.json\n```\n',
    '<img src="https://example.com/img/help.svg" alt="Help icon" width="24">\n',
  ]) {
    assert.ok(copy.includes(part), `the copy should include:\n${part}\n--- copy ---\n${copy}`);
  }
  assert.doesNotMatch(copy, /<Callout|<Tabs|\{\/\*/);
});

test('GitHub alerts in .md pages become callouts, and the copy keeps them as written', () => {
  assert.match(prose('status/index.html'), /<div class="callout callout-info" role="note">[^]*?<p class="callout-title">Note<\/p><p>Checked every minute.<\/p>/);
  assert.match(prose('status/index.html'), /<blockquote>\n<p>\[!CAUTION\] not an alert/, 'the marker has to be alone on its line');
  assert.match(file('status.md'), /> \[!NOTE\]\n> Checked every minute\./);
});

test('.md pages stay plain Markdown, where < and { are just text', async () => {
  const site = await buildPage('# Plain\n\nUse {braces} and a <Callout> here, and see [the MDX page](page2.mdx).\n', 'plain.md');
  assert.ok(site.warnings.some((w) => /plain\.md:3 links to page2\.mdx, but there is no such page/.test(w)));
  const html = String(site.files.get('plain/index.html')?.data);
  assert.match(html, /Use \{braces\} and a <Callout> here/);
});

test('links to .mdx files work like links to .md files', () => {
  const site = buildPage(`${FRONT}See [the other page](other.md).\n`);
  return site.then((built) => assert.match(String(built.files.get('page/index.html')?.data), /<a href="\/other\/">the other page<\/a>/));
});

test('a folder file can list .mdx pages, and index.mdx is the folder\'s own page', async () => {
  const dir = await mkdtemp(join(scratch, 'site-'));
  await mkdir(join(dir, 'guides'));
  await writeFile(join(dir, 'guides', '_meta.json'), '{ "pages": ["b", "a.mdx"] }');
  await writeFile(join(dir, 'guides', 'index.mdx'), '# Guides\n');
  await writeFile(join(dir, 'guides', 'a.mdx'), '# A\n');
  await writeFile(join(dir, 'guides', 'b.mdx'), '# B\n');
  const site = await buildSite(dir);
  assert.deepEqual(site.warnings, []);
  assert.deepEqual(site.pages.map((page) => page.path), ['guides', 'guides/b', 'guides/a']);
});

test('what plainnib does not do stops the build, at the line and column in the file', async () => {
  const cases: [string, RegExp][] = [
    ['<Chart data="x" />\n', /page\.mdx:5:1: <Chart> isn't one of plainnib's components\. They are: Callout, Cards, Card, Steps, Step, Tabs, Tab/],
    ['import { X } from "x"\n', /page\.mdx:5:1: import and export can't be used/],
    ['Hello {name}!\n', /page\.mdx:5:7: a \{…\} expression is code/],
    ['<Callout title={user.name}>Hi</Callout>\n', /page\.mdx:5:10: the value of "title" is code[^]*\{\['a', 'b'\]\}/],
    ['<Callout {...props}>Hi</Callout>\n', /page\.mdx:5:1: <Callout> takes its attributes one by one/],
    ['<Tab value="a">Hi</Tab>\n', /page\.mdx:5:1: <Tab> has to be inside <Tabs>/],
    ['Some text <Callout>Hi</Callout> inline.\n', /page\.mdx:5:11: <Callout> has to start on a line of its own/],
    ['<Cards>\n\nText\n\n</Cards>\n', /page\.mdx:7:1: <Cards> can only hold <Card>/],
    ['<Callout type="danger">Hi</Callout>\n', /"type" on <Callout> must be info, idea, warn, error or success, not danger/],
    ['<Tabs defaultIndex="first"><Tab>a</Tab></Tabs>\n', /"defaultIndex" on <Tabs> must be a number/],
    ['<Accordions>\n<Accordion>Hi</Accordion>\n</Accordions>\n', /page\.mdx:6:1: <Accordion> needs a "title"/],
    ['<div id="a" />\n\n<Accordions>\n<Accordion title="A" id="a">x</Accordion>\n</Accordions>\n', /page\.mdx:8:1: the id "a" is already used at page\.mdx:5:1/],
    ['<div id="setup" />\n\n## Setup [#setup]\n', /page\.mdx:7: the heading "Setup" sets the id "setup", which is already used at page\.mdx:5:1\. Each id on a page must be different\./],
    ['Text\n\n<!-- old -->\n', /page\.mdx:7:2: Unexpected character `!`[^]*use `\{\/\* text \*\/\}`/],
  ];
  for (const [body, error] of cases) {
    await assert.rejects(buildPage(FRONT + body), error, body);
  }
});

test('unknown attributes and broken links in components are warnings', async () => {
  const site = await buildPage(`${FRONT}<Cards>\n<Card title="A" href="missing.md" className="wide">x</Card>\n</Cards>\n`);
  assert.ok(site.warnings.some((w) => /page\.mdx:6:1: <Card> has no "className" attribute, so it is ignored\./.test(w)), site.warnings.join('\n'));
  assert.ok(site.warnings.some((w) => /page\.mdx:6:1: the card links to missing\.md, but there is no such page/.test(w)), site.warnings.join('\n'));
});

test('attribute values can be text, numbers, true or false, a bare name, and lists of text', async () => {
  const site = await buildPage(
    `${FRONT}<Tabs items={["a", \`b\`]} defaultIndex={1} persist={false} groupId='g'>\n<Tab>one</Tab>\n<Tab>two</Tab>\n</Tabs>\n\n<Files>\n<Folder name="x" defaultOpen={true}>\n<File name="y" />\n</Folder>\n</Files>\n`,
  );
  const html = String(site.files.get('page/index.html')?.data);
  assert.match(html, /<div class="tabs" data-group-id="g"><div class="tab-list"><button[^>]*>a<\/button><button[^>]*>b<\/button>/);
  assert.match(html, /data-value="b" data-selected=""/);
  assert.match(html, /<details class="files-folder" open>/);
});

test('javascript: links in tags and components are left out, with a warning', async () => {
  const site = await buildPage(
    `${FRONT}<a href="javascript:alert(1)">a</a> [b](javascript:x)\n\n<Cards>\n<Card title="C" href=" JavaScript:void(0)">c</Card>\n</Cards>\n`,
  );
  const refused = 'has a javascript: link, which would run code, so it is not linked';
  assert.deepEqual(site.warnings, [`page.mdx:5:1: <a> ${refused}.`, `page.mdx:8:1: the card ${refused}.`, `page.mdx:5 ${refused}`]);
  const html = String(site.files.get('page/index.html')?.data);
  assert.match(html, /<p><a>a<\/a> <a>b<\/a><\/p>/);
  assert.match(html, /<div class="card"><p class="card-title">C<\/p>/, 'the card is no longer a link');
  assert.doesNotMatch(html, /javascript/i);
  const copy = String(site.files.get('page.md')?.data);
  assert.match(copy, /<a>a<\/a> b\n/);
  assert.match(copy, /- \*\*C\*\*: c\n/);
});

test('every attribute that holds an address is checked for javascript:, in tags and in raw HTML, and left out of the copy too', async () => {
  const tags = await buildPage(
    `${FRONT}<form action="javascript:alert(1)"><button formAction="javascript:alert(2)">Go</button></form>\n\n` +
      '<p><object data=" JavaScript:x">o</object> <q cite="javascript:x">q</q> <video poster="javascript:x" /> <a ping="javascript:x" xlinkHref="javascript:x">a</a></p>\n',
  );
  const refused = (where: string, tag: string, key: string) => `page.mdx:${where}: <${tag}> has a javascript: address in "${key}", which would run code, so it is left out.`;
  assert.deepEqual(tags.warnings, [
    refused('5:1', 'form', 'action'),
    refused('5:36', 'button', 'formAction'),
    refused('7:4', 'object', 'data'),
    refused('7:44', 'q', 'cite'),
    refused('7:73', 'video', 'poster'),
    refused('7:105', 'a', 'ping'),
    refused('7:105', 'a', 'xlinkHref'),
  ]);
  assert.doesNotMatch(String(tags.files.get('page/index.html')?.data), /javascript/i);
  assert.doesNotMatch(String(tags.files.get('page.md')?.data), /javascript/i);
  assert.match(String(tags.files.get('page.md')?.data), /<form><button>Go<\/button><\/form>/);

  const raw = await buildPage(
    '# Page\n\n<form action="javascript:alert(1)"><button formaction="javascript:alert(2)">Go</button></form>\n\n<object data="javascript:x"></object> <video poster=javascript:x></video> <q cite="&#106;avascript:x">q</q>\n',
    'page.md',
  );
  assert.equal(raw.warnings.filter((warning) => warning.includes('javascript:')).length, 5);
  assert.doesNotMatch(String(raw.files.get('page/index.html')?.data), /javascript/i);
  assert.doesNotMatch(String(raw.files.get('page.md')?.data), /javascript/i);
});

test('attribute values can be objects of plain data, with negative numbers, null, lists and nested objects', async () => {
  const site = await buildPage(
    `${FRONT}<TypeTable\n  type={{\n    a: { type: 'number', default: -1.5 },\n    "b-c": { type: \`text\`, default: null, required: true, deprecated: false },\n    3: { type: 'list', default: [1, 'two', { three: [true] }] },\n    __proto__: { type: 'kept' },\n  }}\n/>\n`,
  );
  assert.deepEqual(site.warnings, []);
  const html = String(site.files.get('page/index.html')?.data);
  for (const [name, type, value] of [['a', 'number', '-1.5'], ['b-c', 'text', 'null'], ['3', 'list', '[1,"two",{"three":[true]}]'], ['__proto__', 'kept', undefined]]) {
    const def = value === undefined ? '<span class="type-none" aria-hidden="true">—</span>' : `<code>${value}</code>`;
    assert.ok(html.includes(`<code class="type-name">${name}</code>`) && html.includes(`<td><code>${type}</code></td><td>${def}</td>`), `${name}\n${html}`);
  }
});

test('anything in {…} that isn\'t plain data stops the build, pointing at where it is', async () => {
  const rest = "Use plain data: text (\"…\"), numbers ({2}), true, false, null, lists ({['a', 'b']}) and objects ({{ a: 1 }}).";
  const cases: [string, string][] = [
    ['{{\n  url: { type: "x" },\n  timeout,\n}}', '7:3: the value of "type" is code, and plainnib pages run no code: { timeout } is short for { timeout: timeout }, which reads a variable.'],
    ['{{ ...base }}', '5:20: the value of "type" is code, and plainnib pages run no code: ...spread copies from a variable.'],
    ['{{ [key]: { type: "x" } }}', '5:20: the value of "type" is code, and plainnib pages run no code: a key in [brackets] is worked out by code.'],
    ['{{ a() { return 1 } }}', '5:20: the value of "type" is code, and plainnib pages run no code: a method, getter or setter.'],
    ['{{ get a() { return 1 } }}', '5:20: the value of "type" is code, and plainnib pages run no code: a method, getter or setter.'],
    ['{{ a: { type: name } }}', '5:31: the value of "type" is code, and plainnib pages run no code: name is a variable.'],
    ['{{ a: { type: String(1) } }}', '5:31: the value of "type" is code, and plainnib pages run no code: it calls a function.'],
    ['{{ a: { type: `x${y}` } }}', '5:31: the value of "type" is code, and plainnib pages run no code: a template with ${…} in it.'],
    ['{{ a: { type: "x", default: 1 + 2 } }}', '5:45: the value of "type" is code, and plainnib pages run no code: a calculation.'],
    ['{{ a: { type: "x", default: undefined } }}', "5:45: the value of \"type\" is code, and plainnib pages run no code: undefined isn't data; use null, or leave the key out."],
    ['{{ a: { type: "x", default: /x/ } }}', '5:45: the value of "type" is code, and plainnib pages run no code: a regular expression.'],
    ['{{ a: { type: "x", default: [1, ...more] } }}', '5:49: the value of "type" is code, and plainnib pages run no code: ...spread copies from a variable.'],
    ['{{ a: { type: "x", default: [1, , 2] } }}', '5:45: the value of "type" is code, and plainnib pages run no code: a list with an empty place in it, such as [1, , 2].'],
    ['{() => 1}', '5:12: the value of "type" is code, and plainnib pages run no code: it is a function.'],
    ['{{ a: { type: "x" }, a: { type: "y" } }}', '5:38: the value of "type" has "a" twice. Each key can be there once.'],
  ];
  for (const [value, message] of cases) {
    const error = await buildPage(`${FRONT}<TypeTable type=${value} />\n`).then(() => undefined, (caught: Error) => caught.message);
    assert.ok(error?.startsWith(`page.mdx:${message}`), `${value}\nwanted: page.mdx:${message}\ngot:    ${error}`);
    if (!message.includes('twice')) assert.ok(error?.endsWith(rest), error);
  }
  await assert.rejects(buildPage(`${FRONT}<Tabs items={[1, 2]}><Tab>a</Tab></Tabs>\n`), /"items" on <Tabs> must be a list of text/);
  await assert.rejects(buildPage(`${FRONT}<Callout title={{ a: 1 }}>Hi</Callout>\n`), /"title" on <Callout> must be text/);
  await assert.rejects(buildPage(`${FRONT}<TypeTable type="string" />\n`), /"type" on <TypeTable> must be an object, such as \{\{ url: \{ type: 'string' \} \}\}/);
  await assert.rejects(buildPage(`${FRONT}<div data-x={null} />\n`), /"data-x" on <div> must be text, a number, or true or false/);
});
