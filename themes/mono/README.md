# Mono, a theme for plainnib

Mono is one of the sample themes for [plainnib](https://www.plainnib.com), which turns a folder of Markdown into a docs website with a built-in MCP server.

Black and white. Text is set in Geist and code in Geist Mono. Corners are small and square, labels are set in the code font in capitals, links are underlined, and code sits on dark panels in both light and dark mode.

## Use it

Install it in the project that holds your docs:

```bash
npm i -D @plainnib/theme-mono
```

Then name it in `plainnib.json`:

```json
{ "theme": "mono" }
```

plainnib finds `@plainnib/theme-mono` from the short name. To keep the theme's look but change its accent colour, give `accent` too:

```json
{ "theme": { "name": "mono", "accent": { "light": "#92400e", "dark": "#fbbf24" } } }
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

- **Geist** and **Geist Mono** 1.10.0 by Vercel, under the SIL Open Font License 1.1 (`fonts/geist-OFL.txt`).
