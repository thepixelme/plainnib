#!/usr/bin/env node
// First, so that an older Node.js stops here with a plain message.
import './node-version.ts';
import { mkdir, stat, writeFile } from 'node:fs/promises';
import { dirname, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { API_FILE_NAME, apiSiteFiles, type ApiSiteFiles } from '../api/site.ts';
import { buildSite, buildSiteTo, type SiteBuild } from '../build.ts';
import { SiteWriter } from '../build/writer.ts';
import { checkLinks } from '../check/links.ts';
import { CONFIG_FILE } from '../config.ts';
import { makeVersion } from '../content/make-version.ts';
import { closeTypeScript } from '../markdown/typescript.ts';
import { initSite } from './init.ts';
import { initTheme } from './theme-init.ts';
import { saveReleases } from './releases.ts';
import { headersFromEnv, labelOf, listTools, type McpTarget } from '../mcp/client.ts';
import { docsMcpServerFactory } from '../mcp/server.ts';
import { apiSource, openSource } from '../mcp/source.ts';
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
  plainnib build <file...>  dev, build, check and mcp also take one or more OpenAPI,
                            AsyncAPI or GraphQL files in place of a folder, and make
                            a site of their pages alone
  plainnib tools <url>      Save the tools an MCP server lists (tools/list) as JSON
  plainnib tools -- <command> [args...]
                            The same, from a server that command starts (stdio)
  plainnib releases <owner/repo>
                            Save a GitHub repository's releases as a changelog page
  plainnib version <name> [folder]
                            Copy the current docs into versions/<name>/ and add the
                            version to plainnib.json
  plainnib theme init [name] [folder]
                            Start a theme of your own in a new folder of the content
                            folder (default: brand/), and name it in plainnib.json
  plainnib search upload [dist] --key-env <VAR>
                            Replace the search service's index with a built site's
                            search records, as search.service in plainnib.json names it

Options:
  -o, --out <path>   Output folder for build (default: dist), which version leaves out
                     too, or the file for tools and releases (default: standard output)
  -p, --port <n>     Port for dev and serve (default: 4180, or the next free one)
      --host         Let other machines reach serve (listens on all addresses)
      --strict       Fail build or check on any warning, such as a broken link
      --title <text> For a site made from API files: its title (default: the
                     title in plainnib.json beside the first file, or else the file's)
      --only-version <name>
                     For dev: build and serve only that version of the docs
      --default      For version: make the new version the default one
      --header-env <Name=VAR>
                     For tools: send the header Name with the value of the environment
                     variable VAR, so a token stays out of the command line. Repeatable
      --token-env <VAR>
                     For releases: send GitHub the token in the environment variable VAR,
                     for a private repository or a higher rate limit
      --key-env <VAR>
                     For search upload: the environment variable that holds the
                     service's key that can write
      --dry-run      For search upload: say what would be uploaded, and upload nothing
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
      title: { type: 'string' },
      'header-env': { type: 'string', multiple: true },
      'token-env': { type: 'string' },
      'key-env': { type: 'string' },
      'dry-run': { type: 'boolean' },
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
  const takesFiles = SITE_COMMANDS.has(command);
  // `version` takes the version's name, then the folder, `search` what to do, then the folder, and `theme` what to do, a name, then the folder. The commands that make a site take files too, read below.
  const [folderArg, ...rest] =
    command === 'version' || command === 'search' ? extra : command === 'theme' ? extra.slice(1) : [undefined, ...(takesFiles ? [] : extra)];
  if (rest.length > 0) throw new Error(`Unexpected arguments: ${rest.join(' ')}`);
  if (values.title !== undefined && !takesFiles) throw new Error('--title is for a site made from API files, with build, dev, check or mcp.');
  for (const option of ['key-env', 'dry-run'] as const) {
    if (values[option] !== undefined && command !== 'search') throw new Error(`--${option} is for plainnib search upload.`);
  }
  const site = takesFiles ? await siteOf(positionals.slice(1), values.title) : { folder: '.' };
  if (after && command !== 'tools') throw new Error(`Only tools takes a command after --.`);
  const port = values.port === undefined ? 4180 : Number(values.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`--port must be a number from 1 to 65535.`);

  switch (command) {
    case 'build': {
      stopOnSignal();
      const started = performance.now();
      const folder = resolve(site.folder);
      const out = resolve(values.out ?? 'dist');
      // Each file is written as soon as it is made, into a folder that takes the output folder's place once the build is done.
      const writer = await SiteWriter.open(out, folder);
      // Stopped by Ctrl+C, the build leaves nothing half-written behind.
      const stopped = () => writer.discardNow();
      process.once('exit', stopped);
      try {
        const build = await buildSiteTo(folder, writer, { ignore: [out], ...(site.api ? { api: site.api } : {}) });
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
      const build = await buildSite(resolve(site.folder), { pictures: 'check', ...(site.api ? { api: site.api } : {}) });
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
      if (onlyVersion !== undefined && site.api) throw new Error('--only-version builds one version of a content folder, and a site made from API files has no versions.');
      const server = await startDev(site.folder, { port, host: '127.0.0.1', ...(onlyVersion === undefined ? {} : { onlyVersion }), ...(site.api ? { api: site.api } : {}) });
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
      // Reading a content folder or API files builds the site; once read, Ctrl+C stops the server as below.
      const reading = stopOnSignal();
      const source = site.api ? await apiSource(site.api) : await openSource(site.folder);
      const docs = await source.load();
      reading.done();
      const handle = serveStdio(docsMcpServerFactory(source));
      console.error(`plainnib MCP server: ${docs.site.pages.length} pages from ${source.label}`);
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
    case 'search': {
      if (target !== 'upload') {
        throw new Error('Give what to do with search, as in plainnib search upload dist --key-env MEILISEARCH_WRITE_KEY');
      }
      // Loaded only here, as only this command reaches a search service.
      const { uploadSearch } = await import('../search/upload.ts');
      const uploaded = await uploadSearch(folderArg ?? 'dist', {
        keyEnv: values['key-env'],
        dryRun: values['dry-run'] === true,
        log: (line) => console.log(withoutControls(line)),
      });
      for (const note of uploaded.notes) console.log(`note: ${withoutControls(note)}`);
      console.log(withoutControls(uploaded.summary));
      return 0;
    }
    case 'theme': {
      if (target !== 'init') throw new Error('Give what to do with theme, as in plainnib theme init brand');
      const made = await initTheme(folderArg ?? '.', extra[0]);
      console.log(`Started a theme in ${resolve(folderArg ?? '.', made.setting)}:`);
      for (const file of made.files) console.log(`  ${file}`);
      console.log(
        made.settings === 'set'
          ? `\n${CONFIG_FILE} now names it: "theme": "${made.setting}".`
          : `\n${CONFIG_FILE} already names a theme, so it is unchanged. To use this one, set "theme" to "${made.setting}".`,
      );
      const into = folderArg === undefined ? '' : ` ${/\s/.test(folderArg) ? JSON.stringify(folderArg) : folderArg}`;
      console.log(`Preview it with: npx plainnib dev${into}`);
      return 0;
    }
    default:
      throw new Error(`Unknown command "${command}". Run plainnib --help to see the commands.`);
  }
}

/** The commands that make a site from a content folder, or from one or more API files in its place. */
const SITE_COMMANDS = new Set(['build', 'dev', 'check', 'mcp']);

/**
 * What a command that makes a site makes it from: a content folder (for `mcp`, a built site or a
 * site's address too), or one or more API files, read from the folder that holds them. A file
 * that isn't there, or a folder and files together, stops the command.
 */
async function siteOf(args: string[], title: string | undefined): Promise<{ folder: string; api?: ApiSiteFiles }> {
  const kinds = await Promise.all(
    args.map(async (arg) => {
      if (/^https?:\/\//i.test(arg)) return 'address';
      const info = await stat(arg).catch(() => undefined);
      return info === undefined ? 'missing' : info.isFile() ? 'file' : 'folder';
    }),
  );
  const files = args.filter((_, i) => kinds[i] === 'file');
  const [first] = args;
  if (files.length === 0 && args.length <= 1) {
    // A folder that isn't there is said by the build, as before; a file that isn't there is said here.
    if (first !== undefined && kinds[0] === 'missing' && API_FILE_NAME.test(first)) throw new Error(`${first} isn't there.`);
    if (title !== undefined) throw new Error('--title is for a site made from API files. For a content folder, set "title" in plainnib.json.');
    return { folder: first ?? '.' };
  }
  const missing = args.find((_, i) => kinds[i] === 'missing');
  if (missing !== undefined) throw new Error(`${missing} isn't there.`);
  const other = args.findIndex((_, i) => kinds[i] !== 'file');
  if (other !== -1) {
    if (files.length === 0) throw new Error(`Unexpected arguments: ${args.slice(1).join(' ')}. Give one content folder, or one or more API files.`);
    const what = kinds[other] === 'address' ? "a site's address" : 'a folder';
    throw new Error(`${args[other]} is ${what} and ${files[0]} is a file. Give one content folder, or one or more API files, not both.`);
  }
  const api = apiSiteFiles(files, title);
  return { folder: api.root, api };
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
