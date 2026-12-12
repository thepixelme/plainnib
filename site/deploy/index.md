---
title: Deploying
description: Put the built site on any static host, and what AI agents get there.
---

`plainnib build` writes a folder of plain files: HTML, CSS, a little JavaScript, the search index and the Markdown copies. Any host that serves files can put it online. This page covers any host. [GitHub Pages](github-pages.md) and [Vercel](vercel.md) have step-by-step guides.

## On any static host

1. Set `url` in `plainnib.json` to the address the site will have, such as `https://docs.example.com/`. If the site lives under a sub-path, such as `https://example.com/docs/`, include it, and plainnib makes every link work under it.
2. Install plainnib in the project, if it isn't there yet, and commit `package.json` and the lock file:

   ```bash
   npm install -D plainnib
   ```

   The lock file keeps plainnib's version, so a host that builds the site uses that version rather than the newest one that day.
3. Build the site:

   ```bash
   npx plainnib build docs-site --strict
   ```

   `--strict` stops on a broken link instead of publishing it.
4. Upload the `dist` folder, or point the host at it. Hosts that build the site for you ask for a build command and an output folder: use the command above, and `dist`.

To look at the built site before uploading it, run `npx plainnib serve`. It serves `dist` the way a static host would, at http://localhost:4180.

If you turned on [`lastUpdated`](../reference/settings.md#dates-from-git) or [`pageHistory`](../guides/github.md#page-history), build from a full copy of the git history. A build service that fetches only the latest commits gets the dates and history wrong, and plainnib warns when it sees this.

## What the host must do

Most hosts do all of this with no setup:

- Serve `index.html` for a folder's address. The page `/guides/setup/` is the file `guides/setup/index.html`.
- Serve `404.html` for an address that doesn't exist.
- Serve folders whose names start with `_`. plainnib's stylesheet, scripts, fonts, theme files and search index are in `_plainnib/`. The build writes a `.nojekyll` file, so GitHub Pages serves it too.
- Serve `.md` and `.txt` files as UTF-8 text.
- On a site with [diagrams](../guides/diagrams.md#the-files-the-site-serves), serve `.mjs` files as JavaScript, with a type such as `text/javascript`.

A [search endpoint](../guides/search.md#a-search-endpoint) needs a host that runs functions, such as [Vercel](vercel.md#add-the-search-endpoint). On a static host, a site built with it still searches: the browser finds no endpoint, and downloads the index instead.

## What AI agents get

On every host, agents can read `llms.txt`, `llms-full.txt` and the Markdown copy of each page. See [AI agents](../guides/ai-agents.md).

A static host only serves files, so it has no `/mcp` endpoint. Agents run the MCP server on their own computer and give it the site's address:

```bash
claude mcp add my-docs -- npx -y plainnib mcp https://docs.example.com
```

A host that runs functions can serve `/mcp` itself, so an agent needs only the address. [Vercel](vercel.md) shows how.

`plainnib serve` also answers a page's own address with its Markdown copy when a request asks for Markdown first. Static hosts can't do this, so agents use the `.md` address instead.
