# plainnib: plan for themes

Status: approved 2026-12-11, with Inter's italic added, each theme on its own version, and the font downloads agreed. The `plainnib` organisation on npm belongs to the maintainer. Answered the same day, before this plan was written:

- Airy, in green, becomes the default look.
- Mono, Canvas and Night are sample themes that a site's owner can choose. Readers can't switch themes.
- Each sample is an npm package of its own, named `@plainnib/theme-mono` and so on.
- Airy uses the Inter font.
- Night gets a light version, so the light/dark switch keeps working.
- A `plainnib theme init` command writes a starter theme.
- Canvas changes from teal to blue.

Done: built, reviewed and merged on 2026-12-12, and released in plainnib 0.2.0 with the sample themes at 0.1.0. In 0.2.1 the colour checks became notes that never stop a build.

The four looks were drawn on the design canvas made for the facelift. This plan turns them into a theme system. Anyone can make a theme, as a folder in their docs or as an npm package. A theme is data and CSS, and never code. The rules don't change: there is no framework, every line is our own, and the output is plain static files.

## In short

| What | Now | After |
|---|---|---|
| Default look | System fonts, blue accent `#2350c8` | Airy: Inter, green accent `#047857`, more space around everything |
| Choosing a look | `theme.accent` and the site's own `styles` | `"theme": "mono"`, a folder of your own, or any theme package, plus `theme.accent` and `styles` as before |
| Ready-made themes | None | Mono, Canvas and Night, each in its own npm package |
| Making a theme | Write CSS against variables that aren't listed anywhere | `plainnib theme init`, a `theme.json` of colours and fonts, and a documented list of variables |
| Layouts (`frame`) | Five | The same five; every theme works with every layout |

## The default look: Airy in green

Airy is the mock-up as approved, with green in place of purple:

- a header with the search box in the middle;
- the current page in the sidebar as a pill tinted with the accent;
- text no wider than 45rem, with a 44 px page title;
- code blocks with rounded corners on a very light grey;
- a table of contents marked with a 2 px accent bar.

Dark mode wasn't mocked up. It is drawn first, with the other designs that haven't been seen yet (see [Before building](#before-building-the-designs-not-yet-seen)).

| Colour | Light | Contrast | Dark | Contrast |
|---|---|---|---|---|
| Accent | `#047857` | 5.5 to 1 on white, 4.8 on the sidebar's pill | `#8ccaa6` | 9.8 to 1 on `#131313`, 7.5 on the pill |
| Muted text | `#5b6472` | 6.0 to 1 | `#a8a8a8` | 7.8 to 1 |

Dark modes follow Wise, found on Mobbin: the accent is a soft, less saturated green, so it belongs to the page instead of glowing on it. Airy's dark page and greys are plain, with no tint, so they suit any accent a site sets. Until 0.3.1 they leaned slightly toward green, as Night's still do, to match its lime accent. The first, brighter greens (`#34d399` for Airy, `#b8f15a` for Night, on blue-black pages) glared. Every pair in this plan passes 4.5 to 1, the web's accessibility minimum for text. A test checks each theme's pairs, so a theme can't fall below it later.

**Inter.** Inter is released under the SIL Open Font License 1.1. Its latest release is 4.1, from 2024-11.

- **What ships:** Latin subsets of Inter's variable font, roman and italic. A browser's own slant of the roman isn't sharp, so italics get the real italic.
- **Where it goes:** the font goes in plainnib's package and is copied into each built site as `_plainnib/fonts/inter.woff2`, with the licence's text beside it. This is the rule built sites already follow for MiniSearch and Temml.
- **Size:** 77 KB for the roman and 84 KB for the italic, measured 2026-12-11; both keep Inter's weight and optical-size axes. Pages preload the roman, which every page uses, and show text in a system font until it arrives (`font-display: swap`). The italic downloads only on pages that have italic text.
- **Other scripts:** letters the subset lacks, such as Japanese or Vietnamese accents, are drawn in the reader's system font, letter by letter. Translated sites keep working.
- **Opting out:** `"theme": {"fonts": false}` uses the computer's own fonts and copies no font files, for owners who want no download.

Code stays in the computer's own code font (SF Mono, Menlo, Consolas), so nothing more is downloaded.

**What owners see.** Sites look different after the update, and so do their preview pictures, whose accent changes from blue to green. The release notes say how to keep the old accent: `"theme": {"accent": {"light": "#2350c8", "dark": "#86a8ff"}}`.

## What a theme is

A theme is a folder that holds:

- a `theme.json`;
- optionally, CSS files;
- font files, with their licences.

It never holds scripts. plainnib reads the JSON and copies the files; nothing in a theme runs.

```json
{
  "api": 1,
  "name": "Mono",
  "colours": {
    "light": { "bg": "#ffffff", "fg": "#0a0a0a", "muted": "#737373", "border": "#ebebeb", "accent": "#0a0a0a" },
    "dark":  { "bg": "#0a0a0a", "fg": "#ededed", "muted": "#a1a1a1", "border": "#262626", "accent": "#ededed" }
  },
  "fonts": {
    "text": { "family": "Geist", "file": "fonts/geist.woff2", "weight": "100 900" },
    "code": { "family": "Geist Mono", "file": "fonts/geist-mono.woff2", "weight": "100 900" }
  },
  "styles": ["theme.css"]
}
```

| Field | What it does |
|---|---|
| `api` | The version of the theme format: 1 for now. plainnib refuses a theme with a number it doesn't know, and says which plainnib reads it. This is how `pages.json` and `search.json` are versioned already. |
| `name` | Shown in messages. |
| `colours` | The colour of each part, for light and dark. plainnib writes the CSS variables from these, so a theme can be only a `theme.json`. Colours left out keep Airy's. |
| `fonts` | Text, heading and code fonts: a font file in the folder, or `"system"`. The text font is preloaded. |
| `styles` | CSS files for anything colours and fonts can't say, such as Canvas's white sheet on a tinted page. They are linked after plainnib's own CSS and the layout's. |

Colours are written in `theme.json`, not only in CSS, because the build needs them too:

- the accent contrast warning compares `theme.accent` with the theme's own backgrounds, not Airy's;
- preview pictures are drawn in the theme's light colours;
- `theme-color` tells phones what colour to make the browser bar.

**Paths and safety.** The files are checked as the `styles` setting's files are: a path that leaves the theme's folder, or starts with `.`, stops the build. A theme's CSS is served as written. The build warns when it loads anything from another site (`@import`, or `url(https://…)`), because readers' browsers would then ask that site for it.

## Choosing a theme

```json
{ "theme": "mono" }
```

`theme` takes one of two forms:

- a name, as above;
- an object that also holds the accent and the font switch: `{"name": "mono", "accent": "#0a0a0a", "fonts": false}`.

Today's `{"accent": …}` keeps working, and means Airy with that accent.

| Written as | Means |
|---|---|
| `"airy"` or nothing | The built-in default |
| `"mono"` | The package `@plainnib/theme-mono`, else `plainnib-theme-mono` |
| `"@acme/docs-theme"` or `"plainnib-theme-acme"` | That npm package, found the way Node finds packages from the content folder |
| `"./brand"` | A folder in the content folder. Its files aren't pages or files of the site: the content walk leaves the folder out, as it leaves out `versions/` |

**Short names.** Trying the scoped name first, then `plainnib-theme-<name>`, is borrowed from Docusaurus' short names for themes and plugins. When a package is missing, the build stops and prints the install command, `npm install -D @plainnib/theme-mono`, as it does for the optional packages.

**Package files.** A theme package needs `theme.json` at its top. If the package has an `exports` field, it must also export `./theme.json`. The guide shows this.

**Local folders.** `dev` reloads when a theme folder in the content folder changes. It already watches the whole content folder.

## What a theme can change, and what stays put

**Variables are the public promise.** These are written on `:root` and listed in the new themes guide:

- **colours:** `--bg`, `--bg-soft`, `--fg`, `--muted`, `--border`, `--accent`, `--accent-soft`, `--on-accent` (text on accent buttons), `--code-bg`, `--shadow`;
- **fonts:** `--font`, `--font-heading`, `--mono`;
- **shapes and sizes:** `--radius`, `--radius-lg`, `--header-h`, `--sidebar-w`, `--toc-w`, `--content-max`.

Renaming or removing one is a change to the public surface, so before 1.0 it waits for a minor release (0.2 → 0.3). Class names aren't promised before 1.0. The sample themes live in the repo, so they are fixed in the same pull request when a class changes.

**Hard-coded values move into variables.** Today there are about 86 lines of fixed colours and sizes in `style.css`, 17 in `try-it.css`, and 4 colours in the layouts' stylesheets.

**Every theme works with every layout.** `<html>` gets `data-theme-name="mono"` next to `data-frame`, so a theme's CSS can adjust one layout, and a site's own CSS one theme. `data-theme` already holds light or dark.

**The order pages load CSS** is:

1. plainnib's own CSS;
2. the layout's;
3. the theme's colours and fonts (made by the build), then the theme's own CSS;
4. `theme.accent`;
5. the site's own `styles`.

Each step can override the ones before it.

## The sample themes

| Theme | Light | Dark | Fonts |
|---|---|---|---|
| **Mono** | White, near-black text and accent `#0a0a0a`, muted `#737373` (4.7) | `#0a0a0a`, text and accent `#ededed` (16.9), muted `#a1a1a1` (7.7) | Geist and Geist Mono (OFL 1.1, release 1.10.0 from 2026-12-10) |
| **Canvas** | Page tint `#f3f4f6` with a white sheet; accent blue `#2563eb` (5.2 on the sheet, 4.7 on the tint); muted `#5b6472` (5.4) | Page `#0d0f13`, sheet `#16191f`, accent `#60a5fa` (6.9 on the sheet), muted `#9aa3b2` (7.5) | Figtree (OFL 1.1, 2.0.3); code in the system font |
| **Night** | New: page `#f7f7f2`, text `#16181d` (16.5), olive accent `#3f6212` (6.6), muted `#5c6270` (5.7) | Page `#0d0f0c`, soft lime `#a6d77e` (11.6), muted `#a3aba1` (8.2), forest-green text on lime buttons `#1b3309` (8.3) | Space Grotesk for headings (OFL 1.1, 2.0.0), Inter for text, JetBrains Mono for code (OFL 1.1, 2.304) |

**Fonts in the samples.** Each sample ships its fonts as Latin subsets, with each font's licence, and with the real italic wherever the family has one. A theme that uses Inter, as Night does, uses the copy in plainnib and doesn't ship its own. Fonts download only when a page uses them, and plainnib preloads only the text font the theme names.

**Where they live.** Each sample is a folder in the repo (`themes/mono/`, `themes/canvas/`, `themes/night/`) and a package of its own. Its `package.json`:

- has no dependencies;
- includes `"publishConfig": {"access": "public"}`, since npm makes scoped packages private by default;
- holds the keyword `plainnib-theme`;
- comes with a README that is the package's page on npm.

**Releases.** Each sample has its own version and is published by hand, like plainnib, only when it changes; its `api` says which plainnib reads it. The `plainnib` organisation on npm, which holds the names, is the maintainer's. Tests build the test site with each one straight from its folder, so they never wait on npm.

## Making your own: `plainnib theme init`

```bash
npx plainnib theme init brand
```

This writes a `brand/` folder in the content folder with three files:

- `theme.json`, holding every one of Airy's colours, ready to change;
- `theme.css`, with a comment listing each variable and what it colours;
- a short `README.md`.

It then sets `"theme": "./brand"` in `plainnib.json`. If a theme is already set, it changes nothing in the settings and prints the line to add. It refuses a folder that exists, as `init` does.

**Sharing a theme.** The guide shows how to share one: add a `package.json` named `plainnib-theme-<name>`, or `@scope/…`, with the `plainnib-theme` keyword, then `npm publish`.

## Docs

- **README:** a "Themes" line in "What you get", and a few lines showing `"theme": "mono"`.
- **New guide, `site/guides/themes.md`:**
  - choosing a theme, with a picture of each sample;
  - local and npm themes;
  - `fonts: false`;
  - making a theme with `theme init`;
  - every `theme.json` field;
  - the list of variables;
  - publishing a theme;
  - what a theme can't do.
- **`site/guides/home-and-look.md`:** "Accent colour" becomes part of "Themes and colours", which links to the guide, and "Layouts" says that themes and layouts combine.
- **`site/reference/settings.md`:** the `theme` row covers its new forms. The new defaults are listed: Airy, `#047857` and `#8ccaa6`.
- **`site/credits.md`:**
  - ideas: ready-made looks to choose from (Fumadocs' colour presets) and themes as packages with short names (Docusaurus); the colours themselves are our own;
  - "Built on": Inter, Geist, Figtree, Space Grotesk and JetBrains Mono.
- **The starter's getting-started page:** one line pointing at themes.
- **Each sample's README**, and steps in `docs/RELEASING.md` for publishing the theme packages.
- **`MEMORY.md`:** the decisions, once built.

## Before building: the designs not yet seen

These are added to the design canvas first, for a look before any CSS is written:

- Airy's dark mode;
- Mono's dark mode;
- Canvas in blue, light and dark;
- Night's new light version.

Building starts once they're agreed.

## Checks

**Tests:**

- the `theme` setting in each form;
- finding a theme, including short names and a missing package with its message;
- `theme.json` checks: `api`, paths, colours as `#rrggbb`, unknown fields as warnings;
- the folder left out of the content walk;
- the output files and the order of the CSS links;
- `data-theme-name`;
- preloading only the font the theme uses;
- `fonts: false`;
- the contrast warning against the theme's backgrounds;
- preview-picture colours;
- `theme init`'s files and settings;
- each sample building the test site with `--strict`;
- the contrast of every sample's colour pairs.

**CI:** the packing job also packs the three themes, installs one from its package file, and builds a site with it.

**In a browser:**

- each theme on each layout, in light and dark (4 × 5 × 2 = 40 views), in Chrome, at desktop width and on a phone;
- the "Try it" panel, the graph, Mermaid and math in each theme.

Safari and Firefox stay on the maintainer's list in `docs/BROWSER-CHECKS.md`.

## Size, order of work, and release

About 3,000 lines, built in this order:

1. The designs above, for agreement.
2. Variables: move the hard-coded values in plainnib's CSS into variables, with no visible change, checked by screenshots before and after.
3. Airy: the new `style.css` and Inter.
4. Themes: the `theme` setting, reading `theme.json`, the output, the contrast check and the preview pictures.
5. The three sample themes as packages.
6. `theme init`.
7. Docs and README; one independent review; fixes; the browser checks.

It all goes in one pull request, which merges only with the maintainer's yes. Merging changes the look of www.plainnib.com.

It is released as **0.2.0**: the default look changes, and the variables become a promise. Following `docs/RELEASING.md`, the order is plainnib, then `create-plainnib`, then the three themes at their first version. Each of those is a publish by hand.

## Not taken

- **Themes that readers switch.** The owner chooses, and the site loads one theme.
- **Themes with scripts or their own HTML templates.** A theme never runs code, so a theme package is as safe to install as a stylesheet.
- **Themes with only one mode.** All four have light and dark, and the switch stays.
- **Fonts from Google Fonts' servers.** Sites serve their own files: no request to another company, and it works offline and on intranets.
- **Fonts for every script in the default.** Other scripts use the reader's system fonts.

## Downloads, agreed 2026-12-11

- The font files, with italics where a family has them: Inter 4.1, Geist 1.10.0 (Geist and Geist Mono), Figtree 2.0.3, Space Grotesk 2.0.0 and JetBrains Mono 2.304, each from its project's GitHub release.
- fonttools, in a throwaway environment outside the repo, to cut each font to a Latin subset, as griffe was used for 4d. The exact commands go in a README beside the fonts, so anyone can remake them. No package is added to plainnib.

## Answered

1. **The `@plainnib` name on npm** belongs to the maintainer's `plainnib` organisation, checked with `npm org ls plainnib` on 2026-12-11. The samples were published there on 2026-12-12, at 0.1.0, after plainnib 0.2.0.
2. **The themes' version numbers:** each theme has its own version and is published only when it changes.
3. **Inter's italic** ships, and so does the italic of every other text font that has one.

## What changed while building

- **No `exports` rule for theme packages.** plainnib reads `theme.json` from the package's folder on disk, so a package's `exports` field doesn't matter.
- **Any folder holding `theme.json` is left out of the pages**, wherever it is in the content folder, not only the folder `"theme"` names. `plainnib version` leaves such folders out of its copies too.
- **A fourth radius, `--radius-sm`,** for small marks such as keys, joins `--radius` and `--radius-lg` in the list of variables.
- **`data-theme-name` is left off for Airy**, so pages with the default theme carry no new attribute.
- **`theme init`'s name is optional**, `brand` by default.
- **A colour given for one mode must be given for the other**, so a theme can't be readable in one mode and broken in the other.
- **Licence files are matched by name beside the fonts** (`LICENSE`, `OFL.txt`, `<font>-OFL.txt` and the like), and copied with them.
- **`theme init` refuses a folder with no `plainnib.json`**, as `plainnib version` does, since it may be the project's folder above the docs.
- **A short name is also tried as a package of that name**, after `@plainnib/theme-<name>` and `plainnib-theme-<name>`, so an unscoped package named in full works.
- **With `theme.accent`, the theme's accent isn't checked for contrast**, since pages don't show it; the site's accent is checked on the page and on the sidebar's pill instead.
- **A theme's CSS is followed through `@import`**, and the fonts it loads itself stay served with `"fonts": false`, with their licences.
- **A link in a theme that leads out of its folder is refused**, and a site made from API files ignores a theme folder, with a warning.
- **Steps 2 and 3 were done together**, so there was no screenshot check of the variables alone before Airy changed the look.

