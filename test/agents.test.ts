import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { buildSite, type PagesFile, type SiteBuild } from '../src/build.ts';
import { createDocsMcpHandler, type DocsMcpHandler } from '../src/mcp/http.ts';
import { buildSource, type DocsSource } from '../src/mcp/source.ts';
import { loadSearchFile, OLD_SEARCH_FILE, type SearchFile } from '../src/search/index.ts';
import { prefersMarkdown, serveStatic, type FileSource } from '../src/server/static.ts';

const TABS = new URL('./fixtures/tabs/', import.meta.url).pathname;
let scratch: string;
let tabs: SiteBuild;
/** A site whose sections all mention "token", to show that the section filter runs inside the search. */
let sections: SiteBuild;

async function site(files: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(join(scratch, 'site-'));
  for (const [name, text] of Object.entries(files)) {
    await mkdir(join(dir, name, '..'), { recursive: true });
    await writeFile(join(dir, name), text);
  }
  return dir;
}

before(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'plainnib-agents-'));
  tabs = await buildSite(TABS);
  sections = await buildSite(
    await site({
      'plainnib.json': '{ "title": "Shop", "url": "https://example.com/" }',
      'index.md': '# Home\n\nA token for everyone.\n',
      'help/_meta.json': '{ "title": "Help center", "root": true }',
      'help/a.md': '# Token basics\n\nA token, a token, a token.\n',
      'help/b.md': '# Token limits\n\nEvery token has limits.\n',
      'developers/_meta.json': '{ "title": "Developers", "root": true }',
      'developers/c.md': '# Signing\n\nSign the token.\n',
    }),
  );
});
after(() => rm(scratch, { recursive: true, force: true }));

const text = (build: SiteBuild, path: string) => {
  const data = build.files.get(path)?.data;
  assert.ok(data !== undefined, `${path} was not built`);
  return String(data);
};

test('each page has Copy Markdown, hidden until the script runs, and Open links when the site has an address', async () => {
  const html = text(tabs, 'help/orders/index.html');
  assert.match(html, /<button type="button" class="page-action" data-copy-markdown="\/help\/orders\.md" hidden>/);
  const prompt = encodeURIComponent('Read https://example.com/help/orders.md so I can ask you about it.');
  assert.ok(html.includes(`href="https://chatgpt.com/?q=${prompt}"`), 'ChatGPT link');
  assert.ok(html.includes(`href="https://claude.ai/new?q=${prompt}"`), 'Claude link');
  assert.doesNotMatch(text(tabs, 'index.html'), /page-actions/, 'the home layout has its own buttons');
  assert.doesNotMatch(text(tabs, '404.html'), /page-actions/);

  const noUrl = await buildSite(await site({ 'index.md': '# Home\n\nHi.\n', 'a.md': '# A\n' }));
  const plain = text(noUrl, 'a/index.html');
  assert.match(plain, /data-copy-markdown="\/a\.md"/);
  assert.doesNotMatch(plain, /Open in/, 'an app cannot read a page that is not on the web');

  const off = await buildSite(
    await site({ 'plainnib.json': '{ "url": "https://example.com/", "pageActions": false }', 'a.md': '# A\n' }),
  );
  assert.doesNotMatch(text(off, 'a/index.html'), /page-actions/);
});

test('every section gets its own llms-full.txt, and llms.txt links to it', () => {
  const help = text(tabs, 'help/llms-full.txt');
  assert.ok(help.startsWith('# Tabs Site: Help center\n'), help.slice(0, 80));
  assert.match(help, /URL: https:\/\/example\.com\/help\/orders\//);
  assert.doesNotMatch(help, /URL: https:\/\/example\.com\/developers\//);
  assert.ok(tabs.files.has('developers/llms-full.txt'));
  assert.equal(tabs.files.has('(start)/llms-full.txt'), false, 'a group folder is not a section');
  assert.match(
    text(tabs, 'llms.txt'),
    /## Help center\n\n- \[Help center, every page in one file\]\(https:\/\/example\.com\/help\/llms-full\.txt\)/,
  );
});

test('pages.json names each section, and search.json is version 3 with the section of each part', () => {
  const pages = JSON.parse(text(tabs, '_plainnib/pages.json')) as PagesFile;
  const orders = pages.pages.find((page) => page.path === 'help/orders');
  assert.equal(orders?.section, 'Help center');
  assert.equal(orders?.sectionName, 'help');
  assert.equal(pages.pages.find((page) => page.path === 'install')?.sectionName, '');
  const search = JSON.parse(text(tabs, '_plainnib/search.json')) as SearchFile;
  assert.equal(search.version, 3);
  const index = loadSearchFile(search);
  assert.deepEqual(
    index.search('orders', 5, 'developers').map((hit) => hit.path),
    [],
  );
  assert.equal(index.search('orders', 5, 'help')[0]?.path, 'help/orders');
});

test('the search dialog has a filter per tab, starting on the page’s own tab', async () => {
  const filters = (html: string) => [...html.matchAll(/data-search-section="([^"]*)" aria-pressed="(true|false)">([^<]*)/g)].map((m) => `${m[1]}:${m[2]}:${m[3]}`);
  assert.deepEqual(filters(text(tabs, 'help/orders/index.html')), [':false:All', 'help:true:Help center', 'developers:false:Developers']);
  assert.deepEqual(filters(text(tabs, 'status/index.html')), [':true:All', 'help:false:Help center', 'developers:false:Developers']);
  const flat = await buildSite(await site({ 'guides/a.md': '# A\n' }));
  assert.doesNotMatch(text(flat, 'guides/a/index.html'), /search-filters/, 'no tabs, no filters');
});

test('dev and serve send the Markdown copy to requests that ask for Markdown first', async () => {
  assert.equal(prefersMarkdown('text/markdown'), true);
  assert.equal(prefersMarkdown('text/markdown, text/html;q=0.9'), true);
  assert.equal(prefersMarkdown('text/markdown;q=0.9, */*;q=0.1'), true);
  assert.equal(prefersMarkdown('text/html, text/markdown'), false, 'a tie gets the page');
  assert.equal(prefersMarkdown('text/markdown, */*'), false, 'anything at all gets the page');
  assert.equal(prefersMarkdown('*/*'), false);
  assert.equal(prefersMarkdown('text/html;q=0.5, text/markdown;q=0'), false);
  assert.equal(prefersMarkdown(undefined), false);

  const source: FileSource = {
    async read(path) {
      const file = tabs.files.get(path);
      return file?.data;
    },
  };
  const server = createServer((req, res) => void serveStatic(req, res, { base: '/', source }));
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const markdown = await fetch(`${origin}/help/orders/`, { headers: { accept: 'text/markdown' } });
    assert.equal(markdown.headers.get('content-type'), 'text/markdown; charset=utf-8');
    assert.equal(markdown.headers.get('vary'), 'Accept');
    assert.ok((await markdown.text()).startsWith('# Orders'));
    const page = await fetch(`${origin}/help/orders/`, { headers: { accept: 'text/html,*/*;q=0.8' } });
    assert.equal(page.headers.get('content-type'), 'text/html; charset=utf-8');
    assert.equal(page.headers.get('vary'), 'Accept');
    const home = await fetch(`${origin}/`, { headers: { accept: 'text/markdown' } });
    assert.equal(home.headers.get('content-type'), 'text/markdown; charset=utf-8');
    const file = await fetch(`${origin}/llms.txt`, { headers: { accept: 'text/markdown' } });
    assert.equal(file.headers.get('vary'), null, 'only pages have two forms');
  } finally {
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
  }
});

let nextId = 1;
async function rpc(handler: DocsMcpHandler, method: string, params: object) {
  const response = await handler.fetch(
    new Request('http://localhost/mcp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'mcp-protocol-version': '2025-06-18',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: nextId++, method, params }),
    }),
  );
  const body = await response.text();
  const json = body.startsWith('{') ? body : (/^data: (.*)$/m.exec(body)?.[1] ?? 'null');
  return JSON.parse(json) as {
    result?: { content?: { text: string }[]; isError?: boolean; tools?: { name: string; description: string }[] };
  };
}
const call = async (handler: DocsMcpHandler, name: string, args: object) => {
  const { result } = await rpc(handler, 'tools/call', { name, arguments: args });
  return { text: result?.content?.[0]?.text ?? '', isError: result?.isError === true };
};

test('MCP search takes a section, counts the limit after filtering, and names the sections', async () => {
  const handler = createDocsMcpHandler({ site: buildSource(sections) });
  try {
    const tools = (await rpc(handler, 'tools/list', {})).result?.tools ?? [];
    const search = tools.find((tool) => tool.name === 'search_docs');
    assert.match(search?.description ?? '', /pass section, one of: Developers \(`developers`\), Help center \(`help`\)\./);

    const one = await call(handler, 'search_docs', { query: 'token', limit: 1, section: 'developers' });
    assert.match(one.text, /^1\. Signing\n {3}https:\/\/example\.com\/developers\/c\//);
    const all = await call(handler, 'search_docs', { query: 'token', limit: 1 });
    assert.doesNotMatch(all.text, /Signing/, 'without a section, the best match overall comes first');

    const unknown = await call(handler, 'search_docs', { query: 'token', section: 'Help' });
    assert.equal(unknown.isError, true);
    assert.equal(unknown.text, 'There is no section "Help". The sections are: Developers (`developers`), Help center (`help`).');

    const list = await call(handler, 'list_pages', {});
    assert.match(list.text, /## Help center \(`help`\)\n- Token basics/);
  } finally {
    await handler.close();
  }
});

test('MCP read_page gives MDX pages in their Markdown form', async () => {
  const handler = createDocsMcpHandler({ site: buildSource(tabs) });
  try {
    const page = await call(handler, 'read_page', { url: '/components/' });
    assert.ok(page.text.startsWith('# Components\n\nURL: https://example.com/components/'), page.text.slice(0, 80));
    assert.doesNotMatch(page.text, /<Tabs|<Callout|<Accordion/);
  } finally {
    await handler.close();
  }
});

test('a site built before sections still searches, but says to rebuild when asked for one', async () => {
  const docs = await buildSource(sections).load();
  const oldSearch = JSON.parse(text(sections, '_plainnib/search.json')) as SearchFile;
  const site: PagesFile = { ...docs.site, pages: docs.site.pages.map(({ sectionName: _, ...page }) => page as never) };
  const old: DocsSource = {
    label: 'old',
    load: async () => ({ ...docs, site, search: loadSearchFile({ ...oldSearch, version: 1 }) }),
  };
  const handler = createDocsMcpHandler({ site: old });
  try {
    const tools = (await rpc(handler, 'tools/list', {})).result?.tools ?? [];
    assert.doesNotMatch(tools.find((tool) => tool.name === 'search_docs')?.description ?? '', /one of:/);
    assert.match((await call(handler, 'search_docs', { query: 'token' })).text, /^1\. /);
    const filtered = await call(handler, 'search_docs', { query: 'token', section: 'help' });
    assert.equal(filtered.isError, true);
    assert.equal(filtered.text, OLD_SEARCH_FILE);
  } finally {
    await handler.close();
  }
});
