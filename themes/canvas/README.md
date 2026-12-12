# Canvas, a theme for plainnib

Canvas is one of the sample themes for [plainnib](https://www.plainnib.com), which turns a folder of Markdown into a docs website with a built-in MCP server.

The page is a soft grey, and each page's content sits on a white sheet with round corners. The accent is blue, and text is set in Figtree; code uses the computer's own monospace font. In dark mode the page is near-black and the sheet a little lighter.

The sheet appears in the default layout, the one with a sidebar. With another `frame`, pages keep that layout's shape in Canvas's colours and font.

## Use it

Install it in the project that holds your docs:

```bash
npm i -D @plainnib/theme-canvas
```

Then name it in `plainnib.json`:

```json
{ "theme": "canvas" }
```

plainnib finds `@plainnib/theme-canvas` from the short name. To keep the theme's look but change its accent colour, give `accent` too:

```json
{ "theme": { "name": "canvas", "accent": { "light": "#b45309", "dark": "#fbbf24" } } }
```

To use the computer's own fonts instead of the theme's, which makes pages lighter, add `"fonts": false`.

## What's inside

A theme is data and CSS: it runs no code.

- `theme.json`: the theme's colours for light and dark mode, its fonts, and its stylesheet.
- `theme.css`: the shapes and type that make the look.
- `fonts/`: Latin subsets of each font, as WOFF2, with each font's licence. Pages download a font only when they use it.

The [themes guide](https://www.plainnib.com/guides/themes/) explains every field, and how to make a theme of your own from this one.

## Versions

`theme.json` says which version of the theme format it is written in (`"api": 1`). plainnib 0.2.0 and later read version 1. The theme's own version changes only when the theme does.

## Licence

The theme's own files are under the MIT licence, in `LICENSE`. Its fonts keep their own licences:

- **Figtree** 2.0.3 by Erik Kennedy, under the SIL Open Font License 1.1 (`fonts/figtree-OFL.txt`).
