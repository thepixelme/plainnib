import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join, resolve } from 'node:path';
import type { PagesFile } from '../build.ts';
import { createDocsMcpHandler, handleNodeRequest } from '../mcp/http.ts';
import { folderSource } from '../mcp/source.ts';
import { createDocsSearchHandler } from '../search/server.ts';
import { folderFiles, listen, serveStatic } from './static.ts';

export interface ServeOptions {
  port: number;
  /** `127.0.0.1` keeps the server on this machine; `0.0.0.0` lets others reach it. */
  host: string;
  log?: (message: string) => void;
}

export interface RunningServer {
  url: string;
  mcpUrl: string;
  /** The search endpoint, when the site was built with `"search": {"server": true}`. */
  searchUrl?: string;
  close(): Promise<void>;
}

const LOOPBACK = new Set(['127.0.0.1', '::1', 'localhost']);

/**
 * Serves a built site folder, with the MCP endpoint at `<base>mcp`, and the search endpoint at
 * `<base>_plainnib/search` when the site was built with `"search": {"server": true}`.
 */
export async function startServe(dir: string, options: ServeOptions): Promise<RunningServer> {
  const root = resolve(dir);
  const log = options.log ?? console.log;
  let site: PagesFile;
  try {
    site = JSON.parse(await readFile(join(root, '_plainnib', 'pages.json'), 'utf8')) as PagesFile;
  } catch {
    throw new Error(`${dir} is not a built site. Run plainnib build first.`);
  }
  let base = '/';
  if (site.url) {
    base = new URL(site.url).pathname;
    if (!base.endsWith('/')) base += '/';
  }
  const local = LOOPBACK.has(options.host);
  // One source for both endpoints, so the search index is read once.
  const source = folderSource(root);
  const mcp = createDocsMcpHandler({ site: source, localOnly: local });
  const search = (await asksSearchServer(root)) ? createDocsSearchHandler({ site: source }) : undefined;
  // Read the index now, so the first search is as quick as the rest.
  if (search) source.load().catch((error: Error) => log(`warning: search isn't available: ${error.message}`));
  const files = folderFiles(root);

  const server = createServer((req, res) => {
    const pathname = new URL(req.url ?? '/', 'http://localhost').pathname;
    const work =
      pathname === `${base}mcp`
        ? handleNodeRequest(mcp, req, res)
        : search && pathname === `${base}_plainnib/search`
          ? handleNodeRequest(search, req, res)
          : serveStatic(req, res, { base, source: files });
    work.catch((error: Error) => {
      log(`error: ${error.message}`);
      if (!res.headersSent) res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
      res.end();
    });
  });
  const port = await listen(server, options.port, options.host);
  const host = local ? 'localhost' : options.host === '0.0.0.0' || options.host === '::' ? 'localhost' : options.host;
  const url = `http://${host}:${port}${base}`;
  return {
    url,
    mcpUrl: `${url}mcp`,
    ...(search ? { searchUrl: `${url}_plainnib/search` } : {}),
    async close() {
      server.closeAllConnections();
      await new Promise<void>((done) => server.close(() => done()));
      await mcp.close();
    },
  };
}

/**
 * Whether the site was built with `"search": {"server": true}`. Its pages then say so on
 * `<html>`, as `data-search-server`, and ask the endpoint; the 404 page is in every build.
 */
async function asksSearchServer(root: string): Promise<boolean> {
  const page = await readFile(join(root, '404.html'), 'utf8').catch(() => '');
  return /<html\b[^>]*\sdata-search-server[\s=>]/.test(page);
}
