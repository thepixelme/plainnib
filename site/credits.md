---
description: Who makes plainnib, the projects whose ideas it learns from, the packages it is built on, and its licence.
---

# Credits

plainnib is released under the [MIT licence](https://github.com/thepixelme/plainnib/blob/main/LICENSE).

## Thank you, contributors

plainnib is made by its contributors. Thank you to everyone who has written code or docs, reported a problem, suggested an idea, or reviewed a change.

## Ideas from Fumadocs and Docusaurus, never their code

plainnib takes ideas from two open-source docs tools, [Fumadocs](https://fumadocs.dev) and [Docusaurus](https://docusaurus.io), both released under the MIT licence. We're grateful to both projects for showing what a good docs site can do.

**plainnib contains no code from Fumadocs or Docusaurus.** We learn what a feature does from their documentation, then write every line of plainnib ourselves. None of their code, styles, templates or components is copied, translated or ported. Where plainnib uses the same names or syntax as Fumadocs, such as the names of components and their attributes, it is so that pages can move between the two; the code that reads them is plainnib's own.

### Fumadocs

[Fumadocs](https://fumadocs.dev) (MIT) is our main reference for what a docs site should do. Ideas we borrowed:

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
- API reference pages made from an OpenAPI file, what each operation shows, a JSON Schema view inside them, and a panel to send a request;
- the `[#id]`, `[!toc]` and `[toc]` heading marks, and the `InlineTOC` name;
- `<include>`, with its `#section` and `#region` parts, `lang`, `meta` and `<section id>`;
- image sizes read at build time, and zoom with the image's title as its caption;
- custom page addresses, and a schema for a site's own frontmatter fields;
- a preview picture for each page;
- GitHub stars, edit links, and page history (from a community Fumadocs package);
- a changelog page with GitHub releases as its source (from Fumadocs' changelog package);
- a search endpoint for sites too large for one index file;
- page feedback with an optional comment;
- translations: the default language without a prefix in its addresses, translations beside their pages or in a folder for each language, a folder file for each language, falling back to the default language, the interface's words in each language, and a search for each language;
- page variants, from Fumadocs' pages on path params and Remark Show: `[name]` folders, `staticParams` in folder files and frontmatter, pages written for one value replacing the ones made for them, and `props` with `<show when>`;
- the `$`, `$$` and `math` syntax for math (from remark-math, which Fumadocs uses);
- `mermaid` code blocks drawn as diagrams by Mermaid;
- a preview picture drawn for each page;
- `ts2js` code blocks with a JavaScript tab, hover info with the `^?`, `@errors`, `@noErrors` and `---cut---` marks (from Twoslash, which Fumadocs uses), and `AutoTypeTable`.

Ours, not Fumadocs': tab groups that are always remembered, marks taken out of the Markdown copies and search, the `Schema` and `McpTools` components and the `tools` command, API pages made in memory with one page per tag, a "Try it" panel with no proxy that saves nothing, the checks on heading ids, `_` files and the limits on what `<include>` reads, `@2x` images and zoom in a plain `<dialog>`, `slug` in the frontmatter, a JSON Schema in the settings whose fields reach agents, star counts read by the browser and off by default, history without email addresses, the changelog layout for any page with its RSS feed, saving releases to a file instead of fetching them at each build, one search index shared by the browser, the MCP server and the endpoint, with the browser falling back to it, feedback sent as plain JSON to the site's own address or as a GitHub issue the reader submits, the language settings in the JSON settings file, the notice on pages not translated yet, a language menu that works without JavaScript, search that ignores accents, `llms.txt` files for each language, a small strict reader for `when` instead of running it as code, variants named in search and for agents, our own reader for math, drawn as MathML instead of KaTeX's HTML, Mermaid loaded only on pages with a diagram and drawn again when the theme changes, preview pictures drawn from our own template when the site is built, instead of on request, and hover info read from TypeScript 7.1's own checker instead of the Twoslash package, with popups that need no script.

GitHub's alert syntax (`> [!NOTE]`) comes from GitHub, not Fumadocs.

### Docusaurus

[Docusaurus](https://docusaurus.io) (MIT) is our second reference, for how a mature docs tool handles the same problems. As with Fumadocs, we learn from its documentation only, and none of its code or styles is in plainnib.

## Built on

- [unified](https://unifiedjs.com), [remark](https://github.com/remarkjs/remark) and [rehype](https://github.com/rehypejs/rehype) for Markdown, with [remark-mdx](https://github.com/mdx-js/mdx/tree/main/packages/remark-mdx) to read MDX and [mdast-util-to-markdown](https://github.com/syntax-tree/mdast-util-to-markdown) to write the Markdown copies;
- [Shiki](https://shiki.style) for code highlighting;
- [MiniSearch](https://github.com/lucaong/minisearch) for search;
- the [MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk) and [Zod](https://zod.dev) for the MCP server;
- [yaml](https://eemeli.org/yaml/) for frontmatter, and for schemas and OpenAPI files written in YAML.

Optional features use packages that a site installs itself when it uses the feature:

- [Temml](https://temml.org) draws [math](guides/math.md) as MathML;
- [Mermaid](https://mermaid.js.org) draws [diagrams](guides/diagrams.md) in the reader's browser;
- [Takumi](https://takumi.kane.tw/docs/) draws the [preview pictures](guides/home-and-look.md#pictures-drawn-for-each-page);
- [TypeScript](https://www.typescriptlang.org) 7.1 reads the code for [JavaScript tabs, hover info and type tables](guides/typescript.md).
