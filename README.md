# plainnib

Turn a folder of Markdown into a docs website, with a built-in MCP server so AI agents can list, read and search your docs.

**No framework.** plainnib isn't built on Next.js, React, Vue or any other framework, and it doesn't ask you to use one. You don't set up an app, learn a framework or write any code: you write Markdown and run one command. What you get is plain static files: HTML, CSS, and a few small scripts in plain JavaScript for things like search, which you can host on any static host.

Nothing to configure, either: every setting is optional. And everything is yours to change: the theme, the colours, the fonts, the layout, and your own CSS, scripts and components.

```bash
npx plainnib init docs-site     # start a site in a new docs-site folder
npx plainnib dev docs-site      # preview it at http://localhost:4180
npx plainnib build docs-site    # write the site to dist/
```

## Install

plainnib needs Node.js 24 or newer.

To start a site with nothing installed:

```bash
npm create plainnib@latest docs-site
```

This writes a starter site into a new `docs-site` folder, as `npx plainnib init docs-site` does. `@latest` makes npm fetch the newest version rather than reuse an older copy it kept.

In a project, install plainnib as a development dependency:

```bash
npm install -D plainnib
```

This keeps plainnib's version in `package.json` and the project's lock file, so every build uses the same one. It is also how to run plainnib in CI. `npx plainnib` then runs the project's own copy.

If the project's code uses plainnib's JavaScript API when it runs, such as a function that serves `/mcp`, install it without `-D`: `npm install plainnib`. The [Vercel guide](https://www.plainnib.com/deploy/vercel/) shows one.

Math, diagrams, preview pictures and a few other features each use a package that a site installs only when it turns the feature on. [Optional packages](https://www.plainnib.com/reference/settings/#optional-packages) lists them.

## What you get

### Writing

- Markdown and `.mdx` pages, with tabs, cards, steps, accordions, callouts, file trees, type tables, JSON Schema views and a graph of the pages, read without running any code, and GitHub's notes in any page. Components of your own go in `_components/`.
- Headings with ids you choose, a table of contents inside the page, other files' content, sections or code regions included with `<include>`, and page addresses set with `slug`.
- A frontmatter schema that checks each page's own fields and passes them to agents.
- Code highlighted at build time with Shiki, in light and dark, with titles, line numbers, marked lines and words, a copy button, code tabs, and install commands for npm, pnpm, Yarn and Bun. TypeScript examples can show their JavaScript too, with type information on hover, and type tables can be made from TypeScript types.
- Math written in TeX between dollar signs, drawn at build time as MathML by Temml, and Mermaid diagrams drawn in the reader's browser, in light and dark.
- Translations, beside each page or in a folder for each language, with a sidebar, search, `llms.txt` and MCP answers in each language, a language menu that works without JavaScript, and pages not translated yet shown in the default language with a notice.
- Page variants: a `[framework]` folder makes each page in it once for each framework, or any other value.
- Docs for several versions of your project in one site, with a version menu: `plainnib version 1.x` keeps a copy of the current docs.
- A changelog layout with an RSS feed, which `plainnib releases` can fill from GitHub releases.

### Reference pages from your code

- API reference pages from an OpenAPI 3.0 or 3.1 file, with sample requests in curl, JavaScript and Python, and a "Try it" panel that sends each request from the reader's browser, with no proxy and nothing saved.
- Pages from an AsyncAPI file, from a GraphQL schema (with "Try it" too), and from a Python package, through griffe.
- Pages for an MCP server's tools, from the list `plainnib tools` saves.
- HTML files turned into pages that match the rest of the site.
- A site made from API files alone, with no Markdown: `npx plainnib dev api/openapi.yaml`.

### Finding your way

- A sidebar built from your folders, ordered with an optional `_meta.json`, with tabs for docs that have separate parts, written out in the header, breadcrumbs, and a table of contents on every page.
- Search that runs in the browser, with no server: `/` or Ctrl K, and a filter for each tab. Large sites can answer searches from `serve`, a function of their own, or a search service (Meilisearch, Typesense or Algolia), and fall back to the browser when that's not there.

### The look, and making it yours

- **Themes.** Airy is the default. Mono, Canvas and Night are sample themes, each an npm package with its own colours and fonts, in light and dark. `plainnib theme init` starts one of your own, and any theme can be shared on npm. A theme is colours, fonts and CSS, and never runs code.
- **Layouts.** Five frames around the page, chosen with `frame`: `docs`, `notebook`, `spacious`, `glass` and `flux`. Every theme works with every layout.
- **Your choices.** An accent colour of your own on top of any theme, the mode a page starts in and the modes readers can choose, the reader's own fonts in place of the theme's, CSS variables for colours and sizes, and stylesheets and scripts of your own on every page. The colours you choose are yours: the build mentions one that may be hard to read, but never stops over it.
- A home page layout, header links, a banner, a logo, dark mode, and a layout that works on a phone.
- Preview tags for links shared on social sites, with a picture drawn for each page at build time by Takumi.

### For AI agents

- `llms.txt`, `llms-full.txt` (for the whole site and for each section) and a Markdown copy of every page, with buttons to copy a page or open it in ChatGPT or Claude.
- An MCP server with `list_pages`, `read_page` and `search_docs` (which can be limited to one section), each in any of the site's languages, over stdio (`plainnib mcp`) or HTTP (`plainnib serve`, or `createDocsMcpHandler` on any host that runs functions). It also works against a site already online: `plainnib mcp https://docs.example.com`.
- Experimental: the same tools offered to an AI agent in the reader's browser, through WebMCP.

### Checks, git and hosting

- Broken links and missing headings reported on every build with their line, `plainnib check` for links to other sites, and `--strict` for CI, which fails on mistakes such as a broken link, never on a choice of yours.
- "Last updated" dates and page history from git, edit links and a star count for GitHub, and feedback buttons that post to your own address or open a GitHub issue.
- Image sizes read at build time, so pages don't jump as images load, and images shown smaller than they are open full size.
- Runs on any static host, including under a sub-path, with guides for [GitHub Pages](https://www.plainnib.com/deploy/github-pages/) and for [Vercel](https://www.plainnib.com/deploy/vercel/), where the site also serves the MCP endpoint at `/mcp`.
- A [JavaScript API](https://www.plainnib.com/reference/api/) for builds, the MCP endpoint and the search endpoint, for sites that need more than the command.

## Settings

Settings, all optional, go in `plainnib.json` next to your pages:

```json
{
  "title": "My Project",
  "description": "Everything you need to use My Project.",
  "url": "https://docs.example.com/"
}
```

[Settings](https://www.plainnib.com/reference/settings/) lists every one.

## Making it yours

Install a sample theme and name it:

```bash
npm i -D @plainnib/theme-mono
```

```json
{ "theme": "mono" }
```

Or keep the default theme with your own colour, another layout, and a stylesheet of your own:

```json
{
  "theme": { "accent": { "light": "#0e63e8", "dark": "#a8caff" } },
  "frame": "notebook",
  "styles": ["brand.css"]
}
```

[Themes](https://www.plainnib.com/guides/themes/) shows each theme, the CSS variables, and how to make and share your own. [Home page and look](https://www.plainnib.com/guides/home-and-look/) covers the layouts, the accent colour and your own styles and scripts.

The full documentation is at [www.plainnib.com](https://www.plainnib.com), built with plainnib itself from the repository's `site/` folder.

## Contributing

See [AGENTS.md](AGENTS.md) for how the code is laid out and the project's rules, [docs/PLAN.md](docs/PLAN.md) for the plan, and [MEMORY.md](MEMORY.md) for the decisions so far.

```bash
npm install
npm test
npm run dev    # the project's own docs at http://localhost:4180
```

## Credits

plainnib is made by its contributors: thank you to everyone who has written code or docs, reported a problem, suggested an idea or reviewed a change.

plainnib takes ideas from [Fumadocs](https://fumadocs.dev) and [Docusaurus](https://docusaurus.io), both MIT, but **contains no code from either**. We learn what a feature does from their documentation and write every line ourselves. See [Credits](https://www.plainnib.com/credits/) for the ideas we borrowed and the packages plainnib is built on.

## Licence

[MIT](LICENSE)
