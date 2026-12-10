---
title: Home page and look
description: A landing page, header links, a banner, a logo, an accent colour and link previews.
---

## A landing page

Add `layout: home` to a page's frontmatter to make it a landing page: a large title, the description, and buttons, in a wide column with no sidebar or table of contents. The header, search and phone menu stay.

```yaml
---
title: My Project
description: Everything you need to use My Project.
layout: home
actions:
  - text: Get started
    href: ./getting-started.md
  - text: GitHub
    href: https://github.com/example/my-project
---
```

The first button is filled with the accent colour. Button links are checked like any other link. This site's [home page](../index.md) uses it.

## Header links

```json
{
  "links": [
    { "text": "Blog", "href": "https://example.com/blog" },
    { "text": "Changelog", "href": "/changelog/" }
  ]
}
```

Links are shown in the header, and in the menu on phones. A path starting with `/` is a page of this site.

## A banner

```json
{
  "banner": { "text": "Version 2 is out.", "href": "/changelog/", "id": "v2" }
}
```

The banner shows above the header on every page. With an `id`, it has a close button, and stays closed for that reader. Change the `id` to show a new message to everyone again.

## Logo

```json
{ "logo": "images/logo.svg" }
```

The logo shows before the site's title and is the browser tab's icon. For a different logo in dark mode, give both:

```json
{ "logo": { "light": "images/logo.svg", "dark": "images/logo-dark.svg" } }
```

## Accent colour

```json
{ "theme": { "accent": { "light": "#0b6bcb", "dark": "#58a6ff" } } }
```

The accent colours links, the current page in the sidebar, focus rings and buttons. A single colour, such as `"accent": "#0b6bcb"`, is used in both modes.

The build warns when an accent is hard to read on the page's background: below 4.5 to 1, the minimum contrast the web's accessibility guidelines set for text. A single colour often fails in one of the two modes; `#0b6bcb` is 5.3 to 1 on white, but 3.6 to 1 on the dark background, so give a lighter colour for dark mode.

## Breadcrumbs and dates

Pages inside folders show the folders above them over the title, each linking to its folder's page when it has one.

With `"lastUpdated": true` in the settings, each page ends with the day it was last committed to git, such as "Last updated 8 December 2026". See [Settings](../reference/settings.md) for how the dates are read. [GitHub and page history](github.md) adds edit links and each page's history.

## Link previews

When a link to a page is shared in a chat app or on a social site, it is shown with the page's title, description and a picture. These come from tags in the page's head, which plainnib writes for every page but the 404 page: [Open Graph](https://ogp.me) tags, and Twitter's.

Give the site a picture in the settings, and a page its own in its frontmatter:

```json
{ "url": "https://docs.example.com/", "image": "images/preview.png" }
```

```yaml
---
title: Install
image: ./install-preview.png
---
```

- The site's `image` is a file in the content folder, written relative to it, or a full `https://` address.
- A page's `image` is a file written relative to the page, or from the content folder's top when it starts with `/`, or a full `https://` address. A page without one uses the site's.
- A file that isn't there is a warning, and the page uses the site's picture. Any other kind of address, such as `http://` or `data:`, stops the build.
- API reference pages use the site's picture.

The page's address, the site's name and the picture need full addresses, so they are only written when `url` is set. Without it, pages get their title and description tags only. A page with a picture is shown as a large card, and one without as a small one. The description is the page's, or else the site's.
