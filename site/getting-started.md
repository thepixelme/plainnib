---
description: From an empty folder to a built site in a few minutes.
---

# Getting started

You need [Node.js](https://nodejs.org) 24 or newer.

## Start a site

With nothing installed:

```bash
npm create plainnib@latest docs-site
```

This makes a `docs-site` folder with a starter site: the settings, a home page, a getting-started page, a folder of guides with its `_meta.json`, a page on writing, an `.mdx` page that shows the [components](guides/components.mdx), and a `.gitignore`. It only writes into a new or empty folder. Any name works; `docs-site` keeps the site apart from a `docs` folder your project may already have. `npx plainnib init docs-site` does the same. `@latest` makes npm fetch the newest version rather than reuse an older copy it kept.

## Or write a page yourself

Make a folder with one Markdown file in it:

```bash
mkdir docs-site
echo "# Hello" > docs-site/index.md
```

`index.md` is the home page. Every other `.md` file becomes a page too, at a URL that matches its path: `docs-site/guides/setup.md` is served at `/guides/setup/`.

## Preview it

```bash
npx plainnib dev docs-site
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
npx plainnib build docs-site
```

The site is written to `dist/`. To check the built site first, run `npx plainnib serve`.

Broken links are printed as warnings. Add `--strict` to stop instead, and run `npx plainnib check docs-site` to check the links to other sites too; see [Checking links](guides/checking-links.md).

## Install it in a project

In a project, install plainnib as a development dependency:

```bash
npm install -D plainnib
```

This keeps plainnib's version in `package.json` and the project's lock file, so every build uses the same one. It is also how to run plainnib in CI. `npx plainnib` then runs the project's own copy.

If the project's code uses plainnib's JavaScript API when it runs, such as a function that serves `/mcp`, install it without `-D`: `npm install plainnib`. [Vercel](deploy/vercel.md) shows one.

Math, diagrams, preview pictures and a few other features each use a package that a site installs only when it turns the feature on. [Optional packages](reference/settings.md#optional-packages) lists them.

## Put it online

Upload `dist/` to any static host. [Deploying](deploy/index.md) explains what a host needs, with step-by-step guides for [GitHub Pages](deploy/github-pages.md), which rebuilds the site on every push, and [Vercel](deploy/vercel.md), which also serves the MCP endpoint at `/mcp`.
