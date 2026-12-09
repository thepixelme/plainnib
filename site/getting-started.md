---
description: From an empty folder to a built site in a few minutes.
---

# Getting started

You need [Node.js](https://nodejs.org) 24 or newer.

## Start a site

```bash
npx plainnib init docs
```

This makes a `docs` folder with a starter site: the settings, a home page, a getting-started page, a folder of guides with its `_meta.json`, an `.mdx` page that shows the [components](guides/components.mdx), and a `.gitignore`. It only writes into a new or empty folder.

## Or write a page yourself

Make a folder with one Markdown file in it:

```bash
mkdir docs
echo "# Hello" > docs/index.md
```

`index.md` is the home page. Every other `.md` file becomes a page too, at a URL that matches its path: `docs/guides/setup.md` is served at `/guides/setup/`.

## Preview it

```bash
npx plainnib dev docs
```

Open http://localhost:4180. Edit a file and save: the page reloads by itself. If port 4180 is taken, the next free port is used, and the address is printed.

## Name your site

Add `plainnib.json` next to your pages:

```json
{
  "title": "My Project",
  "description": "Everything you need to use My Project.",
  "url": "https://docs.example.com/"
}
```

All the settings are optional. [Settings](reference/settings.md) lists them all.

## Build it

```bash
npx plainnib build docs
```

The site is written to `dist/`. Upload that folder to any static host. To check the built site first, run `npx plainnib serve`.

Broken links are printed as warnings. Add `--strict` to stop instead, and run `npx plainnib check docs` to check the links to other sites too; see [Checking links](guides/checking-links.md).

## Publish on GitHub Pages

GitHub Pages serves a project at `https://<user>.github.io/<repo>/`. Set `url` to that address and plainnib makes every link work under the `/<repo>/` sub-path. The build also writes a `.nojekyll` file, which GitHub Pages needs to serve the `_plainnib/` folder.
