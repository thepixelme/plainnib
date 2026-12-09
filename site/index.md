---
title: Introduction
description: Docs from a folder of Markdown, with no framework to learn, hosted anywhere.
---

plainnib turns a folder of Markdown files into a documentation website. Point it at a folder and you get:

- a sidebar built from your folders, and a table of contents on every page;
- search that works on any static host, with no server and no account;
- code highlighting in light and dark, and a layout that works on a phone;
- `llms.txt`, `llms-full.txt` and a Markdown copy of every page, for AI tools;
- an [MCP server](guides/ai-agents.md), so AI agents such as Claude, ChatGPT and Cursor can list, read and search your docs.

There is no framework to learn and nothing to configure. The output is plain HTML, CSS and a little JavaScript, so you can host it anywhere: GitHub Pages, Netlify, Cloudflare Pages, an S3 bucket, or your own server.

## Who it's for

Projects that want docs from a Markdown folder, with no framework to learn, hosted anywhere. If you can write a README, you can write docs with plainnib.

## Try it

```bash
npx plainnib dev docs
```

That previews the `docs` folder at http://localhost:4180 and reloads the page every time you save. [Getting started](getting-started.md) has the full walk-through.

## Open source

plainnib is released under the MIT licence. The code is on [GitHub](https://github.com/thepixelme/plainnib). See [Credits](credits.md) for the projects it learns from and builds on.
