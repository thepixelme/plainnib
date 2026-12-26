---
title: JavaScript API
description: Build a site, serve its MCP and search endpoints, and upload its search records from code of your own.
---

Most sites need only the `plainnib` command. The package also exports a few functions for code of your own, such as a function on a host that serves `/mcp`, or a build script. When your code uses them at run time, install plainnib without `-D`:

```bash
npm install plainnib
```

The package is an ES module, with its types included:

```js
import { buildSite, writeSite, createDocsMcpHandler } from 'plainnib';
```

These exports are part of what each release promises: before 1.0, a patch release doesn't change them, and a minor release's notes say what changed.

## Building a site

```js
import { buildSite, writeSite } from 'plainnib';

const build = await buildSite('docs-site');
for (const warning of build.warnings) console.warn(`warning: ${warning}`);
for (const note of build.notes) console.log(`note: ${note}`);
await writeSite(build, 'dist');
```

`buildSite(folder, options)` builds a content folder as `plainnib build` does, in memory, and gives back:

| Field | What it holds |
|---|---|
| `files` | Every file of the site, by its path in the site |
| `pages` | Each page's `path`, `url`, `title`, `description`, `language`, `section` and Markdown copy |
| `warnings` | Mistakes worth fixing, such as broken links. `--strict` fails on any of them |
| `notes` | Things worth knowing that need no fixing. They never stop a build |
| `config` | The settings, as read from `plainnib.json` |

`options.ignore` lists paths inside the content folder to leave out, such as an output folder kept there.

`writeSite(build, folder)` writes the files to a folder. As with `plainnib build`, it only replaces a folder that is empty or holds an earlier build, and a write that fails leaves the folder as it was.

`buildSite` holds the whole site in memory. For a site of thousands of pages, `plainnib build` uses much less, since it writes each page as soon as it is made.

## Serving the MCP endpoint

`createDocsMcpHandler({ site, localOnly })` serves the [MCP server](../guides/ai-agents.md#the-mcp-server) on any host that runs functions. It takes a web `Request` and returns a `Response`, and keeps no state between requests:

```js
import { createDocsMcpHandler } from 'plainnib';

const mcp = createDocsMcpHandler({ site: 'dist' });

export default { fetch: (request) => mcp.fetch(request) };
```

- `site` is a built folder shipped with the function, the site's address, or a source made with the functions below.
- `localOnly: true` answers only requests whose `Host` and `Origin` name this computer, as `plainnib serve` does when it listens on this computer only.

The handler also has `close()`, for a server that stops. [Vercel](../deploy/vercel.md) has a complete setup.

## Serving the search endpoint

`createDocsSearchHandler({ site, allowOrigins })` serves the [search endpoint](../guides/search.md#a-search-endpoint) the same way. `site` works as above. `allowOrigins` lists the docs sites whose pages may ask, for a handler on another host than its docs.

`checkSearchEndpoint(address, { origin })` asks a search address what the browser would, and gives back what is wrong with its answers, in words; an empty list means it works. `checkSearchAnswer(body)` checks a single answer. [Your own search address](../guides/search.md#your-own-search-address) shows both.

## Where the docs come from

The MCP and search handlers read the docs through a source:

| Function | Reads |
|---|---|
| `folderSource(folder)` | A built site, the output of `plainnib build`. It is read once, then kept |
| `urlSource(address, maxAgeMs)` | A site on the web. Its lists are fetched again after `maxAgeMs`, 5 minutes by default, so a new deploy shows up |
| `openSource(name)` | Picks for you, as `plainnib mcp` does: an address is a site on the web, a folder with a build is a built site, OpenAPI, AsyncAPI or GraphQL files make a site of their pages alone, and any other folder is content, built in memory first |

`openSource` returns a promise; the other two return a source at once.

To serve MCP over another transport, `docsMcpServerFactory(source)` gives a function that makes a new MCP server for each connection, once the docs are loaded, so the tools can name the site's sections, languages and versions. `createDocsMcpServer(source)` makes one server directly. Each is an `McpServer` from the official MCP SDK, `@modelcontextprotocol/server`, which you connect to the transport you choose.

The server tells clients that its tools never change while they are connected, so none keeps a connection open to hear of it. If you add or remove tools on a connected server, call `server.server.registerCapabilities({ tools: { listChanged: true } })` before you connect it, and clients will listen for the change.

## Search records

For a [search service](../guides/search.md#search-services):

- `readSearchRecords(folder)` reads a built site's search records, in every language and version, as `plainnib search upload` sends them. It gives back `records`, `parts` (each index file read, with its count) and the `service` the site was built with.
- `uploadSearch(folder, { keyEnv, dryRun, log })` does what `plainnib search upload` does: it reads the key that can write from the environment variable named in `keyEnv`, and has the service replace its index with the records. With `dryRun`, it only says what it would upload.
