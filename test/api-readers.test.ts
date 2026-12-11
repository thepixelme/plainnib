// The parts every API reader shares: the settings' shape, pages made in memory from a file (in
// the entry's folder, in the sidebar, search, `pages.json`, the Markdown copies and MCP), the `$ref`
// reader's warnings, versions, and `plainnib version`. A stand-in reader of a tiny format, written
// here, plugs into them as AsyncAPI's and GraphQL's readers do.

import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { descriptionBlocks, plainLine } from '../src/api/blocks.ts';
import { ApiFiles, readApiFile } from '../src/api/files.ts';
import { overviewBlocks } from '../src/api/overview.ts';
import type { ApiReader, ReaderPage } from '../src/api/reader.ts';
import { API_READERS } from '../src/api/readers.ts';
import { listAt, RefReader, topOf, words, type Found } from '../src/api/refs.ts';
import { apiSchemaView } from '../src/api/schema.ts';
import { sampleValue } from '../src/api/values.ts';
import { buildSite, type PagesFile, type SiteBuild } from '../src/build.ts';
import { loadConfig } from '../src/config.ts';
import { sameFolder } from '../src/content/load.ts';
import { makeVersion } from '../src/content/make-version.ts';
import { printed } from '../src/limits.ts';
import { madeHeading } from '../src/markdown/expand.ts';
import { text as textNode } from '../src/markdown/nodes.ts';
import { MarkdownRenderer } from '../src/markdown/render.ts';
import { createDocsMcpHandler, type DocsMcpHandler } from '../src/mcp/http.ts';
import { buildSource } from '../src/mcp/source.ts';
import { DataFiles } from '../src/schema/files.ts';
import { isObject, type SchemaSource } from '../src/schema/resolve.ts';
import { createSlugger } from '../src/util.ts';

// ---- The stand-in reader ---------------------------------------------------------------------------

/**
 * The stand-in format: YAML with `standin: 1`, a `title`, `summary`, `version`, `servers`, and
 * `items`, each a `$ref` or an object with a `name`, an optional `group` (a folder of its own), a
 * `description` and a `schema`. One page per item, and an overview page for the file.
 */
interface StandInFile {
  file: string;
  doc: Record<string, unknown>;
  source: SchemaSource;
  items: Found[];
}

function readStandIn(file: string, apis: ApiFiles): StandInFile {
  return apis.once('standin', file, () => {
    const data = readApiFile('stand-in', file, apis.files);
    if (!isObject(data.data) || data.data.standin !== 1) throw new Error(`The stand-in file ${data.file} isn't one: it needs "standin: 1" at the top.`);
    const source: SchemaSource = { file: data.file, document: data.data };
    const refs = new RefReader(apis.files, apis.warn);
    const items = listAt(data.data.items, topOf(source), 'items').flatMap(({ raw, here }) => refs.deref(raw, here) ?? []);
    return { file: data.file, doc: data.data, source, items };
  });
}

const standIn: ApiReader = {
  pages(entry, apis) {
    const read = readStandIn(entry.file, apis);
    const slug = createSlugger();
    const pages = read.items.map((item): ReaderPage => {
      const name = words(item.value.name) ?? 'Item';
      const group = words(item.value.group);
      const lead = plainLine(words(item.value.description));
      return {
        slug: group ? `${slug(group)}/${slug(name)}` : slug(name),
        title: name,
        description: lead ?? '',
        what: `the stand-in page for "${name}"`,
        blocks: (context) => {
          const schema = { schema: item.value.schema, source: item.source, pointer: `${item.pointer}/schema` };
          return [
            ...(lead === undefined ? descriptionBlocks(words(item.value.description), context, read.file) : []),
            madeHeading(2, [textNode('Shape')], context),
            apiSchemaView(schema, apis.files, context),
            madeHeading(2, [textNode('Sample')], context),
            { type: 'code', lang: 'json', value: printed(sampleValue(schema, apis.files)) },
          ];
        },
      };
    });
    const groups = new Set(read.items.map((item) => words(item.value.group)).filter((group) => group !== undefined));
    const lead = plainLine(words(read.doc.summary));
    return {
      from: read.file,
      pages,
      folders: Object.fromEntries([...groups].map((group) => [createSlugger()(group), `${group} items`])),
      overview: {
        title: words(read.doc.title) ?? 'Stand-in',
        description: lead ?? '',
        what: 'the stand-in overview page',
        blocks: (context, links) =>
          overviewBlocks(
            {
              file: read.file,
              version: words(read.doc.version),
              format: 'Stand-in 1',
              servers: Array.isArray(read.doc.servers) ? read.doc.servers.filter(isObject).map((server) => ({ url: String(server.url), variables: [] })) : [],
              pagesTitle: 'Items',
              groups: [{ items: pages.map((page) => ({ title: page.title, slug: page.slug })) }],
            },
            links,
            context,
          ),
      },
    };
  },
};

// ---- Sites -------------------------------------------------------------------------------------------

let scratch: string;
// One renderer for every build, so code highlighting starts once.
const renderer = new MarkdownRenderer();
const earlier = { asyncapi: API_READERS.asyncapi, graphql: API_READERS.graphql };

before(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'plainnib-api-readers-'));
  // The stand-in takes the place of the asyncapi and graphql settings' readers in this file.
  API_READERS.asyncapi = standIn;
  API_READERS.graphql = standIn;
});
after(async () => {
  Object.assign(API_READERS, earlier);
  await renderer.dispose();
  await rm(scratch, { recursive: true, force: true });
});

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;
const lines = (...text: string[]) => `${text.join('\n')}\n`;

/** The weather file: three items in an order that isn't the alphabet's, one in a group, then two broken ones. */
const WEATHER = lines(
  'standin: 1',
  'title: Weather API',
  'summary: Forecasts for any place.',
  'version: 2.0.0',
  'servers:',
  '  - url: https://weather.example/{region}',
  'items:',
  '  - name: Today',
  '    description: The forecast for today.',
  "    schema: { $ref: '#/schemas/Forecast' }",
  '  - name: Week',
  '    description: Seven days, *day by day*.',
  "    schema: { $ref: 'shared.yaml#/Forecast' }",
  "  - $ref: '#/extra/alerts'",
  '  - name: Radar',
  '    group: Maps',
  '    schema: { type: string, format: uri }',
  "  - $ref: '../../outside.yaml#/item'",
  "  - $ref: '#/loop/a'",
  'extra:',
  '  alerts:',
  '    name: Alerts',
  '    description: Storms and floods.',
  '    schema: { type: array, items: { type: string } }',
  'loop:',
  "  a: { $ref: '#/loop/b' }",
  "  b: { $ref: '#/loop/a' }",
  'schemas:',
  '  Forecast:',
  '    type: object',
  '    properties:',
  '      high: { type: number, example: 21 }',
  '      low: { type: number }',
);
const SHARED = lines('Forecast:', '  type: object', '  properties:', '    days: { type: integer, minimum: 1 }');
/** What the weather file's broken `$ref`s warn, naming the file and line. */
const BROKEN = [
  'api/weather.yaml:18: the $ref "../../outside.yaml#/item" points outside the content folder.',
  'api/weather.yaml:19: the $ref "#/loop/a" leads back to itself.',
];
const ENTRY = { file: 'api/weather.yaml', folder: 'weather' };

/** Writes a content folder, inside a folder of its own so `..` has somewhere to go. */
async function writeSite(files: Record<string, string>, settings: Record<string, unknown> = { asyncapi: [ENTRY] }): Promise<string> {
  const outer = await mkdtemp(join(scratch, 'outer-'));
  const dir = join(outer, 'content');
  const all = {
    'plainnib.json': json({ title: 'Weather docs', url: 'https://docs.example.com/', ...settings }),
    'index.md': '# Home\n',
    'api/weather.yaml': WEATHER,
    'api/shared.yaml': SHARED,
    ...files,
  };
  for (const [path, data] of Object.entries(all)) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), data);
  }
  await writeFile(join(outer, 'outside.yaml'), 'item: { name: Secret }\n');
  return dir;
}

async function build(files: Record<string, string> = {}, settings?: Record<string, unknown>): Promise<SiteBuild> {
  return buildSite(await writeSite(files, settings), { renderer });
}

const text = (site: SiteBuild, path: string) => {
  const data = site.files.get(path)?.data;
  assert.ok(data !== undefined, `the build has ${path}`);
  return typeof data === 'string' ? data : Buffer.from(data).toString('utf8');
};
const sidebar = (site: SiteBuild, path = 'index.html') => /<aside class="sidebar"[^]*?<\/aside>/.exec(text(site, path))?.[0] ?? '';
const hrefs = (html: string) => [...html.matchAll(/<a [^>]*href="([^"]*)"/g)].map((match) => match[1] ?? '');
const prose = (site: SiteBuild, path: string) => /<div class="prose">([^]*?)<\/div>\n<\/article>/.exec(text(site, path))?.[1] ?? '';
const sections = (site: SiteBuild) =>
  Object.values((JSON.parse(text(site, '_plainnib/search.json')) as { index: { storedFields: Record<string, { path: string; anchor: string; heading: string }> } }).index.storedFields);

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

// ---- The settings ------------------------------------------------------------------------------------

test('the asyncapi and graphql settings are read like openapi, each with its own keys', async () => {
  const configOf = async (settings: Record<string, unknown>) => {
    const dir = await mkdtemp(join(scratch, 'config-'));
    await writeFile(join(dir, 'plainnib.json'), json(settings));
    return loadConfig(dir);
  };
  const none = await configOf({});
  assert.deepEqual([none.asyncapi, none.graphql], [[], []]);
  assert.deepEqual((await configOf({ asyncapi: [{ file: './api/events.yaml', folder: 'reference\\events/' }, { file: 'b.yaml', folder: 'b', per: 'tag' }] })).asyncapi, [
    { file: 'api/events.yaml', folder: 'reference/events', per: 'operation' },
    { file: 'b.yaml', folder: 'b', per: 'tag' },
  ]);
  assert.deepEqual(
    (await configOf({ graphql: [{ file: 'api/schema.graphql', folder: 'gql', examples: './api/examples.graphql', types: true, tryIt: 'https://api.example.com/graphql' }, { file: 'a.json', folder: 'a', tryIt: 'http://localhost:4181/graphql' }] })).graphql,
    [
      { file: 'api/schema.graphql', folder: 'gql', types: true, examples: 'api/examples.graphql', tryIt: 'https://api.example.com/graphql' },
      { file: 'a.json', folder: 'a', types: false, tryIt: 'http://localhost:4181/graphql' },
    ],
  );

  const refused: [Record<string, unknown>, RegExp][] = [
    [{ asyncapi: {} }, /"asyncapi" must be a list, such as \[\{"file": "api\/events\.yaml", "folder": "reference\/events"\}\]/],
    [{ asyncapi: [{ file: 'a.yaml' }] }, /"asyncapi\[0\]" needs "folder", such as "reference\/events"/],
    [{ asyncapi: [{ file: '../a.yaml', folder: 'x' }] }, /"asyncapi\[0\]"\."file" must be a path inside the content folder/],
    [{ asyncapi: [{ file: 'a.yaml', folder: 'x', tryIt: false }] }, /"asyncapi\[0\]" has "tryIt", which isn't one of its settings: "file", "folder", "per"/],
    [{ asyncapi: [{ file: 'a.yaml', folder: 'x', per: 'channel' }] }, /"per" must be "operation" \(one page per operation\) or "tag" \(one page per tag\), not "channel"/],
    [{ graphql: [{ folder: 'x' }] }, /"graphql\[0\]" needs "file", such as "api\/schema\.graphql"/],
    [{ graphql: [{ file: 's.graphql', folder: 'x', per: 'tag' }] }, /"graphql\[0\]" has "per", which isn't one of its settings: "file", "folder", "examples", "types", "tryIt"/],
    [{ graphql: [{ file: 's.graphql', folder: 'x', examples: '/etc/e.graphql' }] }, /"graphql\[0\]"\."examples" must be a path inside the content folder/],
    [{ graphql: [{ file: 's.graphql', folder: 'x', types: 'yes' }] }, /"graphql\[0\]"\."types" must be true or false/],
    [{ graphql: [{ file: 's.graphql', folder: 'x', tryIt: true }] }, /"graphql\[0\]"\."tryIt" must be the full https:\/\/ address/],
    [{ graphql: [{ file: 's.graphql', folder: 'x', tryIt: 'http://api.example.com/graphql' }] }, /"tryIt" must be the full https:\/\/ address .*, not "http:\/\/api\.example\.com\/graphql"/],
    [{ graphql: [{ file: 's.graphql', folder: 'x', tryIt: 'javascript:alert(1)' }] }, /"tryIt" must be the full https:\/\/ address/],
    [{ graphql: [{ file: 's.graphql', folder: 'x', tryIt: 'https://me:secret@api.example.com/' }] }, /"tryIt" has a user name or password in it/],
  ];
  for (const [settings, message] of refused) {
    await assert.rejects(configOf(settings), message, JSON.stringify(settings));
  }
});

test("a setting whose reader isn't built yet stops the build, saying so", async () => {
  const site = await writeSite({}, { graphql: [{ file: 'api/schema.graphql', folder: 'gql' }] });
  delete API_READERS.graphql;
  try {
    await assert.rejects(
      buildSite(site, { renderer }),
      /^Error: plainnib\.json: "graphql" makes pages from GraphQL files, which plainnib can't do yet\. Take "graphql" out of plainnib\.json for now\.$/,
    );
  } finally {
    API_READERS.graphql = standIn;
  }
});

// ---- Pages made from the file --------------------------------------------------------------------------

test("a reader's pages are in the entry's folder, the sidebar in its order, search, llms.txt and pages.json, each with a Markdown copy", async () => {
  const site = await build({ 'guide.md': '# Guide\n\nSee [today](weather/today.md#shape) and [the radar](/weather/maps/radar.md).\n' });
  assert.deepEqual(site.warnings, BROKEN);
  const made = ['weather', 'weather/today', 'weather/week', 'weather/alerts', 'weather/maps/radar'];
  const pages = (JSON.parse(text(site, '_plainnib/pages.json')) as PagesFile).pages;
  assert.deepEqual(pages.map((page) => page.path).filter((path) => path.startsWith('weather')), made);
  for (const path of made) assert.ok(site.files.has(`${path}/index.html`) && site.files.has(`${path}.md`), `${path} has its page and Markdown copy`);
  const today = pages.find((page) => page.path === 'weather/today');
  assert.deepEqual([today?.title, today?.description], ['Today', 'The forecast for today.']);
  assert.equal(pages.find((page) => page.path === 'weather/week')?.description, '', 'a description that is more than plain text is shown in the page instead');
  assert.equal(pages.find((page) => page.path === 'weather')?.title, 'Weather API');
  assert.match(text(site, 'llms.txt'), /- \[Today\]\(https:\/\/docs\.example\.com\/weather\/today\.md\): The forecast for today\./);

  // In the file's order, after the folder's own page; a group is a folder, with the title the reader gives it.
  const nav = sidebar(site);
  const order = hrefs(nav).filter((href) => href.startsWith('/weather/'));
  assert.deepEqual(order, ['/weather/', '/weather/today/', '/weather/week/', '/weather/alerts/', '/weather/maps/radar/']);
  assert.match(nav, /Maps items/);

  // Links to the made pages are checked like any other, and resolved.
  assert.deepEqual(hrefs(prose(site, 'guide/index.html')), ['/weather/today/#shape', '/weather/maps/radar/']);

  // Each heading the reader makes is a search section of its own, and what comes before the first one is the page's opening section.
  const found = (path: string) => sections(site).filter((section) => section.path === path).map((section) => `${section.anchor}|${section.heading}`);
  assert.deepEqual(found('weather/today'), ['shape|Shape', 'sample|Sample']);
  assert.deepEqual(found('weather/week'), ['|', 'shape|Shape', 'sample|Sample']);

  // The Markdown copy holds the same content: the lead, the schema view, the sample.
  const copy = text(site, 'weather/today.md');
  assert.match(copy, /^# Today\n\n> The forecast for today\.\n/);
  assert.match(copy, /## Shape\n/);
  assert.match(copy, /`high`/);
  assert.match(copy, /## Sample\n\n```json\n\{\n {2}"high": 21,\n {2}"low": 0\n\}\n```/);
  // A description that isn't one plain line is Markdown in the page, read as untrusted.
  assert.match(text(site, 'weather/week.md'), /Seven days, \*day by day\*\./);
  // A schema in another file, reached by a `$ref`, is followed.
  assert.match(text(site, 'weather/week.md'), /`days`/);

  // The overview: version, format, servers, and a link to every page.
  const overview = text(site, 'weather.md');
  assert.match(overview, /^# Weather API\n\n> Forecasts for any place\.\n\nVersion `2\.0\.0` · Stand-in 1\n\n## Servers\n\n- `https:\/\/weather\.example\/\{region\}`\n\n## Items\n/);
  assert.match(overview, /- \[Radar\]\(https:\/\/docs\.example\.com\/weather\/maps\/radar\.md\)/);
});

test("a _meta.json in the entry's folder orders and labels its pages; written pages there come after", async () => {
  const site = await build({
    'weather/_meta.json': json({ title: 'Forecasts', pages: ['week', '...'] }),
    'weather/about.md': '# About the data\n',
  });
  const nav = sidebar(site);
  assert.match(nav, /Forecasts/);
  assert.deepEqual(
    hrefs(nav).filter((href) => href.startsWith('/weather/')),
    ['/weather/', '/weather/week/', '/weather/about/', '/weather/alerts/', '/weather/maps/radar/', '/weather/today/'],
  );

  // Without one, the reader's order, then pages written there.
  const plain = await build({ 'weather/about.md': '# About the data\n' });
  assert.deepEqual(
    hrefs(sidebar(plain)).filter((href) => href.startsWith('/weather/')),
    ['/weather/', '/weather/today/', '/weather/week/', '/weather/alerts/', '/weather/maps/radar/', '/weather/about/'],
  );
  // An index.md written in the folder takes the overview's place.
  const written = await build({ 'weather/index.md': '# Our weather\n' });
  assert.equal(written.pages.find((page) => page.path === 'weather')?.title, 'Our weather');
});

test('the MCP server lists, reads and searches the pages a reader makes', async () => {
  const site = await build();
  const handler = createDocsMcpHandler({ site: buildSource(site) });
  try {
    assert.match(await callTool(handler, 'list_pages', {}), /weather\/maps\/radar/);
    const page = await callTool(handler, 'read_page', { url: 'weather/today' });
    assert.match(page, /# Today/);
    assert.match(page, /## Sample/);
    assert.match(await callTool(handler, 'search_docs', { query: 'seven days' }), /weather\/week/);
  } finally {
    await handler.close?.();
  }
});

test("problems in the file warn or stop the build, naming the file", async () => {
  // A broken `$ref` warns with its file and line, and leaves out what it stands for (see the BROKEN warnings above).
  await assert.rejects(build({}, { asyncapi: [{ file: 'api/missing.yaml', folder: 'x' }] }), /^Error: The stand-in file api\/missing\.yaml isn't there\.$/);
  await assert.rejects(build({ 'api/bad.yaml': 'title: Not one\n' }, { asyncapi: [{ file: 'api/bad.yaml', folder: 'x' }] }), /The stand-in file api\/bad\.yaml isn't one/);
  // Two settings' pages at one address name both entries.
  const openapi = lines('openapi: 3.1.0', 'info: { title: Shop, version: "1" }', 'paths: {}');
  await assert.rejects(
    build({ 'api/shop.yaml': openapi }, { openapi: [{ file: 'api/shop.yaml', folder: 'weather' }], asyncapi: [ENTRY] }),
    /the API overview page \(made from api\/shop\.yaml\) and the stand-in overview page \(made from api\/weather\.yaml\) would both be the page at \/weather\. Give the openapi entry and the asyncapi entry folders of their own\./,
  );
  await assert.rejects(
    build({ 'weather/today.md': '# Today by hand\n' }),
    /weather\/today\.md and the stand-in page for "Today" \(made from api\/weather\.yaml\) would both be the page at \/weather\/today\. Rename or move the file, or put the API pages in another folder with "folder" in the asyncapi setting\./,
  );
  // Two entries of one setting at one address are told to take a folder each.
  await assert.rejects(
    build({}, { asyncapi: [ENTRY, ENTRY] }),
    /the stand-in overview page \(made from api\/weather\.yaml\) and the stand-in overview page \(made from api\/weather\.yaml\) would both be the page at \/weather\. Give each asyncapi entry a folder of its own, or rename one of the two\./,
  );
});

test('two pages of one entry at one address name what to rename in the file, not a folder for each entry', async () => {
  const clash = (...items: string[]) => build({ 'api/clash.yaml': lines('standin: 1', 'items:', ...items) }, { asyncapi: [{ file: 'api/clash.yaml', folder: 'clash' }] });
  // An item whose page would be the folder's own, the overview's.
  await assert.rejects(clash('  - name: Index'), {
    message: 'the stand-in overview page and the stand-in page for "Index" would both be the page at /clash. Both are made from api/clash.yaml: rename "Index" there.',
  });
  // Two items whose names make addresses a Mac or Windows takes for one: é written as one letter, and as e and an accent.
  const [one, two] = ['Caf\u00e9', 'Cafe\u0301'];
  await assert.rejects(clash(`  - name: ${one}`, `  - name: ${two}`), {
    message:
      `the stand-in page for "${one}" and the stand-in page for "${two}" would be the pages at /clash/caf\u00e9 and /clash/cafe\u0301, ${sameFolder}. ` +
      `Both are made from api/clash.yaml: rename "${one}" or "${two}" there.`,
  });
});

test('HTML in descriptions gives one warning for each file, at the first, from any reader, without code of its own', async () => {
  const site = await build({ 'api/weather.yaml': WEATHER.replace('Seven days, *day by day*.', 'Seven days, <b>day by day</b>.') });
  assert.deepEqual(site.warnings, [...BROKEN, 'api/weather.yaml:12: a description has HTML in it, which pages show as text. Write Markdown instead.']);
  assert.match(prose(site, 'weather/week/index.html'), /Seven days, &#x3C;b>day by day&#x3C;\/b>\./);

  // In a file that isn't JSON or YAML, such as a schema in GraphQL's own language, the line is found by the start of the description.
  const dir = await writeSite({
    'api/schema.graphql': lines('type Query { book: Book }', '"""', 'A <b>book</b>.', '"""', 'type Book {', '  "The <i>title</i>"', '  title: String', '}'),
    'api/tools.json': json({ tools: [] }),
  });
  const warnings: string[] = [];
  const apis = new ApiFiles(new DataFiles(dir), (message) => warnings.push(message));
  apis.once('test', 'api/schema.graphql', () => true);
  apis.noteDescription('api/schema.graphql', 'The <i>title</i>');
  apis.noteDescription('api/schema.graphql', 'A <b>book</b>.');
  apis.noteDescription('api/schema.graphql', 'A <b>book</b>.');
  // No HTML: in code, and a lone <.
  apis.noteDescription('api/schema.graphql', 'Write `<b>` for bold; a < b.');
  // A file read without `once` isn't an API file, such as the tools file `<McpTools>` reads.
  apis.noteDescription('api/tools.json', 'Not <b>an API file</b>.');
  apis.warnHtml();
  assert.deepEqual(warnings, ['api/schema.graphql:3: 2 descriptions have HTML in them, which pages show as text. Write Markdown instead.']);
});

// ---- Versions ----------------------------------------------------------------------------------------------

test("an entry makes its pages in the version its file is in, and plainnib version copies it with the files it names", async () => {
  const versions = [{ name: '2.0' }, { name: '1.x' }];
  const old = { 'versions/1.x/index.md': '# Old\n', 'versions/1.x/api/weather.yaml': WEATHER, 'versions/1.x/api/shared.yaml': SHARED };
  const site = await build(old, { versions, asyncapi: [ENTRY, { file: 'versions/1.x/api/weather.yaml', folder: 'versions/1.x/weather' }] });
  assert.deepEqual(
    site.pages.filter((page) => page.path.includes('weather/today')).map((page) => `${page.version} ${page.path}`),
    ['2.0 weather/today', '1.x 1.x/weather/today'],
  );
  assert.match(prose(site, '1.x/weather/index.html'), /href="\/1\.x\/weather\/maps\/radar\/"/);
  await assert.rejects(
    build(old, { versions, asyncapi: [{ file: 'versions/1.x/api/weather.yaml', folder: 'weather' }] }),
    /"asyncapi" entry for versions\/1\.x\/api\/weather\.yaml makes its pages in weather, but its file is in versions\/1\.x\/, the version "1\.x"\. An AsyncAPI file's pages are made in its own version, so write a folder there, such as "versions\/1\.x\/reference\/events"\./,
  );

  // `plainnib version` copies each API entry whose file it copied, pointing it, and the other files it names, at the copies.
  const graphql = { file: 'api/weather.yaml', folder: 'gql', examples: 'api/shared.yaml' };
  const dir = await writeSite({}, { asyncapi: [ENTRY], graphql: [graphql] });
  const made = await makeVersion(dir, '2.0');
  assert.deepEqual(made.changes.slice(1), [
    'Added an "asyncapi" entry for versions/2.0/api/weather.yaml, with its pages in versions/2.0/weather.',
    'Added a "graphql" entry for versions/2.0/api/weather.yaml, with its pages in versions/2.0/gql.',
  ]);
  const settings = JSON.parse(await readFile(join(dir, 'plainnib.json'), 'utf8')) as Record<string, unknown>;
  assert.deepEqual(settings.asyncapi, [ENTRY, { file: 'versions/2.0/api/weather.yaml', folder: 'versions/2.0/weather' }]);
  assert.deepEqual(settings.graphql, [graphql, { file: 'versions/2.0/api/weather.yaml', folder: 'versions/2.0/gql', examples: 'versions/2.0/api/shared.yaml' }]);
  const copied = await buildSite(dir, { renderer });
  assert.deepEqual(copied.pages.filter((page) => page.path.endsWith('weather/today')).map((page) => `${page.version} ${page.path}`), [
    'latest weather/today',
    '2.0 2.0/weather/today',
  ]);

  // An entry of the current docs whose folder is in a version stops the command, as it would stop the build.
  const wrong = await writeSite(old, { versions, asyncapi: [{ file: 'api/weather.yaml', folder: 'versions/1.x/weather' }] });
  await assert.rejects(makeVersion(wrong, '3.0'), /but its file is in the current docs, outside the versions' folders/);
});
