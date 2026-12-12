# Notes for contributors and coding agents

plainnib turns a folder of Markdown into a static docs site with a built-in MCP server. It is released under the MIT licence. The plans live in [docs/](docs/): [PLAN.md](docs/PLAN.md) for phase 1, then one file for each later phase, themes and the release. Decisions are logged in [MEMORY.md](MEMORY.md).

## Getting started

```bash
nvm use            # Node 26 (see .nvmrc); Node 24 also works
npm install
npm test           # node:test, no build step
npm run check      # type-check the source and the browser scripts
npm run dev        # preview the project's own docs at http://localhost:4180
```

Source files are TypeScript that Node runs as-is, so there is no build step while developing. `npm run build` writes the JavaScript that gets published to npm into `lib/`.

The optional features (math, diagrams, preview pictures, GraphQL files, HTML pages, TypeScript features, search services) are tested in `test/extras/`, which has its own package list so the usual install stays small. Run `npm install --prefix test/extras` once, then `npm run test:extras`.

## Layout

- `src/content`: reads a folder into pages, frontmatter, the sidebar tree, translations, page variants and versions.
- `src/markdown`: Markdown and MDX to HTML (remark, Shiki), the built-in components and a site's own, includes, headings, links, math, diagrams, the TypeScript features, and the Markdown copies.
- `src/api`: the groundwork that every kind of API page shares. `src/openapi`, `src/asyncapi`, `src/graphql` and `src/python` read their files into it; `src/schema` draws JSON Schemas; `src/html` turns HTML files into pages.
- `src/search`: search sections, the MiniSearch index, the search endpoint and the search services.
- `src/llms`: `llms.txt` and `llms-full.txt`.
- `src/mcp`: MCP tools, the data loaders (folder, built site, URL), the HTTP handler, WebMCP, and the client behind `plainnib tools`.
- `src/theme`: HTML templates, themes (`themes.ts`), colour checks (`colour.ts`), and link previews. `assets/` holds the CSS, the layouts, the browser scripts and Inter.
- `src/build.ts` and `src/build`: the build, and writing it to disk. `src/check`: checking links to other sites. `src/graph`, `src/feed`: the graph of pages and the RSS feed.
- `src/server`: the small HTTP server behind `dev` and `serve`.
- `src/cli`: the `plainnib` command.
- `src/config.ts`: reads and checks `plainnib.json`.
- `src/index.ts`: the JavaScript API that the package exports.
- `starter/`: the site that `init` writes.
- `create-plainnib/`: the small package behind `npm create plainnib`, released with plainnib at the same version.
- `themes/`: the sample themes, Mono, Canvas and Night, each an npm package `@plainnib/theme-<name>` with its own version.
- `test/`: `node:test` tests and fixtures. `site/`: the project's own docs.

## Rules

- **No framework.** plainnib works without Next.js or any other framework, for users, contributors and the core alike.
- **Write it ourselves.** Fumadocs and Docusaurus (both MIT) are the references for features. Learn what a feature does from their docs; never copy, translate or port their code. When a design borrows an idea, say so in the pull request and on the [credits page](site/credits.md).
- **Dependencies need a maintainer's yes**, and each is added at its newest stable version that day. Prefer a few lines of our own code to a small package.
- **A user's choice never stops a build.** People customize plainnib: colours, fonts, themes, styles and scripts are theirs to choose. A choice gets a `note:` at most, which never fails a build, `--strict` included. Warnings are only for mistakes, such as a broken link, a setting plainnib doesn't read, or a missing file.
- **Browser scripts** in `assets/` are plain JavaScript with JSDoc types, checked by `npm run check`.
- **`main` takes changes only by pull request.** Work on a branch and open a pull request into `main`; GitHub refuses direct pushes, force-pushes and deleting `main`. Merging into `main` deploys the docs to [www.plainnib.com](https://www.plainnib.com) on Vercel, so merge only what is ready. Other branches never deploy (see `vercel.json`).
- **One pull request for one piece of work, finished before its first push.** Each push runs the tests and each merge deploys the site, so gather related changes, docs included, into one pull request rather than following it with small ones.
- **Releases follow [docs/RELEASING.md](docs/RELEASING.md).** The release's pull request carries everything: the version, the notes and the changelog page's entry. The maintainer publishes each release to npm by hand; nothing in the repo publishes.
- **Commit messages start with a type:** `feat:`, `fix:`, `docs:`, `test:`, `refactor:`, `perf:` or `chore:`, then a short summary in the present tense, such as `feat: add search to the MCP server`.
- **Ports:** the dev server starts at 4180 and moves up if that port is taken.
- **The repo is public.** Commit nothing private: no secrets, no `.env` values, no personal details. Maintainers keep private notes, and anything waiting on a maintainer's decision, in `.private/`, which git ignores.
