---
title: Changelog
layout: changelog
---

<!-- Written by plainnib releases from github.com/thepixelme/plainnib. Running it again replaces this file, so change the releases on GitHub instead. -->

## plainnib 0.1.0 (2026-12-11)

plainnib turns a folder of Markdown into a static docs website, with a built-in MCP server so AI agents can list, read and search the docs. This is its first release.

To start a site, run `npm create plainnib@latest docs`. In a project, install it with `npm install -D plainnib`. It needs Node.js 24 or newer. The docs are at <https://www.plainnib.com>.

**Known limits**

- Checked in Chrome only. Safari and Firefox aren't checked yet.
- Runs on Node.js 24 and 26. Bun and Deno aren't checked.
- Checked on macOS, with the tests also run on Linux. Windows isn't checked.
- OpenAPI 3.0 and 3.1 files are read; 3.2 files are refused. AsyncAPI 3 only.
- Very large HTML tables use a lot of memory. The HTML reader takes in a whole file before plainnib can count what's in it, so a 5 MB file holding a table of 550,000 small rows takes about 2.6 GB. Files over 10 MB, and pages of more than 250,000 parts (table cells, paragraphs, runs of text and the like), are left out with a warning.
- The TypeScript features need TypeScript 7.1, which is still a release candidate (7.1.1-rc).
- WebMCP is experimental and off by default.
- Before 1.0, a 0.x.0 release may change commands, settings, the JavaScript API or the MCP tools, and its notes say what changed and what to do. 0.1.x releases only fix and add.
