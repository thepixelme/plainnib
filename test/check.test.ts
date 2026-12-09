import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { buildSite } from '../src/build.ts';
import { checkLinks, isPrivateAddress } from '../src/check/links.ts';

const CLI = new URL('../src/cli/main.ts', import.meta.url).pathname;
let scratch: string;
let server: Server;
let base: string;

before(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'plainnib-check-'));
  // A stand-in for other sites: each path answers the way a real site might.
  let hops = 0;
  server = createServer((request, response) => {
    const path = request.url ?? '/';
    if (path === '/ok') return response.writeHead(200).end('fine');
    if (path === '/gone') return response.writeHead(410).end();
    if (path === '/missing') return response.writeHead(404).end();
    if (path === '/forbidden') return response.writeHead(403).end();
    if (path === '/no-head') return response.writeHead(request.method === 'HEAD' ? 405 : 200).end();
    if (path === '/moved') return response.writeHead(301, { location: '/ok' }).end();
    if (path === '/loop') return response.writeHead(302, { location: `/loop?${++hops}` }).end();
    if (path.startsWith('/loop?')) return response.writeHead(302, { location: `/loop?${++hops}` }).end();
    if (path === '/slow') return void setTimeout(() => response.writeHead(200).end(), 2000);
    response.writeHead(404).end();
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const address = server.address();
  base = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
});
after(async () => {
  server.closeAllConnections();
  await new Promise((done) => server.close(done));
  await rm(scratch, { recursive: true, force: true });
});

async function site(files: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(join(scratch, 'site-'));
  for (const [name, text] of Object.entries(files)) {
    await mkdir(join(dir, name, '..'), { recursive: true });
    await writeFile(join(dir, name), text);
  }
  return dir;
}

function run(args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((done) => {
    execFile(process.execPath, [CLI, ...args], (error, stdout, stderr) => {
      done({ code: error ? Number(error.code ?? 1) : 0, stdout, stderr });
    });
  });
}

test('# links are checked against the ids on the page they point to, with the line', async () => {
  const dir = await site({
    'a.md': '# A\n\n## Here\n\n[ok](#here) [bad](#nowhere)\n\n[other](b.mdx#pnpm) [other bad](b.mdx#nope)\n\n<a href="#top">top</a> <a href="b.mdx#why">why</a>\n',
    'b.mdx': '# B\n\n<Tabs items={["npm", "pnpm"]}>\n<Tab>a</Tab>\n<Tab id="pnpm">b</Tab>\n</Tabs>\n\n<Accordions>\n<Accordion title="Why" id="why">x</Accordion>\n</Accordions>\n',
  });
  const build = await buildSite(dir);
  assert.deepEqual(build.warnings.sort(), [
    'a.md:5 links to #nowhere, but this page has no heading or element with that id.',
    'a.md:7 links to #nope, but b.mdx has no heading or element with that id.',
  ]);
});

test('links to other sites are gathered from pages, settings and folder files, with where they are', async () => {
  const dir = await site({
    'plainnib.json': JSON.stringify({ links: [{ text: 'Blog', href: 'https://example.org/blog' }], banner: { text: 'Hi', href: 'https://example.org/news' } }),
    '_meta.json': JSON.stringify({ pages: ['index', '[Shop](https://example.org/shop)'] }),
    'index.md': '# Home\n\nSee [a site](https://example.org/a#part) and <a href="http://example.org/b">b</a>. Mail [me](mailto:x@example.org).\n',
  });
  const build = await buildSite(dir);
  assert.deepEqual(
    build.externalLinks.map((link) => `${link.where} ${link.url}`).sort(),
    [
      '_meta.json https://example.org/shop',
      'index.md:3 http://example.org/b',
      'index.md:3 https://example.org/a#part',
      'plainnib.json https://example.org/blog',
      'plainnib.json https://example.org/news',
    ],
  );
});

test('site paths in the settings and folder files are checked against the files the build makes', async () => {
  const dir = await site({
    'plainnib.json': JSON.stringify({
      links: [{ text: 'Gone', href: '/nope/' }, { text: 'For AI', href: '/llms.txt' }],
      banner: { text: 'Hi', href: '/guides/a/#top' },
    }),
    '_meta.json': JSON.stringify({ pages: ['index', 'guides', '[Old](/old/)', '[Logo](/img/logo.svg)'] }),
    'index.md': '# Home\n',
    'guides/a.md': '# A\n',
    'img/logo.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>',
  });
  const build = await buildSite(dir);
  assert.deepEqual(build.warnings.sort(), [
    '_meta.json links to /old/, but there is no such page or file.',
    'plainnib.json links to /nope/, but there is no such page or file.',
  ]);
});

test('only 404 and 410 are broken; HEAD falls back to GET, redirects are followed, the rest is unchecked', async () => {
  const link = (path: string) => ({ url: `${base}${path}`, where: 'index.md:1' });
  const results = await checkLinks(
    ['/ok', '/gone', '/missing', '/forbidden', '/no-head', '/moved', '/loop', '/slow', '/ok#part'].map(link),
    { allowPrivate: true, timeout: 500 },
  );
  const byPath = Object.fromEntries(results.map((r) => [r.url.slice(base.length), `${r.status} ${r.detail}`]));
  assert.deepEqual(byPath, {
    '/ok': 'ok 200',
    '/gone': 'broken 410',
    '/missing': 'broken 404',
    '/forbidden': 'unchecked 403',
    '/no-head': 'ok 200',
    '/moved': 'ok 200',
    '/loop': 'unchecked more than 5 redirects',
    '/slow': 'unchecked timed out after 0.5 s',
  });
  assert.deepEqual(results.find((r) => r.url === `${base}/ok`)?.where, ['index.md:1', 'index.md:1'], 'the same page with a # part is checked once');
});

test('links to this computer and private networks are skipped, not requested', async () => {
  let asked = false;
  server.once('request', () => {
    asked = true;
  });
  const results = await checkLinks([
    { url: `${base}/ok`, where: 'a.md:1' },
    { url: 'http://localhost:9/', where: 'a.md:2' },
    { url: 'http://[::1]:9/', where: 'a.md:3' },
    { url: 'http://192.168.1.1/', where: 'a.md:4' },
  ]);
  assert.deepEqual(results.map((r) => `${r.status} ${r.detail}`), Array(4).fill('skipped a private address'));
  assert.equal(asked, false);
  for (const address of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.0.1', '169.254.169.254', '100.64.0.1', '::1', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1', '0.0.0.0']) {
    assert.equal(isPrivateAddress(address), true, address);
  }
  for (const address of ['93.184.215.14', '1.1.1.1', '2606:4700:4700::1111', '::ffff:1.1.1.1']) {
    assert.equal(isPrivateAddress(address), false, address);
  }
});

test('--strict makes build and check fail on any warning; a missing url is only a note', async () => {
  const clean = await site({ 'index.md': '# Home\n\nHello.\n' });
  const out = join(clean, 'dist');
  const passed = await run(['build', clean, '--out', out, '--strict']);
  assert.equal(passed.code, 0, passed.stderr);
  assert.match(passed.stdout, /note: plainnib\.json has no "url"/);

  const broken = await site({ 'index.md': '# Home\n\n[gone](gone.md)\n' });
  const failed = await run(['build', broken, '--out', join(broken, 'dist'), '--strict']);
  assert.equal(failed.code, 1);
  assert.match(failed.stderr, /warning: index\.md:3 links to gone\.md[^]*error: 1 warning with --strict, so nothing was written\./);
  assert.deepEqual(await readdir(broken), ['index.md']);
  const elsewhere = await mkdtemp(join(scratch, 'out-'));
  assert.equal((await run(['build', broken, '--out', elsewhere])).code, 0, 'without --strict, warnings do not fail');

  const checked = await run(['check', broken, '--strict']);
  assert.equal(checked.code, 1);
  assert.match(checked.stdout, /1 page: 1 warning\. Links to other sites: 0 fine, 0 broken, 0 not checked\./);
});

test('--strict fails on a javascript: link', async () => {
  const dir = await site({ 'index.md': '# Home\n\n[Run](javascript:alert(1))\n' });
  const failed = await run(['build', dir, '--out', join(dir, 'dist'), '--strict']);
  assert.equal(failed.code, 1);
  assert.match(failed.stderr, /warning: index\.md:3 has a javascript: link, which would run code, so it is not linked/);
});
