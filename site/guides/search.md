---
description: Search that works on any static host, and a search endpoint for large sites.
---

# Search

Open search with the button in the header, the `/` key, or Ctrl K (⌘ K on a Mac). Results show the page, the section and a snippet, and lead straight to the heading. Use the arrow keys and Enter to pick one.

## Searching one tab

When the site has [tabs](sidebar.md#tabs), the search dialog has a button for each, plus "All". It starts on the tab of the page you're on, so a reader in the help center searches the help center first.

## How it works

When the site is built, each page is split into sections, one per heading, and indexed with [MiniSearch](https://github.com/lucaong/minisearch). The index is written once, to `/_plainnib/search.json`. The browser loads it the first time someone searches, and searches without a server. Searches match the starts of words and allow small typos. A single letter matches the starts of words only as the last word, the one being typed; earlier in a query it must be a whole word. A query's first 20 words are searched, and the rest left out.

[Math](math.md) is left out of the index, so a formula isn't found by its TeX. A [diagram](diagrams.md) is indexed as its Mermaid source, so a word in it, such as a box's label, finds its page. [TypeScript code](typescript.md#markdown-copies-search-and-agents) is indexed as its Markdown copy has it: both tabs of a JavaScript tab set, a hover info block with its `^?` answers and errors, and a generated type table's rows.

The [MCP server](ai-agents.md) reads the same index, so agents and people get the same results, and agents can limit a search to one tab too.

## In several languages

On a site with [translations](translations.md#search-in-each-language), each language has its own index, such as `/_plainnib/search.vi.json`, and readers search only their language's pages. Accents are ignored, so `duong` finds `đường`, and Chinese, Japanese and Thai are matched by pairs of characters, since they don't put spaces between words.

## Versions

On a site with [versions](versions.md#search-and-agents), readers search only the version they are reading. Each version has its own index for each language, beside the default version's: `/_plainnib/versions/1.x/search.json`, and with translations `/_plainnib/versions/1.x/search.vi.json`. The default version's are `/_plainnib/search.json` and the rest, as on a site without versions.

## A search endpoint

On a large site, the index is large too, and a reader downloads all of it before their first result. With a search endpoint, each search asks a server instead, and the index isn't downloaded:

```json
{ "search": { "server": true } }
```

With this setting, the browser sends each search to `/_plainnib/search`. If the endpoint fails, by not answering within 3 seconds or answering with an error, the browser stops asking it for the rest of the visit, and downloads the index and searches it as before. The index is built either way, so a site built with the setting still searches on a host with no endpoint, after one failed request.

These answer the endpoint:

- `plainnib serve`, for a site built with the setting. It prints the endpoint's address when it starts.
- `plainnib dev`, from the latest build, while the setting is on.
- `createDocsSearchHandler`, on hosts that run functions. [Vercel](../deploy/vercel.md) has a complete setup.

```js
import { createDocsSearchHandler } from 'plainnib';

export default createDocsSearchHandler({ site: 'dist' });
```

`site` is a built folder shipped with the function, or your site's address. The handler takes a web `Request` and returns a `Response`. It reads only the query, so you can send any path to it, but the browser asks `_plainnib/search` under the site's address.

### What it answers

`GET /_plainnib/search?q=copy+button&limit=1` answers with JSON, best results first:

```json
{
  "results": [
    {
      "path": "guides/writing-pages",
      "anchor": "the-copy-button",
      "section": "guides",
      "title": "Writing pages",
      "heading": "The copy button",
      "url": "/guides/writing-pages/#the-copy-button",
      "snippet": "Each code block has a button that copies its code as shown…",
      "terms": ["copy", "button"]
    }
  ]
}
```

`section` is the page's top-level folder, and `terms` are the words of the page that matched.

| Parameter | What it does |
|---|---|
| `q` | The words to search for, up to 200 characters. Required |
| `limit` | How many results to give, from 1 to 20. The default is 10, as many as the search dialog shows |
| `section` | A top-level folder's name, such as `guides`, to search only that folder |
| `lang` | On a site with [translations](translations.md), the language to search, such as `vi` |
| `version` | On a site with [versions](versions.md), the version to search, such as `1.x`. Without it, the default version. A version on a site of its own, with `url`, gets status 400, with its address |

- Each parameter can be given once. A bad parameter gets status 400, and an index that can't be read status 500, each with an `error` in plain words.
- It answers `GET` and `HEAD` requests only.
- Answers are marked not to be cached, and have no CORS headers, so other sites' pages can't read them. A request that a browser marks as coming from another site's page is refused.
