import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { buildSite } from '../src/build.ts';

let scratch: string;
before(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'plainnib-type-table-'));
});
after(() => rm(scratch, { recursive: true, force: true }));

const FRONT = '---\ntitle: Page\n---\n\n'; // the body starts on line 5

/** Builds a site holding `page.mdx` and an `other.md` to link to. */
async function buildPage(source: string) {
  const dir = await mkdtemp(join(scratch, 'site-'));
  await writeFile(join(dir, 'page.mdx'), source);
  await writeFile(join(dir, 'other.md'), '# Other\n\n## Part\n');
  await writeFile(join(dir, 'plainnib.json'), '{ "title": "T", "url": "https://example.com/" }');
  return buildSite(dir);
}

const TABLE = `${FRONT}Before.

<TypeTable
  type={{
    timeout: { type: 'number', default: '30', description: 'Seconds to wait. See [the other page](other.md#part).' },
    url: {
      type: 'string',
      required: true,
      description: \`
        The page to check, such as \\\`https://example.com\\\`.

        - Must be **absolute**.
        - Keys are kept <kbd>as is</kbd>.

        \\\`\\\`\\\`json
        { "a": 1 }
        \\\`\\\`\\\`
      \`,
    },
    mode: { type: "'fast' | 'slow'", default: 'fast', deprecated: true },
  }}
/>

After.
`;

test('a type table shows each field\'s name, type and default, with its description in a row underneath', async () => {
  const site = await buildPage(TABLE);
  assert.deepEqual(site.warnings, []);
  const html = String(site.files.get('page/index.html')?.data);
  const table = /<div class="table-wrap type-table">[^]*?<\/table><\/div>/.exec(html)?.[0] ?? '';
  assert.match(table, /^<div class="table-wrap type-table"><table><thead><tr><th scope="col">Field<\/th><th scope="col">Type<\/th><th scope="col">Default<\/th><\/tr><\/thead>/);
  assert.match(
    table,
    /<tbody class="type-field"><tr><th scope="row"><code class="type-name">timeout<\/code><\/th><td><code>number<\/code><\/td><td><code>30<\/code><\/td><\/tr><tr class="type-description"><td colspan="3"><p>Seconds to wait\. See <a href="\/other\/#part">the other page<\/a>\.<\/p><\/td><\/tr><\/tbody>/,
  );
  // Required and deprecated are words, not only a colour.
  assert.match(table, /<th scope="row"><code class="type-name">url<\/code> <span class="type-tag type-tag-required">required<\/span><\/th><td><code>string<\/code><\/td><td><span class="type-none" aria-hidden="true">—<\/span><\/td>/);
  assert.match(table, /<th scope="row"><s><code class="type-name">mode<\/code><\/s> <span class="type-tag type-tag-deprecated">deprecated<\/span><\/th><td><code>'fast' \| 'slow'<\/code><\/td><td><code>fast<\/code><\/td><\/tr><\/tbody>/);
  // The description is Markdown, read like the page: its common indent is taken away, and its code block is highlighted.
  assert.match(table, /<td colspan="3"><p>The page to check, such as <code>https:\/\/example\.com<\/code>\.<\/p><ul>\n<li>Must be <strong>absolute<\/strong>\.<\/li>\n<li>Keys are kept <kbd>as is<\/kbd>\.<\/li>\n<\/ul><figure class="code-block"><pre class="shiki/);
  assert.doesNotMatch(table, /<pre><code>\s*The page/, 'an indented description is not a code block');
});

test('the Markdown copy, search and llms-full.txt get the table as a Markdown table', async () => {
  const site = await buildPage(TABLE);
  const copy = String(site.files.get('page.md')?.data);
  assert.ok(
    copy.includes(
      [
        'Before.',
        '',
        '| Field               | Type               | Default | Description                                                                                                                       |',
        '| ------------------- | ------------------ | ------- | --------------------------------------------------------------------------------------------------------------------------------- |',
        '| `timeout`           | `number`           | `30`    | Seconds to wait. See [the other page](https://example.com/other.md#part).                                                         |',
        '| `url` (required)    | `string`           |         | The page to check, such as `https://example.com`.<br>- Must be **absolute**.<br>- Keys are kept <kbd>as is</kbd>.<br>`{ "a": 1 }` |',
        "| `mode` (deprecated) | `'fast' \\| 'slow'` | `fast`  |                                                                                                                                   |",
        '',
        'After.',
      ].join('\n'),
    ),
    copy,
  );
  assert.match(String(site.files.get('llms-full.txt')?.data), /\| `timeout` +\| `number` +\| `30` +\| Seconds to wait/);
  assert.match(String(site.files.get('_plainnib/search.json')?.data), /Seconds to wait\. See the other page\./);
});

test('a type table\'s fields are checked, pointing at the line of the problem', async () => {
  const cases: [string, RegExp][] = [
    ['{{\n  a: { type: "x" },\n  b: "string",\n}}', /page\.mdx:7:3: the field "b" in <TypeTable> must be an object, such as \{ type: 'string' \}\.$/],
    ['{{\n  a: { description: "No type" },\n}}', /page\.mdx:6:3: the field "a" in <TypeTable> needs a "type", such as \{ type: 'string' \}\.$/],
    ['{{ a: { type: 1 } }}', /page\.mdx:5:25: "type" of the field "a" in <TypeTable> must be text\.$/],
    ['{{ a: { type: "x",\n  required: "yes" } }}', /page\.mdx:6:3: "required" of the field "a" in <TypeTable> must be true or false\.$/],
    ['{{ a: { type: "x", deprecated: 1 } }}', /"deprecated" of the field "a" in <TypeTable> must be true or false/],
    ['{{ a: { type: "x", description: ["a"] } }}', /"description" of the field "a" in <TypeTable> must be text/],
    ['{{}}', /page\.mdx:5:18: <TypeTable> needs at least one field/],
  ];
  for (const [value, error] of cases) {
    await assert.rejects(buildPage(`${FRONT}<TypeTable type=${value} />\n`), error, value);
  }
  await assert.rejects(buildPage(`${FRONT}<TypeTable />\n`), /page\.mdx:5:1: <TypeTable> needs a "type"/);
  await assert.rejects(buildPage(`${FRONT}<TypeTable type={{ a: { type: "x" } }}>\nText\n</TypeTable>\n`), /page\.mdx:5:1: <TypeTable> holds nothing\. Write it as <TypeTable … \/>\./);
  await assert.rejects(buildPage(`${FRONT}Text <TypeTable type={{ a: { type: "x" } }} /> inline.\n`), /<TypeTable> has to start on a line of its own/);
});

test('unknown keys in a field are warnings, and links in descriptions are checked like the page\'s', async () => {
  const site = await buildPage(
    `${FRONT}<TypeTable type={{\n  a: { type: "x", typeDescription: "y" },\n  b: { type: "x", description: "[gone](missing.md) and [bad](javascript:alert(1))" },\n}} />\n`,
  );
  assert.deepEqual(site.warnings, [
    'page.mdx:6:19: the field "a" in <TypeTable> has no "typeDescription", so it is ignored.',
    'page.mdx:7 links to missing.md, but there is no such page (or it is a draft)',
    'page.mdx:7 has a javascript: link, which would run code, so it is not linked',
  ]);
  const html = String(site.files.get('page/index.html')?.data);
  assert.match(html, /<p><a href="missing\.md">gone<\/a> and <a>bad<\/a><\/p>/);
  assert.doesNotMatch(html, /javascript/i);
});
