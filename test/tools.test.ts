import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { LATEST_PROTOCOL_VERSION } from '@modelcontextprotocol/server';
import { buildSite } from '../src/build.ts';
import { headersFromEnv, listTools, readEvents, type EventStreamState } from '../src/mcp/client.ts';
import { createDocsMcpHandler, handleNodeRequest, type DocsMcpHandler } from '../src/mcp/http.ts';
import { buildSource } from '../src/mcp/source.ts';

const SAMPLE = new URL('./fixtures/sample/', import.meta.url).pathname;
const CLI = new URL('../src/cli/main.ts', import.meta.url).pathname;
const OUR_TOOLS = ['list_pages', 'read_page', 'search_docs'];
let tmp: string;
let handler: DocsMcpHandler;

before(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'plainnib-tools-'));
  handler = createDocsMcpHandler({ site: buildSource(await buildSite(SAMPLE)) });
});
after(async () => {
  await handler.close();
  await rm(tmp, { recursive: true, force: true });
});

interface Message {
  jsonrpc: '2.0';
  id?: string | number | null;
  method?: string;
  params?: { cursor?: string; protocolVersion?: string };
  result?: unknown;
  error?: { code: number; message: string };
}

const names = (tools: unknown[]) => tools.map((tool) => (tool as { name: string }).name);

/** Starts a server on a free port picked by the system, and gives its `/mcp` address. */
async function start(server: Server): Promise<string> {
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`;
}

function stop(server: Server): void {
  server.closeAllConnections();
  server.close();
}

async function readMessage(req: IncomingMessage): Promise<Message | undefined> {
  let text = '';
  for await (const chunk of req) text += chunk;
  return text ? (JSON.parse(text) as Message) : undefined;
}

/** A server that answers each request with `respond`, for the error cases. */
function fakeServer(respond: (message: Message, res: ServerResponse) => void): Server {
  return createServer(async (req, res) => {
    const message = await readMessage(req);
    if (!message) return void res.writeHead(405).end();
    if (message.method === 'initialize') {
      res.writeHead(200, { 'content-type': 'application/json' });
      return void res.end(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { protocolVersion: '2025-11-25', capabilities: {}, serverInfo: { name: 'f', version: '1' } } }));
    }
    if (message.id === undefined) return void res.writeHead(202).end();
    respond(message, res);
  });
}

/** Runs `plainnib` and collects what it prints. */
function runCli(args: string[], env: Record<string, string> = {}): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, [CLI, ...args], { env: { ...process.env, ...env } });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => (stdout += chunk));
    child.stderr.on('data', (chunk: Buffer) => (stderr += chunk));
    child.on('error', fail);
    child.on('close', (code) => done({ code, stdout, stderr }));
  });
}

test('readEvents reads comments, ids, retry, multi-line data and lines split across chunks', async () => {
  const encoder = new TextEncoder();
  const accent = encoder.encode('data: é\n\n');
  const chunks = [
    ...['data: {"a":', '1}\r', '\n\r\n', ': a comment\n', 'id: 5\nretry: 250\n', 'event: other\ndata: x\n\n'].map((text) => encoder.encode(text)),
    ...['data:first\ndata: second\r\rdata\n\n', 'id: bad\0id\n'].map((text) => encoder.encode(text)),
    accent.slice(0, 7), // Cuts "é" in half.
    accent.slice(7),
    encoder.encode('data: cut off by the end of the stream'),
  ];
  const state: EventStreamState = {};
  const events: { event: string; data: string }[] = [];
  for await (const event of readEvents((async function* () { yield* chunks; })(), state)) events.push(event);
  assert.deepEqual(events, [
    { event: 'message', data: '{"a":1}' },
    { event: 'other', data: 'x' },
    { event: 'message', data: 'first\nsecond' },
    { event: 'message', data: '' },
    { event: 'message', data: 'é' },
  ]);
  assert.deepEqual(state, { lastId: '5', retry: 250 });
});

test('tools reads our own MCP server over HTTP, from the command line', async () => {
  const server = createServer((req, res) => void handleNodeRequest(handler, req, res));
  const address = await start(server);
  try {
    const out = join(tmp, 'http', 'tools.json');
    const run = await runCli(['tools', address, '-o', out, '--header-env', 'X-Docs-Token=PLAINNIB_TEST_TOKEN'], { PLAINNIB_TEST_TOKEN: 'sekrit-value' });
    assert.equal(run.code, 0, run.stderr);
    assert.equal(run.stdout, '');
    assert.equal(run.stderr, `Saved 3 tools from ${address} to ${out}.\n`);
    const text = await readFile(out, 'utf8');
    assert.ok(text.startsWith('{\n  "tools": [\n') && text.endsWith('}\n'));
    const tools = (JSON.parse(text) as { tools: { name: string; inputSchema: object }[] }).tools;
    assert.deepEqual(names(tools), OUR_TOOLS);
    assert.ok(tools.every((tool) => typeof tool.inputSchema === 'object'));
  } finally {
    stop(server);
  }
});

test('tools reads our own MCP server over stdio, and writes to stdout', async () => {
  const run = await runCli(['tools', '--', process.execPath, CLI, 'mcp', SAMPLE]);
  assert.equal(run.code, 0, run.stderr);
  assert.deepEqual(names((JSON.parse(run.stdout) as { tools: unknown[] }).tools), OUR_TOOLS);
  assert.match(run.stderr, /plainnib MCP server: 5 pages/); // The server's own stderr shows.
  assert.match(run.stderr, /^Saved 3 tools from .*main\.ts mcp .*sample\/\.$/m);
});

test('over HTTP: the session, protocol version and headers go with every request; streams, pings and pages are followed', async () => {
  const seen: { http: string; message?: Message; headers: IncomingMessage['headers'] }[] = [];
  let answerPing!: () => void;
  const pinged = new Promise<void>((done) => (answerPing = done));
  let resumeId: Message['id'];
  const reply = (id: Message['id'], result: unknown) => JSON.stringify({ jsonrpc: '2.0', id, result });
  const server = createServer(async (req, res) => {
    const message = await readMessage(req);
    seen.push({ http: req.method ?? '', message, headers: req.headers });
    if (req.method === 'DELETE') return void res.writeHead(405).end();
    if (req.method === 'GET') {
      // The rest of the stream that page 2's answer ended early.
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      return void res.end(`id: 7\ndata: ${reply(resumeId, { tools: [{ name: 'c' }] })}\n\n`);
    }
    if (message?.method === 'initialize') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'mcp-session-id': 'session-1' });
      const result = { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'fake', version: '1' } };
      return void res.end(`event: message\ndata: ${reply(message.id, result)}\n\n`);
    }
    if (message?.method === undefined) {
      // Our answers to the server's requests.
      res.writeHead(202).end();
      if (message?.id === 'ping-1') answerPing();
      return;
    }
    if (message.method === 'notifications/initialized') return void res.writeHead(202).end();
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    if (message.params?.cursor === undefined) {
      res.write(': keeping the connection open\r\n\r\n');
      res.write('event: message\r\nid: 1\r\ndata: {"jsonrpc":"2.0","method":"notifications/message","params":{"level":"info","data":"hi"}}\r\n\r\n');
      res.write(`data: ${JSON.stringify({ jsonrpc: '2.0', id: 'ping-1', method: 'ping' })}\n\n`);
      await pinged;
      const answer = JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { tools: [{ name: 'a' }, { name: 'b' }], nextCursor: 'page-2' } }, null, 1);
      res.end(`${answer.split('\n').map((line) => `data: ${line}\n`).join('')}\n`);
    } else {
      assert.equal(message.params.cursor, 'page-2');
      resumeId = message.id;
      res.write(`data: ${JSON.stringify({ jsonrpc: '2.0', id: 'roots-1', method: 'roots/list' })}\n\n`);
      res.end('id: 6\nretry: 10\ndata:\n\n'); // Ends before the answer; the client picks it up with GET.
    }
  });
  const address = await start(server);
  try {
    const headers = headersFromEnv(['Authorization=PLAINNIB_TEST_TOKEN'], { PLAINNIB_TEST_TOKEN: 'Bearer t0ken' });
    assert.deepEqual(names(await listTools({ url: address }, { headers })), ['a', 'b', 'c']);
  } finally {
    stop(server);
  }

  const steps = seen.map(({ http, message }) => (http !== 'POST' ? http : (message?.method ?? `answer to ${message?.id}`)));
  assert.deepEqual(steps, ['initialize', 'notifications/initialized', 'tools/list', 'answer to ping-1', 'tools/list', 'answer to roots-1', 'GET', 'DELETE']);
  const [first, ...rest] = seen;
  assert.equal(first?.message?.params?.protocolVersion, LATEST_PROTOCOL_VERSION);
  assert.equal(first?.headers.accept, 'application/json, text/event-stream');
  assert.equal(first?.headers['mcp-session-id'], undefined);
  assert.equal(first?.headers['mcp-protocol-version'], undefined);
  for (const { headers } of seen) assert.equal(headers.authorization, 'Bearer t0ken');
  for (const { headers } of rest) {
    assert.equal(headers['mcp-session-id'], 'session-1');
    assert.equal(headers['mcp-protocol-version'], '2025-06-18');
  }
  assert.deepEqual(seen[3]?.message, { jsonrpc: '2.0', id: 'ping-1', result: {} });
  assert.equal(seen[5]?.message?.error?.code, -32601);
  assert.equal(seen[6]?.headers['last-event-id'], '6');
  assert.equal(seen[6]?.headers.accept, 'text/event-stream');
});

test('over stdio: pings are answered, other requests declined, stray lines skipped, pages followed, and a lingering server stopped', async () => {
  const script = `
    const send = (m) => process.stdout.write(JSON.stringify(m) + '\\n');
    const pages = { '': { tools: [{ name: 'a' }], nextCursor: '2' }, '2': { tools: [{ name: 'b' }] } };
    let init, initialized = false;
    require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
      const m = JSON.parse(line);
      if (m.method === 'initialize') {
        init = m.id;
        process.stdout.write('a log line that is not JSON\\n');
        send({ jsonrpc: '2.0', method: 'notifications/message', params: { level: 'info', data: 'starting' } });
        send({ jsonrpc: '2.0', id: 'p1', method: 'ping' });
      } else if (m.id === 'p1') {
        if (JSON.stringify(m.result) !== '{}') process.exit(9);
        send({ jsonrpc: '2.0', id: 'r1', method: 'roots/list' });
      } else if (m.id === 'r1') {
        if (m.error?.code !== -32601) process.exit(8);
        send({ jsonrpc: '2.0', id: init, result: { protocolVersion: '2025-11-25', capabilities: { tools: {} }, serverInfo: { name: 'f', version: '1' } } });
      } else if (m.method === 'notifications/initialized') {
        initialized = true;
      } else if (m.method === 'tools/list') {
        if (!initialized) process.exit(7);
        send({ jsonrpc: '2.0', id: m.id, result: pages[m.params?.cursor ?? ''] });
      }
    });
    setInterval(() => {}, 1 << 30); // Lingers after its input closes, so it must be stopped.
  `;
  assert.deepEqual(names(await listTools({ command: process.execPath, args: ['-e', script] })), ['a', 'b']);
});

test('errors from the server say what went wrong, without the header values', async () => {
  const headers = { Authorization: 'Bearer do-not-show' };
  const cases: [(message: Message, res: ServerResponse) => void, RegExp][] = [
    [
      (message, res) => {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ jsonrpc: '2.0', id: message.id, error: { code: -32603, message: 'The tool registry is down' } }));
      },
      /answered tools\/list with an error: The tool registry is down \(code -32603\)$/,
    ],
    [
      (_, res) => {
        res.writeHead(401, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Token expired' } }));
      },
      /answered tools\/list with HTTP 401 Unauthorized: Token expired\. Check the headers given with --header-env\.$/,
    ],
    [(_, res) => void res.writeHead(500, { 'content-type': 'text/plain' }).end('boom\nstack…'), /answered tools\/list with HTTP 500 Internal Server Error: boom\.$/],
    [(_, res) => void res.writeHead(307, { location: '/mcp/' }).end(), /sent tools\/list on to http:\/\/127\.0\.0\.1:\d+\/mcp\/\. Use that address instead\.$/],
    [(_, res) => void res.writeHead(200, { 'content-type': 'text/html' }).end('<p>hi</p>'), /answered tools\/list with text\/html, not JSON or an event stream\.$/],
    [(_, res) => void res.writeHead(200, { 'content-type': 'application/json' }).end('{"jsonrpc":"2.0","id":2,"result":{}}'), /answered tools\/list without a list of tools\.$/],
  ];
  for (const [respond, expected] of cases) {
    const server = fakeServer(respond);
    const address = await start(server);
    try {
      await assert.rejects(listTools({ url: address }, { headers }), (error: Error) => {
        assert.match(error.message, expected);
        assert.ok(error.message.startsWith(address));
        assert.doesNotMatch(error.message, /do-not-show/);
        return true;
      });
    } finally {
      stop(server);
    }
  }
});

test("the server's own words in an error are shown on one line, without control characters, and cut short", async () => {
  const hostile = `\u001b]0;owned\u0007\u001b[2J${'x'.repeat(5000)}`;
  const cases: ((message: Message, res: ServerResponse) => void)[] = [
    (message, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id: message.id, error: { code: `\u001b[31m${'1'.repeat(5000)}`, message: `a\nb ${hostile}` } }));
    },
    (_, res) => void res.writeHead(500, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { message: hostile } })),
    (_, res) => void res.writeHead(500, { 'content-type': 'text/plain' }).end(hostile),
    (_, res) => void res.writeHead(502, 'y'.repeat(5000), { 'content-type': 'text/plain' }).end(),
    (_, res) => void res.writeHead(307, { location: `/${'z'.repeat(5000)}` }).end(),
    (_, res) => void res.writeHead(307, { location: 'http://[bad' }).end(),
    (_, res) => void res.writeHead(200, { 'content-type': `text/${'w'.repeat(5000)}` }).end(),
  ];
  for (const respond of cases) {
    const server = fakeServer(respond);
    const address = await start(server);
    try {
      await assert.rejects(listTools({ url: address }), (error: Error) => {
        assert.doesNotMatch(error.message, /[\u0000-\u001f\u007f-\u009f]/, error.message.slice(0, 300));
        assert.ok(error.message.length < 600, `${error.message.length} characters: ${error.message.slice(0, 300)}`);
        assert.ok(error.message.startsWith(address));
        return true;
      });
    } finally {
      stop(server);
    }
  }
});

test('a server that never answers times out, over HTTP and stdio', async () => {
  const server = fakeServer(() => {
    // Never answers.
  });
  const address = await start(server);
  try {
    await assert.rejects(listTools({ url: address }, { timeout: 200 }), new RegExp(`^Error: ${address} didn't answer tools/list within 0\\.2 s\\.$`));
  } finally {
    stop(server);
  }
  await assert.rejects(
    listTools({ command: process.execPath, args: ['-e', 'process.stdin.resume()'] }, { timeout: 200 }),
    /didn't answer initialize within 0\.2 s\.$/,
  );
});

test('a server program that exits or is missing is reported', async () => {
  await assert.rejects(listTools({ command: process.execPath, args: ['-e', 'process.exit(3)'] }), /exited with code 3 before answering initialize\.$/);
  await assert.rejects(listTools({ command: 'plainnib-no-such-program' }), /^Error: Couldn't start plainnib-no-such-program: .*ENOENT/);
});

test('--header-env reads only from the environment, and never echoes a value', async () => {
  assert.deepEqual(headersFromEnv(['X-Key = DOCS_KEY'], { DOCS_KEY: ' abc \n' }), { 'X-Key': 'abc' });
  assert.throws(() => headersFromEnv(['Authorization=PLAINNIB_TEST_UNSET'], {}), /the environment variable PLAINNIB_TEST_UNSET is not set, or is empty\.$/);
  assert.throws(() => headersFromEnv(['Authorization=PLAINNIB_TEST_EMPTY'], { PLAINNIB_TEST_EMPTY: '' }), /PLAINNIB_TEST_EMPTY is not set/);
  assert.throws(() => headersFromEnv(['Authorization=Bearer abc123']), (error: Error) => !error.message.includes('abc123'));
  assert.throws(() => headersFromEnv(['Authorization']), /needs a header name/);
  assert.throws(() => headersFromEnv(['Bad Name=X'], { X: 'y' }), /needs a header name/);
  assert.throws(() => headersFromEnv(['A=X'], { X: 'line\nbreak' }), (error: Error) => /line break/.test(error.message) && !error.message.includes('break\n'));
  await assert.rejects(listTools({ command: 'node' }, { headers: { A: 'b' } }), /only works with an address/);

  const run = await runCli(['tools', 'http://127.0.0.1:1/mcp', '--header-env', 'Authorization=PLAINNIB_TEST_UNSET']);
  assert.equal(run.code, 1);
  assert.match(run.stderr, /^error: --header-env Authorization=PLAINNIB_TEST_UNSET: the environment variable PLAINNIB_TEST_UNSET is not set/);
});

test('tools needs exactly one server: an address, or a command after --', async () => {
  for (const args of [['tools'], ['tools', 'http://127.0.0.1:1/mcp', '--', 'node']]) {
    const run = await runCli(args);
    assert.equal(run.code, 1);
    assert.match(run.stderr, /Give the server's address/);
  }
  assert.match((await runCli(['tools', 'server.js'])).stderr, /"server\.js" isn't a web address\. To start a server program, put its command after --/);
  assert.match((await runCli(['build', '--', 'x'])).stderr, /Only tools takes a command after --/);
  assert.match((await runCli(['tools', 'https://user:pw@example.com/mcp'])).stderr, /not in the address/);
});
