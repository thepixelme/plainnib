// AsyncAPI pages: the reader of AsyncAPI 3.0 and 3.1 files, the pages it makes (one per operation,
// or one per tag, and an overview), traits, schemas in other formats, the files it refuses, the
// mistakes it warns about, MCP, versions and translations. The test site in fixtures/asyncapi/ has
// an AsyncAPI 3.0 file in YAML and a 3.1 file in JSON, written for these tests from the AsyncAPI
// specification.

import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { RefReader } from '../src/api/refs.ts';
import { loadAsyncApi } from '../src/asyncapi/load.ts';
import { applyTraits, MOST_TRAIT_KEYS, rebase } from '../src/asyncapi/traits.ts';
import { buildSite, type PagesFile, type SiteBuild } from '../src/build.ts';
import { makeVersion } from '../src/content/make-version.ts';
import { MarkdownRenderer } from '../src/markdown/render.ts';
import { createDocsMcpHandler, type DocsMcpHandler } from '../src/mcp/http.ts';
import { buildSource } from '../src/mcp/source.ts';
import { DataFiles } from '../src/schema/files.ts';
import { within } from './time.ts';

const FIXTURE = fileURLToPath(new URL('./fixtures/asyncapi', import.meta.url));
const CLI = fileURLToPath(new URL('../src/cli/main.ts', import.meta.url));
const run = promisify(execFile);

let scratch: string;
/** The test site, built once. */
let site: SiteBuild;
// One renderer for every build, so code highlighting starts once.
const renderer = new MarkdownRenderer();

before(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'plainnib-asyncapi-'));
  site = await buildSite(FIXTURE, { renderer });
});
after(async () => {
  await renderer.dispose();
  await rm(scratch, { recursive: true, force: true });
});

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;
const lines = (...text: string[]) => `${text.join('\n')}\n`;

const text = (build: SiteBuild, path: string) => {
  const data = build.files.get(path)?.data;
  assert.ok(data !== undefined, `the build has ${path}`);
  return typeof data === 'string' ? data : Buffer.from(data).toString('utf8');
};
const prose = (build: SiteBuild, path: string) => /<div class="prose"[^>]*>([^]*?)<\/div>\n<\/article>/.exec(text(build, path))?.[1] ?? '';
const sidebar = (build: SiteBuild, path = 'index.html') => /<aside class="sidebar"[^]*?<\/aside>/.exec(text(build, path))?.[0] ?? '';
const hrefs = (html: string) => [...html.matchAll(/<a [^>]*href="([^"]*)"/g)].map((match) => match[1] ?? '');
const pagesOf = (build: SiteBuild) => (JSON.parse(text(build, '_plainnib/pages.json')) as PagesFile).pages;
const sections = (build: SiteBuild) =>
  Object.values((JSON.parse(text(build, '_plainnib/search.json')) as { index: { storedFields: Record<string, { path: string; anchor: string; heading: string }> } }).index.storedFields);

/** Copies the test site into a folder of its own, inside another so `..` has somewhere to go, with files added or replaced. */
async function copySite(files: Record<string, string> = {}): Promise<string> {
  const outer = await mkdtemp(join(scratch, 'site-'));
  const dir = join(outer, 'content');
  await cp(FIXTURE, dir, { recursive: true });
  for (const [path, data] of Object.entries(files)) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), data);
  }
  return dir;
}

/** A site of one AsyncAPI file, `api/events.yaml`, with its pages in `events`. */
async function eventsSite(events: string, files: Record<string, string> = {}, entry: Record<string, unknown> = {}): Promise<string> {
  return copySite({
    'plainnib.json': json({ title: 'Events', asyncapi: [{ file: 'api/events.yaml', folder: 'events', ...entry }] }),
    'index.md': '# Home\n',
    'api/events.yaml': events,
    ...files,
  });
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

// ---- The test site ---------------------------------------------------------------------------------

test('the test site builds with --strict: an overview and a page per operation for the 3.0 file, and per tag for the 3.1 file', async () => {
  const out = join(scratch, 'strict-out');
  await run(process.execPath, [CLI, 'build', FIXTURE, '--out', out, '--strict']);
  assert.match(await readFile(join(out, 'reference', 'greenhouse', 'receivereadings', 'index.html'), 'utf8'), /Receive sensor readings/);

  assert.deepEqual(site.warnings, []);
  assert.deepEqual(
    pagesOf(site).map((page) => page.path),
    [
      '',
      'reference/greenhouse',
      'reference/greenhouse/receivereadings',
      'reference/greenhouse/sendalert',
      'reference/greenhouse/setvents',
      'reference/rides',
      'reference/rides/rides',
      'reference/rides/drivers',
      'reference/rides/other',
    ],
  );
  const pages = pagesOf(site);
  const page = (path: string) => pages.find((each) => each.path === path);
  assert.deepEqual([page('reference/greenhouse')?.title, page('reference/greenhouse')?.description], [
    'Greenhouse monitor',
    'Reads the sensors in each greenhouse, raises alerts, and opens and closes the vents when asked.',
  ]);
  // An operation's title is its title, else its summary; its lead is its summary under a title, else its description.
  assert.deepEqual([page('reference/greenhouse/receivereadings')?.title, page('reference/greenhouse/receivereadings')?.description], [
    'Receive sensor readings',
    'Reads each temperature and humidity reading as it arrives.',
  ]);
  assert.deepEqual([page('reference/greenhouse/sendalert')?.title, page('reference/greenhouse/sendalert')?.description], [
    'Raise an alert',
    'Sent when a reading is outside the range set for the house.',
  ]);
  assert.equal(page('reference/rides/rides')?.description, 'Asking for rides, and following them.');

  // In the sidebar in the file's order, after each folder's own page; links to them are checked and resolved.
  assert.deepEqual(
    hrefs(sidebar(site)).filter((href) => href.startsWith('/reference/')),
    ['/reference/greenhouse/', '/reference/greenhouse/receivereadings/', '/reference/greenhouse/sendalert/', '/reference/greenhouse/setvents/', '/reference/rides/', '/reference/rides/rides/', '/reference/rides/drivers/', '/reference/rides/other/'],
  );
  assert.deepEqual(hrefs(prose(site, 'index.html')), [
    '/reference/greenhouse/',
    '/reference/greenhouse/receivereadings/#messages',
    '/reference/greenhouse/setvents/',
    '/reference/rides/',
    '/reference/rides/rides/#sendposition',
  ]);
  assert.match(text(site, 'llms.txt'), /- \[Receive sensor readings\]\(https:\/\/docs\.example\.com\/reference\/greenhouse\/receivereadings\.md\): Reads each temperature and humidity reading as it arrives\./);
  assert.match(text(site, 'llms-full.txt'), /Greenhouse monitor \*\*receives\*\* from `greenhouse\/\{houseId\}\/readings`\./);
});

test("an operation's page says who does what in the file's own terms, then its channel, servers, security, messages, reply and bindings", () => {
  const page = text(site, 'reference/greenhouse/receivereadings.md');
  assert.match(page, /^# Receive sensor readings\n\n> Reads each temperature and humidity reading as it arrives\.\n\nGreenhouse monitor \*\*receives\*\* from `greenhouse\/\{houseId\}\/readings`\.\n/);
  // The file's own action, never turned around: the monitor receives readings and sends alerts.
  assert.match(text(site, 'reference/greenhouse/sendalert.md'), /\n\nGreenhouse monitor \*\*sends\*\* to `greenhouse\/\{houseId\}\/alerts`\.\n/);
  assert.match(prose(site, 'reference/greenhouse/receivereadings/index.html'), /Greenhouse monitor <strong>receives<\/strong> from <code>greenhouse\/\{houseId\}\/readings<\/code>\./);

  // The channel, its address and its parameters.
  assert.match(page, /\n## Channel\n\n\*\*Sensor readings\*\*: `greenhouse\/\{houseId\}\/readings`\n\nEach sensor sends a reading every minute\.\n\n\*\*Parameters\*\*\n/);
  assert.match(page, /\| `houseId` \(required\) \| `string` \| +\| The greenhouse's number, as painted on its door\.<br>Examples: `12`, `40`\. \|/);
  // The servers the channel is on (all of the file's, since it names none), with their protocol, host, variables, security and bindings.
  assert.match(page, /\n## Servers\n\n- \*\*Cloud broker\*\*: `\{region\}\.broker\.example\.com:8883` \(mqtt 5\)\n\n {2}The broker every greenhouse connects to\.\n\n {2}- `region`: default `eu`, one of `eu`, `us`\.\n\n {4}Where the greenhouse is\.\n/);
  assert.match(page, /\n {2}\*\*Security, any one of:\*\*\n\n {2}- `brokerLogin`: a user name and password\.\n\n {4}The user name and password each greenhouse was given\.\n\n {2}- `deviceCertificate`: a client certificate \(X\.509\)\.\n/);
  assert.match(page, /"clientId": "greenhouse-monitor"/);
  assert.match(page, /\n- \*\*local\*\*: `localhost:1883` \(mqtt\)\n/);
  // A channel that names its servers is on those alone.
  assert.doesNotMatch(text(site, 'reference/greenhouse/sendalert.md'), /localhost/);

  // An operation with several messages shows each, as headings of the page.
  assert.match(page, /\n## Messages\n\n### Temperature reading\n/);
  assert.match(page, /\n### Humidity reading\n/);
  const found = (path: string) => sections(site).filter((section) => section.path === path).map((section) => section.heading);
  assert.deepEqual(found('reference/greenhouse/receivereadings'), ['', 'Channel', 'Servers', 'Messages', 'Temperature reading', 'Humidity reading', 'Bindings']);
  // Its content type, from the file's defaultContentType or a trait, and its correlation ID.
  assert.match(page, /Name: `humidity`\. Content type: `application\/json`\.\n/);
  assert.match(
    text(site, 'reference/greenhouse/sendalert.md'),
    /\n### Alert\n\nContent type: `application\/vnd\.apache\.avro\+json`\. Correlation ID: `\$message\.header#\/readingId`\.\n\nThe ID of the reading that raised the alert\.\n/,
  );

  // The reply, with its channel and its message.
  const vents = text(site, 'reference/greenhouse/setvents.md');
  assert.match(vents, /\n## Reply\n\nReplies go to `greenhouse\/\{houseId\}\/vents\/done`, the channel \*\*ventReplies\*\*\.\n\n### Vents set\n/);
  assert.match(vents, /Correlation ID: `\$message\.header#\/commandId`\.\n\nThe same in a command and in its reply\./);
  // The operation's own bindings, as JSON.
  assert.match(vents, /\n## Bindings\n\n```json\n\{\n {2}"mqtt": \{\n {4}"qos": 2\n {2}\}\n\}\n```\n$/);

  // A reply to an address known only at run time, and an operation's own security, with its OAuth flow.
  const rides = text(site, 'reference/rides/rides.md');
  assert.match(rides, /\n### Reply\n\nReplies go to the address in `\$message\.header#\/replyTo`, on the channel \*\*answers\*\*\.\n\nThe rider's own channel\.\n\nEach rider's own channel, named in the request\.\n\n#### Ride accepted\n/);
  assert.match(
    rides,
    /\n### Security\n\n- `riderToken`: an OAuth 2\.0 token with the scope `rides:write`\.\n\n {2}- Client credentials flow, token from `https:\/\/auth\.example\.com\/token`\.\n\n {4}- `rides:read`: Read rides\.\n/,
  );
  assert.match(rides, /- `apiKey`: an API key in the `X-Api-Key` header\.\n\n {4}The key each driver's app is given\./);
  assert.match(rides, /\*\*Channel bindings\*\*\n\n```json\n\{\n {2}"ws": \{\n {4}"method": "GET"/);
});

test('messages show their headers and payload in the schema view, and their examples, or else a sample made from the schemas', () => {
  const page = text(site, 'reference/greenhouse/receivereadings.md');
  const humidity = page.slice(page.indexOf('### Humidity reading'));
  assert.match(humidity, /\*\*Payload\*\*\n\n\*\*Reading\*\*\n\n- `value` \(number, required\)\n/);
  assert.match(humidity, /\*\*Example\*\*\n\n\*\*Damp morning: headers\*\*\n\n```json\n\{\n {2}"sensorId": "h-7",\n {2}"calibrated": true\n\}\n```/);
  assert.match(humidity, /\*\*Damp morning: payload\*\*\n\n```json\n\{\n {2}"value": 81\.5,/);
  assert.doesNotMatch(humidity, /Sample/);
  const temperature = page.slice(page.indexOf('### Temperature reading'), page.indexOf('### Humidity reading'));
  assert.match(temperature, /\*\*Sample\*\*\n\n\*\*Sample headers\*\*\n\n```json\n\{\n {2}"sensorId": "string"\n\}\n```\n\n\*\*Sample payload\*\*\n\n```json\n\{\n {2}"value": 21\.5,\n {2}"unit": "C",\n {2}"takenAt": "2026-01-01T12:00:00Z"\n\}\n```/);
  // A schema in a JSON Schema format other than AsyncAPI's own is in the view, with the format named.
  const rides = text(site, 'reference/rides/rides.md');
  assert.match(rides, /Schema format: `application\/schema\+json;version=draft-07` \(JSON Schema\)\.\n\n- `from` \(string, required\)/);
  // The HTML has the schema view, not a table of JSON.
  assert.match(prose(site, 'reference/greenhouse/receivereadings/index.html'), /<div class="schema">/);
});

test('payloads in another schema format, such as Avro and Protobuf, are shown as their text, with the format named', async () => {
  const alert = text(site, 'reference/greenhouse/sendalert.md');
  assert.match(alert, /\*\*Payload\*\*\n\nSchema format: `application\/vnd\.apache\.avro;version=1\.9\.0` \(Avro\)\.\n\n```json\n\{\n {2}"type": "record",\n {2}"name": "Alert",/);
  // Only the headers, in JSON Schema, get a sample.
  assert.match(alert, /\*\*Sample headers\*\*/);
  assert.doesNotMatch(alert, /Sample payload/);
  const rides = text(site, 'reference/rides/rides.md');
  assert.match(rides, /Schema format: `application\/vnd\.google\.protobuf;version=3` \(Protocol Buffers\)\.\n\n```proto\nsyntax = "proto3";\n\nmessage Position \{\n {2}double lat = 1;/);
  assert.match(prose(site, 'reference/rides/rides/index.html'), /class="shiki/);

  // A `$ref` to a whole file shows its text; a `$ref` into a file shows what it points to, here as YAML for RAML.
  const dir = await eventsSite(
    lines(
      'asyncapi: 3.0.0',
      'info: { title: Shop, version: "1" }',
      'channels:',
      '  orders:',
      '    address: orders',
      '    messages:',
      '      placed:',
      '        payload:',
      '          schemaFormat: application/vnd.google.protobuf;version=3',
      "          schema: { $ref: 'order.proto' }",
      '      cancelled:',
      '        payload:',
      '          schemaFormat: application/raml+yaml;version=1.0',
      "          schema: { $ref: 'types.yaml#/Cancelled' }",
      'operations:',
      '  sendOrders:',
      '    action: send',
      "    channel: { $ref: '#/channels/orders' }",
    ),
    {
      'api/order.proto': 'syntax = "proto3";\n\nmessage Order {\n  string id = 1;\n}\n',
      'api/types.yaml': lines('Cancelled:', '  type: object', '  properties:', '    reason: string'),
    },
  );
  const built = await buildSite(dir, { renderer });
  assert.deepEqual(built.warnings, []);
  const orders = text(built, 'events/sendorders.md');
  assert.match(orders, /```proto\nsyntax = "proto3";\n\nmessage Order \{\n {2}string id = 1;\n\}\n```/);
  assert.match(orders, /\(RAML\)\.\n\n```yaml\ntype: object\nproperties:\n {2}reason: string\n```/);
});

test('traits are applied first: they fill in what an operation or message leaves out, and never override what it says itself', () => {
  // The operation trait, in another file, gives receiveReadings its description and bindings.
  const readings = text(site, 'reference/greenhouse/receivereadings.md');
  assert.match(readings, /`\.\n\nA message may arrive more than once, so each has the ID of its reading, to spot repeats\.\n\n## Channel/);
  assert.match(readings, /\n## Bindings\n\n```json\n\{\n {2}"mqtt": \{\n {4}"qos": 1\n {2}\}\n\}\n```\n$/);
  // sendAlert's own description wins over the trait's; the trait still gives the bindings.
  const alert = text(site, 'reference/greenhouse/sendalert.md');
  assert.doesNotMatch(alert, /may arrive more than once/);
  assert.match(alert, /"qos": 1/);
  // The message trait gives a summary, a content type, bindings and headers, through a `$ref` written in the trait's own file.
  const temperature = readings.slice(readings.indexOf('### Temperature reading'), readings.indexOf('### Humidity reading'));
  assert.match(temperature, /^### Temperature reading\n\nSent by a sensor\.\n\nName: `temperature`\. Content type: `application\/json`\.\n\n\*\*Headers\*\*\n\n\*\*SensorHeaders\*\*\n\n- `sensorId` \(string\): The sensor that took the reading\./);
  assert.match(temperature, /\*\*Message bindings\*\*\n\n```json\n\{\n {2}"mqtt": \{\n {4}"payloadFormatIndicator": 1/);
  // A message with headers of its own gets the trait's merged in, as JSON Merge Patch merges objects.
  const humidity = readings.slice(readings.indexOf('### Humidity reading'));
  assert.match(humidity, /\*\*Headers\*\*\n\n- `sensorId` \(string\): The sensor that took the reading\.\n- `calibrated` \(boolean\): Whether the sensor was calibrated this month\./);
});

test('applyTraits merges with JSON Merge Patch, the object last; rebase keeps $refs pointing where they did', () => {
  const files = new DataFiles(FIXTURE);
  const document = { schemas: { A: { required: ['x'], properties: { x: {} } } }, channels: { one: {}, two: {} } };
  const own = { name: 'own', tags: [{ name: 'mine' }], headers: { type: 'object', properties: { b: {} } }, payload: { properties: { y: {} } }, channel: { $ref: '#/channels/one' }, traits: [{}] };
  const target = { value: own, source: { file: 'api/events.yaml', document }, pointer: '' };
  const trait = (value: Record<string, unknown>, file = 'api/events.yaml') => ({ value, source: { file, document: {} }, pointer: '' });
  const merged = applyTraits(
    target,
    [
      trait({ name: 'first', summary: 'From the first', tags: [{ name: 'a' }, { name: 'b' }], headers: { properties: { a: {} } }, bindings: { mqtt: { qos: 1 } } }),
      trait({ summary: 'From the second', bindings: null, contentType: 'application/json' }),
      // A `$ref` on one side is followed, and merged as what it stands for; with `$ref`s on both, the object's own wins.
      trait({ payload: { $ref: '#/schemas/A' }, channel: { $ref: '#/channels/two' } }),
    ],
    new RefReader(files, () => {}),
  );
  assert.deepEqual(merged, {
    name: 'own',
    summary: 'From the second',
    tags: [{ name: 'mine' }],
    headers: { properties: { a: {}, b: {} }, type: 'object' },
    contentType: 'application/json',
    payload: { required: ['x'], properties: { x: {}, y: {} } },
    channel: { $ref: '#/channels/one' },
  });

  // A trait in another file: its own `#/…` refs, and refs to files beside it, are read from the object's file.
  assert.deepEqual(rebase({ h: { $ref: '#/components/schemas/H' }, o: [{ $ref: 'other.yaml#/X' }], u: { $ref: 'https://example.com/x.json' } }, 'api/traits/common.yaml', 'api/events.yaml'), {
    h: { $ref: 'traits/common.yaml#/components/schemas/H' },
    o: [{ $ref: 'traits/other.yaml#/X' }],
    u: { $ref: 'https://example.com/x.json' },
  });
  // A `$ref` that leads outside the content folder still does, read from anywhere, even through encoded dots.
  assert.deepEqual(rebase({ $ref: '../../outside.yaml#/x' }, 'api/common.yaml', 'events.yaml'), { $ref: '../outside.yaml#/x' });
  assert.deepEqual(rebase({ $ref: '%2e%2e/%2e%2e/outside.yaml' }, 'docs/t.yaml', 'docs/api/events.yaml'), { $ref: '../../../outside.yaml' });
  assert.deepEqual(rebase({ $ref: 'a%20b.yaml' }, 'x/t.yaml', 'e.yaml'), { $ref: 'x/a b.yaml' });
  // Values that hold themselves (YAML can do that) are copied once.
  const loop: Record<string, unknown> = { $ref: '#/a' };
  loop.self = loop;
  const copy = rebase(loop, 'a/t.yaml', 'e.yaml') as Record<string, unknown>;
  assert.equal(copy.self, copy);
});

test('traits that meet schemas referring to themselves merge at once; a value that holds itself is merged once; a huge merge stops at a budget', () => {
  const files = new DataFiles(FIXTURE);
  const refs = new RefReader(files, () => {});
  /** A schema that refers back to itself twice at each of two levels. */
  const looped = (name: string) => {
    const ref = { $ref: `#/schemas/${name}` };
    return { a: { a: ref, b: ref }, b: { a: ref, b: ref } };
  };
  const document = { schemas: { B: looped('B'), Q: looped('Q') } };
  const at = (value: Record<string, unknown>) => ({ value, source: { file: 'api/events.yaml', document }, pointer: '' });

  // A trait's `$ref` met an object's own, and the merge once followed both down, two ways at each level, 64 levels deep.
  let heard = 0;
  let started = performance.now();
  const merged = applyTraits(at({ x: { a: { $ref: '#/schemas/Q' }, b: { $ref: '#/schemas/Q' } }, traits: [{}] }), [at({ x: { $ref: '#/schemas/B' } })], refs, () => heard++);
  assert.ok(performance.now() - started < within(1000), 'well under a second');
  // The trait's `$ref` is followed for the object's own key, `x`; below that, the object's own `$ref`s win whole.
  assert.deepEqual(merged, { x: { a: { $ref: '#/schemas/Q' }, b: { $ref: '#/schemas/Q' } } });
  assert.equal(heard, 0);

  // Values that hold themselves (YAML can do that): where the same two meet again on the way down, the object's own is kept.
  const mine: Record<string, unknown> = { name: 'mine' };
  mine.self = mine;
  mine.again = mine;
  const theirs: Record<string, unknown> = { kind: 'theirs' };
  theirs.self = theirs;
  theirs.again = theirs;
  const held = applyTraits(at({ x: mine }), [at({ x: theirs })], refs, () => heard++).x as Record<string, unknown>;
  assert.deepEqual(Object.keys(held), ['kind', 'self', 'again', 'name']);
  assert.equal(held.kind, 'theirs');
  assert.equal(held.self, mine);
  assert.equal(heard, 0);

  // Objects that hold the next one twice, 30 deep, have 2^30 ways down: the merge stops at its budget, and the object's own values are kept from there.
  const chain = (extra: Record<string, unknown>) => {
    let node: Record<string, unknown> = { ...extra };
    for (let i = 0; i < 30; i++) node = { a: node, b: node, ...extra };
    return node;
  };
  const own = chain({ own: true });
  started = performance.now();
  const big = applyTraits(at({ x: own }), [at({ x: chain({ trait: true }) })], refs, () => heard++).x as Record<string, unknown>;
  assert.ok(performance.now() - started < within(1000), 'well under a second');
  assert.equal(heard, 1, 'heard once');
  assert.equal(big.trait, true, 'merged at the top');
  assert.equal(big.b, own.b, 'kept whole past the budget');
  assert.ok(MOST_TRAIT_KEYS >= 1000);
});

test('a trait that meets schemas referring to themselves builds at once; one too large to merge warns, naming the file and line', async () => {
  // A file of 0.8 KB that once ran the build out of memory.
  const looped = (name: string) => [
    `    ${name}:`,
    `      a: { a: { $ref: "#/components/schemas/${name}" }, b: { $ref: "#/components/schemas/${name}" } }`,
    `      b: { a: { $ref: "#/components/schemas/${name}" }, b: { $ref: "#/components/schemas/${name}" } }`,
  ];
  const started = performance.now();
  const built = await buildSite(
    await eventsSite(
      lines(
        'asyncapi: 3.0.0',
        'info: { title: T, version: "1" }',
        'channels:',
        '  c: { address: c }',
        'operations:',
        '  op:',
        '    action: send',
        '    channel: { $ref: "#/channels/c" }',
        '    traits:',
        '      - $ref: "#/components/operationTraits/T"',
        '    x:',
        '      a: { $ref: "#/components/schemas/Q" }',
        '      b: { $ref: "#/components/schemas/Q" }',
        'components:',
        '  operationTraits:',
        '    T:',
        '      description: From the trait.',
        '      x: { $ref: "#/components/schemas/B" }',
        '  schemas:',
        ...looped('B'),
        ...looped('Q'),
      ),
    ),
    { renderer },
  );
  // It builds in a few dozen milliseconds; the bound leaves room for a busy machine running the tests side by side.
  assert.ok(performance.now() - started < within(2000), 'at once');
  assert.deepEqual(built.warnings, []);
  assert.match(text(built, 'events/op.md'), /From the trait\./);

  // Two objects of 5,100 keys each, merged key by key, are more than the budget.
  const flags = (on: boolean, indent: string) => Array.from({ length: 5100 }, (_, i) => `${indent}f${i}: { on: ${on} }`);
  const large = await buildSite(
    await eventsSite(
      lines(
        'asyncapi: 3.0.0',
        'info: { title: T, version: "1" }',
        'channels:',
        '  c: { address: c }',
        'operations:',
        '  op:',
        '    action: send',
        '    channel: { $ref: "#/channels/c" }',
        '    traits:',
        '      - $ref: "#/components/operationTraits/T"',
        '    x-flags:',
        ...flags(false, '      '),
        'components:',
        '  operationTraits:',
        '    T:',
        '      description: From the trait.',
        '      x-flags:',
        ...flags(true, '        '),
      ),
    ),
    { renderer },
  );
  assert.deepEqual(large.warnings, [
    'api/events.yaml:7: the operation "op" and its traits are too large to merge in full, so past 10,000 keys the operation\'s own values are kept as written and the traits\' are left out. Make its traits smaller, or write what it needs in the operation itself.',
  ]);
  assert.match(text(large, 'events/op.md'), /From the trait\./);
});

// ---- Tag pages and the overview ---------------------------------------------------------------------

test('"per": "tag" makes a page per tag, an operation on two tags shown on each, and "Other" for those with none', () => {
  const rides = text(site, 'reference/rides/rides.md');
  assert.match(rides, /^# Rides\n\n> Asking for rides, and following them\.\n\n## Send the car's position\n\nRide tracker \*\*sends\*\* to `rides\/\{rideId\}\/position`\.\n\n### Channel\n/);
  assert.match(rides, /\n## Take a request for a ride\n\nRide tracker \*\*receives\*\* from `rides\/requests`\.\n/);
  assert.match(text(site, 'reference/rides/drivers.md'), /^# Drivers\n\n## Send the car's position\n/);
  assert.match(text(site, 'reference/rides/other.md'), /^# Other\n\n## sendHeartbeat\n\nRide tracker \*\*sends\*\* to `heartbeat`\./);
  // Each operation is one heading, with its name in the file as its id, and one search section; its parts stay out of the table of contents.
  assert.match(prose(site, 'reference/rides/rides/index.html'), /<h2 class="api-operation-title" id="sendposition">/);
  const found = sections(site).filter((section) => section.path === 'reference/rides/rides').map((section) => `${section.anchor}|${section.heading}`);
  assert.deepEqual(found, ['sendposition|Send the car\'s position', 'receiveriderequest|Take a request for a ride']);
});

test("the overview has the file's version, description, servers and channels, and links to every operation", () => {
  const greenhouse = text(site, 'reference/greenhouse.md');
  assert.match(
    greenhouse,
    /^# Greenhouse monitor\n\n> Reads the sensors in each greenhouse, raises alerts, and opens and closes the vents when asked\.\n\nVersion `1\.4\.0` · AsyncAPI 3\.0\.0\n\n## Servers\n\n- \*\*broker\*\*: `\{region\}\.broker\.example\.com:8883` \(mqtt 5\)\n/,
  );
  assert.match(greenhouse, /\n## Channels\n\n- \*\*Sensor readings\*\*: `greenhouse\/\{houseId\}\/readings`\n\n {2}Each sensor sends a reading every minute\.\n\n {2}Messages: `Temperature reading` and `Humidity reading`\. Operation: \[Receive sensor readings\]\(https:\/\/docs\.example\.com\/reference\/greenhouse\/receivereadings\.md\) \(receives\)\.\n/);
  // One page per operation: grouped by each one's first tag.
  assert.match(
    greenhouse,
    /\n## Operations\n\n### Sensors\n\n- \[Receive sensor readings\]\(https:\/\/docs\.example\.com\/reference\/greenhouse\/receivereadings\.md\) `receive greenhouse\/\{houseId\}\/readings`\n- \[Raise an alert\]\(https:\/\/docs\.example\.com\/reference\/greenhouse\/sendalert\.md\) `send greenhouse\/\{houseId\}\/alerts`\n\n### Vents\n/,
  );
  // A description of more than one plain line is shown whole, after the version; tag pages are linked by their headings, operations at their first tag's page.
  const rides = text(site, 'reference/rides.md');
  assert.match(rides, /^# Ride tracker\n\nVersion `2\.0\.0` · AsyncAPI 3\.1\.0\n\nFollows each ride as it happens\.\n\nRiders ask for rides/);
  assert.match(rides, /- \*\*answers\*\*: its address is known only when the messages are sent\n/);
  assert.match(rides, /\n### \[Rides\]\(https:\/\/docs\.example\.com\/reference\/rides\/rides\.md\)\n\n- \[Send the car's position\]\(https:\/\/docs\.example\.com\/reference\/rides\/rides\.md#sendposition\) `send rides\/\{rideId\}\/position`\n/);
  assert.match(rides, /Operation: \[Send the car's position\]\(https:\/\/docs\.example\.com\/reference\/rides\/rides\.md#sendposition\) \(sends\)\./);
});

test('the MCP server lists, reads and searches the AsyncAPI pages, as Markdown', async () => {
  const handler = createDocsMcpHandler({ site: buildSource(site) });
  try {
    const listed = await callTool(handler, 'list_pages', {});
    for (const path of ['reference/greenhouse/receivereadings', 'reference/rides/drivers']) assert.match(listed, new RegExp(path));
    const page = await callTool(handler, 'read_page', { url: 'reference/greenhouse/setvents' });
    assert.match(page, /# Open or close the vents/);
    assert.match(page, /Greenhouse monitor \*\*receives\*\* from `greenhouse\/\{houseId\}\/vents\/set`\./);
    assert.match(page, /## Reply/);
    assert.match(await callTool(handler, 'search_docs', { query: 'calibrated this month' }), /reference\/greenhouse\/receivereadings/);
    assert.match(await callTool(handler, 'search_docs', { query: 'proto3 position' }), /reference\/rides\/rides/);
  } finally {
    await handler.close?.();
  }
});

// ---- Files that aren't AsyncAPI 3, and mistakes in files ---------------------------------------------

test('a 2.x file stops the build with AsyncAPI\'s own conversion command; anything else that isn\'t AsyncAPI 3 stops it, naming the file', async () => {
  const two = lines('asyncapi: 2.6.0', 'info: { title: Old, version: "1" }', 'channels: {}');
  await assert.rejects(
    buildSite(await eventsSite(two), { renderer }),
    {
      message:
        'The AsyncAPI file api/events.yaml is AsyncAPI 2.6.0, and plainnib reads AsyncAPI 3. ' +
        "Convert it first with AsyncAPI's own command, run in the content folder: asyncapi convert api/events.yaml --output api/events.yaml",
    },
  );
  const dir = await copySite({
    'api/one.yaml': lines('asyncapi: 1.2.0', 'info: { title: Older, version: "1" }'),
    'api/four.yaml': lines('asyncapi: 4.0.0', 'info: { title: Next, version: "1" }'),
    'api/none.yaml': lines('info: { title: None, version: "1" }'),
    'api/shop.yaml': lines('openapi: 3.1.0', 'info: { title: Shop, version: "1" }'),
    'api/list.json': '[]\n',
    'api/bad.yaml': lines('asyncapi: [', '  3.0.0'),
  });
  const files = new DataFiles(dir);
  const read = (file: string) => () => loadAsyncApi(file, files, () => {});
  assert.throws(read('api/one.yaml'), /^Error: The AsyncAPI file api\/one\.yaml is AsyncAPI 1\.2\.0, and plainnib reads AsyncAPI 3\. Convert it first/);
  assert.throws(read('api/four.yaml'), { message: 'The AsyncAPI file api/four.yaml is AsyncAPI "4.0.0". plainnib reads AsyncAPI 3, such as "asyncapi": "3.0.0".' });
  assert.throws(read('api/none.yaml'), { message: 'The AsyncAPI file api/none.yaml doesn\'t say its version: it needs "asyncapi": "3.0.0" at the top.' });
  assert.throws(read('api/shop.yaml'), { message: 'The AsyncAPI file api/shop.yaml is an OpenAPI file. Name it in the "openapi" setting instead.' });
  assert.throws(read('api/list.json'), /^Error: The AsyncAPI file api\/list\.json isn't an AsyncAPI document/);
  assert.throws(read('api/bad.yaml'), /^Error: The AsyncAPI file api\/bad\.yaml isn't valid YAML/);
  assert.throws(read('api/missing.yaml'), { message: "The AsyncAPI file api/missing.yaml isn't there." });
  assert.throws(read('../outside.yaml'), { message: 'The AsyncAPI file "../outside.yaml" points outside the content folder.' });
});

test('a version written as a number, as YAML reads asyncapi: 3.0, stops the build, saying to write it in quotes', async () => {
  const dir = await copySite({
    'api/number.yaml': lines('asyncapi: 3.0', 'info: { title: Number, version: "1" }'),
    'api/number.json': json({ asyncapi: 3.1, info: { title: 'Number', version: '1' } }),
    'api/two.yaml': lines('asyncapi: 2.6', 'info: { title: Older, version: "1" }'),
  });
  const files = new DataFiles(dir);
  const read = (file: string) => () => loadAsyncApi(file, files, () => {});
  assert.throws(read('api/number.yaml'), {
    message: 'The AsyncAPI file api/number.yaml gives its version as the number 3, and AsyncAPI versions are text. Write the version in quotes, such as asyncapi: "3.0.0".',
  });
  assert.throws(read('api/number.json'), {
    message: 'The AsyncAPI file api/number.json gives its version as the number 3.1, and AsyncAPI versions are text. Write the version in quotes, such as "asyncapi": "3.0.0".',
  });
  // A 2.x file is still told to convert, written as a number or not.
  assert.throws(read('api/two.yaml'), /^Error: The AsyncAPI file api\/two\.yaml is AsyncAPI 2\.6, and plainnib reads AsyncAPI 3\. Convert it first/);
});

/** A file with a mistake planted in each part: the rest of each part is still shown. */
const PLANTED = lines(
  'asyncapi: 3.0.0',
  'info:',
  '  title: Planted',
  '  version: "1"',
  '  description: "Hi <script>alert(1)</script> [click](javascript:alert(2))"',
  'channels:',
  '  secret:',
  '    address: secret',
  '    messages:',
  "      leak: { $ref: '../../outside.yaml#/message' }",
  "      looped: { $ref: '#/components/messages/a' }",
  '      kept:',
  '        title: Kept',
  '        description: "<img src=x onerror=alert(3)>"',
  "        payload: { $ref: 'gone.yaml#/Payload' }",
  'operations:',
  '  watch:',
  '    action: receive',
  "    channel: { $ref: '#/channels/secret' }",
  '  muddled:',
  '    action: publish',
  "    channel: { $ref: '#/channels/secret' }",
  'components:',
  '  messages:',
  "    a: { $ref: '#/components/messages/b' }",
  "    b: { $ref: '#/components/messages/a' }",
);

test('planted mistakes warn, naming the file and line, and the rest is shown; HTML and javascript: links never get through', async () => {
  const dir = await eventsSite(PLANTED);
  await writeFile(join(dir, '..', 'outside.yaml'), lines('message:', '  title: Secret from outside'));
  const built = await buildSite(dir, { renderer });
  assert.deepEqual(built.warnings, [
    'api/events.yaml:10: the $ref "../../outside.yaml#/message" points outside the content folder.',
    'api/events.yaml:11: the $ref "#/components/messages/a" leads back to itself.',
    'api/events.yaml:15: the $ref "gone.yaml#/Payload" points to api/gone.yaml, which isn\'t there.',
    'api/events.yaml:21: the operation "muddled" has the action "publish", which should be "send" or "receive", so the operation is left out.',
    // One warning for the file's descriptions with HTML in them, at the first, however many pages show them.
    'api/events.yaml:5: 2 descriptions have HTML in them, which pages show as text. Write Markdown instead.',
  ]);
  assert.deepEqual(pagesOf(built).map((page) => page.path).filter((path) => path.startsWith('events')), ['events', 'events/watch']);
  const watch = text(built, 'events/watch.md');
  assert.match(watch, /\n## Message\n\n### Kept\n/);
  assert.doesNotMatch(watch, /Secret from outside/);
  for (const path of ['events/index.html', 'events/watch/index.html']) {
    const html = text(built, path);
    for (const bad of ['<script>alert', '<img src=x', 'href="javascript:']) assert.ok(!html.includes(bad), `${path} has no ${bad}`);
  }
  assert.match(prose(built, 'events/index.html'), /&#x3C;script>alert\(1\)&#x3C;\/script>|&lt;script&gt;alert\(1\)&lt;\/script&gt;/);

  // With --strict, they stop the build.
  await assert.rejects(run(process.execPath, [CLI, 'build', dir, '--out', join(scratch, 'planted-out'), '--strict']), /warnings? with --strict/);
});

test('two operations whose names make the same address stop the build, naming both', async () => {
  const dir = await eventsSite(
    lines(
      'asyncapi: 3.0.0',
      'info: { title: Twins, version: "1" }',
      'channels: { a: { address: a } }',
      'operations:',
      "  on.sign-up: { action: send, channel: { $ref: '#/channels/a' } }",
      "  on/sign/up: { action: send, channel: { $ref: '#/channels/a' } }",
    ),
  );
  await assert.rejects(buildSite(dir, { renderer }), {
    message: 'api/events.yaml: the operation "on.sign-up" and the operation "on/sign/up" would both get the page events/on-sign-up/. Rename one of them.',
  });
});

test('an operation or tag called "index" gets the page index-1, listed by its name, since index is the folder\'s own page', async () => {
  const file = lines(
    'asyncapi: 3.0.0',
    'info: { title: Index, version: "1" }',
    'channels: { c: { address: c } }',
    'operations:',
    "  index: { action: send, channel: { $ref: '#/channels/c' }, tags: [{ name: Index }] }",
    "  other: { action: receive, channel: { $ref: '#/channels/c' } }",
  );
  const built = await buildSite(await eventsSite(file), { renderer });
  assert.deepEqual(built.warnings, []);
  assert.deepEqual(pagesOf(built).map((page) => page.path).filter((path) => path.startsWith('events')), ['events', 'events/index-1', 'events/other']);
  assert.match(sidebar(built), /<a href="\/events\/index-1\/">index<\/a>/);
  assert.ok(hrefs(prose(built, 'events/index.html')).includes('/events/index-1/'));
  assert.match(text(built, 'llms.txt'), /\[index\]\(\/events\/index-1\.md\)/);

  const byTag = await buildSite(await eventsSite(file, {}, { per: 'tag' }), { renderer });
  assert.deepEqual(byTag.warnings, []);
  assert.deepEqual(pagesOf(byTag).map((page) => page.path).filter((path) => path.startsWith('events')), ['events', 'events/index-1', 'events/other']);
  assert.match(sidebar(byTag), /<a href="\/events\/index-1\/">Index<\/a>/);
});

// ---- Versions and translations --------------------------------------------------------------------------

test('plainnib version copies the asyncapi entries with their files, and a version\'s pages show that version\'s file', async () => {
  const dir = await copySite();
  const made = await makeVersion(dir, '1.0');
  assert.deepEqual(made.changes.slice(1), [
    'Added an "asyncapi" entry for versions/1.0/api/greenhouse.yaml, with its pages in versions/1.0/reference/greenhouse.',
    'Added an "asyncapi" entry for versions/1.0/api/rides.json, with its pages in versions/1.0/reference/rides.',
  ]);
  const settings = JSON.parse(await readFile(join(dir, 'plainnib.json'), 'utf8')) as { asyncapi: unknown[] };
  assert.deepEqual(settings.asyncapi.slice(2), [
    { file: 'versions/1.0/api/greenhouse.yaml', folder: 'versions/1.0/reference/greenhouse' },
    { file: 'versions/1.0/api/rides.json', folder: 'versions/1.0/reference/rides', per: 'tag' },
  ]);
  // The current docs move on: the operation gets a new title there, and the version keeps the old one.
  const current = join(dir, 'api', 'greenhouse.yaml');
  await writeFile(current, (await readFile(current, 'utf8')).replace('title: Receive sensor readings', 'title: Read the sensors'));
  const built = await buildSite(dir, { renderer });
  assert.deepEqual(built.warnings, []);
  assert.match(text(built, 'reference/greenhouse/receivereadings.md'), /^# Read the sensors\n/);
  assert.match(text(built, '1.0/reference/greenhouse/receivereadings.md'), /^# Receive sensor readings\n/);
  assert.deepEqual(hrefs(prose(built, '1.0/reference/greenhouse/index.html')).filter((href) => href.includes('receivereadings')), ['/1.0/reference/greenhouse/receivereadings/', '/1.0/reference/greenhouse/receivereadings/']);
});

test('the pages are shown untranslated in each language of a translated site, and can be translated', async () => {
  const dir = await copySite({
    'plainnib.json': json({
      title: 'Greenhouse docs',
      i18n: { defaultLanguage: 'en', languages: ['en', 'vi'] },
      asyncapi: [{ file: 'api/greenhouse.yaml', folder: 'reference/greenhouse' }],
    }),
    'index.md': '# Home\n',
    'reference/greenhouse/setvents.vi.md': '# Mở hoặc đóng cửa thông gió\n',
  });
  const built = await buildSite(dir, { renderer });
  assert.deepEqual(built.warnings.filter((warning) => !warning.startsWith('plainnib.json: "i18n" has no "text"')), []);
  assert.deepEqual(
    pagesOf(built).filter((page) => page.path.includes('greenhouse')).map((page) => `${page.language} /${page.path}`),
    ['en /reference/greenhouse', 'en /reference/greenhouse/receivereadings', 'en /reference/greenhouse/sendalert', 'en /reference/greenhouse/setvents', 'vi /vi/reference/greenhouse/setvents'],
  );
  assert.ok(built.files.has('vi/reference/greenhouse/receivereadings/index.html'));
  assert.match(prose(built, 'vi/reference/greenhouse/receivereadings/index.html'), /Greenhouse monitor <strong>receives<\/strong>/);
  assert.match(text(built, 'vi/reference/greenhouse/setvents/index.html'), /Mở hoặc đóng cửa thông gió/);
  // The overview in Vietnamese links to the Vietnamese pages.
  assert.ok(hrefs(prose(built, 'vi/reference/greenhouse/index.html')).includes('/vi/reference/greenhouse/setvents/'));
});
