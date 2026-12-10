import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
// The browser script is plain JavaScript with JSDoc types, checked on its own by `npm run check`.
import * as tryIt from '../assets/try-it.js';
import { loadOpenApi } from '../src/openapi/load.ts';
import type { ApiModel } from '../src/openapi/model.ts';
import { samples } from '../src/openapi/samples.ts';
import { tryItData, type TryItOperation, type TryItParameter } from '../src/openapi/try-it.ts';
import { DataFiles } from '../src/schema/files.ts';

type Built = { url: string; display: string; init: RequestInit & { method: string; headers: Headers } };
type Problem = { problem: string; useCurl?: boolean };

const { buildRequest, checkServer, defaultSignIn, fillServer, formatBody, isTextType, startText } = tryIt as {
  buildRequest(op: TryItOperation, values?: object): Built | Problem;
  checkServer(address: string): { url: string } | Problem;
  defaultSignIn(op: TryItOperation): number;
  fillServer(server: TryItOperation['servers'][number], values?: Record<string, string>): string;
  formatBody(contentType: string, bytes: Uint8Array, truncated?: boolean): { text?: string; note?: string };
  isTextType(type: string): boolean;
  startText(example: unknown, type: string, json?: boolean): string;
};

const FIXTURES = new URL('./fixtures/openapi/', import.meta.url).pathname;
const SOURCE = new URL('../assets/try-it.js', import.meta.url);

let shop: ApiModel | undefined;
function fromShop(key: string): TryItOperation {
  shop ??= loadOpenApi('shop.yaml', new DataFiles(FIXTURES), () => {});
  const operation = shop.operations.find((candidate) => candidate.key === key);
  assert.ok(operation, `no operation ${key}`);
  const data = tryItData(operation, shop);
  assert.ok(data);
  return data;
}

/** An operation on https://api.example.com with the given parts. */
function operation(parts: Partial<TryItOperation> = {}): TryItOperation {
  return { method: 'GET', path: '/things', servers: [{ url: 'https://api.example.com/v1', variables: [] }], parameters: [], security: [], ...parts };
}

function parameter(name: string, where: TryItParameter['in'], parts: Partial<TryItParameter> = {}): TryItParameter {
  const style = where === 'query' || where === 'cookie' ? 'form' : 'simple';
  return { name, in: where, required: false, deprecated: false, style, explode: style === 'form', allowReserved: false, type: 'string', ...parts };
}

function built(result: Built | Problem): Built {
  assert.ok(!('problem' in result), `expected a request, got: ${'problem' in result ? result.problem : ''}`);
  return result;
}

function problem(result: Built | Problem): Problem {
  assert.ok('problem' in result, `expected a problem, got a request to ${'url' in result ? result.url : ''}`);
  return result;
}

/** The query of a request, decoded, as `name=value` lines. */
function query(result: Built | Problem): string[] {
  return [...new URL(built(result).url).searchParams].map(([name, value]) => `${name}=${value}`);
}

// ---- Servers -------------------------------------------------------------------------------------

test('only full https:// addresses, or http:// on this computer, are allowed', () => {
  for (const address of ['https://api.example.com', 'https://api.example.com:8443/v1/', 'HTTPS://API.EXAMPLE.COM/v1', ' https://api.example.com ']) {
    assert.ok('url' in checkServer(address), address);
  }
  for (const address of ['http://localhost', 'http://localhost:8080/v1', 'http://127.0.0.1:9000', 'http://[::1]:8080', 'http://LOCALHOST:1']) {
    assert.ok('url' in checkServer(address), address);
  }
  const refused: [string, RegExp][] = [
    ['', /Choose a server/],
    ['/v2', /“\/v2” isn't a full address.*sign-in values can't reach this site/],
    ['v2/orders', /isn't a full address/],
    ['//api.example.com', /isn't a full address/],
    ['localhost:8080', /isn't a full address/],
    ['http://api.example.com', /isn't https:\/\//],
    ['http://localhost.example.com', /isn't https:\/\//],
    ['http://127.0.0.1.example.com:80', /isn't https:\/\//],
    ['http://10.0.0.1', /isn't https:\/\//],
    ['javascript:alert(1)', /not “javascript:” ones/],
    ['JavaScript:alert(1)', /not “javascript:” ones/],
    ['data:text/html,<script>alert(1)</script>', /not “data:” ones/],
    ['ftp://files.example.com', /not “ftp:” ones/],
    ['file:///etc/passwd', /not “file:” ones/],
    ['https://', /isn't a valid address/],
  ];
  for (const [address, message] of refused) {
    const result = checkServer(address);
    assert.ok('problem' in result, `${address} is refused`);
    assert.match(result.problem, message, address);
  }
});

test('an address with a user name or password is refused without repeating them', () => {
  for (const address of ['https://user:hunter2@api.example.com', 'https://hunter2@api.example.com/v1', 'http://user:hunter2@localhost:8080', 'https://user:hunter2@']) {
    const result = checkServer(address);
    assert.ok('problem' in result, address);
    assert.doesNotMatch(result.problem, /hunter2/, 'the message never shows the password');
  }
});

test('server variables are filled in, and the address is checked after', () => {
  const server = { url: 'https://{region}.api.example.com/{base}', variables: [{ name: 'region', default: 'eu', enum: ['eu', 'us'] }, { name: 'base', default: 'v2' }] };
  assert.equal(fillServer(server), 'https://eu.api.example.com/v2');
  assert.equal(fillServer(server, { region: 'us', base: 'v3' }), 'https://us.api.example.com/v3');
  assert.equal(fillServer(server, { constructor: 'x' }), 'https://eu.api.example.com/v2', "only the values' own names count");
  assert.equal(fillServer({ url: 'https://{unknown}.example.com', variables: [] }), 'https://{unknown}.example.com');

  const op = operation({ servers: [server] });
  assert.equal(built(buildRequest(op, { variables: { region: 'us' } })).url, 'https://us.api.example.com/v2/things');
  assert.match(problem(buildRequest(operation({ servers: [{ url: 'https://{tenant}.example.com', variables: [] }] }))).problem, /\{tenant\}.*nothing fills it in/);

  // A variable can't turn the address into one the panel refuses.
  const scheme = { url: '{scheme}://api.example.com', variables: [{ name: 'scheme', default: 'https' }] };
  assert.ok(built(buildRequest(operation({ servers: [scheme] }))));
  assert.match(problem(buildRequest(operation({ servers: [scheme] }), { variables: { scheme: 'http' } })).problem, /isn't https/);
  assert.match(problem(buildRequest(operation({ servers: [scheme] }), { variables: { scheme: 'javascript' } })).problem, /not “javascript:”/);
});

test('the shop file: a relative server is refused, another address can be typed instead', () => {
  const op = fromShop('GET /orders/{id}');
  const values = { parameters: { path: { id: 'ord_1' } }, credentials: { apiKeyQuery: { key: 'k' } } };
  assert.equal(built(buildRequest(op, values)).url, 'https://eu.shop.example/v2/orders/ord_1?api_key=k');
  assert.match(problem(buildRequest(op, { ...values, server: 1 })).problem, /“\/v2” isn't a full address/);
  assert.equal(built(buildRequest(op, { ...values, server: -1, address: 'http://127.0.0.1:4999/api/' })).url, 'http://127.0.0.1:4999/api/orders/ord_1?api_key=k');
  assert.match(problem(buildRequest(op, { ...values, server: -1, address: '' })).problem, /Choose a server/);
  assert.match(problem(buildRequest(operation({ servers: [] }))).problem, /Choose a server/, 'no servers: an address must be typed');
});

test("the operation's path can't move the request to another host", () => {
  const op = operation({ servers: [{ url: 'https://api.example.com', variables: [] }], path: '@evil.example.com/steal' });
  const result = buildRequest(op);
  if ('url' in result) assert.equal(new URL(result.url).host, 'api.example.com');
  const odd = built(buildRequest(operation({ path: '//evil.example.com/x' })));
  assert.equal(new URL(odd.url).host, 'api.example.com');
});

// ---- Parameters ----------------------------------------------------------------------------------

test('path parameters are percent-encoded, in their style', () => {
  const op = operation({ path: '/files/{name}/{id}', parameters: [parameter('name', 'path', { required: true }), parameter('id', 'path', { required: true })] });
  assert.equal(built(buildRequest(op, { parameters: { path: { name: 'a/b c?#&', id: '1' } } })).url, 'https://api.example.com/v1/files/a%2Fb%20c%3F%23%26/1');
  assert.equal(new URL(built(buildRequest(op, { parameters: { path: { name: '../admin', id: '1' } } })).url).host, 'api.example.com');
  assert.match(problem(buildRequest(op, { parameters: { path: { name: 'x' } } })).problem, /Fill in “id”: it's required/);

  const styled = (style: string, explode: boolean, type: string, value: unknown) =>
    new URL(built(buildRequest(operation({ path: '/c/{color}', parameters: [parameter('color', 'path', { required: true, style, explode, type })] }), { parameters: { path: { color: value } } })).url).pathname;
  assert.equal(styled('simple', false, 'array', 'blue,black'), '/v1/c/blue,black');
  assert.equal(styled('label', false, 'array', 'blue,black'), '/v1/c/.blue,black');
  assert.equal(styled('label', true, 'array', 'blue,black'), '/v1/c/.blue.black');
  assert.equal(styled('matrix', false, 'array', 'blue,black'), '/v1/c/;color=blue,black');
  assert.equal(styled('matrix', true, 'array', 'blue,black'), '/v1/c/;color=blue;color=black');
  assert.equal(styled('simple', false, 'object', '{"R":100,"G":200}'), '/v1/c/R,100,G,200');
  assert.equal(styled('simple', true, 'object', '{"R":100,"G":200}'), '/v1/c/R=100,G=200');
  assert.equal(styled('matrix', true, 'object', '{"R":100,"G":200}'), '/v1/c/;R=100;G=200');
  assert.equal(styled('simple', false, 'integer', '5'), '/v1/c/5');
});

test('query parameters follow their style: form, spaceDelimited, pipeDelimited and deepObject', () => {
  const one = (parts: Partial<TryItParameter>, value: unknown) => {
    const op = operation({ parameters: [parameter('q', 'query', parts)] });
    return new URL(built(buildRequest(op, { parameters: { query: { q: value } } })).url).search;
  };
  assert.equal(one({ type: 'string' }, 'a b&c=d'), '?q=a%20b%26c%3Dd');
  assert.equal(one({ type: 'array', explode: true }, 'a, b ,c'), '?q=a&q=b&q=c');
  assert.equal(one({ type: 'array', explode: true }, ['a', 'b']), '?q=a&q=b', 'a list can be given as a list');
  assert.equal(one({ type: 'array', explode: true }, '["a,1", "b"]'), '?q=a%2C1&q=b', 'or as a JSON list, for values with commas');
  assert.equal(one({ type: 'array', explode: false }, 'a,b'), '?q=a,b');
  assert.equal(one({ type: 'array', explode: false }, '["a,1","b"]'), '?q=a%2C1,b', 'commas in values stay encoded');
  assert.equal(one({ type: 'array', style: 'spaceDelimited', explode: false }, 'a,b'), '?q=a%20b');
  assert.equal(one({ type: 'array', style: 'pipeDelimited', explode: false }, 'a,b'), '?q=a%7Cb');
  assert.equal(one({ type: 'array', style: 'pipeDelimited', explode: true }, 'a,b'), '?q=a&q=b');
  assert.equal(one({ type: 'object', explode: true }, '{"R":100,"G":"2 0"}'), '?R=100&G=2%200');
  assert.equal(one({ type: 'object', explode: false }, '{"R":100,"G":200}'), '?q=R,100,G,200');
  assert.equal(one({ type: 'object', style: 'deepObject', explode: true }, '{"R":100,"G":200}'), '?q%5BR%5D=100&q%5BG%5D=200');
  assert.equal(one({ type: 'object', style: 'deepObject', explode: true }, { a: { b: 'c' }, d: ['e', 'f'] }), '?q%5Ba%5D%5Bb%5D=c&q%5Bd%5D=e&q%5Bd%5D=f');
  assert.equal(one({ type: 'string', allowReserved: true }, 'a/b:c?d&e#f'), '?q=a/b:c?d%26e%23f', "allowReserved keeps only what can't break the query");
  assert.equal(one({ type: 'object', mediaType: 'application/json' }, '{"a": 1}'), '?q=%7B%22a%22%3A%201%7D', 'a parameter with a media type is sent as written');
  assert.equal(one({ type: 'string' }, ''), '', 'an empty value is not sent');
  assert.match(problem(buildRequest(operation({ parameters: [parameter('q', 'query', { type: 'object' })] }), { parameters: { query: { q: '{bad' } } })).problem, /“q” as a JSON object/);
  assert.match(problem(buildRequest(operation({ parameters: [parameter('q', 'query', { type: 'array' })] }), { parameters: { query: { q: '[bad' } } })).problem, /“q” as values separated by commas/);
});

test('the samples and the panel write every query style the same way', async () => {
  const values: [string, unknown, Record<string, unknown>][] = [
    ['a list', ['x', 'y z'], { type: 'array', items: { type: 'string' } }],
    ['an object', { R: 100, G: '2 0' }, { type: 'object' }],
    ['a value', 'a b', { type: 'string' }],
  ];
  const parameters: Record<string, unknown>[] = [];
  for (const style of ['form', 'spaceDelimited', 'pipeDelimited', 'deepObject']) {
    for (const explode of [true, false]) {
      for (const [, example, schema] of values) parameters.push({ name: 'q', in: 'query', required: true, style, explode, schema, example });
    }
  }
  parameters.push(
    { name: 'q', in: 'query', required: true, style: 'deepObject', explode: true, schema: { type: 'object' }, example: { a: { b: 'c' }, d: ['e', 'f'] } },
    { name: 'q', in: 'query', required: true, allowReserved: true, schema: { type: 'string' }, example: 'a/b:c?d&e[f]' },
    { name: 'q', in: 'query', required: true, allowReserved: true, explode: false, schema: { type: 'array', items: { type: 'string' } }, example: ['a/b', 'c:d'] },
    { name: 'q', in: 'query', required: true, allowReserved: true, content: { 'application/json': { schema: { type: 'object' }, example: { a: '/b' } } } },
    { name: 'q', in: 'query', required: true, content: { 'application/json': { schema: { type: 'object' }, example: { a: 1 } } } },
  );
  const paths = Object.fromEntries(parameters.map((parameter, i) => [`/p${i}`, { get: { parameters: [parameter], responses: { '200': { description: 'OK' } } } }]));
  const dir = await mkdtemp(join(tmpdir(), 'plainnib-styles-'));
  try {
    await writeFile(join(dir, 'api.json'), JSON.stringify({ openapi: '3.1.0', info: { title: 'T', version: '1' }, servers: [{ url: 'https://api.example.com' }], paths }));
    const model = loadOpenApi('api.json', new DataFiles(dir), () => {});
    for (const [i, operation] of model.operations.entries()) {
      const sample = /^curl (?:--globoff )?'([^']*)'/.exec(samples(operation, model).curl)?.[1] ?? '';
      const data = tryItData(operation, model);
      assert.ok(data);
      const [read] = data.parameters;
      assert.ok(read);
      const typed = startText(read.example, read.type, read.mediaType !== undefined);
      const panel = built(buildRequest(data, { parameters: { query: { q: typed } } })).url;
      assert.equal(new URL(sample).search, new URL(panel).search, `${JSON.stringify(parameters[i])}\nsample: ${sample}\npanel:  ${panel}`);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('the shop file: every query style together, required ones checked, cookies never sent', () => {
  const op = fromShop('GET /orders');
  const values = {
    parameters: {
      query: { limit: '', status: 'open,paid', filter: '{"customer":"c 1"}', tags: 'x,y', legacy: '' },
      header: { 'X-Request-Id': 'f81d4fae' },
      cookie: { session: 'abc' },
    },
    credentials: { bearer: { token: 't0ken' } },
  };
  const request = built(buildRequest(op, values));
  assert.equal(request.url, 'https://eu.shop.example/v2/orders?status=open&status=paid&filter%5Bcustomer%5D=c%201&tags=x%7Cy');
  assert.equal(request.init.headers.get('X-Request-Id'), 'f81d4fae');
  assert.equal(request.init.headers.get('Cookie'), null, 'a cookie parameter is never sent');
  assert.equal(request.init.credentials, 'omit', "the reader's own cookies aren't sent either");
  assert.match(problem(buildRequest(op, { ...values, parameters: { query: {}, header: {} } })).problem, /Fill in “status”, “filter” and “X-Request-Id”: they're required/);
  assert.match(problem(buildRequest(op, { parameters: { query: { status: 'open', filter: '{}', constructor: 'x' } } })).problem, /“X-Request-Id”/);
});

test('header parameters are sent in the simple style, and bad ones are refused', () => {
  const op = (parts: Partial<TryItParameter>) => operation({ parameters: [parameter('X-Things', 'header', parts)] });
  assert.equal(built(buildRequest(op({}), { parameters: { header: { 'X-Things': 'a b' } } })).init.headers.get('x-things'), 'a b');
  assert.equal(built(buildRequest(op({ type: 'array' }), { parameters: { header: { 'X-Things': 'a, b' } } })).init.headers.get('x-things'), 'a,b');
  assert.equal(built(buildRequest(op({ type: 'object' }), { parameters: { header: { 'X-Things': '{"a":1,"b":2}' } } })).init.headers.get('x-things'), 'a,1,b,2');
  assert.equal(built(buildRequest(op({ type: 'object', explode: true }), { parameters: { header: { 'X-Things': '{"a":1,"b":2}' } } })).init.headers.get('x-things'), 'a=1,b=2');
  assert.match(problem(buildRequest(op({}), { parameters: { header: { 'X-Things': 'a\nb' } } })).problem, /value for “X-Things” can't go in a header/);
  assert.match(problem(buildRequest(operation({ parameters: [parameter('Bad Name', 'header')] }), { parameters: { header: { 'Bad Name': 'x' } } })).problem, /“Bad Name” isn't a header name/);
});

test('fields start from the example: plain lists with commas, objects as JSON', () => {
  assert.equal(startText(['open', 'paid'], 'array'), 'open,paid');
  assert.equal(startText(['a,b', 'c'], 'array'), '["a,b","c"]');
  assert.equal(startText([{ a: 1 }], 'array'), '[{"a":1}]');
  assert.equal(startText({ customer: 'c 1' }, 'object'), '{"customer":"c 1"}');
  assert.equal(startText(20, 'integer'), '20');
  assert.equal(startText(true, 'boolean'), 'true');
  assert.equal(startText('abc', 'string', true), '"abc"', 'a parameter with a media type starts as JSON');
  assert.equal(startText(undefined, 'string'), '');
});

// ---- Bodies --------------------------------------------------------------------------------------

test('a JSON body is checked and sent with its media type', () => {
  const op = operation({ method: 'post', body: { required: true, content: [{ type: 'application/json', kind: 'json', example: '{}' }, { type: 'application/xml', kind: 'other', example: '' }] } });
  const request = built(buildRequest(op, { body: { type: 'application/json', text: '{"a": 1}' } }));
  assert.equal(request.init.method, 'POST');
  assert.equal(request.init.body, '{"a": 1}');
  assert.equal(request.init.headers.get('Content-Type'), 'application/json');
  assert.match(problem(buildRequest(op, { body: { type: 'application/json', text: '{"a": ' } })).problem, /The body isn't valid JSON/);
  assert.match(problem(buildRequest(op, { body: { type: 'application/json', text: '  ' } })).problem, /Fill in the body: it's required/);
  assert.match(problem(buildRequest(op)).problem, /Fill in the body/);

  const xml = built(buildRequest(op, { body: { type: 'application/xml', text: '<a/>' } }));
  assert.equal(xml.init.body, '<a/>');
  assert.equal(xml.init.headers.get('Content-Type'), 'application/xml');

  const optional = operation({ method: 'PATCH', body: { required: false, content: [{ type: 'application/json', kind: 'json', example: '{}' }] } });
  assert.equal(built(buildRequest(optional, { body: { type: 'application/json', text: '' } })).init.body, undefined, 'an empty body that may be left out is');

  const get = operation({ body: { required: false, content: [{ type: 'application/json', kind: 'json', example: '{}' }] } });
  assert.deepEqual(problem(buildRequest(get, { body: { type: 'application/json', text: '{}' } })), { problem: "A browser can't send a body with a GET request.", useCurl: true });
});

test('a file body is sent as it is, with its media type', () => {
  const op = operation({ method: 'PUT', body: { required: true, content: [{ type: 'image/*', kind: 'other', example: '' }, { type: 'application/octet-stream', kind: 'other', example: '' }] } });
  const file = new File([new Uint8Array([1, 2, 3])], 'me.png', { type: 'image/png' });
  const image = built(buildRequest(op, { body: { type: 'image/*', file } }));
  assert.equal(image.init.body, file);
  assert.equal(image.init.headers.get('Content-Type'), 'image/png', "a wildcard type takes the file's own");
  assert.equal(built(buildRequest(op, { body: { type: 'application/octet-stream', file } })).init.headers.get('Content-Type'), 'application/octet-stream');
  assert.match(problem(buildRequest(op, { body: { type: 'image/*', file: null } })).problem, /Fill in the body/);
});

test('a form body: each field, lists once per item, required fields checked', async () => {
  const op = fromShop('POST /payments');
  const signIn = { credentials: { basic: { username: 'me', password: 'pw' } } };
  const fields = (list: [string, string][]) => ({ ...signIn, body: { type: 'application/x-www-form-urlencoded', fields: list.map(([name, value]) => ({ name, value })) } });
  const request = built(buildRequest(op, fields([['amount', '5'], ['note', "it's paid; rm -rf ~"], ['items', '["a","b"]'], ['extra', 'x y'], ['', 'ignored']])));
  assert.equal(request.url, 'https://pay.shop.example/payments');
  assert.ok(request.init.body instanceof URLSearchParams);
  assert.equal(String(request.init.body), 'amount=5&note=it%27s+paid%3B+rm+-rf+%7E&items=a&items=b&extra=x+y');
  assert.equal(await new Response(request.init.body).text(), String(request.init.body));
  assert.equal(String(built(buildRequest(op, fields([['amount', '5'], ['items', 'a,b']]))).init.body), 'amount=5&items=a%2Cb', 'text that is not a JSON list is one value');
  assert.match(problem(buildRequest(op, fields([['note', 'x']]))).problem, /Fill in “amount”/);
});

test('a multipart body: files and text fields', async () => {
  const op = fromShop('PUT /avatars');
  const avatar = new File(['PNG'], 'me.png', { type: 'image/png' });
  const signIn = { credentials: { bearer: { token: 't' } } };
  const request = built(buildRequest(op, { ...signIn, body: { type: 'multipart/form-data', fields: [{ name: 'name', value: 'Me' }, { name: 'avatar', value: [avatar] }, { name: 'meta', value: '{"size":3}' }, { name: 'empty', value: '' }] } }));
  assert.ok(request.init.body instanceof FormData);
  const form = request.init.body;
  assert.equal(form.get('name'), 'Me');
  assert.equal(form.get('meta'), '{"size":3}');
  const sent = form.get('avatar');
  assert.ok(sent instanceof File);
  assert.equal(sent.name, 'me.png');
  assert.equal(await sent.text(), 'PNG');
  assert.equal(form.has('empty'), false);
  assert.equal(request.init.headers.get('Content-Type'), null, 'the browser writes the multipart type, with its boundary');
  assert.equal(built(buildRequest(op, { ...signIn, body: { type: 'multipart/form-data', fields: [] } })).init.body, undefined);
});

// ---- Sign-in -------------------------------------------------------------------------------------

test('sign-in goes where each scheme says', () => {
  const scheme = (security: TryItOperation['security'], credentials: object) => built(buildRequest(operation({ security }), { credentials }));

  const bearer = scheme([[{ name: 'jwt', scopes: [], type: 'http', scheme: 'bearer', bearerFormat: 'JWT' }]], { jwt: { token: ' abc.def \n' } });
  assert.equal(bearer.init.headers.get('Authorization'), 'Bearer abc.def', 'a pasted token is trimmed');

  const basic = scheme([[{ name: 'basic', scopes: [], type: 'http', scheme: 'Basic' }]], { basic: { username: 'Zoë', password: 'pa:ss wörd' } });
  assert.equal(basic.init.headers.get('Authorization'), `Basic ${Buffer.from('Zoë:pa:ss wörd').toString('base64')}`, 'user name and password as UTF-8');

  const header = scheme([[{ name: 'key', scopes: [], type: 'apiKey', in: 'header', parameter: 'X-API-Key' }]], { key: { key: 'k-123' } });
  assert.equal(header.init.headers.get('X-API-Key'), 'k-123');
  assert.equal(header.url, 'https://api.example.com/v1/things');

  const query = scheme([[{ name: 'key', scopes: [], type: 'apiKey', in: 'query', parameter: 'api key' }]], { key: { key: 'k 1&2' } });
  assert.equal(query.url, 'https://api.example.com/v1/things?api%20key=k%201%262');
  assert.equal(query.display, 'https://api.example.com/v1/things?api%20key=•••', 'the address shown hides the key');

  const oauth = scheme([[{ name: 'oauth', scopes: ['read'], type: 'oauth2', flows: [{ type: 'clientCredentials', tokenUrl: 'https://auth.example.com/token' }] }]], { oauth: { token: 'o-tok' } });
  assert.equal(oauth.init.headers.get('Authorization'), 'Bearer o-tok');
  const openId = scheme([[{ name: 'oidc', scopes: [], type: 'openIdConnect', url: 'https://auth.example.com/.well-known/openid-configuration' }]], { oidc: { token: 'id-tok' } });
  assert.equal(openId.init.headers.get('Authorization'), 'Bearer id-tok');
  const other = scheme([[{ name: 'custom', scopes: [], type: 'http', scheme: 'token' }]], { custom: { token: 't' } });
  assert.equal(other.init.headers.get('Authorization'), 'Token t');

  const both = scheme(
    [
      [
        { name: 'key', scopes: [], type: 'apiKey', in: 'header', parameter: 'X-API-Key' },
        { name: 'jwt', scopes: [], type: 'http', scheme: 'bearer' },
      ],
    ],
    { key: { key: 'k' }, jwt: { token: 't' } },
  );
  assert.equal(both.init.headers.get('X-API-Key'), 'k', 'schemes listed together are all sent');
  assert.equal(both.init.headers.get('Authorization'), 'Bearer t');
});

test('empty sign-in fields are asked for, and the chosen way to sign in is used', () => {
  const op = fromShop('POST /orders');
  const body = { type: 'application/json', text: '{}' };
  assert.match(problem(buildRequest(op, { body })).problem, /Fill in the API key for “apiKeyHeader”/);
  const viaOauth = built(buildRequest(op, { body, signIn: 1, credentials: { oauth: { token: 'tok' } } }));
  assert.equal(viaOauth.init.headers.get('Authorization'), 'Bearer tok');
  assert.equal(viaOauth.init.headers.get('X-API-Key'), null);
  assert.match(problem(buildRequest(op, { body, signIn: 1, credentials: { oauth: { token: '   ' } } })).problem, /Fill in the token for “oauth”/);
  assert.match(problem(buildRequest(op, { body, signIn: 5 })).problem, /Choose a way to sign in/);
  assert.match(problem(buildRequest(fromShop('POST /payments'), { credentials: { basic: { password: 'pw' } } })).problem, /Fill in the user name for “basic”/);

  const health = fromShop('GET /health');
  assert.equal(defaultSignIn(health), 1, 'it starts on the first way a browser can do: not the client certificate');
  assert.equal(built(buildRequest(health, { signIn: 2 })).init.headers.get('Authorization'), null, 'an empty requirement means no sign-in');
  assert.equal(defaultSignIn(fromShop('POST /payments')), 0);
  assert.equal(defaultSignIn(fromShop('DELETE /orders/{id}')), 0);
});

test("sign-in a browser can't do is refused, pointing to the curl sample", () => {
  const payments = fromShop('POST /payments');
  const body = { type: 'application/x-www-form-urlencoded', fields: [{ name: 'amount', value: '1' }] };
  assert.deepEqual(problem(buildRequest(payments, { signIn: 1, credentials: { apiKeyCookie: { key: 'k' } }, body })), {
    problem: "“apiKeyCookie” sends its API key as a cookie, and a web page can't set cookies for another site.",
    useCurl: true,
  });
  assert.deepEqual(problem(buildRequest(fromShop('GET /health'), { signIn: 0 })), { problem: "“mtls” signs in with a client certificate, which a web page can't send.", useCurl: true });
  assert.equal(problem(buildRequest(operation({ method: 'TRACE' }))).useCurl, true);
});

test('sign-in values appear only in the outgoing request', () => {
  const secrets = { token: 'SECRET-token-1', key: 'SECRET-key-2', password: 'SECRET-password-3', username: 'SECRET-user-4' };
  const op = operation({
    path: '/things/{id}',
    parameters: [parameter('id', 'path', { required: true }), parameter('q', 'query', { required: true })],
    security: [
      [
        { name: 'jwt', scopes: [], type: 'http', scheme: 'bearer' },
        { name: 'query', scopes: [], type: 'apiKey', in: 'query', parameter: 'key' },
      ],
      [{ name: 'basic', scopes: [], type: 'http', scheme: 'basic' }],
    ],
  });
  const credentials = { jwt: { token: secrets.token }, query: { key: secrets.key }, basic: { username: secrets.username, password: secrets.password } };
  const values = { parameters: { path: { id: '1' }, query: { q: 'x' } }, credentials };
  const mentions = (text: string) => Object.values(secrets).some((secret) => text.includes(secret) || text.includes(encodeURIComponent(secret)));

  const sent = built(buildRequest(op, values));
  assert.equal(sent.init.headers.get('Authorization'), `Bearer ${secrets.token}`);
  assert.equal(new URL(sent.url).searchParams.get('key'), secrets.key, 'the key goes in the request address, as the API asks');
  assert.ok(!mentions(sent.display), 'the address shown holds no sign-in value');
  assert.ok(!mentions(JSON.stringify({ ...sent, url: '', init: { ...sent.init, headers: undefined } })), 'nothing else holds one');

  const viaBasic = built(buildRequest(op, { ...values, signIn: 1 }));
  assert.ok(!mentions(viaBasic.url) && !mentions(viaBasic.display), 'basic sign-in stays out of the address');
  assert.equal(viaBasic.init.headers.get('Authorization'), `Basic ${Buffer.from(`${secrets.username}:${secrets.password}`).toString('base64')}`);

  // Every refusal leaves the values out of its message.
  const refusals = [
    buildRequest(op, { ...values, parameters: { path: { id: '1' } } }),
    buildRequest(op, { ...values, credentials: { ...credentials, jwt: { token: `${secrets.token}\nX-Evil: 1` } } }),
    buildRequest(op, { ...values, signIn: 1, credentials: { basic: { password: secrets.password } } }),
    buildRequest({ ...op, servers: [{ url: `https://${secrets.username}:${secrets.password}@api.example.com`, variables: [] }] }, values),
  ];
  for (const result of refusals) {
    const { problem: message } = problem(result);
    assert.ok(!mentions(message), message);
  }
});

test('the script keeps nothing: no storage, no page address, no logging, no HTML parsing', async () => {
  const source = (await readFile(SOURCE, 'utf8')).replace(/^\s*(\/\/|\*|\/\*\*).*$/gm, '');
  for (const word of ['localStorage', 'sessionStorage', 'indexedDB', 'document.cookie', 'cookieStore', 'history', 'location', 'console', 'innerHTML', 'outerHTML', 'insertAdjacentHTML', 'document.write', 'eval(', 'new Function']) {
    assert.ok(!source.includes(word), `the panel's script doesn't use ${word}`);
  }
  assert.match(source, /credentials: 'omit'/);
  // A redirect isn't followed, so sign-in values only ever go to the server chosen; the reader is told why.
  assert.equal(built(buildRequest(operation())).init.redirect, 'manual');
  assert.match(source, /if \(response\.type === 'opaqueredirect'\) \{\n\s+say\(\["The API answered with a redirect to another address\. The panel doesn't follow redirects, so sign-in values only ever go to the server chosen\. ", \.\.\.curlHint\(curl\)\], 'problem'\);/);
  assert.match(source, /method: 'dialog'/, 'the form itself can never go anywhere');
  assert.doesNotMatch(source, /\bname: next\(\)|'name',/, 'no field has a name, so a submitted form carries nothing');
});

// ---- The answer ----------------------------------------------------------------------------------

test('response bodies: JSON pretty-printed, long ones cut with a note, binary ones described', () => {
  const bytes = (text: string) => new TextEncoder().encode(text);
  assert.deepEqual(formatBody('application/json; charset=utf-8', bytes('{"a":[1,2],"b":"<script>"}')), { text: '{\n  "a": [\n    1,\n    2\n  ],\n  "b": "<script>"\n}' });
  assert.deepEqual(formatBody('application/problem+json', bytes('{"title":"x"}')), { text: '{\n  "title": "x"\n}' });
  assert.deepEqual(formatBody('application/json', bytes('{not json')), { text: '{not json', note: "It isn't valid JSON, so it's shown as it came." });
  assert.deepEqual(formatBody('text/html', bytes('<b>hi</b>')), { text: '<b>hi</b>' });
  assert.deepEqual(formatBody('text/plain; charset=iso-8859-1', new Uint8Array([0x63, 0x61, 0x66, 0xe9])), { text: 'café' });
  assert.deepEqual(formatBody('', bytes('plain words')), { text: 'plain words' }, 'no type: text when it reads as text');
  assert.deepEqual(formatBody('application/json', new Uint8Array()), { note: 'No body.' });
  assert.deepEqual(formatBody('image/png', new Uint8Array(2048)), { note: 'A binary body (image/png, 2 KB), not shown.' });
  assert.deepEqual(formatBody('', new Uint8Array([0, 1, 2, 255])), { note: 'A binary body (no type given, 4 bytes), not shown.' });
  assert.deepEqual(formatBody('application/octet-stream', bytes('text'), true), { note: 'A binary body (application/octet-stream, 4 bytes or more), not shown.' });

  // Cut part way through "é": the half character is left out.
  const cut = bytes('{"name":"café"}').subarray(0, 13);
  assert.deepEqual(formatBody('application/json', cut, true), { text: '{"name":"caf', note: 'Showing the first 13 bytes: the body is longer.' });

  assert.equal(isTextType('application/vnd.api+json'), true);
  assert.equal(isTextType('text/csv; charset=utf-8'), true);
  assert.equal(isTextType('image/svg+xml'), true);
  assert.equal(isTextType('application/pdf'), false);
});
