import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { after, before, test } from 'node:test';
import { promisify } from 'node:util';
import { apiSiteFiles } from '../src/api/site.ts';
import { buildSite, type SiteBuild } from '../src/build.ts';
import { loadConfig } from '../src/config.ts';
import { createDocsMcpHandler, type DocsMcpHandler } from '../src/mcp/http.ts';
import { buildSource, openSource } from '../src/mcp/source.ts';
import { startDev } from '../src/server/dev.ts';
import { liveReload } from './dev-reload.ts';

/*
 * Sites made from API files alone, as `plainnib build api/openapi.yaml` makes them. The API files
 * are the fixtures' own, read from where they are; each test writes them into a folder of its own,
 * beside files that must never reach the site.
 */

const FIXTURES = new URL('./fixtures/', import.meta.url).pathname;
const CLI = new URL('../src/cli/main.ts', import.meta.url).pathname;
const run = promisify(execFile);

let scratch: string;
before(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'plainnib-api-sites-'));
});
after(() => rm(scratch, { recursive: true, force: true }));

const fixture = (path: string) => readFile(join(FIXTURES, path), 'utf8');
const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

/** The shop's known problems, which every build of it warns about. */
const SHOP_KNOWN = [/signs in with "missing"/, /2 descriptions have HTML in them/];
const warningsBut = (site: SiteBuild) => site.warnings.filter((warning) => !SHOP_KNOWN.some((known) => known.test(warning)));

/** Files beside the API files that a site made from them must never read or copy. */
const DECOYS: Record<string, string> = {
  'api/notes.md': '# Private notes\n',
  'api/.env': 'SECRET=do-not-copy\n',
  'api/logo.png': 'not really a picture',
  'api/_components/Box.mdx': 'export const Box = () => null;\n',
  'api/public/robots.txt': 'User-agent: *\n',
  'index.md': '# A page beside the API folder\n',
  'secret.yaml': 'x:\n  name: secret\n  in: query\n',
};

/**
 * Writes a project folder: the shop's OpenAPI files in `api/`, the greenhouse's AsyncAPI files in
 * `events/`, the library's GraphQL introspection result in `api/library.json`, the decoys, and any
 * other files given. Returns the project folder.
 */
async function project(files: Record<string, string> = {}): Promise<string> {
  const dir = await mkdtemp(join(scratch, 'project-'));
  const all: Record<string, string> = {
    'api/shop.yaml': await fixture('openapi/shop.yaml'),
    'api/common.yaml': await fixture('openapi/common.yaml'),
    'events/greenhouse.yaml': await fixture('asyncapi/api/greenhouse.yaml'),
    'events/common.yaml': await fixture('asyncapi/api/common.yaml'),
    'api/library.json': await fixture('graphql/api/schema.json'),
    ...DECOYS,
    ...files,
  };
  for (const [path, data] of Object.entries(all)) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), data);
  }
  return dir;
}

/** Builds a site in memory from API files, given relative to the project folder. */
function build(dir: string, files: string[], title?: string): Promise<SiteBuild> {
  const api = apiSiteFiles(
    files.map((file) => join(dir, file)),
    title,
  );
  return buildSite(api.root, { api });
}

const text = (site: SiteBuild, path: string) => {
  const data = site.files.get(path)?.data;
  assert.ok(data !== undefined, `the build has ${path}`);
  return String(data);
};
const sidebar = (site: SiteBuild, path = 'index.html') => /<aside class="sidebar"[^]*?<\/aside>/.exec(text(site, path))?.[0] ?? '';
const prose = (site: SiteBuild, path: string) => /<div class="prose">([^]*?)<\/div>\n<\/article>/.exec(text(site, path))?.[1] ?? '';
const links = (html: string) => [...html.matchAll(/<a [^>]*href="([^"]*)"/g)].map((match) => match[1]);
const pagesJson = (site: SiteBuild) => JSON.parse(text(site, '_plainnib/pages.json')) as { title: string; description: string; url: string | null; pages: { path: string; title: string }[] };
const searched = (site: SiteBuild) =>
  Object.values((JSON.parse(text(site, '_plainnib/search.json')) as { index: { storedFields: Record<string, { path: string; heading: string }> } }).index.storedFields);

/** Every file under a folder, relative to it, with `/` separators. */
async function filesUnder(folder: string): Promise<string[]> {
  const entries = await readdir(folder, { recursive: true, withFileTypes: true });
  return entries.filter((entry) => entry.isFile()).map((entry) => relative(folder, join(entry.parentPath, entry.name)).split('\\').join('/'));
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

test('one OpenAPI file makes a site of its pages: the overview is the home page, and its pages follow', async () => {
  const dir = await project();
  const site = await build(dir, ['api/shop.yaml']);
  assert.deepEqual(warningsBut(site), []);
  const info = pagesJson(site);
  assert.equal(info.title, 'Shop API');
  assert.equal(info.description, 'Orders and payments.');
  assert.deepEqual(
    info.pages.map((page) => page.path),
    ['', 'orders', 'payments', 'other'],
  );
  // The home page is the API's overview, first in the sidebar, with its operations listed.
  assert.match(sidebar(site), /^<aside class="sidebar" id="sidebar"><nav aria-label="Pages"><ul><li><a href="\/" aria-current="page">Shop API<\/a><\/li><li><a href="\/orders\/">Orders<\/a><\/li>/);
  const home = prose(site, 'index.html');
  assert.match(home, /Version <code>2\.1\.0<\/code>/);
  assert.ok(links(home).includes('/orders/#getorder'));
  // "Try it" works as on any OpenAPI page.
  assert.match(text(site, 'orders/index.html'), /<section class="try-it" hidden aria-label="Try it" data-curl="getorder\.curl">/);
  assert.ok(site.files.has('_plainnib/try-it.js'));
  // Search, the llms files and the Markdown copies work as on any site.
  assert.ok(searched(site).some((section) => section.path === 'orders' && section.heading === 'Get an order'));
  assert.match(text(site, 'llms.txt'), /^# Shop API\n\n> Orders and payments\.\n\n## Docs\n\n- \[Shop API\]\(\/index\.md\): Orders and payments\.\n- \[Orders\]\(\/orders\.md\)/);
  assert.match(text(site, 'orders.md'), /^# Orders\n/);
  assert.match(text(site, 'llms-full.txt'), /## Get an order/);
});

test('only the files named, and the files their $refs reach, are read; nothing else in their folder reaches the site', async () => {
  const dir = await project();
  const out = join(dir, '..', `${relative(scratch, dir)}-out`);
  const { stdout } = await run(process.execPath, [CLI, 'build', join(dir, 'api/shop.yaml'), '--out', out]);
  assert.match(stdout, /Built 4 pages/);
  const files = await filesUnder(out);
  const made = files.filter((file) => !file.startsWith('_plainnib/'));
  assert.deepEqual(made.sort(), ['.nojekyll', '404.html', 'index.html', 'index.md', 'llms-full.txt', 'llms.txt', 'orders.md', 'orders/index.html', 'other.md', 'other/index.html', 'payments.md', 'payments/index.html']);
  const all = (await Promise.all(files.map((file) => readFile(join(out, file), 'utf8')))).join('\n');
  for (const decoy of ['Private notes', 'do-not-copy', 'not really a picture', 'User-agent', 'beside the API folder', 'lending library']) {
    assert.ok(!all.includes(decoy), `nothing in the site comes from the other files: ${decoy}`);
  }
  await rm(out, { recursive: true, force: true });
});

test('a $ref that leaves the folder of the file named is refused, through .. or a link, naming the file and line', async () => {
  const leaky = [
    'openapi: 3.1.0',
    'info: { title: Leaky, version: 1.0.0 }',
    'paths:',
    '  /a:',
    '    get:',
    '      parameters:',
    "        - $ref: '../secret.yaml#/x'",
    "        - $ref: 'linked.yaml#/x'",
    "        - $ref: 'common.yaml#/components/parameters/Limit'",
    "      responses: { '200': { description: OK } }",
    '',
  ].join('\n');
  const dir = await project({ 'api/leaky.yaml': leaky });
  await symlink(join(dir, 'secret.yaml'), join(dir, 'api', 'linked.yaml'));
  const site = await build(dir, ['api/leaky.yaml']);
  const inside = site.warnings.filter((warning) => !/common\.yaml/.test(warning));
  assert.deepEqual(inside, [
    'leaky.yaml:7: the $ref "../secret.yaml#/x" points outside the folder that holds leaky.yaml, and a site made from API files reads nothing outside it.',
    'leaky.yaml:8: the $ref "linked.yaml#/x" points to linked.yaml, which is a link to a file outside the folder that holds leaky.yaml.',
  ]);
  assert.ok(!JSON.stringify([...site.files.values()].map((file) => String(file.data ?? ''))).includes('secret'), 'the secret file is never shown');
  // With several files, each $ref must stay in the folder of the file it starts from, not just under the folder they share.
  const two = await build(dir, ['api/leaky.yaml', 'events/greenhouse.yaml']);
  assert.ok(two.warnings.some((warning) => warning.startsWith('api/leaky.yaml:7: the $ref "../secret.yaml#/x" points outside the folder that holds api/leaky.yaml')));
  // --strict stops the build on them.
  await assert.rejects(run(process.execPath, [CLI, 'build', join(dir, 'api/leaky.yaml'), '--out', join(dir, 'out'), '--strict']), /points outside the folder that holds leaky\.yaml/);
});

test("each $ref stays inside the folder of the file named it started from, at every step, whatever else is named", async () => {
  const openapi = (title: string, refs: string[]) =>
    json({
      openapi: '3.1.0',
      info: { title, version: '1' },
      paths: Object.fromEntries(
        refs.map((ref, i) => [`/${title.toLowerCase()}/${i}`, { get: { tags: [title], responses: { 200: { description: 'OK', content: { 'application/json': { schema: { $ref: ref } } } } } } }]),
      ),
    });
  const schema = (description: string, ref?: string) => json({ type: 'object', description, ...(ref ? { properties: { more: { $ref: ref } } } : {}) });
  const dir = await project({
    // api/a.json reaches outside api/ straight away, and through a file of its own folder.
    'api/a.json': openapi('A', ['../other/secret.json', 'hop.json']),
    'api/hop.json': schema('HOP-IN-API', '../other/secret.json'),
    // top.json, beside api/, may read anything under the folder they share, through api/ too.
    'top.json': openapi('Top', ['api/shared.json']),
    'api/shared.json': schema('SHARED-IN-API', '../other/fine.json'),
    'other/secret.json': schema('SECRET-OUTSIDE-API'),
    'other/fine.json': schema('FINE-FOR-TOP'),
  });
  const site = await build(dir, ['api/a.json', 'top.json']);
  const all = [...site.files.values()].map((file) => String(file.data ?? '')).join('\n');
  assert.ok(!all.includes('SECRET-OUTSIDE-API'), 'the file outside api/ is never read for api/a.json');
  assert.ok(all.includes('HOP-IN-API') && all.includes('SHARED-IN-API') && all.includes('FINE-FOR-TOP'));
  const outside = 'the $ref "../other/secret.json" points outside the folder that holds api/a.json, and a site made from API files reads nothing outside it';
  // Each names the file and line, then what was refused, then where it was met.
  assert.deepEqual(warningsBut(site).map((warning) => warning.replace(/^([^:]*):\d+: ([^(]*) \([^]*$/, '$1: $2')), [
    `api/a.json: ${outside}`,
    `api/hop.json: ${outside}`,
  ]);
  // A file both reach is held to both folders.
  const shared = await project({
    'api/a.json': openapi('A', ['hop.json']),
    'api/hop.json': schema('HOP-IN-API', '../other/fine.json'),
    'top.json': openapi('Top', ['api/hop.json']),
    'other/fine.json': schema('FINE-FOR-TOP'),
  });
  const held = await build(shared, ['api/a.json', 'top.json']);
  assert.ok(![...held.files.values()].some((file) => String(file.data ?? '').includes('FINE-FOR-TOP')));
  assert.ok(held.warnings.some((warning) => warning.startsWith('api/hop.json:6: the $ref "../other/fine.json" points outside the folder that holds api/a.json')));
});

test('several files each get a folder and a tab of their own, and the home page lists them', async () => {
  const dir = await project();
  const site = await build(dir, ['api/shop.yaml', 'events/greenhouse.yaml', 'api/library.json']);
  assert.deepEqual(warningsBut(site), []);
  const info = pagesJson(site);
  // The site takes the first file's title; with several files, no one file's description is the site's.
  assert.equal(info.title, 'Shop API');
  assert.equal(info.description, '');
  for (const path of ['', 'shop', 'shop/orders', 'greenhouse', 'greenhouse/receivereadings', 'library', 'library/queries/book', 'library/types/book']) {
    assert.ok(info.pages.some((page) => page.path === path), `the site has ${path || 'its home page'}`);
  }
  const nav = sidebar(site);
  assert.match(nav, /<a class="tab-link" href="\/shop\/"><span class="tab-text">Shop API<\/span><\/a>/);
  assert.match(nav, /<a class="tab-link" href="\/greenhouse\/"><span class="tab-text">Greenhouse monitor<\/span><\/a>/);
  assert.match(nav, /<a class="tab-link" href="\/library\/"><span class="tab-text">GraphQL API<\/span><\/a>/);
  // Inside a tab, the sidebar lists that file's pages, its overview first.
  assert.match(sidebar(site, 'greenhouse/index.html'), /<a href="\/greenhouse\/" aria-current="page">Greenhouse monitor<\/a>/);
  const home = prose(site, 'index.html');
  assert.deepEqual(links(home), ['/shop/', '/greenhouse/', '/library/']);
  assert.match(home, /<a href="\/greenhouse\/">Greenhouse monitor<\/a> \(AsyncAPI\): Reads the sensors/);
  assert.match(home, /\(GraphQL\): A small lending library/);
  // Search and the MCP tools find each file's pages.
  const paths = new Set(searched(site).map((section) => section.path));
  for (const path of ['shop/orders', 'greenhouse/receivereadings', 'library/queries/book']) assert.ok(paths.has(path), `search has ${path}`);
  const handler = createDocsMcpHandler({ site: buildSource(site) });
  try {
    const list = await callTool(handler, 'list_pages', {});
    assert.match(list, /greenhouse\/sendalert/);
    assert.match(list, /library\/mutations\/borrow/);
    assert.match(await callTool(handler, 'read_page', { url: 'shop/orders' }), /## Get an order/);
    assert.match(await callTool(handler, 'search_docs', { query: 'vents', limit: 3 }), /greenhouse\//);
    assert.match(await callTool(handler, 'search_docs', { query: 'borrow', limit: 3 }), /library\//);
  } finally {
    await handler.close?.();
  }
});

test('files with the same name get folders of their own', async () => {
  const dir = await project({ 'v2/shop.yaml': await fixture('openapi/shop.yaml'), 'v2/common.yaml': await fixture('openapi/common.yaml') });
  const site = await build(dir, ['api/shop.yaml', 'v2/shop.yaml']);
  assert.deepEqual(links(prose(site, 'index.html')), ['/shop/', '/shop-1/']);
});

test('one AsyncAPI file, or one GraphQL introspection result, makes a site of its pages too', async () => {
  const dir = await project();
  const events = await build(dir, ['events/greenhouse.yaml']);
  assert.deepEqual(events.warnings, []);
  assert.equal(pagesJson(events).title, 'Greenhouse monitor');
  assert.match(prose(events, 'index.html'), /<a href="\/receivereadings\/"/);
  assert.ok(events.files.has('sendalert/index.html'));
  assert.ok(searched(events).some((section) => section.path === 'setvents'));

  const library = await build(dir, ['api/library.json']);
  assert.deepEqual(library.warnings, []);
  assert.equal(pagesJson(library).title, 'GraphQL API');
  // A whole site documents the schema's types too.
  assert.ok(library.files.has('queries/book/index.html'));
  assert.ok(library.files.has('types/book/index.html'));
  const handler = createDocsMcpHandler({ site: buildSource(library) });
  try {
    assert.match(await callTool(handler, 'read_page', { url: 'types/book' }), /^# Book\n/);
  } finally {
    await handler.close?.();
  }
});

test("a file's kind is told from what it holds, and a file of no kind stops the build, naming it and the three kinds", async () => {
  const dir = await project({ 'api/plain.yaml': 'name: not an API\n', 'api/old.json': json({ swagger: '2.0', info: { title: 'Old' } }) });
  await assert.rejects(
    build(dir, ['api/notes.md']),
    /^Error: notes\.md isn't an OpenAPI, AsyncAPI or GraphQL file\. plainnib makes a site from an OpenAPI or AsyncAPI file in JSON or YAML, which starts with "openapi" or "asyncapi", from a GraphQL schema in a \.graphql or \.gql file, or from a GraphQL introspection result in a \.json file, which holds "__schema"\.$/,
  );
  await assert.rejects(build(dir, ['api/plain.yaml']), /^Error: plain\.yaml isn't an OpenAPI, AsyncAPI or GraphQL file/);
  // A Swagger file is an OpenAPI file, and the OpenAPI reader says what to do with it.
  await assert.rejects(build(dir, ['api/old.json']), /Swagger|OpenAPI 2/);
  // A schema in GraphQL's own language is told by its name, and read with the graphql package.
  await writeFile(join(dir, 'api/schema.graphql'), 'type Query { a: Int }\n');
  // Without the package, the message names the file and how to install it, not a settings entry: the file was named on the command line.
  await assert.rejects(build(dir, ['api/schema.graphql']), (error: Error) => {
    assert.match(error.message, /^Reading GraphQL files needs the package graphql [^]*, because schema\.graphql is a schema in GraphQL's own language, but it isn't installed: /);
    assert.match(error.message, /npm i -D graphql@/);
    assert.doesNotMatch(error.message, /entry|plainnib\.json/);
    return true;
  });
});

test("the settings file beside the first file is read, but not its API entries or settings that read other files", async () => {
  const settings = {
    title: 'Shop reference',
    url: 'https://api.example.com/',
    theme: { accent: { light: '#0b5cad', dark: '#7fb2ec' } },
    logo: 'logo.png',
    styles: ['site.css'],
    openapi: [{ file: 'shop.yaml', folder: 'reference' }],
    graphql: [{ file: 'library.json', folder: 'gql' }],
    // Settings that make pages of their own from the content folder, which a site made from API files hasn't got.
    python: [{ file: 'pkg.json', folder: 'py' }],
    html: ['pages'],
  };
  const dir = await project({
    'api/plainnib.json': json(settings),
    'api/site.css': 'body { color: red; }\n',
    'api/pkg.json': json({ pkg: { kind: 'module', name: 'pkg', members: {} } }),
    'api/pages/hello.html': '<h1>Hello</h1>\n',
  });
  const site = await build(dir, ['api/shop.yaml']);
  assert.deepEqual(warningsBut(site), [
    'plainnib.json: "openapi" and "graphql" are ignored, since this site is made from the API files named, not from the settings\' entries.',
    'plainnib.json: "python", "logo", "styles" and "html" are ignored, since a site made from API files has only their pages, and reads no file but them and the files their $refs reach. Logos and pictures can still be full web addresses.',
  ]);
  assert.ok(![...site.files.keys()].some((path) => path.startsWith('py/') || path.startsWith('pages/') || path.endsWith('pkg.json')));
  const info = pagesJson(site);
  assert.equal(info.title, 'Shop reference');
  assert.equal(info.url, 'https://api.example.com/');
  // The pages are the file's, at the top of the site, not where the settings' entry would put them.
  assert.ok(site.files.has('orders/index.html'));
  assert.ok(!site.files.has('reference/orders/index.html'));
  assert.ok(!site.files.has('gql/index.html'));
  assert.ok(![...site.files.keys()].some((path) => path.endsWith('site.css') || path.endsWith('logo.png')));
  assert.match(text(site, 'index.html'), /light-dark\(#0b5cad,#7fb2ec\)/);
  // --title comes before the settings file's title.
  assert.equal(pagesJson(await build(dir, ['api/shop.yaml'], 'From the command line')).title, 'From the command line');
});

test('a site made from API files without "url" says where to write it: in the settings file, or in one beside the first file', async () => {
  const uses = 'so llms.txt, llms-full.txt and the Markdown copies use paths instead of full URLs';
  const urlNotes = (site: SiteBuild) => site.notes.filter((note) => note.includes(uses));
  // No settings file: the note says to write one, and where.
  const dir = await project();
  assert.deepEqual(urlNotes(await build(dir, ['api/shop.yaml', 'events/greenhouse.yaml'])), [
    `The site has no "url", ${uses}. To give its address, write {"url": "https://docs.example.com/"} in a plainnib.json beside api/shop.yaml.`,
  ]);
  assert.deepEqual(urlNotes(await build(dir, ['api/shop.yaml'])), [
    `The site has no "url", ${uses}. To give its address, write {"url": "https://docs.example.com/"} in a plainnib.json beside shop.yaml.`,
  ]);
  // A settings file without it: the note names that file.
  await writeFile(join(dir, 'api/plainnib.json'), json({ title: 'Shop' }));
  assert.deepEqual(urlNotes(await build(dir, ['api/shop.yaml', 'events/greenhouse.yaml'])), [`api/plainnib.json has no "url", ${uses}.`]);
  // With it, no note.
  await writeFile(join(dir, 'api/plainnib.json'), json({ title: 'Shop', url: 'https://api.example.com/' }));
  assert.deepEqual(urlNotes(await build(dir, ['api/shop.yaml'])), []);
});

test('plainnib build, check and mcp take API files, with --title, and refuse a folder and files together', async () => {
  const dir = await project();
  const out = join(dir, 'out');
  await run(process.execPath, [CLI, 'build', join(dir, 'api/shop.yaml'), join(dir, 'events/greenhouse.yaml'), '--title', 'All our APIs', '--out', out]);
  const info = JSON.parse(await readFile(join(out, '_plainnib/pages.json'), 'utf8')) as { title: string };
  assert.equal(info.title, 'All our APIs');
  assert.ok((await filesUnder(out)).includes('greenhouse/sendalert/index.html'));
  // The files are read from the folder they share, which holds the output folder here: the output isn't read back.
  await run(process.execPath, [CLI, 'build', join(dir, 'api/shop.yaml'), join(dir, 'events/greenhouse.yaml'), '--out', out]);

  const { stdout } = await run(process.execPath, [CLI, 'check', join(dir, 'events/greenhouse.yaml')]);
  assert.match(stdout, /^4 pages: 0 warnings\./m);

  const refused = async (args: string[], message: RegExp) => assert.rejects(run(process.execPath, [CLI, ...args]), (error: { stderr: string }) => message.test(error.stderr));
  await refused(['build', join(dir, 'api/shop.yaml'), join(dir, 'events')], /error: .*events is a folder and .*shop\.yaml is a file\. Give one content folder, or one or more API files, not both\./);
  await refused(['build', join(dir, 'api/nothing.yaml')], /error: .*nothing\.yaml isn't there\./);
  await refused(['build', join(dir, 'api/shop.yaml'), join(dir, 'api/shop.yaml')], /is named twice/);
  await refused(['build', dir, '--title', 'X'], /--title is for a site made from API files\. For a content folder, set "title" in plainnib\.json\./);
  await refused(['dev', join(dir, 'api/shop.yaml'), '--only-version', '1'], /a site made from API files has no versions/);
});

test('plainnib mcp serves a site made from API files over stdio', async () => {
  const dir = await project();
  const child = spawn(process.execPath, [CLI, 'mcp', join(dir, 'api/shop.yaml'), join(dir, 'events/greenhouse.yaml')], { stdio: ['pipe', 'pipe', 'pipe'] });
  const replies: Record<number, { result?: { content?: { text: string }[] } }> = {};
  let buffer = '';
  const got = new Promise<void>((done) => {
    child.stdout.on('data', (chunk: Buffer) => {
      buffer += chunk.toString();
      for (let i = buffer.indexOf('\n'); i !== -1; i = buffer.indexOf('\n')) {
        const line = buffer.slice(0, i);
        buffer = buffer.slice(i + 1);
        if (!line.trim()) continue;
        const message = JSON.parse(line);
        replies[message.id] = message;
        if (message.id === 4) done();
      }
    });
  });
  const send = (message: object) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  send({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } });
  send({ method: 'notifications/initialized' });
  send({ id: 2, method: 'tools/call', params: { name: 'list_pages', arguments: {} } });
  send({ id: 3, method: 'tools/call', params: { name: 'read_page', arguments: { url: 'shop/payments' } } });
  send({ id: 4, method: 'tools/call', params: { name: 'search_docs', arguments: { query: 'alert', limit: 2 } } });
  await got;
  child.stdin.end();
  await new Promise((done) => child.on('close', done));
  const reply = (id: number) => replies[id]?.result?.content?.[0]?.text ?? '';
  assert.match(reply(2), /shop\/orders/);
  assert.match(reply(2), /greenhouse\/sendalert/);
  assert.match(reply(3), /^# Payments\n/);
  assert.match(reply(4), /greenhouse\//);
  // A source named by a file, as `createDocsMcpHandler({ site })` takes one, works the same way.
  const source = await openSource(join(dir, 'events/greenhouse.yaml'));
  const docs = await source.load();
  assert.equal(docs.site.title, 'Greenhouse monitor');
});

test('plainnib dev serves a site made from API files, and rebuilds it when the file changes', async () => {
  const dir = await project();
  const api = apiSiteFiles([join(dir, 'api/shop.yaml')]);
  const dev = await startDev(api.root, { port: 0, host: '127.0.0.1', log: () => {}, api });
  try {
    const home = await fetch(dev.url);
    assert.equal(home.status, 200);
    assert.match(await home.text(), /<title>Shop API<\/title>/);
    assert.match(await (await fetch(`${dev.url}orders/`)).text(), /Get an order/);
    assert.equal((await fetch(`${dev.url}notes/`)).status, 404);
    const live = await liveReload(dev.url);
    const shop = await readFile(join(dir, 'api/shop.yaml'), 'utf8');
    await live.after(
      () => writeFile(join(dir, 'api/shop.yaml'), shop.replace('title: Shop API', 'title: Shop API, renamed')),
      async () => /<title>Shop API, renamed<\/title>/.test(await (await fetch(dev.url)).text()),
    );
    await live.close();
  } finally {
    await dev.close();
  }
});

test('"overview": true puts an overview page at the top of an OpenAPI entry\'s folder in a docs site', async () => {
  const dir = await project({ 'plainnib.json': json({ title: 'Docs', openapi: [{ file: 'api/shop.yaml', folder: 'reference/api', overview: true }] }) });
  const site = await buildSite(dir);
  assert.deepEqual(warningsBut(site), []);
  const page = prose(site, 'reference/api/overview/index.html');
  assert.match(page, /Version <code>2\.1\.0<\/code> · OpenAPI 3\.1\.0/);
  assert.match(page, /<h2 id="servers">/);
  assert.match(page, /<h2 id="pages">/);
  assert.ok(links(page).includes('/reference/api/orders/'));
  assert.ok(links(page).includes('/reference/api/orders/#getorder'));
  assert.match(text(site, 'reference/api/overview/index.html'), /<title>Overview \| Docs<\/title>/);
  // First among the entry's pages in the sidebar; the folder's own page is as before.
  assert.match(sidebar(site), /<a href="\/reference\/api\/">Shop API<\/a><\/summary><ul><li><a href="\/reference\/api\/overview\/">Overview<\/a><\/li><li><a href="\/reference\/api\/orders\/">Orders<\/a>/);
  assert.match(prose(site, 'reference/api/index.html'), /<h2 id="operations">/);
  assert.match(text(site, 'reference/api/overview.md'), /^# Overview\n\n> Orders and payments\.\n/);

  // Without it, the entry has no such page, and reads as it did before the key was added.
  const plain = await project({ 'plainnib.json': json({ title: 'Docs', openapi: [{ file: 'api/shop.yaml', folder: 'reference/api' }] }) });
  assert.deepEqual((await loadConfig(plain)).openapi, [{ file: 'api/shop.yaml', folder: 'reference/api', per: 'tag', tryIt: true }]);
  assert.ok(!(await buildSite(plain)).files.has('reference/api/overview/index.html'));

  const wrong = await project({ 'plainnib.json': json({ openapi: [{ file: 'api/shop.yaml', folder: 'reference/api', overview: 'yes' }] }) });
  await assert.rejects(loadConfig(wrong), /plainnib\.json: "openapi\[0\]"\."overview" must be true or false\./);
});

test('"overview": true is refused where a page of the API would take its place', async () => {
  const api = json({
    openapi: '3.1.0',
    info: { title: 'Tags', version: '1' },
    tags: [{ name: 'Overview' }],
    paths: { '/a': { get: { tags: ['Overview'], responses: { 200: { description: 'OK' } } } } },
  });
  const dir = await project({ 'api/tags.json': api, 'plainnib.json': json({ openapi: [{ file: 'api/tags.json', folder: 'ref', overview: true }] }) });
  await assert.rejects(buildSite(dir), /api\/tags\.json: .* would be at ref\/overview\/, where "overview": true puts the overview page\. Rename the tag, or take "overview" out of the openapi entry in plainnib\.json\./);
});
