---
description: Markdown, frontmatter, links, images and code.
---

# Writing pages

Pages are Markdown, with GitHub's extras: tables, task lists, footnotes, strikethrough and links that turn into links by themselves.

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

plainnib turns these into links to the pages. A link to a page that doesn't exist is reported when you build. A link that starts with `/` is read from the root of your content folder, so it keeps working when the site lives under a sub-path.

## Images and other files

Any file that isn't Markdown is copied as it is. Link to it with a relative path:

```markdown
![The dashboard](images/dashboard.png)
```

## Code

Fenced code blocks are highlighted when the site is built, in a light and a dark theme at once, so no highlighting script runs in the browser. Name the language after the opening fence:

````markdown
```ts
const answer: number = 42;
```
````

Shiki knows over 200 languages. A language it doesn't know is shown as plain text.

## HTML

HTML inside Markdown is kept, for the odd thing Markdown can't do. Relative `src` and `href` links in it are fixed up like Markdown links.
