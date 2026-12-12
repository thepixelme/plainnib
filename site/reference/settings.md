---
description: The settings in plainnib.json.
---

# Settings

Settings live in `plainnib.json`, next to your pages. Every setting is optional.

```json
{
  "title": "My Project",
  "description": "Everything you need to use My Project.",
  "url": "https://example.github.io/my-project/",
  "logo": { "light": "images/logo.svg", "dark": "images/logo-dark.svg" },
  "image": "images/preview.png",
  "github": { "repo": "example/my-project", "edit": true },
  "links": [{ "text": "Blog", "href": "https://example.com/blog" }],
  "banner": { "text": "Version 2 is out.", "href": "/changelog/", "id": "v2" },
  "theme": { "accent": { "light": "#0b6bcb", "dark": "#58a6ff" } },
  "lastUpdated": true,
  "pageHistory": true,
  "pageActions": true,
  "codeCopy": true,
  "imageZoom": true,
  "search": { "server": false },
  "feedback": { "github": true },
  "frontmatter": "frontmatter.schema.json",
  "openapi": [{ "file": "api/openapi.yaml", "folder": "reference/api" }],
  "i18n": { "defaultLanguage": "en", "languages": ["en", "vi"], "text": "i18n/text.json" },
  "credit": true
}
```

| Setting | Default | What it does |
|---|---|---|
| `title` | `Documentation` | The site's name, in the header and every page title |
| `description` | none | A summary for the home page, `llms.txt` and search engines |
| `url` | none | Where the site will live. Gives `llms.txt`, the Markdown copies and the MCP tools full URLs, sets the sub-path, such as `/my-project/`, and turns on the "Open in" links |
| `logo` | none | An image shown before the title, and used as the page icon. A path in your content folder, or a full URL; or `{"light": …, "dark": …}` for one per mode |
| `image` | none | The picture shown when a link to a page is shared: a file in the content folder, or a full `https://` address. A page can set its own; see [Link previews](../guides/home-and-look.md#link-previews) |
| `socialImages` | `false` | `true` draws a 1200 × 630 picture for each page without an `image` of its own, with the logo, the site's and page's titles and the page's description, when the site is built. Needs `url` and the [`takumi-js` package](#optional-packages). Its font draws Latin letters; for other scripts, name font files in the content folder: `{"font": "fonts/NotoSansJP.ttf"}`, or a list. See [Pictures drawn for each page](../guides/home-and-look.md#pictures-drawn-for-each-page) |
| `github` | none | The repository's address adds a GitHub link to the header. `{"repo": "owner/name", …}` can also add edit links and the star count; see [GitHub and page history](../guides/github.md) |
| `links` | none | Links in the header, and in the menu on phones: a list of `{"text": …, "href": …}` |
| `banner` | none | A message above the header on every page: `{"text": …}`, with an optional `href`, and an `id` that lets readers close it |
| `theme` | `airy` | The site's [theme](../guides/themes.md): `"airy"`, a sample theme's short name such as `"mono"`, an npm package such as `"@acme/docs-theme"`, or a folder such as `"./brand"`. Or an object: `{"name": …, "accent": …, "fonts": …, "mode": …, "switch": …}` |
| `theme.accent` | The theme's. Airy's is `#047857`, and `#8ccaa6` in dark mode | The colour of links, the current page and buttons, applied after the theme: `"#0b6bcb"`, or `{"light": …, "dark": …}`. Each colour is written `#rgb` or `#rrggbb` |
| `theme.fonts` | `true` | `false` uses the fonts of the reader's computer, and serves none of the fonts the theme's `theme.json` names |
| `theme.mode` | `system` | Where a reader who hasn't chosen starts: `"light"`, `"dark"`, or `"system"`, which follows the reader's computer. See [Light and dark mode](../guides/home-and-look.md#light-and-dark-mode) |
| `theme.switch` | `["light", "system", "dark"]` | The modes the header's switch offers, shown in that order. With one, there is no switch |
| `frame` | `docs` | The layout of the frame around every page: `"docs"`, `"notebook"`, `"spacious"`, `"glass"` or `"flux"`. In `docs`, the sidebar's tabs are in the header; `{"name": "docs", "tabs": "sidebar"}` keeps them in the sidebar, under a switcher, and `{"name": "notebook", "tabs": "header"}` puts them in a second row of the header. See [Layouts](../guides/home-and-look.md#layouts) |
| `styles` | none | Stylesheets of your own, linked from every page after plainnib's: a list of CSS files in the content folder, such as `["theme/site.css"]`. See [Your own styles and scripts](../guides/home-and-look.md#your-own-styles-and-scripts) |
| `scripts` | none | Scripts of your own, loaded as modules on every page after plainnib's: a list of `.js` or `.mjs` files in the content folder, such as `["theme/site.js"]` |
| `lastUpdated` | `false` | Shows the day each page was last committed to git |
| `pageHistory` | `false` | Shows who changed each page, and its last 10 changes, from git. See [Page history](../guides/github.md#page-history) |
| `pageActions` | `true` | Shows "Copy Markdown", "Open in ChatGPT" and "Open in Claude" under each page's title |
| `codeCopy` | `true` | Gives every code block a button that copies its code. Set it to `false` to remove the buttons |
| `imageZoom` | `true` | Opens an image shown smaller than its file at full size when it is clicked. Set it to `false` to turn this off |
| `math` | `false` | Draws TeX between dollar signs, `$…$` in a line and `$$` on lines of their own, and in `math` code blocks, as math when the site is built. Needs the [`temml` package](#optional-packages). See [Math](../guides/math.md) |
| `mermaid` | `false` | Draws `mermaid` code blocks as diagrams, with Mermaid in the reader's browser; without JavaScript they show as code. Needs the [`mermaid` package](#optional-packages). See [Diagrams](../guides/diagrams.md) |
| `search` | `{"server": false}` | `{"server": true}` sends each search to a [search endpoint](../guides/search.md#a-search-endpoint) instead of downloading the index, and `{"server": "https://…"}` to [your own search address](../guides/search.md#your-own-search-address). `{"service": {"name": "meilisearch", …}}` searches through [Algolia, Meilisearch or Typesense](../guides/search.md#search-services) |
| `webmcp` | `false` | **Experimental.** `true` offers [the MCP server's tools](../guides/ai-agents.md#the-mcp-server), and one that opens a page, to the AI agent in the reader's browser, through WebMCP, which no browser offers to everyone yet. `{"trialTokens": ["…"]}` also writes Chrome's and Edge's origin trial tokens into every page. See [WebMCP](../guides/ai-agents.md#webmcp-tools-for-the-agent-in-the-browser) |
| `feedback` | none | Asks "Was this page helpful?" under each page: `{"url": …}` posts the answer to your own address, and `{"github": true}` opens a GitHub issue with it. See [Feedback](../guides/feedback.md) |
| `frontmatter` | none | A JSON Schema that each page's frontmatter is checked against: the path of a JSON or YAML file in the content folder, or the schema itself. See [Your own keys](../guides/writing-pages.md#your-own-keys) |
| `openapi` | none | Makes API reference pages from OpenAPI files: a list of entries, described [below](#openapi) |
| `asyncapi` | none | Makes pages from AsyncAPI files: a list of entries, described [below](#asyncapi) |
| `graphql` | none | Makes pages from GraphQL schemas: a list of entries, described [below](#graphql) |
| `python` | none | Makes pages from Python packages, from griffe's JSON: a list of entries, described [below](#python) |
| `html` | none | Folders in the content folder whose `.html` files become pages instead of being copied, such as `["reports"]`. Each file is rewritten from a list of allowed tags, so scripts, styles and the like never reach the site. Needs the [`parse5` package](#optional-packages). See [HTML pages](../guides/html-pages.md) |
| `typeSources` | none | Folders besides the content folder whose TypeScript files [`<AutoTypeTable>`](../guides/typescript.md#generated-type-tables) may read, such as a package's own source: `["../src"]`. Each is written relative to `plainnib.json`, and must be there. See [Where types are read from](../guides/typescript.md#where-types-are-read-from) |
| `i18n` | none | Makes the site in several languages, or in one that isn't English: described [below](#i18n). See [Translations](../guides/translations.md) |
| `versions` | none | Keeps the docs of several versions of your project in one site, each in a folder of `versions/`, with a menu to move between them: a list of entries, newest first, such as `[{"name": "2.0"}, {"name": "1.x"}]`. See [Versions](../guides/versions.md) |
| `credit` | `true` | Shows "Built with plainnib" in the footer and a `generator` tag in each page. Set it to `false` to remove both |

Without `url`, links in `llms.txt` and the Markdown copies are paths, and `build` prints a note saying so. Link previews then have no picture, and [changelog pages](../guides/changelog.md) no feed. A `javascript:` link in `links`, `banner` or `github` stops the build, since it would be on every page. [Home page and look](../guides/home-and-look.md) shows the logo, links, banner and accent in use, and [Themes](../guides/themes.md) the themes.

## Optional packages

Five settings, and the [TypeScript features](../guides/typescript.md), use a package that plainnib doesn't install. A site that uses one installs its package itself:

| Used by | Package | Versions that work | Install it with |
|---|---|---|---|
| `math` | `temml` | 0.14.0 or a newer 0.14.x | `npm i -D temml@^0.14.1` |
| `mermaid` | `mermaid` | 12.0.0 or a newer 12.x | `npm i -D mermaid@^12.4.1` |
| `socialImages` | `takumi-js` | 2.22.0 or a newer 2.x | `npm i -D takumi-js@^2.22.1` |
| `graphql`, for a schema in a `.graphql` or `.gql` file, and for `examples` | `graphql` | 17.0.0 or a newer 17.x | `npm i -D graphql@^17.1.0` |
| `html` | `parse5` | 8.0.0 or a newer 8.x | `npm i -D parse5@^8.1.1` |
| `ts2js` and `twoslash` code blocks, and `<AutoTypeTable>` | `typescript` | 7.1.0 or a newer 7.x, and their release candidates, such as 7.1.1-rc and 7.1.2-rc.1 | `npm i -D typescript@^7.1.1-rc` |

A newer major version, such as Mermaid 13, may change what plainnib relies on, so it isn't used until a version of plainnib is made for it. For a package whose version starts with `0.`, such as Temml, a new minor version, such as 0.15, counts as a major one. Pre-releases, such as `12.5.0-rc.1`, aren't used either, except TypeScript's release candidates: on 10 December 2026, TypeScript 7.1 is still a release candidate, and the command above installs its release once there is one. A release candidate's version ends in `-rc`, or `-rc.` and a number. TypeScript's betas and nightly builds aren't used.

### Where to install them

Install the package in the site's project: the nearest folder at or above the content folder that has a `package.json`. Use npm or another package manager that makes a `node_modules` folder. The build looks for the package as Node would from the project's folder: in its `node_modules`, then in the `node_modules` of each folder above it. When it isn't there, the build looks beside plainnib itself, so a package installed in the same place as plainnib is found too. [Theme packages](../guides/themes.md#choosing-a-theme), such as `@plainnib/theme-mono`, are found the same way.

```text
shop/
├── package.json      the project, where you run npm i -D
├── node_modules/     where the packages are found
└── docs/             the content folder
    └── plainnib.json
```

The build never uses a `node_modules` folder inside the content folder, unless the content folder is the project itself, with its own `package.json`. Such a folder isn't part of the site, and a package put there, by a pull request say, isn't one the project installed, so the build doesn't run it. Without a `package.json` at or above the content folder, packages are looked for only beside plainnib.

When the content folder is the project, its `package.json`, `package-lock.json`, `npm-shrinkwrap.json`, `yarn.lock`, `pnpm-lock.yaml`, `bun.lock` and `bun.lockb` aren't published with the site. Only those at the top of the content folder are left out.

### When a package is looked for

A package is looked for only when its setting is on. TypeScript has no setting: it is looked for when a page first uses a feature that needs it, so a site that uses none never looks for it. For `socialImages`, only `build` needs Takumi, since it draws the pictures: `dev` and the [MCP server](../guides/ai-agents.md#the-mcp-server) don't look for it, and `check` uses it only when it is installed, for its warnings about characters no font draws.

Missing, of a version that doesn't work, or damaged, the package stops the build, with a message naming the setting, where it looked, and the command to run and the folder to run it in:

```text
error: Math needs the package temml 0.14.0 or a newer 0.14.x, because plainnib.json has "math": true, but it isn't installed: it was looked for from /projects/shop, which holds the site's package.json, and beside plainnib. To install it, run this in /projects/shop: npm i -D temml@^0.14.1
```

For TypeScript, the message names the page and line that need it in place of the setting, such as ``because guide.md:12 has a `ts ts2js` block``.

Without a `package.json`, the message says to make one in the folder above the content folder, with `npm init -y`, then install the package there.

plainnib doesn't list these packages as dependencies, not even optional ones, so a site that doesn't use them downloads nothing more.

## Dates from git

With `"lastUpdated": true`, the build runs one `git log` over the content folder and shows "Last updated 8 December 2026" under each page. The date is also in `/_plainnib/pages.json`.

- A page not committed yet has no date.
- The day is counted in UTC, so every computer builds the same page.
- Without git, or outside a repository, the build warns and leaves the dates out.
- In a shallow clone, which holds only the latest commits, dates can be wrong, and the build warns. In GitHub Actions, set `fetch-depth: 0` on `actions/checkout`.

With `"pageHistory": true`, the same `git log` gives each page's history. See [Page history](../guides/github.md#page-history).

## openapi

Each entry of `openapi` makes the pages for one OpenAPI file. [API reference pages](../guides/api-reference.md) shows what they hold.

```json
{
  "openapi": [
    { "file": "api/openapi.yaml", "folder": "reference/api" },
    { "file": "api/admin.json", "folder": "reference/admin-api", "per": "operation", "tryIt": false }
  ]
}
```

| Key | Default | What it does |
|---|---|---|
| `file` | none, required | The OpenAPI 3.0 or 3.1 file, in JSON or YAML, written relative to the content folder |
| `folder` | none, required | The folder the pages go in, relative to the content folder |
| `per` | `"tag"` | `"tag"` makes one page per tag; `"operation"` makes one page per operation |
| `tryIt` | `true` | `false` leaves out the "Try it" panel |
| `overview` | `false` | `true` adds a page called "Overview" at the top of the folder: the API's version, description and servers, and a link to each of its pages |

`file` and `folder` must be inside the content folder. An entry with another key, or a path that leaves the content folder, stops the build.

## asyncapi

Each entry of `asyncapi` makes the pages for one AsyncAPI file. [AsyncAPI pages](../guides/asyncapi.md) shows what they hold.

```json
{
  "asyncapi": [
    { "file": "api/events.yaml", "folder": "reference/events" },
    { "file": "api/rides.json", "folder": "reference/rides", "per": "tag" }
  ]
}
```

| Key | Default | What it does |
|---|---|---|
| `file` | none, required | The AsyncAPI 3 file, such as 3.0 or 3.1, in JSON or YAML, written relative to the content folder |
| `folder` | none, required | The folder the pages go in, relative to the content folder |
| `per` | `"operation"` | `"operation"` makes one page per operation; `"tag"` makes one page per tag |

`file` and `folder` must be inside the content folder. An entry with another key, or a path that leaves the content folder, stops the build.

## graphql

Each entry of `graphql` makes the pages for one GraphQL schema. [GraphQL pages](../guides/graphql.md) shows what they hold.

```json
{
  "graphql": [
    { "file": "api/schema.graphql", "folder": "reference/graphql", "examples": "api/examples.graphql", "types": true, "tryIt": "https://api.example.com/graphql" },
    { "file": "api/admin.json", "folder": "reference/admin-graphql" }
  ]
}
```

| Key | Default | What it does |
|---|---|---|
| `file` | none, required | The schema, written relative to the content folder: GraphQL's own language in a `.graphql` or `.gql` file, which needs the [`graphql` package](#optional-packages), or an introspection result in a `.json` file |
| `folder` | none, required | The folder the pages go in, relative to the content folder |
| `examples` | none | A `.graphql` file of named operations, each the example on the pages of the fields it selects. Needs the [`graphql` package](#optional-packages) |
| `types` | `false` | `true` makes a page for each of the schema's types |
| `tryIt` | none | The address the "Try it" panel sends queries to: a full `https://` address, or `http://localhost` for testing. Without it, there is no panel |

`file`, `folder` and `examples` must be inside the content folder. An entry with another key, or a path that leaves the content folder, stops the build. `plainnib version` copies the schema and its examples file into the version.

## python

Each entry of `python` makes the pages for one Python package, from the JSON that [griffe](https://mkdocstrings.github.io/griffe/) writes about it. [Python pages](../guides/python.md) shows how to make the file and what the pages hold.

```json
{
  "github": { "repo": "owner/name" },
  "python": [
    { "file": "api/mypackage.json", "folder": "reference/python", "source": "src" }
  ]
}
```

| Key | Default | What it does |
|---|---|---|
| `file` | none, required | griffe's JSON for the package, made with `griffe dump mypackage --full`, written relative to the content folder. The site never serves it |
| `folder` | none, required | The folder the pages go in, relative to the content folder |
| `source` | `""` | The folder in the repository that holds the package, such as `"src"`, for links to the source on GitHub. `""` is the repository's top |
| `private` | `false` | `true` shows names that start with `_`, which are left out by default |

`file` and `folder` must be inside the content folder, and `source` inside the repository. An entry with another key, or a path that leaves those, stops the build. Links to the source need [`github`](../guides/github.md) to name a repository. `plainnib version` copies the file into the version.

## i18n

`i18n` names the languages of the site and how its files say theirs. [Translations](../guides/translations.md) shows it in use.

```json
{
  "i18n": {
    "defaultLanguage": "en",
    "languages": ["en", "vi", "ja"],
    "parser": "dot",
    "names": { "vi": "Tiếng Việt" },
    "text": "i18n/text.json"
  }
}
```

| Key | Default | What it does |
|---|---|---|
| `defaultLanguage` | none, required | The language of files that don't name one. Its pages' addresses have no language in front |
| `languages` | none, required | Every language, the default one included, as codes such as `vi`, `pt-BR` or `zh-Hans` |
| `parser` | `"dot"` | `"dot"`: a translation sits beside its page, `install.vi.md` beside `install.md`. `"dir"`: each language has a folder, `en/install.md` and `vi/install.md` |
| `names` | none | Each language's name. Without one, a language is called by its own name for itself, such as "日本語" for `ja` |
| `text` | none | The [interface's words](../guides/translations.md#the-interface-in-each-language) in each language: `{"vi": {"toc.title": "Trên trang này"}}`, or the path of a JSON or YAML file in the content folder that holds them |

Another key, a code that isn't a language code, or a `defaultLanguage` that isn't in `languages` stops the build.
