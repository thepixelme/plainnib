import { createMcpHandler, LATEST_PROTOCOL_VERSION } from '@modelcontextprotocol/server';
import type { PagesFile } from '../build.ts';
import { createDocsMcpServer, serverOptionsOf } from './server.ts';
import type { DocsSource } from './source.ts';

/*
 * The MCP server's tools as WebMCP offers them in the reader's browser, with the `webmcp` setting.
 * The build writes them into `_plainnib/webmcp.json`, from which assets/webmcp.js registers them, so
 * a page offers the tools without reading the page list, and their names, descriptions and inputs
 * are always the server's own.
 */

/** Where the build writes the tools. */
export const WEBMCP_FILE = '_plainnib/webmcp.json';

/** A tool as WebMCP's `registerTool` takes it, but for `execute`, which assets/webmcp.js adds. */
export interface WebMcpTool {
  name: string;
  title: string;
  description: string;
  /** The tool's input, as JSON Schema, as the server lists it, without the version of JSON Schema it follows. */
  inputSchema: Record<string, unknown>;
  /** The hints of the WebMCP draft that apply: `readOnlyHint` as the server gives it, and `untrustedContentHint`. */
  annotations: { readOnlyHint?: boolean; untrustedContentHint?: boolean };
}

/** What `_plainnib/webmcp.json` holds. */
export interface WebMcpFile {
  version: 1;
  tools: WebMcpTool[];
}

/**
 * The tools whose answers hold the pages' own text, which can come from elsewhere, such as an API's
 * descriptions, so the agent shouldn't take it as instructions.
 */
const PAGE_TEXT = new Set(['read_page', 'search_docs']);

/** A tool as the server's `tools/list` gives it. */
interface ListedTool {
  name: string;
  title?: string;
  description?: string;
  inputSchema: Record<string, unknown>;
  annotations?: { readOnlyHint?: boolean };
}

/**
 * The server's tools for a site, as `tools/list` gives them, for WebMCP. The server is asked as an
 * agent asks it, so nothing here repeats what its tools say.
 */
export async function webMcpTools(site: PagesFile): Promise<WebMcpTool[]> {
  // Listing the tools reads nothing: the page list gives all they say about the site.
  const source: DocsSource = { label: WEBMCP_FILE, load: () => Promise.reject(new Error('Only the tools are listed.')) };
  const handler = createMcpHandler(async () => createDocsMcpServer(source, serverOptionsOf(site)));
  try {
    const response = await handler.fetch(
      new Request('http://localhost/mcp', {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': LATEST_PROTOCOL_VERSION },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
      }),
    );
    const body = await response.text();
    // The answer is JSON, or one event of a stream.
    const json = body.trimStart().startsWith('{') ? body : (/^data: (.*)$/m.exec(body)?.[1] ?? '');
    const tools = (JSON.parse(json) as { result?: { tools?: ListedTool[] } }).result?.tools;
    if (!Array.isArray(tools)) throw new Error(`The MCP server didn't list its tools for WebMCP: ${body.slice(0, 200)}`);
    return tools.map(({ name, title, description, inputSchema, annotations }) => {
      const { $schema, ...schema } = inputSchema;
      return {
        name,
        title: title ?? name,
        description: description ?? '',
        inputSchema: schema,
        annotations: { readOnlyHint: annotations?.readOnlyHint === true, ...(PAGE_TEXT.has(name) ? { untrustedContentHint: true } : {}) },
      };
    });
  } finally {
    await handler.close();
  }
}

/** `_plainnib/webmcp.json` for a site, from its page list. */
export async function webMcpFile(site: PagesFile): Promise<string> {
  const file: WebMcpFile = { version: 1, tools: await webMcpTools(site) };
  return JSON.stringify(file);
}
