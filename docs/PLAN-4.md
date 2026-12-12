# plainnib: plan for phase 4

Status: approved 2026-12-11, after one independent review whose findings were fixed. Answered the same day: five parts in the order 4a, 4b, 4c, 4d, 4e; yes to `graphql` and `parse5` as optional packages; yes to griffe in a throwaway environment for the Python test files; yes to running Meilisearch and Typesense here for 4e; and Safari and Firefox are left to the maintainer, who will check them by hand later. The whole phase is built on one local branch and reaches `main` in one pull request at the end. 4a to 4e are built, each reviewed once, fixed and checked in Chrome on the local branch; 4e was also tested against a real Meilisearch 1.60.1 and Typesense 30.2, run here and then removed. Safari and Firefox are left for the maintainer to check by hand. Merged into `main` on 2026-12-11.

Phase 4 is the rest of the features marked 4 in [PLAN.md](PLAN.md): a site's own components, a graph of the pages, four more layouts, docs versions, WebMCP, more kinds of reference pages, hosted search services, and other ways of reading content. Phases 1, 2a, 2b and 3 are done. The rules don't change: no framework, MDX is read and never run, the output is plain static files, and every line is our own. Fumadocs and Docusaurus are the references for what a feature does, never for code. Each section says which ideas are borrowed, from which project, and which are ours; each borrowed idea joins the list on the [credits page](../site/credits.md) when it's built. Fumadocs' behaviour was read from fumadocs.dev, and Docusaurus' from docusaurus.io, on 2026-12-10.

As in phase 3, every new kind of content gets a Markdown form, so the Markdown copies, `llms-full.txt`, search and the MCP server cover it like any other page.

## In short: what's kept, reshaped and dropped

Each item was checked against three things: it works without a framework, MDX stays read and never run, and the result is plain static files. A few are dropped for other reasons, given in the table.

| Item | Verdict | Why |
|---|---|---|
| A site's own components | **Reshaped** | In Fumadocs and Docusaurus they are React code, which would run. Here they are `.mdx` files in `_components/`, read like pages and never run. |
| A graph of the pages | **Reshaped** | Fumadocs lays it out in the reader's browser and draws it on a canvas, so it shows nothing without JavaScript and can't be reached by keyboard. Here it is laid out at build time and written into the page as SVG. |
| Notebook, flux, glass and spacious layouts | **Kept** | As our own stylesheets. Fumadocs' colour presets are not taken. |
| Docs versions | **Kept** | One folder per version, made by a `version` command, as Docusaurus does. |
| WebMCP | **Kept, off by default** | The MCP server's own tools, offered to the agent in the reader's browser. No browser ships it to everyone yet. |
| Standalone OpenAPI docs | **Reshaped** | Fumadocs ships a separate tool with its own prebuilt React bundle. Here every command that takes a content folder also takes API files, and builds a whole site from them with the pages plainnib already makes. |
| AsyncAPI | **Kept** | Our own reader for versions 3.0 and 3.1. No live playground. |
| GraphQL | **Kept** | Introspection JSON read by our own code; schemas in GraphQL's own language through an optional package. |
| Python API docs | **Reshaped** | Fumadocs ships its own Python tool and JSON format. Here the site runs griffe's own `griffe dump`, and plainnib reads its JSON. plainnib runs no Python. |
| Algolia, Meilisearch, Typesense | **Kept** | Through their HTTP APIs, with no client packages, and an upload command. |
| Custom search | **Kept** | `search.server` takes an address that answers as plainnib's own search endpoint does. |
| Orama Cloud | **Dropped** | Orama's site no longer lists the search product, the client its docs recommend is AGPL-3.0, and the older client hasn't been released since 2024-11. A custom search address covers it. |
| Mixedbread | **Dropped** | Searching needs a server that holds a secret key: there is no key for browsers, so a static site can't use it. A custom search address, served by the site's own small server, covers it. |
| Trieve | **Dropped** | Its hosted service shut down on 2025-11-01; on 2026-12-10 its address no longer resolved. |
| FlexSearch | **Dropped** | A second search engine in the browser beside MiniSearch, with no release since 2025-09. |
| Loading content at run time (Node, Bun) | **Already there** on Node | `dev`, `plainnib mcp <folder>` and `buildSite()` read a folder while running. Fumadocs' loader exists to run compiled MDX outside a bundler, which plainnib never does. Bun is unchecked (see [Still open](#still-open)). |
| Lazy loading | **Reshaped** | 1,000 pages build in 1.5 s, so nothing needs loading later. What large sites need is less memory: 4b starts by writing pages as they're made. |
| Remote MDX | **Dropped** | It compiles MDX fetched from elsewhere into code and runs it. Content from other services belongs with phase 5's sources (Notion, Sanity and the rest). |
| Local HTML | **Kept** | `.html` files in folders named in the settings become pages, rewritten from an allow-list, with a Markdown copy. |
| Content Collections | **Dropped** | A separate library with its own build step: an install script, a native binary, and MDX compiled into code that runs. |
| Sätteri | **Dropped** | A Rust compiler, with a native file per platform, that turns MDX into JavaScript to run. Build speed isn't plainnib's problem. |

## The split

Phase 4 is about 13,000 lines, a little more than phase 3 as built, so it comes in five parts. Each is built, gets one independent review, is fixed and checked in a browser before the next starts, and reaches `main` by a pull request with the maintainer's yes.

| Part | What | New packages | Size |
|---|---|---|---|
| 4a, a site's own look | Own components, site styles and scripts, layouts, the graph and WebMCP | none | about 3,100 lines |
| 4b, versions | Lighter builds for large sites, then docs versions | none | about 2,600 lines |
| 4c, event and GraphQL APIs | AsyncAPI and GraphQL pages | `graphql`, optional, needing a yes | about 3,500 lines |
| 4d, API sites, Python and HTML | Sites built from API files alone, Python pages, HTML pages | `parse5`, optional, needing a yes | about 2,400 lines |
| 4e, search services | Algolia, Meilisearch, Typesense, and a custom search address | none | about 1,600 lines |

The sizes are set from what phase 3 took: it was planned at about 9,000 lines and came to about 12,500 (3a 4,000, 3b 3,200, 3c 2,300, and the TypeScript step 3,000, planned at 900). Readers of outside formats grew most, through the limits and checks the reviews added: 2b's OpenAPI pages went from 4,500 planned to 7,800. 4c and 4d count that in.

Why this order:
- 4a needs no packages and no outside accounts, so it can start as soon as the plan is approved.
- 4b changes addresses, the sidebar, search, the llms files and the MCP tools at once, as translations did in 3b. Coming before 4c, 4d and 4e, it lets their pages and search cover versions from the start.
- 4c waits on a yes for `graphql`, for schemas in GraphQL's language only; introspection JSON can start without it.
- 4d's API sites take AsyncAPI and GraphQL files as well as OpenAPI ones, so they come after 4c.
- 4e needs a way to test against real services ([question 4](#questions)). It depends only on 4b, so it can move earlier once that's answered.

## Already there

Checked in the code on 2026-12-10:
- **Components.** Eighteen built-in components, from `Callout` to `APIOperation`. A capitalised tag that isn't one of them stops the build; lowercase tags are kept as HTML, custom elements such as `<my-chart>` included. Built-in components must start on a line of their own. Two things a site's own components build on are there: `<include>` puts another file in a page, with its limits, and `{props.name}` and `<show when>` read a page variant's values in `.mdx` pages without running code. A site can't add its own CSS or scripts, except as raw HTML in a page.
- **Layouts.** `layout: docs`, `home` or `changelog` in a page's frontmatter, and one look for the whole site, set by CSS variables (`--sidebar-w`, `--toc-w`, `--content-max`) and the accent colour.
- **Links between pages.** The build already resolves every link to the page it points to, for the link and anchor checks. Nothing keeps that list, which is all a graph of the pages needs.
- **Addresses with a prefix.** Translations give each language but the default a prefix, its own sidebar, search index, llms files and Markdown copies, a `language` parameter on the MCP tools and `lang` on the search endpoint, and a menu of plain links. Versions follow the same pattern.
- **API pages.** OpenAPI 3.0 and 3.1 files make pages in memory inside a docs site, one per tag or per operation, with a JSON Schema view, samples and "Try it". There are no AsyncAPI, GraphQL or Python readers yet; 4c and 4d make their pages the same way, sharing the `$ref` reader and the schema view. A site still needs a content folder; there's no site from API files alone.
- **Search.** One MiniSearch index per language, read by the browser, the MCP server and the search endpoint. Its records keep each section's address, title, heading, text and tab, so they can be read back. The endpoint answers `GET <base>_plainnib/search?q=…&lang=…&section=…&limit=…` with plainnib's own JSON, and the browser falls back to the index when it fails. `"search": {"server": …}` takes `true` or `false`. `createDocsSearchHandler` sets no CORS headers and refuses requests from other sites.
- **Content read while running.** `dev` builds the site in memory and again on every save; `plainnib mcp <folder>` builds in memory and answers from that; `buildSite()` does the same for a site's own scripts. `.md` and `.mdx` files are pages; other files, `.html` included, are copied as they are.
- **The MCP tools** `list_pages`, `read_page` and `search_docs` read only the build's output: `pages.json`, the search index and the Markdown copies. Tools in the reader's browser can read the same files.
- **Secret keys** are read from environment variables named on the command line, never from files: `releases --token-env` and `tools --header-env`.

Measured on this computer today, with a generated site: 1,000 pages build in 1.5 s with at most 400 MB of memory. 5,000 pages took 16 s and 1.9 GB, because each page carries a sidebar listing every page (229 KB of HTML a page, 1.1 GB of output) and the build holds the whole site in memory before writing it. At 5,000 pages, `search.json` is 17 MB, or 3.2 MB compressed: what the search endpoint and the search services are for.

## Words used below

- A site's **own component** is one the site writes, as against the eighteen built-in ones.
- The **current docs** are the content folder's own pages. The **default version** is the one at the addresses without a prefix: the current docs, unless another version is marked `default`.
- A **search service** is a hosted search engine, such as Algolia, that keeps its own copy of a site's records and answers searches from readers' browsers.
- The **agent in the browser** is an AI agent built into, or added to, the reader's browser. **WebMCP** is the draft standard that lets a page give it tools.
- **Pages made in memory** are pages plainnib makes from a file, such as an OpenAPI file, rather than from a Markdown file.

# Phase 4a: a site's own look

## A site's own components

```
_components/
  Badge.mdx
  badge.css
```

```mdx
---
attributes: { label: text, tone: text }
required: [label]
empty: true
inline: true
styles: [./badge.css]
---
<span class={`badge badge-${props.tone}`}>{props.label}</span>
```

Then any `.mdx` page can write `Released <Badge label="New" tone="green" /> today.`

- Each `.mdx` file in `_components/` at the top of the content folder is a component, named after its file. Names start with a capital letter, as built-in ones do. A name a built-in component already has is an error, so a component always means the same thing in every site.
- A component is MDX, read and never run, like a page. It can hold HTML tags, the built-in components and the site's other components. Inside a component, `{props.name}` is one of its own attributes: in text, as an attribute's whole value, or inside backticks, as in `class` above. `{props.children}` on a line of its own places what the component holds. `<show when={props.tone === 'warn'}>` works as it does in pages. A page variant's values reach a component only when the page passes them in, as in `<Badge label={props.framework} />`.
- The frontmatter lists the attributes and their kinds (`text`, `number`, `boolean`, `list`, `object`), which are required, and `empty: true` for one written as `<Name … />`. Values are checked as the built-in components' are: an unknown attribute is a warning, and a wrong kind or a missing required one stops the build, naming the page and line.
- Like the built-in ones, a component starts on a line of its own, unless its frontmatter says `inline: true`: then it may sit inside a sentence, and its body must be inline content, with no paragraphs, lists or headings.
- Values are escaped where they're placed. An address placed in `href` or `src` goes through the same checks as one written in a page: links to other pages are resolved, and unsafe addresses such as `javascript:` are refused.
- A component is put into the page as an included file is: its headings join the table of contents and search, and messages name the component's file and line, then the page's. Links written in the component's file are read relative to that file; links the page passes in as attributes are read relative to the page. The include limits apply: components nest at most 10 deep, and one that uses itself is an error.
- The Markdown copies, search and llms files get the component as it expands. A `Badge.md` beside it, written with the same `{props.…}`, replaces that in the copies, for a component whose HTML says little as Markdown.
- `styles` and `scripts` name CSS and JavaScript files beside the component, loaded only on pages that use it, as the "Try it" panel's files are. Scripts are for the reader's browser: nothing runs at build time.
- With translations, `Badge.vi.mdx` (or `vi/_components/Badge.mdx` with the `dir` layout) is used on Vietnamese pages, and the default language's file elsewhere.

### The site's own styles and scripts

```json
{ "styles": ["theme/site.css"], "scripts": ["theme/site.js"] }
```

- Files in the content folder, linked from every page after plainnib's own, so a site can change its look past the accent colour, or add behaviour such as its own custom elements.
- Scripts load as modules, after the page. There's no build step for them: a site that wants TypeScript or a bundler runs its own before `plainnib build`.

Borrowed: components of the site's own, used in any page without an import (Fumadocs' `getMDXComponents`, Docusaurus' `MDXComponents`), and a site stylesheet (Docusaurus' `customCss`). Ours: components written as MDX files and read, never run, instead of React code; their attributes checked like the built-in ones'; a Markdown form for each; and styles and scripts loaded only where a component is used.

## Layouts

```json
{ "frame": "notebook" }
{ "frame": { "name": "notebook", "tabs": "header" } }
```

Four layouts besides today's, for the whole site. The setting is called `frame` so it isn't mixed up with a page's own `layout` (`docs`, `home`, `changelog`), which still says what kind of page it is; `frame` says how the frame around every page looks.

| Layout | What changes |
|---|---|
| `docs` | Today's: the sidebar on the left, the table of contents on the right, a header across the top. The default. |
| `notebook` | A more compact frame: the header always shows, and the sidebar sits on a tinted panel beside the page. `"tabs": "header"` moves the sidebar's tabs into a second row of the header. |
| `spacious` | The background is tinted, and the page sits on a raised panel with rounded corners, about 760 px wide; the table of contents shows as a box at the top of the page. |
| `glass` | The sidebar and the header float over the page as rounded, see-through panels; on phones the header's buttons sit at the bottom. |
| `flux` | No sidebar or header on screen: a small panel at the bottom of the screen holds the site's name, search, the language and theme menus, and a button that opens the sidebar over the page. It suits small sites that readers move through by search. |

- Each is a stylesheet of our own, loaded after the main one, plus a few classes on the page's frame. Nothing about the content changes: addresses, Markdown copies, search and MCP are the same in every layout.
- The sidebar still works without JavaScript in every layout. In `flux`, the panel and the sidebar open with the browser's own `popover` attribute, which needs no script.
- Fumadocs' colour presets are not taken: their colours are their own work, and the accent colour and a site's own `styles` cover it.

Borrowed from Fumadocs: the four layouts by name, and what each changes. Ours: every line of their CSS, the sidebar without JavaScript, and the popovers in `flux`.

## A graph of the pages

```mdx
<GraphView />
<GraphView section="guides" height={480} />
```

- Draws every page of the site (or of one section, in the page's language and version) as a dot, with a line between two pages when one links to the other. Pages with more links get bigger dots. Each dot is a link to its page, and pointing at it shows the page's title and description.
- The links are those the link check already follows: Markdown links, links in components such as `Card`, `<a href>` in HTML, and links in included files. Links to other sites and broken links are left out.
- **Laid out at build time** by our own force layout, about 250 lines, started from positions worked out from each page's address, so the same site always draws the same graph. It is written into the page as SVG: it shows without JavaScript, prints, and each dot is a link the keyboard reaches.
- With JavaScript, a small script, loaded only on pages with a graph, lets the reader drag to pan, zoom with the wheel or a pinch, and lights up a page's neighbours when it's pointed at or focused.
- Under the drawing, a closed "Pages and their links" section lists each page with the pages it links to, for screen readers and for the Markdown copy, which holds that list. Search leaves the graph out.
- Large sites: past 300 pages only the most-linked pages are labelled; past 2,000 pages the graph stops with a warning suggesting `section`. Laying out 1,000 pages must take under 1 s on this computer.

Borrowed from Fumadocs' graph view: a graph of the pages and the links between them, neighbours lit when a page is pointed at, and the description shown. Ours: the layout made at build time, SVG that works without JavaScript and with the keyboard, links of every kind, and the list of pages under it.

## WebMCP: tools for the agent in the reader's browser

```json
{ "webmcp": true }
{ "webmcp": { "trialTokens": ["…"] } }
```

WebMCP lets a page give the agent in the reader's browser tools of its own. A page registers them with `document.modelContext.registerTool(…)`, and the agent calls them as an MCP client calls a server's.

- With the setting on, each page offers the same tools as plainnib's MCP server, with the same names, inputs and answers: `list_pages`, `read_page` and `search_docs`, with `language` and `version` where the site has them. They read the site's own files from the browser: `pages.json`, the search index (or the search endpoint) and the Markdown copies. No server is needed, so a site on a static host gets them too.
- One more, for the browser only: `open_page` takes a page's address and shows that page in the tab, so the agent can take the reader to what it found. It accepts only addresses in `pages.json`, never another site.
- The three reading tools are marked read-only (`readOnlyHint`). `read_page` and `search_docs` are also marked as returning text the agent shouldn't take as instructions (`untrustedContentHint`), since pages can hold text from elsewhere, such as API descriptions and HTML pages. Nothing is sent anywhere but the site itself.
- The script that registers them is loaded only when the browser has `document.modelContext`, so other browsers download nothing. Without the setting, nothing changes.
- **Off by default, and called experimental in the docs**, because no browser ships WebMCP to everyone. On 2026-12-10 the spec is a draft of a W3C community group, not on the standards track. Chrome has it behind a flag from version 146, and in an origin trial from 149, extended to 162; Edge has an origin trial from 150, ending 2027-03-30. Firefox and Safari have no implementation. `trialTokens` takes the tokens a site gets from Chrome's and Edge's trial pages and writes them into each page, so readers on those browsers get the tools without a flag.
- The API moved this year, from `navigator.modelContext` to `document.modelContext`, and its form-based tools aren't in the spec yet. The step starts by reading the spec again, and this section is updated first if it changed.
- **Read again on 2026-12-11** (the draft of 10 December 2026): nothing above changed. `registerTool(tool, {signal})` takes `name`, `title`, `description`, `inputSchema`, `annotations` and `execute(input, {signal})`, and a tool is removed by aborting its signal. Names may use letters, digits, `_`, `-` and `.`. The browser turns what `execute` returns into JSON; Chrome's own examples return text, so each tool returns the MCP tool's text as a string. A failure returns the MCP tool's error text the same way: the review found that Chrome turns a rejected promise into a bare "Tool execution failed.", which loses the hints the MCP server gives.
- Tests use a stand-in for `document.modelContext` written from the spec. The browser check uses Chrome with its WebMCP testing flag, calling each tool from the page; if that can't be done here, the report says so.

Borrowed from Fumadocs' WebMCP: offering the docs' list, read and search tools to the browser's agent, and a tool that opens a page. Ours: the tools are the MCP server's own, with the same names, inputs and answers, reading the same static files; `open_page` limited to the site's pages; loading only where the browser has it; and the trial tokens.

## Safari and Firefox

Phase 3 was checked in Chrome only, and so is phase 4: the maintainer will check Safari and Firefox by hand later ([question 5](#questions)). What that check should cover: phase 4's layouts, components and graph; and what phase 3 left unchecked, which is hover popups, search in Vietnamese and Japanese, the language menu, math and diagrams. Hover popups use anchor positioning where the browser has it and a fallback elsewhere, so the check notes which way each browser goes. The checklist for it is [BROWSER-CHECKS.md](BROWSER-CHECKS.md).

## Also fixed

- `plainnib --help`, and the MCP server's description of itself (`websiteUrl`), still send people to the GitHub repo; both name www.plainnib.com.

## Size, order of work, and when phase 4a is done

Size: about 3,100 lines: components and the site's styles and scripts about 1,100, layouts about 700 (mostly CSS), the graph about 750, WebMCP about 450, and fixes from the browser check about 100. Order of work:
1. The site's styles and scripts, and the two addresses above.
2. Own components.
3. Layouts.
4. The graph.
5. WebMCP, starting with a fresh read of the spec.
6. Docs pages, tests, the browser check in Chrome, and the checklist for Safari and Firefox.

Steps 3, 4 and 5 touch different files and can go two at a time, as in phase 3.

Phase 4a is done when:
- the tests pass on Node 24 and 26, and `npm run check` passes;
- a test site builds with `--strict` that has components of its own: one with children, one inside another, one with a Markdown form, one with styles and a script, and one translated; site styles and scripts; a graph of the whole site and of one section; and WebMCP on;
- planted mistakes fail with messages that name the file and line: a component named like a built-in one, a component that uses itself, a missing required attribute, and a value of the wrong kind;
- the Markdown copy of a page with components holds their expansion, or their Markdown form; search finds text inside a component;
- a component's styles and scripts load on the pages that use it and on no other; an address passed into a component's `href` is resolved, and a planted `javascript:` one is refused;
- each of the five layouts, and `notebook` with its tabs in the header, has been checked by hand at 375, 768 and 1280 px wide, in light and dark, with JavaScript on and off, and the sidebar opens without JavaScript in each;
- the graph of a generated 1,000-page site lays out in under 1 s, two builds give the same SVG, and every dot is reachable by keyboard; a graph of more than 2,000 pages stops with the warning;
- a test calls each WebMCP tool through the stand-in and gets the same answer as the MCP server gives for the same input; `open_page` refuses an address that isn't in `pages.json`; a browser without WebMCP downloads none of its script; in Chrome with the testing flag, the page registers four tools and each answers;
- `plainnib --help` and the MCP server name www.plainnib.com;
- the browser check in Chrome covers 4a, and the checklist for Safari and Firefox is written;
- the project's own docs cover each feature, and call WebMCP experimental.

# Phase 4b: versions

## Lighter builds for large sites

Versions multiply a site's pages, so 4b starts here. `build` writes each page as soon as it's made instead of holding the whole site until the end; the search index and llms files keep only what they need. Pages with a graph are written last, once every page's links are known. `dev`, `plainnib mcp <folder>` and `buildSite()` still build in memory and work as before; `build` gets its own path that writes as it goes. A generated 5,000-page site must build in under 1 GB of memory (1.9 GB today), with the same output as before.

This is what lazy loading is for in Fumadocs, where it keeps compiled pages out of the first bundle. Nothing of it is borrowed.

## How versions work

```
plainnib.json
guides/install.md          the current docs
versions/
  2.0/guides/install.md    a copy, made by `plainnib version 2.0`
  1.x/guides/install.md
```

```json
{
  "versions": [
    { "name": "next", "label": "Next" },
    { "name": "2.0", "default": true },
    { "name": "1.x" },
    { "name": "0.9", "url": "https://v0-9.example.com/" }
  ]
}
```

- **The first entry is the current docs**, the content folder's own pages. Each other entry is a folder in `versions/`, named after the version, holding a whole content tree with its own `_meta.json` files, components and images. An entry with `url` is a version built and hosted elsewhere, such as an old site kept at its own address: it appears in the menu and nothing more. Entries are listed newest first.
- **Addresses:** the default version (the entry marked `default`, or else the first) has no prefix: `/guides/install/`. The others start with their name: `/next/guides/install/`, `/1.x/guides/install/`. With translations the language comes first: `/vi/1.x/guides/install/`. Names follow the `slug` rules, and a name that matches a top-level folder or a language code stops the build, since the addresses would clash.
- **Each version is a site within the site:** its own sidebar, tabs, breadcrumbs, pager, search index, `llms.txt`, `llms-full.txt` and Markdown copies (`/1.x/llms.txt`). A page's links are read inside its version, and links starting with `/` from the version's top, so a copied version keeps working as it was. The link check runs in each version.
- **The version menu** sits in the header beside the language menu. It is plain links, so it works without JavaScript. Each goes to the same page in that version, matched by its file path inside the version as the language menu matches translations, or to that version's home page when the page isn't there. With JavaScript, the link also keeps the reader's place on the page (the part after `#`). An entry with `url` links to its address.
- **Notices:** pages in a version newer than the default say they document a version not released yet; pages in an older one say it's no longer maintained. Both link to the same page in the default version, or to its home page. `"banner": "none"` turns a version's notice off, and `"unreleased"` or `"unmaintained"` sets it by hand. The words are interface strings, translated with the rest. `"noIndex": true` asks search engines to leave a version out.
- **Search and agents:** the browser searches the version being read. `pages.json` gives each page its `version`. The MCP tools, the WebMCP tools and the search endpoint take an optional `version`, as they take a language, only when the site has versions; without it, they use the default version. So an agent asked about 1.x reads 1.x.
- **The page's `<html>`** carries `data-version`, so a site's own styles can mark old versions.
- **API pages:** an `openapi` entry whose file is inside a version's folder makes its pages in that version, so each version shows the API it had. The same holds for 4c's and 4d's readers.
- **A graph of the pages** shows the version it's in.
- The docs suggest keeping fewer than about ten versions, one per minor release rather than per patch, and moving old ones to their own site with a `url` entry, since each version adds its pages to every build.

## Making a version

```bash
plainnib version 2.0
```

- Copies the current docs into `versions/2.0/`: the files the build reads from the content folder, as the build sees them, so what it leaves out stays out (names starting with `.`, and `node_modules`). It also leaves out `versions/` itself, the settings file, the output folder (`dist`, or the one `--out` names), and `package.json` and lock files. It refuses if `versions/2.0/` exists, or if the name breaks the rules above.
- Adds `{ "name": "2.0" }` to `versions` after the first entry, and copies the entries of `openapi` and of 4c's and 4d's readers whose files it copied, pointing at the copies. It writes `plainnib.json` back with two-space indentation and says what it changed. `--default` marks the new version as the default, for sites whose current docs are the next release's, as Docusaurus does by default.
- `dev` builds every version. `plainnib dev --only-version 2.0` builds only that one, for speed on a large site. (`--version` already prints plainnib's own version.)
- Edit links on a version's pages point at the copy in `versions/`, which is the file to edit.

## Not taken

- Versions built from git tags or branches in one go. A build would check out old commits, and an old version would build with today's plainnib, which may read its pages differently. Fumadocs' other way, a deployment per version, works through `url` entries, each old site built from its own branch by the plainnib of its day.
- A version badge on each page: the menu shows the version.

Borrowed from Docusaurus: the `version` command that copies the docs; the current docs as "next" with any version at the root; notices for unreleased and unmaintained versions, set by position and linking to the same page in the default version; `noIndex`; the menu keeping the reader on the same page and place; `/` paths read inside the version; search limited to the version being read; the language before the version in addresses; `data-version`; and the advice on how many versions to keep. Borrowed from Fumadocs: the menu falling back to a version's home page, and a version hosted elsewhere. Ours: versions in the settings file beside translations, `version` on the MCP and WebMCP tools and the search endpoint, llms files per version, and `dev --only-version`.

## Size, order of work, and when phase 4b is done

Size: about 2,600 lines: lighter builds about 250, versions about 2,050 and the `version` command about 300. Order of work:
1. Lighter builds for large sites, measured before and after.
2. Version folders, addresses, sidebars and the link check.
3. The menu, notices, `noIndex` and `data-version`.
4. Search, llms files, Markdown copies, the MCP and WebMCP tools and the endpoint per version.
5. The `version` command and `dev --only-version`.
6. Docs pages, tests and the browser check.

Steps 2 to 4 build on each other and touch the same files, so 4b runs mostly in order. Step 5 can go beside step 4.

Phase 4b is done when:
- the tests pass on Node 24 and 26, and `npm run check` passes;
- a generated 5,000-page site builds in under 1 GB of memory, and the output of the test sites is the same as before step 1;
- a test site with current docs, two versions in folders, one with `url`, and translations in two languages builds with `--strict`, with the addresses above; a planted version name that clashes with a folder or a language code fails with a clear message;
- links inside a copied version stay inside it, `/` paths included;
- the menu goes to the same page, or to the version's home page, without JavaScript, and keeps the place on the page with it;
- searching in the browser and through the endpoint finds only the version being read; an agent reads 1.x through MCP when it asks for 1.x, and the default version when it doesn't; each version has its own `llms.txt` and `llms-full.txt`;
- a version's pages carry `data-version`, a version with `noIndex` carries the tag that asks search engines to leave it out, and edit links point at the copy in `versions/`;
- `plainnib version 2.0` on a copy of the test site makes the folder and the settings entry, copies an `openapi` entry, leaves out the output folder and `package.json`, and refuses a second time; `dev --only-version 2.0` builds that version alone;
- the site has been checked by hand as in 4a, including the notices in each language;
- the project's own docs cover versions.

# Phase 4c: event and GraphQL APIs

## Rules for every reader

The readers in 4c and 4d make pages in memory, as the `openapi` setting does, with the same rules:
- a setting names the file and the folder the pages go in; the file must be inside the content folder, and so must every file a `$ref` reaches;
- the pages join the sidebar (where a `_meta.json` in the folder still orders and labels them), search with a section per item, the llms files, `pages.json`, the MCP tools and the link check, like pages written by hand;
- each build reads the file again, so `dev` shows changes and nothing generated goes stale;
- descriptions in the file are read as untrusted Markdown, as OpenAPI's are: no raw HTML, and `javascript:` links refused;
- the limits that OpenAPI's reader has apply: 64 levels deep, printed examples cut at 20 KB, patterns in a file shown and never run (plainnib's own expressions run in linear time), and a warning naming the file instead of a crash;
- every page has a Markdown copy, so agents read them as they read any page.

The JSON Schema view, the samples and the `$ref` reader are shared by every reader.

## AsyncAPI pages

```json
{ "asyncapi": [{ "file": "api/events.yaml", "folder": "reference/events" }] }
```

For APIs that send and receive messages: WebSocket, MQTT, Kafka, AMQP and the rest.

- Reads AsyncAPI 3.0 and 3.1, the newest; minor versions are meant to be read alike. A 2.x file stops the build with a message naming AsyncAPI's own `asyncapi convert` command.
- One page per operation, or one per tag with `"per": "tag"`, and an overview page for the file: its title, description, servers and channels.
- An operation's page says plainly who does what, in the file's own terms: "Account service **sends** to `user/{userId}/signedup`". Then the channel's address and its parameters; the servers, with their protocol, host and variables; the security schemes of the server and of the operation; each message with its payload and headers in the schema view, its content type, correlation ID and examples (or a generated sample); the reply, if any; and the protocol bindings as a block of JSON. Traits are applied first.
- Payloads in a schema format other than JSON Schema (Avro, Protobuf and the like) are shown as their source text, with the format named.
- Not taken: a live playground for WebSocket or server-sent events, and code samples for each protocol's client libraries. Both are code to keep up with libraries outside plainnib; a later step if a real site asks.

Borrowed from Fumadocs' AsyncAPI pages: pages per operation or tag, messages with payload, headers, examples and generated samples, the reply, bindings, traits applied, and the 2.x conversion message. Ours: the reader, which shares the schema view and `$ref` reader with OpenAPI; the overview page; saying who sends and who receives in the file's own terms (Fumadocs turns them around for the reader); and the Markdown copies.

## GraphQL pages

```json
{
  "graphql": [{
    "file": "api/schema.graphql",
    "folder": "reference/graphql",
    "examples": "api/examples.graphql",
    "types": true,
    "tryIt": "https://api.example.com/graphql"
  }]
}
```

- **Two kinds of file.** An introspection result (`.json`), the answer a GraphQL server gives about itself, is read by our own code. A schema in GraphQL's own language (`.graphql`, `.gql`) is read with the `graphql` package, which a site installs only for that, as it installs Mermaid for diagrams; without it, such a file stops the build with the install command. Both give the same pages.
- **Operation pages:** one per query, mutation and subscription, in `queries/`, `mutations/` and `subscriptions/`. Each shows the signature (`customer(id: ID!): Customer`), its description, arguments with their types and defaults, the type it returns with that type's fields, a deprecation notice where there is one, and an example request and response.
- **Examples:** a file of named operations; each becomes the example on the pages of the fields it uses. Without one, the example selects the returned type's fields two levels deep, and the response is a generated sample. Examples are checked against the schema, and a bad one stops the build, naming its line. Reading examples needs the `graphql` package.
- **Type pages** (`"types": true`): one per named type, with its fields or values, the types it implements or joins, and where it's used. Types link to their pages wherever they appear.
- **Try it** (`tryIt`): the "Try it" panel from OpenAPI's pages sends the example as a POST to the address given, with the variables and headers the reader fills in, and shows the answer. Subscriptions have no "Try it". The API must allow requests from the docs site, as for OpenAPI.

Borrowed from Fumadocs' GraphQL pages: pages per operation in folders by kind, type pages with where each type is used, an examples file whose operations become the examples, and a request panel. Ours: the introspection reader, the generated example when there's no examples file, "Try it" shared with OpenAPI's pages, and the Markdown copies.

## Size, order of work, and when phase 4c is done

Size: about 3,500 lines: the readers' shared groundwork about 300, AsyncAPI about 1,700 and GraphQL about 1,500. Order of work:
1. Shared groundwork: the setting's shape, pages made in memory for several readers, and the overview page.
2. AsyncAPI.
3. GraphQL from introspection JSON.
4. GraphQL from its own language and examples, with the `graphql` package, and "Try it".
5. Docs pages, tests and the browser check.

Steps 2 and 3 touch different files and can go together.

Phase 4c is done when:
- the tests pass on Node 24 and 26, `npm run test:extras` passes with `graphql` installed, and `npm run check` passes;
- a test site builds with `--strict` that has AsyncAPI 3.0 and 3.1 files, between them with traits, a reply, server variables, bindings, an operation with several messages, an Avro payload shown as source, and a `$ref` into another file; a 2.6 file is refused with the conversion message;
- `plainnib version` copies `asyncapi` and `graphql` entries with their files, and a version's API pages show that version's file;
- the same GraphQL schema, read from introspection JSON and from its own language, gives the same pages; an examples file, type pages and deprecated fields show; without the package, the `.graphql` file stops the build with the install command;
- "Try it" sends a query to a test GraphQL server on port 4181 and shows the answer;
- planted mistakes fail or warn, naming the file: a `$ref` outside the content folder, a `$ref` loop, a file past the size limit, raw HTML in a description, a bad example;
- an agent lists, reads and searches the new pages through MCP and gets their Markdown forms;
- the site has been checked by hand as in 4a;
- the project's own docs cover both readers.

# Phase 4d: API sites, Python and HTML pages

## A site from API files alone

```bash
plainnib build api/openapi.yaml
plainnib dev api/openapi.yaml api/events.yaml
plainnib mcp api/schema.graphql
```

- Every command that takes a content folder also takes one or more API files: OpenAPI, AsyncAPI or GraphQL. plainnib builds a whole site from them: an overview page for each file as the home page, their pages, search, llms files, Markdown copies and the MCP server, like any site.
- With several files, each gets a folder and its own tab in the sidebar.
- Only the files named, and the files their `$ref`s reach, are read, and nothing else is copied into the site. Every `$ref`, in the named file or in a file it reaches, must stay inside the folder that holds the named file, as the content folder bounds it today; `api/schemas/user.yaml` may refer to `api/common.yaml` when the named file is in `api/`. So `plainnib build ~/project/openapi.yaml` publishes the API's pages and nothing else from `~/project`.
- `--title` sets the site's title, which is otherwise the first file's. A `plainnib.json` beside the first file is read, for the address, colours and the rest; its `openapi`, `asyncapi` and `graphql` entries are ignored with a warning.
- The overview page is also offered inside a docs site: `"overview": true` on an `openapi` entry puts it at the top of the entry's folder.
- "Try it" works as on any OpenAPI page. Fumadocs' tool comes with a server that forwards requests to APIs that don't allow other sites (CORS); that needs a running server, so it isn't taken.

This is where the first real API's file comes in: OpenAPI 3.0 and 3.1 are read and 3.2 is refused ([Still open](#still-open)).

Borrowed from Fumadocs' standalone OpenAPI tool: docs built from API files with no docs site around them, an overview page, and a tab for each file. Ours: the same commands as any site, the same pages as inside a docs site, AsyncAPI and GraphQL files as well, MCP and llms files, and no separate bundle in the reader's browser.

## Python API pages

```bash
griffe dump mypackage --full --docstyle google -o api/mypackage.json
```

```json
{ "python": [{ "file": "api/mypackage.json", "folder": "reference/python", "source": "src" }] }
```

- plainnib runs no Python. The site makes the JSON with griffe, the tool mkdocstrings uses, and keeps it in the content folder, or makes it in its deploy job before `plainnib build`. The guide shows both. `--full` is needed: without it, griffe leaves out the parsed docstring sections and the file paths.
- A full dump also holds the absolute path of the folder it was made in, which names the user's home folder. So the JSON file is read and never copied into the site, and pages use only the path inside the package (`relative_package_filepath`), never the absolute one.
- Pages: one per module and one per class. Functions and attributes appear on their module's or class's page, each with its signature, its parameters with their annotations, defaults and descriptions, what it returns and raises, and its examples.
- Docstrings are split into those sections when griffe parses them (`--docstyle google`, `numpy` or `sphinx`); without that, a docstring is shown whole, as Markdown. Either way the text is read as untrusted Markdown.
- Members whose names start with `_` are left out, unless `"private": true`. Where a module lists `__all__`, only those names are shown. A name imported from elsewhere in the package links to the page where it's defined.
- With the `github` setting, each item links to its source lines on GitHub. `source` names the folder in the repository that holds the package, such as `src`, since the path griffe gives starts at the package itself.
- The reader is written for griffe 2.x's JSON. A file with fields it doesn't know warns, naming griffe's version if the file has one.

Borrowed from Fumadocs' Python pages: a page per module and per class, with functions and attributes on them, from a JSON file a Python tool makes. Ours: griffe's own output instead of a tool of our own in Python, `__all__` respected, links to the source, and the Markdown copies.

## HTML pages

```json
{ "html": ["reports"] }
```

For pages a site receives as HTML rather than writes: exported reports, notebooks, a vendor's manual.

- `.html` files in the folders named become pages, and the files themselves are not copied into the site, so the original markup is never served. Elsewhere, `.html` files are still copied as they are.
- The content is the page's only `<main>`, or else its only `<article>`, or else its `<body>` without its `<header>`, `<nav>` and `<footer>`. The title comes from `<title>` or the first `<h1>`, and the description from `<meta name="description">`.
- The file is read with the `parse5` package, which a site installs only for this, and **written out again by our own code from an allow-list** of tags and attributes: headings, paragraphs, lists, tables, links, images, code, figures, quotes and the like. Scripts, styles, `class` and `style` attributes, event handlers, frames and forms are dropped. Link and image addresses keep only the kinds untrusted Markdown keeps today, so `javascript:` and its like are dropped too. Nothing is copied as it was, so what reaches the page is only what the allow-list lets through.
- Headings get ids and join the table of contents and search; links and images are checked and copied like a Markdown page's; `<pre><code class="language-…">` is highlighted like a code fence.
- Each page has a Markdown copy, made by our own code from the allowed tags.

Borrowed from Fumadocs' local HTML: received HTML shown inside the docs, the content taken from `<main>`, `<article>` or `<body>`, scripts and styles removed, the title and description from the page's head, and code highlighted. Ours: rewriting from an allow-list (Fumadocs keeps the rest of the markup as it is), the link check, and the Markdown copies, search and MCP.

## Size, order of work, and when phase 4d is done

Size: about 2,400 lines: sites from API files about 600, Python about 1,000 and HTML pages about 800. Order of work:
1. Sites from API files, and the overview page inside a docs site.
2. Python pages.
3. HTML pages, with the `parse5` package.
4. Docs pages, tests and the browser check.

Steps 2 and 3 touch different files and can go together. If 4d runs long, HTML pages can follow as their own step, as the TypeScript features did in 3c.

Phase 4d is done when:
- the tests pass on Node 24 and 26, `npm run test:extras` passes with `parse5` installed, and `npm run check` passes;
- `build`, `dev` and `mcp` work with one OpenAPI file, with two files in two tabs, and with an AsyncAPI and a GraphQL file, each with an overview page, search and MCP; a build from a file in a folder holding other files copies none of them, and a `$ref` that leaves the named file's folder is refused;
- a small Python test package, dumped by griffe 2.x with Google and with NumPy docstrings, and once without parsing, gives module and class pages; private members are hidden, `__all__` is respected, and source links, for a package kept under `src/`, point at the right lines when `github` is set; neither the dump nor the absolute path in it appears anywhere in the built site;
- a folder of exported HTML (a report with tables, and pages with scripts, styles, frames, event handlers, and `javascript:` and `data:` addresses) gives pages with only allowed content; a test checks that nothing outside the allow-list reaches the output and that the original `.html` files aren't in it; without the package, the site stops with the install command;
- `plainnib version` copies `python` and `html` entries with their files;
- an agent reads each new kind of page through MCP;
- the sites have been checked by hand as in 4a;
- the project's own docs cover each feature.

# Phase 4e: search services

## Search through a service

```json
{
  "search": {
    "service": { "name": "algolia", "app": "LATIN1", "index": "docs", "searchKey": "…" }
  }
}
```

```bash
ALGOLIA_ADMIN_KEY=… plainnib search upload dist --key-env ALGOLIA_ADMIN_KEY
```

For sites whose search should run on a hosted service: Algolia, Meilisearch or Typesense.

- **What is uploaded:** the same records the built-in search indexes, one per section of a page, read back from the built site's index files: title, heading, address, text, tab, language and version. `plainnib search upload <dist>` replaces the service's index with them in one swap, so readers never search a half-filled index: Algolia's temporary index and move, Meilisearch's index swap, Typesense's alias. It runs after `build`, by hand or in a deploy job.
- **Keys:** the key that can write is read only from an environment variable named on the command line (`--key-env`), as `releases --token-env` reads its token, so it never sits in a file. The key in the settings is the service's search-only key, which each service makes for browsers; the guide says to make one that can only search this index.
- **In the browser:** the search dialog asks the service directly and shows its results as it shows its own: title, heading, a snippet with the matched words marked, and the tab filter. If the service fails, or doesn't answer within 3 seconds, the page searches its own index for the rest of the visit, as it does when the search endpoint fails. The index is always built.
- **Agents:** the MCP tools, WebMCP's `search_docs` and the search endpoint keep searching the built index, so agents get the same results with or without a service, and nothing depends on a service's account.
- **No packages.** Each service is reached through its documented HTTP API with `fetch`: about 150 lines each for uploading and 80 for searching. Their own clients range from 1 package and 0.8 MB (Meilisearch) to 15 packages and 22 MB (Algolia), installed. A few `fetch` calls do the same, and the reader's browser gets only the 80 lines it needs.
- The services see what readers type. The search guide says so, and the setting is off by default.

Borrowed: hosted search through Algolia, Meilisearch and Typesense, with records uploaded after the build (Fumadocs' search integrations, and Algolia DocSearch in Docusaurus). Ours: records read back from the built index, one swap per upload, the write key only from the environment, no client packages, and the fallback to the site's own index.

## Custom search

```json
{ "search": { "server": "https://search.example.com/docs" } }
```

- `server` takes an address as well as `true` or `false`. The browser asks that address as given, adding the same query plainnib's own endpoint takes (`q`, `lang`, `version`, `section`, `limit`), and expects the same answer. The contract is the shape of the query and the answer: a site can put any search behind it, written in any language, on any host. The search guide describes the answer field by field.
- An address on another host must allow requests from the docs site (CORS). plainnib's own `createDocsSearchHandler` refuses requests from other sites today, so it gets an `allowOrigins` option, off by default, for a site that runs it on a different host from its docs.
- Whoever runs the address sees what readers type, as a search service does; the search guide says so.
- The fallback stays: if the address fails, the page searches its own index.

Borrowed from Fumadocs' custom search: pointing the search dialog at any endpoint that gives the expected answer. Ours: plainnib's own endpoint's query and answer as the contract, so plainnib's own handler can serve as one, and a test can check any endpoint against it.

## Size, order of work, and when phase 4e is done

Size: about 1,600 lines: reading records back and the upload command about 300, the three services about 700, the browser's side with its fallback about 350, and custom search about 250. Order of work:
1. Reading records back from a built site, and the upload command itself.
2. Meilisearch and Typesense.
3. Algolia.
4. The browser's side and its fallback, and custom search.
5. Docs pages, tests and the browser check.

Phase 4e is done when:
- the tests pass on Node 24 and 26, and `npm run check` passes;
- upload and search work against each service, set up as [question 4](#questions) decides; a second upload replaces the index in one swap, checked by searching during the upload;
- the browser falls back to the site's own index when a service is down or slow, and agents get the same results with or without a service;
- a test endpoint on port 4182, answering as plainnib's endpoint does, serves the browser's search; a test checks an endpoint's answer against the contract; `createDocsSearchHandler` with `allowOrigins` answers the docs site's address and still refuses others;
- a planted write key appears nowhere in the built site, the logs or the error messages;
- the site has been checked by hand as in 4a;
- the project's own docs cover each service, what it sees, and custom search.

## Stack change

4a, 4b and 4e: none. No new packages.

4c and 4d: one package each, which a site installs itself when it uses the feature, and which plainnib uses in `test/extras/`. Each needs a maintainer's yes. Read from npm and GitHub on 2026-12-10, each installed into an empty folder with install scripts turned off:

| | `graphql` | `parse5` |
|---|---|---|
| For | GraphQL schemas in GraphQL's own language, and examples | HTML pages |
| Version | 17.1.0, released 2026-11-04 | 8.1.1, 2026-11-07 |
| Licence | MIT | MIT |
| Deprecated | no | no |
| Repo | graphql/graphql-js, not archived | inikulin/parse5, not archived |
| Last commit | 2026-12-04 | 2026-12-10 |
| Issues, last 30 days | 7 opened, 4 closed | 5 opened, 4 closed |
| Weekly downloads, 2026-12-03 to 09 | 79.3 million | 272 million |
| `npm audit` | nothing found | nothing found |
| GitHub advisories | 1, for 16.3.0 up to 16.8.1, where it was fixed; none affect 17.x | none, for it or for `entities` |
| Install scripts | none | none |
| Size, installed on disk | 1 package, 12.0 MB (npm's unpacked size: 6.7 MB) | 2 packages (with `entities` 9.0.0), 0.9 MB (unpacked: 0.7 MB) |

`graphql` is the reference reader for GraphQL's language, kept by the GraphQL Foundation. `parse5` reads HTML the way browsers do, which matters for exported HTML with unclosed tags and the like.

What else was considered, from npm and GitHub on 2026-12-10:

| Package | Why not |
|---|---|
| `@asyncapi/parser` 3.6.6 | AsyncAPI's own reader: 167 packages and 51.8 MB, one of which (`@scarf/scarf`) runs an install script that reports each install. Our own reader shares OpenAPI's `$ref` reader and schema view. |
| A reader of our own for GraphQL's language | About 800 lines more, and every change to the GraphQL spec ours to follow. The reason to choose it: a site would install nothing. |
| A reader of our own for HTML | About 600 lines with the table of 2,000-odd named characters, and exported HTML read less faithfully. `hast-util-from-html` 2.1.0 wraps `parse5` in 6 packages; we'd use `parse5` directly. |
| `d3-force` 3.0.1 | Active, 4 packages, 0.19 MB, and what Fumadocs' graph uses under `react-force-graph-2d`, but the layout the graph needs is about 250 lines of our own. |
| `force-graph` 1.52.1 | What Fumadocs uses: 33 packages, 15.5 MB, drawing on a canvas in the browser, so nothing without JavaScript and no keyboard. |
| `@mcp-b/global` 7.0.0 | A WebMCP stand-in for browsers without it: 10 packages, 17.7 MB, 40 releases in a year, and tools registered through it reach no agent without the browser's own support. Tests use our own stand-in. |
| `algoliasearch` 5.66.0, `meilisearch` 0.64.0, `typesense` 3.3.0, `@docsearch/js` 5.2.0 | The services' own clients: 15 packages and 22.4 MB, 1 and 0.8 MB, 30 and 8.8 MB, and 1 and 12.5 MB. `fetch` does the few calls needed. |
| `@orama/core` 1.2.19, `@oramacloud/client` 2.1.4 | Orama Cloud's clients: the first is AGPL-3.0, the second unreleased since 2024-11-21. |
| `@mixedbread/sdk` 0.81.0 | Its key must stay on a server. 16,000 weekly downloads, and still 0.x after 39 releases in a year. |
| `trieve-ts-sdk` 0.0.124 | The service it reaches has shut down; no release since 2025-09-11. |
| `flexsearch` 0.8.212 | No release since 2025-09-06; a commit titled as a command-injection fix (2026-05-29, build tooling only) was never released. |
| `@mdx-js/mdx` 3.1.1 | Compiles MDX into JavaScript to run: 112 packages, 9.2 MB. plainnib reads MDX without running it. |
| `@content-collections/core` 0.15.5 | Runs esbuild's install script, ships a native binary, pulls in TypeScript 7 as a peer: 44.6 MB. |
| `satteri` 0.11.7 | A native file for each of 11 platforms, and MDX compiled into JavaScript to run. |

griffe, which the site runs to make Python pages, is a Python tool and not a plainnib package. Read on 2026-12-10: 2.4.1 (2026-10-22), ISC, mkdocstrings/griffe not archived, last commit 2026-12-09, 5 issues opened and 7 closed in 30 days, no advisories; it needs Python 3.11 or later.

## Questions

1. **The split and order.** Five parts, in the order 4a, 4b, 4c, 4d, 4e? 4e can move earlier once question 4 is answered. Needed before 4a starts. **Answered: yes, as planned.**
2. **Two optional packages.** May 4c use `graphql` (GraphQL's own language and examples) and 4d use `parse5` (HTML pages)? Sites install each only if they use its feature, and plainnib uses them only in its extras tests. If you say no to `graphql`, GraphQL pages read introspection JSON only, with no examples file. If you say no to `parse5`, HTML pages get a reader of our own instead, about 600 lines more. Needed before 4c's step 4 and 4d's step 3. **Answered: yes to both.**
3. **Python test files.** The Python step needs real griffe output to test against. May I install griffe 2.4.1 into a throwaway Python environment in a temporary folder outside the repo (Python 3.15 is on this computer), make the test files, and delete the environment? Needed before 4d's step 2. **Answered: yes.**
4. **Testing the search services.** Either test accounts from you, with keys passed only as environment variables; or, with your yes, Meilisearch and Typesense run here from their official downloads on ports 4183 and 4184 and removed afterwards, with Algolia tested only against recorded answers unless you have a test account. The plan assumes the second, plus your Algolia test account if there is one. Needed before 4e. **Answered: yes, run Meilisearch and Typesense here.** Each download is named, with where it comes from and its size, before it's fetched.
5. **Driving Safari and Firefox.** Safari can be driven through its built-in `safaridriver` once you turn on "Allow Remote Automation" in Safari's Develop menu; Firefox Developer Edition has its own remote control built in. Neither needs a package. The other way is a checklist you go through by hand. Needed before 4a's browser check, which also closes phase 3's Safari and Firefox items. **Answered: neither for now; the maintainer will check Safari and Firefox by hand when there's time.**

## Still open

Not part of phase 4, and nothing in it waits on them:
- **The first real API's OpenAPI file.** Whether it has one, and which version: 3.0 and 3.1 are read and 3.2 is refused. If it's 3.2, reading it is a step of its own, which fits beside 4d's API sites.
- **Mermaid's bundled parts.** Whether to write a fuller third-party notices file. The recommendation stays: leave it as it is.
- **The credits page** names no specific Docusaurus idea yet. Its list of borrowed ideas doesn't say which project each came from, as you chose on 2026-12-10, so 4a's site stylesheet and 4b's versions will join that list without naming Docusaurus. Naming the project beside each idea would be a change of format, and yours to call.
- **Bun.** plainnib runs and is tested on Node only. Checking it on Bun needs Bun installed on this computer, which is yours to decide; the plan leaves it out.
