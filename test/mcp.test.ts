import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, request as httpRequest, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { buildSite, writeSite, type PagesFile } from '../src/build.ts';
import { createDocsMcpHandler, handleNodeRequest, type DocsMcpHandler } from '../src/mcp/http.ts';
import { findPage } from '../src/mcp/server.ts';
import { buildSource, folderSource, urlSource } from '../src/mcp/source.ts';
import { folderFiles, serveStatic } from '../src/server/static.ts';

const SAMPLE = new URL('./fixtures/sample/', import.meta.url).pathname;
const CLI = new URL('../src/cli/main.ts', import.meta.url).pathname;
let dist: string;
let tmp: string;

before(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'plainnib-mcp-'));
  dist = join(tmp, 'dist');
  await writeSite(await buildSite(SAMPLE), dist);
});
after(async () => {
  await rm(tmp, { recursive: true, force: true });
});

let nextId = 1;
/** Calls a tool the way a stateless HTTP client does: one JSON-RPC request, no session. */
async function callTool(handler: DocsMcpHandler, name: string, args: object, headers: Record<string, string> = {}) {
  const response = await handler.fetch(
    new Request('http://localhost/mcp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'mcp-protocol-version': '2025-06-18',
        ...headers,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: nextId++, method: 'tools/call', params: { name, arguments: args } }),
    }),
  );
  const body = await response.text();
  const json = body.startsWith('{') ? body : (/^data: (.*)$/m.exec(body)?.[1] ?? 'null');
  return { status: response.status, message: JSON.parse(json) as { result?: { content: { text: string }[]; isError?: boolean } } };
}

const toolText = (message: { result?: { content: { text: string }[] } }) => message.result?.content[0]?.text ?? '';

test('list_pages, read_page and search_docs answer from a built folder', async () => {
  const handler = createDocsMcpHandler({ site: dist });
  try {
    const list = toolText((await callTool(handler, 'list_pages', {})).message);
    assert.match(list, /^Sample Docs: 5 pages\./);
    assert.match(list, /## Guides \(`guides`\)\n- Guides overview: https:\/\/example\.com\/docs\/guides\//);

    const page = toolText((await callTool(handler, 'read_page', { url: 'guides/setup' })).message);
    assert.match(page, /^# Setup\n\nURL: https:\/\/example\.com\/docs\/guides\/setup\/\n/);

    const hits = toolText((await callTool(handler, 'search_docs', { query: 'deploy', limit: 1 })).message);
    assert.equal(hits, '1. Deploy\n   https://example.com/docs/guides/deploy/\n   Upload the dist folder anywhere.');

    const missing = (await callTool(handler, 'read_page', { url: '/docs/guides/setp' })).message;
    assert.equal(missing.result?.isError, true);
    assert.match(toolText(missing), /Close matches:\n- Setup: https:\/\/example\.com\/docs\/guides\/setup\//);

    const tooLong = (await callTool(handler, 'search_docs', { query: 'x'.repeat(201) })).message;
    assert.equal(tooLong.result?.isError, true);
  } finally {
    await handler.close();
  }
});

test('read_page accepts the many ways an agent writes a page address', () => {
  const site: PagesFile = {
    version: 1,
    title: 'T',
    description: '',
    url: 'https://example.com/docs/',
    pages: [
      { path: '', title: 'Home', description: '', section: '', url: '', markdown: 'index.md' },
      { path: 'guides/setup', title: 'Setup', description: '', section: '', url: '', markdown: 'guides/setup.md' },
    ],
  };
  for (const input of [
    'guides/setup',
    '/guides/setup/',
    '/docs/guides/setup',
    'https://example.com/docs/guides/setup/#configure',
    'https://example.com/docs/guides/setup.md',
    '/docs/guides/setup/index.html',
    'Guides/Setup',
  ]) {
    assert.equal(findPage(site, input)?.path, 'guides/setup', input);
  }
  for (const input of ['/', '/docs/', 'https://example.com/docs/', 'index.md', '/docs/index.html']) {
    assert.equal(findPage(site, input)?.path, '', input);
  }
  assert.equal(findPage(site, '../../etc/passwd'), undefined);
  assert.equal(findPage(site, 'guides/setup/../../secret'), undefined);
});

test('on 127.0.0.1, foreign Host and Origin headers are refused; requests without Origin pass', async () => {
  const handler = createDocsMcpHandler({ site: folderSource(dist), localOnly: true });
  try {
    assert.equal((await callTool(handler, 'list_pages', {}, { origin: 'https://evil.example' })).status, 403);
    assert.equal((await callTool(handler, 'list_pages', {}, { host: 'evil.example' })).status, 403);
    assert.equal((await callTool(handler, 'list_pages', {}, { host: 'localhost:4180' })).status, 200);
    const local = { host: 'localhost:4180', origin: 'http://localhost:4180' };
    assert.equal((await callTool(handler, 'list_pages', {}, local)).status, 200);
  } finally {
    await handler.close();
  }
});

/** Starts a server on a free port picked by the system. */
async function start(server: Server): Promise<string> {
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

test('the Node bridge refuses request bodies over 64 KB', async () => {
  const handler = createDocsMcpHandler({ site: folderSource(dist) });
  const server = createServer((req, res) => void handleNodeRequest(handler, req, res));
  const origin = await start(server);
  try {
    const status = await new Promise<number>((done, fail) => {
      const req = httpRequest(`${origin}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json' } }, (res) => {
        res.resume();
        done(res.statusCode ?? 0);
      });
      req.on('error', fail);
      req.end('x'.repeat(100_000));
    });
    assert.equal(status, 413);
  } finally {
    server.closeAllConnections();
    server.close();
    await handler.close();
  }
});

test('URL mode reads the same files from a site on the web, and only from that site', async () => {
  const files = folderFiles(dist);
  const server = createServer((req, res) => void serveStatic(req, res, { base: '/docs/', source: files }));
  const origin = await start(server);
  try {
    const docs = await urlSource(`${origin}/docs`).load();
    assert.equal(docs.site.pages.length, 5);
    const setup = docs.site.pages.find((page) => page.path === 'guides/setup');
    assert.ok(setup);
    assert.match(await docs.markdown(setup), /^# Setup/);
    // A full address in pages.json is read as a path on the same site, never fetched.
    await assert.rejects(docs.markdown({ ...setup, markdown: 'https://evil.example/x.md' }), /\/docs\/https%3A\/\/evil\.example\/x\.md answered 404/);
    await assert.rejects(docs.markdown({ ...setup, markdown: '../../x.md' }), /not part of/);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

test('a build in memory works as a source too', async () => {
  const docs = await buildSource(await buildSite(SAMPLE)).load();
  assert.equal(docs.search.search('install', 1)[0]?.path, 'getting-started');
});

test('plainnib mcp answers over stdio', async () => {
  const child = spawn(process.execPath, [CLI, 'mcp', dist], { stdio: ['pipe', 'pipe', 'pipe'] });
  const replies: Record<number, { result?: { content?: { text: string }[]; serverInfo?: { name: string; websiteUrl?: string } } }> = {};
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
        if (message.id === 2) done();
      }
    });
  });
  const send = (message: object) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  send({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } });
  send({ method: 'notifications/initialized' });
  send({ id: 2, method: 'tools/call', params: { name: 'read_page', arguments: { url: '/' } } });
  await got;
  child.stdin.end();
  await new Promise((done) => child.on('close', done));
  assert.equal(replies[1]?.result?.serverInfo?.name, 'plainnib');
  assert.equal(replies[1]?.result?.serverInfo?.websiteUrl, 'https://www.plainnib.com');
  assert.match(replies[2]?.result?.content?.[0]?.text ?? '', /^# Welcome\n/);
});
