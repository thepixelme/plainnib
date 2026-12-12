---
description: Who makes plainnib, the projects whose ideas it learns from, the packages it is built on, and its licence.
---

# Credits

plainnib is released under the [MIT licence](https://github.com/thepixelme/plainnib/blob/main/LICENSE).

## Thank you, contributors

plainnib is made by its contributors. Thank you to everyone who has written code or docs, reported a problem, suggested an idea, or reviewed a change.

## Ideas from Fumadocs and Docusaurus, never their code

plainnib takes ideas from two open-source docs tools, [Fumadocs](https://fumadocs.dev) and [Docusaurus](https://docusaurus.io), both released under the MIT licence. We're grateful to both projects for showing what a good docs site can do.

**plainnib contains no code from Fumadocs or Docusaurus.** We learn what a feature does from their documentation, then write every line of plainnib ourselves. None of their code, styles, templates or components is copied, translated or ported. Where plainnib uses the same names or syntax as they do, it is so that pages can move between the tools; the code that reads them is plainnib's own.

Ideas we borrowed:

- previewing a folder of Markdown with one command, and a command that starts a new site;
- a sidebar built from folders, with a file per folder for labels and order, top-level folders as tabs, and breadcrumbs;
- the three-column layout, a home page layout, header links, the light, dark and system switch, and theming through CSS variables;
- search in the browser with a prebuilt index, a filter for each section, and a search endpoint for large sites;
- `llms-full.txt`, a Markdown copy of each page, buttons to copy a page or open it in an AI app, and MCP tools to list, read and search pages;
- built-in components: tabs, cards, steps, accordions, callouts, file trees and type tables;
- code block titles, line numbers, marked lines, code tabs and install commands;
- heading ids set by hand, a table of contents inside the page, and including other files;
- image sizes read at build time, zoomable images, page addresses set in frontmatter, and a frontmatter schema;
- API reference pages made from an OpenAPI file, with a panel to send requests;
- pages made from AsyncAPI files, one per operation or per tag, with each message's payload, headers, examples and reply;
- pages made from GraphQL schemas, in folders for queries, mutations and subscriptions, with a page for each type and where it is used, and a file of operations used as the examples;
- a site made from API files alone, with an overview page and a tab for each file;
- Python API pages, a page per module and per class, made from a JSON file a Python tool writes;
- HTML files shown as pages of the docs, their content taken from `<main>`, `<article>` or `<body>`, with scripts and styles removed and code highlighted;
- edit links, GitHub stars, page history, preview pictures, a changelog page and feedback buttons;
- translations, and page variants;
- math, Mermaid diagrams, TypeScript hover info, JavaScript tabs and type tables generated from TypeScript;
- a site's own components, used in any page without an import, and a stylesheet of the site's own;
- the notebook, spacious, glass and flux layouts, with tabs in the header;
- ready-made looks to choose from, as Fumadocs' colour presets offer, and themes as packages found by a short name, as Docusaurus finds its themes and plugins; the themes' colours and styles are our own;
- a graph of the pages and the links between them;
- docs versions: a command that copies the docs into a version, a menu that keeps the reader on the same page, notices on unreleased and unmaintained versions, versions hosted elsewhere, and search limited to the version being read;
- offering the docs' tools to the agent in the reader's browser through WebMCP;
- search through Algolia, Meilisearch or Typesense, with the records uploaded after the build, and a search box that can ask a site's own search address.

Some syntax comes from other projects, so pages move between tools as they are: GitHub's alerts (`> [!NOTE]`), Shiki's `[!code …]` marks, remark-math's `$` and `$$`, and Twoslash's `^?` and `@errors` marks.

## Built on

- [unified](https://unifiedjs.com), [remark](https://github.com/remarkjs/remark) and [rehype](https://github.com/rehypejs/rehype) for Markdown, with [remark-mdx](https://github.com/mdx-js/mdx/tree/main/packages/remark-mdx) to read MDX and [mdast-util-to-markdown](https://github.com/syntax-tree/mdast-util-to-markdown) to write the Markdown copies;
- [Shiki](https://shiki.style) for code highlighting;
- [MiniSearch](https://github.com/lucaong/minisearch) for search;
- the [MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk) and [Zod](https://zod.dev) for the MCP server;
- [yaml](https://eemeli.org/yaml/) for frontmatter, and for schemas, OpenAPI and AsyncAPI files written in YAML.

Optional features use packages that a site installs itself when it uses the feature:

- [Temml](https://temml.org) draws [math](guides/math.md) as MathML;
- [Mermaid](https://mermaid.js.org) draws [diagrams](guides/diagrams.md) in the reader's browser;
- [Takumi](https://takumi.kane.tw/docs/) draws the [preview pictures](guides/home-and-look.md#pictures-drawn-for-each-page);
- [TypeScript](https://www.typescriptlang.org) 7.1 reads the code for [JavaScript tabs, hover info and type tables](guides/typescript.md);
- [GraphQL.js](https://graphql.org/graphql-js/) reads [GraphQL schemas](guides/graphql.md) written in GraphQL's own language, and the examples file;
- [parse5](https://parse5.js.org), with [entities](https://github.com/fb55/entities) (BSD-2-Clause licence), reads [HTML pages](guides/html-pages.md).

Python API pages are made from the JSON that [griffe](https://mkdocstrings.github.io/griffe/) writes; plainnib reads the file and runs no Python.

### Fonts

The default theme and the [sample themes](guides/themes.md) ship these fonts, cut to Latin subsets, each under the SIL Open Font License 1.1, with its licence beside it:

- [Inter](https://rsms.me/inter/) by Rasmus Andersson, in plainnib, for Airy and Night;
- [Geist and Geist Mono](https://vercel.com/font) by Vercel, for Mono;
- [Figtree](https://github.com/erikdkennedy/figtree) by Erik Kennedy, for Canvas;
- [Space Grotesk](https://github.com/floriankarsten/space-grotesk) by Florian Karsten, and [JetBrains Mono](https://www.jetbrains.com/lp/mono/) by JetBrains, for Night.
