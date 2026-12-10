---
description: Markdown, frontmatter, page addresses, links, heading ids, notes, images and code.
---

# Writing pages

Pages are Markdown, with GitHub's extras: tables, task lists, footnotes, strikethrough and links that turn into links by themselves. For tabs, cards, steps and other [components](components.mdx), name the file `.mdx`.

## Titles and descriptions

A page's title comes from, in order:

1. `title` in the frontmatter;
2. a `#` heading on the first line, which then leaves the body so it isn't shown twice;
3. the file name: `getting-started.md` becomes "Getting started".

```markdown
---
title: Install
description: Add the package to your project.
---

The rest of the page.
```

The description shows under the title, in search engines, and in `llms.txt`.

## Drafts

Add `draft: true` to the frontmatter to leave a page out of the site. Links to it are reported as broken.

## Page addresses

A page's address comes from its file: `guides/setup.md` is at `/guides/setup/`. `slug` in the frontmatter replaces the last part:

```markdown
---
title: Introduction
slug: intro
---
```

In `guides/01-introduction.md`, this puts the page at `/guides/intro/`.

- The page keeps its place in the sidebar, and `_meta.json` still names it by its file, `01-introduction`. Links to its file, such as `[Introduction](01-introduction.md)`, lead to the new address.
- A slug is one part of an address: letters of any language, digits, `-`, `_` and `.`. It can't hold a `/`, start with `.`, or be `index`.
- Put a slug made of digits in quotes, `slug: "2024"`, so it is read as text.
- An `index` page can't have a slug, since its address is its folder's.
- A slug that breaks these rules stops the build, with the file and line. So do two pages at one address, naming both files.
- A [translation](translations.md#addresses) can't have a slug of its own: its address follows its original's.

## Links

Link to other pages by their Markdown file, the way you would on GitHub:

```markdown
See [Install](install.md) and [the API section](../api/index.md#keys).
```

plainnib turns these into links to the pages. A link that starts with `/` is read from the root of your content folder, so it keeps working when the site lives under a sub-path. A link to a page, file or heading that doesn't exist is reported when you build, with its line; see [Checking links](checking-links.md).

## Heading ids

Each heading gets an id made from its words, so `## Install the CLI` is linked as `#install-the-cli`. To choose the id, end the heading with `[#id]`:

````markdown
## Install the CLI [#install]
````

The heading reads "Install the CLI", and links use `#install`, from this page or others; they are checked like any other link. An id holds letters of any language, digits, `-` and `_`. Anything else, such as `[#not ok]`, is a warning, and the mark stays in the heading as text.

Two more marks choose where a heading is listed:

| Mark | What it does |
|---|---|
| `[!toc]` | Leaves the heading out of the table of contents. The page, its Markdown copy and search still have it |
| `[toc]` | Lists the heading only in the table of contents. The page doesn't show it, but a link to it still lands in its place; the Markdown copy and search leave it out |

`[toc]` works on `##` and `###` headings, the ones the table of contents lists. On any other heading it would be shown nowhere, so it is a warning.

````markdown
## Old notes [#old] [!toc]
````

Marks can be combined, in any order, and need words before them. A mark on the page's `#` title is left out of the title. To end a heading with a mark as text, put a backslash before it: `\[toc]`.

Two ids set by hand that are the same stop the build, with the file and line. That counts heading marks, `id` attributes in `.mdx` pages, and the ids in [files a page includes](including-files.md). An id made from a heading's words moves past ids set by hand: after `## Install the CLI [#install]`, a heading `## Install` gets `install-1`. This is a change: earlier versions stopped the build when an id made from a heading's words matched one set by hand.

To show the table of contents inside the page as well, use [`InlineTOC`](components.mdx#inline-table-of-contents) in an `.mdx` page.

## Notes

GitHub's alert syntax makes a highlighted note:

```markdown
> [!WARNING]
> This deletes the data.
```

The five kinds are `NOTE`, `TIP`, `IMPORTANT`, `WARNING` and `CAUTION`. In `.mdx` pages, the `Callout` component does the same with a title of your own.

## Images and other files

Any file that isn't Markdown is copied as it is. Link to it with a relative path:

```markdown
![The dashboard](images/dashboard.png "The dashboard, with two projects")
```

When the site is built, each image in the content folder gets its width and height, read from the file, so the page doesn't jump as images load. It also gets `loading="lazy"`, so the browser fetches it only when the reader scrolls near it. plainnib reads the sizes of PNG, JPEG, GIF, WebP, AVIF and SVG files.

- An image named with `@2x` before its extension, such as `dashboard@2x.png`, is shown at half its size, so it is sharp on high-density screens. `@3x` is shown at a third.
- In an `.mdx` page, `width`, `height` and `loading` written on an `<img>` are kept. With only one of `width` and `height`, the other follows the file's shape.
- Images from other sites load lazily too, but the build never fetches them, so they get no size.
- `<img>` tags in `.md` pages are left as written.
- An SVG without a size of its own gets none. A file with an image's name that can't be read as one is a warning.
- The Markdown copies keep images as written.

### Zoom

An image shown smaller than its file, such as a wide screenshot in the page's column, opens full size when clicked, or when reached with Tab and opened with Enter or Space. Its title, the text in quotes after the path, is the caption. Escape, the close button, or a click anywhere but the caption closes it. Images in links, and card icons, don't zoom.

Zoom needs JavaScript; without it, images are only shown. Set `"imageZoom": false` in [the settings](../reference/settings.md) to turn it off.

## Including other files

To use the same text on several pages, keep it in a file whose name starts with `_`, and put `<include>./_file.md</include>` on a line of its own where it goes. A section of a file, and code from a file, can be included too. See [Including files](including-files.md).

## Code blocks

Fenced code blocks are highlighted when the site is built, in a light and a dark theme at once, so no highlighting script runs in the browser. Name the language after the opening fence:

````markdown
```ts
const answer: number = 42;
```
````

Shiki knows over 200 languages. A language it doesn't know is shown as plain text.

Two languages are drawn instead, when their setting is on: `math` blocks as [math](math.md), and `mermaid` blocks as [diagrams](diagrams.md).

Everything below works in `.md` and `.mdx` pages alike.

### Titles and line numbers

Words after the language add a title and line numbers:

````markdown
```ts title="src/config.ts" lineNumbers
export const config = {
  port: 4180,
};
```
````

```ts title="src/config.ts" lineNumbers
export const config = {
  port: 4180,
};
```

`lineNumbers=12` starts counting at 12, for a piece of a longer file. The numbers are drawn beside the code, so they aren't copied with it.

### Marking lines and words

A mark is a comment at the end of a line:

| Mark | What it does |
|---|---|
| `[!code highlight]` | Highlights the line |
| `[!code ++]` and `[!code --]` | Shows the line as added or removed, for a change |
| `[!code focus]` | Dims the other lines until the reader points at the block or moves into it |
| `[!code word:port]` | Marks the word `port` on this line and every line after it |

A number after a colon marks more lines: `[!code highlight:3]` marks its line and the two after it, and `[!code word:port:2]` marks the word on two lines only. A mark on a line of its own marks the next line.

````markdown
```ts
const port = 4180; // [\!code highlight]
// [\!code word:port]
listen(port);
listen(3000); // [\!code --]
listen(port + 1); // [\!code ++]
```
````

```ts
const port = 4180; // [!code highlight]
// [!code word:port]
listen(port);
listen(3000); // [!code --]
listen(port + 1); // [!code ++]
```

Use whichever comment the language has: `//`, `#`, `--`, `/* */`, `<!-- -->` or `{/* */}`. The comment is taken out, so readers, the copy button and AI tools all get the code without it. A mark plainnib doesn't know, such as `[!code hightlight]`, stays in the code as written, with a warning.

To show a mark as text, as this page does, write a backslash after the bracket: `[\!code highlight]`. The backslash is taken out.

### The copy button

Each code block has a button that copies its code as shown: no marks, line numbers or title. It needs JavaScript, so it is hidden without it. Set `"codeCopy": false` in [the settings](../reference/settings.md) to remove it from every block.

### Code tabs

Code blocks in a row with `tab="…"` become one set of tabs:

````markdown
```bash tab="macOS" tab-group="os"
brew install node
```

```powershell tab="Windows" tab-group="os"
winget install OpenJS.NodeJS
```
````

```bash tab="macOS" tab-group="os"
brew install node
```

```powershell tab="Windows" tab-group="os"
winget install OpenJS.NodeJS
```

- The value of `tab` is the label. `tab` on its own takes the block's title, or else its language.
- Blank lines between the blocks are fine. Anything else, such as a paragraph, ends the set.
- `tab-group="os"` makes every set with that name switch together, on every page, and the browser remembers the choice for the next visit. A block naming another group starts a new set.
- Without JavaScript, every block shows, one after another, under its label.

### Install commands

A `package-install` block becomes tabs for npm, pnpm, Yarn and Bun:

````markdown
```package-install
-D plainnib
```
````

```package-install
-D plainnib
```

Each line is a package name, with its flags, or an npm command:

| You write | npm | pnpm | Yarn | Bun |
|---|---|---|---|---|
| `my-package` | `npm install my-package` | `pnpm add my-package` | `yarn add my-package` | `bun add my-package` |
| `-D my-package` | `npm install -D my-package` | `pnpm add -D my-package` | `yarn add -D my-package` | `bun add -D my-package` |
| `npx my-tool init` | `npx my-tool init` | `pnpm dlx my-tool init` | `yarn dlx my-tool init` | `bunx my-tool init` |
| `npm create my-app` | `npm create my-app` | `pnpm create my-app` | `yarn create my-app` | `bun create my-app` |

`npm install` with no package, `npm uninstall`, `npm exec`, `npm init`, `npm run`, `npm test` and `npm start` work too, and a line starting with `#` is kept as it is. A line it can't turn into the other commands, such as one already written for pnpm, is shown as written in every tab, with a warning.

Install blocks are all in the `package-manager` group, the same as a [`Tabs` component](components.mdx#tabs) with `groupId="package-manager"`, so a reader who picks pnpm once sees pnpm everywhere.

### TypeScript and JavaScript

Two more words, after `ts` or `tsx`, have TypeScript read the block when the site is built:

````markdown
```ts ts2js
export const double = (n: number): number => n * 2;
```
````

- `ts2js` shows the block in two tabs: the TypeScript, and the JavaScript TypeScript writes from it. See [JavaScript tabs](typescript.md#javascript-tabs).
- `twoslash` checks the block, and shows what each name is when the reader points at it. See [Hover info](typescript.md#hover-info).

Both need the `typescript` package, 7.1, which the site installs itself; see [TypeScript code](typescript.md).

### In the Markdown copy

The Markdown copies, `llms-full.txt`, search and the [MCP server](ai-agents.md) see each block as it is shown: the marks and the words after the language are taken out, a title becomes a bold line above its block, each tab becomes its label in bold followed by its block, and an install block becomes the four commands, each under its label. A `twoslash` block keeps what TypeScript says under its lines, as comments; see [Markdown copies, search and agents](typescript.md#markdown-copies-search-and-agents).

A word after the language that plainnib doesn't read, such as `showLineNumbers`, is a warning, so `--strict` catches a typo.

## HTML

HTML inside Markdown is kept, for the odd thing Markdown can't do. Relative `src` and `href` links in it are fixed up like Markdown links.

## Frontmatter keys

plainnib reads these keys:

| Key | What it does |
|---|---|
| `title` | The page's title; see [above](#titles-and-descriptions) |
| `description` | The summary under the title, in search engines and in `llms.txt` |
| `slug` | The last part of the page's address; see [Page addresses](#page-addresses) |
| `draft` | `true` leaves the page out of the site |
| `icon` | The page's icon in the sidebar; see [Icons](sidebar.md#icons) |
| `image` | The picture shown when a link to the page is shared; see [Link previews](home-and-look.md#link-previews) |
| `layout` | `home` for a [landing page](home-and-look.md#a-landing-page), or `changelog` for a [changelog](changelog.md) |
| `actions` | A landing page's buttons |
| `feedback` | `false` leaves out "Was this page helpful?"; see [Feedback](feedback.md#leave-it-off-a-page) |
| `staticParams` | The values to make a page in `[name]` folders for, in place of its folder's; see [Page variants](page-variants.md#one-page-other-values) |

### Your own keys

Other keys are yours, such as who a page is for. Without a schema, plainnib leaves them alone. With the `frontmatter` setting, it checks them against a [JSON Schema](https://json-schema.org) and passes them on to agents:

```json title="plainnib.json"
{ "frontmatter": "frontmatter.schema.json" }
```

```json title="frontmatter.schema.json"
{
  "required": ["audience"],
  "properties": {
    "audience": { "enum": ["admins", "developers"] },
    "level": { "type": "integer", "minimum": 1, "maximum": 3 }
  }
}
```

The setting is the path of a JSON or YAML file in the content folder, written relative to it, or the schema itself, written in its place.

Each page is checked when the site is built. A value the schema doesn't allow is a warning, with the file and the line of the key:

```text
warning: guides/setup.md:3: the frontmatter schema says "audience" must be one of "admins" or "developers", not "devs".
```

A key that is neither one plainnib reads nor one the schema lists is a warning too, since nothing would use it; this catches a misspelt key. To allow other keys, set `additionalProperties` at the top of the schema to `true`, or to a schema they must match. With `--strict`, any of these warnings fails the build.

These keywords are checked: `type`, `required`, `enum`, `const`, `properties`, `items`, `additionalProperties`, `minimum`, `maximum`, `minLength`, `maxLength` and `pattern`, a JavaScript regular expression read with the `u` flag. Keywords that only describe, such as `title`, `description`, `default` and `$schema`, are fine. Any other, such as `format` or `$ref`, is named in a note, since pages aren't held to it. A schema plainnib can't read, or a `pattern` that isn't a regular expression, stops the build.

The keys a page sets that the schema lists under `properties` are the page's fields. They go into `/_plainnib/pages.json`, and the [MCP server's](ai-agents.md#the-mcp-server) `list_pages` shows them under the page, so an agent can pick out the pages for admins without reading each one:

```text
- Setup: https://docs.example.com/guides/setup/
  Fields: {"audience":"admins","level":2}
```
