# Decision log

Decisions that shape the project, newest last. Each entry says what was decided and why.

## 2026-12-08

- **No framework, ever required.** plainnib works without Next.js or any other framework. Users get a command that turns a Markdown folder into a static site plus an MCP server, hosted anywhere. Add-ons for Next.js, React Router, TanStack Start, Waku, Astro and a Vite plugin are not planned. Why: contributors should be able to clone, install and test without learning a framework, and users should be able to host their docs anywhere.
- **Not planned:** a web editor (content is Markdown in the repo) and an AI chat or assistant.
- **Stack for phase 1** (measured in [docs/PLAN.md](docs/PLAN.md)): Node 26 LTS, TypeScript 7, remark for Markdown (MDX builds on it later), Shiki at build time, MiniSearch with one index shared by the site and the MCP server, the official MCP SDK v2, `yaml` for frontmatter, our own HTML templates and dev server.
- **Folder order files are named `_meta.json`** and support a `"..."` rest marker. The idea comes from Fumadocs' `meta.json`.
- **The npm package compiles to `lib/`**, so that `dist/` stays free for built sites.
- **Credit:** generated sites show "Built with plainnib" in the footer by default; `"credit": false` turns it off.
- **Build output is versioned.** `_plainnib/pages.json` and `_plainnib/search.json` carry `"version": 1`; the MCP server refuses other versions and asks for a rebuild.
- **The MCP HTTP endpoint uses the SDK's `createMcpHandler`**, with no session state, so it answers both the current and the 2025 protocol revisions. Under a sub-path it lives at `<sub-path>/mcp`.
- **Links that start with `/` are read from the content folder's root**, so they keep working when a site moves under a sub-path.
- **`build` only replaces an output folder that is empty or holds an earlier build**, so a wrong `--out` can't delete someone's files.

## 2026-12-09

- **Phase 2a plan approved** ([docs/PLAN-2A.md](docs/PLAN-2A.md)). New dependencies are added only when they are the newest release and well maintained: recent work in their repository, issues being closed, no deprecation and no known security problems.
- **MDX is parsed, never run.** `remark-mdx` reads the syntax; our own templates render the built-in components. `.md` files stay plain Markdown.
- **Markdown copies of MDX pages are written out from the parsed page** with `mdast-util-to-markdown` and `mdast-util-gfm` (already installed through `remark-gfm`), so components become plain Markdown for AI tools and search.
- **A line holding only components is read as those components.** MDX reads `<Tab value="a">Text</Tab>` on one line as inline tags inside a paragraph; we treat it as if the tag were on lines of its own, as Fumadocs pages often write it.
- **`<Accordions>` is `single` unless set**, as in Fumadocs: opening one closes the others.
- **An attribute a component doesn't have is a warning, not an error**, so pages moved from Fumadocs with `className` and the like still build.
- **Tabs are drawn by the build and made to work by the browser script.** The build marks the open tab, so the page doesn't jump when the script runs; without the script, every panel shows under its label.
- **Outside links count as broken only on 404 or 410.** A 403, a 429, a timeout or a refused HEAD says nothing about the page, so those are "couldn't check" and never fail `--strict`.
- **The link checker refuses private addresses when it connects**, not just by looking at the link, so neither a redirect nor a name that points to `127.0.0.1` or a home network gets a request.
- **A site without `url` gets a note, not a warning**, so a site meant only for a local folder still passes `--strict`.
- **"Last updated" comes from one `git log` over the content folder**, not one per page, and the day is in UTC so every machine builds the same page.
- **The "Open in ChatGPT" and "Open in Claude" addresses are kept in one place (`OPEN_IN`)**, because neither app documents a web address for starting a chat with a prompt.
- **The page buttons sit in a row under the title and description**, not beside the title, so long titles keep the full width.
- **The MCP server loads the docs before it answers**, so the search tool's description can list the sections an agent may pass.
- **`init` writes into a new or empty folder only**, but allows a folder that holds just `.git` or `.DS_Store`, so a repository made first still works. The starter lives in `starter/` as real files, with `.gitignore` kept as `_gitignore` because npm leaves `.gitignore` files out of packages.
- **Deploy guides cover any static host, GitHub Pages and Vercel.** GitHub Pages follows GitHub's own starter workflow, with the newest major version of each action on 2026-12-09: checkout v7, setup-node v7, configure-pages v6, upload-pages-artifact v5, deploy-pages v5.
- **On Vercel, `/mcp` reads the built site that ships with the function** (`site: 'dist'`, with `includeFiles` in `vercel.json`), not the site's own address, so a deployment answers from its own files and needs no network call. A local `vercel build` with Vercel CLI 68.9.0 put the files in the function, and the function answered MCP requests on Node 24.
- **The MCP server loads the Markdown pipeline only for a content folder**, so serving a built site or an address starts in about half the time.
- **Markdown on request isn't set up on Vercel.** It would need routing middleware and Vercel's `@vercel/functions` package in each user's project, and agents can use the `.md` addresses.
- **Phase 2a ended without a separate test deploy.** The deploy guides get their first real use when the first real site goes online. The Vercel setup was checked with a local `vercel build` instead.
