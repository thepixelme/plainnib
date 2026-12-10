import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  createMcpHandler,
  hostHeaderValidationResponse,
  localhostAllowedHostnames,
  localhostAllowedOrigins,
  originValidationResponse,
} from '@modelcontextprotocol/server';
import { docsMcpServerFactory } from './server.ts';
import { openSource, type DocsSource } from './source.ts';

/** Largest request body the MCP endpoint reads. */
export const MAX_BODY = 64 * 1024;

export interface DocsMcpHandlerOptions {
  /** A built site folder shipped with the function, the site's URL, or a source made in code. */
  site: string | DocsSource;
  /**
   * Accept only `localhost` Host and Origin headers, as a server bound to 127.0.0.1 should,
   * so a web page can't reach it through DNS rebinding. Requests with no Origin are accepted.
   */
  localOnly?: boolean;
}

/** A web-standard handler: give it a `Request`, get a `Response`. */
export interface DocsMcpHandler {
  fetch(request: Request): Promise<Response>;
  close(): Promise<void>;
}

/**
 * The MCP endpoint over Streamable HTTP, keeping no session state. Works on any host that
 * speaks `Request`/`Response`, and inside `plainnib serve`.
 */
export function createDocsMcpHandler(options: DocsMcpHandlerOptions): DocsMcpHandler {
  const { site } = options;
  let opened: Promise<DocsSource> | undefined;
  const source: DocsSource =
    typeof site === 'string'
      ? {
          label: site,
          async load() {
            opened ??= openSource(site).catch((error: unknown) => {
              opened = undefined;
              throw error;
            });
            return (await opened).load();
          },
        }
      : site;
  const handler = createMcpHandler(docsMcpServerFactory(source), { maxRequestBodySize: MAX_BODY });
  return {
    async fetch(request) {
      if (options.localOnly) {
        const rejected =
          hostHeaderValidationResponse(request, localhostAllowedHostnames()) ??
          originValidationResponse(request, localhostAllowedOrigins());
        if (rejected) return rejected;
      }
      return handler.fetch(request);
    },
    close: () => handler.close(),
  };
}

/** Bridges Node's `http` to a web-standard handler, such as the MCP or the search endpoint. */
export async function handleNodeRequest(
  handler: Pick<DocsMcpHandler, 'fetch'>,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_BODY) {
      res.writeHead(413, { 'content-type': 'text/plain; charset=utf-8', connection: 'close' });
      res.end('Request body too large');
      return;
    }
    chunks.push(chunk);
  }

  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers)) {
    if (Array.isArray(value)) for (const item of value) headers.append(name, item);
    else if (value !== undefined) headers.set(name, value);
  }
  let url: URL;
  try {
    url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
  } catch {
    url = new URL(req.url ?? '/', 'http://localhost');
  }
  const aborted = new AbortController();
  res.on('close', () => aborted.abort());
  const method = req.method ?? 'GET';
  const request = new Request(url, {
    method,
    headers,
    body: method === 'GET' || method === 'HEAD' ? undefined : Buffer.concat(chunks),
    signal: aborted.signal,
  });

  const response = await handler.fetch(request);
  const out: Record<string, string> = {};
  response.headers.forEach((value, name) => {
    out[name] = value;
  });
  res.writeHead(response.status, out);
  if (response.body && method !== 'HEAD') {
    for await (const chunk of response.body) {
      if (res.destroyed) break;
      res.write(chunk);
    }
  }
  res.end();
}
