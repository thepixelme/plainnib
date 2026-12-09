---
title: AI agents
description: llms.txt, Markdown copies, and the built-in MCP server.
---

plainnib makes your docs easy for AI tools to read, in three ways.

## llms.txt and Markdown copies

Every build writes:

- `/llms.txt`: the site's title and description, then a list of pages, one section per top-level folder, following [llmstxt.org](https://llmstxt.org);
- `/llms-full.txt`: every page in one file, in sidebar order;
- a Markdown copy of each page at its path plus `.md`: `/guides/setup/` has `/guides/setup.md`, and the home page has `/index.md`.

Each HTML page points to its copy with `<link rel="alternate" type="text/markdown">`. With `url` set in [the settings](../reference/settings.md), these files use full URLs.

## The MCP server

The [Model Context Protocol](https://modelcontextprotocol.io) lets an agent use tools. plainnib has three, all read-only:

| Tool | Input | Returns |
|---|---|---|
| `list_pages` | none | every page's title, URL and description |
| `read_page` | `url`: a page's URL or path | the page as Markdown, or close matches if there's no such page |
| `search_docs` | `query`, and `limit` (1 to 20, default 8) | the best sections: title, heading, URL and a snippet |

The server only reads what the build wrote: the page list, the search index and the Markdown copies.

### Run it on your computer

Agents that start their tools themselves use `plainnib mcp`. Give it your site's address, a built `dist` folder, or your content folder:

```bash
claude mcp add my-docs -- npx -y plainnib mcp https://docs.example.com
```

For apps configured with JSON, such as Cursor or Claude Desktop:

```json
{
  "mcpServers": {
    "my-docs": {
      "command": "npx",
      "args": ["-y", "plainnib", "mcp", "https://docs.example.com"]
    }
  }
}
```

With an address, the server fetches the same files a browser would, so it works with a site on any static host.

### Serve it over HTTP

`plainnib serve` serves a built site with the MCP endpoint at `/mcp`. It listens on this computer only, unless you add `--host`.

On hosts that run functions, serve the endpoint with `createDocsMcpHandler`. It takes a web `Request` and returns a `Response`, and keeps no state between requests:

```js
import { createDocsMcpHandler } from 'plainnib';

const mcp = createDocsMcpHandler({ site: 'https://docs.example.com' });

export default { fetch: (request) => mcp.fetch(request) };
```

`site` is your site's address, or a built folder shipped with the function. Agents then connect to that endpoint:

```bash
claude mcp add --transport http my-docs https://docs.example.com/mcp
```

### Safety

Every tool is read-only. `read_page` only looks its input up in the page list; it never turns it into a file path or a web address. When `serve` listens on this computer only, `/mcp` refuses requests whose `Host` or `Origin` header names another site, so a web page can't reach it. Search queries are limited to 200 characters, and request bodies to 64 KB.
