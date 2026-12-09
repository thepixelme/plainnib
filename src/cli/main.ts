#!/usr/bin/env node
import { relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { buildSite, writeSite, type SiteBuild } from '../build.ts';
import { checkLinks } from '../check/links.ts';
import { initSite } from './init.ts';
import { docsMcpServerFactory } from '../mcp/server.ts';
import { openSource } from '../mcp/source.ts';
import { startDev } from '../server/dev.ts';
import { startServe } from '../server/serve.ts';
import { VERSION } from '../util.ts';

const HELP = `plainnib ${VERSION}: turn a folder of Markdown into a docs website.

Usage:
  plainnib init [folder]    Start a new site in an empty folder
  plainnib dev [folder]     Preview the site at http://localhost:4180, reloading on save
  plainnib build [folder]   Write the static site to dist/
  plainnib check [folder]   Check the links to other sites, as well as the build's own checks
  plainnib serve [dist]     Serve a built site, with the MCP endpoint at /mcp
  plainnib mcp [source]     MCP server over stdio; the source is a content folder,
                            a built site folder, or a site's URL

Options:
  -o, --out <dir>    Output folder for build (default: dist)
  -p, --port <n>     Port for dev and serve (default: 4180, or the next free one)
      --host         Let other machines reach serve (listens on all addresses)
      --strict       Fail build or check on any warning, such as a broken link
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
      strict: { type: 'boolean' },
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
      report(build);
      if (values.strict && build.warnings.length > 0) {
        console.error(`error: ${count(build.warnings.length, 'warning')} with --strict, so nothing was written.`);
        return 1;
      }
      await writeSite(build, out);
      const ms = Math.round(performance.now() - started);
      const shown = relative(process.cwd(), out);
      const where = shown === '' ? '.' : shown.startsWith('..') ? out : shown;
      console.log(`Built ${build.pages.length} pages into ${where} in ${ms} ms.`);
      return 0;
    }
    case 'init': {
      const folder = target ?? '.';
      const files = await initSite(folder);
      console.log(`Started a site in ${resolve(folder)}:`);
      for (const file of files) console.log(`  ${file}`);
      const into = folder === '.' ? '' : `cd ${/\s/.test(folder) ? JSON.stringify(folder) : folder} && `;
      console.log(`\nPreview it with: ${into}npx plainnib dev`);
      return 0;
    }
    case 'check': {
      const build = await buildSite(resolve(target ?? '.'));
      report(build);
      const links = new Set(build.externalLinks.map((link) => link.url.replace(/#.*$/, ''))).size;
      if (links > 0) console.log(`Checking ${count(links, 'link')} to other sites…`);
      const results = await checkLinks(build.externalLinks);
      const broken = results.filter((result) => result.status === 'broken');
      for (const result of broken) {
        console.warn(`warning: ${result.where.join(', ')} links to ${result.url}, which is gone (${result.detail}).`);
      }
      for (const result of results.filter((r) => r.status === 'unchecked')) {
        console.log(`note: couldn't check ${result.url} (${result.detail}), linked from ${result.where.join(', ')}.`);
      }
      for (const result of results.filter((r) => r.status === 'skipped')) {
        console.log(`note: skipped ${result.url}: ${result.detail}.`);
      }
      const problems = build.warnings.length + broken.length;
      const ok = results.filter((r) => r.status === 'ok').length;
      console.log(
        `${count(build.pages.length, 'page')}: ${count(problems, 'warning')}. Links to other sites: ` +
          `${ok} fine, ${broken.length} broken, ${results.length - ok - broken.length} not checked.`,
      );
      return values.strict && problems > 0 ? 1 : 0;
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
      const handle = serveStdio(docsMcpServerFactory(source));
      console.error(`plainnib MCP server: ${site.pages.length} pages from ${source.label}`);
      await untilStopped(true);
      await handle.close();
      return 0;
    }
    default:
      throw new Error(`Unknown command "${command}". Run plainnib --help to see the commands.`);
  }
}

function report(build: SiteBuild): void {
  for (const warning of build.warnings) console.warn(`warning: ${warning}`);
  for (const note of build.notes) console.log(`note: ${note}`);
}

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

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
