// GraphQL pages from an introspection result, which plainnib reads without the graphql package:
// the pages and their Markdown copies, type pages, deprecations, untrusted descriptions, the
// "Try it" panel and a query it sends, problems in the file, limits on what a schema can make,
// MCP, and versions. What needs the package (schemas and examples in GraphQL's own language) is
// tested in test/extras/graphql.extras.ts.

import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
// The browser script is plain JavaScript with JSDoc types, checked on its own by `npm run check`.
import * as tryIt from '../assets/try-it.js';
import { buildSite, type SiteBuild } from '../src/build.ts';
import { makeVersion } from '../src/content/make-version.ts';
import type { GraphQlTryIt } from '../src/graphql/view.ts';
import { MAX_MADE_DEPTH, MAX_MADE_FIELDS, MAX_MADE_VALUES } from '../src/limits.ts';
import { MarkdownRenderer } from '../src/markdown/render.ts';
import { createDocsMcpHandler, type DocsMcpHandler } from '../src/mcp/http.ts';
import { buildSource } from '../src/mcp/source.ts';
import { within } from './time.ts';

type Built = { url: string; display: string; init: RequestInit & { method: string; headers: Headers } };
type Problem = { problem: string; useCurl?: boolean };
const { buildGraphQlRequest } = tryIt as unknown as {
  buildGraphQlRequest(op: GraphQlTryIt, values?: object): Built | Problem;
};

const FIXTURE = fileURLToPath(new URL('./fixtures/graphql', import.meta.url));
const SCHEMA = join(FIXTURE, 'api', 'schema.json');
const ENTRY = { file: 'api/schema.json', folder: 'reference/graphql', types: true, tryIt: 'http://localhost:4181/graphql' };

let scratch: string;
let fixture: SiteBuild;
// One renderer for every build, so code highlighting starts once.
const renderer = new MarkdownRenderer();

before(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'plainnib-graphql-'));
  fixture = await buildSite(FIXTURE, { renderer });
});
after(() => rm(scratch, { recursive: true, force: true }));

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

/** Writes a content folder with the fixture's schema in `api/`, and `files` over it. */
async function writeSite(files: Record<string, string> = {}, graphql: unknown[] = [ENTRY], more: Record<string, unknown> = {}): Promise<string> {
  const dir = await mkdtemp(join(scratch, 'site-'));
  const all = {
    'plainnib.json': json({ title: 'Lending library', url: 'https://docs.example.com/', graphql, ...more }),
    'index.md': '# Home\n',
    'api/schema.json': await readFile(SCHEMA, 'utf8'),
    ...files,
  };
  for (const [path, data] of Object.entries(all)) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), data);
  }
  return dir;
}

async function build(files?: Record<string, string>, graphql?: unknown[], more?: Record<string, unknown>): Promise<SiteBuild> {
  return buildSite(await writeSite(files, graphql, more), { renderer });
}

const text = (site: SiteBuild, path: string) => {
  const data = site.files.get(path)?.data;
  assert.ok(data !== undefined, `the build has ${path}`);
  return typeof data === 'string' ? data : Buffer.from(data).toString('utf8');
};
const prose = (site: SiteBuild, path: string) => /<div class="prose">([^]*?)<\/div>\n<\/article>/.exec(text(site, path))?.[1] ?? '';
const sidebar = (site: SiteBuild, path = 'index.html') => /<aside class="sidebar"[^]*?<\/aside>/.exec(text(site, path))?.[0] ?? '';
const panelData = (html: string): unknown => {
  const found = /<script type="application\/json" class="try-it-data">([^<]*)<\/script>/.exec(html)?.[1];
  return found === undefined ? undefined : JSON.parse(found);
};

/** A small introspection result, as a server would give it, written by hand. */
function introspection(types: unknown[], roots: Record<string, unknown> = { queryType: { name: 'Query' } }): string {
  return json({ __schema: { description: null, queryType: null, mutationType: null, subscriptionType: null, ...roots, types, directives: [] } });
}
const named = (name: string, kind = 'SCALAR') => ({ kind, name, ofType: null });
const nonNull = (ofType: unknown) => ({ kind: 'NON_NULL', name: null, ofType });
const field = (name: string, type: unknown, extra: Record<string, unknown> = {}) => ({ name, description: null, args: [], type, isDeprecated: false, deprecationReason: null, ...extra });
const object = (name: string, fields: unknown[], extra: Record<string, unknown> = {}) => ({ kind: 'OBJECT', name, description: null, fields, interfaces: [], ...extra });
/** An argument, or an input type's field. */
const input = (name: string, type: unknown) => ({ name, description: null, type, defaultValue: null, isDeprecated: false, deprecationReason: null });
/** The line of a file where `wanted` is a whole line, the `nth` time (from 1), with its spaces. */
const lineWith = (file: string, wanted: string, nth = 1) => {
  let seen = 0;
  const found = file.split('\n').findIndex((line) => line === wanted && ++seen === nth);
  assert.ok(found >= 0, `the file has ${wanted} ${nth} times`);
  return found + 1;
};
/** The request of an operation's example, in its Markdown copy. */
const requestOf = (copy: string) => /\*\*Request\*\*\n\n```graphql\n([^]*?)\n```/.exec(copy)?.[1] ?? '';

// ---- The pages -------------------------------------------------------------------------------------------

test('an introspection result makes a page per operation and per type, in folders of their own, with no warnings', () => {
  assert.deepEqual(fixture.warnings, []);
  const paths = fixture.pages.map((page) => page.path).filter((path) => path.startsWith('reference/graphql'));
  assert.deepEqual(paths, [
    'reference/graphql',
    'reference/graphql/queries/book',
    'reference/graphql/queries/books',
    'reference/graphql/queries/search',
    'reference/graphql/queries/me',
    'reference/graphql/queries/node',
    'reference/graphql/queries/findbook',
    'reference/graphql/queries/loancount',
    'reference/graphql/mutations/addbook',
    'reference/graphql/mutations/borrow',
    'reference/graphql/mutations/giveback',
    'reference/graphql/subscriptions/loandue',
    // Every named type but the built-in scalars and the types operations start from, by name.
    'reference/graphql/types/author',
    'reference/graphql/types/book',
    'reference/graphql/types/bookinput',
    'reference/graphql/types/bookkey',
    'reference/graphql/types/datetime',
    'reference/graphql/types/genre',
    'reference/graphql/types/loan',
    'reference/graphql/types/loanstatus',
    'reference/graphql/types/member',
    'reference/graphql/types/node',
    'reference/graphql/types/searchresult',
  ]);
  const nav = sidebar(fixture);
  for (const folder of ['Queries', 'Mutations', 'Subscriptions', 'Types']) assert.match(nav, new RegExp(`>${folder}<`));
  // The overview lists every page, and says where queries go.
  const overview = text(fixture, 'reference/graphql.md');
  assert.match(overview, /^# GraphQL API\n\n> A small lending library: its books, the people who borrow them, and their loans\.\n\nEndpoint: `http:\/\/localhost:4181\/graphql`\.\n\n## Queries\n\n- \[book\]\(https:\/\/docs\.example\.com\/reference\/graphql\/queries\/book\.md\) `Book`\n/);
  assert.match(overview, /- \[loanCount\]\([^)]*\) `Int!` \(deprecated\)/);
  assert.match(overview, /## Types\n\n- \[Author\]\(https:\/\/docs\.example\.com\/reference\/graphql\/types\/author\.md\) \(object type\)/);
  assert.match(overview, /- \[SearchResult\]\([^)]*\) \(union\)/);
});

test("an operation's page shows its signature, arguments, what it returns, an example and the Try it panel", () => {
  const copy = text(fixture, 'reference/graphql/queries/books.md');
  assert.match(copy, /^# books\n\n> Books in the catalogue, a page at a time\.\n\nQuery: `books\(genre: Genre, first: Int = 20, after: String\): \[Book!\]!`\n\n## Arguments\n/);
  // A list whose items say more than one line has a paragraph for each.
  assert.match(copy, /- `genre`: \[`Genre`\]\(https:\/\/docs\.example\.com\/reference\/graphql\/types\/genre\.md\)\n\n- `first`: `Int`\n\n {2}Default: `20`\n\n- `after`: `String`\n\n## Returns/);
  assert.match(copy, /## Returns\n\n\[`\[Book!\]!`\]\(https:\/\/docs\.example\.com\/reference\/graphql\/types\/book\.md\), an object type\.\n\nA book in the library's catalogue\.\n\n### Fields\n/);
  // With no examples file, the example selects the returned type's fields two levels deep, leaving out deprecated fields and those with required arguments.
  const request = /\*\*Request\*\*\n\n```graphql\n([^]*?)\n```/.exec(copy)?.[1];
  assert.equal(
    request,
    [
      'query Books {',
      '  books {',
      '    id',
      '    title',
      '    authors {',
      '      id',
      '      name',
      '    }',
      '    genre',
      '    addedAt',
      '    available',
      '    identifiers',
      '    loans {',
      '      id',
      '      status',
      '      due',
      '    }',
      '  }',
      '}',
    ].join('\n'),
  );
  assert.doesNotMatch(copy, /\*\*Variables\*\*/);
  assert.match(copy, /\*\*Sample response\*\*\n\n```json\n\{\n {2}"data": \{\n {4}"books": \[\n {6}\{\n {8}"id": "1",\n {8}"title": "string",/);
  assert.match(copy, /"genre": "FICTION",\n\s+"addedAt": "2026-01-01T12:00:00Z"/);

  // A required argument is a variable, with a sample value.
  const book = text(fixture, 'reference/graphql/queries/book.md');
  assert.match(book, /```graphql\nquery Book\(\$id: ID!\) \{\n {2}book\(id: \$id\) \{\n/);
  assert.match(book, /\*\*Variables\*\*\n\n```json\n\{\n {2}"id": "1"\n\}\n```/);
  // An input object's sample has its required fields; a @oneOf input, one field.
  assert.match(text(fixture, 'reference/graphql/mutations/addbook.md'), /"input": \{\n {4}"title": "string",\n {4}"authorIds": \[\n {6}"1"\n {4}\]\n {2}\}/);
  assert.match(text(fixture, 'reference/graphql/queries/findbook.md'), /"key": \{\n {4}"id": "1"\n {2}\}/);
  // A union is answered by one of its members, named by `__typename`.
  assert.match(text(fixture, 'reference/graphql/queries/search.md'), /"search": \[\n {6}\{\n {8}"__typename": "Book",\n {8}"id": "1",/);

  // The page: the signature with its types linked, and the panel's data.
  const html = prose(fixture, 'reference/graphql/queries/book/index.html');
  assert.match(html, /^<p class="api-endpoint"><span class="api-method">query<\/span> <code class="api-path">book\(id: ID!\): <a href="\/reference\/graphql\/types\/book\/">Book<\/a><\/code><\/p>/);
  assert.match(html, /<li><code>id<\/code>: <code>ID!<\/code> <span class="type-tag type-tag-required">required<\/span><\/li>/);
  assert.deepEqual(panelData(html), {
    kind: 'graphql',
    url: 'http://localhost:4181/graphql',
    query: /```graphql\n([^]*?)\n```/.exec(book)?.[1],
    variables: '{\n  "id": "1"\n}',
  });
  assert.match(text(fixture, 'reference/graphql/queries/book/index.html'), /<script type="module" src="\/_plainnib\/try-it\.js"><\/script>/);
  // A subscription's page has no panel: it answers with events, which a POST can't wait for.
  const subscription = prose(fixture, 'reference/graphql/subscriptions/loandue/index.html');
  assert.equal(panelData(subscription), undefined);
  assert.match(text(fixture, 'reference/graphql/subscriptions/loandue.md'), /Subscription: `loanDue\(memberId: ID\): Loan!`\n\n## Arguments\n\n- `memberId`: `ID`\n\n## Each event\n/);
  assert.match(text(fixture, 'reference/graphql/subscriptions/loandue.md'), /\*\*Sample event\*\*/);
});

test('deprecated operations, fields, arguments and enum values are marked, with their reasons', () => {
  assert.match(
    text(fixture, 'reference/graphql/queries/loancount.md'),
    /Query: `loanCount: Int!`\n\n> \*\*Deprecated\*\*\n>\n> This query is deprecated: it may be removed in a later version of the API\.\n>\n> Count `me\.loans` instead\.\n/,
  );
  assert.match(prose(fixture, 'reference/graphql/queries/loancount/index.html'), /<div class="callout callout-warn api-deprecated" role="note">/);
  const book = text(fixture, 'reference/graphql/types/book.md');
  assert.match(book, /- `isbn`: `String` \(deprecated\)\n\n {2}\*\*Deprecated:\*\* Use `identifiers` instead\.\n/);
  assert.match(prose(fixture, 'reference/graphql/types/book/index.html'), /<code>isbn<\/code>: <code>String<\/code> <span class="type-tag type-tag-deprecated">deprecated<\/span>/);
  assert.match(text(fixture, 'reference/graphql/types/genre.md'), /- `VERSE` \(deprecated\)\n\n {2}Poetry, which is now shelved with fiction\.\n\n {2}\*\*Deprecated:\*\* Shelved as `FICTION` since 2025\.\n/);
  // A made example leaves deprecated fields out; the type's page still lists them.
  assert.doesNotMatch(/```graphql\n[^]*?```/.exec(text(fixture, 'reference/graphql/queries/book.md'))?.[0] ?? '', /isbn/);
});

test("a type's page shows what it holds, what it implements and where it is used, each type linked to its page", () => {
  const book = text(fixture, 'reference/graphql/types/book.md');
  assert.match(book, /^# Book\n\n> A book in the library's catalogue\.\n\n`type Book implements Node`\n\n## Fields\n/);
  assert.match(book, /- `loans`: \[`\[Loan!\]!`\]\(https:\/\/docs\.example\.com\/reference\/graphql\/types\/loan\.md\)\n\n {2}Loans of this book, newest first\.\n\n {2}Arguments:\n\n {2}- `first`: `Int`\n\n {4}Default: `10`\n/);
  assert.match(book, /## Implements\n\n- \[`Node`\]\(https:\/\/docs\.example\.com\/reference\/graphql\/types\/node\.md\)\n/);
  assert.match(
    book,
    /## Used by\n\n- \[`Author\.books`\]\([^)]*types\/author\.md\) \(field\)\n- \[`Loan\.book`\]\([^)]*types\/loan\.md\) \(field\)\n- \[`Mutation\.addBook`\]\([^)]*mutations\/addbook\.md\) \(mutation\)\n- \[`Query\.book`\]\([^)]*queries\/book\.md\) \(query\)\n/,
  );
  assert.match(book, /- \[`SearchResult`\]\([^)]*types\/searchresult\.md\) \(union member\)\n$/);
  assert.match(text(fixture, 'reference/graphql/types/searchresult.md'), /`union SearchResult = Book \| Author`\n\n## Members\n\nOne of these types:\n\n- \[`Book`\]/);
  // A description that isn't one plain line is shown under the type's line instead of as the lead.
  assert.match(text(fixture, 'reference/graphql/types/node.md'), /^# Node\n\n`interface Node`\n\nAn object with an ID, which `node` can fetch\.\n\n## Fields\n[^]*## Implemented by\n\n- \[`Book`\][^]*- \[`Author`\]/);
  assert.match(text(fixture, 'reference/graphql/types/bookkey.md'), /`input BookKey @oneOf`\n\n## Fields\n\nGive exactly one of these fields\.\n\n- `id`: `ID`\n- `isbn`: `String`\n\n## Used by\n\n- \[`Query\.findBook\(key:\)`\]\([^)]*queries\/findbook\.md\) \(argument\)/);
  assert.match(text(fixture, 'reference/graphql/types/bookinput.md'), /- `title`: `String!` \(required\)\n\n- `authorIds`: `\[ID!\]!` \(required\)\n\n- `genre`: \[`Genre`\]\([^)]*\)\n\n {2}Default: `FICTION`/);
  assert.match(text(fixture, 'reference/graphql/types/datetime.md'), /`scalar DateTime`\n\nSpecified by <https:\/\/scalars\.graphql\.org\/andimarek\/date-time>\.\n/);
  assert.match(text(fixture, 'reference/graphql/types/loanstatus.md'), /## Values\n\n- `OUT`\n\n {2}Out with the member\.\n/);
  // A written page links to the made ones, headings included, and the link check reads them.
  assert.match(prose(fixture, 'index.html'), /href="\/reference\/graphql\/queries\/book\/#arguments"[^]*href="\/reference\/graphql\/types\/book\/#fields"/);
});

test('without type pages, type names are plain text, and only the operations get pages', async () => {
  const site = await build({}, [{ file: 'api/schema.json', folder: 'gql' }]);
  assert.deepEqual(site.warnings, []);
  assert.ok(!site.pages.some((page) => page.path.startsWith('gql/types')));
  const copy = text(site, 'gql/queries/book.md');
  assert.match(copy, /## Returns\n\n`Book`, an object type\.\n/);
  assert.match(copy, /- `authors`: `\[Author!\]!`\n/);
  assert.doesNotMatch(prose(site, 'gql/queries/book/index.html'), /href="\/gql\/types/);
  // No "tryIt", no panel.
  assert.equal(panelData(prose(site, 'gql/queries/book/index.html')), undefined);
  assert.doesNotMatch(text(site, 'gql/queries/book/index.html'), /try-it\.js/);
  assert.doesNotMatch(text(site, 'gql.md'), /## Types|Endpoint/);
});

test('descriptions are untrusted Markdown: HTML in them is shown as text, with one warning for the file, and unsafe links are dropped', async () => {
  // The fixture keeps its descriptions plain, so it builds with --strict; here the Author's has a script in it.
  const plain = 'Someone who wrote books in the catalogue.\\n\\n';
  const schema = await readFile(SCHEMA, 'utf8');
  assert.ok(schema.includes(plain));
  const site = await build({ 'api/schema.json': schema.replace(plain, `${plain}<script>alert(\\"bio\\")</script>\\n\\n`) });
  assert.deepEqual(site.warnings, ['api/schema.json:302: a description has HTML in it, which pages show as text. Write Markdown instead.']);
  const html = prose(site, 'reference/graphql/types/author/index.html');
  assert.match(html, /<p>&#x3C;script>alert\("bio"\)&#x3C;\/script><\/p>\n<p>See their page, or <a href="https:\/\/example\.com\/catalogue">the catalogue<\/a>\.<\/p>/);
  assert.doesNotMatch(html, /<script>|javascript:/);
  assert.match(text(site, 'reference/graphql/types/author.md'), /\\<script>alert\("bio"\)\\<\/script>\n\nSee their page, or \[the catalogue\]\(https:\/\/example\.com\/catalogue\)\./);
  // In the fixture, the unsafe link is dropped all the same.
  assert.doesNotMatch(prose(fixture, 'reference/graphql/types/author/index.html'), /javascript:/);
  // A description that isn't one plain line isn't the lead.
  assert.match(text(fixture, 'reference/graphql/types/author.md'), /^# Author\n\n`type Author implements Node`\n\nSomeone who wrote books/);
});

test('an introspection result may be the whole answer of a server, with "data" around it', async () => {
  const schema = JSON.parse(await readFile(SCHEMA, 'utf8')) as unknown;
  const site = await build({ 'api/schema.json': json({ data: schema }) });
  assert.deepEqual(site.warnings, []);
  for (const path of ['reference/graphql/queries/book.md', 'reference/graphql/types/book.md', 'reference/graphql.md']) assert.equal(text(site, path), text(fixture, path));
});

// ---- Problems ----------------------------------------------------------------------------------------------

test('problems in the file warn or stop the build, naming the file', async () => {
  const entry = (file: string) => [{ file, folder: 'gql' }];
  await assert.rejects(build({}, entry('api/missing.json')), /^Error: The GraphQL file api\/missing\.json isn't there\.$/);
  await assert.rejects(build({ 'api/other.json': json({ openapi: '3.1.0' }) }, entry('api/other.json')), /The GraphQL file api\/other\.json isn't an introspection result: it needs "__schema" at the top, or inside "data"/);
  await assert.rejects(
    build({ 'api/failed.json': json({ errors: [{ message: 'Introspection is\n turned off.' }] }) }, entry('api/failed.json')),
    /^Error: The GraphQL file api\/failed\.json is the answer to an introspection query that failed: Introspection is turned off\.$/,
  );
  await assert.rejects(build({ 'api/schema.yaml': 'a: 1\n' }, entry('api/schema.yaml')), /The GraphQL file api\/schema\.yaml must be a schema in GraphQL's own language, in a \.graphql or \.gql file, or an introspection result, in a \.json file\./);

  // What a page can be shown without warns, with the line where it can say, and the rest is shown.
  const types = [
    object('Query', [
      field('ok', named('Int')),
      field('broken', nonNull(null)),
      field('ghost', named('Nowhere', 'OBJECT')),
      field('bad name', named('Int')),
    ]),
    named('Int'),
    { kind: 'OBJECT' },
    object('Book', [], { interfaces: [named('Missing', 'INTERFACE')] }),
    object('BOOK', [field('id', named('Int'))]),
  ];
  const file = introspection(types);
  const site = await build({ 'api/schema.json': file }, [{ file: 'api/schema.json', folder: 'gql', types: true }]);
  const lineOf = (needle: string, after = 0) => file.split('\n').findIndex((line, i) => i >= after && line.includes(needle)) + 1;
  assert.equal(site.warnings.length, 5, site.warnings.join('\n'));
  assert.equal(site.warnings[0], `api/schema.json:${lineOf('"type"', lineOf('"name": "broken"'))}: the type of the field Query.broken can't be read, so it is left out.`);
  assert.equal(site.warnings[1], `api/schema.json:${lineOf('"name": "bad name"') - 1}: a field of Query is named "bad name", which isn't a GraphQL name, so it is left out of api/schema.json's pages.`);
  assert.match(site.warnings[2] ?? '', /^api\/schema\.json:\d+: a type without a "kind" and a "name" is left out\.$/);
  assert.equal(site.warnings[3], 'api/schema.json: the field Query.ghost has the type "Nowhere", which the file doesn\'t define.');
  assert.equal(site.warnings[4], 'api/schema.json: Book implements "Missing", which isn\'t an interface of the file, so it is left out.');
  assert.deepEqual(
    site.pages.map((page) => page.path).filter((path) => path.startsWith('gql/')),
    // Two names that differ only in case get pages of their own.
    ['gql/queries/ok', 'gql/queries/ghost', 'gql/types/book', 'gql/types/book-1'],
  );
  assert.match(text(site, 'gql/queries/ghost.md'), /## Returns\n\n`Nowhere`\.\n/);
  assert.match(text(site, 'gql/types/book.md'), /^# BOOK\n/);
  assert.match(text(site, 'gql/types/book-1.md'), /^# Book\n/);

  // A type nested past 64 lists is cut there, with a warning.
  let deep: unknown = named('Int');
  for (let i = 0; i < 70; i++) deep = { kind: 'LIST', name: null, ofType: deep };
  const nested = await build({ 'api/schema.json': introspection([object('Query', [field('deep', deep), field('fine', named('Int'))]), named('Int')]) }, entry('api/schema.json'));
  assert.equal(nested.warnings.length, 1);
  assert.match(nested.warnings[0] ?? '', /^api\/schema\.json:\d+: the type of the field Query\.deep is nested more than 64 levels deep, so it is left out\.$/);
});

test('a schema or an examples file in GraphQL\'s own language needs the graphql package, and says how to install it', async () => {
  await assert.rejects(
    build({ 'api/schema.graphql': 'type Query { a: Int }\n' }, [{ file: 'api/schema.graphql', folder: 'gql' }]),
    /Reading GraphQL files needs the package graphql 17\.0\.0 or a newer 17\.x, because the "graphql" entry in plainnib\.json names api\/schema\.graphql, a schema in GraphQL's own language, but it isn't installed[^]*npm i -D graphql@\^17\.1\.0/,
  );
  await assert.rejects(
    build({ 'api/examples.graphql': 'query A { me { name } }\n' }, [{ file: 'api/schema.json', folder: 'gql', examples: 'api/examples.graphql' }]),
    /Reading GraphQL files needs the package graphql 17\.0\.0 or a newer 17\.x, because the "graphql" entry for api\/schema\.json in plainnib\.json names the examples file api\/examples\.graphql, but it isn't installed[^]*npm i -D graphql@\^17\.1\.0/,
  );
});

// ---- What a schema can make ---------------------------------------------------------------------------------

test('a made example stays short however large the types are: it selects at most 300 fields, and its variables hold at most 300 values', async () => {
  // A type of 350 fields, each of a type of 350 fields: a request of every field would be 122,500 lines.
  const many = (prefix: string, count: number, type: unknown) => Array.from({ length: count }, (_, i) => field(`${prefix}${i}`, type));
  const wide = introspection([object('Query', [field('q', named('T', 'OBJECT'))]), object('T', many('u', 350, named('U', 'OBJECT'))), object('U', many('s', 350, named('String'))), named('String')]);
  // Input types that each require two fields of the next, 34 deep: variables of every required field would hold 2^34 values.
  const inputs = Array.from({ length: 34 }, (_, i) => {
    const next = nonNull(i < 33 ? named(`I${i + 1}`, 'INPUT_OBJECT') : named('String'));
    return { kind: 'INPUT_OBJECT', name: `I${i}`, description: null, inputFields: [input('a', next), input('b', next)] };
  });
  const chain = introspection([object('Query', [field('q', named('String'), { args: [input('in', nonNull(named('I0', 'INPUT_OBJECT')))] })]), named('String'), ...inputs]);
  const dir = await writeSite({ 'api/wide.json': wide, 'api/chain.json': chain }, [
    { file: 'api/wide.json', folder: 'wide' },
    { file: 'api/chain.json', folder: 'chain' },
  ]);
  const started = performance.now();
  const site = await buildSite(dir, { renderer });
  const took = performance.now() - started;
  assert.deepEqual(site.warnings, []);
  assert.ok(took < within(3000), `built in ${Math.round(took)} ms`);
  const bytes = [...site.files].filter(([path]) => /^(wide|chain)\//.test(path)).reduce((sum, [, file]) => sum + file.data.length, 0);
  assert.ok(bytes < 400_000, `the pages hold ${bytes} bytes`);

  // The first field of T, with as many of U's fields as fit, and a line saying more are left out, at each level.
  const shown = [`    u0 {`, ...Array.from({ length: MAX_MADE_FIELDS - 1 }, (_, i) => `      s${i}`), '      # … more fields left out', '    }', '    # … more fields left out'];
  assert.equal(requestOf(text(site, 'wide/queries/q.md')), ['query Q {', '  q {', ...shown, '  }', '}'].join('\n'));
  const answer = JSON.parse(/\*\*Sample response\*\*\n\n```json\n([^]*?)\n```/.exec(text(site, 'wide/queries/q.md'))?.[1] ?? '') as { data: { q: Record<string, Record<string, unknown>> } };
  assert.deepEqual(Object.keys(answer.data.q), ['u0']);
  assert.equal(Object.keys(answer.data.q.u0 ?? {}).length, MAX_MADE_FIELDS - 1);

  // The variables are whole JSON, not cut short, with at most 300 values, 8 levels deep at most.
  const copy = text(site, 'chain/queries/q.md');
  assert.doesNotMatch(copy, /Cut short/);
  const variables = JSON.parse(/\*\*Variables\*\*\n\n```json\n([^]*?)\n```/.exec(copy)?.[1] ?? '') as { in: unknown };
  const count = (value: unknown): number => (typeof value === 'object' && value !== null ? 1 + Object.values(value).reduce((sum: number, inner) => sum + count(inner), 0) : 1);
  const depth = (value: unknown): number => (typeof value === 'object' && value !== null ? 1 + Math.max(0, ...Object.values(value).map(depth)) : 0);
  assert.equal(count(variables.in), MAX_MADE_VALUES);
  assert.equal(depth(variables.in), MAX_MADE_DEPTH + 1);
});

test('a field, argument, input field, enum value or type listed twice warns, naming its line, and only the first is read', async () => {
  const types = [
    object('Query', [
      field('book', named('Book', 'OBJECT'), { args: [input('id', named('ID')), input('id', named('String'))] }),
      field('book', named('String')),
      field('genre', named('Genre', 'ENUM'), { args: [input('filter', named('Filter', 'INPUT_OBJECT'))] }),
    ]),
    object('Book', [field('title', named('String'))]),
    object('Book', [field('other', named('String'))]),
    { kind: 'ENUM', name: 'Genre', description: null, enumValues: ['FICTION', 'FICTION', 'HISTORY'].map((name) => ({ name, description: null, isDeprecated: false, deprecationReason: null })) },
    { kind: 'INPUT_OBJECT', name: 'Filter', description: null, inputFields: [input('text', named('String')), input('text', named('Int'))] },
    named('ID'),
    named('String'),
    named('Int'),
  ];
  const file = introspection(types);
  const site = await build({ 'api/schema.json': file }, [{ file: 'api/schema.json', folder: 'gql', types: true }]);
  // Each line is where the one left out starts: the line before its name, or a type's kind.
  assert.deepEqual(site.warnings, [
    `api/schema.json:${lineWith(file, '                "name": "id",', 2) - 1}: the argument Query.book(id:) is listed twice, so the second is left out.`,
    `api/schema.json:${lineWith(file, '            "name": "book",', 2) - 1}: the field Query.book is listed twice, so the second is left out.`,
    `api/schema.json:${lineWith(file, '        "name": "Book",', 2) - 2}: the type "Book" is listed twice, so the second is left out.`,
    `api/schema.json:${lineWith(file, '            "name": "FICTION",', 2) - 1}: the value Genre.FICTION is listed twice, so the second is left out.`,
    `api/schema.json:${lineWith(file, '            "name": "text",', 2) - 1}: the input field Filter.text is listed twice, so the second is left out.`,
  ]);
  assert.deepEqual(
    site.pages.map((page) => page.path).filter((path) => path.startsWith('gql/')),
    ['gql/queries/book', 'gql/queries/genre', 'gql/types/book', 'gql/types/filter', 'gql/types/genre'],
  );
  assert.match(text(site, 'gql/queries/book.md'), /Query: `book\(id: ID\): Book`/);
  assert.match(text(site, 'gql/types/book.md'), /## Fields\n\n- `title`: `String`\n\n## Used by/);
  assert.match(text(site, 'gql/types/genre.md'), /## Values\n\n- `FICTION`\n- `HISTORY`\n\n## Used by/);
  assert.match(text(site, 'gql/types/filter.md'), /## Fields\n\n- `text`: `String`\n\n## Used by/);
});

test('a query named index, and a type named Index, get index-1, so each is listed by its name and the folders keep their own pages', async () => {
  const types = [object('Query', [field('index', named('Index', 'OBJECT')), field('book', named('String'))]), object('Index', [field('id', named('String'))]), named('String')];
  const site = await build({ 'api/schema.json': introspection(types) }, [{ file: 'api/schema.json', folder: 'gql', types: true }]);
  assert.deepEqual(site.warnings, []);
  assert.deepEqual(
    site.pages.map((page) => page.path).filter((path) => path.startsWith('gql')),
    ['gql', 'gql/queries/index-1', 'gql/queries/book', 'gql/types/index-1'],
  );
  const nav = sidebar(site);
  assert.match(nav, /<a href="\/gql\/queries\/index-1\/"[^>]*>index<\/a>/);
  assert.match(nav, /<a href="\/gql\/types\/index-1\/"[^>]*>Index<\/a>/);
  const llms = text(site, 'llms.txt');
  assert.match(llms, /- \[index\]\(https:\/\/docs\.example\.com\/gql\/queries\/index-1\.md\)/);
  assert.match(llms, /- \[Index\]\(https:\/\/docs\.example\.com\/gql\/types\/index-1\.md\)/);
  assert.match(text(site, 'gql/types/index-1.md'), /- \[`Query\.index`\]\(https:\/\/docs\.example\.com\/gql\/queries\/index-1\.md\) \(query\)/);
});

test('a warning in a large introspection result costs little: its line is found without parsing the file again', async () => {
  const description = 'A field with some words in its description, as real schemas have.';
  const types: unknown[] = [object('Query', [field('t0', named('T0', 'OBJECT'))]), named('String')];
  for (let i = 0; i < 1000; i++) types.push(object(`T${i}`, Array.from({ length: 20 }, (_, j) => field(`f${j}`, named('String'), { description }))));
  const good = introspection(types);
  const bad = introspection([...types, { kind: 'WEIRD', name: 'Odd' }]);
  const entry = [{ file: 'api/schema.json', folder: 'gql' }];
  const dirs = [await writeSite({ 'api/schema.json': good }, entry), await writeSite({ 'api/schema.json': bad }, entry)];
  const took: number[] = [];
  const sites: SiteBuild[] = [];
  for (const dir of dirs) {
    const started = performance.now();
    sites.push(await buildSite(dir, { renderer }));
    took.push(performance.now() - started);
  }
  assert.deepEqual(sites[0]?.warnings, []);
  assert.deepEqual(sites[1]?.warnings, [`api/schema.json:${lineWith(bad, '        "kind": "WEIRD",') - 1}: the type "Odd" is of the kind "WEIRD", which isn't a kind of named type, so it is left out.`]);
  // Parsing the file of 5 MB again, to find the line, made the build about forty times as long; scanning it, about three.
  assert.ok((took[1] ?? 0) < (took[0] ?? 0) * 10, `${Math.round(took[1] ?? 0)} ms with a warning, ${Math.round(took[0] ?? 0)} ms without`);

  // Where a key is given twice, the line is that of the value JSON.parse reads: the last.
  const twice = [
    '{"__schema": {"queryType": {"name": "Query"}, "types": [',
    '{"kind": "OBJECT", "name": "Query", "fields": [],',
    ' "fields": [',
    '  {"name": "ok", "args": [], "type": {"kind": "SCALAR", "name": "Int"}},',
    '  {"name": "bad name", "args": [], "type": {"kind": "SCALAR", "name": "Int"}}',
    ' ]},',
    '{"kind": "SCALAR", "name": "Int"}',
    ']}}',
  ].join('\n');
  const read = await build({ 'api/schema.json': twice }, entry);
  assert.deepEqual(read.warnings, ['api/schema.json:5: a field of Query is named "bad name", which isn\'t a GraphQL name, so it is left out of api/schema.json\'s pages.']);
});

// ---- Try it ------------------------------------------------------------------------------------------------

test("the panel's request reaches a GraphQL server, as JSON in a POST, with the headers filled in", async () => {
  const data = panelData(prose(fixture, 'reference/graphql/queries/book/index.html')) as GraphQlTryIt;
  const heard: { method?: string; url?: string; headers?: IncomingHttpHeaders; body?: unknown }[] = [];
  const server = createServer((request, response) => {
    let body = '';
    request.setEncoding('utf8');
    request.on('data', (chunk: string) => (body += chunk));
    request.on('end', () => {
      heard.push({ method: request.method, url: request.url, headers: request.headers, body: JSON.parse(body) });
      response.writeHead(200, { 'content-type': 'application/graphql-response+json', 'access-control-allow-origin': '*' });
      response.end(JSON.stringify({ data: { book: { title: 'The Left Hand of Darkness' } } }));
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  try {
    const { port } = server.address() as AddressInfo;
    const op = { ...data, url: `http://127.0.0.1:${port}/graphql` };
    const built = buildGraphQlRequest(op, { headers: [{ name: 'Authorization', value: 'Bearer abc' }, { name: 'X-Empty', value: '  ' }] });
    assert.ok('url' in built, 'problem' in built ? built.problem : '');
    assert.equal(built.display, `http://127.0.0.1:${port}/graphql`);
    assert.equal(built.init.credentials, 'omit');
    assert.equal(built.init.redirect, 'manual');
    const answer = await fetch(built.url, built.init);
    assert.deepEqual(await answer.json(), { data: { book: { title: 'The Left Hand of Darkness' } } });
    const [got] = heard;
    assert.equal(got?.method, 'POST');
    assert.equal(got?.url, '/graphql');
    assert.equal(got?.headers?.['content-type'], 'application/json');
    assert.equal(got?.headers?.accept, 'application/graphql-response+json, application/json');
    assert.equal(got?.headers?.authorization, 'Bearer abc');
    assert.equal(got?.headers?.['x-empty'], undefined);
    assert.equal(got?.headers?.cookie, undefined);
    assert.deepEqual(got?.body, { query: data.query, variables: { id: '1' } });

    // What the reader types is sent instead; a query without variables sends none.
    const typed = buildGraphQlRequest(op, { query: '{ me { name } }', queryVariables: '' });
    assert.ok('url' in typed);
    await fetch(typed.url, typed.init);
    assert.deepEqual(heard[1]?.body, { query: '{ me { name } }' });
  } finally {
    await new Promise((done) => server.close(done));
  }

  // What can't be sent says why.
  const problem = (values: object, op: GraphQlTryIt = data) => {
    const built = buildGraphQlRequest(op, values);
    return 'problem' in built ? built.problem : undefined;
  };
  assert.equal(problem({ query: '  ' }), 'Write a query to send.');
  assert.match(problem({ queryVariables: '{ id: 1 }' }) ?? '', /^The variables aren't valid JSON: /);
  assert.equal(problem({ queryVariables: '[1]' }), 'Write the variables as a JSON object, such as {"id": "1"}.');
  assert.equal(problem({ headers: [{ name: 'Bad header', value: 'x' }] }), '“Bad header” isn\'t a header name a browser can send.');
  assert.match(problem({ server: -1, address: 'http://api.example.com/graphql' }) ?? '', /isn't https:\/\/, so the panel won't send to it/);
  assert.match(problem({ server: -1, address: '/graphql' }) ?? '', /isn't a full address/);
  const typed = buildGraphQlRequest(data, { server: -1, address: 'https://api.example.com/graphql?x=1' });
  assert.ok('url' in typed);
  assert.equal(typed.url, 'https://api.example.com/graphql?x=1');
});

test('the panel starts with no variables when they print past 20 KB, as it does with a query, and the page says they are cut short', async () => {
  // 200 required fields with long names print about 25 KB of variables.
  const big = { kind: 'INPUT_OBJECT', name: 'Big', description: null, inputFields: Array.from({ length: 200 }, (_, i) => input(`field_${'x'.repeat(100)}_${i}`, nonNull(named('String')))) };
  const types = [object('Query', [field('q', named('String'), { args: [input('in', nonNull(named('Big', 'INPUT_OBJECT')))] })]), named('String'), big];
  const site = await build({ 'api/schema.json': introspection(types) }, [{ file: 'api/schema.json', folder: 'gql', tryIt: 'https://api.example.com/graphql' }]);
  assert.deepEqual(site.warnings, []);
  const data = panelData(prose(site, 'gql/queries/q/index.html')) as GraphQlTryIt;
  assert.equal(data.variables, '');
  assert.equal(data.query, 'query Q($in: Big!) {\n  q(in: $in)\n}');
  assert.match(text(site, 'gql/queries/q.md'), /\*\*Variables\*\*\n\n```json\n\{\n {2}"in": \{\n[^]*\n…\n```\n[^]*Cut short: this value is too long to show in full\./);
});

test('the panel script keeps its promises for GraphQL too: no storage, no reading the address, nothing sent with cookies', async () => {
  const source = await readFile(new URL('../assets/try-it.js', import.meta.url), 'utf8');
  const code = source.replace(/\/\*[^]*?\*\/|\/\/.*$/gm, '');
  assert.match(code, /function buildGraphQlRequest[^]*credentials: 'omit', redirect: 'manual'/);
  assert.match(code, /function headerPart[^]*type: 'password'/);
});

// ---- Agents ------------------------------------------------------------------------------------------------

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

test('an agent lists, reads and searches the pages through MCP, and gets their Markdown', async () => {
  const handler = createDocsMcpHandler({ site: buildSource(fixture) });
  const pages = await callTool(handler, 'list_pages', {});
  assert.match(pages, /reference\/graphql\/queries\/book/);
  assert.match(pages, /reference\/graphql\/types\/searchresult/);
  const page = await callTool(handler, 'read_page', { url: 'reference/graphql/queries/books' });
  assert.match(page, /Query: `books\(genre: Genre, first: Int = 20, after: String\): \[Book!\]!`/);
  assert.match(page, /```graphql\nquery Books \{/);
  assert.match(await callTool(handler, 'search_docs', { query: 'shelved with fiction' }), /reference\/graphql\/types\/genre/);
  assert.match(await callTool(handler, 'search_docs', { query: 'Lends a book to a member' }), /reference\/graphql\/mutations\/borrow/);
  const llms = text(fixture, 'llms.txt');
  assert.match(llms, /\[borrow\]\(https:\/\/docs\.example\.com\/reference\/graphql\/mutations\/borrow\.md\): Lends a book to a member\./);
});

// ---- Versions ----------------------------------------------------------------------------------------------

test("plainnib version copies the entry's file, and each version's pages show its own file", async () => {
  const dir = await writeSite({}, [ENTRY], { versions: [{ name: '2.0' }] });
  const made = await makeVersion(dir, '1.0');
  assert.ok(made.changes.includes('Added a "graphql" entry for versions/1.0/api/schema.json, with its pages in versions/1.0/reference/graphql.'), made.changes.join('\n'));
  // The current docs change; the copy keeps what it had.
  const current = join(dir, 'api', 'schema.json');
  await writeFile(current, (await readFile(current, 'utf8')).replace('"A book by its ID."', '"A book, found by its ID."'));
  const site = await buildSite(dir, { renderer });
  assert.deepEqual(site.warnings, []);
  assert.deepEqual(
    site.pages.filter((page) => page.path.endsWith('queries/book')).map((page) => `${page.version} ${page.path}`),
    ['2.0 reference/graphql/queries/book', '1.0 1.0/reference/graphql/queries/book'],
  );
  assert.match(text(site, 'reference/graphql/queries/book.md'), /> A book, found by its ID\./);
  assert.match(text(site, '1.0/reference/graphql/queries/book.md'), /> A book by its ID\./);
  assert.match(prose(site, '1.0/reference/graphql/queries/book/index.html'), /href="\/1\.0\/reference\/graphql\/types\/book\/"/);
});
