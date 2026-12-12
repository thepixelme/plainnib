---
title: Home page and look
description: A landing page, header links, a banner, a logo, themes and an accent colour, layouts, your own styles and scripts, and link previews with a picture drawn for each page.
---

## A landing page

Add `layout: home` to a page's frontmatter to make it a landing page: a large title, the description, and buttons, in a wide column with no sidebar or table of contents. The header, search and phone menu stay.

```yaml
---
title: My Project
description: Everything you need to use My Project.
layout: home
actions:
  - text: Get started
    href: ./getting-started.md
  - text: GitHub
    href: https://github.com/example/my-project
---
```

The first button is filled with the accent colour. Button links are checked like any other link. This site's [home page](../index.md) uses it.

## Header links

```json
{
  "links": [
    { "text": "Blog", "href": "https://example.com/blog" },
    { "text": "Changelog", "href": "/changelog/" }
  ]
}
```

Links are shown in the header, and in the menu on phones. A path starting with `/` is a page of this site.

## A banner

```json
{
  "banner": { "text": "Version 2 is out.", "href": "/changelog/", "id": "v2" }
}
```

The banner shows above the header on every page. With an `id`, it has a close button, and stays closed for that reader. Change the `id` to show a new message to everyone again.

## Logo

```json
{ "logo": "images/logo.svg" }
```

The logo shows before the site's title and is the browser tab's icon. For a different logo in dark mode, give both:

```json
{ "logo": { "light": "images/logo.svg", "dark": "images/logo-dark.svg" } }
```

## Themes and colours

A theme sets the site's colours, fonts and shapes. The default is Airy, which this site uses; Mono, Canvas and Night come as packages, and `npx plainnib theme init` starts one of your own. [Themes](themes.md) shows each one and explains how to choose, make and share them:

```json
{ "theme": "mono" }
```

### Accent colour

```json
{ "theme": { "accent": { "light": "#0b6bcb", "dark": "#58a6ff" } } }
```

The accent colours links, the current page in the sidebar, focus rings and buttons. A single colour, such as `"accent": "#0b6bcb"`, is used in both modes. With a theme, give its name too, as `{"name": "mono", "accent": …}`: the accent applies after the theme.

The colours are your choice, and plainnib uses them as given. The build adds a note when an accent may be hard to read on the page's background: below 4.5 to 1, the contrast the web's accessibility guidelines suggest for text. A note never stops a build, `--strict` included. A single colour often fails in one of the two modes; `#0b6bcb` is 5.3 to 1 on white, but 3.5 to 1 on Airy's dark background, so give a lighter colour for dark mode. With a theme, the accent is checked against the theme's own backgrounds.

### Light and dark mode

By default a page follows the reader's computer, and the switch in the header offers Light, System and Dark. A reader's choice is remembered from page to page. Two settings change that:

```json
{ "theme": { "mode": "light", "switch": ["light", "dark"] } }
```

- `mode` is where a reader who hasn't chosen starts: `"light"`, `"dark"`, or `"system"`, the default, which follows the computer.
- `switch` lists the modes readers can choose, from `"light"`, `"system"` and `"dark"`, shown in that order. With one mode, there is no switch. Without `mode`, a switch without `"system"` starts on its first mode.

A reader's choice counts only while the switch offers it: one who chose System before the site dropped it starts where `mode` says. The browser's bar on phones takes the colour of the mode the page is in. With a theme, give its name too, as `{"name": "mono", "mode": "light"}`.

## Layouts

The frame around every page, its header, sidebar and table of contents, comes in five layouts. Choose one with `frame`:

```json
{ "frame": "notebook" }
```

| Layout | What it looks like |
|---|---|
| `docs` | The default, as on this site: the header across the top, the sidebar on the left, and the table of contents on the right on wide screens |
| `notebook` | A more compact frame. The header always shows across the top, and the sidebar sits on a tinted panel beside the page |
| `spacious` | A tinted background, with the page on a raised panel with rounded corners, about 760 pixels wide. The table of contents is a box at the top of the page, open to start with, at every width |
| `glass` | The header and the sidebar float over the page as rounded, see-through panels. On phones the site's name stays at the top, and the header's buttons sit at the bottom of the screen |
| `flux` | No header or sidebar on screen: a small panel at the bottom of the screen holds the site's name, search, the language menu, the light and dark switch, and a button that opens the sidebar over the page. It suits small sites that readers move through by search |

A layout changes only the frame. Each page's content, its address, its Markdown copy, search and the [MCP server](ai-agents.md#the-mcp-server) are the same in every one, and so are dark mode, the accent colour, the banner and the language menu. Layouts and [themes](themes.md) combine: every theme works with every layout, the layout giving the frame its shape and the theme its colours and fonts.

In `docs`, the default, the [tabs](sidebar.md#tabs) are in the header, written out on the left by the site's name, the current one marked, and the sidebar shows the current tab's pages. With `{"name": "docs", "tabs": "sidebar"}` they stay in the sidebar, under a switcher, as in the other layouts.

With `notebook`, the tabs can move into a second row of the header, the current one underlined. The sidebar then drops its switcher and its links to them, and shows the current tab's pages:

```json
{ "frame": { "name": "notebook", "tabs": "header" } }
```

On phones the tabs in the header are hidden, and the tabs are at the top of the menu. `"tabs": "header"` works with `docs` and `notebook` only; with another layout, it stops the build.

Every layout works without JavaScript. On phones, where the menu needs JavaScript, the sidebar follows the page instead, as in `docs`. In `flux`, the panel's button opens the sidebar with the browser's own popovers, which need no script; a browser without them shows the sidebar after the page, and hides the button.

Each layout is a stylesheet of its own, which pages link after plainnib's, at `/_plainnib/frames/notebook.css` and so on; `docs` needs none. The page's `<html>` element names the layout, as `data-frame="notebook"`, so [your own styles](#your-own-styles-and-scripts) can change one layout and not the others:

```css
[data-frame="notebook"] { --sidebar-w: 300px; }
```

## Your own styles and scripts

```json
{ "styles": ["theme/site.css"], "scripts": ["theme/site.js"] }
```

For changes of your own on top of the theme, name CSS files in the content folder. Every page links them after plainnib's own stylesheet, the layout's and the theme's, in the order given, so your rules win where both set the same thing. plainnib's colours and sizes are CSS variables on `:root`, such as `--content-max` for the width of the page's text, so a few lines change them; [Themes](themes.md#the-variables) lists them all:

```css
:root { --content-max: 52rem; }
```

Scripts are loaded on every page as JavaScript modules, after plainnib's own, for behaviour of your own, such as a custom element a page uses. There's no build step for them: a site written in TypeScript, or one that needs a bundler, runs its own before `plainnib build`.

Each file must be in the content folder, written relative to it; a name that isn't there stops the build. The files are copied into the site like any other file.

## Breadcrumbs and dates

Pages inside folders show the folders above them over the title, each linking to its folder's page when it has one.

With `"lastUpdated": true` in the settings, each page ends with the day it was last committed to git, such as "Last updated 8 December 2026". See [Settings](../reference/settings.md) for how the dates are read. [GitHub and page history](github.md) adds edit links and each page's history.

## Link previews

When a link to a page is shared in a chat app or on a social site, it is shown with the page's title, description and a picture. These come from tags in the page's head, which plainnib writes for every page but the 404 page: [Open Graph](https://ogp.me) tags, and Twitter's.

Give the site a picture in the settings, and a page its own in its frontmatter:

```json
{ "url": "https://docs.example.com/", "image": "images/preview.png" }
```

```yaml
---
title: Install
image: ./install-preview.png
---
```

- The site's `image` is a file in the content folder, written relative to it, or a full `https://` address.
- A page's `image` is a file written relative to the page, or from the content folder's top when it starts with `/`, or a full `https://` address. A page without one uses the site's.
- A file that isn't there is a warning, and the page uses the site's picture. Any other kind of address, such as `http://` or `data:`, stops the build.
- API reference pages use the site's picture, or [one drawn for them](#pictures-drawn-for-each-page).

The page's address, the site's name and the picture need full addresses, so they are only written when `url` is set. Without it, pages get their title and description tags only. A page with a picture is shown as a large card, and one without as a small one. The description is the page's, or else the site's.

## Pictures drawn for each page

With `socialImages`, the build draws a picture for each page that has no `image` of its own, so a link to any page is shared as a large card showing that page's title.

```json title="plainnib.json"
{ "url": "https://docs.example.com/", "socialImages": true }
```

The pictures are drawn by [Takumi](https://takumi.kane.tw/docs/), version 2, which you install in your project, the folder with the `package.json` that holds the content folder:

```bash
npm i -D takumi-js@^2.22.1
```

plainnib doesn't install Takumi itself, so sites without these pictures download nothing for it. Without Takumi, or with a version older than 2.22.0 or newer than 2.x, `build` stops and says what to run, and where. `dev` and the MCP server don't need Takumi, and `check` uses it only when it is installed, to warn about characters no font draws. See [Optional packages](../reference/settings.md#optional-packages).

The pictures need `url`, as the other preview tags do. Without it, the build warns and draws none.

### What a picture shows

Each picture is a PNG of 1200 × 630 pixels, the size chat apps and social sites show largest. On the theme's light page colour, white for Airy, it has a band of the accent colour along the top. Below the band are the logo and the site's title, in the accent colour, and at the foot, the page's title in large bold letters in the theme's text colour, with its description below in its muted colour.

- A long title is drawn smaller, and a title too long for three lines ends in "…". So does a description too long for two.
- A page without a description shows the site's.
- On a page whose title is the site's, as the home page's often is, the title is shown once.
- A page made for each value of a [`[name]` folder](page-variants.md) names its value: "Install (Astro)".
- The pictures are light, so they use the theme's light colours, the light accent colour and the light logo.

### Where they go

Each picture is at `/_plainnib/og/`, then the page's address, then `.png`:

| Page | Picture |
|---|---|
| `/` | `/_plainnib/og/index.png` |
| `/guides/` | `/_plainnib/og/guides.png` |
| `/guides/setup/` | `/_plainnib/og/guides/setup.png` |
| `/vi/guides/setup/` | `/_plainnib/og/vi/guides/setup.png` |

- Each translation, each page made for a value, and each API reference page has its own picture. A page not translated yet uses its original's.
- The page's tags point at its picture, with its size and a text for those who can't see it: the page's title, then `|` and the site's title, such as "Set up | My Project".
- A page with an `image` of its own keeps it, and none is drawn for it.
- The site's `image` is used only where no picture is drawn: in `dev`, and on a page whose own `image` file is missing.

### Fonts for other scripts

Takumi's own font draws Latin letters, but not other scripts, such as Japanese, nor some of the accented letters Vietnamese uses. Name a font file that has them:

```json title="plainnib.json"
{ "socialImages": { "font": "fonts/NotoSansJP.ttf" } }
```

Or several, which are tried in order, then Takumi's own:

```json
{ "socialImages": { "font": ["fonts/NotoSans.ttf", "fonts/NotoSansJP.ttf"] } }
```

- Paths are written relative to the content folder, and the files must be inside it. A path that leaves it, starts with `/`, goes through `node_modules` or a name starting with `.`, or is a web address stops the build, and so does a file that isn't there or that Takumi can't read as a font.
- A font file can be up to 64 MB.
- The font files are for drawing the pictures only. They aren't copied into the site, since a font's licence may not allow serving it.

A character that no font has is drawn as a box. The build warns once for each page that has some, and once for the site's title, naming up to 12 of them:

```text
warning: guides/setup.vi.md: the preview picture of /vi/guides/setup/ has characters that no font draws, so they show as boxes: "ướẫđặửứụếốổả" and 2 more. Add a font file that has them to "socialImages" in plainnib.json, such as {"font": "fonts/NotoSans.ttf"}.
```

### The logo

The pictures show the site's `logo`, the light one when there are two, if it is a file in the content folder.

- PNG, JPEG, WebP, GIF and SVG files can be drawn. A logo in another format, such as AVIF, is left out of the pictures, with a note.
- A logo at a web address is left out, with a note, since the build fetches nothing.
- A logo larger than 8 MB is left out, with a note, and one that isn't a file in the content folder with a warning.

### Only when building

`plainnib build` draws the pictures while it writes the site, a few at a time. They add about 0.4 seconds for 1,000 pages on a fast Mac. `plainnib dev` draws none, so its reloads stay fast, and its pages use the site's `image` or their own.
