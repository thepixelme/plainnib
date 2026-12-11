import { watch, type FSWatcher } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer, type ServerResponse } from 'node:http';
import { resolve } from 'node:path';
import { API_FILE_NAME, type ApiSiteFiles } from '../api/site.ts';
import { buildSite, onlyVersionOf, type SiteBuild } from '../build.ts';
import { loadConfig } from '../config.ts';
import { MarkdownRenderer } from '../markdown/render.ts';
import { TypeScriptService } from '../markdown/typescript.ts';
import { handleNodeRequest } from '../mcp/http.ts';
import { buildSource, type DocsSource } from '../mcp/source.ts';
import { createDocsSearchHandler } from '../search/server.ts';
import { ASSETS_DIR, esc, withoutControls } from '../util.ts';
import { listen, serveStatic, type FileSource } from './static.ts';

export interface DevOptions {
  port: number;
  host: string;
  log?: (message: string) => void;
  /**
   * With the `versions` setting, build and serve only the version of this name, at its own
   * addresses, for speed on a large site. A name that isn't one of the versions built here stops
   * the server before it starts.
   */
  onlyVersion?: string;
  /**
   * Make the site from API files alone, read from the folder given, which must be their `root`
   * (see src/api/site.ts). It is rebuilt when a JSON, YAML or GraphQL file in that folder changes.
   */
  api?: ApiSiteFiles;
}

export interface DevServer {
  /** Where the preview starts: the site's home page, or with `onlyVersion`, that version's. */
  url: string;
  close(): Promise<void>;
}

/**
 * Builds a content folder, or a site made from API files, in memory, serves it, and rebuilds and
 * reloads the browser on every save.
 */
export async function startDev(folder: string, options: DevOptions): Promise<DevServer> {
  const root = resolve(folder);
  const log = options.log ?? console.log;
  /** Where the site's preview starts: with `onlyVersion`, that version's home page, under its name unless it is the default. */
  let home = '';
  if (options.onlyVersion !== undefined) {
    // Settings that can't be read are shown in the browser, as always, once the server is up.
    const config = await loadConfig(root).catch(() => undefined);
    if (config) {
      const version = onlyVersionOf(config.versions, options.onlyVersion);
      if (!version.default) home = `${encodeURIComponent(version.name)}/`;
    }
  }
  const renderer = new MarkdownRenderer();
  // TypeScript, once a page needs it, runs until the server stops, so a rebuild needn't start it again.
  const typescript = new TypeScriptService(root);
  const clients = new Set<ServerResponse>();
  let build: SiteBuild | undefined;
  let error: Error | undefined;

  const rebuild = async () => {
    const started = performance.now();
    try {
      build = await buildSite(root, { dev: true, renderer, typescript, onlyVersion: options.onlyVersion, ...(options.api ? { api: options.api } : {}) });
      error = undefined;
      for (const warning of build.warnings) log(`warning: ${withoutControls(warning)}`);
      log(`Built ${build.pages.length} pages in ${Math.round(performance.now() - started)} ms`);
    } catch (caught) {
      error = caught as Error;
      log(`error: ${withoutControls(error.message)}`);
    }
  };
  await rebuild();

  const source: FileSource = {
    async read(path) {
      const file = build?.files.get(path);
      if (!file) return undefined;
      return file.source ? readFile(file.source) : (file.data ?? '');
    },
  };
  const base = () => build?.urls.base ?? '/';
  // With `"search": {"server": true}`, the search endpoint answers from the latest build that worked: with `onlyVersion`, from that version's pages.
  let searched: { build: SiteBuild; source: DocsSource } | undefined;
  const search = createDocsSearchHandler({
    site: {
      label: root,
      async load() {
        if (!build) throw new Error("The site hasn't built yet.");
        if (searched?.build !== build) searched = { build, source: buildSource(build, options.onlyVersion) };
        return searched.source.load();
      },
    },
  });

  const server = createServer((req, res) => {
    const pathname = new URL(req.url ?? '/', 'http://localhost').pathname;
    if (pathname === `${base()}_plainnib/live`) {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
      res.write(': connected\n\n');
      clients.add(res);
      req.on('close', () => clients.delete(res));
      return;
    }
    if (build?.config.search.server === true && pathname === `${base()}_plainnib/search`) {
      handleNodeRequest(search, req, res).catch((caught: Error) => {
        log(`error: ${caught.message}`);
        if (!res.headersSent) res.writeHead(500);
        res.end();
      });
      return;
    }
    if (error && (pathname.endsWith('/') || pathname.endsWith('.html'))) {
      res.writeHead(500, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      res.end(errorPage(error, base()));
      return;
    }
    serveStatic(req, res, { base: base(), source, headers: { 'cache-control': 'no-store' } }).catch((caught) => {
      log(`error: ${(caught as Error).message}`);
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
  });
  const port = await listen(server, options.port, options.host).catch((caught: unknown) => {
    typescript.close();
    throw caught;
  });

  let timer: NodeJS.Timeout | undefined;
  let running: Promise<void> = Promise.resolve();
  const onChange = (_event: string, name: string | Buffer | null) => {
    const file = String(name ?? '');
    if (/(^|[\\/])(\.git|node_modules)([\\/]|$)/.test(file)) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      running = running.then(async () => {
        await rebuild();
        for (const client of clients) client.write('event: reload\ndata: 1\n\n');
      });
    }, 80);
  };
  // A site made from API files reads only them, the files their $refs reach and its settings file, all JSON, YAML or GraphQL.
  const onRootChange = (event: string, name: string | Buffer | null) => (options.api && !API_FILE_NAME.test(String(name ?? '')) ? undefined : onChange(event, name));
  const watchers: FSWatcher[] = [watch(root, { recursive: true }, onRootChange), watch(ASSETS_DIR, { recursive: true }, onChange)];

  const host = options.host === '127.0.0.1' || options.host === '::1' ? 'localhost' : options.host;
  return {
    url: `http://${host}:${port}${base()}${home}`,
    async close() {
      clearTimeout(timer);
      for (const watcher of watchers) watcher.close();
      for (const client of clients) client.end();
      server.closeAllConnections();
      await new Promise<void>((done) => server.close(() => done()));
      await running;
      typescript.close();
      await renderer.dispose();
    },
  };
}

function errorPage(error: Error, base: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Build error</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:46rem;margin:48px auto;padding:0 16px}pre{white-space:pre-wrap;background:#f5f6f8;padding:16px;border-radius:8px}</style></head>
<body><h1>The site didn't build</h1><pre>${esc(error.message)}</pre><p>Fix the file and save; this page reloads by itself.</p>
<script>new EventSource(${JSON.stringify(`${base}_plainnib/live`)}).addEventListener("reload",()=>location.reload())</script></body></html>`;
}
