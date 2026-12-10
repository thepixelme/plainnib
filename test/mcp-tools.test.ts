import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { buildSite, type SiteBuild } from '../src/build.ts';
import { listTools } from '../src/mcp/client.ts';
import { createDocsMcpHandler, type DocsMcpHandler } from '../src/mcp/http.ts';
import { buildSource } from '../src/mcp/source.ts';
import { MarkdownRenderer, type RenderedPage } from '../src/markdown/render.ts';

const SAMPLE = new URL('./fixtures/sample/', import.meta.url).pathname;
const CLI = new URL('../src/cli/main.ts', import.meta.url).pathname;
const FRONT = '---\ntitle: Page\n---\n\n'; // the body starts on line 5

let scratch: string;
before(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'plainnib-mcp-tools-'));
});
after(() => rm(scratch, { recursive: true, force: true }));

/** A renderer that keeps what it rendered, for the table of contents and the search sections. */
class Recorder extends MarkdownRenderer {
  pages = new Map<string, RenderedPage>();
  override async render(...args: Parameters<MarkdownRenderer['render']>): Promise<RenderedPage> {
    const rendered = await super.render(...args);
    this.pages.set(args[0].file, rendered);
    return rendered;
  }
}

/** Writes a content folder, inside a folder of its own so `..` has somewhere to go. */
async function writeSite(files: Record<string, string>): Promise<string> {
  const outer = await mkdtemp(join(scratch, 'outer-'));
  const dir = join(outer, 'content');
  const all = { 'plainnib.json': '{ "title": "T", "url": "https://example.com/" }', 'other.md': '# Other\n\n## Part\n', ...files };
  for (const [path, data] of Object.entries(all)) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), data);
  }
  return dir;
}

/** Builds a site, keeping what `page.mdx` rendered to. */
async function buildFiles(files: Record<string, string> | string): Promise<{ build: SiteBuild; page: RenderedPage }> {
  const dir = typeof files === 'string' ? files : await writeSite(files);
  const renderer = new Recorder();
  try {
    const build = await buildSite(dir, { renderer });
    return { build, page: renderer.pages.get('page.mdx') as RenderedPage };
  } finally {
    await renderer.dispose();
  }
}

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;
const prose = (build: SiteBuild, path = 'page/index.html') =>
  /<div class="prose">([^]*?)<\/div>\n<\/article>/.exec(String(build.files.get(path)?.data))?.[1] ?? '';
const copy = (build: SiteBuild, path = 'page.md') => String(build.files.get(path)?.data);

const TOOLS = {
  tools: [
    {
      name: 'search_docs',
      title: 'Search the docs',
      description: 'Finds the parts of pages that match. See [the other page](other.md#part).',
      annotations: { readOnlyHint: true, destructiveHint: true, idempotentHint: true, openWorldHint: false },
      inputSchema: {
        type: 'object',
        properties: { query: { type: 'string', description: 'Words to find.' }, limit: { type: 'integer', default: 8 } },
        required: ['query'],
      },
      outputSchema: {
        type: 'object',
        properties: { hits: { type: 'array', items: { $ref: '#/$defs/Hit' } } },
        $defs: { Hit: { type: 'object', properties: { url: { type: 'string' }, more: { $ref: '#' } } } },
      },
    },
    {
      name: 'delete_page',
      annotations: { title: 'Delete a page', readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
      inputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
    },
    { name: 'ping', annotations: { destructiveHint: false, idempotentHint: 'yes' }, inputSchema: { type: 'object', additionalProperties: false } },
  ],
};

test('each tool is a heading with an id, a heading link, a place in the table of contents and a search section', async () => {
  const { build, page } = await buildFiles({
    'page.mdx': `${FRONT}## Before\n\nText.\n\n<McpTools src="./tools.json" />\n`,
    'tools.json': json(TOOLS),
  });
  assert.deepEqual(build.warnings, []);
  assert.deepEqual(
    page.toc.map((heading) => `${heading.depth}:${heading.id}:${heading.text}`),
    ['2:before:Before', '2:search_docs:search_docs', '2:delete_page:delete_page', '2:ping:ping'],
  );
  const html = prose(build);
  assert.match(html, /<h2 id="search_docs"><code>search_docs<\/code><a class="anchor" href="#search_docs" aria-label="Link to this section">#<\/a><\/h2>\n<p class="mcp-tool-title"><strong>Search the docs<\/strong><\/p>/);
  assert.match(html, /<h2 id="delete_page"><code>delete_page<\/code>[^]*?<\/h2>\n<p class="mcp-tool-title"><strong>Delete a page<\/strong><\/p>/);
  assert.match(html, /<p>Finds the parts of pages that match\. See <a href="\/other\/#part">the other page<\/a>\.<\/p>/);
  assert.deepEqual(
    page.sections.map((section) => [section.id, section.heading]),
    [
      ['before', 'Before'],
      ['search_docs', 'search_docs'],
      ['delete_page', 'delete_page'],
      ['ping', 'ping'],
    ],
  );
  assert.equal(
    page.sections[1]?.text,
    'Search the docs Finds the parts of pages that match. See the other page. Hints: read-only, doesn\'t reach outside systems. ' +
      'Input (object) query (string, required): Words to find. limit (integer) Default: 8. Output (object) hits (array of Hit) url (string) more (Output, see above)',
  );

  const three = await buildFiles({ 'page.mdx': `${FRONT}<McpTools src="tools.json" depth={3} />\n`, 'tools.json': json(TOOLS) });
  assert.deepEqual(three.page.toc.map((heading) => `${heading.depth}:${heading.id}`), ['3:search_docs', '3:delete_page', '3:ping']);
  await assert.rejects(
    buildFiles({ 'page.mdx': `${FRONT}<McpTools src="tools.json" depth={4} />\n`, 'tools.json': json(TOOLS) }),
    { message: 'page.mdx:5:1: "depth" on <McpTools> must be 2 or 3, not 4.' },
  );
});

test('a tool heading moves past ids already on the page, instead of clashing with them', async () => {
  const { build, page } = await buildFiles({
    'page.mdx': [
      `${FRONT}## search_docs`,
      '',
      'Written by hand. Jump to [ping](#ping) or to [the tool](#search_docs-1).',
      '',
      '<span id="delete_page">An id set by hand.</span>',
      '',
      '<McpTools src="./tools.json" />',
      '',
      '## ping',
      '',
    ].join('\n'),
    'tools.json': json(TOOLS),
  });
  assert.deepEqual(build.warnings, []);
  assert.deepEqual(page.toc.map((heading) => heading.id), ['search_docs', 'search_docs-1', 'delete_page-1', 'ping', 'ping-1']);
  const html = prose(build);
  assert.match(html, /<span id="delete_page">An id set by hand\.<\/span>/);
  assert.match(html, /<h2 id="delete_page-1"><code>delete_page<\/code>/);
  assert.equal([...html.matchAll(/ id="([^"]*)"/g)].filter((match) => match[1] === 'delete_page').length, 1);

  // A heading written by hand moves past an id set by hand the same way (phase 3a: automatic ids skip ids set by hand).
  const written = await buildFiles({ 'page.mdx': `${FRONT}<span id="ping">x</span>\n\n## ping\n`, 'tools.json': json(TOOLS) });
  assert.deepEqual(written.page.toc.map((heading) => heading.id), ['ping-1']);
});

test('hints are shown in words, only when set, and destructive and safe to repeat only when not read-only', async () => {
  const { build } = await buildFiles({ 'page.mdx': `${FRONT}<McpTools src="./tools.json" />\n`, 'tools.json': json(TOOLS) });
  const html = prose(build);
  const hints = [...html.matchAll(/<ul class="mcp-hints" aria-label="Hints">([^]*?)<\/ul>/g)].map((match) =>
    [...(match[1] ?? '').matchAll(/<li class="mcp-hint mcp-hint-([a-z-]+)">([^<]*)<\/li>/g)].map((item) => `${item[1]}:${item[2]}`),
  );
  assert.deepEqual(hints, [
    ['read-only:Read-only', "plain:Doesn't reach outside systems"],
    ['changes:Makes changes', 'destructive:Destructive', 'plain:Not safe to repeat', 'plain:Reaches outside systems'],
    ['plain:Not destructive'],
  ]);
  const text = copy(build);
  assert.match(text, /\nHints: read-only, doesn't reach outside systems\.\n/);
  assert.match(text, /\nHints: makes changes, destructive, not safe to repeat, reaches outside systems\.\n/);
  assert.match(text, /\nHints: not destructive\.\n/);

  const none = await buildFiles({ 'page.mdx': `${FRONT}<McpTools src="./tools.json" />\n`, 'tools.json': json({ tools: [{ name: 'a', inputSchema: { type: 'object' } }, { name: 'b', annotations: {} }] }) });
  assert.doesNotMatch(prose(none.build), /mcp-hints/);
  assert.doesNotMatch(copy(none.build), /Hints/);
});

test('the input and output are shown in the JSON Schema view, with refs inside each schema', async () => {
  const { build } = await buildFiles({
    'page.mdx': `${FRONT}<McpTools src="./api/tools.json" />\n`,
    'api/tools.json': json({
      tools: [
        ...TOOLS.tools,
        {
          name: 'shared',
          inputSchema: { type: 'object', properties: { order: { $ref: 'order.schema.json' }, gone: { $ref: '#/$defs/Gone' } } },
        },
      ],
    }),
    'api/order.schema.json': json({ title: 'Order', type: 'object', properties: { id: { type: 'string', format: 'uuid' } } }),
  });
  assert.deepEqual(build.warnings, ['api/tools.json:95: the $ref "#/$defs/Gone" points to nothing in api/tools.json (shown at page.mdx:5:1).']);
  const html = prose(build);
  assert.match(html, /<div class="schema"><p class="schema-top"><strong>Input<\/strong> <span class="schema-type">object<\/span><\/p><ul class="schema-fields"><li class="schema-field"><div class="schema-row"><code class="schema-name">query<\/code> <span class="schema-type">string<\/span> <span class="schema-tag schema-tag-required">required<\/span><\/div>/);
  assert.match(html, /<div class="schema" id="lg-schema-2-1"><p class="schema-top"><strong>Output<\/strong> <span class="schema-type">object<\/span><\/p>/);
  assert.match(html, /<code class="schema-name">more<\/code> <span class="schema-type">Output<\/span> <a class="schema-back" href="#lg-schema-2-1">see above<\/a>/);
  assert.match(html, /<h2 id="ping"><code>ping<\/code>[^]*?<\/h2>\n<ul class="mcp-hints"[^]*?<\/ul>\n<div class="schema"><p class="schema-top"><strong>Input<\/strong><\/p><p class="schema-missing">Takes no input\.<\/p><\/div>/);
  assert.match(html, /<code class="schema-name">order<\/code> <span class="schema-type">Order<\/span>[^]*?<code class="schema-name">id<\/code> <span class="schema-type">string<\/span> <span class="schema-tag schema-tag-format">uuid<\/span>/);
  assert.equal((html.match(/<strong>Output<\/strong>/g) ?? []).length, 1, 'only a tool with an output schema shows one');
});

test('the Markdown copy has a heading per tool, its description, its hints in a line, and its input and output as lists', async () => {
  const { build } = await buildFiles({ 'page.mdx': `${FRONT}Intro.\n\n<McpTools src="./tools.json" />\n`, 'tools.json': json(TOOLS) });
  assert.equal(
    copy(build),
    [
      '# Page',
      '',
      'Intro.',
      '',
      '## `search_docs`',
      '',
      '**Search the docs**',
      '',
      'Finds the parts of pages that match. See [the other page](https://example.com/other.md#part).',
      '',
      "Hints: read-only, doesn't reach outside systems.",
      '',
      '**Input** (object)',
      '',
      '- `query` (string, required): Words to find.',
      '- `limit` (integer)',
      '',
      '  Default: `8`.',
      '',
      '**Output** (object)',
      '',
      '- `hits` (array of Hit)',
      '  - `url` (string)',
      '  - `more` (Output, see above)',
      '',
      '## `delete_page`',
      '',
      '**Delete a page**',
      '',
      'Hints: makes changes, destructive, not safe to repeat, reaches outside systems.',
      '',
      '**Input** (object)',
      '',
      '- `path` (string, required)',
      '',
      '## `ping`',
      '',
      'Hints: not destructive.',
      '',
      '**Input**',
      '',
      'Takes no input.',
      '',
    ].join('\n'),
  );
  assert.ok(String(build.files.get('llms-full.txt')?.data).includes("## `search_docs`\n\n**Search the docs**\n\nFinds the parts of pages that match."));
});

test('text from the tool list is shown as text: names, titles, descriptions and schemas', async () => {
  const { build, page } = await buildFiles({
    'page.mdx': `${FRONT}## Real heading\n\n<McpTools src="evil.json" />\n`,
    'evil.json': json({
      tools: [
        {
          name: '<img src=x onerror=alert(1)>',
          title: '<script>alert("title")</script>',
          description: [
            'Hi <b onmouseover=alert(2)>there</b> <script>alert(3)</script>.',
            '[click](javascript:alert(4)) [data](data:text/html,<b>x</b>) [ok](https://example.com/ok) [here](#real-heading) ![pic](javascript:alert(5))',
            '',
            '# A heading in a description',
            '',
            '<div onclick="alert(6)">block html</div>',
          ].join('\n'),
          annotations: { readOnlyHint: '<i>yes</i>', title: '<u>ignored</u>' },
          inputSchema: {
            type: 'object',
            properties: { '<b>name</b>': { type: 'string', description: 'Field <script>alert(7)</script> [x](javascript:alert(8))', enum: ['<img src=x onerror=alert(9)>'] } },
          },
        },
        { name: '`tick` *star*', inputSchema: { type: 'object' } },
      ],
    }),
  });
  assert.deepEqual(build.warnings, []);
  const html = prose(build);
  assert.doesNotMatch(html, /<(?:script|img|b|i|u|div onclick)[\s>]/i);
  assert.doesNotMatch(html, /javascript:|data:text/i);
  assert.doesNotMatch(html.replace(/&#x3C;[^]*?>/g, ''), /\son[a-z]+=/, 'event handlers only appear inside escaped text');
  assert.match(html, /<h2 id="img-srcx-onerroralert1"><code>&#x3C;img src=x onerror=alert\(1\)><\/code>/);
  assert.match(html, /<p class="mcp-tool-title"><strong>&#x3C;script>alert\("title"\)&#x3C;\/script><\/strong><\/p>/);
  assert.match(html, /<p>Hi &#x3C;b onmouseover=alert\(2\)>there&#x3C;\/b> &#x3C;script>alert\(3\)&#x3C;\/script>\.\nclick data <a href="https:\/\/example\.com\/ok">ok<\/a> <a href="#real-heading">here<\/a> pic<\/p>/);
  assert.match(html, /<p><strong>A heading in a description<\/strong><\/p>/);
  assert.doesNotMatch(html, /mcp-hints/, 'a hint that isn\'t true or false is not shown');
  assert.match(html, /<h2 id="tick-star"><code>`tick` \*star\*<\/code>/);
  assert.deepEqual(page.toc.map((heading) => heading.text), ['Real heading', '<img src=x onerror=alert(1)>', '`tick` *star*']);
  const text = copy(build);
  assert.doesNotMatch(text, /javascript:|data:text/);
  assert.match(text, /\n## `<img src=x onerror=alert\(1\)>`\n\n\*\*\\<script>alert\("title"\)\\<\/script>\*\*\n/);
  assert.match(text, /\n## `` `tick` \*star\* ``\n/);
  assert.match(text, /- `<b>name<\/b>` \(string\): Field \\<script>alert\(7\)\\<\/script> x\n/);
});

test('src must be inside the content folder; a file that can\'t be read, isn\'t a tool list, or has a tool without a name is a warning', async () => {
  const dir = await writeSite({
    'page.mdx': [
      FRONT.trimEnd(),
      '',
      '<McpTools src="../outside.json" />',
      '',
      '<McpTools src="/etc/hosts" />',
      '',
      '<McpTools src="https://example.com/tools.json" />',
      '',
      '<McpTools src="./missing.json" />',
      '',
      '<McpTools src="bad.json" />',
      '',
      '<McpTools src="list.json" />',
      '',
      '<McpTools src="empty.json" />',
      '',
      '<McpTools src="nameless.json" />',
      '',
      '<McpTools src="linked.json" />',
      '',
    ].join('\n'),
    'bad.json': '{\n  "tools": [],\n}\n',
    'list.json': json([{ name: 'a' }]),
    'empty.json': json({ tools: [] }),
    'nameless.json': json({ tools: [{ name: 'fine', inputSchema: { type: 'object' } }, { description: 'No name.' }, 'just text', { name: '  ' }] }),
  });
  await writeFile(join(dir, '..', 'outside.json'), json({ tools: [{ name: 'secret_tool' }] }));
  await symlink(join(dir, '..', 'outside.json'), join(dir, 'linked.json'));
  const { build } = await buildFiles(dir);
  const bad = build.warnings.findIndex((warning) => warning.startsWith('page.mdx:13:1: <McpTools src="bad.json"> points to bad.json, which isn\'t valid JSON (line 3): '));
  assert.notEqual(bad, -1, build.warnings.join('\n'));
  build.warnings.splice(bad, 1);
  assert.deepEqual(build.warnings, [
    'page.mdx:5:1: <McpTools src="../outside.json"> points outside the content folder.',
    'page.mdx:7:1: <McpTools src="/etc/hosts"> is an absolute path. Write it relative to page.mdx, inside the content folder.',
    'page.mdx:9:1: <McpTools src="https://example.com/tools.json"> is a web address, and plainnib reads these files only from the content folder.',
    'page.mdx:11:1: <McpTools src="./missing.json"> points to missing.json, which isn\'t there.',
    'page.mdx:15:1: <McpTools src="list.json"> points to list.json, which isn\'t a list of tools. It should hold { "tools": [ … ] }, as `plainnib tools` saves it.',
    'nameless.json:9: tool 2 has no name, so it is left out (shown at page.mdx:19:1).',
    'nameless.json:12: tool 3 has no name, so it is left out (shown at page.mdx:19:1).',
    'nameless.json:13: tool 4 has no name, so it is left out (shown at page.mdx:19:1).',
    'page.mdx:21:1: <McpTools src="linked.json"> points to linked.json, which is a link to a file outside the content folder.',
  ]);
  const html = prose(build);
  assert.doesNotMatch(html, /secret_tool/, 'nothing from outside the content folder is shown');
  assert.match(html, /<p class="placeholder">Couldn't read \.\.\/outside\.json\.<\/p>/);
  assert.match(html, /<p class="placeholder">This server lists no tools\.<\/p>/);
  assert.match(html, /<h2 id="fine"><code>fine<\/code>/);
  assert.match(html, /<p class="placeholder">Tool 2 in nameless\.json has no name, so it isn't shown\.<\/p>/);
  assert.match(copy(build), /\nCouldn't read \.\/missing\.json\.\n/);
});

test('a tool list saved from our own MCP server makes a page that agents read and search through MCP', async () => {
  const tools = await listTools({ command: process.execPath, args: [CLI, 'mcp', SAMPLE] });
  const { build } = await buildFiles({
    'page.mdx': `${FRONT}The tools of the docs server.\n\n<McpTools src="./tools.json" />\n`,
    'tools.json': json({ tools }),
  });
  assert.deepEqual(build.warnings, []);
  const html = prose(build);
  for (const [name, title] of [['list_pages', 'List pages'], ['read_page', 'Read a page'], ['search_docs', 'Search the docs']]) {
    assert.match(html, new RegExp(`<h2 id="${name}"><code>${name}</code>[^]*?</h2>\\n<p class="mcp-tool-title"><strong>${title}</strong></p>`));
  }
  assert.equal((html.match(/<li class="mcp-hint mcp-hint-read-only">Read-only<\/li>/g) ?? []).length, 3);
  assert.match(html, /<code class="schema-name">url<\/code> <span class="schema-type">string<\/span> <span class="schema-tag schema-tag-required">required<\/span>/);

  const handler = createDocsMcpHandler({ site: buildSource(build) });
  try {
    const page = await call(handler, 'read_page', { url: '/page/' });
    assert.ok(page.text.startsWith('# Page\n\nURL: https://example.com/page/'), page.text.slice(0, 80));
    assert.match(page.text, /\n## `read_page`\n\n\*\*Read a page\*\*\n\nReturns one page of the docs as Markdown\./);
    assert.match(page.text, /\nHints: read-only, doesn't reach outside systems\.\n/);
    assert.match(page.text, /\n- `query` \(string, required\): Words to search for\n/);
    assert.doesNotMatch(page.text, /<McpTools|<ul|<li/);

    const found = await call(handler, 'search_docs', { query: 'sidebar order' });
    assert.match(found.text, /^1\. Page › list_pages\n {3}https:\/\/example\.com\/page\/#list_pages\n {3}List pages Lists every page of the docs, in the sidebar's order/);
    const byName = await call(handler, 'search_docs', { query: 'search_docs' });
    assert.match(byName.text, /^1\. Page › search_docs\n {3}https:\/\/example\.com\/page\/#search_docs\n/);
  } finally {
    await handler.close();
  }
});

let nextId = 1;
async function call(handler: DocsMcpHandler, name: string, args: object): Promise<{ text: string; isError: boolean }> {
  const response = await handler.fetch(
    new Request('http://localhost/mcp', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18' },
      body: JSON.stringify({ jsonrpc: '2.0', id: nextId++, method: 'tools/call', params: { name, arguments: args } }),
    }),
  );
  const body = await response.text();
  const message = JSON.parse(body.startsWith('{') ? body : (/^data: (.*)$/m.exec(body)?.[1] ?? 'null')) as {
    result?: { content?: { text: string }[]; isError?: boolean };
  };
  return { text: message.result?.content?.[0]?.text ?? '', isError: message.result?.isError === true };
}
