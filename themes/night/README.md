# Night, a theme for plainnib

Night is one of the sample themes for [plainnib](https://www.plainnib.com), which turns a folder of Markdown into a docs website with a built-in MCP server.

Made for dark mode, with a light mode to match: a near-black page with a soft lime accent by night, and a warm off-white page with an olive accent by day. Headings are set in Space Grotesk, text in Inter and code in JetBrains Mono. Section headings carry a `#`, and the page's first action button is filled with the accent.

## Use it

Install it in the project that holds your docs:

```bash
npm i -D @plainnib/theme-night
```

Then name it in `plainnib.json`:

```json
{ "theme": "night" }
```

plainnib finds `@plainnib/theme-night` from the short name. To keep the theme's look but change its accent colour, give `accent` too:

```json
{ "theme": { "name": "night", "accent": { "light": "#92400e", "dark": "#fbbf24" } } }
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

- **Space Grotesk** 2.0.0 by Florian Karsten, under the SIL Open Font License 1.1 (`fonts/space-grotesk-OFL.txt`).
- **JetBrains Mono** 2.304 by JetBrains, under the SIL Open Font License 1.1 (`fonts/jetbrains-mono-OFL.txt`).
- **Inter** comes with plainnib, which serves its own copy.
