# plainnib: plan for phase 1

Status: approved 2026-12-08. Phase 1 done 2026-12-08: every check below passed, including Claude Code listing, reading and searching the docs over stdio, HTTP and URL mode.

plainnib turns a folder of Markdown files into a documentation website. It has an MCP server built in, so AI agents (Claude, ChatGPT, Cursor and others) can list, read and search the docs. MIT licence.

Who it's for: projects that want docs from a Markdown folder, with no framework to learn, hosted anywhere.

The reference is [Fumadocs](https://fumadocs.dev) (MIT). We learn what its features do from its docs and write every line ourselves: we never copy, translate or port its code. Each design note below says which ideas are borrowed from Fumadocs and which are ours.

Never planned: a web editor (content is Markdown in the repo), an AI chat or assistant, and add-ons for frameworks such as Next.js (it works without any framework).

## Phase 1: the smallest useful version

A folder of Markdown becomes a static docs site with: a sidebar built from the folders, a table of contents per page, search, code highlighting, dark mode, a layout that works on a phone, `llms.txt` plus a Markdown copy of each page, and an MCP server that lists, reads and searches pages. The project's own docs site is built with it.

### Commands

One npm package, `plainnib` (the name is free on npm), with a command line:

| Command | What it does |
|---|---|
| `plainnib dev [folder]` | Local preview at http://localhost:4180 that reloads on save |
| `plainnib build [folder]` | Writes the static site to `dist/` |
| `plainnib serve [dist]` | Serves a built site on 127.0.0.1 (`--host` to expose it), with the MCP endpoint at `/mcp` |
| `plainnib mcp [source]` | MCP over stdio. The source is a content folder (built in memory first), a built `dist/`, or a site's URL (URL mode) |

Optional settings go in `plainnib.json` next to the content: title, description, site URL, logo, GitHub link and `credit`. Borrowed: previewing any Markdown folder with one command (Fumadocs' Preview tool).

### Content and sidebar

- Every `.md` file is a page, and its path is its URL: `guides/setup.md` → `/guides/setup`, and an `index.md` gets its folder's URL. If two files would get the same URL, the build stops.
- Frontmatter: `title`, `description`, and `draft: true` to leave a page out. With no `title`, a leading `#` heading becomes the title and leaves the body; failing that, the file name is used.
- Other files (images and the like) are copied as they are. Links to `.md` files become links to their pages, and a broken one is reported. Raw HTML in Markdown is kept.
- The sidebar mirrors the folders. An optional `_meta.json` in a folder sets its label and page order: `{ "title": "Guides", "pages": ["setup", "deploy", "..."] }`, where `"..."` stands for every other page, A to Z. With no `_meta.json`, pages sort by title.
- Folders open and close with plain `<details>` elements, so the sidebar works without JavaScript.
- Borrowed: a JSON file per folder holding its label and order, with a "rest" marker (Fumadocs' `meta.json`), and turning `.md` links into page links. Ours: the smaller format (separators, links and icons come in phase 2a) and the no-JavaScript sidebar.

### From Markdown to page

1. Read the folder; parse frontmatter with `yaml` and Markdown with remark (CommonMark plus GitHub's tables, task lists, footnotes, strikethrough and autolinks).
2. Give each heading a GitHub-style id, and collect the `##` and `###` headings for the table of contents.
3. Highlight code at build time with Shiki, light and dark at once through CSS variables (no highlighting script in the browser), then render plain HTML with our own TypeScript template functions.
4. Write each page as `<path>/index.html`, plus `404.html` and `.nojekyll` (without it, GitHub Pages hides `_plainnib/`). Links and `/_plainnib/` files follow the path in the site URL, so a site can live under a sub-path such as `/my-repo/`.

Borrowed: a table of contents built from headings at build time, and Shiki with two themes. Ours: the template layer, and one pipeline that goes from a folder to the finished files.

### Look and behaviour

- From 1280 px wide, three columns: sidebar, page, table of contents. From 768 px, two: the table of contents folds into an "On this page" box at the top. Below 768 px, one column, with the sidebar in a drawer that opens from the header.
- Dark mode follows the system. A header switch picks light, dark or system, and remembers the choice. A tiny script in `<head>` sets the theme before the page draws, so it never flashes.
- The table of contents highlights the heading in view. Browser scripts are small plain JavaScript, type-checked through JSDoc comments, and optional: with JavaScript off, the page still reads fine.
- Borrowed from Fumadocs UI's docs layout: the three columns, a Ctrl/⌘ K search dialog, the light/dark/system switch, and a table of contents that follows the reader. Ours: the layout and CSS, written from scratch with no Fumadocs UI code or styles.
- A footer credit reads "Built with plainnib" and links to the repo, and each page carries `<meta name="generator" content="plainnib">`. It's on by default; `"credit": false` turns it off.

### Search

- At build time each page is split into sections, one per heading. MiniSearch indexes each section's title, heading and text, and matches prefixes and small typos.
- The index is written once, to `/_plainnib/search.json`. The browser loads it on first use (the search button, `/`, or Ctrl/⌘ K), and the MCP server loads the same file. Each result shows the page title, the section heading and a snippet, and links straight to the heading.
- Borrowed: search records per section, and a prebuilt index file for static sites (Fumadocs' static search mode). Ours: one index file shared by the site and the MCP server.

### For AI agents: llms.txt and Markdown copies

- `/llms.txt` follows llmstxt.org: the site title, its description, then one section per top-level folder, each line in the form `- [Title](https://site/path.md): description`.
- `/llms-full.txt` holds every page in one file, in sidebar order.
- `/<path>.md` is each page as clean Markdown: frontmatter removed, the title as a `#` heading. The home page's copy is `/index.md`. Each HTML page points to its copy with `<link rel="alternate" type="text/markdown">`.
- All three use full URLs built from the site URL. Without one, they fall back to paths and `build` warns.
- Borrowed: `llms-full.txt` and a `.md` URL for each page. Ours: the `alternate` link in each page's head.

### MCP server

Three read-only tools:

| Tool | Input | Returns |
|---|---|---|
| `list_pages` | none | every page's title, URL and description, in sidebar order |
| `read_page` | `url`: a page's URL or path | the page's Markdown; if no page matches, says so and suggests close matches |
| `search_docs` | `query`, `limit` (default 8, at most 20) | for each hit: title, URL, heading and snippet |

- Built on the official MCP SDK (`@modelcontextprotocol/server`), with inputs checked by `zod`.
- Two ways to connect: stdio, where the agent starts `plainnib mcp` itself, and Streamable HTTP at `/mcp`, where agents connect over the web. The HTTP endpoint keeps no session state. It comes from `plainnib serve` (through our own small bridge between Node's `http` and the SDK's standard `Request`/`Response` transport), or from `createDocsMcpHandler({ site })` for serverless hosts, where `site` is a built folder shipped with the function or the site's own URL.
- The server reads only the build's output: `/_plainnib/pages.json`, `/_plainnib/search.json` and the `.md` copies. In URL mode, `plainnib mcp https://docs.example.com` fetches those same files, so agents can use a site hosted anywhere, even on a static host.
- Safety: every tool is read-only. `read_page` only looks its input up in `pages.json`; it never builds a file path or fetches a URL from it. On 127.0.0.1, `/mcp` accepts only local `Host` and `Origin` headers (the MCP spec asks for Origin checks, and the SDK's handler doesn't make them, so we do); a request with no `Origin`, as most agents send, is accepted. With `--host`, or on a serverless host, the site holds nothing private, so any Host and Origin is accepted. Limits: `query` up to 200 characters, request bodies up to 64 KB.
- Borrowed: the three tools (Fumadocs has `list_pages`, `get_page` and `search`; we keep `list_pages`). Ours: the names `read_page` and `search_docs`, close-match suggestions, reading only the build's output, and URL mode for static hosts.

### The project's own docs

`site/` holds the project's docs, built with the code in this repo: an introduction, getting started, writing pages, folders and the sidebar, search, AI agents (`llms.txt` and MCP), a command and settings reference, and credits. A host is chosen before the first deploy. Any static host can serve the pages; the `/mcp` endpoint needs one that runs functions, and URL mode covers the rest.

### Repository

- `src/`, one folder per part: `content` (pages, sidebar tree), `markdown`, `search`, `llms`, `mcp`, `theme` (templates, CSS, browser scripts) and `cli` (commands, and a dev server that reloads over server-sent events).
- `test/` (node:test unit tests and a sample site) and `site/` (the project's own docs).
- At the top level: `README.md`, `LICENSE` (MIT), `AGENTS.md` and `MEMORY.md` (contributor notes and a decision log, as public as the code), and this plan. A `files` list in `package.json` limits what reaches npm to the built code, `README.md` and `LICENSE`.

Private notes: maintainers keep their local notes in `.private/`, including anything still waiting on a maintainer's decision. `.gitignore` lists that folder from the first commit, so it never reaches the repo, and `AGENTS.md` points there. Nothing in `AGENTS.md`, `MEMORY.md` or any other committed file is private.

### Size, order of work, and when phase 1 is done

Size: about 2,500 lines of our own code. For scale, Fumadocs' code for the same areas (counted 2026-12-08, without tests): MCP about 80 lines, search 3,400, Markdown loading and sidebar 3,200, Markdown extras 3,700, default look 15,000.

Order of work: (1) the scaffold: package.json, tsconfig, licence, readme, contributor notes; (2) content loading and the sidebar tree; (3) Markdown to HTML, with headings and Shiki; (4) the theme, dark mode, the phone layout and the dev server; (5) search; (6) `llms.txt` and the `.md` copies; (7) MCP over stdio and HTTP; (8) the project's docs site.

Phase 1 is done when tests pass on Node 24 and 26, `plainnib build site` builds the site (also under a sub-path), the site has been checked by hand at 375, 768 and 1280 px wide in light and dark, and an MCP client lists, reads and searches it through all three routes: stdio, HTTP and URL mode.

## Stack

Versions read from npm and nodejs.org on 2026-12-08. "Packages" counts the full install tree, and sizes are unpacked.

| Part | Choice | Measured | Why, and against what |
|---|---|---|---|
| Runtime | Node.js 26.14.0 LTS | n/a | Newest LTS (27 is still alpha). Runs `.ts` files as they are (checked), so dev and tests need no build step. Users can run it on Node 24 or 26. |
| Language | TypeScript 7.0.2 | 33 MB installed; built a test project in 0.2 s | The native compiler. It type-checks the code (and the browser scripts' JSDoc types) and writes the JS and type files we publish to npm. Needed only for development. |
| Markdown | unified 11.0.5, remark-parse 11.0.0, remark-gfm 4.0.1, remark-rehype 11.1.2, rehype-stringify 10.0.1 | 85 packages, 3.0 MB | markdown-it 15.0.3 is smaller (7 packages, 2.7 MB), but MDX (phase 2a) is built on remark's syntax tree. Starting on remark, MDX is an addition; starting on markdown-it, it would be a rewrite. |
| Code | Shiki 4.6.1 | 45 packages, 14.0 MB | Runs at build time only, so it adds no browser code. VS Code-quality highlighting, two themes at once, and Twoslash can plug in later. |
| Search | MiniSearch 7.2.0 | 1 package, 0.8 MB; 18 KB gzipped in the browser | One JSON index works in both the browser and Node. The others: Orama 3.1.18 (2.1 MB), FlexSearch 0.8.212 (2.2 MB), ZBSearch 4.0.4 (Fumadocs' default, 5.6 MB). Pagefind 1.6.0 needs a native binary and searches only in the browser. |
| MCP | @modelcontextprotocol/server 2.5.0, with zod 4.6.7 | 4 packages, 15.1 MB | Official SDK v2, with stdio and standard `Request`/`Response` HTTP transports. SDK v1.32.2 is 95 packages and 16.5 MB. |
| Frontmatter | yaml 2.9.1 | 1 package, 0.7 MB | gray-matter 4.0.3 pulls in 10 packages and an older YAML parser. |
| HTML | our own template functions | 0 packages | React 19.3.1 with react-dom is 7.9 MB, and `.tsx` files can't run without a build step. |
| Dev server | Node's `http` and `fs.watch` | 0 packages | Vite 8.4.2 is 16 packages on macOS. |
| Tests | `node:test` | 0 packages | Built into Node. |

## Dependencies

All runtime dependencies together: 105 packages, 32.4 MB. A maintainer approves each one before it is added, at its newest stable version that day.

- Runtime: `unified`, `remark-parse`, `remark-gfm`, `remark-rehype`, `rehype-stringify` (Markdown to HTML); `shiki` (code highlighting); `minisearch` (search); `yaml` (frontmatter and settings); `@modelcontextprotocol/server` (MCP); `zod` (checking MCP inputs; the SDK requires it).
- Development only: `typescript` 7.0.2 (type-checking, building for npm), `@types/node` 26.6.11 (Node's types).
- Small helpers (slugs, tree walking, extracting text) are written in this repo instead of added as packages.

## Every Fumadocs feature, and its phase

Read from fumadocs.dev on 2026-12-08. Phases: 1 is this plan; 2a is what a product's help center needs to launch; 2b is what its developer docs need (an HTTP API, MCP tools and npm packages); 3 writing and site extras; 4 integrations and larger features; 5 other content sources and exports; ✗ never planned.

Writing:
- Markdown pages with frontmatter from a local folder, sidebar from folders, folder order files, links between `.md` pages, table of contents, heading anchors, Shiki code highlighting, built-in static search, our own static build and dev server, a command line (`dev`, `build`, `serve`, `mcp`), previewing any Markdown folder: 1
- MDX with the built-in components (your own components: phase 4); callouts, cards, steps, tabs, accordion, file trees, banner: 2a
- Breadcrumbs, previous/next links, top-level folders as sidebar tabs, navbar links, a home page layout: 2a
- The rest of the folder file: separators, links, icons, folders open by default, `(group)` folders, `...folder`, `!item`, `z...a`: 2a
- Theme colours and logo; checking every link at build time, including anchors and external links; last-edited time from git: 2a
- Code block titles, line numbers, highlighted lines, diff/focus/word marks, copy button (and turning it off), tabbed code groups; package-install tabs: 2b
- Image sizes, zoomable images, including another file's content in a page, showing content on a condition, custom heading ids, hiding headings from the table of contents, inline table of contents: 3
- Custom page slugs and page props; a frontmatter schema with custom fields: 3
- TypeScript hover info (Twoslash), TypeScript-to-JavaScript code tabs, math, Mermaid diagrams: 3
- Translations (content, interface, search); GitHub repo info; page history from git: 3
- Graph view of all pages, alternative layouts (notebook, flux, glass, spacious), docs versions: 4
- Generating files from code blocks: 5

For AI:
- `llms.txt`, `llms-full.txt`, a Markdown copy of each page, an MCP server: 1
- `llms-full.txt` per section; page buttons to copy the Markdown or open it in AI apps; serving Markdown when asked with `Accept: text/markdown`: 2a
- WebMCP (an experimental browser standard): 4
- Ask AI chat, visual editor, the third-party Asyntai chatbot: ✗

Generated reference pages:
- OpenAPI pages with a "try it" panel, and JSON Schema views; type tables, written by hand or generated from TypeScript: 2b
- Pages generated from an MCP server's tool list (ours, not in Fumadocs): 2b; a changelog page: 3
- Standalone OpenAPI docs, AsyncAPI, GraphQL, Python API docs: 4
- Story (live component demos with controls): 5

Search, content and frameworks:
- Filtering search by tag (for example help center or developer docs): 2a; a search server endpoint for large sites: 3
- Algolia, Meilisearch, Typesense, Orama Cloud, Mixedbread, Trieve, FlexSearch, custom search: 4
- Loading content at run time (Node, Bun), lazy loading, remote MDX, local HTML, Content Collections, Sätteri: 4
- Add-ons for Next.js, React Router, TanStack Start, Waku and Astro, and a Vite plugin: ✗ (it works without any framework)
- Notion, Obsidian, Sanity, Linear; BaseHub (upstream, only an example repo, not a package): 5

Tools and extras:
- A starter template (`npm create plainnib`); deploy setup for the host chosen for the first real site: 2a
- Social preview images per page, an RSS feed, feedback buttons: 3
- Blog, EPUB and PDF export, access control, analytics, a CLI that installs components into a site: 5
