---
description: Every command and option of plainnib.
---

# Commands

```text
plainnib dev [folder]     Preview the site, reloading on save
plainnib build [folder]   Write the static site to dist/
plainnib serve [dist]     Serve a built site, with the MCP endpoint at /mcp
plainnib mcp [source]     MCP server over stdio
```

The folder defaults to the current folder.

## dev

Builds the site in memory and serves it at http://localhost:4180, or the next free port. It rebuilds and reloads the page whenever a file changes, and shows build errors in the browser.

| Option | Meaning |
|---|---|
| `-p`, `--port <n>` | The first port to try (default 4180) |

## build

Writes the site to `dist/`. If the output folder already exists, it's replaced, but only if it holds an earlier build: plainnib won't delete a folder it didn't make. Broken links and other problems are printed as warnings.

| Option | Meaning |
|---|---|
| `-o`, `--out <dir>` | Output folder (default `dist`) |

## serve

Serves a built site, the way a static host would, with the MCP endpoint at `/mcp`. It listens on 127.0.0.1, so only this computer can reach it.

| Option | Meaning |
|---|---|
| `-p`, `--port <n>` | The first port to try (default 4180) |
| `--host` | Listen on all addresses, so other machines can reach it |

## mcp

Runs the [MCP server](../guides/ai-agents.md) over stdio, for agents that start their own tools. The source can be:

- a site's address, such as `https://docs.example.com`;
- a built site folder, such as `dist`;
- a content folder, which is built in memory first.
