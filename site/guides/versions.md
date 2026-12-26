---
title: Versions
description: Keep the docs of several versions of your project in one site, with a menu to move between them and a notice on the old ones.
---

With the `versions` setting, a site holds the docs of several versions of your project: the current docs, a copy of each older version in a folder of its own, and links to versions hosted on other sites. Readers move between them with a menu in the header, and pages of a version that isn't the current one say so.

```text
docs-site/
  plainnib.json
  index.md                the current docs
  guides/install.md
  versions/
    2.0/index.md          a copy of the docs of 2.0
    2.0/guides/install.md
    1.x/index.md
    1.x/guides/install.md
```

```json title="plainnib.json"
{
  "versions": [
    { "name": "next", "label": "Next" },
    { "name": "2.0", "default": true },
    { "name": "1.x" },
    { "name": "0.9", "url": "https://v0-9.example.com/" }
  ]
}
```

List the versions newest first. The first entry is always the current docs, the pages of the content folder. Each other entry is read from `versions/` and the folder with its name, or, with `url`, is a version built and hosted elsewhere, which only appears in the menu.

| Key | Default | What it does |
|---|---|---|
| `name` | none, required | The version's name, which starts its pages' addresses, such as `1.x` |
| `label` | the name | What the menu and the notices call it, such as `"Next"`. With [translations](translations.md), it can be an object with one for each language: `{"en": "Next", "vi": "Bản kế tiếp"}` |
| `default` | the first entry | `true` makes this version the default one, whose addresses have no prefix |
| `url` | none | The address of a version hosted on another site. It has no folder here |
| `banner` | by its place | The notice on its pages: `"unreleased"`, `"unmaintained"`, or `"none"` for no notice. See [Notices](#notices) |
| `noIndex` | `false` | `true` asks search engines to leave its pages out |

A mistake in the setting stops the build, with a message saying what to write.

## A version's folder

A version's folder holds a whole copy of the docs as they were for that version: its pages, its `_meta.json` files, its [own components](components.mdx#your-own-components) in `_components/`, its images and its OpenAPI files. `plainnib version` makes one for you: see [Making a version](#making-a-version).

With the `versions` setting, nothing in `versions/` is ever read as a page of the current docs. A folder in it that the setting doesn't list is left out of the site, with a note saying so. Without the setting, `versions/` is a folder of pages like any other.

The docs of each version add their pages to every build, so keep fewer than about ten: one for each minor release rather than each patch. Move old ones to a site of their own, built from their own branch, and list them with `url`.

## Addresses

The default version's pages have no prefix; the others start with the version's name:

| Version | Address of `guides/install.md` |
|---|---|
| 2.0, the default | `/guides/install/` |
| next, the current docs | `/next/guides/install/` |
| 1.x | `/1.x/guides/install/` |

With [translations](translations.md), the language comes first: `/vi/1.x/guides/install/`. Translations work in each version's folder as in the content folder, with either [layout](translations.md#where-translations-go), and a page a version hasn't translated yet is shown in the default language, with a notice.

A name follows the rules of a page's `slug`: letters, digits, `-`, `_` and `.`. Since names start addresses, a name that is a language's code, `_plainnib`, the name of another version, or the name of a file plainnib writes at the top of the site, such as `llms.txt` or `404.html`, stops the build. So does a top-level folder or page of the default version whose address would start with another version's name, such as a folder `1.x/`.

Most sites make the current docs the default, so readers land on them. Mark an older version `default` when the current docs are for a release that isn't out yet, as `next` is above.

## Each version is a site of its own

Each version has its own sidebar, from its own `_meta.json` files, with its own tabs, breadcrumbs, previous and next links and home page. The site's title in the header goes to the home page of the version being read.

Links in a version's pages stay in that version, so a copied version keeps working as it was:

- A relative link, such as `setup.md` or `../img/logo.png`, is read from the page's file, as always.
- A link starting with `/`, such as `/guides/setup/` or `/img/logo.png`, is read from the top of the version's folder: in 1.x, `/guides/setup/` goes to `/1.x/guides/setup/`. The same holds for links in a version's `_meta.json` files.
- A link to another version's pages, such as `/1.x/guides/install/` from 2.0, goes there.

The [link check](checking-links.md) runs in each version, and a broken link's warning names the file in the version's folder, such as `versions/1.x/guides/install.md`.

[Own components](components.mdx#your-own-components) come from the version's own `_components/` folder, so a component can change from one version to the next. An [`openapi` entry](api-reference.md) whose file is in a version's folder makes its pages in that version, so each version shows the API it had; write its `folder` in the same version's folder:

```json title="plainnib.json"
{
  "openapi": [
    { "file": "api/shop.yaml", "folder": "reference/api" },
    { "file": "versions/1.x/api/shop.yaml", "folder": "versions/1.x/reference/api" }
  ]
}
```

A [graph of the pages](components.mdx#a-graph-of-the-pages) shows the pages of its own version, and its `section` is a folder at the top of that version's folder.

## The version menu

The header has a menu of the versions, beside the language menu, and on phones it is in the menu with the header's links. Each version links to the same page in that version, found by its file's path in the version's folder, or to the version's home page when that version doesn't have the page. A version with `url` links to its address.

The menu is a list of plain links, so it works without JavaScript. With JavaScript, a link to the same page also keeps the reader's place on it, the part of the address after `#`.

## Notices

Pages of a version listed before the default one say it isn't released yet, and pages of a version listed after it say it is no longer maintained. Both link to the same page in the default version, or to its home page when it doesn't have the page. `banner` sets a version's notice by hand, `"unreleased"` or `"unmaintained"`, or turns it off with `"none"`.

The menu's label and the notices are [interface strings](translations.md#the-interface-in-each-language), `version.menu`, `version.unreleased` and `version.unmaintained`, so a translated site gives them in each language.

## Edit links and search engines

[Edit links](github.md#edit-links) on a version's pages go to its copy in `versions/`, which is the file to change. `"noIndex": true` adds `<meta name="robots" content="noindex">` to the version's pages, which asks search engines to leave them out; nothing else changes.

Every page's `<html>` element carries the name of its version, such as `data-version="1.x"`, so [your own styles](home-and-look.md#your-own-styles-and-scripts) can mark old versions:

```css title="theme/site.css"
html[data-version="1.x"] .topbar { border-bottom: 3px solid orange; }
```

## Search and agents

Readers search the version they are reading, in their language. Each version has its own [search index](search.md#versions) for each language, such as `/_plainnib/versions/1.x/search.json` and `/_plainnib/versions/1.x/search.vi.json`, and the default version's are where a site without versions has them, `/_plainnib/search.json` and `/_plainnib/search.vi.json`. The [search endpoint](search.md#a-search-endpoint) takes the version as `version`, such as `version=1.x`, and searches the default version without it.

Each version has its own [llms files](ai-agents.md#llmstxt-and-markdown-copies), with only its pages: `/1.x/llms.txt`, `/1.x/llms-full.txt` and `/1.x/guides/llms-full.txt`, and with translations `/vi/1.x/llms.txt` and the rest. The default version's are at the top, `/llms.txt` and the rest, as without versions. Each `llms.txt` says which version it lists, and links to the other versions' own, in the same language, and to the versions on sites of their own. Markdown copies stay one per page, such as `/1.x/guides/install.md`, and their links stay in their version, as the page's do.

The tools of the [MCP server](ai-agents.md#versions) and of [WebMCP](ai-agents.md#webmcp-tools-for-the-agent-in-the-browser) take a `version`, and use the default version without it. Their descriptions list the versions, so an agent knows what it can pass:

- `list_pages` and `search_docs` work in one version at a time.
- `read_page` takes a page's address in any version. With `version`, it reads that version's page: `guides/install` with `"version": "1.x"` reads `/1.x/guides/install/`. Without it, it reads the version the address names, or the default one.
- A version with `url` isn't part of the site, so asking for it gets an answer giving its address. An unknown version gets one listing the versions.

`/_plainnib/pages.json` lists the versions, and gives each page its `version`.

## While you write

`plainnib dev` builds every version, and rebuilds when a file in any version's folder changes. On a large site, `plainnib dev --only-version 2.0` builds only one: see the end of [Making a version](#making-a-version).

## Making a version

```bash
npx plainnib version 2.0
```

`plainnib version` copies the current docs into `versions/2.0/` and adds the version to `plainnib.json`, so the docs of 2.0 stay as they are while the current docs move on. Run it in the content folder, or give the folder after the name: `plainnib version 2.0 docs-site`.

It copies the files the build reads from the content folder: pages, `_meta.json` files, components, snippets, images and API files. What the build leaves out stays out: files and folders whose names start with `.`, `node_modules` and links, and at the top of the content folder, `versions/` itself, `plainnib.json`, `package.json` and lock files, and the output folder, `dist` or the one `--out` names. It also leaves out every theme's folder, one that holds a `theme.json`, and every folder, at any depth, that holds an earlier build of the site, such as `public/` after `plainnib build -o public`, and says which folders it left out.

Then it changes the settings, and says what it changed:

- It adds `{ "name": "2.0" }` to `versions`, after the first entry, the current docs. A site without versions gets the setting, with the current docs first as `{ "name": "latest", "label": "Latest" }`, which you can rename.
- Each [`openapi`](api-reference.md), [`asyncapi`](asyncapi.md), [`graphql`](graphql.md) and [`python`](python.md) entry whose file it copied gets a copy, with its `file` and its `folder` in the version's folder, so the version keeps the API it had. An entry that names its file through a link, which isn't copied, or in other capitals gets a copy that names the file copied. A `graphql` entry's `examples` file points at its copy too, and a `python` entry keeps its `source`, a folder of the repository.
- Each [`html` folder](html-pages.md) whose files it copied is added to `html` again, in the version's folder, so its HTML files are pages in the version too.
- It writes `plainnib.json` back with two spaces for each level, keeping the other settings and their order.

`--default` makes the new version the default one, whose addresses have no prefix, for sites whose current docs are for a release that isn't out yet. A site without versions then names the current docs `next`, at `/next/`.

It refuses, and changes nothing, when:

- `versions/2.0/` is already there, `versions` lists the name already, or `plainnib.json` can't be read;
- the name breaks the rules in [Addresses](#addresses);
- a page or file of the default version would have an address starting with `/2.0/`, such as a folder `2.0/` at its top, which would stop the next build. It says so in the build's words, naming the file or folder to rename. With `--default`, the new version is the default, so the current docs, which it copies, are checked against the other versions' names, such as `next`;
- the site has no `versions` setting and `versions/` holds pages, which are pages of the current docs until there is one. Rename the folder first.

The files are copied into a hidden folder first, which takes the version's place once they are all there, so a copy that fails leaves nothing behind.

[Edit links](github.md#edit-links) on the new version's pages go to its copy in `versions/`, which is the file to change from then on.

On a large site, `plainnib dev --only-version 2.0` builds and serves only that version, at its own addresses, so you needn't wait for the others. Its version menu still lists them all.
