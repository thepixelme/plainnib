# Notes for contributors and coding agents

plainnib turns a folder of Markdown into a static docs site with a built-in MCP server. It is released under the MIT licence. The plan lives in [docs/PLAN.md](docs/PLAN.md); decisions are logged in [MEMORY.md](MEMORY.md).

## Getting started

```bash
nvm use            # Node 26 (see .nvmrc); Node 24 also works
npm install
npm test           # node:test, no build step
npm run check      # type-check the source and the browser scripts
npm run dev        # preview the project's own docs at http://localhost:4180
```

Source files are TypeScript that Node runs as-is, so there is no build step while developing. `npm run build` writes the JavaScript that gets published to npm into `lib/`.

## Layout

- `src/content`: reads a folder into pages, frontmatter and the sidebar tree.
- `src/markdown`: Markdown to HTML (remark, Shiki), headings, links, the Markdown copies.
- `src/search`: search sections and the MiniSearch index.
- `src/llms`: `llms.txt` and `llms-full.txt`.
- `src/mcp`: MCP tools, the data loaders (folder, built site, URL) and the HTTP handler.
- `src/theme`: HTML templates, and loading themes (`themes.ts`). `assets/` holds the CSS, the browser script and Inter.
- `src/server`: the small HTTP server behind `dev` and `serve`.
- `src/cli`: the `plainnib` command.
- `create-plainnib/`: the small package behind `npm create plainnib`, released with plainnib at the same version.
- `themes/`: the sample themes, Mono, Canvas and Night, each an npm package `@plainnib/theme-<name>` with its own version.
- `test/`: `node:test` tests and a sample site. `site/`: the project's own docs.

## Rules

- **No framework.** plainnib works without Next.js or any other framework, for users, contributors and the core alike.
- **Write it ourselves.** Fumadocs and Docusaurus (both MIT) are the references for features. Learn what a feature does from their docs; never copy, translate or port their code. When a design borrows an idea, say so in the pull request and on the [credits page](site/credits.md).
- **Dependencies need a maintainer's yes**, and each is added at its newest stable version that day. Prefer a few lines of our own code to a small package.
- **Browser scripts** in `assets/` are plain JavaScript with JSDoc types, checked by `npm run check`.
- **`main` takes changes only by pull request.** Work on a branch and open a pull request into `main`; GitHub refuses direct pushes, force-pushes and deleting `main`. Merging into `main` deploys the docs to [www.plainnib.com](https://www.plainnib.com) on Vercel, so merge only what is ready. Other branches never deploy (see `vercel.json`).
- **Releases follow [docs/RELEASING.md](docs/RELEASING.md).** The maintainer publishes each one to npm by hand; nothing in the repo publishes.
- **Commit messages start with a type:** `feat:`, `fix:`, `docs:`, `test:`, `refactor:`, `perf:` or `chore:`, then a short summary in the present tense, such as `feat: add search to the MCP server`.
- **Ports:** the dev server starts at 4180 and moves up if that port is taken.
- **The repo is public.** Commit nothing private: no secrets, no `.env` values, no personal details. Maintainers keep private notes, and anything waiting on a maintainer's decision, in `.private/`, which git ignores.
