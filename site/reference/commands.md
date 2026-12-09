---
description: Every command and option of plainnib.
---

# Commands

```text
plainnib init [folder]    Start a new site in an empty folder
plainnib dev [folder]     Preview the site, reloading on save
plainnib build [folder]   Write the static site to dist/
plainnib check [folder]   Check the links to other sites, as well as the build's own checks
plainnib serve [dist]     Serve a built site, with the MCP endpoint at /mcp
plainnib mcp [source]     MCP server over stdio
```

The folder defaults to the current folder.

## init

Writes a starter site into a new or empty folder: `plainnib.json`, a home page, a getting-started page, a `guides` folder with a `_meta.json` and an `.mdx` page using the components, and a `.gitignore`. The site's title comes from the folder's name. It refuses a folder that already holds files, other than a `.git` folder.

## dev

Builds the site in memory and serves it at http://localhost:4180, or the next free port. It rebuilds and reloads the page whenever a file changes, and shows build errors in the browser.

| Option | Meaning |
|---|---|
| `-p`, `--port <n>` | The first port to try (default 4180) |

## build

Writes the site to `dist/`. If the output folder already exists, it's replaced, but only if it holds an earlier build: plainnib won't delete a folder it didn't make. Broken links and other problems are printed as warnings, and things worth knowing as notes.

| Option | Meaning |
|---|---|
| `-o`, `--out <dir>` | Output folder (default `dist`) |
| `--strict` | Fail on any warning, and write nothing |

## check

Runs the build's checks without writing anything, then checks every link to another site. Only a 404 or 410 answer counts as broken; other problems are listed as "couldn't check", and links to this computer or a private network are skipped. See [Checking links](../guides/checking-links.md).

| Option | Meaning |
|---|---|
| `--strict` | Fail when there is a warning or a broken link |

## serve

Serves a built site, the way a static host would, with the MCP endpoint at `/mcp`. It listens on 127.0.0.1, so only this computer can reach it. Like `dev`, it answers a page's address with its Markdown copy when the request asks for Markdown first.

| Option | Meaning |
|---|---|
| `-p`, `--port <n>` | The first port to try (default 4180) |
| `--host` | Listen on all addresses, so other machines can reach it |

## mcp

Runs the [MCP server](../guides/ai-agents.md) over stdio, for agents that start their own tools. The source can be:

- a site's address, such as `https://docs.example.com`;
- a built site folder, such as `dist`;
- a content folder, which is built in memory first.
