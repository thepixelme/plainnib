---
title: Folders and the sidebar
description: How folders become the sidebar, and how to order it.
---

The sidebar mirrors your folders. Each folder becomes a group that opens and closes, and the folder holding the page you're on starts open. The groups are plain HTML, so the sidebar works even with JavaScript turned off.

## A folder's own page

An `index.md` in a folder is the folder's page. Its URL is the folder's URL, and the folder's name in the sidebar links to it.

## Labels and order

With no settings, pages are sorted by title, A to Z, with the home page first. To choose the order, add `_meta.json` to the folder:

```json
{
  "title": "Guides",
  "pages": ["install", "configure", "..."]
}
```

- `title` is the folder's label. Without it, the label is the title of the folder's `index.md`, or else the folder's name.
- `pages` lists file names (without `.md`) and subfolder names, in order.
- `"..."` stands for every page and folder not listed, sorted by title.

A page left out of `pages`, when there's no `"..."`, is still built and can be linked to; it just isn't in the sidebar. A name in `pages` that matches nothing is reported when you build.

## On phones

Below 768 pixels wide, the sidebar moves into a drawer that opens from the menu button in the header.
