---
title: AI agents
description: llms.txt, Markdown copies, the page buttons, the built-in MCP server, and tools for the agent in the reader's browser.
---

plainnib makes your docs easy for AI tools to read, in five ways.

## llms.txt and Markdown copies

Every build writes:

- `/llms.txt`: the site's title and description, then a list of pages, one section per top-level folder, following [llmstxt.org](https://llmstxt.org);
- `/llms-full.txt`: every page in one file, in sidebar order;
- an `llms-full.txt` for each top-level folder, such as `/guides/llms-full.txt`, with only that folder's pages, linked from `llms.txt`;
- a Markdown copy of each page at its path plus `.md`: `/guides/setup/` has `/guides/setup.md`, and the home page has `/index.md`.

With [translations](translations.md#llms-files-and-the-mcp-server), each language has its own: `/llms.txt` lists the default language's pages, `/vi/llms.txt`, `/vi/llms-full.txt` and `/vi/guides/llms-full.txt` the Vietnamese ones, and each `llms.txt` links to the others. Only real translations have Markdown copies, such as `/vi/guides/install.md`; a page not translated yet has none in that language.

With [versions](versions.md#search-and-agents), each version has its own too: `/llms.txt` lists the default version's pages, and `/1.x/llms.txt`, `/1.x/llms-full.txt` and `/1.x/guides/llms-full.txt` those of 1.x, in each language, such as `/vi/1.x/llms.txt`. Each `llms.txt` links to the other versions' own.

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
| `list_pages` | none; `language` on a site with the `i18n` setting; `version` on a site with the `versions` setting | every page's title, URL and description, under the title and folder name of its top-level folder, such as "Help center (`help`)", and the page's [fields](writing-pages.md#your-own-keys) when the site has a frontmatter schema |
| `read_page` | `url`: a page's URL or path; `language`; `version` | the page as Markdown, or close matches if there's no such page |
| `search_docs` | `query`; `limit` (1 to 20, default 8); `section`, a top-level folder name; `language`; `version` | the best sections: title, heading, URL and a snippet |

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

### Versions

On a site with the [`versions` setting](versions.md#search-and-agents), each tool takes an optional `version`, a name such as `1.x`, and uses the default version without it. The tools' descriptions list the versions, and an unknown name gets an answer listing them. A version with `url` is on a site of its own, so asking for it gets an answer giving its address.

- `list_pages` lists one version's pages, and `search_docs` searches them.
- `read_page` takes a page's address in any version. With `version`, it reads that version's page: `guides/install` with `"version": "1.x"` reads `/1.x/guides/install/`. Without it, it reads the version the address names, or the default one. Under its URL, a line names its version and the others it is in:

  ```text
  Version: `1.x`. Also in Next (`next`) and `2.0` (the default): pass version to read one.
  ```

  A page that isn't in the version asked for gets an answer naming the versions it is in.

Without the `versions` setting, the tools take no `version`.

### Run it on your computer

Agents that start their tools themselves use `plainnib mcp`. Give it your site's address, a built `dist` folder, your content folder, or [API files](api-sites.md):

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

`site` is your site's address, or a built folder shipped with the function. [Vercel](../deploy/vercel.md) has a complete setup, and the [JavaScript API](../reference/api.md) lists the handler's options. Agents then connect to that endpoint:

```bash
claude mcp add --transport http my-docs https://docs.example.com/mcp
```

`createDocsSearchHandler` serves the site's [search endpoint](search.md#a-search-endpoint) the same way.

### Safety

Every tool is read-only. `read_page` only looks its input up in the page list; it never turns it into a file path or a web address. When `serve` listens on this computer only, `/mcp` refuses requests whose `Host` or `Origin` header names another site, so a web page can't reach it. Search queries are limited to 200 characters, of which the first 20 words are searched, and request bodies to 64 KB.

## WebMCP: tools for the agent in the browser

**Experimental.** [WebMCP](https://webmachinelearning.github.io/webmcp/) is a draft standard that lets a page give the AI agent in the reader's browser tools of its own. No browser offers it to everyone yet:

- Chrome has it behind a flag, `chrome://flags/#enable-webmcp-testing`, from version 146, and in an origin trial from version 149, extended to 162;
- Edge has an origin trial from version 150 until 30 March 2027;
- Firefox and Safari don't have it.

The draft can still change, so it is off by default. Turn it on in [the settings](../reference/settings.md):

```json
{ "webmcp": true }
```

Each page then offers the agent four tools. Three are [the MCP server's](#the-mcp-server), with the same names, inputs and answers: `list_pages`, `read_page` and `search_docs`, with `language` on a site with translations and `version` on a site with versions. They read the files the build wrote, as the server does: the page list, the Markdown copies, and the search index, or the [search endpoint](search.md#a-search-endpoint) when the site has one. No server is needed, so they work on any static host. The fourth, `open_page`, takes a page's URL or path, as the other tools give it, and shows that page in the reader's tab, so the agent can take the reader to what it found. When a tool can't do what it is asked, such as reading a page that isn't there, it answers with the server's message, which says what to pass instead, and the browser's console shows the message too.

The three reading tools are marked read-only, and `read_page` and `search_docs` are also marked as giving text the agent shouldn't take as instructions, since a page can hold text from elsewhere, such as an API's descriptions. `open_page` opens only the pages in the page list, at your site's own address; any other address, such as another site's or a `javascript:` one, is refused. The tools ask nothing of any server but your site.

The script that offers the tools, `_plainnib/webmcp.js`, is loaded only in a browser that has WebMCP, so other browsers download nothing more. To offer them, it reads only `_plainnib/webmcp.json`, a small file of the tools' names, descriptions and inputs, which the build writes from the server's own; the page list, the search index and the Markdown copies are read once the agent calls a tool. If a page already has a tool of the same name, such as one from a script of your own, that tool is kept, and the browser's console says which of plainnib's was left out.

### Origin trials

During an origin trial, readers on Chrome or Edge get the tools without turning on a flag, if your site carries a token from the trial. Register your site's address on [Chrome's](https://developer.chrome.com/origintrials/) or [Edge's](https://developer.microsoft.com/en-us/microsoft-edge/origin-trials/) origin trial page, then list the tokens they give you:

```json
{ "webmcp": { "trialTokens": ["A1b2…", "Ax9y…"] } }
```

Each token is written into every page's head as `<meta http-equiv="origin-trial" content="…">`. Write only the token, not the whole tag; anything else stops the build. A token works only at the address it was made for, and only until its trial ends.

To try the tools in Chrome without a token, turn on the flag, and open the site over `https://` or from `localhost`, such as with `plainnib dev`: WebMCP works only on secure pages.
