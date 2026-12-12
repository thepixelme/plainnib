---
title: Sites from API files
description: A site made from OpenAPI, AsyncAPI or GraphQL files alone, with no content folder and no settings.
---

Give `dev`, `build`, `check` or `mcp` one or more API files in place of a folder, and plainnib makes a site of their pages alone. There is nothing to set up first:

```bash
npx plainnib dev api/openapi.yaml
npx plainnib build api/openapi.yaml api/events.yaml api/schema.graphql --title "Example APIs"
```

## The files it takes

plainnib tells what each file is from what it holds:

- an OpenAPI 3.0 or 3.1 file, in JSON or YAML, which starts with `openapi`;
- an AsyncAPI 3 file, such as 3.0 or 3.1, in JSON or YAML, which starts with `asyncapi`;
- a GraphQL schema in GraphQL's own language, in a `.graphql` or `.gql` file, which needs the [`graphql` package](../reference/settings.md#optional-packages);
- a GraphQL introspection result, in a `.json` file, which holds `__schema`.

A file that is none of these stops the command, with a message naming it. A folder still means a content folder, so name either one folder or one or more files: a folder and files together are refused.

## The pages

With one file, its overview is the home page, and its other pages follow it at the top of the site: `/orders/` rather than `/reference/api/orders/`. The site takes the file's title and description.

With several, each file gets a folder named after it, such as `shop/` for `shop.yaml`, and a [tab](sidebar.md#tabs) of its own in the sidebar. Two files with the same name get `shop/` and `shop-1/`. The home page lists the files, each with its title, its kind and its description, and the site takes the first file's title.

The pages are the ones an entry in the settings makes, shown in [API reference pages](api-reference.md), [AsyncAPI pages](asyncapi.md) and [GraphQL pages](graphql.md): an OpenAPI file gets a page per tag, each operation with its "Try it" panel; an AsyncAPI file a page per operation; and a GraphQL schema a page per operation and per type. Search, `llms.txt`, `llms-full.txt`, the Markdown copies and the [MCP server](ai-agents.md) work as on any site.

## What is read

Only the files named, and the files their `$ref`s point to, are read. Each `$ref` must stay inside the folder that holds the file named it started from, at every step: a file reached through a `$ref` is held to the same folder, so naming a second file in a folder above the first doesn't let the first one's `$ref`s reach further. A `$ref` that leaves the folder, through `..` or a link, is a warning naming the file and line, and isn't followed. Nothing else in the folder, such as Markdown pages, pictures, a `_components` folder or an `.env` file, is read or copied into the site, so a file can be built where it lives, among other things.

When the files are in different folders, messages name them from the nearest folder that holds them all, such as `api/openapi.yaml` and `events/events.yaml`.

## Title and settings

`--title` sets the site's title. Without it, the title comes from a `plainnib.json` beside the first file, if it gives one, or else from the first file.

That `plainnib.json`, when there is one, is read for the rest of the site's settings too, such as its address (`url`), its colour (`theme.accent`), and the header's `links`. Without a `url`, `llms.txt`, `llms-full.txt` and the Markdown copies use paths instead of full addresses, and the build says where to write one. Some of its settings are ignored, each with a warning:

- its `openapi`, `asyncapi` and `graphql` entries, since the files named are the site's;
- the settings that would read other files or make pages of their own, which need a content folder: `python`, `html`, `logo` and `image`, unless they are full web addresses, `styles`, `scripts`, `typeSources`, `frontmatter`, `i18n`, `versions`, the fonts of `socialImages`, and a `theme` that names a folder. A [theme](themes.md) installed as a package works.

## When to use a content folder

A site made from API files has only their pages. For guides beside the reference, pages of your own, translations or versions, make a content folder and name each API file in its [settings](../reference/settings.md#openapi), as [API reference pages](api-reference.md) shows.
