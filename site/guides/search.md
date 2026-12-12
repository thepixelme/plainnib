---
description: Search that works on any static host, a search endpoint for large sites, and search through Algolia, Meilisearch, Typesense or a search of your own.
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
- Answers are marked not to be cached, and have no CORS headers, so other sites' pages can't read them. A request that a browser marks as coming from another site's page is refused. To serve the docs site from another host, list it in `allowOrigins`, as [your own search address](#your-own-search-address) shows.

## Search services

A search service keeps the index on its own servers, and the browser asks it directly, with a key that can only search. plainnib works with [Meilisearch](https://www.meilisearch.com), [Typesense](https://typesense.org) and [Algolia](https://www.algolia.com). Set up the index, put its address and search-only key in `plainnib.json`, and upload the records each time you deploy.

```json
{
  "search": {
    "service": { "name": "meilisearch", "host": "https://search.example.com", "index": "docs", "searchKey": "…" }
  }
}
```

| Service | Settings |
|---|---|
| Meilisearch | `{"name": "meilisearch", "host": …, "index": …, "searchKey": …}`. `host` is the server's address, and `index` the index's name |
| Typesense | `{"name": "typesense", "host": …, "collection": …, "searchKey": …}`. `collection` is the name of an alias, which each upload points at a new collection |
| Algolia | `{"name": "algolia", "app": …, "index": …, "searchKey": …}`. `app` is the application ID |

`host` must be an `https://` address, or `http://localhost` for testing. Every page carries these settings, so the key in them must be one that can only search. The key that can write never goes in `plainnib.json`: the upload reads it from an environment variable.

The index is built either way, and agents never use the service: [the MCP server](ai-agents.md), WebMCP and the search endpoint search the site's own index. If the service fails, answers with a link to another site, or doesn't answer within 3 seconds, the browser stops asking it for the rest of the visit, and searches as it would without it: through the [search endpoint](#a-search-endpoint) with `"server": true` beside `service`, or else with the site's own index.

### Meilisearch

Make two keys with the master key: one that can only search the index, for `plainnib.json`, and one for the upload.

```bash
curl -X POST "$MEILISEARCH_URL/keys" -H "Authorization: Bearer $MEILI_MASTER_KEY" -H 'Content-Type: application/json' \
  --data '{"description": "Search the docs", "actions": ["search"], "indexes": ["docs"], "expiresAt": null}'

curl -X POST "$MEILISEARCH_URL/keys" -H "Authorization: Bearer $MEILI_MASTER_KEY" -H 'Content-Type: application/json' \
  --data '{"description": "Upload the docs", "actions": ["indexes.create", "indexes.get", "indexes.delete", "indexes.swap", "settings.update", "documents.add", "tasks.get"], "indexes": ["docs", "docs-plainnib-*"], "expiresAt": null}'
```

Each upload fills a new index, `docs-plainnib-` and the time, sets which fields are searched and filtered, then swaps it with `docs` in one step and deletes the old records. The upload key reaches only those indexes, and that is enough: Meilisearch shows the task that swaps them only to keys that reach every index, so the upload checks the swap by `docs` itself, which takes the new index's creation time. On the first upload, the new index is renamed to `docs`, which needs Meilisearch 1.18 or later; with an older server, make an empty index `docs` first, and the upload swaps instead. Settings changed by hand on `docs`, such as synonyms or ranking rules, aren't carried over. An index `docs-plainnib-` and a time that an upload left more than an hour earlier, as one stopped half-way does, is deleted by the next upload.

### Typesense

Make two keys with the admin key. The search-only key must reach the alias and the collections it points at:

```bash
curl -X POST "$TYPESENSE_URL/keys" -H "X-TYPESENSE-API-KEY: $TYPESENSE_ADMIN_KEY" -H 'Content-Type: application/json' \
  --data '{"description": "Search the docs", "actions": ["documents:search"], "collections": ["docs", "docs-plainnib-.*"]}'

curl -X POST "$TYPESENSE_URL/keys" -H "X-TYPESENSE-API-KEY: $TYPESENSE_ADMIN_KEY" -H 'Content-Type: application/json' \
  --data '{"description": "Upload the docs", "actions": ["collections:create", "collections:get", "collections:list", "collections:delete", "documents:import", "aliases:get", "aliases:upsert"], "collections": ["docs", "docs-plainnib-.*"]}'
```

Each upload makes a new collection, `docs-plainnib-` and the time, imports the records, points the alias `docs` at it, and removes the collection the alias pointed at before. It also removes collections named `docs-plainnib-` and a time that earlier uploads left, as two uploads at once can: those older than the one the alias pointed at, or more than an hour older than the upload, and never the one the alias points at. `collections:list` lets the key find them. Don't make a collection named `docs` yourself: the upload stops if one is there. Searches send `query_by=title,heading,text`. A Typesense server of your own must answer pages from other sites: see its `enable-cors` and `cors-domains` options. plainnib doesn't set a language on Typesense's fields, so Chinese, Japanese and Thai are better searched another way.

### Algolia

In the dashboard, under API Keys, use the Search API Key, or make a key with only the `search` ACL for the index. For the upload, make a key with the ACLs `addObject`, `deleteIndex`, `settings`, `editSettings` and `listIndexes`, for the indices `docs` and `docs_tmp_*`.

Each upload copies the live index's settings, synonyms and rules to a temporary index, `docs_tmp_` and the time, sets which fields are searched and filtered, adds the records, then moves it onto `docs` in one step. So what you set in the dashboard is kept. A temporary index `docs_tmp_` and a time that an upload left more than an hour earlier, as one stopped half-way does, is deleted by the next upload; `listIndexes` lets the key find it.

### Uploading the records

`plainnib search upload` reads the records from a built site, every language and version of it, and replaces the service's index, which readers keep searching until the new one takes its place. Run it in your deploy job, after the build, with the key that can write in an environment variable. In a GitHub Actions workflow, keep the key in the repository's secrets:

```yaml
      - run: npx plainnib build docs-site --strict
      - run: npx plainnib search upload dist --key-env MEILISEARCH_WRITE_KEY
        env:
          MEILISEARCH_WRITE_KEY: ${{ secrets.MEILISEARCH_WRITE_KEY }}
```

Run it after the step that deploys the site, if there is one, so results never lead to pages that aren't up yet. `--dry-run` says what it would upload, without a key. The [commands reference](../reference/commands.md#search-upload) has the details.

Each record is one section of a page, as the site's own index has it: `path`, `anchor`, `title`, `heading`, `url`, `section`, `text`, `lang`, the language, and `version`, the version's name, or `""` on a site without versions, plus an `id` made from them, which Algolia gets as `objectID`. `title`, `heading` and `text` are searched, in that order of weight, and `lang`, `version` and `section` filter the results. A version on a site of its own isn't uploaded.

### What the service sees

The service gets the same text as the site's own index, which anyone can download. The reader's browser asks the service directly, so the service sees each search as it is typed, the reader's IP address, and the docs site's address. Each search asks for the reader's language and version, and for the tab when they search one tab. The search-only key is in every page; anyone can use it to search the index, which holds only what the site shows.

## Your own search address

To search with a server of your own, give its address:

```json
{ "search": { "server": "https://search.example.com/docs" } }
```

The address must start with `https://`, or `http://localhost` for testing, and can't have a `?` or `#`. It can't be given with `service`.

The browser sends each search to the address as a plain `GET`, without cookies, even when the address is on the docs site's own host, with these parameters:

| Parameter | What it holds |
|---|---|
| `q` | The words, as the reader typed them |
| `limit` | `10`, as many results as the search dialog shows |
| `section` | The tab's top-level folder, such as `guides`, when the reader searches one tab |
| `lang` | The page's language, such as `vi`, on a site with [translations](translations.md), for languages other than the default one |
| `version` | The version's name, such as `1.x`, on a site with [versions](versions.md) |

It must answer within 3 seconds, with status 200 and JSON, sent with `Content-Type: application/json`. The answer has at most `limit` results, and with `section`, only results in that tab:

```json
{
  "results": [
    {
      "title": "Writing pages",
      "heading": "The copy button",
      "url": "/guides/writing-pages/#the-copy-button",
      "snippet": "Each code block has a button that copies its code as shown…",
      "terms": ["copy", "button"]
    }
  ]
}
```

| Field | What it holds |
|---|---|
| `title` | The page's title |
| `heading` | The heading of the section found, or `""` for the top of the page |
| `url` | Where the result leads: a path on the docs site, starting with `/` and with the site's sub-path, such as `/docs/guides/writing-pages/`. It can't hold tabs, line breaks or backslashes, which browsers read in ways that can lead to another site |
| `snippet` | A few words of the section, around what matched |
| `terms` | The words that matched, which the dialog marks in the snippet. It may be empty |

`path`, `anchor` and `section`, which the site's own endpoint gives, may be left out. The address is on another host, so each answer must allow the docs site's pages to read it, with the header `Access-Control-Allow-Origin` and the site's origin, such as `https://docs.example.com`. `createDocsSearchHandler` does this for the origins you list:

```js
import { createDocsSearchHandler } from 'plainnib';

export default createDocsSearchHandler({ site: 'dist', allowOrigins: ['https://docs.example.com'] });
```

Pages from other origins are still refused. To check an address of your own, `checkSearchEndpoint` asks it as the browser would, and lists what is wrong with its answers by what this section asks:

```js
import { checkSearchEndpoint } from 'plainnib';

console.log(await checkSearchEndpoint('https://search.example.com/docs', { origin: 'https://docs.example.com' }));
```

The address sees each search as it is typed, the reader's IP address, and the docs site's address. If it fails, answers with a link to another site, or doesn't answer within 3 seconds, the browser stops asking it for the rest of the visit, and downloads the site's own index and searches that. Agents search the site's own index, never the address.
