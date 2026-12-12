---
title: plainnib
description: Docs from a folder of Markdown, with no framework to learn, hosted anywhere.
layout: home
actions:
  - text: Get started
    href: ./getting-started.md
  - text: See the components
    href: ./guides/components.mdx
---

plainnib turns a folder of Markdown files into a documentation website. Point it at a folder and you get:

- a sidebar built from your folders, with tabs for docs that have separate parts, and a table of contents on every page;
- [components](guides/components.mdx) such as tabs, cards, steps and type tables in `.mdx` pages, and GitHub's notes in any page;
- search that works on any static host, with no server and no account;
- [code blocks](guides/writing-pages.md#code-blocks) highlighted in light and dark, with titles, marked lines, tabs and a copy button, and a layout that works on a phone;
- [API reference pages](guides/api-reference.md) made from an OpenAPI file, with a panel to try each request, and [pages for an MCP server's tools](guides/mcp-tools.mdx);
- [translations](guides/translations.md), with a sidebar, search and files for AI tools in each language, and [page variants](guides/page-variants.md), which make a page once for each framework or other value;
- [text included](guides/including-files.md) in several pages from one file, a [changelog](guides/changelog.md) with an RSS feed, and [edit links and each page's history](guides/github.md) from GitHub and git;
- the Airy look by default, with [themes](guides/themes.md) to install or make with `plainnib theme init`, five [layouts](guides/home-and-look.md#layouts), and your own colours, styles and scripts on top;
- broken links and missing headings reported on every build;
- `llms.txt`, `llms-full.txt` and a Markdown copy of every page, for AI tools, with buttons to copy a page or open it in ChatGPT or Claude;
- an [MCP server](guides/ai-agents.md), so AI agents such as Claude, ChatGPT and Cursor can list, read and search your docs.

There is no framework to learn and nothing to configure. The output is plain HTML, CSS and a little JavaScript, so you can host it anywhere: GitHub Pages, Netlify, Cloudflare Pages, an S3 bucket, or your own server.

## Who it's for

Projects that want docs from a Markdown folder, with no framework to learn, hosted anywhere. If you can write a README, you can write docs with plainnib.

## Try it

```bash
npm create plainnib@latest docs-site
npx plainnib dev docs-site
```

That makes a starter site in a new `docs-site` folder, then previews it at http://localhost:4180 and reloads the page every time you save. [Getting started](getting-started.md) has the full walk-through.

## Open source

plainnib is released under the MIT licence. The code is on [GitHub](https://github.com/thepixelme/plainnib). See [Credits](credits.md) for the projects it learns from and builds on.
