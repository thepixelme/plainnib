#!/usr/bin/env node
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { buildSite, buildSiteTo, type SiteBuild } from '../build.ts';
import { SiteWriter } from '../build/writer.ts';
import { checkLinks } from '../check/links.ts';
import { CONFIG_FILE } from '../config.ts';
import { makeVersion } from '../content/make-version.ts';
import { closeTypeScript } from '../markdown/typescript.ts';
import { initSite } from './init.ts';
import { saveReleases } from './releases.ts';
import { headersFromEnv, labelOf, listTools, type McpTarget } from '../mcp/client.ts';
import { docsMcpServerFactory } from '../mcp/server.ts';
import { openSource } from '../mcp/source.ts';
import { startDev } from '../server/dev.ts';
import { startServe } from '../server/serve.ts';
import { listOf } from '../theme/text.ts';
import { VERSION, withoutControls } from '../util.ts';

const HELP = `plainnib ${VERSION}: turn a folder of Markdown into a docs website.

Usage:
  plainnib init [folder]    Start a new site in an empty folder
  plainnib dev [folder]     Preview the site at http://localhost:4180, reloading on save
  plainnib build [folder]   Write the static site to dist/
  plainnib check [folder]   Check the links to other sites, as well as the build's own checks
  plainnib serve [dist]     Serve a built site, with the MCP endpoint at /mcp
  plainnib mcp [source]     MCP server over stdio; the source is a content folder,
                            a built site folder, or a site's URL
  plainnib tools <url>      Save the tools an MCP server lists (tools/list) as JSON
  plainnib tools -- <command> [args...]
                            The same, from a server that command starts (stdio)
  plainnib releases <owner/repo>
                            Save a GitHub repository's releases as a changelog page
  plainnib version <name> [folder]
                            Copy the current docs into versions/<name>/ and add the
                            version to plainnib.json

Options:
  -o, --out <path>   Output folder for build (default: dist), which version leaves out
                     too, or the file for tools and releases (default: standard output)
  -p, --port <n>     Port for dev and serve (default: 4180, or the next free one)
      --host         Let other machines reach serve (listens on all addresses)
      --strict       Fail build or check on any warning, such as a broken link
      --only-version <name>
                     For dev: build and serve only that version of the docs
      --default      For version: make the new version the default one
      --header-env <Name=VAR>
                     For tools: send the header Name with the value of the environment
                     variable VAR, so a token stays out of the command line. Repeatable
      --token-env <VAR>
                     For releases: send GitHub the token in the environment variable VAR,
                     for a private repository or a higher rate limit
  -h, --help         Show this help
  -v, --version      Show the version

Settings go in plainnib.json next to the content. Docs: https://www.plainnib.com`;

async function main(argv: string[]): Promise<number> {
  // What follows `--` is a command for `tools` to start, so its options aren't read as ours.
  const dash = argv.indexOf('--');
  const after = dash === -1 ? undefined : argv.slice(dash + 1);
  const { values, positionals } = parseArgs({
    args: dash === -1 ? argv : argv.slice(0, dash),
    allowPositionals: true,
    options: {
      out: { type: 'string', short: 'o' },
      port: { type: 'string', short: 'p' },
      host: { type: 'boolean' },
      strict: { type: 'boolean' },
      'header-env': { type: 'string', multiple: true },
      'token-env': { type: 'string' },
      'only-version': { type: 'string' },
      default: { type: 'boolean' },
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
  // `version` takes the version's name, then the folder.
  const [folderArg, ...rest] = command === 'version' ? extra : [undefined, ...extra];
  if (rest.length > 0) throw new Error(`Unexpected arguments: ${rest.join(' ')}`);
  if (after && command !== 'tools') throw new Error(`Only tools takes a command after --.`);
  const port = values.port === undefined ? 4180 : Number(values.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`--port must be a number from 1 to 65535.`);

  switch (command) {
    case 'build': {
      stopOnSignal();
      const started = performance.now();
      const folder = resolve(target ?? '.');
      const out = resolve(values.out ?? 'dist');
      // Each file is written as soon as it is made, into a folder that takes the output folder's place once the build is done.
      const writer = await SiteWriter.open(out, folder);
      // Stopped by Ctrl+C, the build leaves nothing half-written behind.
      const stopped = () => writer.discardNow();
      process.once('exit', stopped);
      try {
        const build = await buildSiteTo(folder, writer, { ignore: [out] });
        report(build);
        if (values.strict && build.warnings.length > 0) {
          await writer.discard();
          console.error(`error: ${count(build.warnings.length, 'warning')} with --strict, so nothing was written.`);
          return 1;
        }
        await writer.commit();
        const ms = Math.round(performance.now() - started);
        const shown = relative(process.cwd(), out);
        const where = shown === '' ? '.' : shown.startsWith('..') ? out : shown;
        console.log(`Built ${build.pages.length} pages into ${where} in ${ms} ms.`);
        return 0;
      } catch (error) {
        await writer.discard();
        throw error;
      } finally {
        process.off('exit', stopped);
      }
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
      stopOnSignal();
      // It writes no pictures, so takumi-js is used only when it is installed, for its warnings about fonts.
      const build = await buildSite(resolve(target ?? '.'), { pictures: 'check' });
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
      const onlyVersion = values['only-version'];
      const server = await startDev(target ?? '.', { port, host: '127.0.0.1', ...(onlyVersion === undefined ? {} : { onlyVersion }) });
      console.log(`Previewing at ${server.url} (Ctrl+C to stop)`);
      await untilStopped();
      await server.close();
      return 0;
    }
    case 'serve': {
      const server = await startServe(target ?? 'dist', { port, host: values.host ? '0.0.0.0' : '127.0.0.1' });
      console.log(`Serving at ${server.url}${values.host ? ' (other machines can reach it)' : ''}`);
      console.log(`MCP endpoint: ${server.mcpUrl}`);
      if (server.searchUrl) console.log(`Search endpoint: ${server.searchUrl}`);
      console.log('Ctrl+C to stop');
      await untilStopped();
      await server.close();
      return 0;
    }
    case 'mcp': {
      // stdout carries the MCP messages, so everything else goes to stderr.
      console.log = console.error;
      // Reading a content folder builds it; once read, Ctrl+C stops the server as below.
      const reading = stopOnSignal();
      const source = await openSource(target ?? '.');
      const { site } = await source.load();
      reading.done();
      const handle = serveStdio(docsMcpServerFactory(source));
      console.error(`plainnib MCP server: ${site.pages.length} pages from ${source.label}`);
      await untilStopped(true);
      await handle.close();
      return 0;
    }
    case 'tools': {
      const [program, ...args] = after ?? [];
      if ((target === undefined) === (program === undefined)) {
        throw new Error(
          "Give the server's address, as in plainnib tools https://example.com/mcp, " +
            'or the command that starts it after --, as in plainnib tools -- node server.js',
        );
      }
      const server: McpTarget = target !== undefined ? { url: target } : { command: program!, args };
      const tools = await listTools(server, { headers: headersFromEnv(values['header-env'] ?? []) });
      const json = `${JSON.stringify({ tools }, null, 2)}\n`;
      if (values.out) {
        const file = resolve(values.out);
        await mkdir(dirname(file), { recursive: true });
        await writeFile(file, json);
      } else {
        process.stdout.write(json);
      }
      console.error(`Saved ${count(tools.length, 'tool')} from ${labelOf(server)}${values.out ? ` to ${values.out}` : ''}.`);
      return 0;
    }
    case 'releases': {
      if (target === undefined) throw new Error("Give the repository's owner and name, as in plainnib releases thepixelme/plainnib");
      const saved = await saveReleases(target, { out: values.out, tokenEnv: values['token-env'] });
      for (const note of saved.notes) console.error(`note: ${note}`);
      if (!values.out) process.stdout.write(saved.markdown);
      const drafts = saved.drafts > 0 ? ` (${count(saved.drafts, 'draft')} left out)` : '';
      console.error(`Saved ${count(saved.count, 'release')} from ${saved.repo}${values.out ? ` to ${values.out}` : ''}${drafts}.`);
      return 0;
    }
    case 'version': {
      if (target === undefined) throw new Error("Give the version's name, as in plainnib version 2.0");
      stopOnSignal();
      const folder = resolve(folderArg ?? '.');
      // What the build leaves out: the output folder it writes to. Earlier builds, in folders of any name, are left out too.
      const ignore = [resolve(values.out ?? 'dist')];
      const made = await makeVersion(folder, target, { ignore, makeDefault: values.default === true });
      if (made.builds.length > 0) {
        const one = made.builds.length === 1;
        console.log(`Left out ${listOf(made.builds.map((build) => `${build}/`), 'en')}, which ${one ? 'holds an earlier build' : 'hold earlier builds'} of the site.`);
      }
      console.log(`Copied ${count(made.files, 'file')} into ${made.folder}/.`);
      console.log(`Changed ${CONFIG_FILE}:`);
      for (const change of made.changes) console.log(`  ${change}`);
      return 0;
    }
    default:
      throw new Error(`Unknown command "${command}". Run plainnib --help to see the commands.`);
  }
}

// Warnings and errors can quote a file or a server, so control characters are taken out before they reach the terminal.
function report(build: Pick<SiteBuild, 'warnings' | 'notes'>): void {
  for (const warning of build.warnings) console.warn(`warning: ${withoutControls(warning)}`);
  for (const note of build.notes) console.log(`note: ${withoutControls(note)}`);
}

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/**
 * Stops a build on Ctrl+C or a signal to end, such as a cancelled CI job's: the TypeScript process
 * a page started is closed and its folder of code removed, which the build's own clean-up wouldn't
 * do, and plainnib exits as a stopped command does, with 130 for Ctrl+C and 143 for SIGTERM. While
 * a page waits for TypeScript's answer, the signal is handled once it comes. `done` stops listening.
 */
function stopOnSignal(): { done: () => void } {
  const stop = (signal: NodeJS.Signals) => {
    closeTypeScript();
    process.exit(signal === 'SIGINT' ? 130 : 143);
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  return {
    done: () => {
      process.off('SIGINT', stop);
      process.off('SIGTERM', stop);
    },
  };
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
    // Ctrl+C stops TypeScript too, so the page waiting for it fails. The signal is handled first
    // when it comes with the error, as the build was stopped rather than broken.
    setTimeout(() => {
      console.error(`error: ${withoutControls(error.message)}`);
      process.exitCode = 1;
    }, 100);
  },
);
