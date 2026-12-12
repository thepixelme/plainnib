---
title: Folders and the sidebar
description: How folders become the sidebar and its tabs, and how to order them.
---

The sidebar mirrors your folders. Each folder becomes a group that opens and closes, and the folder holding the page you're on starts open. The groups are plain HTML, so the sidebar works even with JavaScript turned off.

## A folder's own page

An `index.md` or `index.mdx` in a folder is the folder's page. Its URL is the folder's URL, and the folder's name in the sidebar links to it.

## The folder file

With no settings, pages are sorted by title, A to Z, with the home page first. To choose the order, add `_meta.json` to the folder:

```json
{
  "title": "Guides",
  "pages": ["install", "configure", "---Advanced---", "..."]
}
```

| Key | What it does |
|---|---|
| `title` | The folder's label. Without it, the label is the title of the folder's page, or else the folder's name |
| `pages` | The folder's items, in order (see below) |
| `icon` | An icon before the label (see [Icons](#icons)) |
| `defaultOpen` | `true` makes the folder start open |
| `root` | `true` makes a top-level folder a [tab](#tabs) |
| `description` | A line under the tab's title, where the tabs are listed: in the menu on phones, and in the sidebar's switcher |
| `staticParams` | In a `[name]` folder, the values to make its pages for (see [Page variants](page-variants.md#values)) |

Entries in `pages`:

| Entry | Means |
|---|---|
| `"install"` | A page, by its file name without `.md` or `.mdx`, or a subfolder by its name |
| `"..."` | Every page and folder not listed, sorted by title |
| `"z...a"` | The same, sorted Z to A |
| `"...faq"` | The items of the `faq` subfolder, here, instead of the folder itself |
| `"!old"` | Keeps `old` out of `...` |
| `"---Advanced---"` | A label that separates the items above and below |
| `"[Blog](https://example.com/blog)"` | A link. Links to other sites open in a new tab; a path starting with `/` is a page of this site |
| `"[framework]"` | The folders made for each value of the `[framework]` folder, in the values' order (see [Page variants](page-variants.md#in-the-sidebar)) |

A page left out of `pages`, when there's no `...`, is still built and can be linked to; it just isn't in the sidebar. Names that match nothing, links to pages that don't exist and keys plainnib doesn't know are reported as warnings when you build. `$schema`, which some editors add, is fine.

In a site with [translations](translations.md#the-sidebar-in-each-language), `_meta.vi.json` beside `_meta.json` gives the folder's label and order in Vietnamese, or, with a folder for each language, the `_meta.json` in the `vi` folder. Each key it leaves out comes from the default language's file.

## Folders that don't change the URL

A folder whose name is in brackets, such as `(start)/`, groups pages in the sidebar without adding to their URL: `(start)/install.md` is at `/install/`. It can have its own `_meta.json` for its title and order.

## Folders made for each value

A folder whose name is in square brackets, such as `[framework]/`, makes each page inside it once for each of its values, listed by `staticParams` in its `_meta.json`. Each value is a folder in the sidebar, such as "Next" and "Astro". See [Page variants](page-variants.md).

## Icons

Pages set `icon` in their frontmatter, and folders in `_meta.json`:

- A value starting with `/` or `./` is an image in your content folder: `/` from the content folder's root, `./` from the folder the page or `_meta.json` is in. A missing image is a warning.
- Anything else is text, such as an emoji: `"icon": "🚀"`.

An SVG icon takes the colour of the text around it, so a one-colour icon stays visible in dark mode. Name the file `.color.svg`, such as `api.color.svg`, to keep its own colours. Other images show as they are.

## Tabs

Add `"root": true` to a top-level folder's `_meta.json` to make it a tab, for docs with separate parts such as a help center and a developer guide:

```json
{
  "title": "Help center",
  "description": "For store owners",
  "icon": "/images/help.svg",
  "root": true
}
```

- The tabs are written out in the header, on the left by the site's name, the current one marked. On a page inside a tab, the sidebar shows only that tab's pages.
- On phones, where the header has no room for them, the tabs are at the top of the menu, with their icons and descriptions. When the site has pages outside the tabs, a last entry leads to them.
- On the home page and other top-level pages, the sidebar lists everything except the tabs' pages. On phones it also links to each tab.
- That is the default layout. To keep the tabs in the sidebar instead, under a switcher, write `{"frame": {"name": "docs", "tabs": "sidebar"}}`. The other [layouts](home-and-look.md#layouts) keep them there, and `notebook` can show them as a second row of the header.
- A tab opens its folder's page, or its first page when it has none.
- Previous and next links stay inside the tab.
- [Search](search.md) can be limited to one tab.

Only top-level folders can be tabs.

## On phones

Below 768 pixels wide, the sidebar moves into a drawer that opens from the menu button in the header.
