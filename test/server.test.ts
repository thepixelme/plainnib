import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { buildSite, writeSite } from '../src/build.ts';
import { startDev } from '../src/server/dev.ts';
import { folderFiles, serveStatic } from '../src/server/static.ts';

const SAMPLE = new URL('./fixtures/sample/', import.meta.url).pathname;
let tmp: string;
let origin: string;
const server = createServer();

before(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'plainnib-server-'));
  await writeSite(await buildSite(SAMPLE), join(tmp, 'dist'));
  const files = folderFiles(join(tmp, 'dist'));
  server.on('request', (req, res) => void serveStatic(req, res, { base: '/docs/', source: files }));
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  server.closeAllConnections();
  server.close();
  await rm(tmp, { recursive: true, force: true });
});

const get = (path: string) => fetch(origin + path, { redirect: 'manual' });

test('pages are served at their folder URL, under the sub-path', async () => {
  const page = await get('/docs/guides/setup/');
  assert.equal(page.status, 200);
  assert.equal(page.headers.get('content-type'), 'text/html; charset=utf-8');
  assert.match(await page.text(), /<h1>Setup<\/h1>/);
  const copy = await get('/docs/guides/setup.md');
  assert.equal(copy.headers.get('content-type'), 'text/markdown; charset=utf-8');
});

test('missing slashes redirect, and the site root redirects to the sub-path', async () => {
  const noSlash = await get('/docs/guides/setup?x=1');
  assert.equal(noSlash.status, 301);
  assert.equal(noSlash.headers.get('location'), '/docs/guides/setup/?x=1');
  assert.equal((await get('/')).headers.get('location'), '/docs/');
});

test('unknown paths get the 404 page, and nothing outside the site is served', async () => {
  const missing = await get('/docs/nope/');
  assert.equal(missing.status, 404);
  assert.match(await missing.text(), /Page not found/);
  assert.equal((await get('/docs/..%2f..%2fpackage.json')).status, 404);
  assert.equal((await get('/other/')).status, 404);
  assert.equal((await fetch(`${origin}/docs/`, { method: 'POST' })).status, 405);
});

test('dev rebuilds when a file changes and tells the browser to reload', async () => {
  const content = join(tmp, 'content');
  await rm(content, { recursive: true, force: true });
  await import('node:fs/promises').then((fs) => fs.mkdir(content));
  await writeFile(join(content, 'index.md'), '# First');
  const logs: string[] = [];
  const dev = await startDev(content, { port: 0, host: '127.0.0.1', log: (m) => logs.push(m) });
  try {
    assert.match(await (await fetch(dev.url)).text(), /<h1>First<\/h1>/);
    const events = await fetch(`${dev.url}_plainnib/live`);
    const reader = events.body!.getReader();
    await reader.read(); // the ": connected" comment
    await writeFile(join(content, 'index.md'), '# Second');
    let seen = '';
    while (!seen.includes('event: reload')) seen += new TextDecoder().decode((await reader.read()).value);
    await reader.cancel();
    assert.match(await (await fetch(dev.url)).text(), /<h1>Second<\/h1>/);
  } finally {
    await dev.close();
  }
});
