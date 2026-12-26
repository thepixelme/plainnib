---
title: Changelog
layout: changelog
---

<!-- Written by plainnib releases from github.com/thepixelme/plainnib. Running it again replaces this file, so change the releases on GitHub instead. -->

## plainnib 0.3.1 (2026-12-26)

Agents connected to your docs' MCP server no longer hold a connection open while they do nothing, and the default look's dark mode is plain grey.

#### Fixed

- **An idle agent no longer keeps a connection open.** The MCP server told agents that its list of tools might change, so some, Claude Code among them, held a connection open for the whole session to hear of it, though the list never changes. On a host that runs the server as a function, such as Vercel, each one ran until the host cut it off, and used up the plan's allowance. The server now says the list doesn't change, so Claude Code opens no such connection, and an agent that asks anyway is answered and let go at once. The tools answer as before.
- **The docs start a site in a `docs-site` folder, not `docs`**, which in an existing project often holds its own internal notes. The README, the guides and three messages now say so. Any folder name still works.
- **Airy's dark mode is now plain grey, not faintly green**, so it suits any accent. The page, text, borders and code blocks are as light or dark as before, and the green accent and light mode are the same. Sites that use Mono, Canvas or Night look as they did, and so does a theme with its own dark colours, such as one you already made with `theme init`. A dark-mode grey that a theme leaves out comes from Airy, so it is now plain too.

#### Update

Update plainnib, then build and deploy your site again: `npm install -D plainnib@0.3.1`. There is nothing to change in `plainnib.json`. If you host the MCP server, at `/mcp` or anywhere else, there is nothing to change in your endpoint's file either, and the people who connect to it have nothing to do. `npm create plainnib@latest` uses 0.3.1. The sample themes are unchanged, still at 0.1.0.

If your own code adds or removes tools on a connected server from `createDocsMcpServer`, see [Where the docs come from](https://www.plainnib.com/reference/api/#where-the-docs-come-from) for the line that tells agents to listen for changes.

## plainnib 0.3.0 (2026-12-12)

Sections written out in the header, a choice of light and dark mode, and docs checked against the code.

#### New

- **Sections are written out in the header.** In the default layout, a site's tabs (top-level folders with `"root": true`) are now links on the left of the header, by the site's name, above the sidebar they change. The current one is marked, and the sidebar shows only its pages. On phones the tabs are at the top of the menu. See [Tabs](https://www.plainnib.com/guides/sidebar/#tabs).
- **`theme.mode` and `theme.switch`** choose where a reader who hasn't chosen starts (light, dark, or the computer's setting, the default) and which modes the header's switch offers, such as `{"theme": {"mode": "light", "switch": ["light", "dark"]}}`. See [Light and dark mode](https://www.plainnib.com/guides/home-and-look/#light-and-dark-mode).
- **A page on the JavaScript API**, for building a site and serving its MCP server and search from your own code. See [JavaScript API](https://www.plainnib.com/reference/api/).

#### Fixed

- A colour note no longer says a contrast is "4.5 to 1, below the 4.5 to 1": the ratio it shows now rounds down.
- The docs were checked against the code, page by page, and corrected where they had fallen behind, among them the folders `serve` and `search upload` read by default, the files the Vercel setup includes, AsyncAPI 3, and the limits on schemas and GraphQL. The README now covers every feature, themes and the ways to make a site yours included.

#### Check when you update

0.3.0 is a minor release, so it changes what pages look like:

- **On a site with tabs, in the default layout, the tabs move from the sidebar to the header.** Sites without tabs, and the other layouts, are unchanged. To keep the tabs in the sidebar, under a switcher: `"frame": {"name": "docs", "tabs": "sidebar"}`.
- **The header is then in three parts:** the name and the tabs, the search box, and the site's links. Below 1100 px wide the search box shows only its icon.
- **Your own CSS:** with the tabs in the header, the name and the tabs are in a new `.topbar-start`, the tabs are `.nav-sections`, and pages carry `data-frame-tabs="header"`.
- **Translated sites with tabs** are asked for `sections.label` in each language: the name screen readers hear for the tabs. Until it is given, the build warns, and it is read in English.
- `"frame.tabs": "header"` now works with `docs` as well as `notebook`.

Update both packages: `npm install -D plainnib@0.3.0`; `npm create plainnib@latest` uses 0.3.0. The sample themes are unchanged, still at 0.1.0.

#### Known limits

- Checked in Chrome on macOS; tests also run on Linux. Safari and Firefox are not checked yet.
- The header doesn't wrap: many tabs, or long tab titles, can crowd it on small laptops, where the search box gives way first.

## plainnib 0.2.1 (2026-12-12)

Your colours are your choice: plainnib no longer stops a build over them.

#### Fixed

- **Hard-to-read colours are notes, not warnings.** In 0.2.0, an accent set with `theme.accent` that fell below 4.5 to 1 on Airy's sidebar highlight stopped `build --strict`, even when it read well in 0.1.0. Now the contrast checks, on `theme.accent` and on a theme's colours, print a `note:` and never stop a build. `--strict` still fails on every warning, broken links included.
- **A theme's stylesheet that loads from another site gets a note, not a warning**, for the same reason: it is the theme's choice, so it no longer stops `build --strict`.
- **A tab's description wraps** in the sidebar's section box instead of being cut off with "…".

#### Update

Nothing to change in `plainnib.json`. Update both packages: `npm install -D plainnib@0.2.1`; `npm create plainnib@latest` uses 0.2.1. The sample themes are unchanged, still at 0.1.0.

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
- **Your own accent may need to be a little darker.** Airy shows the current page on a light tint of the accent, and the build now checks that text on it is readable (4.5 to 1). An accent that read well in 0.1.0 can fall short there: `plainnib check` warns, and `build --strict` stops. A slightly darker shade fixes it; the warning names the colours and the contrast. **0.2.1 makes this a note that never stops a build.**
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
