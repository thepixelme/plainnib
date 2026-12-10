---
title: AI agents
description: llms.txt, Markdown copies, the page buttons, and the built-in MCP server.
---

plainnib makes your docs easy for AI tools to read, in four ways.

## llms.txt and Markdown copies

Every build writes:

- `/llms.txt`: the site's title and description, then a list of pages, one section per top-level folder, following [llmstxt.org](https://llmstxt.org);
- `/llms-full.txt`: every page in one file, in sidebar order;
- an `llms-full.txt` for each top-level folder, such as `/guides/llms-full.txt`, with only that folder's pages, linked from `llms.txt`;
- a Markdown copy of each page at its path plus `.md`: `/guides/setup/` has `/guides/setup.md`, and the home page has `/index.md`.

Each HTML page points to its copy with `<link rel="alternate" type="text/markdown">`. With `url` set in [the settings](../reference/settings.md), these files use full URLs. [Components](components.mdx) in `.mdx` pages become plain Markdown in the copies, and so do [API reference pages](api-reference.md) and [MCP tool pages](mcp-tools.mdx): each operation and each tool becomes a heading with its tables and lists, and an operation keeps its curl sample. Code blocks appear as readers see them, without their [marks](writing-pages.md#marking-lines-and-words).

`plainnib dev` and `plainnib serve` also answer a page's own address with its Markdown copy when the request asks for Markdown first: when its `Accept` header ranks `text/markdown` above `text/html`, or lists Markdown without HTML. Static hosts can't do this, so agents should use the `.md` address there.

## The page buttons

Under each page's title:

- **Copy Markdown** copies the page's Markdown copy, ready to paste into a chat. It needs JavaScript, so it is hidden without it.
- **Open in ChatGPT** and **Open in Claude** open that app with a prompt asking it to read the page's Markdown copy. They only appear when `url` is set, since an app can't read a page that isn't on the web.

Set `"pageActions": false` in the settings to remove all three.

## The MCP server

The [Model Context Protocol](https://modelcontextprotocol.io) lets an agent use tools. plainnib has three, all read-only:

| Tool | Input | Returns |
|---|---|---|
| `list_pages` | none | every page's title, URL and description, under the title and folder name of its top-level folder, such as "Help center (`help`)", and the page's [fields](writing-pages.md#your-own-keys) when the site has a frontmatter schema |
| `read_page` | `url`: a page's URL or path | the page as Markdown, or close matches if there's no such page |
| `search_docs` | `query`; `limit` (1 to 20, default 8); `section`, a top-level folder name | the best sections: title, heading, URL and a snippet |

[MCP tool pages](mcp-tools.mdx#example-plainnibs-own-tools) shows the three as a reference page, saved with `plainnib tools`.

With `section`, the search only looks in that folder, and `limit` counts only results from it. The tool's description lists the folder names, so an agent knows what it can pass, and an unknown name gets an answer listing them. A site built with an older version of plainnib has no sections in its search index; searching it by section asks you to rebuild it.

The server only reads what the build wrote: the page list, the search index and the Markdown copies. API and tool pages are among them, so an agent can search for an operation and read its parameters, responses and curl sample, or look up a tool's input.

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

`site` is your site's address, or a built folder shipped with the function. [Vercel](../deploy/vercel.md) has a complete setup. Agents then connect to that endpoint:

```bash
claude mcp add --transport http my-docs https://docs.example.com/mcp
```

`createDocsSearchHandler` serves the site's [search endpoint](search.md#a-search-endpoint) the same way.

### Safety

Every tool is read-only. `read_page` only looks its input up in the page list; it never turns it into a file path or a web address. When `serve` listens on this computer only, `/mcp` refuses requests whose `Host` or `Origin` header names another site, so a web page can't reach it. Search queries are limited to 200 characters, of which the first 20 words are searched, and request bodies to 64 KB.
