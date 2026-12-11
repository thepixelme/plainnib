import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { promisify } from 'node:util';
import { buildSite, type SiteBuild } from '../src/build.ts';
import { loadConfig } from '../src/config.ts';
import { createDocsMcpHandler, type DocsMcpHandler } from '../src/mcp/http.ts';
import { buildSource } from '../src/mcp/source.ts';
import { within } from './time.ts';

const FIXTURES = new URL('./fixtures/openapi/', import.meta.url).pathname;
const CLI = new URL('../src/cli/main.ts', import.meta.url).pathname;
const run = promisify(execFile);

let scratch: string;
before(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'plainnib-api-pages-'));
});
after(() => rm(scratch, { recursive: true, force: true }));

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;
const lines = (...text: string[]) => `${text.join('\n')}\n`;

/** The setting most tests use: the shop's API at `reference/api`. */
const SHOP = { file: 'api/shop.yaml', folder: 'reference/api' };
/** The shop's one known problem: an operation names a sign-in scheme the file doesn't have. */
const KNOWN = /signs in with "missing"/;
/** The warning that two of the shop's descriptions have HTML in them, which pages show as text. */
const SHOP_HTML = 'api/shop.yaml:6: 2 descriptions have HTML in them, which pages show as text. Write Markdown instead.';

/** Writes a content folder with the shop's OpenAPI files in `api/`, inside a folder of its own so `..` has somewhere to go. */
async function writeSite(files: Record<string, string>, openapi: unknown[] | undefined = [SHOP]): Promise<string> {
  const outer = await mkdtemp(join(scratch, 'outer-'));
  const dir = join(outer, 'content');
  const config = { title: 'Shop docs', url: 'https://docs.example.com/', ...(openapi ? { openapi } : {}) };
  const all = { 'plainnib.json': json(config), 'index.md': '# Home\n', ...files };
  for (const [path, data] of Object.entries(all)) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), data);
  }
  await mkdir(join(dir, 'api'), { recursive: true });
  for (const name of ['shop.yaml', 'common.yaml']) await copyFile(join(FIXTURES, name), join(dir, 'api', name));
  return dir;
}

async function build(files: Record<string, string> = {}, openapi?: unknown[]): Promise<SiteBuild> {
  return buildSite(await writeSite(files, openapi));
}

const text = (site: SiteBuild, path: string) => {
  const data = site.files.get(path)?.data;
  assert.ok(data !== undefined, `the build has ${path}`);
  return String(data);
};
const prose = (site: SiteBuild, path: string) => /<div class="prose">([^]*?)<\/div>\n<\/article>/.exec(text(site, path))?.[1] ?? '';
const sidebar = (site: SiteBuild, path = 'index.html') => /<aside class="sidebar"[^]*?<\/aside>/.exec(text(site, path))?.[0] ?? '';
const links = (html: string) => [...html.matchAll(/<a [^>]*href="([^"]*)"/g)].map((match) => match[1]);
const warningsBut = (site: SiteBuild, known = KNOWN) => site.warnings.filter((warning) => !known.test(warning) && warning !== SHOP_HTML);

interface StoredSection {
  path: string;
  anchor: string;
  heading: string;
  text: string;
}
const sections = (site: SiteBuild): StoredSection[] =>
  Object.values((JSON.parse(text(site, '_plainnib/search.json')) as { index: { storedFields: Record<string, StoredSection> } }).index.storedFields);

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

// ---- The setting ---------------------------------------------------------------------------------

test('the openapi setting: defaults, tidied paths, and clear errors for each mistake', async () => {
  const configOf = async (openapi: unknown) => {
    const dir = await mkdtemp(join(scratch, 'config-'));
    await writeFile(join(dir, 'plainnib.json'), json({ openapi }));
    return loadConfig(dir);
  };
  assert.deepEqual((await configOf([{ file: './api/openapi.yaml', folder: 'reference\\api/' }])).openapi, [
    { file: 'api/openapi.yaml', folder: 'reference/api', per: 'tag', tryIt: true },
  ]);
  assert.deepEqual((await configOf([{ file: 'a.json', folder: 'x', per: 'operation', tryIt: false }])).openapi, [
    { file: 'a.json', folder: 'x', per: 'operation', tryIt: false },
  ]);
  const dir = await mkdtemp(join(scratch, 'config-'));
  await writeFile(join(dir, 'plainnib.json'), '{}');
  assert.deepEqual((await loadConfig(dir)).openapi, []);

  const refused: [unknown, RegExp][] = [
    [{ file: 'a.yaml' }, /must be a list/],
    [['a.yaml'], /"openapi\[0\]" must be an object/],
    [[{ folder: 'x' }], /"openapi\[0\]" needs "file", such as "api\/openapi\.yaml"/],
    [[{ file: 'a.yaml' }], /"openapi\[0\]" needs "folder", such as "reference\/api"/],
    [[{ file: 'a.yaml', folder: 'x', pages: 'tag' }], /"openapi\[0\]" has "pages", which isn't one of its settings: "file", "folder", "per", "tryIt"/],
    [[{ file: '/etc/api.yaml', folder: 'x' }], /"openapi\[0\]"\."file" must be a path inside the content folder/],
    [[{ file: '../api.yaml', folder: 'x' }], /"file" must be a path inside the content folder/],
    [[{ file: 'https://example.com/api.yaml', folder: 'x' }], /"file" must be a path inside the content folder/],
    [[{ file: 'a.yaml', folder: '.' }], /"folder" must be a path inside the content folder/],
    [[{ file: 'a.yaml', folder: 'x/../../y' }], /"folder" must be a path inside the content folder/],
    [[{ file: 'a.yaml', folder: 'x', per: 'page' }], /"per" must be "tag" \(one page per tag\) or "operation" \(one page per operation\), not "page"/],
    [[{ file: 'a.yaml', folder: 'x', tryIt: 'yes' }], /"tryIt" must be true or false/],
  ];
  for (const [openapi, message] of refused) {
    await assert.rejects(configOf(openapi), message, JSON.stringify(openapi));
  }
});

// ---- Pages made from the file ---------------------------------------------------------------------

test('API pages are in the sidebar, pages.json, llms.txt, llms-full.txt and search, like written pages', async () => {
  const site = await build({ 'reference/guide.md': '# Guide\n' });
  assert.deepEqual(warningsBut(site), []);
  const paths = site.pages.map((page) => page.path);
  for (const path of ['reference/api', 'reference/api/orders', 'reference/api/payments', 'reference/api/other']) {
    assert.ok(paths.includes(path), `${path} is in pages.json`);
    assert.ok(site.files.has(`${path}/index.html`) && site.files.has(`${path}.md`), `${path} has its page and Markdown copy`);
  }
  assert.ok(!paths.includes('reference/api/unused'), 'a tag with no operations has no page');
  // In the file's order, after the folder's page.
  const api = paths.filter((path) => path.startsWith('reference/api'));
  assert.deepEqual(api, ['reference/api', 'reference/api/orders', 'reference/api/payments', 'reference/api/other']);
  const orders = site.pages.find((page) => page.path === 'reference/api/orders');
  assert.equal(orders?.description, 'Everything about orders.', "a plain tag description is the page's lead");
  assert.equal(orders?.section, 'Reference');
  assert.equal(site.pages.find((page) => page.path === 'reference/api')?.title, 'Shop API');

  const nav = links(sidebar(site));
  for (const href of ['/reference/api/', '/reference/api/orders/', '/reference/api/payments/', '/reference/api/other/']) {
    assert.ok(nav.includes(href), `the sidebar links to ${href}`);
  }
  assert.ok(nav.indexOf('/reference/api/orders/') < nav.indexOf('/reference/api/payments/'));

  const llms = text(site, 'llms.txt');
  assert.match(llms, /- \[Orders\]\(https:\/\/docs\.example\.com\/reference\/api\/orders\.md\): Everything about orders\./);
  assert.match(llms, /- \[Shop API\]\(https:\/\/docs\.example\.com\/reference\/api\.md\): Orders and payments\./);
  const full = text(site, 'llms-full.txt');
  assert.match(full, /## Get an order\n\n`GET \/orders\/\{id\}`/);
  assert.ok(!full.includes('try-it'), 'llms-full.txt has no "Try it" panel');

  // Each operation is one search section, at its anchor; "Parameters" and "Responses" stay inside it.
  const found = sections(site).filter((section) => section.path === 'reference/api/orders');
  assert.deepEqual(
    found.map((section) => section.anchor).filter(Boolean),
    ['listorders', 'createorder', 'getorder', 'delete-orders-id', 'orderpaid'],
  );
  const getOrder = found.find((section) => section.anchor === 'getorder');
  assert.match(getOrder?.text ?? '', /Path parameters/);
  assert.match(getOrder?.text ?? '', /The order's id/);
  assert.ok(!found.some((section) => /^(Parameters|Responses|Sample request|200 OK)$/.test(section.heading)));
  // ... and in the table of contents, without the titles inside each operation.
  const page = text(site, 'reference/api/orders/index.html');
  const toc = /<aside class="toc"[^]*?<\/aside>/.exec(page)?.[0] ?? '';
  assert.deepEqual(links(toc), ['#listorders', '#createorder', '#getorder', '#delete-orders-id', '#orderpaid']);
  assert.ok(!page.includes('class="last-updated"'), 'a made page has no "last updated" date');
});

test('the MCP server reads and searches API pages', async () => {
  const site = await build();
  const handler = createDocsMcpHandler({ site: buildSource(site) });
  try {
    const list = await callTool(handler, 'list_pages', {});
    assert.match(list, /reference\/api\/orders/);
    const page = await callTool(handler, 'read_page', { url: 'reference/api/orders' });
    assert.match(page, /## Get an order/);
    assert.match(page, /```bash\ncurl 'https:\/\/eu\.shop\.example\/v2\/orders\/ord_1'/);
    assert.ok(!page.includes('Try it') && !page.includes('fetch('), 'agents get the curl sample only, and no panel');
    const hits = await callTool(handler, 'search_docs', { query: 'paid order', limit: 3 });
    assert.match(hits, /^1\. Orders › An order was paid\n {3}https:\/\/docs\.example\.com\/reference\/api\/orders\/#orderpaid/);
  } finally {
    await handler.close?.();
  }
});

test("the folder's page lists the API's version, servers, sign-in and every operation; an index.md takes its place", async () => {
  const site = await build();
  const index = prose(site, 'reference/api/index.html');
  assert.match(index, /Version <code>2\.1\.0<\/code>/);
  assert.match(index, /<h2 id="servers">/);
  assert.match(index, /<code>https:\/\/\{region\}\.shop\.example\/\{base\}<\/code>/);
  assert.match(index, /<h2 id="sign-in">/);
  assert.match(index, /an API key in the <code>X-API-Key<\/code> header/);
  const hrefs = links(index);
  for (const href of ['/reference/api/orders/#getorder', '/reference/api/payments/#getorder', '/reference/api/payments/#pay', '/reference/api/other/#post-newsletter']) {
    assert.ok(hrefs.includes(href), `the overview links to ${href}`);
  }
  const copy = text(site, 'reference/api.md');
  assert.match(copy, /^# Shop API\n\n> Orders and payments\./);
  assert.match(copy, /- \[Get an order\]\(https:\/\/docs\.example\.com\/reference\/api\/orders\.md#getorder\) `GET \/orders\/\{id\}`/);

  const written = await build({ 'reference/api/index.md': '---\ntitle: Our API\n---\n\nSee [orders](orders.md#getorder).\n' });
  assert.deepEqual(warningsBut(written), []);
  assert.equal(written.pages.find((page) => page.path === 'reference/api')?.title, 'Our API');
  assert.match(prose(written, 'reference/api/index.html'), /href="\/reference\/api\/orders\/#getorder"/);
  assert.ok(!text(written, 'reference/api.md').includes('## Servers'));
});

test("a _meta.json in the API folder orders and labels its pages; written pages there come after", async () => {
  const site = await build({
    'reference/api/_meta.json': json({ title: 'HTTP API', pages: ['payments', 'orders', '...'] }),
    'reference/api/errors.md': '# Errors\n',
  });
  const nav = sidebar(site);
  assert.match(nav, /HTTP API/);
  const hrefs = links(nav).filter((href) => href?.startsWith('/reference/api/'));
  assert.deepEqual(hrefs.slice(-4), ['/reference/api/payments/', '/reference/api/orders/', '/reference/api/errors/', '/reference/api/other/']);

  // Without a _meta.json: the file's order, then written pages.
  const plain = await build({ 'reference/api/errors.md': '# Errors\n' });
  const order = links(sidebar(plain)).filter((href) => href?.startsWith('/reference/api/'));
  assert.deepEqual(order.slice(-4), ['/reference/api/orders/', '/reference/api/payments/', '/reference/api/other/', '/reference/api/errors/']);
});

test('a page at the same address as another stops the build, naming both', async () => {
  await assert.rejects(
    build({ 'reference/api/orders.md': '# Orders by hand\n' }),
    /reference\/api\/orders\.md and the API page for the tag "Orders" \(made from api\/shop\.yaml\) would both be the page at \/reference\/api\/orders\./,
  );
  await assert.rejects(
    build({ 'reference/api.md': '# API\n' }),
    /reference\/api\.md and the API overview page \(made from api\/shop\.yaml\) would both be the page at \/reference\/api\./,
  );
  await assert.rejects(
    build({}, [SHOP, { file: 'api/shop.yaml', folder: 'reference/api' }]),
    /the API overview page \(made from api\/shop\.yaml\) and the API overview page \(made from api\/shop\.yaml\) would both be the page at \/reference\/api\. Give each openapi entry a folder of its own/,
  );
  await assert.rejects(build({}, [{ file: 'api/missing.yaml', folder: 'x' }]), /api\/missing\.yaml/);
});

test('links from written pages to API pages and their operations are checked', async () => {
  const site = await build({
    'guide.md': lines(
      '# Guide',
      '',
      '[get](reference/api/orders.md#getorder) [pay](/reference/api/payments.mdx#pay) [all](reference/api/index.md#operations)',
      '[broken](reference/api/orders.md#nope)',
    ),
  });
  const guide = prose(site, 'guide/index.html');
  assert.match(guide, /href="\/reference\/api\/orders\/#getorder"/);
  assert.match(guide, /href="\/reference\/api\/payments\/#pay"/);
  assert.match(guide, /href="\/reference\/api\/#operations"/);
  assert.deepEqual(warningsBut(site), [
    'guide.md:4 links to #nope, but the page /reference/api/orders/ (made from api/shop.yaml) has no heading or element with that id.',
  ]);
});

test('one page per operation', async () => {
  const site = await build({}, [{ ...SHOP, per: 'operation' }]);
  const api = site.pages.map((page) => page.path).filter((path) => path.startsWith('reference/api'));
  assert.deepEqual(api, [
    'reference/api',
    'reference/api/listorders',
    'reference/api/createorder',
    'reference/api/getorder',
    'reference/api/delete-orders-id',
    'reference/api/getreceipt',
    'reference/api/pay',
    'reference/api/put-avatars',
    'reference/api/get-health',
    'reference/api/orderpaid',
    'reference/api/post-newsletter',
  ]);
  assert.equal(site.pages.find((page) => page.path === 'reference/api/getorder')?.title, 'Get an order');
  assert.match(prose(site, 'reference/api/getorder/index.html'), /<h2 class="api-operation-title" id="getorder">Get an order/);
  const index = prose(site, 'reference/api/index.html');
  assert.match(index, /<h3 id="orders">Orders<a class="anchor"/);
  assert.ok(links(index).includes('/reference/api/getorder/#getorder'));
});

// ---- What an operation shows -------------------------------------------------------------------

test('an operation shows its method in words, path, sign-in, parameters, body, responses and samples', async () => {
  const site = await build();
  const html = prose(site, 'reference/api/orders/index.html');
  const getOrder = html.slice(html.indexOf('id="getorder"'), html.indexOf('id="delete-orders-id"'));
  assert.match(getOrder, /<p class="api-endpoint"><span class="api-method api-method-get">GET<\/span> <code class="api-path">\/orders\/<span class="api-path-param">\{id\}<\/span><\/code><\/p>/);
  assert.match(getOrder, /<strong>Sign-in:<\/strong> an API key in the <code>api_key<\/code> query parameter\./);
  assert.match(getOrder, /<h3 class="api-title">Parameters<\/h3>\n<p class="api-group"><strong>Path parameters<\/strong><\/p>/);
  assert.match(getOrder, /<h4 class="api-title"><span class="api-status api-status-2xx">200<\/span> OK<\/h4>/);
  assert.match(getOrder, /<figcaption class="code-title">A paid order<\/figcaption>/);
  assert.match(getOrder, /<div class="tabs code-tabs" data-group-id="api-sample"/);
  assert.match(getOrder, />curl<\/button><button[^>]*>JavaScript<\/button><button[^>]*>Python<\/button>/);
  assert.match(getOrder, /<section class="try-it" hidden aria-label="Try it" data-curl="getorder\.curl"><script type="application\/json" class="try-it-data">\{/);
  assert.match(getOrder, /<div [^>]*id="getorder\.curl"/, 'the curl tab panel has the id the panel names');

  const deleted = html.slice(html.indexOf('id="delete-orders-id"'), html.indexOf('id="orderpaid"'));
  assert.match(deleted, /class="callout callout-warn api-deprecated"[^]*Deprecated/);
  assert.match(deleted, /<strong>Sign-in:<\/strong> none needed\./);

  const listOrders = html.slice(html.indexOf('id="listorders"'), html.indexOf('id="createorder"'));
  assert.match(listOrders, /Style: <code>pipeDelimited<\/code>, not exploded\./);
  assert.match(listOrders, /<span class="type-tag type-tag-deprecated">deprecated<\/span>/);
  assert.match(listOrders, /Each item one of: <code>open<\/code>, <code>paid<\/code>\./);

  // The Markdown copy: headings, tables, lists and the curl sample.
  const copy = text(site, 'reference/api/orders.md');
  assert.match(copy, /^# Orders\n\n> Everything about orders\.\n\n## List orders\n\n`GET \/orders`\n/);
  assert.match(copy, /### Parameters\n\n\*\*Query parameters\*\*\n\n\| Name +\| Type +\| Default \| Description +\|/);
  assert.match(copy, /\| `status` \(required\) +\| `array of strings` \|/);
  assert.match(copy, /#### 201 Created\n\nCreated\.\n\n\*\*Headers\*\*\n\n\| Header/);
  assert.match(copy, /> \*\*Deprecated\*\*/);
  assert.match(copy, /### Sample request\n\n```bash\ncurl -X DELETE 'https:\/\/eu\.shop\.example\/v2\/orders\/ord_1'\n```/);
  assert.ok(!copy.includes('requests.') && !copy.includes('fetch('), 'the copy has only the curl sample');
  assert.ok(!copy.includes('try-it'));
});

test('an operation on two tags is shown in full on each page', async () => {
  const site = await build();
  for (const path of ['reference/api/orders', 'reference/api/payments']) {
    const html = prose(site, `${path}/index.html`);
    assert.match(html, /id="getorder"/);
    assert.match(html, /data-curl="getorder\.curl"/);
  }
});

test('webhooks are marked as webhooks, with no "Try it" panel', async () => {
  const site = await build();
  const html = prose(site, 'reference/api/orders/index.html');
  const webhook = html.slice(html.indexOf('id="orderpaid"'));
  assert.match(webhook, /<span class="api-webhook">Webhook<\/span> <span class="api-method api-method-post">POST<\/span> <code class="api-path">orderPaid<\/code>/);
  assert.ok(!webhook.includes('class="try-it"'));
  assert.ok(!webhook.includes('Sign-in:'), "a webhook doesn't take the file's sign-in");
  assert.match(text(site, 'reference/api/orders.md'), /## An order was paid\n\nWebhook: `POST orderPaid`/);
});

test('"Try it" assets load only on pages with a panel, and "tryIt": false leaves them out', async () => {
  const site = await build({ 'guide.md': '# Guide\n' });
  const head = (path: string) => /<head>[^]*<\/head>/.exec(text(site, path))?.[0] ?? '';
  const orders = head('reference/api/orders/index.html');
  assert.match(orders, /<link rel="stylesheet" href="\/_plainnib\/style\.css">\n<link rel="stylesheet" href="\/_plainnib\/try-it\.css">/);
  assert.match(orders, /<script type="module" src="\/_plainnib\/try-it\.js"><\/script>/);
  for (const path of ['index.html', 'guide/index.html', 'reference/api/index.html']) {
    assert.ok(!head(path).includes('try-it'), `${path} loads no "Try it" assets`);
  }
  assert.ok(site.files.has('_plainnib/try-it.js') && site.files.has('_plainnib/try-it.css'));

  const off = await build({}, [{ ...SHOP, tryIt: false }]);
  const page = text(off, 'reference/api/orders/index.html');
  assert.ok(!page.includes('try-it'), 'no panel and no assets');
  assert.match(page, /data-group-id="api-sample"/, 'the samples stay');
});

// ---- <APIOperation> ------------------------------------------------------------------------------

test('<APIOperation> shows one operation by operationId or method and path, and warns about ones it can\'t find', async () => {
  const page = lines(
    '---',
    'title: Guide',
    '---',
    '',
    '## Getting an order',
    '',
    '<APIOperation file="api/shop.yaml" operation="getOrder" />',
    '',
    '<APIOperation file="api/shop.yaml" operation="DELETE /orders/{id}" depth={3} tryIt={false} />',
    '',
    '<APIOperation file="api/shop.yaml" operation="GET /nowhere" />',
    '',
    '<APIOperation file="api/missing.yaml" operation="getOrder" />',
  );
  const site = await build({ 'guides/one.mdx': page, 'guides/two.mdx': page.replace('Guide', 'Two') });
  const html = prose(site, 'guides/one/index.html');
  assert.match(html, /<h2 class="api-operation-title" id="getorder">Get an order/);
  assert.match(html, /data-curl="getorder\.curl"/);
  assert.match(html, /<h3 class="api-operation-title" id="delete-orders-id">Delete an order/);
  assert.match(html, /<h4 class="api-title">Parameters<\/h4>/);
  assert.equal(html.match(/class="try-it"/g)?.length, 1, 'tryIt={false} leaves the second without a panel');
  assert.match(html, /class="placeholder">There is no operation GET \/nowhere in api\/shop\.yaml\./);
  assert.match(text(site, 'guides/one/index.html'), /_plainnib\/try-it\.js/);
  assert.deepEqual(warningsBut(site).filter((warning) => warning.startsWith('guides/one.mdx')), [
    'guides/one.mdx:11:1: <APIOperation operation="GET /nowhere"> isn\'t an operation in api/shop.yaml. Name it by its operationId, or by its method and path, such as GET /orders/{id}.',
    `guides/one.mdx:13:1: <APIOperation> can't be shown. ${site.warnings.find((warning) => warning.startsWith('guides/one.mdx:13:1'))?.split("can't be shown. ")[1]}`,
  ]);
  assert.match(site.warnings.find((warning) => warning.startsWith('guides/one.mdx:13:1')) ?? '', /api\/missing\.yaml/);
  // The file's problems are told once, however many pages show it.
  assert.equal(site.warnings.filter((warning) => KNOWN.test(warning)).length, 1);
  const copy = text(site, 'guides/one.md');
  assert.match(copy, /## Getting an order\n\n## Get an order\n\n`GET \/orders\/\{id\}`/);
  assert.match(copy, /### Delete an order\n\n`DELETE \/orders\/\{id\}`/);

  // `file` is read from the content folder, and can't leave it.
  const outside = await build({ 'page.mdx': '# P\n\n<APIOperation file="../shop.yaml" operation="pay" />\n' });
  assert.ok(outside.warnings.some((warning) => warning.startsWith('page.mdx:3:1: <APIOperation> can\'t be shown.')));
});

test('a request leaves out what only the API sends (readOnly), and a response what only the reader sends (writeOnly)', async () => {
  const user = {
    type: 'object',
    required: ['id', 'name', 'password'],
    properties: {
      id: { type: 'string', readOnly: true },
      name: { type: 'string' },
      password: { type: 'string', writeOnly: true },
      profile: { type: 'object', properties: { created: { type: 'string', readOnly: true }, bio: { type: 'string' } } },
    },
  };
  const body = (form = false) => ({ content: { [form ? 'application/x-www-form-urlencoded' : 'application/json']: { schema: { $ref: '#/components/schemas/User' } } } });
  const spec = {
    openapi: '3.1.0',
    info: { title: 'Users', version: '1' },
    servers: [{ url: 'https://api.example.com' }],
    paths: {
      '/users': {
        post: { operationId: 'createUser', tags: ['create'], requestBody: { required: true, ...body() }, responses: { '201': { description: 'Made', ...body() } } },
        put: { operationId: 'putUser', tags: ['form'], requestBody: body(true), responses: { '204': { description: 'Done' } } },
      },
    },
    components: { schemas: { User: user } },
  };
  const site = await build({ 'api/users.json': json(spec) }, [{ file: 'api/users.json', folder: 'users' }]);
  assert.deepEqual(site.warnings, []);
  const page = text(site, 'users/create/index.html');
  const copy = text(site, 'users/create.md');
  const [request = '', response = ''] = copy.split('### Responses');
  for (const field of ['name', 'password', 'profile', 'bio']) assert.match(request.split('### Sample request')[0]!, new RegExp(`- \`${field}\``));
  assert.doesNotMatch(request, /`id`|`created`|"id"|"created"/, 'the request body and its sample leave out readOnly fields');
  for (const field of ['id', 'name', 'profile', 'created', 'bio']) assert.match(response, new RegExp(`- \`${field}\``));
  assert.doesNotMatch(response.split('### Sample request')[0]!, /`password`/, 'the response leaves out writeOnly fields');
  assert.match(page.split('>Responses<')[0]!, /password/);
  assert.doesNotMatch(page.split('>Responses<')[0]!, />id<|>created</);
  assert.doesNotMatch(page.split('>Responses<')[1]!.split('>Sample request<')[0]!, /password/);
  // The "Try it" panel starts from the same body, and its form fields are the same.
  const panel = (html: string) => JSON.parse(/<script type="application\/json" class="try-it-data">([^]*?)<\/script>/.exec(html)?.[1] ?? '{}').body.content[0];
  assert.deepEqual(JSON.parse(panel(page).example), { name: 'string', password: 'string', profile: { bio: 'string' } });
  assert.deepEqual(panel(text(site, 'users/form/index.html')).fields.map((field: { name: string }) => field.name), ['name', 'password', 'profile']);
  assert.doesNotMatch(text(site, 'users/form.md'), /`id`|id=/);
});

// ---- Hostile files --------------------------------------------------------------------------------

const HOSTILE = lines(
  'openapi: 3.1.0',
  'info:',
  '  title: "<img src=x onerror=alert(1)> API"',
  '  version: "1\\"><script>alert(2)</script>"',
  '  description: "Hi <script>alert(3)</script> [click](javascript:alert(4))"',
  '  termsOfService: "javascript:alert(12)"',
  'servers:',
  '  - url: https://api.example.com',
  '    description: "</script><script>alert(11)</script>"',
  'tags:',
  '  - name: "<b>Bold</b>"',
  '    description: "</script><script>alert(5)</script>"',
  'paths:',
  '  /x/{id}:',
  '    get:',
  '      operationId: "x<y>"',
  '      summary: "<img src=x onerror=alert(6)>"',
  '      description: "</script><script>alert(7)</script>"',
  '      tags: ["<b>Bold</b>"]',
  '      externalDocs: { url: "javascript:alert(8)" }',
  '      parameters:',
  '        - { name: id, in: path, required: true, description: "<svg onload=alert(9)>", schema: { type: string, enum: ["<u>u</u>"] } }',
  '      responses:',
  '        "200":',
  '          description: "<iframe src=x></iframe>"',
  '          content:',
  '            application/json:',
  '              example: { a: "</script><script>alert(10)</script>" }',
);

test('text from the file is shown as text: no tags, scripts or javascript: links get through', async () => {
  const site = await build({ 'api/hostile.yaml': HOSTILE }, [{ file: 'api/hostile.yaml', folder: 'api-ref' }]);
  assert.deepEqual(site.warnings, ['api/hostile.yaml:5: 6 descriptions have HTML in them, which pages show as text. Write Markdown instead.']);
  for (const page of site.pages.filter((info) => info.path.startsWith('api-ref'))) {
    const html = text(site, `${page.path}/index.html`);
    for (const bad of ['<script>alert', '<img src=x', '<iframe', '<svg onload', '<b>Bold', '<u>u', 'href="javascript:']) {
      assert.ok(!html.includes(bad), `${page.path} has no ${bad}`);
    }
    // The only scripts are the theme's, and the panels' data, which ends where it should and reads back whole.
    for (const match of html.matchAll(/<script type="application\/json" class="try-it-data">([^]*?)<\/script>/g)) {
      const data = JSON.parse(match[1] ?? '') as { servers: { description?: string }[] };
      assert.equal(data.servers[0]?.description, '</script><script>alert(11)</script>');
    }
  }
  const page = text(site, 'api-ref/b-bold-b/index.html');
  assert.match(page, /&#x3C;img src=x onerror=alert\(6\)>|&lt;img src=x onerror=alert\(6\)&gt;/);
  assert.match(page, /class="try-it-data"/);
  assert.match(page, /id="x-y"/, 'the anchor is a slug of the operationId');
  // Markdown copies escape HTML outside code, titles included.
  for (const path of ['api-ref.md', 'api-ref/b-bold-b.md']) {
    const copy = text(site, path).replace(/```[^]*?```/g, '').replace(/`[^`\n]*`/g, '');
    assert.ok(!/(?<!\\)<(script|img|iframe|svg|b|u)\b/.test(copy), `${path} shows HTML as text`);
  }
  assert.match(text(site, 'api-ref.md'), /^# \\<img src=x onerror=alert\(1\)> API\n/);
});

// ---- Rebuilding ------------------------------------------------------------------------------------

test('each build reads the API file afresh, so the dev server shows changes', async () => {
  const dir = await writeSite({});
  const first = await buildSite(dir);
  assert.match(text(first, 'reference/api/orders.md'), /## Get an order/);
  const file = join(dir, 'api', 'shop.yaml');
  await writeFile(file, (await readFile(file, 'utf8')).replace('summary: Get an order', 'summary: Fetch an order'));
  const second = await buildSite(dir);
  assert.match(text(second, 'reference/api/orders.md'), /## Fetch an order/);
});

// ---- A large file ---------------------------------------------------------------------------------

/** An OpenAPI 3.1 file with `tags` tags of `per` paths each, each path with a GET and a PUT, sharing schemas through $refs. */
function largeSpec(tags: number, per: number): string {
  const paths: Record<string, unknown> = {};
  for (let t = 0; t < tags; t++) {
    for (let o = 0; o < per; o++) {
      const name = `thing${t}x${o}`;
      paths[`/group${t}/${name}/{id}`] = {
        parameters: [{ $ref: '#/components/parameters/Id' }],
        get: {
          operationId: `get${name}`,
          summary: `Get ${name}`,
          description: `Reads one ${name}. See [the overview](../index.md).`,
          tags: [`Group ${t}`],
          parameters: [{ $ref: '#/components/parameters/Limit' }],
          responses: {
            '200': { description: 'Found.', content: { 'application/json': { schema: { $ref: '#/components/schemas/Thing' } } } },
            '404': { $ref: '#/components/responses/NotFound' },
          },
        },
      };
      (paths[`/group${t}/${name}/{id}`] as Record<string, unknown>).put = {
        operationId: `put${name}`,
        summary: `Replace ${name}`,
        tags: [`Group ${t}`],
        requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/Thing' } } } },
        responses: { '200': { description: 'Replaced.', content: { 'application/json': { schema: { $ref: '#/components/schemas/Thing' } } } } },
      };
    }
  }
  return json({
    openapi: '3.1.0',
    info: { title: 'Large API', version: '1.0.0', summary: 'Many operations.' },
    servers: [{ url: 'https://api.example.com' }],
    tags: Array.from({ length: tags }, (_, t) => ({ name: `Group ${t}`, description: `Things in group ${t}.` })),
    components: {
      securitySchemes: { bearer: { type: 'http', scheme: 'bearer' } },
      parameters: {
        Id: { name: 'id', in: 'path', required: true, schema: { type: 'string' }, example: 'id_1' },
        Limit: { name: 'limit', in: 'query', schema: { type: 'integer', default: 20, minimum: 1 } },
      },
      responses: { NotFound: { description: 'Not found.', content: { 'application/json': { schema: { $ref: '#/components/schemas/Problem' } } } } },
      schemas: {
        Thing: {
          type: 'object',
          required: ['id'],
          properties: {
            id: { type: 'string', readOnly: true },
            name: { type: 'string', example: 'A thing' },
            owner: { $ref: '#/components/schemas/Owner' },
            parts: { type: 'array', items: { $ref: '#/components/schemas/Thing' } },
          },
        },
        Owner: { type: 'object', properties: { id: { type: 'string' }, email: { type: 'string', format: 'email' } } },
        Problem: { type: 'object', properties: { title: { type: 'string' }, status: { type: 'integer' } } },
      },
    },
    security: [{ bearer: [] }],
    paths,
  });
}

test('a large file (400 operations on 40 tags) builds with --strict in reasonable time', async () => {
  const outer = await mkdtemp(join(scratch, 'large-'));
  const dir = join(outer, 'content');
  await mkdir(join(dir, 'api'), { recursive: true });
  await writeFile(join(dir, 'plainnib.json'), json({ title: 'Large', openapi: [{ file: 'api/large.json', folder: 'api-ref' }] }));
  await writeFile(join(dir, 'index.md'), '# Home\n\nSee [the API](api-ref/index.md) and [one](api-ref/group-7.md#getthing7x3).\n');
  await writeFile(join(dir, 'api', 'large.json'), largeSpec(40, 5));
  const out = join(outer, 'out');
  const started = performance.now();
  await run(process.execPath, [CLI, 'build', dir, '--out', out, '--strict'], { maxBuffer: 16 * 1024 * 1024 });
  const seconds = (performance.now() - started) / 1000;
  console.log(`  a 400-operation API built in ${seconds.toFixed(1)} s`);
  assert.ok(seconds < within(30), `built in ${seconds.toFixed(1)} s`);

  const read = (path: string) => readFile(join(out, path), 'utf8');
  const pages = (JSON.parse(await read('_plainnib/pages.json')) as { pages: { path: string }[] }).pages;
  const api = pages.filter((page) => page.path.startsWith('api-ref'));
  assert.equal(api.length, 41, 'a page per tag, and the overview');
  const stored = Object.values((JSON.parse(await read('_plainnib/search.json')) as { index: { storedFields: Record<string, StoredSection> } }).index.storedFields);
  const operations = stored.filter((section) => /^api-ref\/group-\d+$/.test(section.path) && section.anchor !== '');
  assert.equal(operations.length, 400, 'a search section per operation');
  const home = await read('index.html');
  const nav = links(/<aside class="sidebar"[^]*?<\/aside>/.exec(home)?.[0] ?? '').filter((href) => href?.startsWith('/api-ref/'));
  assert.equal(nav.length, 41, 'the sidebar lists every API page');
  assert.deepEqual(nav.slice(0, 3), ['/api-ref/', '/api-ref/group-0/', '/api-ref/group-1/']);
});
