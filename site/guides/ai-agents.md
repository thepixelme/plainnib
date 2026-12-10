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

With [translations](translations.md#llms-files-and-the-mcp-server), each language has its own: `/llms.txt` lists the default language's pages, `/vi/llms.txt`, `/vi/llms-full.txt` and `/vi/guides/llms-full.txt` the Vietnamese ones, and each `llms.txt` links to the others. Only real translations have Markdown copies, such as `/vi/guides/install.md`; a page not translated yet has none in that language.

Each HTML page points to its copy with `<link rel="alternate" type="text/markdown">`. With `url` set in [the settings](../reference/settings.md), these files use full URLs. [Components](components.mdx) in `.mdx` pages become plain Markdown in the copies, and so do [API reference pages](api-reference.md) and [MCP tool pages](mcp-tools.mdx): each operation and each tool becomes a heading with its tables and lists, and an operation keeps its curl sample. Code blocks appear as readers see them, without their [marks](writing-pages.md#marking-lines-and-words). [Math](math.md) stays as its TeX between dollar signs, and a [diagram](diagrams.md) as its `mermaid` code block, so agents read what they were written from. [TypeScript code](typescript.md#markdown-copies-search-and-agents) is there as readers see it: JavaScript tabs as two code blocks under their labels, a hover info block with each `^?` answered in a comment and each expected error as a comment under its line, and a generated type table as a table.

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
| `list_pages` | none; `language` on a site with the `i18n` setting | every page's title, URL and description, under the title and folder name of its top-level folder, such as "Help center (`help`)", and the page's [fields](writing-pages.md#your-own-keys) when the site has a frontmatter schema |
| `read_page` | `url`: a page's URL or path; `language` | the page as Markdown, or close matches if there's no such page |
| `search_docs` | `query`; `limit` (1 to 20, default 8); `section`, a top-level folder name; `language` | the best sections: title, heading, URL and a snippet |

[MCP tool pages](mcp-tools.mdx#example-plainnibs-own-tools) shows the three as a reference page, saved with `plainnib tools`.

With `section`, the search only looks in that folder, and `limit` counts only results from it. The tool's description lists the folder names, so an agent knows what it can pass, and an unknown name gets an answer listing them. A site built with an older version of plainnib has no sections in its search index; searching it by section asks you to rebuild it.

The server only reads what the build wrote: the page list, the search index and the Markdown copies. API and tool pages are among them, so an agent can search for an operation and read its parameters, responses and curl sample, or look up a tool's input.

### Languages and variants

On a site with the [`i18n` setting](translations.md), each tool takes an optional `language`, a code such as `vi`, and uses the default language without it. The tools' descriptions list the codes, and an unknown code gets an answer listing them.

- `list_pages` lists one language's pages. In a language other than the default, that is its translations and the pages written only in it; pages not translated yet are listed in the default language only.
- `read_page` takes a page's address in any language. With `language`, it reads that language's version: `guides/install` with `"language": "vi"` reads `/vi/guides/install/`. A page not translated yet gives the original, and says so. Under its URL, a line names its language and the others it is in:

  ```text
  # Install

  URL: https://docs.example.com/guides/install/
  Language: English (`en`). Also in Tiếng Việt (`vi`): pass language to read one.
  ```

- `search_docs` searches one language's pages.

A page made for each value of a [`[name]` folder](page-variants.md) has a line naming its values in `list_pages` and `read_page`, such as `Variant: framework = astro.`, and in search results its title names them: "Deploy (Astro)". Each has its own address for `read_page`.

Without the `i18n` setting, the tools take no `language`.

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
