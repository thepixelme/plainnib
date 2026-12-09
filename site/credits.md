---
description: What plainnib learns from and builds on, and its licence.
---

# Credits

plainnib is released under the [MIT licence](https://github.com/thepixelme/plainnib/blob/main/LICENSE).

## Fumadocs

[Fumadocs](https://fumadocs.dev) (MIT) is our reference for what a docs site should do. We learn what its features do from its documentation and write every line ourselves; no Fumadocs code or styles are copied. Ideas we borrowed:

- previewing any Markdown folder with one command;
- a JSON file per folder for its label and page order, with a "rest" marker;
- turning links to `.md` files into page links;
- a table of contents built at build time, and Shiki with two themes;
- the three-column layout, a Ctrl K search dialog, the light/dark/system switch, and a table of contents that follows the reader;
- search records per section, and a prebuilt index for static sites;
- `llms-full.txt` and a `.md` address for each page;
- MCP tools to list, read and search pages.

## Built on

- [unified](https://unifiedjs.com), [remark](https://github.com/remarkjs/remark) and [rehype](https://github.com/rehypejs/rehype) for Markdown;
- [Shiki](https://shiki.style) for code highlighting;
- [MiniSearch](https://github.com/lucaong/minisearch) for search;
- the [MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk) and [Zod](https://zod.dev) for the MCP server;
- [yaml](https://eemeli.org/yaml/) for frontmatter.
