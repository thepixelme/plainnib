---
title: Translations
description: The same docs in several languages, each with its own addresses, sidebar, search, interface words and files for agents.
---

With the `i18n` setting, a site holds its pages in several languages. Readers switch between them with a menu in the header, and each language has its own addresses, sidebar, search, `llms.txt` and words for the buttons and labels. A page not translated yet is shown in the default language, with a notice, until it is.

```json title="plainnib.json"
{
  "i18n": {
    "defaultLanguage": "en",
    "languages": ["en", "vi"],
    "names": { "vi": "Tiếng Việt" },
    "text": "i18n/text.json"
  }
}
```

| Key | Default | What it does |
|---|---|---|
| `defaultLanguage` | none, required | The language of files that don't name one. Its pages' addresses have no language in front |
| `languages` | none, required | Every language, the default one included, as codes |
| `parser` | `"dot"` | Where translations go: `"dot"` beside their pages, or `"dir"` in a folder for each language. See [below](#where-translations-go) |
| `names` | none | Each language's name, such as `{"vi": "Tiếng Việt"}`. See [Dates and language names](#dates-and-language-names) |
| `text` | none | The interface's words in each language: an object, or the path of a JSON or YAML file in the content folder. See [The interface in each language](#the-interface-in-each-language) |

A code is a language in 2 or 3 small letters, then optionally a script and a region: `vi`, `ja`, `pt-BR`, `zh-Hans`, `zh-Hant-TW`, `es-419`. Codes become part of addresses, so a code written another way, such as `VI` or `pt-br`, stops the build, as does a code listed twice. Any other mistake in the setting stops it too, with a message saying what to write.

## Where translations go

### Beside each page

With `"parser": "dot"`, the default, a translation sits beside its page, with the language's code before the extension:

```text
docs-site/
  plainnib.json
  _meta.json
  _meta.vi.json       the top folder, in Vietnamese
  index.md            at /
  index.vi.md         at /vi/
  guides/
    _meta.json
    _meta.vi.json
    install.md        at /guides/install/
    install.vi.md     at /vi/guides/install/
    diagram.svg       shared by both
```

- A file without a language in its name is in the default language. A name with another word before the extension, such as `notes.v2.md`, is the page `notes.v2`, since `v2` isn't one of the languages.
- `install.en.md`, with the default language's code, is the default language's page too. With `install.md` beside it, the build stops.
- Images and other files are shared: `./diagram.svg` in `install.vi.md` is the same file as in `install.md`.

### A folder for each language

With `"parser": "dir"`, each language has a folder at the top of the content folder, and a translation has the same path in its language's folder:

```text
docs-site/
  plainnib.json
  logo.svg            outside the language folders: at /logo.svg
  en/
    _meta.json
    index.md          at /
    guides/
      install.md      at /guides/install/
      diagram.svg     at /guides/diagram.svg
  vi/
    _meta.json
    index.md          at /vi/
    guides/
      install.md      at /vi/guides/install/
      diagram.svg     at /vi/guides/diagram.svg
```

- Each language's `_meta.json` files go in its folder. A `_meta.json` outside the language folders is ignored, with a warning.
- A page outside the language folders stops the build. Other files there, such as the logo above, are served where they are.
- Images and other files move with their language's pages, so links to them keep working: `en/guides/diagram.svg` is served at `/guides/diagram.svg`, and `vi/guides/diagram.svg` at `/vi/guides/diagram.svg`. Two files served at one address, such as `en/logo.svg` and `logo.svg`, stop the build.
- [API reference pages](api-reference.md) go in the default language's folder: `"folder": "en/api"`.

## Addresses

The default language's pages have no language in their addresses: `/guides/install/`. The others start with their code: `/vi/guides/install/`, and the Vietnamese home page is `/vi/`.

A translation always has its original's address, in its language, so `slug` in a translation stops the build; set it in the original to move both. A page written in one language only, such as `tips.vi.md` with no `tips.md`, isn't a translation, and can set its own `slug`.

Since the codes start addresses, a page or folder in the default language can't be named like a language, in any capitals: `JA.md`, a folder `vi/` (in the dir layout, `en/vi/`), or `slug: vi` stops the build.

## The sidebar in each language

Each language has its own sidebar: the default language's folders and pages, each page in that language, and the pages written only in it. `_meta.vi.json` beside `_meta.json` gives the folder's label and order in Vietnamese; in the dir layout, that is `vi/…/_meta.json`. Each key it leaves out comes from the default language's file, so this keeps the English order:

```json title="guides/_meta.vi.json"
{ "title": "Hướng dẫn" }
```

`pages` names pages by their file name without the language: `install` for `install.vi.md`. A language with no `_meta` files of its own has the default language's labels and order. `_meta.json` and `_meta.en.json` for the same folder, when `en` is the default language, stop the build.

## Pages not translated yet

Every page in the default language has an address in each language, the home page and API pages included. Until a page is translated, its address shows the original, under a notice in the reader's language:

> This page hasn't been translated into Tiếng Việt yet, so it shows the English version.

On that page:

- the header, sidebar and buttons are in the reader's language. The content is in the original's, and so are the words plainnib adds to it, such as a note's label;
- with `url` in [the settings](../reference/settings.md), a canonical link points search engines at the original;
- "Copy Markdown" copies the original's Markdown;
- the edit link, "Last updated" and history are the original's.

The copy is left out of its language's search, `llms.txt`, `llms-full.txt`, Markdown copies and `/_plainnib/pages.json`, which hold only real translations. Its warnings are the original's, given once.

A page written only in Vietnamese can't take the address where an English page waits for its translation. The build stops, and says to name it as that page's translation, or to rename it.

## Links

Write links as the default language's pages do, to the original's file, `./setup.md`, or its address, `/guides/setup/`. In a Vietnamese page, each goes to that page in Vietnamese, translated yet or not. In the dir layout, a link in `vi/guides/install.md` to `./setup.md` works before `vi/guides/setup.md` is written.

- A page written only in Vietnamese can be linked by its address without the prefix, `/guides/tips/`, and, beside its pages, by its file name without the language, `./tips.md`.
- A link to another language's file or address, such as `./install.ja.md` or `/ja/guides/install/`, goes to that language. A link to the default language's page always goes to the reader's language, so a translation can't link to its original: the language menu leads there.
- On a page not translated yet, a link to a heading goes to the original of the linked page when its translation lacks that heading.
- The site's title in the header, and the previous and next links, stay in the reader's language too.

## The language menu

The header has a menu with the reader's language, listing each language by its own name. Each item links to the page the reader is on, in that language; on a page written only in one language, the others link to their home pages. The menu is a `<details>` element with plain links, so it works without JavaScript. With JavaScript, it also closes on Escape and on a click elsewhere. On phones, it's in the menu drawer.

The "not found" page is in the default language, and has no menu.

## For search engines

Each page's `<html lang>` is its language. A page with translations lists each of them in its `<head>`, with `<link rel="alternate" hreflang="…">`, and the default language's version again as `x-default`, so search engines can send readers to their language. Pages not translated yet aren't listed, and a page in one language only has none. With `url` set, the links are full addresses; without it, paths.

## Dates and language names

Dates are written the way the page's language writes them, with the date formatting built into Node: `8 December 2026` in English, `8 tháng 12, 2026` in Vietnamese and `2026年12月8日` in Japanese. The day is still the UTC day, as without translations, and a language Node doesn't know gets English dates. Changelog dates follow too, and so do the lists of names in [page history](github.md#page-history): "Ann, Bob và Cy".

Each language is named in itself: `vi` is "Tiếng Việt", `ja` is "日本語" and `pt-BR` is "Português (Brasil)". These names are used in the language menu, the notice on untranslated pages, the `llms.txt` files and the MCP tools' answers. `names` sets others, and a code that Node doesn't know is shown as the code.

## The interface in each language

plainnib writes words of its own into pages: "On this page", the search box, "Copy Markdown", the feedback buttons, a note's label and the rest. English is built in. `text` gives them in other languages, as an object in the settings or the path of a JSON or YAML file in the content folder, written relative to it:

```json title="i18n/text.json"
{
  "vi": {
    "toc.title": "Trên trang này",
    "search.button": "Tìm kiếm",
    "page.lastUpdated": "Cập nhật lần cuối {date}"
  },
  "ja": {
    "toc.title": "このページの内容"
  }
}
```

- `{date}` and the other names in braces mark where plainnib puts a value. A string can use the names its English one has; another is a warning, since nothing fills it in.
- A string a language lacks is shown in English. Each language that lacks some gets one warning, naming them all.
- A string that only an optional feature shows is asked for only when the feature is on: `diagram.failed` only with `mermaid`. A site that doesn't use the feature can leave it out without a warning. The [TypeScript features](typescript.md) have no setting, so their strings are asked for once a page uses them: `code.typescript` and `code.javascript` once a page has a `ts2js` block, and `code.type` and `code.error` once one has a `twoslash` block. The `graph.` strings are asked for once a page has a [graph of the pages](components.mdx#a-graph-of-the-pages), `sections.label`, the name screen readers hear for the row of tabs in the header, only with [`"tabs": "header"`](home-and-look.md#layouts) in `frame`, and the `version.` strings only with [`versions`](versions.md).
- A key plainnib doesn't know, such as a misspelt one, is a warning, and so are strings for a code that isn't in `languages`.
- A site with `i18n` and no `text` gets one warning for each language that isn't English, so `--strict` fails until the strings are given.
- English needs nothing, but `text` can change its words too: `"en": {"toc.title": "Contents"}`. Codes such as `en-GB` count as English, so they get no warning for missing strings.
- The browser scripts' words, such as "Copied" and "Sending…", come with each page, so they change with the page's language.
- A setting or file of the wrong shape stops the build, saying what to write.

### Every string

These are the keys, with their English. Some are read only by screen readers, such as `header.links`.

**The header, the menus and the sidebar**

| Key | English |
|---|---|
| `header.skip` | Skip to content |
| `header.links` | Links |
| `menu.open` | Open the menu |
| `menu.close` | Close the menu |
| `sidebar.label` | Pages |
| `sections.switch` | Switch section: {section} |
| `sections.otherPages` | All other pages |
| `sections.label` | Sections |
| `breadcrumbs.label` | Breadcrumbs |
| `banner.close` | Close this message |
| `theme.label` | Colour theme |
| `theme.light` | Light |
| `theme.system` | Same as the system |
| `theme.dark` | Dark |
| `language.menu` | Language: {language} |
| `version.menu` | Version: {version} |
| `link.newTab` | (opens in a new tab) |
| `github.stars` | stars |

**Search**

| Key | English |
|---|---|
| `search.button` | Search |
| `search.label` | Search the docs |
| `search.close` | Close search |
| `search.in` | Search in |
| `search.all` | All |
| `search.results` | Results |
| `search.noResults` | No results for “{query}” |
| `search.noResultsIn` | No results for “{query}” in {section} |
| `search.unavailable` | Search is not available right now. |

**Around the page**

| Key | English |
|---|---|
| `toc.title` | On this page |
| `page.copyMarkdown` | Copy Markdown |
| `page.openIn` | Open in {app} |
| `page.edit` | Edit this page on GitHub |
| `page.lastUpdated` | Last updated {date} |
| `page.untranslated` | This page hasn't been translated into {language} yet, so it shows the {original} version. |
| `version.unreleased` | This page is for {version}, which isn't released yet. The current version is {current}. |
| `version.unmaintained` | This page is for {version}, which is no longer maintained. The current version is {current}. |
| `pager.label` | Previous and next pages |
| `pager.previous` | Previous |
| `pager.next` | Next |
| `history.title` | History |
| `history.people` | Changed by {names}. |
| `history.by` | by {name} |
| `footer.credit` | Built with {product} |

**Feedback**

| Key | English |
|---|---|
| `feedback.question` | Was this page helpful? |
| `feedback.yes` | Yes |
| `feedback.no` | No |
| `feedback.comment` | Anything to add? |
| `feedback.optional` | (optional) |
| `feedback.send` | Send |
| `feedback.openIssue` | Open an issue on GitHub |
| `feedback.issueNote` | Your answer fills in a new issue. Nothing is sent until you submit it on GitHub. |
| `feedback.issueOpened` | The issue form opened on GitHub in a new tab. Submit it there to send your feedback. |
| `feedback.sending` | Sending… |
| `feedback.thanks` | Thank you for your feedback. |
| `feedback.failed` | Your feedback wasn't sent. Please try again in a moment. |

**In the page's content**

| Key | English |
|---|---|
| `heading.link` | Link to this section |
| `code.copy` | Copy code |
| `code.typescript` | TypeScript |
| `code.javascript` | JavaScript |
| `code.type` | Type |
| `code.error` | Error |
| `diagram.failed` | This diagram couldn't be drawn, so its source is shown. |
| `copy.done` | Copied |
| `copy.failed` | Couldn't copy |
| `zoom.close` | Close |
| `zoom.image` | Image |
| `callout.note` | Note |
| `callout.tip` | Tip |
| `callout.important` | Important |
| `callout.warning` | Warning |
| `callout.caution` | Caution |
| `callout.error` | Error |
| `callout.success` | Success |
| `typeTable.field` | Field |
| `typeTable.type` | Type |
| `typeTable.default` | Default |
| `typeTable.description` | Description |
| `typeTable.required` | required |
| `typeTable.deprecated` | deprecated |
| `graph.label` | A graph of the pages and the links between them |
| `graph.list` | Pages and their links |
| `graph.tooLarge` | There are too many pages here to draw a graph of them. |
| `graph.skip` | Skip the graph |

**The "not found" page**

| Key | English |
|---|---|
| `notFound.title` | Page not found |
| `notFound.text` | There is no page at this address. {home}, or search the docs. |
| `notFound.home` | Go to the home page |

### What stays in English

Some words aren't in the table yet, and stay in English in every language:

- [API reference](api-reference.md), [AsyncAPI](asyncapi.md), [GraphQL](graphql.md) and [Python](python.md) pages: their headings, such as "Parameters" and "Responses", and the "Try it" panel;
- [JSON Schema views](components.mdx#json-schema) and [MCP tool pages](mcp-tools.mdx);
- the fixed lines of the `llms.txt` files, and the MCP tools' answers.

## Search in each language

Each language has its own search index: `/_plainnib/search.json` for the default language, and `/_plainnib/search.vi.json` for Vietnamese. Readers search only their language's pages, and download only that language's index. Pages not translated yet are searched in the default language only.

- Accents are ignored in every language: `duong` finds `đường`, and `ø` and `ł` match `o` and `l`.
- Chinese, Japanese and Thai, written without spaces between words, are matched by overlapping pairs of characters, in the pages and in the query alike. This works the same in Node and in every browser.
- Pairs of characters make a larger index: a 1,000-page Japanese site's is about 10 MB compressed, downloaded on a reader's first search. For a large site in these languages, turn on the [search endpoint](search.md#a-search-endpoint), so readers download nothing.
- The [search endpoint](search.md#a-search-endpoint) takes the language as `lang`, such as `lang=vi`.

## llms files and the MCP server

Each language has its own files for AI tools:

- `/llms.txt` and `/llms-full.txt` hold the default language's pages, and `/vi/llms.txt`, `/vi/llms-full.txt` and `/vi/guides/llms-full.txt` hold the Vietnamese ones;
- each `llms.txt` says which language it lists, and links to the others' own;
- each translation has its Markdown copy at its address plus `.md`, such as `/vi/guides/install.md`, and its links go to that language's copies, or to the original's where the page isn't translated yet;
- `/_plainnib/pages.json` lists the languages, the default one first.

The [MCP server's](ai-agents.md#languages-and-variants) tools take a `language`, and work in the default language without it.

## A site in one language that isn't English

A site written in one other language needs only the `i18n` setting, with that language alone, and its strings:

```json title="plainnib.json"
{
  "i18n": {
    "defaultLanguage": "vi",
    "languages": ["vi"],
    "text": "i18n/vi.json"
  }
}
```

Its pages get `<html lang="vi">`, Vietnamese dates and the strings from `text`, the "not found" page included. Their addresses have no prefix, and with one language there's no language menu and no links to translations.

Without the `i18n` setting, every page is in English, and a file named like a translation, such as `install.vi.md`, is a page of its own.

## With page variants

Translations and [page variants](page-variants.md) work together: a translation in a `[name]` folder is made for each value, as its original is, and a page written for one value takes that value's address in every language, through its own translation or untranslated. See [With translations](page-variants.md#with-translations).
