import { readFile, stat } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, join, posix, resolve, sep } from 'node:path';

/** Where a server finds a site's files: a build in memory, or a built folder. */
export interface FileSource {
  read(path: string): Promise<Uint8Array | string | undefined>;
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.pdf': 'application/pdf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
};

export function contentType(path: string): string {
  return TYPES[extname(path).toLowerCase()] ?? 'application/octet-stream';
}

/** Reads files from a built site folder, never outside it. */
export function folderFiles(dir: string): FileSource {
  const root = resolve(dir);
  return {
    async read(path) {
      const full = resolve(join(root, ...path.split('/')));
      if (full !== root && !full.startsWith(root + sep)) return undefined;
      const info = await stat(full).catch(() => undefined);
      if (!info?.isFile()) return undefined;
      return readFile(full);
    },
  };
}

export interface StaticOptions {
  /** The sub-path the site lives under, starting and ending with `/`. */
  base: string;
  source: FileSource;
  /** Extra headers on every response, such as `cache-control` in dev. */
  headers?: Record<string, string>;
}

/** Serves a static site the way most hosts do: `/path/` → `/path/index.html`, and `404.html` for misses. */
export async function serveStatic(req: IncomingMessage, res: ServerResponse, options: StaticOptions): Promise<void> {
  const { base, source } = options;
  const headers = { 'x-content-type-options': 'nosniff', ...options.headers };
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { ...headers, allow: 'GET, HEAD', 'content-type': 'text/plain; charset=utf-8' });
    res.end('Method not allowed');
    return;
  }
  const url = new URL(req.url ?? '/', 'http://localhost');
  let pathname: string;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    res.writeHead(400, { ...headers, 'content-type': 'text/plain; charset=utf-8' });
    res.end('Bad request');
    return;
  }

  if (base !== '/' && (pathname === '/' || pathname === base.slice(0, -1))) {
    res.writeHead(302, { ...headers, location: base });
    res.end();
    return;
  }

  let found: { path: string; body: Uint8Array | string } | undefined;
  if (pathname.startsWith(base) && !pathname.includes('\0')) {
    const rel = posix.normalize(pathname.slice(base.length)).replace(/^\/+/, '');
    if (!rel.startsWith('..')) {
      const wantsDir = rel === '' || rel === '.' || pathname.endsWith('/');
      const path = wantsDir ? posix.join(rel === '.' ? '' : rel, 'index.html') : rel;
      const body = await source.read(path);
      if (body !== undefined) found = { path, body };
      else if (!wantsDir && (await source.read(`${rel}/index.html`)) !== undefined) {
        res.writeHead(301, { ...headers, location: `${url.pathname}/${url.search}` });
        res.end();
        return;
      }
    }
  }

  if (found) {
    send(res, req, 200, contentType(found.path), found.body, headers);
    return;
  }
  const notFound = await source.read('404.html');
  if (notFound !== undefined) send(res, req, 404, TYPES['.html'] ?? '', notFound, headers);
  else send(res, req, 404, TYPES['.txt'] ?? '', 'Not found', headers);
}

function send(
  res: ServerResponse,
  req: IncomingMessage,
  status: number,
  type: string,
  body: Uint8Array | string,
  headers: Record<string, string>,
): void {
  const data = typeof body === 'string' ? Buffer.from(body) : body;
  res.writeHead(status, { ...headers, 'content-type': type, 'content-length': String(data.byteLength) });
  res.end(req.method === 'HEAD' ? undefined : data);
}

/** Listens on the first free port from `port` up, trying up to 20. */
export async function listen(
  server: import('node:http').Server,
  port: number,
  host: string,
): Promise<number> {
  for (let attempt = 0; attempt < 20; attempt++) {
    const tryPort = port + attempt;
    const ok = await new Promise<boolean>((done, fail) => {
      const onError = (error: NodeJS.ErrnoException) => {
        server.off('listening', onListening);
        if (error.code === 'EADDRINUSE') done(false);
        else fail(error);
      };
      const onListening = () => {
        server.off('error', onError);
        done(true);
      };
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(tryPort, host);
    });
    if (ok) {
      const address = server.address();
      return typeof address === 'object' && address ? address.port : tryPort;
    }
  }
  throw new Error(`Ports ${port} to ${port + 19} are all taken. Pick another with --port.`);
}
