#!/usr/bin/env node
import { relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { buildSite, writeSite } from '../build.ts';
import { createDocsMcpServer } from '../mcp/server.ts';
import { openSource } from '../mcp/source.ts';
import { startDev } from '../server/dev.ts';
import { startServe } from '../server/serve.ts';
import { VERSION } from '../util.ts';

const HELP = `plainnib ${VERSION}: turn a folder of Markdown into a docs website.

Usage:
  plainnib dev [folder]     Preview the site at http://localhost:4180, reloading on save
  plainnib build [folder]   Write the static site to dist/
  plainnib serve [dist]     Serve a built site, with the MCP endpoint at /mcp
  plainnib mcp [source]     MCP server over stdio; the source is a content folder,
                            a built site folder, or a site's URL

Options:
  -o, --out <dir>    Output folder for build (default: dist)
  -p, --port <n>     Port for dev and serve (default: 4180, or the next free one)
      --host         Let other machines reach serve (listens on all addresses)
  -h, --help         Show this help
  -v, --version      Show the version

Settings go in plainnib.json next to the content. Docs: https://github.com/thepixelme/plainnib`;

async function main(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      out: { type: 'string', short: 'o' },
      port: { type: 'string', short: 'p' },
      host: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' },
    },
  });
  if (values.version) {
    console.log(VERSION);
    return 0;
  }
  const [command, target, ...extra] = positionals;
  if (values.help || !command) {
    console.log(HELP);
    return values.help ? 0 : 1;
  }
  if (extra.length > 0) throw new Error(`Unexpected arguments: ${extra.join(' ')}`);
  const port = values.port === undefined ? 4180 : Number(values.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`--port must be a number from 1 to 65535.`);

  switch (command) {
    case 'build': {
      const started = performance.now();
      const folder = resolve(target ?? '.');
      const out = resolve(values.out ?? 'dist');
      const build = await buildSite(folder, { ignore: [out] });
      for (const warning of build.warnings) console.warn(`warning: ${warning}`);
      await writeSite(build, out);
      const ms = Math.round(performance.now() - started);
      const shown = relative(process.cwd(), out);
      const where = shown === '' ? '.' : shown.startsWith('..') ? out : shown;
      console.log(`Built ${build.pages.length} pages into ${where} in ${ms} ms.`);
      return 0;
    }
    case 'dev': {
      const server = await startDev(target ?? '.', { port, host: '127.0.0.1' });
      console.log(`Previewing at ${server.url} (Ctrl+C to stop)`);
      await untilStopped();
      await server.close();
      return 0;
    }
    case 'serve': {
      const server = await startServe(target ?? 'dist', { port, host: values.host ? '0.0.0.0' : '127.0.0.1' });
      console.log(`Serving at ${server.url}${values.host ? ' (other machines can reach it)' : ''}`);
      console.log(`MCP endpoint: ${server.mcpUrl}`);
      console.log('Ctrl+C to stop');
      await untilStopped();
      await server.close();
      return 0;
    }
    case 'mcp': {
      // stdout carries the MCP messages, so everything else goes to stderr.
      console.log = console.error;
      const source = await openSource(target ?? '.');
      const { site } = await source.load();
      const handle = serveStdio(() => createDocsMcpServer(source));
      console.error(`plainnib MCP server: ${site.pages.length} pages from ${source.label}`);
      await untilStopped(true);
      await handle.close();
      return 0;
    }
    default:
      throw new Error(`Unknown command "${command}". Run plainnib --help to see the commands.`);
  }
}

/** Waits for Ctrl+C, or, with `stdin`, for the other end to close standard input. */
function untilStopped(stdin = false): Promise<void> {
  return new Promise((done) => {
    const stop = () => {
      process.off('SIGINT', stop);
      process.off('SIGTERM', stop);
      process.stdin.off('end', stop);
      process.stdin.off('close', stop);
      done();
    };
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);
    if (stdin) {
      process.stdin.on('end', stop);
      process.stdin.on('close', stop);
    }
  });
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (error: Error) => {
    console.error(`error: ${error.message}`);
    process.exitCode = 1;
  },
);
