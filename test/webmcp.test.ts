// WebMCP: the tools a page offers the agent in the reader's browser, with the `webmcp` setting.
// assets/webmcp.js runs here under Node, from built sites, loaded by the built app.js as a browser
// loads it, with stand-ins for the browser kept in this file: `document`, with a stand-in for
// `document.modelContext` written from the WebMCP draft of 10 December 2026; `location`; and
// `fetch`, which reads the built files. Each tool must answer as plainnib's MCP server does.

import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildSite, writeSite, type SiteBuild } from '../src/build.ts';
import { loadConfig, siteUrls } from '../src/config.ts';
import { loadContent } from '../src/content/load.ts';
import { buildTree } from '../src/content/tree.ts';
import { createDocsMcpHandler, type DocsMcpHandler } from '../src/mcp/http.ts';
import { createDocsSearchHandler, type DocsSearchHandler } from '../src/search/server.ts';
import { renderPage } from '../src/theme/page.ts';
import { functionText } from './browser-search.ts';
import { within } from './time.ts';

const FIXTURE = fileURLToPath(new URL('./fixtures/webmcp', import.meta.url));
const SAMPLE = fileURLToPath(new URL('./fixtures/sample', import.meta.url));
const VERSIONS = fileURLToPath(new URL('./fixtures/versions', import.meta.url));
const APP_JS = new URL('../assets/app.js', import.meta.url);

// ---- A stand-in for document.modelContext -----------------------------------------------------------

/** A tool as a page registers it. */
interface ToolDefinition {
  name: string;
  title?: string;
  description: string;
  inputSchema?: object;
  annotations?: Record<string, unknown>;
  execute: (input: object, options: { signal: AbortSignal }) => Promise<unknown>;
}

/** A tool as `getTools()` describes it. */
interface ToolInfo {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown> | null;
  annotations: Record<string, boolean>;
  origin: string;
}

/** The hints the draft's `ToolAnnotations` has, all false unless set. */
const HINTS = { readOnlyHint: false, untrustedContentHint: false, consequentialHint: false, debugging: false };

/**
 * A stand-in for `document.modelContext`, written from the WebMCP draft of 10 December 2026.
 * `registerTool` checks a tool as the draft does, and rejects as it says: a name used already, a
 * name that isn't 1 to 128 letters, digits, `_`, `-` or `.`, an empty description, a schema that
 * doesn't serialise to a JSON object, an aborted signal. Aborting the signal removes the tool.
 * `getTools` lists the tools, and `executeTool` calls one and gives its answer as JSON. Unlike a
 * browser, it also refuses hints the draft doesn't name, so a misspelt one is caught.
 */
class ModelContextStandIn {
  readonly tools = new Map<string, ToolDefinition>();
  readonly origin: string;
  constructor(origin: string) {
    this.origin = origin;
  }

  async registerTool(tool: ToolDefinition, options: { signal?: AbortSignal } = {}): Promise<undefined> {
    if (typeof tool?.name !== 'string' || typeof tool.description !== 'string' || typeof tool.execute !== 'function') {
      throw new TypeError('A tool needs a name, a description and execute.');
    }
    if (this.tools.has(tool.name)) throw new DOMException(`A tool named ${tool.name} is already registered.`, 'InvalidStateError');
    if (!/^[A-Za-z\d_.-]{1,128}$/.test(tool.name)) throw new DOMException(`${JSON.stringify(tool.name)} isn't a tool name.`, 'InvalidStateError');
    if (tool.description === '') throw new DOMException('A tool needs a description.', 'InvalidStateError');
    if (tool.title !== undefined && typeof tool.title !== 'string') throw new TypeError('A title is a string.');
    if (tool.inputSchema !== undefined) {
      const schema: unknown = JSON.parse(JSON.stringify(tool.inputSchema));
      if (typeof schema !== 'object' || schema === null || Array.isArray(schema)) throw new TypeError('inputSchema must serialise to a JSON object.');
    }
    for (const [key, value] of Object.entries(tool.annotations ?? {})) {
      if (!(key in HINTS) || typeof value !== 'boolean') throw new TypeError(`annotations.${key} isn't one of the draft's hints, as true or false.`);
    }
    options.signal?.throwIfAborted();
    this.tools.set(tool.name, tool);
    options.signal?.addEventListener('abort', () => this.tools.delete(tool.name), { once: true });
    return undefined;
  }

  async getTools(): Promise<ToolInfo[]> {
    return [...this.tools.values()].map((tool) => ({
      name: tool.name,
      title: tool.title ?? '',
      description: tool.description,
      inputSchema: tool.inputSchema === undefined ? null : (JSON.parse(JSON.stringify(tool.inputSchema)) as Record<string, unknown>),
      annotations: { ...HINTS, ...(tool.annotations as Record<string, boolean> | undefined) },
      origin: this.origin,
    }));
  }

  /**
   * Calls a tool. When the tool fails, it rejects with an OperationError that says only that, as
   * Chrome does, so the tool's own message is lost: a tool must answer with it instead.
   */
  async executeTool(tool: { name: string }, input: object = {}, options: { signal?: AbortSignal } = {}): Promise<string> {
    const found = this.tools.get(tool.name);
    if (!found) throw new DOMException(`There is no tool ${tool.name}.`, 'NotFoundError');
    let answer: unknown;
    try {
      answer = await found.execute(input, { signal: options.signal ?? new AbortController().signal });
    } catch {
      throw new DOMException('Tool execution failed.', 'OperationError');
    }
    const json = JSON.stringify(answer);
    if (json === undefined) throw new DOMException("The tool's answer can't be written as JSON.", 'OperationError');
    return json;
  }
}

// ---- Stand-ins for the rest of the browser ------------------------------------------------------------

/** A page the browser shows. */
interface StandInPage {
  /** The page's address. */
  href: string;
  /** `<html data-base>`. */
  base: string;
  /** The page has `data-webmcp`. */
  webmcp: boolean;
  /** The browser's `document.modelContext`, or none for a browser without WebMCP. */
  modelContext?: ModelContextStandIn;
}

/** A built site the stand-in `fetch` serves, at an address. */
interface ServedSite {
  /** Its address, ending in `/`. */
  prefix: string;
  folder: string;
  /** Answers `_plainnib/search`, for a site with `"search": {"server": true}`. */
  search?: DocsSearchHandler;
  /** Has the search endpoint fail. */
  searchFails?: boolean;
}

const served: ServedSite[] = [];
/** Every address fetched, in order. */
const fetched: string[] = [];
/** Every address `location.assign` was asked to go to. */
const opened: string[] = [];

/** `fetch`, reading the files of the sites in `served`, and answering their search endpoints. */
async function standInFetch(input: string | URL | Request): Promise<Response> {
  const url = new URL(input instanceof Request ? input.url : String(input));
  fetched.push(url.href);
  const site = served.find((each) => url.href.startsWith(each.prefix));
  if (!site) return new Response('Not on a site the tests serve.', { status: 404 });
  const path = decodeURIComponent(url.pathname.slice(new URL(site.prefix).pathname.length));
  if (path === '_plainnib/search' && site.search) {
    if (site.searchFails) return new Response('{"error": "Down for the test."}', { status: 500 });
    return site.search.fetch(new Request(url, { headers: { accept: 'application/json' } }));
  }
  try {
    return new Response(await readFile(join(site.folder, path)));
  } catch {
    return new Response('Not found.', { status: 404 });
  }
}

/** The browser's globals, just enough for app.js to start and webmcp.js to run. */
const globals = globalThis as unknown as Record<string, unknown>;
for (const name of ['HTMLElement', 'HTMLDialogElement', 'HTMLFormElement', 'HTMLDetailsElement']) globals[name] = class {};
globals.addEventListener = () => {};
globals.fetch = standInFetch;

/** What the tools said in the browser's console when they failed, kept here rather than printed. */
const warned: string[] = [];
const consoleWarn = console.warn;
console.warn = (...args: unknown[]) => warned.push(args.map(String).join(' '));

/** Shows a page: sets `document` and `location` for it. */
function show(page: StandInPage): void {
  const root = {
    dataset: { base: page.base },
    lang: 'en',
    hasAttribute: (name: string) => page.webmcp && name === 'data-webmcp',
    classList: { add() {}, toggle() {}, contains: () => false },
    style: { setProperty() {} },
  };
  globals.document = {
    documentElement: root,
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
    ...(page.modelContext ? { modelContext: page.modelContext } : {}),
  };
  const url = new URL(page.href);
  globals.location = { href: url.href, origin: url.origin, pathname: url.pathname, hash: url.hash, search: url.search, assign: (to: string) => opened.push(String(to)) };
}

/** Waits until `ready` says so, or fails after five seconds (more on slower machines). */
async function until(ready: () => boolean, what: string): Promise<void> {
  const end = Date.now() + within(5000);
  while (!ready()) {
    if (Date.now() > end) assert.fail(`timed out waiting until ${what}`);
    await new Promise((done) => setTimeout(done, 10));
  }
}

/**
 * Opens a page of a built site in the stand-in browser: runs the site's own app.js, which loads
 * webmcp.js when the page and the browser say so, and waits for its four tools.
 */
async function open(folder: string, page: StandInPage): Promise<void> {
  show(page);
  await import(pathToFileURL(join(folder, '_plainnib', 'app.js')).href);
  const context = page.modelContext;
  if (context && page.webmcp) await until(() => context.tools.size === 4, `${folder} offers four tools`);
}

// ---- The MCP server, to compare with -----------------------------------------------------------------

let nextId = 1;
/** Sends one JSON-RPC request to the MCP server, as a stateless HTTP client does. */
async function rpc(handler: DocsMcpHandler, method: string, params: object): Promise<Record<string, unknown>> {
  const response = await handler.fetch(
    new Request('http://localhost/mcp', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18' },
      body: JSON.stringify({ jsonrpc: '2.0', id: nextId++, method, params }),
    }),
  );
  const body = await response.text();
  const json = body.startsWith('{') ? body : (/^data: (.*)$/m.exec(body)?.[1] ?? 'null');
  return (JSON.parse(json) as { result: Record<string, unknown> }).result;
}

interface Answer {
  text: string;
  isError: boolean;
}

/** What the MCP server answers. */
async function mcpAnswer(handler: DocsMcpHandler, name: string, args: object): Promise<Answer> {
  const result = (await rpc(handler, 'tools/call', { name, arguments: args })) as { content: { text: string }[]; isError?: boolean };
  return { text: result.content[0]?.text ?? '', isError: result.isError === true };
}

/**
 * What the WebMCP tool answers, through the stand-in: always text, even when it fails, since the
 * browser would give the agent no message of the tool's own. A tool that rejects fails the test.
 */
async function webAnswer(context: ModelContextStandIn, name: string, args: object): Promise<string> {
  const answer: unknown = JSON.parse(await context.executeTool({ name }, args));
  assert.equal(typeof answer, 'string', `${name} answers with text`);
  return answer as string;
}

/** A site the tests open, with its MCP server. */
interface TestSite {
  folder: string;
  context: ModelContextStandIn;
  page: StandInPage;
  mcp: DocsMcpHandler;
}

/**
 * Calls a tool both ways, checks that the WebMCP tool answers with the MCP server's text, the
 * server's message when it fails included, and gives the server's answer.
 */
async function same(site: TestSite, name: string, args: object): Promise<Answer> {
  const expected = await mcpAnswer(site.mcp, name, args);
  const actual = await webAnswer(site.context, name, args);
  assert.equal(actual, expected.text, `${name} ${JSON.stringify(args)} answers as the MCP server does`);
  return expected;
}

let scratch: string;
/** The fixture's build, with WebMCP on and two trial tokens. */
let fieldBuild: SiteBuild;
let field: TestSite;
let sample: TestSite;
let versioned: TestSite;

before(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'plainnib-webmcp-'));
  // Two languages, two sections, fields and variants, served where its `url` says.
  const fieldOut = join(scratch, 'field');
  fieldBuild = await buildSite(FIXTURE);
  await writeSite(fieldBuild, fieldOut);
  served.push({ prefix: 'https://example.com/docs/', folder: fieldOut });
  const fieldPage = { href: 'https://example.com/docs/guides/install/', base: '/docs/', webmcp: true, modelContext: new ModelContextStandIn('https://example.com') };
  await open(fieldOut, fieldPage);
  field = { folder: fieldOut, context: fieldPage.modelContext, page: fieldPage, mcp: createDocsMcpHandler({ site: fieldOut }) };

  // One language, with the search endpoint, served at another address than its `url`, as a preview is.
  const sampleContent = join(scratch, 'sample-content');
  await cp(SAMPLE, sampleContent, { recursive: true });
  const config = JSON.parse(await readFile(join(SAMPLE, 'plainnib.json'), 'utf8')) as object;
  await writeFile(join(sampleContent, 'plainnib.json'), JSON.stringify({ ...config, webmcp: true, search: { server: true } }));
  const sampleOut = join(scratch, 'sample');
  await writeSite(await buildSite(sampleContent), sampleOut);
  served.push({ prefix: 'https://preview.example/docs/', folder: sampleOut, search: createDocsSearchHandler({ site: sampleOut }) });
  const samplePage = { href: 'https://preview.example/docs/guides/', base: '/docs/', webmcp: true, modelContext: new ModelContextStandIn('https://preview.example') };
  await open(sampleOut, samplePage);
  sample = { folder: sampleOut, context: samplePage.modelContext, page: samplePage, mcp: createDocsMcpHandler({ site: sampleOut }) };

  // Versions, in two languages, with the search endpoint, served at another address than its `url`.
  const versionsContent = join(scratch, 'versions-content');
  await cp(VERSIONS, versionsContent, { recursive: true });
  const versionsConfig = JSON.parse(await readFile(join(VERSIONS, 'plainnib.json'), 'utf8')) as object;
  await writeFile(join(versionsContent, 'plainnib.json'), JSON.stringify({ ...versionsConfig, webmcp: true, search: { server: true } }));
  const versionsOut = join(scratch, 'versions');
  await writeSite(await buildSite(versionsContent), versionsOut);
  served.push({ prefix: 'https://versions.example/docs/', folder: versionsOut, search: createDocsSearchHandler({ site: versionsOut }) });
  const versionsPage = { href: 'https://versions.example/docs/1.x/guides/install/', base: '/docs/', webmcp: true, modelContext: new ModelContextStandIn('https://versions.example') };
  await open(versionsOut, versionsPage);
  versioned = { folder: versionsOut, context: versionsPage.modelContext, page: versionsPage, mcp: createDocsMcpHandler({ site: versionsOut }) };
});

after(async () => {
  console.warn = consoleWarn;
  await field?.mcp.close();
  await sample?.mcp.close();
  await versioned?.mcp.close();
  await rm(scratch, { recursive: true, force: true });
});


// ---- The tools, beside the MCP server's ------------------------------------------------------------

test('the page offers four tools, named, described and taking input as the MCP server lists its tools', async () => {
  for (const site of [field, sample, versioned]) {
    const tools = await site.context.getTools();
    assert.deepEqual(
      tools.map((tool) => tool.name),
      ['list_pages', 'read_page', 'search_docs', 'open_page'],
    );
    const listed = ((await rpc(site.mcp, 'tools/list', {})) as { tools: { name: string; title: string; description: string; inputSchema: Record<string, unknown> }[] }).tools;
    assert.equal(listed.length, 3);
    for (const own of listed) {
      const tool = tools.find((each) => each.name === own.name);
      // The server's schemas name the JSON Schema version they follow; the browser's don't need to.
      const { $schema, ...inputSchema } = own.inputSchema;
      assert.deepEqual({ title: tool?.title, description: tool?.description, inputSchema: tool?.inputSchema }, { title: own.title, description: own.description, inputSchema }, own.name);
    }
    const hints = Object.fromEntries(tools.map((tool) => [tool.name, tool.annotations]));
    assert.deepEqual(hints, {
      list_pages: { ...HINTS, readOnlyHint: true },
      read_page: { ...HINTS, readOnlyHint: true, untrustedContentHint: true },
      search_docs: { ...HINTS, readOnlyHint: true, untrustedContentHint: true },
      open_page: HINTS,
    });
    // open_page takes a page as read_page does.
    assert.deepEqual(tools[3]?.inputSchema, tools[1]?.inputSchema);
  }
  const fieldTools = await field.context.getTools();
  assert.match(fieldTools[0]?.description ?? '', /Docs in several languages are listed one language at a time\.$/);
  assert.match(fieldTools[2]?.description ?? '', /pass section, one of: Guides \(`guides`\), Reference \(`reference`\)\.$/);
  assert.equal((fieldTools[0]?.inputSchema?.properties as Record<string, { description: string }>).language.description, 'The language of the docs to use. One of: en (English, the default), vi (Tiếng Việt). Without it, the default language');
  assert.deepEqual((await sample.context.getTools())[0]?.inputSchema, { type: 'object', properties: {} });
  // With versions, the tools take a version, and open_page says what it does with one.
  const versionTools = await versioned.context.getTools();
  assert.deepEqual(Object.keys((versionTools[1]?.inputSchema?.properties ?? {}) as object), ['url', 'language', 'version']);
  assert.match(versionTools[3]?.description ?? '', /With language, opens that language's version of the page\. With version, opens the page in that version of the docs\.$/);
  assert.doesNotMatch(fieldTools[3]?.description ?? '', /With version/);
});

/** Inputs, and what the answer must be besides the MCP server's: a pattern it matches, or `false` for a failure. */
type Case = [string, object, RegExp | false];

test('in two languages, list_pages, read_page and search_docs answer as the MCP server does', async () => {
  const cases: Case[] = [
    ['list_pages', {}, /^Field Guide: 7 pages in English \(`en`\)\.\nLanguages: English \(`en`, the default\), Tiếng Việt \(`vi`\)\./],
    ['list_pages', { language: 'vi' }, /^Field Guide: 4 pages in Tiếng Việt \(`vi`\)\. Pages not yet translated/],
    ['list_pages', { language: 'VI' }, /^Field Guide: 4 pages in Tiếng Việt/],
    ['list_pages', { language: 'fr' }, false],
    // Pages by path, by address under the site's path, and by full URL, with a heading or as the Markdown copy.
    ['read_page', { url: 'guides/install' }, /^# Install\n\nURL: https:\/\/example\.com\/docs\/guides\/install\/\nLanguage: English \(`en`\)\. Also in Tiếng Việt/],
    ['read_page', { url: '/docs/guides/install/' }, /^# Install\n/],
    ['read_page', { url: 'https://example.com/docs/guides/install/#steps' }, /^# Install\n/],
    ['read_page', { url: 'https://example.com/docs/guides/install.md' }, /^# Install\n/],
    ['read_page', { url: 'Guides/Install/index.html' }, /^# Install\n/],
    ['read_page', { url: '/' }, /^# Field Guide\n/],
    ['read_page', { url: 'reference/zsh/completion' }, /\nVariant: shell = zsh\.\n/],
    // Languages: by address, by `language`, and a page not yet translated, or only translated.
    ['read_page', { url: 'vi/guides/install' }, /^# Cài đặt\n\nURL: https:\/\/example\.com\/docs\/vi\/guides\/install\//],
    ['read_page', { url: 'guides/install', language: 'vi' }, /^# Cài đặt\n/],
    ['read_page', { url: 'https://example.com/docs/vi/guides/install/', language: 'en' }, /^# Install\n/],
    ['read_page', { url: 'guides/setup', language: 'vi' }, /isn't translated into Tiếng Việt \(`vi`\) yet\./],
    ['read_page', { url: 'vi/guides/setup' }, /isn't translated into Tiếng Việt \(`vi`\) yet\./],
    ['read_page', { url: 'vi/guides/tips' }, /^# Mẹo\n/],
    ['read_page', { url: 'guides/tips', language: 'en' }, false],
    ['read_page', { url: 'guides/install', language: 'fr' }, false],
    // Missing pages, with close matches and without.
    ['read_page', { url: 'guides/instal' }, false],
    ['read_page', { url: '/docs/guides/setp', language: 'vi' }, false],
    ['read_page', { url: 'zzqx/wwvy' }, false],
    // Searches in every section and in one, in each language, and searches that find nothing.
    ['search_docs', { query: 'install' }, /^Results in English \(`en`\):\n\n1\. Install\n {3}https:\/\/example\.com\/docs\/guides\/install\/\n/],
    ['search_docs', { query: 'install', limit: 2 }, /\n\n2\. Install › Steps\n {3}https:\/\/example\.com\/docs\/guides\/install\/#steps\n[^]*Languages:/],
    ['search_docs', { query: 'install', section: 'reference' }, /^Results in English \(`en`\):\n\n1\. Commands › kit install\n/],
    ['search_docs', { query: 'serial number' }, /Install › Requirements/],
    ['search_docs', { query: 'cài đặt', language: 'vi' }, /^Results in Tiếng Việt \(`vi`\):\n\n1\. Cài đặt\n/],
    ['search_docs', { query: 'cai dat', language: 'vi', section: 'reference' }, /^Results in Tiếng Việt \(`vi`\):\n\n1\. Cấu hình › Tùy chọn\n/],
    ['search_docs', { query: 'zzqx' }, /^No results for "zzqx" in English \(`en`\)\.\n\nLanguages:/],
    ['search_docs', { query: 'zzqx', section: 'guides', language: 'vi' }, /^No results for "zzqx" in Tiếng Việt \(`vi`\) in the "guides" section\./],
    ['search_docs', { query: 'install', section: 'nope' }, false],
    ['search_docs', { query: 'install', language: 'fr' }, false],
  ];
  for (const [name, args, expected] of cases) {
    const answer = await same(field, name, args);
    if (expected === false) assert.ok(answer.isError, `${name} ${JSON.stringify(args)} fails`);
    else assert.match(answer.text, expected, `${name} ${JSON.stringify(args)}`);
  }
  // The errors say what to pass instead.
  assert.equal((await same(field, 'search_docs', { query: 'install', section: 'nope' })).text, 'There is no section "nope". The sections are: Guides (`guides`), Reference (`reference`).');
  assert.match((await same(field, 'read_page', { url: 'guides/instal' })).text, /^There is no page at "guides\/instal"\. Close matches:\n- Install: https:\/\/example\.com\/docs\/guides\/install\//);
  assert.equal((await same(field, 'read_page', { url: 'guides/tips', language: 'en' })).text, 'The page at "guides/tips" isn\'t in English (`en`). It is in Tiếng Việt (`vi`).');
  assert.match((await same(field, 'list_pages', { language: 'fr' })).text, /^There is no language "fr"\. Languages: English/);
});

test('inputs the schemas refuse fail with the MCP server\'s messages', async () => {
  const cases: [string, object][] = [
    ['read_page', {}],
    ['read_page', { url: '' }],
    ['read_page', { url: 5 }],
    ['read_page', { url: 'x'.repeat(501) }],
    ['search_docs', { query: '' }],
    ['search_docs', { query: 'x'.repeat(201) }],
    ['search_docs', { query: 'install', limit: 0 }],
    ['search_docs', { query: 'install', limit: 21 }],
    ['search_docs', { query: 'install', limit: 2.5 }],
    ['search_docs', { query: 'install', limit: '3' }],
    ['search_docs', { query: ['install'], section: null }],
    ['search_docs', { query: '', limit: 50 }],
    ['list_pages', { language: '' }],
    ['list_pages', { language: 3 }],
  ];
  for (const [name, args] of cases) {
    const answer = await same(field, name, args);
    assert.ok(answer.isError, `${name} ${JSON.stringify(args)} fails`);
    assert.match(answer.text, new RegExp(`^Input validation error: Invalid arguments for tool ${name}: `));
  }
  // Keys a tool doesn't take are left out, as the server leaves them out.
  assert.match((await same(sample, 'list_pages', { language: 'vi' })).text, /^Sample Docs: 5 pages\./);
  assert.match((await same(field, 'search_docs', { query: 'install', limit: 1, extra: true })).text, /^Results in English/);
});

test("a tool that fails answers with the MCP server's message, as text, and says it in the console", async () => {
  const before = warned.length;
  assert.deepEqual(await same(field, 'read_page', { url: 'nope/nope' }), { text: 'There is no page at "nope/nope".', isError: true });
  assert.deepEqual(await same(field, 'search_docs', { query: 'x', limit: 0 }), {
    text: 'Input validation error: Invalid arguments for tool search_docs: limit: Too small: expected number to be >=1',
    isError: true,
  });
  assert.deepEqual(warned.slice(before), [
    'plainnib: the WebMCP tool read_page failed: There is no page at "nope/nope".',
    'plainnib: the WebMCP tool search_docs failed: Input validation error: Invalid arguments for tool search_docs: limit: Too small: expected number to be >=1',
  ]);
  // A file the tool can't read is said as the server says it: by the error's message.
  const missing = join(field.folder, 'guides', 'setup.md');
  const markdown = await readFile(missing);
  await rm(missing);
  try {
    assert.equal(await webAnswer(field.context, 'read_page', { url: 'guides/setup' }), 'https://example.com/docs/guides/setup.md answered 404.');
  } finally {
    await writeFile(missing, markdown);
  }
  // A call the agent stops is left to fail.
  const stop = new AbortController();
  stop.abort();
  await assert.rejects(field.context.executeTool({ name: 'read_page' }, { url: 'nope/nope' }, { signal: stop.signal }), { name: 'OperationError' });
});

test('in one language, search asks the search endpoint, and searches the index once the endpoint fails', async () => {
  const cases: Case[] = [
    ['list_pages', {}, /^Sample Docs: 5 pages\.\n\n## Docs\n- Welcome: https:\/\/example\.com\/docs\/\n {2}Start here\./],
    ['read_page', { url: 'guides/setup' }, /^# Setup\n\nURL: https:\/\/example\.com\/docs\/guides\/setup\/\n\n/],
    // The page list's own URLs, and the address the page is shown at, find the same page.
    ['read_page', { url: 'https://example.com/docs/guides/setup/' }, /^# Setup\n/],
    ['read_page', { url: 'https://preview.example/docs/guides/setup/' }, /^# Setup\n/],
    ['read_page', { url: 'guides/setp' }, false],
    ['search_docs', { query: 'deploy', limit: 1 }, /^1\. Deploy\n {3}https:\/\/example\.com\/docs\/guides\/deploy\/\n {3}Upload the dist folder anywhere\.$/],
    ['search_docs', { query: 'setup', section: 'guides' }, /^1\. Setup/],
    ['search_docs', { query: 'setup', section: 'nope' }, false],
  ];
  const before = fetched.length;
  for (const [name, args, expected] of cases) {
    const answer = await same(sample, name, args);
    if (expected === false) assert.ok(answer.isError, `${name} ${JSON.stringify(args)} fails`);
    else assert.match(answer.text, expected, `${name} ${JSON.stringify(args)}`);
  }
  const asked = fetched.slice(before);
  assert.ok(asked.includes('https://preview.example/docs/_plainnib/search?q=deploy&limit=1'), 'search_docs asked the endpoint');
  assert.ok(asked.includes('https://preview.example/docs/_plainnib/search?q=setup&limit=8&section=guides'), 'with the section');
  assert.ok(!asked.some((url) => url.endsWith('/search.json')), 'and downloaded no index');

  const endpoint = served.find((site) => site.folder === sample.folder) as ServedSite;
  endpoint.searchFails = true;
  try {
    const failing = fetched.length;
    assert.match((await same(sample, 'search_docs', { query: 'deploy' })).text, /^1\. Deploy\n/);
    assert.deepEqual(fetched.slice(failing), ['https://preview.example/docs/_plainnib/search?q=deploy&limit=8', 'https://preview.example/docs/_plainnib/search.json']);
    // The rest of the visit searches the index, which is downloaded once.
    const after = fetched.length;
    assert.match((await same(sample, 'search_docs', { query: 'setup' })).text, /^1\. Setup/);
    assert.deepEqual(fetched.slice(after), []);
  } finally {
    endpoint.searchFails = false;
  }
});

test('with versions, list_pages, read_page and search_docs answer as the MCP server does, in the version asked for', async () => {
  const cases: Case[] = [
    ['list_pages', {}, /^Acme: 5 pages in English \(`en`\), version `2\.0` \(the default\)\.\n/],
    ['list_pages', { version: '1.x' }, /^Acme: 3 pages in English \(`en`\), version `1\.x`\.\n/],
    ['list_pages', { version: 'NEXT', language: 'vi' }, /^Acme: 2 pages in Tiếng Việt \(`vi`\), version Next \(`next`\)\./],
    ['list_pages', { version: '3.0' }, false],
    ['list_pages', { version: '0.9' }, false],
    // By path in the version asked for, or the one the address names, or the default one.
    ['read_page', { url: 'guides/install' }, /^# Install\n\nURL: https:\/\/example\.com\/docs\/guides\/install\/\n[^]*\nVersion: `2\.0` \(the default\)\. Also in Next/],
    ['read_page', { url: 'guides/install', version: '1.x' }, /^# Install\n\nURL: https:\/\/example\.com\/docs\/1\.x\/guides\/install\/\n/],
    ['read_page', { url: 'https://versions.example/docs/1.x/guides/install/' }, /^# Install\n\nURL: https:\/\/example\.com\/docs\/1\.x\/guides\/install\/\n/],
    ['read_page', { url: '/docs/next/guides/install/', version: '2.0' }, /^# Install\n\nURL: https:\/\/example\.com\/docs\/guides\/install\/\n/],
    ['read_page', { url: 'guides/install', version: 'next', language: 'vi' }, /^# Cài đặt\n\nURL: https:\/\/example\.com\/docs\/vi\/next\/guides\/install\/\n/],
    ['read_page', { url: 'vi/1.x/guides/install' }, /isn't translated into Tiếng Việt \(`vi`\) yet\.\nVersion: `1\.x`\./],
    ['read_page', { url: 'guides/legacy-setup', version: '1.x' }, /\nVersion: `1\.x`\. Only in this version\.\n/],
    ['read_page', { url: 'guides/legacy-setup' }, false],
    ['read_page', { url: 'guides/streaming', version: '1.x' }, false],
    ['read_page', { url: '0.9/guides/install' }, false],
    ['read_page', { url: 'guides/install', version: '0.9' }, false],
    ['read_page', { url: 'guides/legacy-setp', version: '1.x' }, false],
    ['read_page', { url: 'guides/install', version: '3.0' }, false],
  ];
  for (const [name, args, expected] of cases) {
    const answer = await same(versioned, name, args);
    if (expected === false) assert.ok(answer.isError, `${name} ${JSON.stringify(args)} fails`);
    else assert.match(answer.text, expected, `${name} ${JSON.stringify(args)}`);
  }
  assert.equal(
    (await same(versioned, 'read_page', { url: 'guides/legacy-setup' })).text,
    "The page at \"guides/legacy-setup\" isn't in version `2.0` (the default). It is in `1.x`: pass version to read it there.",
  );

  // Searches, from the endpoint, with the version, and then, once it fails, from each version's own index.
  const searches: Case[] = [
    ['search_docs', { query: 'archive' }, /^No results for "archive" in English \(`en`\), version `2\.0` \(the default\)\./],
    ['search_docs', { query: 'archive', version: '1.x' }, /^Results in English \(`en`\), version `1\.x`:\n\n1\. Install › Get it\n {3}https:\/\/example\.com\/docs\/1\.x\/guides\/install\/#get-it\n/],
    ['search_docs', { query: 'stream', version: 'next' }, /^Results in English \(`en`\), version Next \(`next`\):\n\n1\. Streaming\n/],
    ['search_docs', { query: 'cài đặt', version: 'next', language: 'vi' }, /^Results in Tiếng Việt \(`vi`\), version Next \(`next`\):\n\n1\. Cài đặt › Tải về\n/],
    ['search_docs', { query: 'installer', version: '2.0' }, /^Results in English \(`en`\), version `2\.0` \(the default\):\n\n1\. Install › Get it\n {3}https:\/\/example\.com\/docs\/guides\/install\/#get-it\n/],
    ['search_docs', { query: 'orders', section: 'reference', version: '1.x' }, false],
    ['search_docs', { query: 'install', version: '0.9' }, false],
  ];
  const prefix = 'https://versions.example/docs/';
  const read = (from: number) => fetched.slice(from).filter((url) => url.startsWith(prefix)).map((url) => url.slice(prefix.length));
  const before = fetched.length;
  for (const [name, args, expected] of searches) {
    const answer = await same(versioned, name, args);
    if (expected === false) assert.ok(answer.isError, `${name} ${JSON.stringify(args)} fails`);
    else assert.match(answer.text, expected, `${name} ${JSON.stringify(args)}`);
  }
  const asked = read(before);
  assert.ok(asked.includes('_plainnib/search?q=archive&limit=8&version=1.x'), 'the endpoint is asked for 1.x');
  assert.ok(asked.includes('_plainnib/search?q=c%C3%A0i+%C4%91%E1%BA%B7t&limit=8&lang=vi&version=next'), 'and for next, in Vietnamese');
  assert.ok(asked.includes('_plainnib/search?q=archive&limit=8'), 'and for the default version, without one');
  assert.ok(!asked.some((url) => url.endsWith('.json') && url.includes('search')), 'and no index is downloaded');

  const endpoint = served.find((site) => site.folder === versioned.folder) as ServedSite;
  endpoint.searchFails = true;
  try {
    const failing = fetched.length;
    for (const [name, args, expected] of searches) {
      const answer = await same(versioned, name, args);
      if (expected === false) assert.ok(answer.isError, `${name} ${JSON.stringify(args)} fails`);
      else assert.match(answer.text, expected, `${name} ${JSON.stringify(args)}`);
    }
    assert.deepEqual(
      read(failing).filter((url) => url.endsWith('.json')),
      ['_plainnib/search.json', '_plainnib/versions/1.x/search.json', '_plainnib/versions/next/search.json', '_plainnib/versions/next/search.vi.json'],
    );
  } finally {
    endpoint.searchFails = false;
  }

  // open_page opens a page in the version asked for.
  show(versioned.page);
  const went = opened.length;
  assert.match(await webAnswer(versioned.context, 'open_page', { url: 'guides/install', version: 'next' }), /^Opened Install in this tab: https:\/\/versions\.example\/docs\/next\/guides\/install\/$/);
  assert.equal(await webAnswer(versioned.context, 'open_page', { url: 'guides/install', version: '0.9' }), (await mcpAnswer(versioned.mcp, 'read_page', { url: 'guides/install', version: '0.9' })).text);
  assert.deepEqual(opened.slice(went), ['https://versions.example/docs/next/guides/install/']);
  show(field.page);
});

// ---- open_page ------------------------------------------------------------------------------------------

test('open_page shows a page of the site in the tab, and refuses any other address', async () => {
  show(field.page);
  /** Calls open_page, and says where the tab went, if anywhere. */
  const openPage = async (args: object) => {
    const before = opened.length;
    const text = await webAnswer(field.context, 'open_page', args);
    assert.ok(opened.length - before <= 1);
    return { text, went: opened.length > before ? opened.at(-1) : undefined };
  };
  for (const [url, message] of [
    ['https://evil.example/docs/guides/setup/', /^"https:\/\/evil\.example\/docs\/guides\/setup\/" is on another site\. open_page opens the pages of these docs only/],
    ['//evil.example/docs/guides/setup/', /is on another site\./],
    ['\\\\evil.example/docs/guides/setup/', /is on another site\./],
    ['http://example.com:8080/docs/guides/setup/', /is on another site\./],
    ['javascript:alert(document.cookie)', /^"javascript:alert\(document\.cookie\)" isn't the address of a page\. open_page opens the pages of these docs only/],
    ['JavaScript:alert(1)//guides/setup', /isn't the address of a page\./],
    ['data:text/html,<script>alert(1)</script>', /isn't the address of a page\./],
    ['ftp://example.com/docs/guides/setup/', /isn't the address of a page\./],
    ['guides/made-up', /^There is no page at "guides\/made-up"\./],
    ['https://example.com/docs/guides/made-up/', /^There is no page at /],
  ] as const) {
    const answer = await openPage({ url });
    assert.match(answer.text, message, url);
    assert.equal(answer.went, undefined, `${url} goes nowhere`);
  }
  // A missing page is refused as read_page refuses it.
  assert.equal((await openPage({ url: 'guides/instal' })).text, (await mcpAnswer(field.mcp, 'read_page', { url: 'guides/instal' })).text);

  assert.deepEqual(await openPage({ url: 'guides/setup' }), {
    text: 'Opened Setup in this tab: https://example.com/docs/guides/setup/',
    went: 'https://example.com/docs/guides/setup/',
  });
  assert.equal((await openPage({ url: 'https://example.com/docs/reference/commands/#kit-install' })).went, 'https://example.com/docs/reference/commands/#kit-install');
  assert.equal((await openPage({ url: '/docs/' })).went, 'https://example.com/docs/');
  assert.equal((await openPage({ url: 'guides/install', language: 'vi' })).went, 'https://example.com/docs/vi/guides/install/');
  assert.equal((await openPage({ url: 'reference/bash/completion.md' })).went, 'https://example.com/docs/reference/bash/completion/');
  // The page already shown isn't loaded again.
  assert.deepEqual(await openPage({ url: 'https://example.com/docs/guides/install/' }), {
    text: 'Install is already open in this tab: https://example.com/docs/guides/install/',
    went: undefined,
  });
  // Its input is checked as read_page's is.
  assert.deepEqual(await openPage({ url: '' }), {
    text: 'Input validation error: Invalid arguments for tool open_page: url: Too small: expected string to have >=1 characters',
    went: undefined,
  });

  // A preview at another address opens its own pages, from the addresses the page list gives.
  show(sample.page);
  const before = opened.length;
  assert.match(await webAnswer(sample.context, 'open_page', { url: 'https://example.com/docs/guides/setup/' }), /^Opened Setup in this tab/);
  assert.match(await webAnswer(sample.context, 'open_page', { url: 'https://preview.example/docs/getting-started' }), /^Opened /);
  assert.deepEqual(opened.slice(before), ['https://preview.example/docs/guides/setup/', 'https://preview.example/docs/getting-started/']);
  show(field.page);
});

// ---- Loading --------------------------------------------------------------------------------------------

test("a page reads only the tools' file to offer them, and the page list once a tool needs it", async () => {
  const folder = join(scratch, 'lazy');
  await cp(field.folder, folder, { recursive: true });
  const prefix = 'https://lazy.example/docs/';
  served.push({ prefix, folder });
  const context = new ModelContextStandIn('https://lazy.example');
  await open(folder, { href: `${prefix}guides/install/`, base: '/docs/', webmcp: true, modelContext: context });
  const read = () => fetched.filter((url) => url.startsWith(prefix)).map((url) => url.slice(prefix.length));
  assert.deepEqual(read(), ['_plainnib/webmcp.json']);
  // An input the schema refuses is answered before anything is read.
  assert.match(await webAnswer(context, 'read_page', {}), /^Input validation error: /);
  assert.deepEqual(read(), ['_plainnib/webmcp.json']);
  assert.match(await webAnswer(context, 'list_pages', {}), /^Field Guide: 7 pages/);
  assert.match(await webAnswer(context, 'read_page', { url: 'guides/install' }), /^# Install\n/);
  // The page list is read once, for every tool.
  assert.deepEqual(read(), ['_plainnib/webmcp.json', '_plainnib/pages.json', 'guides/install.md']);
  show(field.page);
});

test("a tool name the page already uses is reported in the console, and doesn't stop the other tools", async () => {
  const folder = join(scratch, 'taken');
  await cp(field.folder, folder, { recursive: true });
  served.push({ prefix: 'https://taken.example/docs/', folder });
  const context = new ModelContextStandIn('https://taken.example');
  await context.registerTool({ name: 'search_docs', description: "The page's own search.", execute: async () => 'Its own answer.' });
  const errors: unknown[][] = [];
  const consoleError = console.error;
  console.error = (...args: unknown[]) => errors.push(args);
  try {
    await open(folder, { href: 'https://taken.example/docs/', base: '/docs/', webmcp: true, modelContext: context });
  } finally {
    console.error = consoleError;
  }
  assert.deepEqual([...context.tools.keys()], ['search_docs', 'list_pages', 'read_page', 'open_page']);
  assert.equal(errors.length, 1);
  assert.equal(errors[0]?.[0], 'plainnib: the WebMCP tool search_docs could not be registered.');
  assert.equal((errors[0]?.[1] as DOMException).name, 'InvalidStateError');
  assert.equal(JSON.parse(await context.executeTool({ name: 'search_docs' })), 'Its own answer.');
  assert.match(JSON.parse(await context.executeTool({ name: 'list_pages' })), /^Field Guide: 7 pages/);
});

test('app.js loads webmcp.js only when the page has data-webmcp and the browser has document.modelContext', async () => {
  const source = await readFile(APP_JS, 'utf8');
  const code = functionText(source, 'setupWebMcp');
  // Loaded from beside app.js, so webmcp.js imports the same app.js, which runs once.
  assert.match(code, /load = \(\) => import\('\.\/webmcp\.js'\)/);
  const setup = new Function('root', 'document', 'console', `${code}\nreturn setupWebMcp;`) as (
    root: object,
    document: object,
    console: object,
  ) => (load: () => Promise<unknown>) => void;
  for (const [marker, browser, loads] of [
    [true, true, true],
    [true, false, false],
    [false, true, false],
    [false, false, false],
  ]) {
    let loaded = 0;
    const root = { hasAttribute: (name: string) => marker && name === 'data-webmcp' };
    setup(root, browser ? { modelContext: {} } : {}, console)(async () => loaded++);
    assert.equal(loaded, loads ? 1 : 0, `data-webmcp ${marker}, document.modelContext ${browser}`);
  }
  // A script that can't be loaded is reported, never thrown into the page.
  const errors: unknown[] = [];
  setup({ hasAttribute: () => true }, { modelContext: {} }, { error: (...args: unknown[]) => errors.push(args) })(() => Promise.reject(new Error('offline')));
  await until(() => errors.length === 1, 'the failure is reported');

  // The built app.js, in a browser without WebMCP, and on a page without the marker: neither reads anything.
  for (const [name, page] of [
    ['no-webmcp', { webmcp: true }],
    ['no-marker', { webmcp: false, modelContext: new ModelContextStandIn('https://no-marker.example') }],
  ] as const) {
    const folder = join(scratch, name);
    await cp(field.folder, folder, { recursive: true });
    const prefix = `https://${name}.example/docs/`;
    served.push({ prefix, folder });
    await open(folder, { href: prefix, base: '/docs/', ...page });
    await new Promise((done) => setTimeout(done, 200));
    assert.deepEqual(fetched.filter((url) => url.startsWith(prefix)), [], name);
    if ('modelContext' in page) assert.equal(page.modelContext.tools.size, 0);
  }
});

test('nothing is fetched but the files of the site the page is on', () => {
  assert.ok(fetched.length > 10);
  for (const url of fetched) assert.ok(served.some((site) => url.startsWith(site.prefix)), url);
});

// ---- The setting ------------------------------------------------------------------------------------------

test('without the setting, pages are as before: no marker, no trial tokens and no webmcp.js', async () => {
  const off = await buildSite(SAMPLE);
  assert.equal(off.files.has('_plainnib/webmcp.js'), false);
  assert.equal(off.files.has('_plainnib/webmcp.json'), false);
  const pages = [...off.files.keys()].filter((path) => path.endsWith('.html'));
  assert.ok(pages.length > 3);
  for (const path of pages) {
    const html = String(off.files.get(path)?.data);
    assert.ok(!html.includes('webmcp') && !html.includes('origin-trial'), path);
  }
  // `"webmcp": false` is the same as leaving it out.
  const folder = join(scratch, 'off');
  await cp(SAMPLE, folder, { recursive: true });
  const config = JSON.parse(await readFile(join(SAMPLE, 'plainnib.json'), 'utf8')) as object;
  await writeFile(join(folder, 'plainnib.json'), JSON.stringify({ ...config, webmcp: false }));
  const offToo = await buildSite(folder);
  assert.deepEqual([...offToo.files.keys()], [...off.files.keys()]);
  for (const [path, file] of off.files) assert.deepEqual(offToo.files.get(path)?.data, file.data, path);
});

test("with the setting, every page carries the marker and the trial tokens in its head, escaped", async () => {
  assert.equal(fieldBuild.files.get('_plainnib/webmcp.js')?.source, fileURLToPath(new URL('../assets/webmcp.js', import.meta.url)));
  // The tools' definitions are the server's, written for the site, so the script holds none of its own.
  const file = JSON.parse(String(fieldBuild.files.get('_plainnib/webmcp.json')?.data)) as { version: number; tools: { name: string }[] };
  assert.equal(file.version, 1);
  assert.deepEqual(file.tools.map((tool) => tool.name), ['list_pages', 'read_page', 'search_docs']);
  const script = await readFile(new URL('../assets/webmcp.js', import.meta.url), 'utf8');
  for (const words of ['Lists every page of the docs', 'Returns one page of the docs', 'Searches the docs and returns', 'Words to search for']) assert.ok(!script.includes(words), words);
  const pages = [...fieldBuild.files.keys()].filter((path) => path.endsWith('.html'));
  assert.ok(pages.includes('404.html') && pages.includes('vi/guides/install/index.html'));
  for (const path of pages) {
    const html = String(fieldBuild.files.get(path)?.data);
    const head = html.slice(0, html.indexOf('</head>'));
    assert.match(html, /^<!doctype html>\n<html [^>]* data-webmcp[ >]/, path);
    assert.ok(head.includes('<meta http-equiv="origin-trial" content="AkZpZWxkIEd1aWRlIHRyaWFsIHRva2VuIGZvciB0ZXN0cyBvbmx5">'), path);
    assert.ok(head.includes('<meta http-equiv="origin-trial" content="Qm90aCBDaHJvbWUgYW5kIEVkZ2U+PQ==">'), path);
  }
  // A token is written as text, whatever it holds.
  const config = await loadConfig(SAMPLE);
  const html = renderPage({
    config: { ...config, webmcp: { trialTokens: ['A1"><script>alert(1)</script>'] } },
    urls: siteUrls(config),
    tree: buildTree(await loadContent(SAMPLE)),
    html: '<p>Missing.</p>',
    toc: [],
  });
  assert.ok(html.includes('<meta http-equiv="origin-trial" content="A1&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;">'));
  assert.ok(!html.includes('<script>alert(1)'));
});

test('the webmcp setting takes true, false or trial tokens, and says what to write instead of anything else', async () => {
  const folder = join(scratch, 'config');
  await mkdir(folder, { recursive: true });
  const read = async (webmcp: unknown) => {
    await writeFile(join(folder, 'plainnib.json'), JSON.stringify({ webmcp }));
    return (await loadConfig(folder)).webmcp;
  };
  assert.deepEqual(await read(true), { trialTokens: [] });
  assert.equal(await read(false), undefined);
  assert.deepEqual(await read({}), { trialTokens: [] });
  assert.deepEqual(await read({ trialTokens: [' Ab+/cd== ', 'Ab+/cd==', 'Xy_-z'] }), { trialTokens: ['Ab+/cd==', 'Xy_-z'] });
  for (const [value, message] of [
    ['yes', /^plainnib\.json: "webmcp" must be true, or \{"trialTokens": \["…"\]\} with the tokens from Chrome's and Edge's origin trial pages\.$/],
    [{ tokens: ['Ab'] }, /^plainnib\.json: "webmcp" has "tokens", which isn't one of its settings: "trialTokens"\.$/],
    [{ trialTokens: 'Ab' }, /^plainnib\.json: "webmcp\.trialTokens" must be a list of origin trial tokens/],
    [{ trialTokens: [''] }, /must be a list of origin trial tokens/],
    [
      { trialTokens: ['<meta http-equiv="origin-trial" content="Ab==">'] },
      /^plainnib\.json: "webmcp\.trialTokens" has "<meta http-equiv=\\"origin-trial\\" content=…", which isn't an origin trial token\. Write only the token the trial page gives, .*not the whole <meta> tag\.$/,
    ],
  ] as const) {
    await assert.rejects(read(value), { message }, JSON.stringify(value));
  }
});
