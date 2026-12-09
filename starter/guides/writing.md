---
title: Writing pages
description: Headings, links, code and notes, in plain Markdown.
---

Pages are Markdown, with tables, task lists and footnotes as on GitHub.

## Headings

`##` and `###` headings are listed under "On this page", and each has an address of its own, such as [#headings](#headings).

## Links

Link to another page by its file, and the link keeps working wherever the site is published: [Getting started](../getting-started.md). Add `#` and a heading's address to land on that heading: [publishing](../getting-started.md#publish-the-site).

The build warns about links to pages or headings that don't exist.

## Code

```js
// Code is highlighted when the site is built.
console.log('Hello');
```

## Notes

> [!TIP]
> GitHub's notes work here: `NOTE`, `TIP`, `IMPORTANT`, `WARNING` and `CAUTION`.

For tabs, cards, steps and more, write an `.mdx` page, as in [Components](./components.mdx).
