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
- MCP tools to list, read and search pages;
- the names and attributes of the built-in components, single and multiple accordions, and tab groups that switch together and are remembered;
- the rest of its folder file: separators, links, pulling in a subfolder's items, leaving items out, reverse order, and folders in brackets that don't change the URL;
- top-level folders shown as tabs, with the sidebar limited to the open tab;
- breadcrumbs taken from the folder tree, header links, and a home page layout;
- theming through CSS variables;
- `llms-full.txt` for each section, the copy and open buttons, and answering requests for Markdown;
- a search filter with one tag per section;
- a command that starts a new site;
- code block titles, line numbers and tabs written after the language, the `[!code …]` marks (which Fumadocs takes from Shiki's transformers), and `package-install` blocks;
- the `TypeTable` component and its fields;
- API reference pages made from an OpenAPI file, what each operation shows, a JSON Schema view inside them, and a panel to send a request.

Ours, not Fumadocs': tab groups that are always remembered, marks taken out of the Markdown copies and search, the `Schema` and `McpTools` components and the `tools` command, API pages made in memory with one page per tag, and a "Try it" panel with no proxy that saves nothing.

GitHub's alert syntax (`> [!NOTE]`) comes from GitHub, not Fumadocs.

## Built on

- [unified](https://unifiedjs.com), [remark](https://github.com/remarkjs/remark) and [rehype](https://github.com/rehypejs/rehype) for Markdown, with [remark-mdx](https://github.com/mdx-js/mdx/tree/main/packages/remark-mdx) to read MDX and [mdast-util-to-markdown](https://github.com/syntax-tree/mdast-util-to-markdown) to write the Markdown copies;
- [Shiki](https://shiki.style) for code highlighting;
- [MiniSearch](https://github.com/lucaong/minisearch) for search;
- the [MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk) and [Zod](https://zod.dev) for the MCP server;
- [yaml](https://eemeli.org/yaml/) for frontmatter, and for schemas and OpenAPI files written in YAML.
