---
title: Themes
description: Choose a ready-made look, make one of your own with plainnib theme init, or share one on npm. A theme is colours, fonts and CSS, and never code.
---

A theme sets a site's colours, fonts and shapes. plainnib's own is Airy, which this site uses. Three more come as packages: Mono, Canvas and Night. A theme of your own can be a folder in your docs or a package on npm.

A theme is data and CSS. It runs no code, so installing one is as safe as adding a stylesheet. Every theme works with every [layout](home-and-look.md#layouts), in light and dark mode.

## Choosing a theme

| Theme | What it looks like | Fonts |
|---|---|---|
| Airy | The default: white space, a green accent, pill-shaped buttons and the search box in the middle of the header | Inter |
| Mono | Black and white, with small square corners, labels in capitals and code on dark panels in both modes | Geist and Geist Mono |
| Canvas | A white sheet on a soft grey page, with round corners and a blue accent | Figtree, with code in the computer's own monospace font |
| Night | Made for dark mode, with a soft lime accent, and a warm off-white light mode with an olive one. Section headings carry a `#` | Space Grotesk for headings, Inter for text, JetBrains Mono for code |

![Airy, plainnib's default theme, in light mode](../images/themes/airy.jpg)

![Mono, in light mode, with code on a dark panel](../images/themes/mono.jpg)

![Canvas, in light mode: the page sits on a white sheet](../images/themes/canvas.jpg)

![Night, in dark mode, with a lime accent and Space Grotesk headings](../images/themes/night.jpg)

Airy needs nothing installed. For another sample, install its package in the project that holds your docs, then name it in `plainnib.json`:

```bash
npm i -D @plainnib/theme-mono
```

```json
{ "theme": "mono" }
```

A short name such as `"mono"` is looked for as `@plainnib/theme-mono` first, then as `plainnib-theme-mono`, so a theme anyone publishes under that second name works the same way, and last as the package `mono` itself. Any other package is named in full, as `"@acme/docs-theme"`. When the package isn't installed, the build stops and prints the command that installs it.

### Changing the accent

`theme.accent` works with every theme, and applies after it, so a theme's look keeps your brand's colour:

```json
{ "theme": { "name": "mono", "accent": { "light": "#b45309", "dark": "#fbbf24" } } }
```

`{"accent": …}` without a name is Airy with that accent. The build adds a note when an accent may be hard to read on the theme's page; see [Accent colour](home-and-look.md#accent-colour).

### Without the theme's fonts

```json
{ "theme": { "name": "night", "fonts": false } }
```

Pages then use the fonts of the reader's computer, and the site serves none of the fonts `theme.json` names. A font that the theme's own CSS loads, with an `@font-face` of its own, is still served, so that CSS finds it. Each theme's fonts are small, Latin-only files of 20 to 90 KB, and a page downloads only those it uses; the text font is asked for as the page starts to load. `"fonts": false` is for sites that want no web fonts at all, or whose pages are in a script the fonts don't cover, such as Japanese.

## Making your own

```bash
npx plainnib theme init brand
```

This writes a `brand/` folder into the content folder, and names it in `plainnib.json` as `"theme": "./brand"`:

- `theme.json` holds each of Airy's colours for light and dark mode, and its fonts, ready to change;
- `theme.css` lists every variable a theme can change, with what it colours;
- `README.md` says what the folder is.

Run `npx plainnib dev`, change a colour in `theme.json` and save: the preview reloads. A folder that holds a `theme.json` is never read as pages, so the theme's README and CSS stay out of the docs.

`theme init` refuses a folder that is already there, and a folder with no `plainnib.json`, which may not be the docs at all. If `plainnib.json` already names a theme, it changes nothing there and prints the line to use. The name is optional, and `brand` is the default; give the content folder after it when you run the command from somewhere else, as `npx plainnib theme init brand docs`.

A theme can also be any folder outside the content folder, named by its path from it: `"theme": "../themes/brand"`. A theme's path always starts with `./` or `../`. `dev` watches only the content folder, so after changing a theme kept elsewhere, restart it.

## theme.json

```json
{
  "api": 1,
  "name": "Brand",
  "colours": {
    "light": { "accent": "#9a3412", "bg": "#fffdf8" },
    "dark": { "accent": "#fdba74", "bg": "#14110d" }
  },
  "fonts": {
    "text": { "family": "Brand Sans", "file": "fonts/brand-sans.woff2", "italic": "fonts/brand-sans-italic.woff2", "weight": "100 900" },
    "heading": "system",
    "code": "system"
  },
  "styles": ["theme.css"]
}
```

| Field | What it holds |
|---|---|
| `api` | Required: the version of the theme format, `1`. A theme written for a newer plainnib stops the build with a message saying to update plainnib |
| `name` | The theme's name. The page's `<html>` element names the theme with it, as `data-theme-name="brand"`. Without it, the folder's or package's name is used |
| `colours` | Colours for `light` and `dark` mode, each written `#rgb`, `#rrggbb`, or `#rrggbbaa` with an opacity. A colour given for one mode must be given for the other. Colours left out are Airy's. The names are the colour variables below, without `--`: `bg`, `bg-soft`, `fg`, `muted`, `border`, `accent`, `accent-soft`, `on-accent`, `code-bg` and `shadow` |
| `fonts` | The font for `text`, `heading` and `code`. Each is `"system"`, the computer's own; `"inter"`, the copy of Inter that comes with plainnib; or a font in the theme's folder: `family`, `file`, an optional `italic` file, and the `weight` its files hold, such as `"400"`, or `"100 900"` for a variable font. Files are WOFF2, WOFF, TTF or OTF. Text left out is Inter, headings follow the text, and code is the computer's own |
| `styles` | CSS files in the theme's folder, linked from every page in this order |

`description` and `$schema` are allowed too. Any other field is a warning, and so is a colour name that isn't in the list above.

Every path is relative to the theme's folder, and stays inside it, through no name starting with `.` and no link that leads out of it. The build copies only what `theme.json` names into the site, at `/_plainnib/theme/`: the stylesheets, the fonts and the licence files beside them, such as `OFL.txt`, and the files that the stylesheets' `url()`s and `@import`s name in the folder. Stylesheets they import are read the same way. Nothing else in the folder is served, and a `url()` whose `..` leads out of the folder is a warning.

The build adds a note when a theme's colours may be hard to read, below 4.5 to 1: its text, its muted text and its accent on its page, the accent on the soft colour behind the sidebar's current page, and text on buttons filled with the accent. The colours are the theme's choice, so a note never stops a build, `--strict` included. A stylesheet that loads something from another site, with `@import` or a `url()` to another address, is a warning, since every reader's browser would then ask that site for it.

## The variables

The variables on `:root` are what a theme changes, in `theme.json` for the colours or in its CSS for the rest. They are the public part of plainnib's look: before 1.0, a variable is renamed or removed only in a minor release, such as 0.3. The class names in plainnib's HTML may change in any release.

| Variable | What it sets |
|---|---|
| `--bg` | The page |
| `--bg-soft` | Soft backgrounds: the search box, a link under the pointer |
| `--fg` | Headings and text |
| `--muted` | Quieter text: the lead, the sidebar, dates |
| `--border` | Lines and outlines |
| `--accent` | Links, the current page in the sidebar, filled buttons |
| `--accent-soft` | The background behind the sidebar's current page, and other marks. Made from the accent unless the theme gives it |
| `--on-accent` | Text on buttons filled with the accent. The page's colour unless the theme gives it |
| `--code-bg` | Code blocks |
| `--shadow` | The shadow of menus and dialogs |
| `--font` | Text |
| `--font-heading` | Headings |
| `--mono` | Code |
| `--radius-sm`, `--radius`, `--radius-lg` | Corners: of small marks such as keys; of buttons and the sidebar's links; of panels such as code blocks, callouts and cards |
| `--header-h` | The header's height |
| `--sidebar-w` | The sidebar's width |
| `--toc-w` | The width of the list of headings beside the page |
| `--content-max` | The width of the page's text |

Pages load CSS in this order, and each step can change what came before it:

1. plainnib's own stylesheet;
2. the layout's, for a `frame` other than `docs`;
3. the theme's colours and fonts, which the build writes into each page;
4. the theme's `styles`;
5. `theme.accent`;
6. the site's own [`styles`](home-and-look.md#your-own-styles-and-scripts).

`<html>` carries `data-theme-name` for a theme other than Airy, `data-frame` for a layout other than `docs`, and `data-theme="light"` or `"dark"` once a reader picks a mode. A theme's CSS can change one layout, as `[data-frame="glass"] .sidebar { … }`, and a site's CSS can change one theme.

## Sharing a theme

A theme folder becomes a package with a `package.json` beside its `theme.json`:

```json
{
  "name": "plainnib-theme-sepia",
  "version": "1.0.0",
  "description": "Sepia, a theme for plainnib docs sites.",
  "keywords": ["plainnib-theme"],
  "license": "MIT",
  "files": ["theme.json", "theme.css", "fonts"]
}
```

Name it `plainnib-theme-<name>`, so sites can use the short name `"sepia"`, or give it a scope of your own, as `@acme/plainnib-theme`. The `plainnib-theme` keyword lets people find it on npm. Then run `npm publish`; a scoped package also needs `--access public` the first time. A package with an `exports` field needs nothing more: plainnib reads `theme.json` from the package's folder.

Ship each font's licence beside it. The three sample themes, in the [plainnib repository](https://github.com/thepixelme/plainnib/tree/main/themes), are small packages of this kind to start from.

## What a theme can't do

- **Run code.** A theme has no scripts, and plainnib copies none from it. A site's own [`scripts`](home-and-look.md#your-own-styles-and-scripts) are the place for those.
- **Change the HTML.** Pages have the same markup in every theme. A theme restyles what is there, through the variables and CSS.
- **Load from other sites.** Fonts and images come from the theme's folder and are served with the site. A stylesheet that asks another site for something gets a warning.
- **Change settings.** The layout, logo, links and every other setting stay in `plainnib.json`.
