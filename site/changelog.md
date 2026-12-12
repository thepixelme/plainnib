---
title: Changelog
layout: changelog
---

<!-- Written by plainnib releases from github.com/thepixelme/plainnib. Running it again replaces this file, so change the releases on GitHub instead. -->

## plainnib 0.2.0 (2026-12-12)

Themes: a new default look, three sample themes to choose from, and a way to make and share your own.

#### New

- **Airy, the new default look:** more white space, a green accent, and the Inter font, which the site serves itself.
- **Themes.** `"theme": "mono"` in `plainnib.json` picks a theme. A theme is colours, fonts and CSS in a `theme.json`, and never runs code. The setting takes a short name, any npm package, or a folder such as `"./brand"`. `theme.accent` still works, on top of any theme, and `"fonts": false` turns a theme's fonts off.
- **Three sample themes**, each its own package: `@plainnib/theme-mono`, `@plainnib/theme-canvas` and `@plainnib/theme-night`.
- **`plainnib theme init`** starts a theme of your own in the docs folder.
- The build warns when a theme's colours are hard to read.

See [Themes](https://www.plainnib.com/guides/themes/).

#### Check when you update

0.2.0 is a minor release, so it changes what pages look like:

- **The default accent is now green** (`#047857`, and `#8ccaa6` in dark mode), not blue. To keep the old one: `"theme": {"accent": {"light": "#2350c8", "dark": "#86a8ff"}}`.
- **Your own accent may need to be a little darker.** Airy shows the current page on a light tint of the accent, and the build now checks that text on it is readable (4.5 to 1). An accent that read well in 0.1.0 can fall short there: `plainnib check` warns, and `build --strict` stops. A slightly darker shade fixes it; the warning names the colours and the contrast.
- **Pages load Inter** from `/_plainnib/fonts/`. `"theme": {"fonts": false}` uses the reader's own fonts instead.
- **Your own CSS:** rules that target plainnib's class names may need a look. The variables on `:root`, listed in the Themes guide, are now the stable way to restyle a site.
- **`"theme"` as an object** now refuses keys other than `name`, `accent` and `fonts`.
- **A folder that holds a `theme.json`** is no longer read as pages.
- Preview pictures use the theme's colours, and the dark background is a little darker (`#101412`).

#### Known limits

- Checked in Chrome on macOS; tests also run on Linux. Safari and Firefox are not checked yet.
- On screens 1280 px and wider, the search box sits in the middle of the header; a site with many header links may find it crowded.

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
