---
title: Getting started
description: Preview the site, write a page, and publish it.
---

## Preview the site

Run this in the site's folder, then open <http://localhost:4180>:

```bash
npx plainnib dev
```

The page reloads each time you save a file.

## Write a page

Every `.md` file is a page, and its address follows its place in the folder: `guides/writing.md` is at `/guides/writing/`. Start each page with its title and a one-line description:

```md
---
title: Writing pages
description: Headings, links, code and notes.
---
```

A folder's `_meta.json` gives the folder its title and puts its pages in order. See [Writing pages](./guides/writing.md) for what a page can hold.

## Change the look

For another look, install a sample theme, such as `npm i -D @plainnib/theme-mono`, and set `"theme": "mono"` in `plainnib.json`. Or run `npx plainnib theme init` to start one of your own. The colours, fonts and styles are yours to choose. See [Themes](https://www.plainnib.com/guides/themes/).

## Publish the site

Set `"url"` in `plainnib.json` to the site's address, so the files made for AI tools carry full links. Then build it:

```bash
npx plainnib build
```

The site is written to `dist/`, ready for any static host. Add `--strict` to stop when a link is broken, and run `npx plainnib check` to also check the links to other sites.
