import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { buildSite, type SiteBuild } from '../src/build.ts';
import { DataFiles } from '../src/schema/files.ts';
import { resolveRef } from '../src/schema/resolve.ts';
import { schemaView, schemaViewMarkdown } from '../src/schema/view.ts';
import { startDev } from '../src/server/dev.ts';
import { toMarkdown } from 'mdast-util-to-markdown';
import { gfmToMarkdown } from 'mdast-util-gfm';

let scratch: string;
before(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'plainnib-schema-'));
});
after(() => rm(scratch, { recursive: true, force: true }));

const FRONT = '---\ntitle: Page\n---\n\n'; // the body starts on line 5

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

const prose = (build: SiteBuild, path = 'page/index.html') =>
  /<div class="prose">([^]*?)<\/div>\n<\/article>/.exec(String(build.files.get(path)?.data))?.[1] ?? '';
const copy = (build: SiteBuild, path = 'page.md') => String(build.files.get(path)?.data);

const ORDER = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  title: 'Order',
  description: 'An order in the shop.',
  type: 'object',
  required: ['id', 'lines'],
  additionalProperties: false,
  properties: {
    id: { type: 'string', format: 'uuid', readOnly: true, description: 'Set by the shop.' },
    status: { type: 'string', enum: ['open', 'paid'], default: 'open' },
    kind: { const: 'order' },
    note: { type: ['string', 'null'], maxLength: 200 },
    legacy: { type: 'string', nullable: true, deprecated: true, example: 'x' },
    secret: { type: 'string', writeOnly: true, minLength: 8, maxLength: 8 },
    lines: { type: 'array', minItems: 1, items: { $ref: '#/$defs/Line' } },
    tags: { type: 'array', uniqueItems: true, items: { type: 'string', enum: ['a', 'b'] } },
    point: { type: 'array', prefixItems: [{ type: 'number', description: 'Longitude.' }, { type: 'number' }], items: { type: 'string' } },
    meta: { type: 'object', additionalProperties: { type: 'integer' } },
    payment: { oneOf: [{ $ref: '#/$defs/Card' }, { $ref: '#/$defs/Bank' }] },
    contact: { anyOf: [{ type: 'string', format: 'email' }, { type: 'string', format: 'uri' }] },
    total: { allOf: [{ $ref: '#/$defs/Money' }, { description: 'The total.', required: ['amount'] }] },
    address: { type: 'object', examples: [{ street: '1 Long Street Name', city: 'Somewhere Far', country: 'Somewhereland' }] },
  },
  $defs: {
    Line: {
      type: 'object',
      description: 'One line of the order.',
      required: ['sku'],
      properties: {
        sku: { type: 'string', pattern: '^[A-Z]{3}$' },
        quantity: { type: 'integer', minimum: 1, maximum: 99, examples: [1, 5] },
      },
    },
    Card: { title: 'Card', type: 'object', properties: { last4: { type: 'string' } } },
    Bank: { type: 'object', properties: { iban: { type: 'string' } } },
    Money: { type: 'object', properties: { amount: { type: 'integer' }, currency: { type: 'string', default: 'EUR' } } },
  },
};

test('a schema shows every keyword: types, required, formats, values, limits, lists, maps, choices and merged allOf', async () => {
  const dir = await site({
    'page.mdx': `${FRONT}<Schema src="./schemas/order.schema.json" />\n`,
    'schemas/order.schema.json': JSON.stringify(ORDER, null, 2),
  });
  const build = await buildSite(dir);
  assert.deepEqual(build.warnings, []);
  const html = prose(build);
  const row = (name: string, rest: string) => `<code class="schema-name">${name}</code> ${rest}`;
  const tag = (word: string, kind: string) => `<span class="schema-tag schema-tag-${kind}">${word}</span>`;
  for (const part of [
    '<div class="schema"><p class="schema-top"><span class="schema-type">Order</span></p><div class="schema-text"><p>An order in the shop.</p></div>',
    '<dl class="schema-details"><div><dt>Other keys</dt><dd>not allowed</dd></div></dl><ul class="schema-fields">',
    `<div class="schema-row">${row('id', `<span class="schema-type">string</span> ${tag('uuid', 'format')} ${tag('required', 'required')} ${tag('read-only', 'access')}`)}</div><div class="schema-body"><div class="schema-text"><p>Set by the shop.</p></div></div>`,
    `${row('status', '<span class="schema-type">string</span>')}</div><div class="schema-body"><dl class="schema-details"><div><dt>Allowed values</dt><dd><code>"open"</code>, <code>"paid"</code></dd></div><div><dt>Default</dt><dd><code>"open"</code></dd></div></dl>`,
    `${row('kind', '<span class="schema-type">string</span>')}</div><div class="schema-body"><dl class="schema-details"><div><dt>Value</dt><dd><code>"order"</code></dd></div></dl>`,
    `${row('note', '<span class="schema-type">string or null</span>')}</div><div class="schema-body"><dl class="schema-details"><div><dt>Limits</dt><dd>at most 200 characters</dd></div>`,
    `<s><code class="schema-name">legacy</code></s> <span class="schema-type">string or null</span> ${tag('deprecated', 'deprecated')}</div><div class="schema-body"><dl class="schema-details"><div><dt>Example</dt><dd><code>"x"</code></dd></div>`,
    `${row('secret', `<span class="schema-type">string</span> ${tag('write-only', 'access')}`)}</div><div class="schema-body"><dl class="schema-details"><div><dt>Limits</dt><dd>exactly 8 characters</dd></div>`,
    // A list of objects shows the objects' fields under its own line, opened with <details>.
    `<li class="schema-field"><details><summary class="schema-row">${row('lines', `<span class="schema-type">array of Line</span> ${tag('required', 'required')}`)}</summary><div class="schema-body"><div class="schema-text"><p>One line of the order.</p></div><dl class="schema-details"><div><dt>Limits</dt><dd>at least 1 item</dd></div></dl><ul class="schema-fields"><li class="schema-field"><div class="schema-row">${row('sku', `<span class="schema-type">string</span> ${tag('required', 'required')}`)}</div><div class="schema-body"><dl class="schema-details"><div><dt>Limits</dt><dd>matches <code>^[A-Z]{3}$</code></dd></div></dl></div></li><li class="schema-field"><div class="schema-row">${row('quantity', '<span class="schema-type">integer</span>')}</div><div class="schema-body"><dl class="schema-details"><div><dt>Examples</dt><dd><code>1</code>, <code>5</code></dd></div><div><dt>Limits</dt><dd>at least 1, at most 99</dd></div></dl></div></li></ul></div></details></li>`,
    `${row('tags', '<span class="schema-type">array of strings</span>')}</summary><div class="schema-body"><dl class="schema-details"><div><dt>Limits</dt><dd>no item twice</dd></div></dl><ul class="schema-fields"><li class="schema-field"><div class="schema-row"><span class="schema-label">Each item</span> <span class="schema-type">string</span></div><div class="schema-body"><dl class="schema-details"><div><dt>Allowed values</dt><dd><code>"a"</code>, <code>"b"</code></dd></div></dl></div></li></ul>`,
    `${row('point', '<span class="schema-type">array</span>')}</summary><div class="schema-body"><ul class="schema-fields"><li class="schema-field"><div class="schema-row"><span class="schema-label">Item 1</span> <span class="schema-type">number</span></div><div class="schema-body"><div class="schema-text"><p>Longitude.</p></div></div></li><li class="schema-field"><div class="schema-row"><span class="schema-label">Item 2</span> <span class="schema-type">number</span></div></li><li class="schema-field"><div class="schema-row"><span class="schema-label">Other items</span> <span class="schema-type">string</span></div></li></ul>`,
    `${row('meta', '<span class="schema-type">object</span>')}</summary><div class="schema-body"><ul class="schema-fields"><li class="schema-field"><div class="schema-row"><span class="schema-label">Any other key</span> <span class="schema-type">integer</span></div></li></ul>`,
    // oneOf and anyOf are both "one of".
    `${row('payment', '<span class="schema-type">Card or Bank</span>')}</summary><div class="schema-body"><div class="schema-choice"><p class="schema-choice-label">One of</p><ul class="schema-fields"><li class="schema-field"><details><summary class="schema-row"><span class="schema-label">Option 1</span> <span class="schema-type">Card</span></summary><div class="schema-body"><ul class="schema-fields"><li class="schema-field"><div class="schema-row">${row('last4', '<span class="schema-type">string</span>')}</div></li></ul></div></details></li><li class="schema-field"><details><summary class="schema-row"><span class="schema-label">Option 2</span> <span class="schema-type">Bank</span></summary>`,
    `${row('contact', '<span class="schema-type">string</span>')}</summary><div class="schema-body"><div class="schema-choice"><p class="schema-choice-label">One of</p><ul class="schema-fields"><li class="schema-field"><div class="schema-row"><span class="schema-label">Option 1</span> <span class="schema-type">string</span> ${tag('email', 'format')}</div></li><li class="schema-field"><div class="schema-row"><span class="schema-label">Option 2</span> <span class="schema-type">string</span> ${tag('uri', 'format')}</div></li></ul></div>`,
    // allOf is merged: the referenced schema's fields, its own description, and both lists of required fields.
    `${row('total', '<span class="schema-type">Money</span>')}</summary><div class="schema-body"><div class="schema-text"><p>The total.</p></div><ul class="schema-fields"><li class="schema-field"><div class="schema-row">${row('amount', `<span class="schema-type">integer</span> ${tag('required', 'required')}`)}</div></li><li class="schema-field"><div class="schema-row">${row('currency', '<span class="schema-type">string</span>')}</div><div class="schema-body"><dl class="schema-details"><div><dt>Default</dt><dd><code>"EUR"</code></dd></div></dl></div></li></ul>`,
    // A long example is a JSON block, highlighted like the page's code.
    `${row('address', '<span class="schema-type">object</span>')}</div><div class="schema-body"><dl class="schema-details"><div><dt>Example</dt><dd><figure class="code-block"><pre class="shiki`,
  ]) {
    assert.ok(html.includes(part), `the view should include:\n${part}\n--- html ---\n${html}`);
  }
  assert.doesNotMatch(html, /<details open/, 'everything inside starts closed; the top level shows without <details>');
});

test('the Markdown copy of a schema is a nested list', async () => {
  const dir = await site({
    'page.mdx': `${FRONT}Before.\n\n<Schema src="order.json" title="Request body" />\n\nAfter.\n`,
    'order.json': JSON.stringify({
      ...ORDER,
      properties: { id: ORDER.properties.id, status: ORDER.properties.status, lines: ORDER.properties.lines, payment: ORDER.properties.payment, address: ORDER.properties.address },
    }),
  });
  const build = await buildSite(dir);
  const text = copy(build);
  const expected = [
    'Before.',
    '',
    '**Request body** (Order)',
    '',
    'An order in the shop.',
    '',
    'Other keys: not allowed.',
    '',
    "- `id` (string, uuid, required, read-only): Set by the shop.",
    '- `status` (string)',
    '',
    '  Allowed values: `"open"`, `"paid"`. Default: `"open"`.',
    '- `lines` (array of Line, required): One line of the order.',
    '',
    '  Limits: at least 1 item.',
    '  - `sku` (string, required)',
    '',
    '    Limits: matches `^[A-Z]{3}$`.',
    '  - `quantity` (integer)',
    '',
    '    Examples: `1`, `5`. Limits: at least 1, at most 99.',
    '- `payment` (Card or Bank)',
    '  - One of:',
    '    - Option 1 (Card)',
    '      - `last4` (string)',
    '    - Option 2 (Bank)',
    '      - `iban` (string)',
    '- `address` (object)',
    '',
    '  Example:',
    '  ```json',
    '  {',
    '    "street": "1 Long Street Name",',
  ].join('\n');
  assert.ok(text.includes(expected), `the copy should include:\n${expected}\n--- copy ---\n${text}`);
  assert.match(text, /\n\nAfter\.\n$/);
  assert.match(String(build.files.get('llms-full.txt')?.data), /- `lines` \(array of Line, required\): One line of the order\./);
  const search = String(build.files.get('_plainnib/search.json')?.data);
  assert.match(search, /Request body \(Order\) An order in the shop\./, 'search reads the schema like the copy');
});

test('$refs work inside a file, to other files, in YAML and draft 07, with escapes and anchors', async () => {
  const dir = await site({
    'page.mdx': `${FRONT}<Schema src="api/root.yaml" />\n\n<Schema src="api/root.yaml#/definitions/Pair" title="A pair" />\n`,
    'api/root.yaml': [
      '$schema: http://json-schema.org/draft-07/schema#',
      'type: object',
      'properties:',
      '  pair: { $ref: "#/definitions/Pair" }',
      '  slash: { $ref: "#/definitions/a~1b" }',
      '  tilde: { $ref: "#/definitions/c~0d" }',
      '  spaced: { $ref: "#/definitions/with%20space" }',
      '  pointer: { $ref: "#/properties/pair/description" }',
      '  anchored: { $ref: "#named" }',
      '  address: { $ref: "shared/common.json#/definitions/Address", description: Where it goes. }',
      'definitions:',
      '  Pair:',
      '    type: array',
      '    items: [{ type: string }, { type: integer }]',
      '    additionalItems: { type: boolean }',
      '  a/b: { type: string, description: A slash in the name. }',
      '  c~d: { type: boolean }',
      '  with space: { type: number }',
      '  Named: { $anchor: named, title: Named, type: string }',
    ].join('\n'),
    'api/shared/common.json': JSON.stringify({
      definitions: {
        Address: {
          type: 'object',
          description: 'An address.',
          properties: { country: { $ref: '#/definitions/Country' }, owner: { $ref: '../people.yaml#/Person' } },
        },
        Country: { type: 'string', enum: ['NL', 'VN'] },
      },
    }),
    'api/people.yaml': 'Person:\n  type: object\n  properties:\n    name: { type: string, example: Ada }\n',
  });
  const build = await buildSite(dir);
  // `#/properties/pair/description` points at a missing key, so that one is a warning.
  assert.deepEqual(build.warnings, [
    'api/root.yaml:8: the $ref "#/properties/pair/description" points to nothing in api/root.yaml (shown at page.mdx:5:1).',
  ]);
  const text = copy(build);
  for (const part of [
    '- `pair` (Pair (array))\n  - Item 1 (string)\n  - Item 2 (integer)\n  - Other items (boolean)\n',
    '- `slash` (a/b (string)): A slash in the name.\n',
    '- `tilde` (c\\~d (boolean))\n',
    '- `spaced` (with space (number))\n',
    "- `pointer`\n\n  Couldn't read #/properties/pair/description.\n",
    '- `anchored` (Named (string))\n',
    // The description beside the $ref wins over the target's; refs inside common.json are read from its folder.
    '- `address` (Address): Where it goes.\n  - `country` (Country (string))\n\n    Allowed values: `"NL"`, `"VN"`.\n  - `owner` (Person)\n    - `name` (string)\n\n      Example: `"Ada"`.\n',
    '**A pair** (Pair (array))\n\n- Item 1 (string)\n- Item 2 (integer)\n- Other items (boolean)\n',
  ]) {
    assert.ok(text.includes(part), `the copy should include:\n${part}\n--- copy ---\n${text}`);
  }
});

test('a schema that refers to itself links back to the earlier field instead of repeating', async () => {
  const dir = await site({
    'page.mdx': `${FRONT}<Schema src="tree.json" />\n\n<Schema src="tree.json#/$defs/Wrapper" />\n`,
    'tree.json': JSON.stringify({
      title: 'Node',
      type: 'object',
      properties: {
        name: { type: 'string' },
        children: { type: 'array', items: { $ref: '#' } },
        wrapper: { $ref: '#/$defs/Wrapper' },
      },
      $defs: {
        Wrapper: { type: 'object', properties: { node: { $ref: '#' }, again: { $ref: '#/$defs/Wrapper' }, loop: { $ref: '#/$defs/A' } } },
        A: { $ref: '#/$defs/B' },
        B: { type: 'object', properties: { back: { $ref: '#/$defs/A' } } },
      },
    }),
  });
  const build = await buildSite(dir);
  assert.deepEqual(build.warnings, []);
  const html = prose(build);
  assert.match(html, /^<div class="schema" id="lg-schema-1-1">/);
  assert.match(html, /<code class="schema-name">children<\/code> <span class="schema-type">array of Node<\/span> <a class="schema-back" href="#lg-schema-1-1">see above<\/a>/);
  assert.match(html, /<li class="schema-field" id="lg-schema-1-2"><details><summary class="schema-row"><code class="schema-name">wrapper<\/code>/);
  assert.match(html, /<code class="schema-name">node<\/code> <span class="schema-type">Node<\/span> <a class="schema-back" href="#lg-schema-1-1">see above<\/a>/);
  assert.match(html, /<code class="schema-name">again<\/code> <span class="schema-type">Wrapper<\/span> <a class="schema-back" href="#lg-schema-1-2">see above<\/a>/);
  assert.match(html, /<li class="schema-field" id="lg-schema-1-3"><details><summary class="schema-row"><code class="schema-name">loop<\/code> <span class="schema-type">B<\/span>/);
  // The ref is written as A, which is B again.
  assert.match(html, /<code class="schema-name">back<\/code> <span class="schema-type">A<\/span> <a class="schema-back" href="#lg-schema-1-3">see above<\/a>/);
  // The second view starts at Wrapper, so it is named after it, and a ref to Wrapper links to its top.
  assert.match(html, /<div class="schema" id="lg-schema-2-2"><p class="schema-top"><span class="schema-type">Wrapper<\/span><\/p>[^]*<code class="schema-name">again<\/code> <span class="schema-type">Wrapper<\/span> <a class="schema-back" href="#lg-schema-2-2">see above<\/a>/);
  // Every link back has its target on the page.
  for (const [, id] of html.matchAll(/href="#([^"]+)"/g)) assert.ok(html.includes(`id="${id}"`), id);
  assert.match(copy(build), /- `children` \(array of Node, see above\)\n/);
});

test('src and file $refs must stay inside the content folder; what can\'t be read is a warning and a placeholder', async () => {
  const dir = await site({
    'page.mdx': [
      FRONT.trimEnd(),
      '',
      '<Schema src="../outside.json" />',
      '',
      '<Schema src="/etc/hosts" />',
      '',
      '<Schema src="https://example.com/s.json" />',
      '',
      '<Schema src="./missing.json" />',
      '',
      '<Schema src="linked.json" />',
      '',
      '<Schema src="bad.json" />',
      '',
      '<Schema src="#/x" />',
      '',
      '<Schema src="refs.json" />',
      '',
    ].join('\n'),
    'bad.json': '{\n  "type": "object",\n}\n',
    'refs.json': JSON.stringify(
      {
        type: 'object',
        properties: {
          up: { $ref: '../outside.json' },
          deep: { $ref: 'sub/../../outside.json#/x' },
          web: { $ref: 'https://example.com/s.json' },
          gone: { $ref: '#/$defs/Gone' },
          file: { $ref: 'missing.yaml' },
          twice: { $ref: '#/$defs/Gone' },
          odd: 'string',
        },
      },
      null,
      2,
    ),
  });
  await writeFile(join(dir, '..', 'outside.json'), '{ "title": "Secret", "x": { "title": "Secret too" } }');
  await symlink(join(dir, '..', 'outside.json'), join(dir, 'linked.json'));
  const build = await buildSite(dir);
  // V8 words its JSON errors a little differently from one version to the next.
  const bad = build.warnings.findIndex((warning) => warning.startsWith('page.mdx:15:1: <Schema src="bad.json"> points to bad.json, which isn\'t valid JSON (line 3): '));
  assert.notEqual(bad, -1, build.warnings.join('\n'));
  build.warnings.splice(bad, 1);
  assert.deepEqual(build.warnings, [
    'page.mdx:5:1: <Schema src="../outside.json"> points outside the content folder.',
    'page.mdx:7:1: <Schema src="/etc/hosts"> is an absolute path. Write it relative to page.mdx, inside the content folder.',
    'page.mdx:9:1: <Schema src="https://example.com/s.json"> is a web address, and plainnib reads these files only from the content folder.',
    'page.mdx:11:1: <Schema src="./missing.json"> points to missing.json, which isn\'t there.',
    'page.mdx:13:1: <Schema src="linked.json"> points to linked.json, which is a link to a file outside the content folder.',
    'page.mdx:17:1: <Schema src="#/x"> needs a file, such as ./order.schema.json.',
    'refs.json:5: the $ref "../outside.json" points outside the content folder (shown at page.mdx:19:1).',
    'refs.json:8: the $ref "sub/../../outside.json#/x" points outside the content folder (shown at page.mdx:19:1).',
    'refs.json:11: the $ref "https://example.com/s.json" is a web address, and plainnib reads these files only from the content folder (shown at page.mdx:19:1).',
    'refs.json:14: the $ref "#/$defs/Gone" points to nothing in refs.json (shown at page.mdx:19:1).',
    'refs.json:17: the $ref "missing.yaml" points to missing.yaml, which isn\'t there (shown at page.mdx:19:1).',
    'refs.json: the schema of "odd" is "string", which isn\'t a schema: it should be an object, or true or false (shown at page.mdx:19:1).',
  ]);
  const html = prose(build);
  assert.doesNotMatch(html, /Secret/, 'nothing from outside the content folder is shown');
  assert.match(html, /<div class="schema"><p class="schema-missing">Couldn't read \.\.\/outside\.json\.<\/p><\/div>/);
  assert.match(html, /<code class="schema-name">gone<\/code><\/div><div class="schema-body"><p class="schema-missing">Couldn't read #\/\$defs\/Gone\.<\/p><\/div>/);
  assert.match(copy(build), /\nCouldn't read \.\/missing\.json\.\n/);
});

test('text from a schema is shown as text: no HTML, no script links, no headings in the contents', async () => {
  const dir = await site({
    'other.md': '# Other\n',
    'page.mdx': `${FRONT}## Real heading\n\n<Schema src="evil.json" />\n`,
    'evil.json': JSON.stringify({
      title: '<script>alert("title")</script>',
      description: [
        'Hi <img src=x onerror=alert(1)> and <script>alert(2)</script>.',
        '[click](javascript:alert(3)) [data](data:text/html,<b>x</b>) [mail](mailto:a@b.c) [ok](https://example.com/ok) [rel](other.md) [here](#real-heading) ![pic](javascript:alert(4))',
        '',
        '# A heading in a description',
        '',
        '<div onclick="alert(5)">block html</div>',
        '',
        '[ref]: javascript:alert(6)',
      ].join('\n'),
      type: 'object',
      properties: {
        '<b>name</b>': {
          type: 'string',
          title: '<i onmouseover=alert(7)>t</i>',
          format: '<u>f</u>',
          enum: ['<img src=x onerror=alert(8)>', '"quoted"'],
          default: '</code><script>alert(9)</script>',
          examples: [{ html: '<script>alert(10)</script>'.repeat(4) }],
        },
      },
    }),
  });
  const build = await buildSite(dir);
  assert.deepEqual(build.warnings, []);
  const html = prose(build);
  assert.doesNotMatch(html, /<(?:script|img|b|i|u|div onclick)[\s>]/i);
  assert.doesNotMatch(html, /javascript:|data:text|mailto:/i);
  assert.doesNotMatch(html.replace(/&#x3C;[^]*?>/g, ''), /onerror|onmouseover|onclick/, 'event handlers only appear inside escaped text');
  assert.match(html, /<span class="schema-type">&#x3C;script>alert\("title"\)&#x3C;\/script><\/span>/);
  assert.match(html, /<p>Hi &#x3C;img src=x onerror=alert\(1\)> and &#x3C;script>alert\(2\)&#x3C;\/script>\.\nclick data mail <a href="https:\/\/example\.com\/ok">ok<\/a> <a href="\/other\/">rel<\/a> <a href="#real-heading">here<\/a> pic<\/p>/);
  assert.match(html, /<p><strong>A heading in a description<\/strong><\/p>/);
  assert.match(html, /<p>&#x3C;div onclick="alert\(5\)">block html&#x3C;\/div><\/p>/);
  assert.match(html, /<code class="schema-name">&#x3C;b>name&#x3C;\/b><\/code> <span class="schema-type">&#x3C;i onmouseover=alert\(7\)>t&#x3C;\/i> \(string\)<\/span> <span class="schema-tag schema-tag-format">&#x3C;u>f&#x3C;\/u><\/span>/);
  assert.match(html, /<dd><code>"&#x3C;img src=x onerror=alert\(8\)>"<\/code>, <code>"\\"quoted\\""<\/code><\/dd>/);
  assert.match(html, /<dt>Default<\/dt><dd><code>"&#x3C;\/code>&#x3C;script>alert\(9\)&#x3C;\/script>"<\/code><\/dd>/);
  const page = String(build.files.get('page/index.html')?.data);
  assert.doesNotMatch(page, /href="#a-heading-in-a-description"/, 'a description\'s heading stays out of the table of contents');
  const text = copy(build);
  assert.doesNotMatch(text, /javascript:|data:text|mailto:/);
  assert.match(text, /\\<script>alert\("title"\)\\<\/script>/);
  assert.match(text, /- `<b>name<\/b>` \(\\<i onmouseover=alert\(7\)>t\\<\/i> \(string\), \\<u>f\\<\/u>\)/);
});

test('the view can be built from a schema already read, with a label, for API and tool pages', () => {
  const document = {
    components: {
      schemas: {
        Order: { type: 'object', properties: { id: { type: 'string' }, parent: { $ref: '#/components/schemas/Order' }, item: { $ref: '#/components/schemas/Item' } } },
        Item: { type: 'object', nullable: true, properties: { sku: { type: 'string', example: 'ABC' } } },
      },
    },
  };
  const warnings: string[] = [];
  const view = schemaView(
    document.components.schemas.Order,
    { source: { file: 'api/openapi.yaml', document }, warn: (message) => warnings.push(message) },
    { label: 'Request body', pointer: '/components/schemas/Order' },
  );
  const markdown = toMarkdown({ type: 'root', children: schemaViewMarkdown(view, (nodes) => nodes) } as never, { extensions: [gfmToMarkdown()], bullet: '-', listItemIndent: 'one' });
  assert.equal(
    markdown,
    '**Request body** (Order)\n\n- `id` (string)\n- `parent` (Order, see above)\n- `item` (Item or null)\n  - `sku` (string)\n\n    Example: `"ABC"`.\n',
  );
  assert.deepEqual(warnings, []);
  const quiet = schemaView({ type: 'string' }, { source: { file: 'tools.json', document: {} }, warn: () => {} }, { label: '' });
  assert.equal(toMarkdown({ type: 'root', children: schemaViewMarkdown(quiet, (nodes) => nodes) } as never), '');
});

test('refs resolve JSON pointers by own keys only, and data files refuse paths that leave the folder', async () => {
  const files = new DataFiles(await site({ 'a.json': '{ "b": [10, { "c/d": 1, "e~f": 2 }] }' }));
  const source = { file: 'a.json', document: files.read('a.json').data };
  assert.deepEqual(resolveRef('#/b/1/c~1d', source, files), { schema: 1, source, key: 'a.json#/b/1/c~1d', name: 'c/d' });
  assert.deepEqual(resolveRef('#/b/1/e~0f', source, files), { schema: 2, source, key: 'a.json#/b/1/e~0f', name: 'e~f' });
  assert.deepEqual(resolveRef('#/b/01', source, files), { problem: 'points to nothing in a.json' });
  assert.deepEqual(resolveRef('#/constructor', source, files), { problem: 'points to nothing in a.json' });
  assert.deepEqual(resolveRef('#/__proto__', source, files), { problem: 'points to nothing in a.json' });
  assert.deepEqual(files.locate('..\\x.json', 'a.json'), { problem: 'points outside the content folder' });
  assert.deepEqual(files.locate('sub/', 'a.json'), { problem: 'names a folder, not a file' });
  assert.deepEqual(files.locate('C:/x.json', 'a.json'), { problem: 'is a web address, and plainnib reads these files only from the content folder' });
  assert.deepEqual(files.locate('x%2Fy.json', 'dir/a.json'), { file: 'dir/x/y.json' });
});

test('data files refuse paths through names starting with "." and through node_modules, which the build leaves out', async () => {
  const LEFT_OUT = 'and plainnib reads no file or folder whose name starts with "." or is node_modules, since the build leaves them out of the site';
  const dir = await site({
    'page.mdx': [
      FRONT.trimEnd(),
      '',
      '<Schema src="./.env" />',
      '',
      '<Schema src="docs/../.private/s.json" />',
      '',
      '<McpTools src="node_modules/pkg/tools.json" />',
      '',
      '<Schema src="linked.json" />',
      '',
      '<Schema src="refs.json" />',
      '',
    ].join('\n'),
    '.env': 'SECRET: hunter2\n',
    '.private/s.json': '{ "title": "Secret" }',
    'node_modules/pkg/tools.json': '{ "tools": [{ "name": "secret_tool" }] }',
    'refs.json': JSON.stringify({ type: 'object', properties: { up: { $ref: '.private/s.json' } } }, null, 2),
  });
  await symlink(join(dir, '.private', 's.json'), join(dir, 'linked.json'));
  const build = await buildSite(dir);
  assert.deepEqual(build.warnings, [
    `page.mdx:5:1: <Schema src="./.env"> goes through .env, ${LEFT_OUT}.`,
    `page.mdx:7:1: <Schema src="docs/../.private/s.json"> goes through .private, ${LEFT_OUT}.`,
    `page.mdx:9:1: <McpTools src="node_modules/pkg/tools.json"> goes through node_modules, ${LEFT_OUT}.`,
    `page.mdx:11:1: <Schema src="linked.json"> points to linked.json, which leads through a link to .private, ${LEFT_OUT}.`,
    `refs.json:5: the $ref ".private/s.json" goes through .private, ${LEFT_OUT} (shown at page.mdx:13:1).`,
  ]);
  assert.doesNotMatch(prose(build) + copy(build), /Secret|hunter2|secret_tool/);

  const files = new DataFiles(dir);
  assert.deepEqual(files.locate('a/.git/config.json', 'page.mdx'), { problem: `goes through .git, ${LEFT_OUT}` });
  assert.deepEqual(files.locate('Node_Modules/x.json', 'page.mdx'), { problem: `goes through Node_Modules, ${LEFT_OUT}` });
  assert.deepEqual(files.locate('..json', 'page.mdx'), { problem: `goes through ..json, ${LEFT_OUT}` });
  assert.deepEqual(files.locate('./a.b/c.json', 'page.mdx'), { file: 'a.b/c.json' });

  // The openapi setting reads its file the same way.
  await writeFile(join(dir, 'plainnib.json'), '{ "title": "T", "openapi": [{ "file": ".api/openapi.yaml", "folder": "api" }] }');
  await assert.rejects(buildSite(dir), { message: `The OpenAPI file ".api/openapi.yaml" goes through .api, ${LEFT_OUT}.` });
});

test('a YAML schema whose aliases make it hold itself still builds', async () => {
  const dir = await site({
    'page.mdx': `${FRONT}<Schema src="loop.yaml" />\n`,
    'loop.yaml': 'node: &node\n  type: object\n  properties:\n    child: *node\ntype: object\nproperties:\n  root: *node\n',
  });
  const build = await buildSite(dir);
  assert.match(copy(build), /- `root` \(object\)\n  - `child` \(object, see above\)\n/);
});

test('dev rebuilds the page when a schema file it shows changes', async () => {
  const dir = await site({ 'page.mdx': `${FRONT}<Schema src="s.json" />\n`, 's.json': '{ "properties": { "first": { "type": "string" } } }' });
  const dev = await startDev(dir, { port: 0, host: '127.0.0.1', log: () => {} });
  try {
    assert.match(await (await fetch(`${dev.url}page/`)).text(), /schema-name">first</);
    const events = await fetch(`${dev.url}_plainnib/live`);
    const reader = events.body!.getReader();
    await reader.read(); // the ": connected" comment
    await writeFile(join(dir, 's.json'), '{ "properties": { "second": { "type": "string" } } }');
    let seen = '';
    while (!seen.includes('event: reload')) seen += new TextDecoder().decode((await reader.read()).value);
    await reader.cancel();
    assert.match(await (await fetch(`${dev.url}page/`)).text(), /schema-name">second</);
  } finally {
    await dev.close();
  }
});
