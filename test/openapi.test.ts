import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { buildSite } from '../src/build.ts';
import { MAX_DATA_FILE_BYTES } from '../src/limits.ts';
import { loadOpenApi } from '../src/openapi/load.ts';
import type { ApiModel, ApiOperation } from '../src/openapi/model.ts';
import { findOperation, planPages } from '../src/openapi/pages.ts';
import { samples, type CodeSamples } from '../src/openapi/samples.ts';
import { tryItData, tryItJson } from '../src/openapi/try-it.ts';
import { DataFiles } from '../src/schema/files.ts';

const FIXTURES = new URL('./fixtures/openapi/', import.meta.url).pathname;

let scratch: string;
before(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'plainnib-openapi-'));
});
after(() => rm(scratch, { recursive: true, force: true }));

function load(file: string, root = FIXTURES): { model: ApiModel; warnings: string[] } {
  const warnings: string[] = [];
  const model = loadOpenApi(file, new DataFiles(root), (message) => warnings.push(message));
  return { model, warnings };
}

function op(model: ApiModel, key: string): ApiOperation {
  const found = model.operations.find((operation) => operation.key === key);
  assert.ok(found, `no operation ${key}`);
  return found;
}

/** Writes a content folder, inside a folder of its own so `..` has somewhere to go. */
async function folder(files: Record<string, string>): Promise<string> {
  const outer = await mkdtemp(join(scratch, 'outer-'));
  const dir = join(outer, 'content');
  for (const [path, data] of Object.entries(files)) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), data);
  }
  return dir;
}

const lines = (...text: string[]) => `${text.join('\n')}\n`;

// ---- Reading the file ----------------------------------------------------------------------------

test('reads an OpenAPI 3.1 file: its info, servers, sign-in schemes, tags and operations, webhooks last', () => {
  const { model, warnings } = load('shop.yaml');
  assert.equal(model.version, '3.1');
  assert.equal(model.openapi, '3.1.0');
  assert.equal(model.file, 'shop.yaml');
  assert.deepEqual(model.info, {
    title: 'Shop API',
    version: '2.1.0',
    summary: 'Orders and payments.',
    description: "The shop's API. <script>alert(1)</script>",
    license: { name: 'MIT', identifier: 'MIT' },
  });
  assert.deepEqual(model.servers, [
    {
      url: 'https://{region}.shop.example/{base}',
      description: 'Production <b>servers</b>',
      variables: [
        { name: 'region', default: 'eu', enum: ['eu', 'us'], description: 'Where your data lives.' },
        { name: 'base', default: 'v2' },
      ],
    },
    { url: '/v2', description: 'The same host as these docs', variables: [] },
  ]);
  assert.deepEqual(
    model.securitySchemes.map((scheme) => `${scheme.name} ${scheme.type}`),
    ['bearer http', 'basic http', 'apiKeyHeader apiKey', 'apiKeyQuery apiKey', 'apiKeyCookie apiKey', 'oauth oauth2', 'openid openIdConnect', 'mtls mutualTLS'],
  );
  const scheme = (name: string) => model.securitySchemes.find((candidate) => candidate.name === name);
  assert.deepEqual(scheme('bearer'), { name: 'bearer', type: 'http', scheme: 'bearer', bearerFormat: 'JWT' });
  assert.deepEqual(scheme('apiKeyCookie'), { name: 'apiKeyCookie', type: 'apiKey', in: 'cookie', parameter: 'key' });
  assert.deepEqual(scheme('oauth'), {
    name: 'oauth',
    type: 'oauth2',
    flows: [
      {
        type: 'authorizationCode',
        authorizationUrl: 'https://shop.example/oauth/authorize',
        tokenUrl: 'https://shop.example/oauth/token',
        scopes: [{ name: 'orders:write', description: 'Change orders.' }],
      },
    ],
  });
  assert.deepEqual(scheme('openid'), { name: 'openid', type: 'openIdConnect', url: 'https://shop.example/.well-known/openid-configuration' });
  assert.deepEqual(model.security, [{ schemes: [{ name: 'bearer', scopes: [] }] }]);
  assert.deepEqual(
    model.tags.map((tag) => tag.name),
    ['Orders', 'Payments', 'Unused'],
  );
  assert.deepEqual(
    model.operations.map((operation) => operation.key),
    [
      'GET /orders',
      'POST /orders',
      'GET /orders/{id}',
      'DELETE /orders/{id}',
      'GET /orders/{id}/receipt',
      'POST /payments',
      'PUT /avatars',
      'GET /health',
      'POST orderPaid',
      'POST newsletter',
    ],
  );
  assert.deepEqual(
    model.operations.filter((operation) => operation.isWebhook).map((operation) => operation.path),
    ['orderPaid', 'newsletter'],
  );
  assert.equal(op(model, 'GET /orders').pointer, '/paths/~1orders/get');
  assert.equal(op(model, 'DELETE /orders/{id}').deprecated, true);
  assert.equal(op(model, 'GET /orders').deprecated, false);
  assert.deepEqual(warnings, [`shop.yaml: GET /health signs in with "missing", which isn't in components.securitySchemes.`]);
});

test("parameters are grouped by where they go, with the path's own merged in and the operation's winning", () => {
  const { model } = load('shop.yaml');
  const list = op(model, 'GET /orders').parameters;
  assert.deepEqual(list.path, []);
  assert.deepEqual(
    list.query.map((parameter) => parameter.name),
    ['limit', 'cursor', 'status', 'filter', 'tags', 'legacy'],
  );
  assert.deepEqual(
    list.header.map((parameter) => parameter.name),
    ['X-Request-Id'],
    'Accept is left out, as OpenAPI says',
  );
  assert.deepEqual(
    list.cookie.map((parameter) => [parameter.name, parameter.required, parameter.examples]),
    [['session', true, [{ value: 'abc' }]]],
  );
  const [limit, cursor, status, filter, tags, legacy] = list.query;
  assert.ok(limit && cursor && status && filter && tags && legacy);
  assert.equal(limit.description, 'At most this many.');
  assert.deepEqual([limit.style, limit.explode, limit.styleNoted, limit.required], ['form', true, false, false]);
  assert.equal(cursor.schema?.source.file, 'common.yaml', "a parameter from another file keeps that file, for its schema's $refs");
  assert.deepEqual(cursor.schema?.schema, { $ref: '#/components/schemas/Cursor' }, 'schema $refs are left for the schema view');
  assert.equal(cursor.description, 'Where the last page ended.');
  assert.deepEqual(status.examples, [{ value: ['open', 'paid'] }]);
  assert.deepEqual([filter.style, filter.explode, filter.styleNoted], ['deepObject', true, true]);
  assert.deepEqual([tags.style, tags.explode, tags.styleNoted], ['pipeDelimited', false, true]);
  assert.equal(legacy.deprecated, true);
  assert.deepEqual(
    list.header.map((parameter) => [parameter.style, parameter.explode, parameter.styleNoted]),
    [['simple', false, false]],
  );

  const byId = op(model, 'GET /orders/{id}').parameters;
  assert.deepEqual(
    byId.path.map((parameter) => [parameter.name, parameter.required, parameter.description]),
    [['id', true, "The order's id."]],
    'a path parameter is always required',
  );
  assert.deepEqual(
    byId.query.map((parameter) => [parameter.name, parameter.description]),
    [['verbose', "Overrides the path's."]],
  );

  const receipt = op(model, 'GET /orders/{id}/receipt');
  assert.equal(receipt.operationId, 'getReceipt', 'a path item read through a $ref to another file');
  assert.equal(receipt.source.file, 'common.yaml');
  assert.equal(receipt.pointer, '/receiptPath/get');
  assert.deepEqual(
    receipt.parameters.query.map((parameter) => parameter.name),
    ['cursor'],
  );
});

test('request bodies and responses, through $refs in the same file and another', () => {
  const { model } = load('shop.yaml');
  const create = op(model, 'POST /orders');
  assert.equal(create.requestBody?.description, 'The order to make.');
  assert.equal(create.requestBody?.required, true);
  assert.deepEqual(
    create.requestBody?.content.map((media) => [media.type, media.kind]),
    [
      ['application/xml', 'other'],
      ['application/json', 'json'],
    ],
  );
  assert.deepEqual(
    create.responses.map((response) => response.status),
    ['201', '400', '4XX'],
    'a range comes after the numbers it covers',
  );
  assert.deepEqual(
    create.responses[0]?.headers.map((header) => [header.name, header.description, header.schema?.schema]),
    [
      ['Location', "The new order's address.", { type: 'string', format: 'uri' }],
      ['X-Rate-Limit', 'Requests left.', { type: 'integer' }],
    ],
    'a Content-Type header is left out, as OpenAPI says',
  );

  const list = op(model, 'GET /orders');
  assert.deepEqual(
    list.responses.map((response) => [response.status, response.description, response.content.map((media) => `${media.type} ${media.kind} ${media.schema?.source.file}`)]),
    [
      ['200', 'The orders.', ['application/json json shop.yaml']],
      ['default', 'Something went wrong.', ['application/problem+json json common.yaml']],
    ],
  );
  assert.equal(list.responses[0]?.content[0]?.schema?.pointer, '/components/responses/OrderList/content/application~1json/schema');
  assert.deepEqual(op(model, 'GET /orders/{id}').responses[0]?.content[0]?.examples, [{ name: 'paid', summary: 'A paid order', value: { id: 'ord_1', status: 'paid' } }]);
  assert.deepEqual(
    op(model, 'POST /payments').requestBody?.content.map((media) => media.kind),
    ['form'],
  );
  assert.deepEqual(
    op(model, 'PUT /avatars').requestBody?.content.map((media) => media.kind),
    ['multipart'],
  );
});

test("sign-in and servers: the file's own, an operation's own, and `security: []` for none", () => {
  const { model } = load('shop.yaml');
  assert.deepEqual(op(model, 'GET /orders').security, [{ schemes: [{ name: 'bearer', scopes: [] }] }]);
  assert.deepEqual(op(model, 'POST /orders').security, [{ schemes: [{ name: 'apiKeyHeader', scopes: [] }] }, { schemes: [{ name: 'oauth', scopes: ['orders:write'] }] }]);
  assert.deepEqual(op(model, 'DELETE /orders/{id}').security, []);
  assert.deepEqual(op(model, 'POST /payments').servers, [{ url: 'https://pay.shop.example', variables: [] }]);
  assert.equal(op(model, 'GET /orders').servers, model.servers);
});

test('reads an OpenAPI 3.0 file in JSON; webhooks are read only from 3.1 files', () => {
  const { model, warnings } = load('legacy.json');
  assert.deepEqual(warnings, []);
  assert.equal(model.version, '3.0');
  assert.deepEqual(model.info, { title: 'Legacy API', version: '1' });
  assert.deepEqual(
    model.operations.map((operation) => operation.key),
    ['GET /pets/{petId}', 'POST /pets'],
  );
  assert.deepEqual(
    model.securitySchemes.find((scheme) => scheme.name === 'token'),
    { name: 'token', type: 'http', scheme: 'bearer' },
    'a security scheme read through a $ref to another file',
  );
  const [petId] = op(model, 'GET /pets/{petId}').parameters.path;
  assert.deepEqual([petId?.style, petId?.explode, petId?.styleNoted], ['label', false, true]);
  const [fields, near] = op(model, 'GET /pets/{petId}').parameters.query;
  assert.deepEqual([fields?.style, fields?.explode, fields?.styleNoted], ['form', false, true]);
  assert.equal(near?.mediaType, 'application/json');
  assert.deepEqual(near?.schema?.schema, { type: 'object' });
  assert.deepEqual(near?.examples, [{ value: { lat: 1 } }]);
});

test('refuses Swagger 2.0, other versions and files that are not OpenAPI, naming the file', async () => {
  const dir = await folder({
    'swagger.yaml': lines('swagger: "2.0"', 'info: { title: Old, version: "1" }', 'paths: {}'),
    'next.yaml': lines('openapi: 3.2.0', 'info: { title: Next, version: "1" }'),
    'list.json': '[]',
    'none.yaml': lines('info: { title: None, version: "1" }'),
    'bad.yaml': lines('openapi: [', '  3.1.0'),
  });
  const files = new DataFiles(dir);
  const read = (file: string) => () => loadOpenApi(file, files, () => {});
  assert.throws(read('swagger.yaml'), {
    message: 'The OpenAPI file swagger.yaml is Swagger 2.0 (OpenAPI 2.0). plainnib reads OpenAPI 3.0 and 3.1: convert the file to OpenAPI 3 first.',
  });
  assert.throws(read('next.yaml'), { message: 'The OpenAPI file next.yaml is OpenAPI 3.2.0. plainnib reads OpenAPI 3.0 and 3.1.' });
  assert.throws(read('list.json'), /^Error: The OpenAPI file list\.json isn't an OpenAPI document/);
  assert.throws(read('none.yaml'), /^Error: The OpenAPI file none\.yaml doesn't say its version/);
  assert.throws(read('bad.yaml'), /^Error: The OpenAPI file bad\.yaml isn't valid YAML/);
  assert.throws(read('missing.yaml'), { message: "The OpenAPI file missing.yaml isn't there." });
  // A file past the size limit is refused before it is read; the file is sparse, so it takes no room on disk.
  await writeFile(join(dir, 'huge.yaml'), 'openapi: 3.1.0\n');
  await truncate(join(dir, 'huge.yaml'), MAX_DATA_FILE_BYTES + 1);
  assert.throws(read('huge.yaml'), { message: 'The OpenAPI file huge.yaml is larger than 50 MB, the most a data file read here can be.' });
});

test('refuses an OpenAPI file or a $ref outside the content folder; broken $refs are warnings naming the file and line', async () => {
  const dir = await folder({
    'api/openapi.yaml': lines(
      'openapi: 3.1.0',
      'info: { title: T, version: "1" }',
      'paths:',
      '  /a:',
      '    get:',
      '      parameters:',
      "        - $ref: '../../outside.yaml#/p'",
      "        - $ref: '#/components/parameters/Missing'",
      "        - $ref: 'shared.yaml#/nothing'",
      "        - $ref: 'gone.yaml#/p'",
      '        - name: kept',
      '          in: query',
      '          schema: { type: string }',
      '      responses:',
      "        '200': { $ref: '#/components/responses/Loop' }",
      'components:',
      '  responses:',
      "    Loop: { $ref: '#/components/responses/Loop' }",
    ),
    'api/shared.yaml': 'other: 1\n',
  });
  await writeFile(join(dir, '..', 'outside.yaml'), lines('openapi: 3.1.0', 'info: { title: Secret, version: "1" }'));
  const files = new DataFiles(dir);
  const read = (file: string) => () => loadOpenApi(file, files, () => {});
  assert.throws(read('../outside.yaml'), { message: 'The OpenAPI file "../outside.yaml" points outside the content folder.' });
  assert.throws(read('api/../../outside.yaml'), { message: 'The OpenAPI file "api/../../outside.yaml" points outside the content folder.' });
  assert.throws(read(join(dir, '..', 'outside.yaml')), /is an absolute path/);
  assert.throws(read('https://example.com/openapi.yaml'), /is a web address/);

  const warnings: string[] = [];
  const model = loadOpenApi('api/openapi.yaml', files, (message) => warnings.push(message));
  assert.deepEqual(warnings, [
    'api/openapi.yaml:7: the $ref "../../outside.yaml#/p" points outside the content folder.',
    'api/openapi.yaml:8: the $ref "#/components/parameters/Missing" points to nothing in api/openapi.yaml.',
    'api/openapi.yaml:9: the $ref "shared.yaml#/nothing" points to nothing in api/shared.yaml.',
    `api/openapi.yaml:10: the $ref "gone.yaml#/p" points to api/gone.yaml, which isn't there.`,
    'api/openapi.yaml:15: the $ref "#/components/responses/Loop" leads back to itself.',
  ]);
  const [operation] = model.operations;
  assert.deepEqual(
    operation?.parameters.query.map((parameter) => parameter.name),
    ['kept'],
  );
  assert.deepEqual(operation?.responses, []);
});

// ---- Pages ---------------------------------------------------------------------------------------

test('one page per tag: an operation shows on each of its tags, the first being its home, and untagged ones go to "other"', () => {
  const { model } = load('shop.yaml');
  const plan = planPages(model, { file: 'shop.yaml', folder: '/reference/api/' });
  assert.equal(plan.folder, 'reference/api');
  assert.deepEqual(
    plan.pages.map((page) => [page.path, page.title, page.operations.map((shown) => `${shown.anchor}${shown.primary ? '' : ' (again)'}`)]),
    [
      ['reference/api/orders', 'Orders', ['listorders', 'createorder', 'getorder', 'delete-orders-id', 'orderpaid']],
      ['reference/api/payments', 'Payments', ['getorder (again)', 'pay']],
      ['reference/api/other', 'Other', ['getreceipt', 'put-avatars', 'get-health', 'post-newsletter']],
    ],
    'a tag no operation uses gets no page',
  );
  assert.equal(plan.pages[0]?.description, 'Everything about orders.');
  assert.equal(plan.pages[0]?.tag?.name, 'Orders');
  assert.equal(plan.pages[2]?.tag, undefined);
  assert.deepEqual(
    plan.links.map((link) => `${link.operation.key} ${link.path}#${link.anchor}`),
    [
      'GET /orders reference/api/orders#listorders',
      'POST /orders reference/api/orders#createorder',
      'GET /orders/{id} reference/api/orders#getorder',
      'DELETE /orders/{id} reference/api/orders#delete-orders-id',
      'GET /orders/{id}/receipt reference/api/other#getreceipt',
      'POST /payments reference/api/payments#pay',
      'PUT /avatars reference/api/other#put-avatars',
      'GET /health reference/api/other#get-health',
      'POST orderPaid reference/api/orders#orderpaid',
      'POST newsletter reference/api/other#post-newsletter',
    ],
  );
});

test('one page per operation, at its operationId or its method and path', () => {
  const { model } = load('shop.yaml');
  const plan = planPages(model, { file: 'shop.yaml', folder: 'api', per: 'operation' });
  assert.deepEqual(
    plan.pages.map((page) => [page.path, page.title, page.operations.map((shown) => shown.anchor)]),
    [
      ['api/listorders', 'List orders', ['listorders']],
      ['api/createorder', 'Create an order', ['createorder']],
      ['api/getorder', 'Get an order', ['getorder']],
      ['api/delete-orders-id', 'Delete an order', ['delete-orders-id']],
      ['api/getreceipt', 'Get a receipt', ['getreceipt']],
      ['api/pay', 'Pay', ['pay']],
      ['api/put-avatars', 'Upload an avatar', ['put-avatars']],
      ['api/get-health', 'Health', ['get-health']],
      ['api/orderpaid', 'An order was paid', ['orderpaid']],
      ['api/post-newsletter', 'Newsletter sent', ['post-newsletter']],
    ],
  );
  assert.equal(plan.pages[2]?.tag?.name, 'Orders', "a page per operation carries the operation's first tag");
});

test('two pages with the same address stop with an error naming both; anchors on a page stay unique', async () => {
  const spec = (...paths: string[]) => lines('openapi: 3.1.0', 'info: { title: T, version: "1" }', 'paths:', ...paths);
  const dir = await folder({
    'other.yaml': spec('  /a:', '    get: { tags: [Other], responses: {} }', '  /b:', '    get: { responses: {} }'),
    'tags.yaml': spec('  /a:', '    get: { tags: [Orders], responses: {} }', '  /b:', "    get: { tags: ['orders!'], responses: {} }"),
    'ops.yaml': spec('  /items:', '    get: { responses: {} }', '  /x:', '    get: { operationId: get-items, responses: {} }'),
    'anchors.yaml': spec('  /a-b:', '    get: { tags: [X], responses: {} }', '  /a/b:', '    get: { tags: [X], responses: {} }'),
  });
  const plan = (file: string, per?: 'operation') => planPages(load(file, dir).model, { file, folder: 'api', ...(per ? { per } : {}) });
  assert.throws(() => plan('other.yaml'), {
    message: 'other.yaml: the tag "Other" and the operations with no tag would both get the page api/other/. Rename the tag, or give those operations a tag.',
  });
  assert.throws(() => plan('tags.yaml'), { message: 'tags.yaml: the tag "Orders" and the tag "orders!" would both get the page api/orders/. Rename one of the tags.' });
  assert.throws(() => plan('ops.yaml', 'operation'), {
    message:
      'ops.yaml: the operation GET /items and the operation GET /x (operationId "get-items") would both get the page api/get-items/. Give one of them an operationId of its own.',
  });
  assert.deepEqual(
    plan('ops.yaml').pages.map((page) => page.operations.map((shown) => shown.anchor)),
    [['get-items', 'get-items-1']],
  );
  assert.deepEqual(
    plan('anchors.yaml').pages.map((page) => page.operations.map((shown) => shown.anchor)),
    [['get-a-b', 'get-a-b-1']],
  );
});

test('HTML in descriptions is shown as text, with one warning for each file, at the first one, however many pages and entries show them', async () => {
  const dir = await folder({
    'plainnib.json': JSON.stringify({
      title: 'Shop',
      openapi: [
        { file: 'api/shop.yaml', folder: 'by-tag' },
        { file: 'api/shop.yaml', folder: 'by-operation', per: 'operation' },
        { file: 'api/plain.yaml', folder: 'plain' },
      ],
    }),
    'index.md': '# Home\n',
    'api/shop.yaml': lines(
      'openapi: 3.1.0',
      'info: { title: Shop, version: "1" }',
      'tags:',
      '  - name: Orders',
      '    description: Orders <b>placed</b> in the shop.',
      'paths:',
      '  /orders:',
      '    get:',
      '      tags: [Orders]',
      '      description: |',
      '        Lists orders.',
      '',
      '        <details>Older ones too.</details>',
      '      responses:',
      "        '200': { description: 'A list, <i>newest</i> first.' }",
      '    post:',
      '      tags: [Orders]',
      '      description: Write `<b>` in code for bold, and a < b is no tag.',
      '      responses:',
      "        '201': { description: 'A list, <i>newest</i> first.' }",
    ),
    'api/plain.yaml': lines('openapi: 3.1.0', 'info: { title: Plain, version: "1", description: "No HTML here, only *Markdown*." }', 'paths: {}'),
  });
  const site = await buildSite(dir);
  // Three different descriptions, the same text counted once, and the first on line 5; none for code or a lone <.
  assert.deepEqual(site.warnings, ['api/shop.yaml:5: 3 descriptions have HTML in them, which pages show as text. Write Markdown instead.']);
  const page = /<div class="prose">([^]*?)<\/div>\n<\/article>/.exec(String(site.files.get('by-tag/orders/index.html')?.data))?.[1] ?? '';
  assert.match(page, /Orders &#x3C;b>placed&#x3C;\/b> in the shop\./);
  assert.match(page, /&#x3C;details>Older ones too\.&#x3C;\/details>/);
  assert.match(page, /A list, &#x3C;i>newest&#x3C;\/i> first\./);
  assert.doesNotMatch(page, /<b>placed|<details>Older|<i>newest/);
});

test('findOperation finds an operation by operationId, or by method and path', () => {
  const { model } = load('shop.yaml');
  assert.equal(findOperation(model, 'getOrder')?.key, 'GET /orders/{id}');
  assert.equal(findOperation(model, ' delete /orders/{id} ')?.key, 'DELETE /orders/{id}');
  assert.equal(findOperation(model, 'POST orderPaid')?.isWebhook, true);
  assert.equal(findOperation(model, 'GET /nowhere'), undefined);
});

// ---- Samples -------------------------------------------------------------------------------------

test('samples: a GET with query, header and cookie parameters and a token', () => {
  const { model } = load('shop.yaml');
  const sample = samples(op(model, 'GET /orders'), model);
  const url = 'https://eu.shop.example/v2/orders?status=open&status=paid&filter%5Bcustomer%5D=c%201';
  assert.equal(
    sample.curl,
    [`curl '${url}' \\`, `  -H "Authorization: Bearer $TOKEN" \\`, "  -H 'X-Request-Id: f81d4fae-7dec-11d0-a765-00a0c91e6bf6' \\", "  --cookie 'session=abc'"].join('\n'),
  );
  assert.equal(
    sample.javascript,
    [
      '// Uses fetch, built into Node.js 18 and later.',
      '',
      `const response = await fetch('${url}', {`,
      '  headers: {',
      "    Authorization: 'Bearer ' + process.env.TOKEN,",
      "    'X-Request-Id': 'f81d4fae-7dec-11d0-a765-00a0c91e6bf6',",
      "    Cookie: 'session=abc',",
      '  },',
      '});',
      'console.log(response.status, await response.text());',
    ].join('\n'),
  );
  assert.equal(
    sample.python,
    [
      '# Uses the requests package: pip install requests',
      'import os',
      '',
      'import requests',
      '',
      'response = requests.get(',
      `    "${url}",`,
      '    headers={',
      '        "Authorization": "Bearer " + os.environ["TOKEN"],',
      '        "X-Request-Id": "f81d4fae-7dec-11d0-a765-00a0c91e6bf6",',
      '    },',
      '    cookies={',
      '        "session": "abc",',
      '    },',
      ')',
      'print(response.status_code, response.text)',
    ].join('\n'),
  );
});

test('samples: a JSON body made from the schema, without read-only fields and stopping where it refers to itself', () => {
  const { model } = load('shop.yaml');
  const sample = samples(op(model, 'POST /orders'), model);
  const body = { status: 'open', lines: [{ sku: 'ABC', quantity: 1 }], note: 'string' };
  assert.equal(
    sample.curl,
    [
      "curl -X POST 'https://eu.shop.example/v2/orders' \\",
      '  -H "X-API-Key: $API_KEY" \\',
      "  -H 'Content-Type: application/json' \\",
      `  -d '${JSON.stringify(body, null, 2)}'`,
    ].join('\n'),
  );
  assert.match(sample.javascript, /^ {4}'X-API-Key': process\.env\.API_KEY,$/m);
  assert.match(sample.javascript, /body: JSON\.stringify\(\{\n {4}status: 'open',\n {4}lines: \[\n {6}\{\n {8}sku: 'ABC',/);
  assert.match(sample.python, /json=\{\n {8}"status": "open",\n {8}"lines": \[\n {12}\{\n {16}"sku": "ABC",\n {16}"quantity": 1,\n {12}\},\n {8}\],\n {8}"note": "string",\n {4}\},/);

  // A webhook's body comes from the API, so its read-only fields are in it.
  assert.match(samples(op(model, 'POST orderPaid'), model).curl, /"id": "string",\n {2}"status": "open"/);
});

test('samples: an API key in the query, basic sign-in, a form body and a file upload', () => {
  const { model } = load('shop.yaml');
  const byId = samples(op(model, 'GET /orders/{id}'), model);
  assert.equal(byId.curl, "curl 'https://eu.shop.example/v2/orders/ord_1' \\\n  --url-query \"api_key=$API_KEY\"");
  assert.match(byId.javascript, /const url = new URL\('https:\/\/eu\.shop\.example\/v2\/orders\/ord_1'\);\nurl\.searchParams\.set\('api_key', process\.env\.API_KEY\);\n\nconst response = await fetch\(url\);/);
  assert.match(byId.python, /params=\{\n {8}"api_key": os\.environ\["API_KEY"\],\n {4}\},/);

  const pay = samples(op(model, 'POST /payments'), model);
  assert.equal(
    pay.curl,
    [
      "curl -X POST 'https://pay.shop.example/payments' \\",
      '  -u "$USERNAME:$PASSWORD" \\',
      "  --data-urlencode 'amount=5' \\",
      "  --data-urlencode 'note=it'\\''s paid; rm -rf ~' \\",
      "  --data-urlencode 'items=a' \\",
      "  --data-urlencode 'items=b'",
    ].join('\n'),
  );
  assert.match(pay.javascript, /Authorization: 'Basic ' \+ btoa\(process\.env\.USERNAME \+ ':' \+ process\.env\.PASSWORD\),/);
  assert.match(pay.javascript, /body: new URLSearchParams\(\[\n {4}\['amount', '5'\],\n {4}\['note', 'it\\'s paid; rm -rf ~'\],/);
  assert.match(pay.python, /auth=\(os\.environ\["USERNAME"\], os\.environ\["PASSWORD"\]\),\n {4}data=\{\n {8}"amount": "5",\n {8}"note": "it's paid; rm -rf ~",\n {8}"items": \[/);

  const upload = samples(op(model, 'PUT /avatars'), model);
  assert.equal(
    upload.curl,
    [
      "curl -X PUT 'https://eu.shop.example/v2/avatars' \\",
      '  -H "Authorization: Bearer $TOKEN" \\',
      "  --form-string 'name=Me' \\",
      "  -F 'avatar=@path/to/file' \\",
      `  --form-string 'meta={"size":0}'`,
    ].join('\n'),
  );
  assert.match(upload.javascript, /^import \{ readFile \} from 'node:fs\/promises';$/m);
  assert.match(upload.javascript, /form\.append\('avatar', new Blob\(\[await readFile\('path\/to\/file'\)\]\), 'file'\);/);
  assert.match(upload.python, /files=\{\n {8}"avatar": open\("path\/to\/file", "rb"\),\n {4}\},/);
});

test('samples: path and query styles, JSON in the query, a client certificate and no sign-in', () => {
  const { model: legacy } = load('legacy.json');
  assert.equal(
    samples(op(legacy, 'GET /pets/{petId}'), legacy).curl,
    "curl 'http://localhost:8080/api/pets/.0?fields=name,tag&near=%7B%22lat%22%3A1%7D' \\\n  -H \"X-Key: $API_KEY\"",
  );
  const { model } = load('shop.yaml');
  assert.equal(samples(op(model, 'GET /health'), model).curl, "curl 'https://eu.shop.example/v2/health' \\\n  --cert client.crt --key client.key");
  assert.match(samples(op(model, 'GET /health'), model).python, /cert=\("client\.crt", "client\.key"\),/);
  const deleted = samples(op(model, 'DELETE /orders/{id}'), model);
  assert.equal(deleted.curl, "curl -X DELETE 'https://eu.shop.example/v2/orders/ord_1'");
  assert.equal(deleted.python, '# Uses the requests package: pip install requests\nimport requests\n\nresponse = requests.delete("https://eu.shop.example/v2/orders/ord_1")\nprint(response.status_code, response.text)');
});

const HOSTILE = lines(
  'openapi: 3.1.0',
  'info: { title: T, version: "1" }',
  `servers: [{ url: "https://api.example.com/it's" }]`,
  'components:',
  '  securitySchemes:',
  `    key: { type: apiKey, in: query, name: "k'$(id)" }`,
  'security: [{ key: [] }]',
  'paths:',
  '  /run/{cmd}:',
  '    post:',
  '      parameters:',
  `        - { name: cmd, in: path, schema: { type: string }, example: "x'; rm -rf / #" }`,
  '        - { name: X-Note, in: header, required: true, schema: { type: string }, example: "$(whoami) `id` \\"q\\" \\\\ ! \\u001b[31m" }',
  '        - { name: q, in: query, required: true, schema: { type: string }, example: "a&b=c" }',
  '      requestBody:',
  '        content:',
  '          application/json:',
  `            example: { text: "'; echo pwned; '", line: "a\\nb", "__proto__": { polluted: true } }`,
  '      responses: {}',
  '  /upload:',
  '    post:',
  '      security: []',
  '      requestBody:',
  '        content:',
  '          multipart/form-data:',
  '            schema:',
  '              type: object',
  '              properties:',
  '                "a=@/etc/passwd;x": { type: string, example: "@/etc/hosts" }',
  '                "f;type=x": { type: string, format: binary }',
  '      responses: {}',
);

test('samples quote hostile values so the shell sees them as text', { skip: process.platform === 'win32' }, async () => {
  const dir = await folder({ 'api.yaml': HOSTILE });
  const { model } = load('api.yaml', dir);
  const env = { PATH: process.env.PATH ?? '', API_KEY: 'KEY', TOKEN: 'TOK' };
  /** The arguments the shell passes to curl. */
  const curlArgs = (sample: CodeSamples): string[] => {
    const script = `curl() { for arg in "$@"; do printf '%s\\0' "$arg"; done; }\n${sample.curl}\n`;
    return execFileSync('sh', ['-c', script], { env, encoding: 'utf8' }).split('\0').slice(0, -1);
  };
  const run = samples(op(model, 'POST /run/{cmd}'), model);
  assert.deepEqual(curlArgs(run), [
    '-X',
    'POST',
    "https://api.example.com/it's/run/x'%3B%20rm%20-rf%20%2F%20%23?q=a%26b%3Dc",
    '--url-query',
    "k'$(id)=KEY",
    '-H',
    'X-Note: $(whoami) `id` "q" \\ ! [31m',
    '-H',
    'Content-Type: application/json',
    '-d',
    JSON.stringify({ text: "'; echo pwned; '", line: 'a\nb', ['__proto__']: { polluted: true } }, null, 2),
  ]);
  assert.doesNotMatch(run.curl, /\u001b/, 'control characters are left out of shell words');

  const upload = samples(op(model, 'POST /upload'), model);
  assert.deepEqual(curlArgs(upload), ['-X', 'POST', 'https://api.example.com/it\'s/upload', '--form-string', 'a%3D%40%2Fetc%2Fpasswd%3Bx=@/etc/hosts', '-F', 'f%3Btype%3Dx=@path/to/file']);
});

/** Runs a JavaScript sample with a stand-in for fetch, and returns what it would send. */
async function runJavaScript(sample: CodeSamples): Promise<{ url: string; method?: string; headers?: Record<string, string>; body?: unknown }> {
  const dir = await mkdtemp(join(scratch, 'js-'));
  await mkdir(join(dir, 'path', 'to'), { recursive: true });
  await writeFile(join(dir, 'path', 'to', 'file'), 'contents');
  const stub = [
    'globalThis.fetch = async (url, init = {}) => {',
    '  let body = init.body;',
    "  if (body instanceof FormData) body = [...body.entries()].map(([k, v]) => [k, typeof v === 'string' ? v : 'file']);",
    '  else if (body instanceof URLSearchParams) body = [...body.entries()];',
    "  else if (body !== undefined && typeof body !== 'string') body = 'file';",
    '  process.stdout.write(JSON.stringify({ url: String(url), method: init.method, headers: init.headers, body }) + "\\n");',
    "  return { status: 200, text: async () => '' };",
    '};',
  ].join('\n');
  await writeFile(join(dir, 'sample.mjs'), `${stub}\n${sample.javascript}\n`);
  const output = execFileSync(process.execPath, ['sample.mjs'], {
    cwd: dir,
    env: { API_KEY: 'KEY', TOKEN: 'TOK', USERNAME: 'me', PASSWORD: 'pw' },
    encoding: 'utf8',
  });
  return JSON.parse(output.split('\n')[0] ?? '');
}

test('JavaScript samples run, and send the hostile values as text', async () => {
  const dir = await folder({ 'api.yaml': HOSTILE });
  const { model } = load('api.yaml', dir);
  const sent = await runJavaScript(samples(op(model, 'POST /run/{cmd}'), model));
  const url = new URL(sent.url);
  assert.equal(url.pathname, "/it's/run/x'%3B%20rm%20-rf%20%2F%20%23");
  assert.equal(url.searchParams.get('q'), 'a&b=c');
  assert.equal(url.searchParams.get("k'$(id)"), 'KEY');
  assert.deepEqual(sent.headers, { 'X-Note': '$(whoami) `id` "q" \\ ! \u001b[31m', 'Content-Type': 'application/json' });
  const body = JSON.parse(String(sent.body));
  assert.deepEqual(Object.keys(body), ['text', 'line', '__proto__'], 'a __proto__ key stays an ordinary key');
  assert.equal(body.text, "'; echo pwned; '");
  assert.equal(body.line, 'a\nb');

  const upload = await runJavaScript(samples(op(model, 'POST /upload'), model));
  assert.deepEqual(upload.body, [
    ['a=@/etc/passwd;x', '@/etc/hosts'],
    ['f;type=x', 'file'],
  ]);

  const { model: shop } = load('shop.yaml');
  const pay = await runJavaScript(samples(op(shop, 'POST /payments'), shop));
  assert.equal(pay.headers?.Authorization, `Basic ${btoa('me:pw')}`);
  assert.deepEqual(pay.body, [
    ['amount', '5'],
    ['note', "it's paid; rm -rf ~"],
    ['items', 'a'],
    ['items', 'b'],
  ]);
  for (const operation of shop.operations) await runJavaScript(samples(operation, shop));
});

const hasPython = spawnSync('python3', ['--version']).status === 0;

test('Python samples run, and send the hostile values as text', { skip: !hasPython && 'python3 is not installed' }, async () => {
  const dir = await mkdtemp(join(scratch, 'py-'));
  await mkdir(join(dir, 'path', 'to'), { recursive: true });
  await writeFile(join(dir, 'path', 'to', 'file'), 'contents');
  // A stand-in for the requests package that prints what it would send.
  await writeFile(
    join(dir, 'requests.py'),
    [
      'import json',
      'class Response:',
      '    status_code = 200',
      '    text = ""',
      'def request(method, url, **options):',
      '    if "files" in options: options["files"] = sorted(options["files"])',
      '    if hasattr(options.get("data"), "read"): options["data"] = "file"',
      '    print(json.dumps({"method": method, "url": url, **options}))',
      '    return Response()',
      'def get(url, **options): return request("GET", url, **options)',
      'def post(url, **options): return request("POST", url, **options)',
      'def put(url, **options): return request("PUT", url, **options)',
      'def patch(url, **options): return request("PATCH", url, **options)',
      'def delete(url, **options): return request("DELETE", url, **options)',
      'def head(url, **options): return request("HEAD", url, **options)',
      'def options(url, **options): return request("OPTIONS", url, **options)',
    ].join('\n'),
  );
  const runPython = async (sample: CodeSamples) => {
    await writeFile(join(dir, 'sample.py'), sample.python);
    const output = execFileSync('python3', ['sample.py'], { cwd: dir, env: { PATH: process.env.PATH ?? '', API_KEY: 'KEY', TOKEN: 'TOK', USERNAME: 'me', PASSWORD: 'pw' }, encoding: 'utf8' });
    return JSON.parse(output.split('\n')[0] ?? '') as Record<string, unknown>;
  };
  const hostile = await folder({ 'api.yaml': HOSTILE });
  const { model } = load('api.yaml', hostile);
  const sent = await runPython(samples(op(model, 'POST /run/{cmd}'), model));
  assert.equal(sent.url, "https://api.example.com/it's/run/x'%3B%20rm%20-rf%20%2F%20%23?q=a%26b%3Dc");
  assert.deepEqual(sent.params, { "k'$(id)": 'KEY' });
  assert.deepEqual(sent.headers, { 'X-Note': '$(whoami) `id` "q" \\ ! \u001b[31m', 'Content-Type': 'application/json' });
  assert.deepEqual(Object.keys(sent.json as object), ['text', 'line', '__proto__']);
  assert.equal((sent.json as { line: string }).line, 'a\nb');

  const { model: shop } = load('shop.yaml');
  const pay = await runPython(samples(op(shop, 'POST /payments'), shop));
  assert.deepEqual(pay.auth, ['me', 'pw']);
  assert.deepEqual(pay.data, { amount: '5', note: "it's paid; rm -rf ~", items: ['a', 'b'] });
  for (const operation of shop.operations) await runPython(samples(operation, shop));
});

test('values that hold themselves (YAML aliases) and schemas that refer to themselves still give samples', async () => {
  const dir = await folder({
    'api.yaml': lines(
      'openapi: 3.1.0',
      'info: { title: T, version: "1" }',
      'paths:',
      '  /loop:',
      '    post:',
      '      parameters:',
      '        - name: q',
      '          in: query',
      '          required: true',
      '          schema: { type: array }',
      '          example: &loop [1, *loop]',
      '      requestBody:',
      '        content:',
      '          application/json:',
      "            schema: { $ref: '#/components/schemas/Node' }",
      '      responses: {}',
      'components:',
      '  schemas:',
      '    Node:',
      '      type: object',
      '      properties:',
      '        name: { type: string }',
      "        children: { type: array, items: { $ref: '#/components/schemas/Node' } }",
    ),
  });
  const { model } = load('api.yaml', dir);
  const operation = op(model, 'POST /loop');
  const sample = samples(operation, model);
  assert.match(sample.curl, /'https:\/\/api\.example\.com\/loop\?q=1&q=' /, 'a file without servers gets a placeholder address');
  assert.match(sample.curl, /-d '\{\n {2}"name": "string",\n {2}"children": \[\]\n\}'/);
  const data = tryItData(operation, model);
  assert.deepEqual(data?.parameters[0]?.example, [1, null]);
  assert.doesNotThrow(() => tryItJson(data!));
});

// ---- "Try it" ------------------------------------------------------------------------------------

test('"Try it" data is plain JSON with each parameter, body and sign-in the panel needs, and no secrets', () => {
  const { model } = load('shop.yaml');
  const data = tryItData(op(model, 'GET /orders'), model);
  assert.ok(data);
  assert.deepEqual(JSON.parse(JSON.stringify(data)), data, 'it survives JSON unchanged');
  assert.equal(data.method, 'GET');
  assert.equal(data.path, '/orders');
  assert.deepEqual(data.servers, [
    { url: 'https://{region}.shop.example/{base}', description: 'Production <b>servers</b>', variables: [{ name: 'region', default: 'eu', enum: ['eu', 'us'] }, { name: 'base', default: 'v2' }] },
    { url: '/v2', description: 'The same host as these docs', variables: [] },
  ]);
  assert.deepEqual(
    data.parameters.map((parameter) => [parameter.name, parameter.in, parameter.required, parameter.type, parameter.style, parameter.explode, parameter.example]),
    [
      ['limit', 'query', false, 'integer', 'form', true, 20],
      ['cursor', 'query', false, 'string', 'form', true, 'string'],
      ['status', 'query', true, 'array', 'form', true, ['open', 'paid']],
      ['filter', 'query', true, 'object', 'deepObject', true, { customer: 'c 1' }],
      ['tags', 'query', false, 'array', 'pipeDelimited', false, ['string']],
      ['legacy', 'query', false, 'string', 'form', true, 'string'],
      ['X-Request-Id', 'header', true, 'string', 'simple', false, 'f81d4fae-7dec-11d0-a765-00a0c91e6bf6'],
      ['session', 'cookie', true, 'string', 'form', true, 'abc'],
    ],
  );
  assert.equal(data.parameters[2]?.itemType, 'string');
  assert.deepEqual(data.parameters[0]?.enum, undefined);
  assert.equal(data.parameters[6]?.format, 'uuid');
  assert.deepEqual(data.security, [[{ name: 'bearer', scopes: [], type: 'http', scheme: 'bearer', bearerFormat: 'JWT' }]]);
  const json = tryItJson(data);
  assert.doesNotMatch(json, /</, 'no text from the file can end the script it sits in');
  assert.deepEqual(JSON.parse(json), data);

  const create = tryItData(op(model, 'POST /orders'), model);
  assert.deepEqual(
    create?.body?.content.map((media) => [media.type, media.kind]),
    [
      ['application/json', 'json'],
      ['application/xml', 'other'],
    ],
    'JSON comes first',
  );
  assert.equal(create?.body?.required, true);
  assert.deepEqual(JSON.parse(create?.body?.content[0]?.example ?? ''), { status: 'open', lines: [{ sku: 'ABC', quantity: 1 }], note: 'string' });
  assert.equal(create?.body?.content[1]?.example, '');
  assert.deepEqual(create?.security, [
    [{ name: 'apiKeyHeader', scopes: [], type: 'apiKey', in: 'header', parameter: 'X-API-Key' }],
    [
      {
        name: 'oauth',
        scopes: ['orders:write'],
        type: 'oauth2',
        flows: [{ type: 'authorizationCode', authorizationUrl: 'https://shop.example/oauth/authorize', tokenUrl: 'https://shop.example/oauth/token' }],
      },
    ],
  ]);

  assert.deepEqual(tryItData(op(model, 'POST /payments'), model)?.body?.content, [
    {
      type: 'application/x-www-form-urlencoded',
      kind: 'form',
      example: '',
      fields: [
        { name: 'amount', type: 'integer', required: true, file: false, example: '5' },
        { name: 'note', type: 'string', required: false, file: false, example: "it's paid; rm -rf ~" },
        { name: 'items', type: 'array', required: false, file: false, example: '["a","b"]' },
      ],
    },
  ]);
  assert.deepEqual(tryItData(op(model, 'PUT /avatars'), model)?.body?.content[0]?.fields, [
    { name: 'name', type: 'string', required: false, file: false, example: 'Me' },
    { name: 'avatar', type: 'string', required: false, file: true },
    { name: 'meta', type: 'object', required: false, file: false, example: '{"size":0}' },
  ]);
  assert.deepEqual(tryItData(op(model, 'POST /payments'), model)?.security, [
    [{ name: 'basic', scopes: [], type: 'http', scheme: 'basic' }],
    [{ name: 'apiKeyCookie', scopes: [], type: 'apiKey', in: 'cookie', parameter: 'key' }],
  ]);
  assert.deepEqual(tryItData(op(model, 'GET /health'), model)?.security, [
    [{ name: 'mtls', scopes: [], type: 'mutualTLS' }],
    [{ name: 'openid', scopes: [], type: 'openIdConnect', url: 'https://shop.example/.well-known/openid-configuration' }],
    [],
  ]);
  assert.deepEqual(tryItData(op(model, 'DELETE /orders/{id}'), model)?.security, []);
  assert.equal(tryItData(op(model, 'POST orderPaid'), model), undefined, 'webhooks have no panel');
});
