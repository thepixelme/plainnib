---
description: Markdown, frontmatter, links, notes, images and code.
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

## Links

Link to other pages by their Markdown file, the way you would on GitHub:

```markdown
See [Install](install.md) and [the API section](../api/index.md#keys).
```

plainnib turns these into links to the pages. A link that starts with `/` is read from the root of your content folder, so it keeps working when the site lives under a sub-path. A link to a page, file or heading that doesn't exist is reported when you build, with its line; see [Checking links](checking-links.md).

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
![The dashboard](images/dashboard.png)
```

## Code blocks

Fenced code blocks are highlighted when the site is built, in a light and a dark theme at once, so no highlighting script runs in the browser. Name the language after the opening fence:

````markdown
```ts
const answer: number = 42;
```
````

Shiki knows over 200 languages. A language it doesn't know is shown as plain text.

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

### In the Markdown copy

The Markdown copies, `llms-full.txt`, search and the [MCP server](ai-agents.md) see each block as it is shown: the marks and the words after the language are taken out, a title becomes a bold line above its block, each tab becomes its label in bold followed by its block, and an install block becomes the four commands, each under its label.

A word after the language that plainnib doesn't read, such as `showLineNumbers`, is a warning, so `--strict` catches a typo.

## HTML

HTML inside Markdown is kept, for the odd thing Markdown can't do. Relative `src` and `href` links in it are fixed up like Markdown links.
