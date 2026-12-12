# plainnib

Turn a folder of Markdown into a docs website, with a built-in MCP server so AI agents can list, read and search your docs.

**No framework.** plainnib isn't built on Next.js, React, Vue or any other framework, and it doesn't ask you to use one. You don't set up an app, learn a framework or write any code: you write Markdown and run one command. What you get is plain static files: HTML, CSS, and a few small scripts in plain JavaScript for things like search, which you can host on any static host.

Nothing to configure, either: every setting is optional.

```bash
npx plainnib init docs     # start a site in a new docs folder
npx plainnib dev docs      # preview it at http://localhost:4180
npx plainnib build docs    # write the site to dist/
```

## Install

plainnib needs Node.js 24 or newer.

To start a site with nothing installed:

```bash
npm create plainnib@latest docs
```

This writes a starter site into a new `docs` folder, as `npx plainnib init docs` does. `@latest` makes npm fetch the newest version rather than reuse an older copy it kept.

In a project, install plainnib as a development dependency:

```bash
npm install -D plainnib
```

This keeps plainnib's version in `package.json` and the project's lock file, so every build uses the same one. It is also how to run plainnib in CI. `npx plainnib` then runs the project's own copy.

If the project's code uses plainnib's JavaScript API when it runs, such as a function that serves `/mcp`, install it without `-D`: `npm install plainnib`. The [Vercel guide](https://www.plainnib.com/deploy/vercel/) shows one.

Math, diagrams, preview pictures and a few other features each use a package that a site installs only when it turns the feature on. [Optional packages](https://www.plainnib.com/reference/settings/#optional-packages) lists them.

## What you get

- A sidebar built from your folders, ordered with an optional `_meta.json`, with tabs for docs that have separate parts, and a table of contents on every page.
- Headings with ids you choose, a table of contents inside the page, other files' content, sections or code regions included with `<include>`, and page addresses set with `slug`.
- A frontmatter schema that checks each page's own fields and passes them to agents.
- Translations, beside each page or in a folder for each language, with a sidebar, search, `llms.txt` and MCP answers in each language, a language menu that works without JavaScript, the interface's words in each language, and pages not translated yet shown in the default language with a notice.
- Page variants: a `[framework]` folder makes each page in it once for each framework, or any other value, and `.mdx` pages write the value with `{props.framework}` and show parts for some values only with `<show when>`.
- Tabs, cards, steps, accordions, callouts, file trees, type tables and JSON Schema views in `.mdx` pages, read without running any code, and GitHub's notes in any page.
- Search that runs in the browser, with no server: `/` or Ctrl K, and a filter for each tab. Large sites can answer searches from `serve` or a function instead, and fall back to the browser when that's not there.
- Broken links and missing headings reported on every build with their line, `plainnib check` for links to other sites, and `--strict` for CI.
- A home page layout, header links, a banner, a logo and an accent colour, all from settings.
- Themes: Airy by default, and Mono, Canvas and Night as packages, each with its own colours and fonts, in light and dark. `plainnib theme init` starts one of your own, and any theme can be shared on npm. A theme is colours, fonts and CSS, and never runs code.
- "Last updated" dates and page history from git, edit links and a star count for GitHub, and feedback buttons that post to your own address or open a GitHub issue.
- Image sizes read at build time, so pages don't jump as images load, and images shown smaller than they are open full size.
- Preview tags for links shared on social sites, with a picture drawn for each page at build time by Takumi, and a changelog layout with an RSS feed, which `plainnib releases` can fill from GitHub releases.
- Code highlighted at build time with Shiki, in light and dark, with titles, line numbers, marked lines and words, a copy button, code tabs, and install commands for npm, pnpm, Yarn and Bun.
- Math written in TeX between dollar signs, drawn at build time as MathML by Temml, and Mermaid diagrams drawn in the reader's browser, in light and dark. These and the drawn preview pictures each use a package that a site installs only when it turns the feature on.
- API reference pages made from an OpenAPI 3.0 or 3.1 file, with sample requests in curl, JavaScript and Python, and a "Try it" panel that sends each request from the reader's browser, with no proxy and nothing saved.
- Reference pages for an MCP server's tools, from the list `plainnib tools` saves.
- Dark mode, and a layout that works on a phone.
- `llms.txt`, `llms-full.txt` (for the whole site and for each section) and a Markdown copy of every page, with buttons to copy a page or open it in ChatGPT or Claude.
- An MCP server with `list_pages`, `read_page` and `search_docs` (which can be limited to one section), each in any of the site's languages, over stdio (`plainnib mcp`) or HTTP (`plainnib serve`, or `createDocsMcpHandler` on any host that runs functions). It also works against a site already online: `plainnib mcp https://docs.example.com`.
- Runs on any static host, including under a sub-path, with guides for [GitHub Pages](https://www.plainnib.com/deploy/github-pages/) and for [Vercel](https://www.plainnib.com/deploy/vercel/), where the site also serves the MCP endpoint at `/mcp`.

Settings, all optional, go in `plainnib.json` next to your pages:

```json
{
  "title": "My Project",
  "description": "Everything you need to use My Project.",
  "url": "https://docs.example.com/"
}
```

For another look, install a sample theme and name it:

```bash
npm i -D @plainnib/theme-mono
```

```json
{ "theme": "mono" }
```

[Themes](https://www.plainnib.com/guides/themes/) shows each one, and how to make and share your own.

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
