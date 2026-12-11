import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { buildSchema, introspectionFromSchema, parse, validate } from 'graphql';
import { buildSite, type SiteBuild } from '../../src/build.ts';
import { makeVersion } from '../../src/content/make-version.ts';
import { MarkdownRenderer } from '../../src/markdown/render.ts';

/*
 * GraphQL pages read with the graphql package: schemas and examples written in GraphQL's own
 * language. The site is in test/extras/sites/graphql, so plainnib finds the package as Node would
 * from there: in test/extras/node_modules, installed by `npm install` in test/extras. Other sites
 * are made in the scratch folder, with the package linked into their node_modules.
 * Run with `npm run test:extras`.
 */

const SITE = new URL('./sites/graphql/', import.meta.url).pathname;
const SDL = join(SITE, 'api', 'schema.graphql');
const EXAMPLES = join(SITE, 'api', 'examples.graphql');
/** The same schema as an introspection result, which test/graphql.test.ts reads without the package. */
const JSON_SCHEMA = new URL('../fixtures/graphql/api/schema.json', import.meta.url).pathname;
const PACKAGE = new URL('./node_modules/graphql', import.meta.url).pathname;

let site: SiteBuild;
let tmp: string;
const renderer = new MarkdownRenderer();

before(async () => {
  site = await buildSite(SITE, { renderer });
  tmp = await mkdtemp(join(tmpdir(), 'plainnib-graphql-extras-'));
});
after(() => rm(tmp, { recursive: true, force: true }));

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;
const text = (build: SiteBuild, path: string) => {
  const data = build.files.get(path)?.data;
  assert.ok(data !== undefined, `the build has ${path}`);
  return typeof data === 'string' ? data : Buffer.from(data).toString('utf8');
};
/** The made pages' own files: each page's HTML and Markdown copy. */
const madeFiles = (build: SiteBuild) => [...build.files.keys()].filter((path) => path.startsWith('reference/graphql')).sort();

/** A project in the scratch folder with these files, and the graphql package linked into its node_modules. */
async function project(files: Record<string, string>, graphql: Record<string, unknown>, more: Record<string, unknown> = {}): Promise<string> {
  const dir = await mkdtemp(join(tmp, 'project-'));
  const all: Record<string, string> = {
    'package.json': '{}\n',
    'plainnib.json': json({ title: 'Lending library', url: 'https://docs.example.com/', graphql: [graphql], ...more }),
    'index.md': '# Home\n',
    ...files,
  };
  for (const [path, content] of Object.entries(all)) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), content);
  }
  await mkdir(join(dir, 'node_modules'), { recursive: true });
  await symlink(PACKAGE, join(dir, 'node_modules', 'graphql'));
  return dir;
}
const ENTRY = { folder: 'reference/graphql', types: true, tryIt: 'http://localhost:4181/graphql' };

test('a schema in GraphQL\'s own language makes the pages, with no warnings', () => {
  assert.deepEqual(site.warnings, ['api/schema.graphql:34: a description has HTML in it, which pages show as text. Write Markdown instead.']);
  assert.equal(madeFiles(site).filter((path) => path.endsWith('.md')).length, 23);
  assert.match(text(site, 'reference/graphql/queries/books.md'), /Query: `books\(genre: Genre, first: Int = 20, after: String\): \[Book!\]!`/);
  assert.match(text(site, 'reference/graphql/types/datetime.md'), /`scalar DateTime`\n\nSpecified by <https:\/\/scalars\.graphql\.org\/andimarek\/date-time>\./);
});

test('the same schema gives the same pages, byte for byte, from GraphQL\'s own language and from an introspection result', async () => {
  const sdl = await readFile(SDL, 'utf8');
  // The introspection result test/graphql.test.ts uses is the one this schema gives.
  assert.deepEqual(JSON.parse(await readFile(JSON_SCHEMA, 'utf8')), JSON.parse(JSON.stringify(introspectionFromSchema(buildSchema(sdl)))));

  const fromSdl = await buildSite(await project({ 'api/schema.graphql': sdl }, { file: 'api/schema.graphql', ...ENTRY }), { renderer });
  const fromJson = await buildSite(await project({ 'api/schema.json': await readFile(JSON_SCHEMA, 'utf8') }, { file: 'api/schema.json', ...ENTRY }), { renderer });
  assert.deepEqual([fromSdl.warnings, fromJson.warnings], [['api/schema.graphql:34: a description has HTML in it, which pages show as text. Write Markdown instead.'], ['api/schema.json:302: a description has HTML in it, which pages show as text. Write Markdown instead.']]);
  assert.deepEqual(madeFiles(fromSdl), madeFiles(fromJson));
  assert.equal(madeFiles(fromSdl).length, 46);
  for (const path of madeFiles(fromSdl)) assert.equal(text(fromSdl, path), text(fromJson, path), path);

  // With the examples file too: the package reads it, and checks it against either.
  const examples = await readFile(EXAMPLES, 'utf8');
  const sdlExamples = await buildSite(await project({ 'api/schema.graphql': sdl, 'api/examples.graphql': examples }, { file: 'api/schema.graphql', examples: 'api/examples.graphql', ...ENTRY }), { renderer });
  const jsonExamples = await buildSite(
    await project({ 'api/schema.json': await readFile(JSON_SCHEMA, 'utf8'), 'api/examples.graphql': examples }, { file: 'api/schema.json', examples: 'api/examples.graphql', ...ENTRY }),
    { renderer },
  );
  for (const path of madeFiles(sdlExamples)) assert.equal(text(sdlExamples, path), text(jsonExamples, path), path);
  for (const path of madeFiles(sdlExamples)) assert.equal(text(sdlExamples, path), text(site, path), path);
});

test('each operation in the examples file is the example on the pages of the fields it selects, with the fragments it uses', () => {
  const book = text(site, 'reference/graphql/queries/book.md');
  assert.match(
    book,
    /## Example\n\nLooks a book up, with who wrote it\.\n\n\*\*Request\*\*\n\n```graphql\nquery FindBook\(\$id: ID!\) \{\n {2}book\(id: \$id\) \{\n {4}title\n {4}genre\n {4}\.\.\.Credits\n {2}\}\n\}\n\nfragment Credits on Book \{\n {2}authors \{\n {4}name\n {2}\}\n\}\n```\n\n\*\*Variables\*\*\n\n```json\n\{\n {2}"id": "1"\n\}\n```\n/,
  );
  // The answer has what the fragment selects too.
  assert.match(book, /"book": \{\n {6}"title": "string",\n {6}"genre": "FICTION",\n {6}"authors": \[\n {8}\{\n {10}"name": "string"\n/);
  // One operation can be the example of several fields; a variable's default is its value.
  for (const path of ['queries/books.md', 'queries/me.md']) {
    const copy = text(site, `reference/graphql/${path}`);
    assert.match(copy, /```graphql\nquery Catalogue\(\$genre: Genre = HISTORY\) \{/);
    assert.match(copy, /\*\*Variables\*\*\n\n```json\n\{\n {2}"genre": "HISTORY"\n\}\n```/);
  }
  assert.match(text(site, 'reference/graphql/mutations/addbook.md'), /```graphql\nmutation AddBook\(\$input: BookInput!\) \{/);
  // A field no example uses gets one made.
  assert.match(text(site, 'reference/graphql/queries/search.md'), /```graphql\nquery Search\(\$text: String!\) \{\n {2}search\(text: \$text\) \{\n {4}__typename\n {4}\.\.\. on Book \{/);
  // The panel starts with the example, as written, without its description.
  const panel = /<script type="application\/json" class="try-it-data">([^<]*)<\/script>/.exec(text(site, 'reference/graphql/queries/book/index.html'))?.[1] ?? '';
  const data = JSON.parse(panel) as { query: string; variables: string };
  assert.match(data.query, /^query FindBook\(\$id: ID!\) \{[^]*fragment Credits on Book \{/);
  assert.equal(data.variables, '{\n  "id": "1"\n}');
});

test('every example plainnib makes is a valid operation for its schema', () => {
  const schema = buildSchema(readFileSync(SDL, 'utf8'));
  let checked = 0;
  for (const path of madeFiles(site).filter((file) => /\/(queries|mutations|subscriptions)\/[^/]+\.md$/.test(file))) {
    for (const [, request] of text(site, path).matchAll(/\*\*Request\*\*\n\n```graphql\n([^]*?)\n```/g)) {
      assert.deepEqual(validate(schema, parse(request ?? '')).map((error) => error.message), [], path);
      checked++;
    }
  }
  assert.equal(checked, 11);
});

test('a large schema in GraphQL\'s own language builds quickly, and its made examples, cut short, are still valid operations', async () => {
  // A type of 350 fields, each of a type of 350 fields, and input types that each require two fields of the next, 34 deep.
  const fields = (prefix: string, count: number, type: string) => Array.from({ length: count }, (_, i) => `  ${prefix}${i}: ${type}`).join('\n');
  let sdl = `type Query {\n  wide: T\n  chain(in: I0!): String\n}\n\ntype T {\n${fields('u', 350, 'U')}\n}\n\ntype U {\n${fields('s', 350, 'String')}\n}\n`;
  for (let i = 0; i < 34; i++) sdl += `\ninput I${i} {\n  a: ${i < 33 ? `I${i + 1}` : 'String'}!\n  b: ${i < 33 ? `I${i + 1}` : 'String'}!\n}\n`;
  const dir = await project({ 'api/schema.graphql': sdl }, { file: 'api/schema.graphql', folder: 'gql' });
  const started = performance.now();
  const made = await buildSite(dir, { renderer });
  const took = performance.now() - started;
  assert.deepEqual(made.warnings, []);
  assert.ok(took < 3000, `built in ${Math.round(took)} ms`);
  const schema = buildSchema(sdl);
  for (const path of ['gql/queries/wide.md', 'gql/queries/chain.md']) {
    const request = /\*\*Request\*\*\n\n```graphql\n([^]*?)\n```/.exec(text(made, path))?.[1] ?? '';
    assert.deepEqual(validate(schema, parse(request)).map((error) => error.message), [], path);
  }
  assert.match(text(made, 'gql/queries/wide.md'), /\n {6}s298\n {6}# … more fields left out\n {4}\}\n {4}# … more fields left out\n {2}\}\n\}\n```/);
});

test('a mistake in the examples file or the schema stops the build, naming the file and the line', async () => {
  const sdl = await readFile(SDL, 'utf8');
  const withExamples = (examples: string) =>
    project({ 'api/schema.graphql': sdl, 'api/examples.graphql': examples }, { file: 'api/schema.graphql', examples: 'api/examples.graphql', folder: 'gql' }).then((dir) => buildSite(dir, { renderer }));
  await assert.rejects(
    withExamples('query Fine {\n  me { name }\n}\n\nquery Bad {\n  book(id: "1") { nope }\n}\n'),
    /^Error: The examples in api\/examples\.graphql don't fit the schema in api\/schema\.graphql:\napi\/examples\.graphql:6: Cannot query field "nope" on type "Book"\.$/,
  );
  await assert.rejects(withExamples('query A {\n  me { name \n'), /^Error: api\/examples\.graphql:3: Syntax Error: Expected Name, found <EOF>\.$/);
  await assert.rejects(withExamples('query A { me { name } }\n\n{ loanCount }\n'), /^Error: api\/examples\.graphql:3: an operation has no name\. Name each operation in an examples file, such as "query FindBook \{ … \}": the name labels its example\.$/);
  await assert.rejects(withExamples('query A($id: ID!) { book(id: $id) { title } }\nquery A { me { name } }\n'), /api\/examples\.graphql:1: There can be only one operation named "A"\./);
  await assert.rejects(
    project({ 'api/schema.graphql': sdl }, { file: 'api/schema.graphql', examples: 'api/missing.graphql', folder: 'gql' }).then((dir) => buildSite(dir, { renderer })),
    /^Error: The GraphQL examples file api\/missing\.graphql isn't there\.$/,
  );

  const schema = (source: string) => project({ 'api/schema.graphql': source }, { file: 'api/schema.graphql', folder: 'gql' }).then((dir) => buildSite(dir, { renderer }));
  await assert.rejects(schema('type Query {\n  a: Int\n  b:\n}\n'), /^Error: api\/schema\.graphql:4: Syntax Error: Expected Name, found "\}"\.$/);
  await assert.rejects(schema('type Query {\n  a: Nowhere\n}\n'), /^Error: api\/schema\.graphql: Unknown type "Nowhere"\.$/);
  await assert.rejects(
    schema('type Query {\n  a: Thing\n}\n\ninterface Named {\n  name: String\n}\n\ntype Thing implements Named {\n  id: ID\n}\n'),
    /^Error: The GraphQL file api\/schema\.graphql isn't a valid schema:\napi\/schema\.graphql:6: Interface field Named\.name expected but Thing does not provide it\./,
  );
});

test('plainnib version copies the schema and its examples file, and the version\'s pages show its own examples', async () => {
  const dir = await project(
    { 'api/schema.graphql': await readFile(SDL, 'utf8'), 'api/examples.graphql': await readFile(EXAMPLES, 'utf8') },
    { file: 'api/schema.graphql', examples: 'api/examples.graphql', ...ENTRY },
    { versions: [{ name: '2.0' }] },
  );
  const made = await makeVersion(dir, '1.0');
  assert.ok(made.changes.includes('Added a "graphql" entry for versions/1.0/api/schema.graphql, with its pages in versions/1.0/reference/graphql.'), made.changes.join('\n'));
  const settings = JSON.parse(await readFile(join(dir, 'plainnib.json'), 'utf8')) as { graphql: unknown[] };
  assert.deepEqual(settings.graphql[1], { file: 'versions/1.0/api/schema.graphql', folder: 'versions/1.0/reference/graphql', examples: 'versions/1.0/api/examples.graphql', types: true, tryIt: 'http://localhost:4181/graphql' });
  // The current examples change; the copy keeps what it had.
  await copyFile(EXAMPLES, join(dir, 'api', 'old-examples.graphql'));
  await writeFile(join(dir, 'api', 'examples.graphql'), (await readFile(EXAMPLES, 'utf8')).replace('query FindBook', 'query LookUpBook'));
  const versioned = await buildSite(dir, { renderer });
  assert.deepEqual(versioned.warnings, ['api/schema.graphql:34: a description has HTML in it, which pages show as text. Write Markdown instead.', 'versions/1.0/api/schema.graphql:34: a description has HTML in it, which pages show as text. Write Markdown instead.']);
  assert.match(text(versioned, 'reference/graphql/queries/book.md'), /query LookUpBook\(/);
  assert.match(text(versioned, '1.0/reference/graphql/queries/book.md'), /query FindBook\(/);
});
