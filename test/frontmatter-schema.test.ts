import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { buildSite, type PagesFile, type SiteBuild } from '../src/build.ts';
import { loadConfig } from '../src/config.ts';
import { BUILT_IN_FRONTMATTER, checkFrontmatter, compileFrontmatterSchema } from '../src/content/frontmatter.ts';
import { parsePage } from '../src/content/load.ts';
import { createDocsMcpHandler, type DocsMcpHandler } from '../src/mcp/http.ts';
import { buildSource } from '../src/mcp/source.ts';

const CLI = new URL('../src/cli/main.ts', import.meta.url).pathname;
let scratch: string;

before(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'plainnib-frontmatter-'));
});
after(() => rm(scratch, { recursive: true, force: true }));

/** Writes a site from a list of files into a new folder. */
async function siteOf(files: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(join(scratch, 'site-'));
  for (const [path, data] of Object.entries(files)) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), data);
  }
  return dir;
}

const pagesOf = (build: SiteBuild) => (JSON.parse(String(build.files.get('_plainnib/pages.json')?.data)) as PagesFile).pages;

/** A schema with every keyword that is checked. */
const SCHEMA = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  title: 'Our pages',
  type: 'object',
  required: ['audience'],
  properties: {
    audience: { enum: ['admins', 'developers'], description: 'Who the page is for' },
    kind: { const: 'guide' },
    level: { type: 'integer', minimum: 1, maximum: 3 },
    weight: { type: ['number', 'null'] },
    summary: { type: 'string', minLength: 3, maxLength: 5 },
    product: { type: 'string', pattern: '^\\p{Ll}+$' },
    tags: { type: 'array', items: { type: 'string' } },
    owner: { type: 'object', required: ['name'], properties: { name: { type: 'string' } }, additionalProperties: false },
    extra: { type: 'object', additionalProperties: { type: 'boolean' } },
    beta: { type: 'boolean' },
  },
};

const PAGES = {
  'index.md': '# Home\n',
  // Three emoji are three characters, though six UTF-16 units; `é` is a lowercase letter to `\p{Ll}`.
  'good.md': [
    '---', 'title: Good', 'audience: admins', 'kind: guide', 'level: 2', 'weight: null', 'summary: "😀😀😀"', 'product: café',
    'tags: [a, b]', 'owner: { name: Ann }', 'extra: { x: true }', 'beta: false', '---', '', 'Text.', '',
  ].join('\n'),
  'bad.md': [
    '---', 'title: Bad', 'audience: devs', 'kind: tutorial', 'level: 1.5', 'weight: heavy', 'summary: ab', 'product: Cloud',
    'tags: [a, 2]', 'owner:', '  nick: Bo', 'extra:', '  x: maybe', 'beta: yes', 'audeince: admins', '---', '', 'Text.', '',
  ].join('\n'),
  'limits.md': '---\naudience: developers\nlevel: 4\nsummary: abcdef\n---\n',
  'low.md': '---\naudience: admins\nlevel: 0\n---\n',
};

const says = (where: string, message: string) => `${where}: the frontmatter schema says ${message}.`;
const EXPECTED = [
  says('bad.md:3', '"audience" must be one of "admins" or "developers", not "devs"'),
  says('bad.md:4', '"kind" must be "guide", not "tutorial"'),
  says('bad.md:5', '"level" must be a whole number, not 1.5'),
  says('bad.md:6', '"weight" must be a number or null, not "heavy"'),
  says('bad.md:7', '"summary" must be at least 3 characters long, not 2'),
  says('bad.md:8', '"product" must match the pattern ^\\p{Ll}+$, and "Cloud" doesn\'t'),
  says('bad.md:9', '"tags[1]" must be text, not 2'),
  says('bad.md:10', '"owner" needs "name"'),
  says('bad.md:11', '"owner" can\'t have "nick", which it doesn\'t list'),
  says('bad.md:13', '"extra.x" must be true or false, not "maybe"'),
  says('bad.md:14', '"beta" must be true or false, not "yes"'),
  'bad.md:15: "audeince" in the frontmatter isn\'t a key plainnib reads or the frontmatter schema lists, so nothing uses it.',
  says('index.md', 'every page needs "audience", and this one has none'),
  says('limits.md:3', '"level" must be at most 3, not 4'),
  says('limits.md:4', '"summary" must be at most 5 characters long, not 6'),
  says('low.md:3', '"level" must be at least 1, not 0'),
];

const GOOD_FIELDS = {
  audience: 'admins', kind: 'guide', level: 2, weight: null, summary: '😀😀😀', product: 'café',
  tags: ['a', 'b'], owner: { name: 'Ann' }, extra: { x: true }, beta: false,
};

test('every keyword is checked, the same from a file and written in the settings, with the line of each key', async () => {
  const fromFile = await buildSite(await siteOf({
    ...PAGES,
    'plainnib.json': JSON.stringify({ frontmatter: './schemas/frontmatter.schema.json' }),
    'schemas/frontmatter.schema.json': JSON.stringify(SCHEMA, null, 2),
  }));
  assert.deepEqual(fromFile.warnings, EXPECTED);
  assert.ok(!fromFile.notes.some((note) => note.includes('frontmatter schema')), 'describing keywords such as "title" need no note');

  const inline = await buildSite(await siteOf({ ...PAGES, 'plainnib.json': JSON.stringify({ frontmatter: SCHEMA }) }));
  assert.deepEqual(inline.warnings, EXPECTED);

  // A YAML file is read too.
  const yaml = await buildSite(await siteOf({
    'plainnib.json': JSON.stringify({ frontmatter: 'frontmatter.yaml' }),
    'frontmatter.yaml': 'properties:\n  audience: { enum: [admins] }\n',
    'index.md': '---\naudience: everyone\n---\n',
  }));
  assert.deepEqual(yaml.warnings, [says('index.md:2', '"audience" must be "admins", not "everyone"')]);
});

test("the schema's keys a page sets reach pages.json and list_pages as fields", async () => {
  const build = await buildSite(await siteOf({
    ...PAGES,
    'plainnib.json': JSON.stringify({ title: 'Fields', url: 'https://example.com/', frontmatter: SCHEMA }),
  }));
  const pages = pagesOf(build);
  assert.deepEqual(pages.find((page) => page.path === 'good')?.fields, GOOD_FIELDS);
  assert.deepEqual(Object.keys(pages.find((page) => page.path === 'good')?.fields ?? {}), Object.keys(SCHEMA.properties), 'in the order the schema lists them');
  assert.deepEqual(pages.find((page) => page.path === 'limits')?.fields, { audience: 'developers', level: 4, summary: 'abcdef' });
  // Values that break the schema are still the page's, and keys outside the schema are left out.
  assert.equal(pages.find((page) => page.path === 'bad')?.fields?.audience, 'devs');
  assert.ok(!('audeince' in (pages.find((page) => page.path === 'bad')?.fields ?? {})));
  const home = pages.find((page) => page.path === '');
  assert.ok(home && !('fields' in home), 'a page with no fields has no "fields" key');

  const handler = createDocsMcpHandler({ site: buildSource(build) });
  try {
    const list = await callTool(handler, 'list_pages', {});
    assert.ok(list.includes(`- Good: https://example.com/good/\n  Fields: ${JSON.stringify(GOOD_FIELDS)}\n`), list);
    assert.match(list, /- Low: https:\/\/example\.com\/low\/\n {2}Fields: \{"audience":"admins","level":0\}/);
    assert.match(list, /- Home: https:\/\/example\.com\/\n- /, 'a page without fields has no fields line');
  } finally {
    await handler.close();
  }
});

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

test('keys that are neither built in nor in the schema are named once; additionalProperties at the top can allow them', () => {
  const problems = (schema: unknown, data: Record<string, unknown>) =>
    checkFrontmatter(compileFrontmatterSchema(schema, 'schema.json'), data).problems.map((problem) => `${problem.path.join('.')}: ${problem.message}`);
  const data = { title: 'T', layout: 'docs', slug: 'x', draft: false, audience: 'a', other: 2 };
  const unknown = 'other: "other" in the frontmatter isn\'t a key plainnib reads or the frontmatter schema lists, so nothing uses it.';
  assert.deepEqual(problems({ properties: { audience: {} } }, data), [unknown]);
  assert.deepEqual(problems({ properties: { audience: {} }, additionalProperties: false }, data), [unknown], 'named once, and built-in keys are fine');
  assert.deepEqual(problems(true, data), ['audience: "audience" in the frontmatter isn\'t a key plainnib reads or the frontmatter schema lists, so nothing uses it.', unknown]);
  // A schema for other keys says which a page may have, so they aren't unknown; built-in keys aren't held to it.
  assert.deepEqual(problems({ properties: { audience: {} }, additionalProperties: { type: 'string' } }, data), ['other: the frontmatter schema says "other" must be text, not 2.']);
  assert.deepEqual(problems({ properties: { audience: {} }, additionalProperties: true }, data), []);
  // A schema may name built-in keys to hold them to more.
  assert.deepEqual(problems({ required: ['description'], properties: { title: { maxLength: 0 }, audience: {} } }, { title: 'T', audience: 'a' }), [
    ': the frontmatter schema says every page needs "description", and this one has none.',
    'title: the frontmatter schema says "title" must be at most 0 characters long, not 1.',
  ]);
  assert.deepEqual(problems({ properties: { gone: false } }, { gone: 1 }), ['gone: the frontmatter schema says "gone" can\'t be set.']);
  assert.deepEqual(problems({ properties: { list: { enum: [[1, { a: 2 }]] } } }, { list: [1, { a: 2 }] }), [], 'enum compares values as JSON');
  for (const key of ['title', 'description', 'icon', 'image', 'layout', 'actions', 'draft', 'slug']) assert.ok(BUILT_IN_FRONTMATTER.includes(key), key);
});

test('fields are plain JSON', () => {
  const schema = compileFrontmatterSchema({ properties: { big: {}, list: {} } }, 'schema.json');
  const page = parsePage('a.md', '---\nbig: .inf\nlist: &a [1, *a]\n---\n', { frontmatter: schema });
  assert.equal(JSON.stringify(page?.fields), '{"big":null,"list":[1,null]}');
  assert.equal(parsePage('b.md', '---\ntitle: B\n---\n', { frontmatter: schema })?.fields, undefined);
});

test('keywords that are not checked are named once in a note, never silently', async () => {
  const build = await buildSite(await siteOf({
    'index.md': '---\nemail: x\n---\n',
    'plainnib.json': JSON.stringify({
      frontmatter: { properties: { email: { type: 'string', format: 'email' }, either: { anyOf: [{ format: 'uri' }] } }, $ref: '#/$defs/page', $defs: { page: {} } },
    }),
  }));
  assert.deepEqual(build.warnings, []);
  assert.ok(
    build.notes.includes('The frontmatter schema in plainnib.json uses "format", "anyOf" and "$ref", which plainnib doesn\'t check, so pages aren\'t held to them.'),
    build.notes.join('\n'),
  );
  const one = await buildSite(await siteOf({ 'index.md': '', 'plainnib.json': JSON.stringify({ frontmatter: { not: {} } }) }));
  assert.ok(one.notes.includes('The frontmatter schema in plainnib.json uses "not", which plainnib doesn\'t check, so pages aren\'t held to it.'));
});

test('a pattern that does not compile, or a schema that is not one, stops the build, naming the schema', async () => {
  // `\-` is fine without the `u` flag, but not with it.
  const files = { 'index.md': '', 's.json': JSON.stringify({ properties: { code: { pattern: 'a\\-b' } } }) };
  await assert.rejects(
    buildSite(await siteOf({ ...files, 'plainnib.json': JSON.stringify({ frontmatter: 's.json' }) })),
    /^Error: s\.json: "pattern" at #\/properties\/code isn't a regular expression plainnib can read \(Invalid regular expression: /,
  );
  await assert.rejects(
    buildSite(await siteOf({ 'index.md': '', 'plainnib.json': JSON.stringify({ frontmatter: { properties: { 'a/b': { pattern: '[' } } } }) })),
    /^Error: plainnib\.json: "pattern" at #\/frontmatter\/properties\/a~1b isn't a regular expression plainnib can read/,
  );
  const compile = (schema: unknown) => () => compileFrontmatterSchema(schema, 'f.json');
  assert.throws(compile({ type: 'strng' }), /^Error: f\.json: "type" at the top must be one of "string", "number", "integer", "boolean", "array", "object", "null", or a list of them\.$/);
  assert.throws(compile({ properties: { a: { items: [{}] } } }), /^Error: f\.json: "items" at #\/properties\/a must be one schema\.$/);
  assert.throws(compile({ properties: { a: 3 } }), /^Error: f\.json: the schema at #\/properties\/a must be an object, or true or false\.$/);
  assert.throws(compile({ minLength: -1 }), /"minLength" at the top must be a whole number, 0 or more/);
  assert.throws(compile({ required: 'a' }), /"required" at the top must be a list of keys/);
  assert.throws(compile([]), /^Error: f\.json: the schema at the top must be an object/);
  const itself: Record<string, unknown> = { properties: {} };
  (itself.properties as Record<string, unknown>).again = itself;
  assert.throws(compile(itself), /^Error: f\.json: the schema at #\/properties\/again holds itself/);
});

test('the setting must name a file inside the content folder that is there', async () => {
  const build = (frontmatter: unknown) => siteOf({ 'index.md': '', 'plainnib.json': JSON.stringify({ frontmatter }) }).then((dir) => buildSite(dir));
  await assert.rejects(build('../outside.json'), /^Error: plainnib\.json: "frontmatter" points outside the content folder\.$/);
  await assert.rejects(build('missing.json'), /^Error: plainnib\.json: "frontmatter" points to missing\.json, which isn't there\.$/);
  await assert.rejects(build('https://example.com/schema.json'), /"frontmatter" is a web address/);
  await assert.rejects(build('.secrets/schema.json'), /"frontmatter" goes through \.secrets/);
  const dir = await siteOf({ 'plainnib.json': JSON.stringify({ frontmatter: 3 }) });
  await assert.rejects(loadConfig(dir), /^Error: plainnib\.json: "frontmatter" must be the path of a JSON Schema file in the content folder/);
});

test('--strict fails the build on a page that breaks the schema', async () => {
  const dir = await siteOf({ 'index.md': '---\naudience: devs\n---\n', 'plainnib.json': JSON.stringify({ frontmatter: { properties: { audience: { enum: ['admins'] } } } }) });
  const run = (args: string[]) =>
    new Promise<{ code: number; stderr: string }>((done) => {
      execFile(process.execPath, [CLI, ...args], (error, _stdout, stderr) => done({ code: error ? Number(error.code ?? 1) : 0, stderr }));
    });
  const failed = await run(['build', dir, '--out', join(dir, 'dist'), '--strict']);
  assert.equal(failed.code, 1);
  assert.match(failed.stderr, /warning: index\.md:2: the frontmatter schema says "audience" must be "admins", not "devs"\.\n[^]*error: 1 warning with --strict, so nothing was written\./);
  assert.deepEqual((await readdir(dir)).sort(), ['index.md', 'plainnib.json']);
  assert.equal((await run(['build', dir, '--out', join(dir, 'dist')])).code, 0, 'without --strict, it only warns');
});

test('without the setting, nothing changes', async () => {
  const build = await buildSite(await siteOf({ ...PAGES, 'plainnib.json': JSON.stringify({ title: 'Plain' }) }));
  assert.deepEqual(build.warnings, []);
  assert.ok(pagesOf(build).every((page) => !('fields' in page)));
  assert.ok(!build.notes.some((note) => note.includes('frontmatter')));
  assert.equal(parsePage('a.md', '---\nanything: [1, 2]\n---\n')?.fields, undefined);
});
