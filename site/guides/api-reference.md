---
title: API reference pages
description: Pages made from an OpenAPI file, with sample requests and a panel to try each request.
---

Name an OpenAPI file in the settings, and plainnib makes a reference page for each group of operations when the site is built. Each operation shows its parameters, request body, responses and sample requests, with a panel that sends it from the reader's browser.

The [Example Shop API](../reference/example-api/index.md) in these docs is made this way, from the file of a made-up shop.

An **operation** is one request the API takes, such as `GET /orders/{orderId}`. A **tag** is the group the file puts it in, such as "Orders".

## Set it up

Put the OpenAPI file in your content folder, and add an `openapi` entry to `plainnib.json`:

```json
{
  "openapi": [{ "file": "api/openapi.yaml", "folder": "reference/api" }]
}
```

| Key | Default | What it does |
|---|---|---|
| `file` | none, required | The OpenAPI file, in JSON or YAML, written relative to the content folder. It must be inside it |
| `folder` | none, required | The folder the pages go in, relative to the content folder |
| `per` | `"tag"` | `"tag"` makes one page per tag; `"operation"` makes one page per operation |
| `tryIt` | `true` | `false` leaves out the [Try it](#trying-a-request) panel |
| `overview` | `false` | `true` adds an [overview page](#an-overview-page) at the top of the folder |

Add an entry for each API, each with its own folder.

plainnib reads OpenAPI 3.0 and 3.1. A Swagger 2.0 file, or a later version such as 3.2, stops the build with a message saying so. Convert a Swagger file to OpenAPI 3 first.

## The pages

The pages are made in memory each time the site is built, so they never fall behind the file and there is nothing to commit. In the folder there is:

- the folder's own page, with the API's title, version, description, servers and ways to sign in, and a link to every operation;
- a page for each tag, such as `reference/api/orders/`, in the order the file lists its tags;
- a page called "Other", at `reference/api/other/`, for operations with no tag.

An operation with several tags is shown in full on each of their pages. Links to it from the folder's page go to its first tag's page.

With `"per": "operation"`, each operation gets a page of its own, named after its `operationId`, or after its method and path when it has none: `reference/api/getorder/`, `reference/api/delete-orders-orderid/`.

### An overview page

With `"overview": true`, the folder also gets a page called "Overview", at `reference/api/overview/`, first among the API's pages in the sidebar. It shows the API's version, description and servers, and a link to each of its pages with the operations on it, as the [AsyncAPI](asyncapi.md) and [GraphQL](graphql.md) folders' own pages do. The folder's own page stays as it is. If a tag is called "Overview", its page would be at the same address, so the build stops and says to rename the tag or take `overview` out.

The pages are like pages written by hand: they are in the sidebar, search, `llms.txt`, the Markdown copies and the [MCP server](ai-agents.md), and links to them are checked.

### Pages of your own in the folder

- An `index.md` in the folder takes the place of the folder's own page.
- A `_meta.json` in the folder orders and labels its pages, as in any folder. Without one, the API's pages come first, in the file's order, then pages written by hand.

Two pages can't have the same address. If a tag's page would land on another page, such as a written `orders.md` or the "Other" page for a tag named "Other", the build stops and names both.

### Linking to an operation

Link to an API page as if it were a Markdown file in the folder, and to an operation by its anchor. The anchor is its `operationId` in lower case, or its method and path, such as `#delete-orders-orderid`:

```markdown
See [Get an order](../reference/example-api/orders.md#getorder).
```

See [Get an order](../reference/example-api/orders.md#getorder). A link to an operation that doesn't exist is reported like any broken link.

## What an operation shows

Each operation has a heading, so it is in the table of contents and is a search result of its own. Under it:

- its method and path, and a notice when it is deprecated;
- its description;
- how it signs in, from `security`;
- its parameters, grouped into path, query, header and cookie parameters, with `style` and `explode` when they aren't the default;
- its request body, as JSON, a form or a file upload, in the [JSON Schema view](components.mdx#json-schema), with its examples. Fields marked `readOnly` are left out, since only the API sends them;
- each response, with its headers, schema and examples. Fields marked `writeOnly`, such as a password, are left out;
- sample requests in curl, JavaScript (`fetch`) and Python (`requests`), as code tabs that remember the reader's choice;
- the [Try it](#trying-a-request) panel.

The samples use the first server listed for the operation, its path parameters and other required parameters, and its example body, without `readOnly` fields. Query parameters are written in their `style` the same way the Try it panel sends them. When the server isn't a full address, such as `/v1`, `https://api.example.com` stands in. Sign-in values come from environment variables, `$TOKEN`, `$API_KEY`, `$USERNAME` and `$PASSWORD`, so a sample never holds a real one.

`$ref`s work as they do in the [`Schema` component](components.mdx#json-schema): inside the file, or to other files inside the content folder.

Text from the file is shown as text. Descriptions are Markdown, but any HTML in them is shown as written, only links to web pages, to pages of the site and to `#` anchors are kept, and code blocks in them are shown as written, without `[!code …]` marks. A file with HTML in its descriptions outside its schemas gets one warning, naming the first line it is on and how many descriptions have it. A `$ref` that leads nowhere, a sign-in scheme the file doesn't define, and an `operationId` used twice are warnings too, so `--strict` catches them all.

A file can't make the build slow or huge. A schema, an example or a description nested more than 64 levels deep is shown cut short there, and an example or a sample longer than 20 KB is cut short too, each with a note under it and a warning naming the file.

## Webhooks

An OpenAPI 3.1 file can list `webhooks`: requests the API sends to the reader's own server when something happens. They are shown like operations, under their tags, marked "Webhook". They have no Try it panel, and don't take the file's sign-in unless they set their own. Their samples send to `https://example.com/webhook`, standing in for the reader's server.

The example API has [one](../reference/example-api/webhooks.md#orderpaid).

## One operation in any page

In an `.mdx` page, `APIOperation` shows one operation, named by its `operationId` or by its method and path:

```mdx
<APIOperation file="examples/shop-api.yaml" operation="getOrder" />

<APIOperation file="examples/shop-api.yaml" operation="GET /orders/{orderId}" depth={3} />
```

| Attribute | What it does |
|---|---|
| `file` | The OpenAPI file, written relative to the content folder as in the setting, so the same value works in every page. It must be inside the content folder |
| `operation` | The operation's `operationId`, or its method and path |
| `depth` | The level of the operation's heading: `2` (the default) or `3` |
| `tryIt` | `false` leaves out the panel. Without it, the panel follows the file's `openapi` entry, and shows when there is none |

The file doesn't need an `openapi` entry. A file that can't be read, and an operation that isn't in it, are warnings.

## Trying a request

Under each operation, the Try it panel sends the request from the reader's browser and shows the answer. It has:

- a choice of server, from the file's `servers`, with their variables, or "Another address";
- a field for each parameter, and the body, filled in with their examples;
- fields for the sign-in the operation needs: a token (for OAuth, paste one), an API key, or a user name and password.

The answer shows its status, the headers the API lets the browser read, and the body, cut short past 512 KB.

The panel needs JavaScript, so it is hidden without it; the samples are still there. Its script and styles load only on pages that have a panel.

### Safety

The panel is built so that a reader's sign-in values can't leak:

- They are kept in the page's memory only. They are never saved in the browser, never put in the page's address, and gone when the page closes.
- The panel never fills itself in from the page's address, so a link can't plant values in it.
- Requests go from the reader's browser straight to the API. There is no proxy: one would pass readers' tokens through your docs host, and a static host can't run one anyway.
- The browser sends none of the reader's cookies with the request.
- It sends only to a full `https://` address, or to `http://localhost`, `http://127.0.0.1` or `http://[::1]` for testing. A server written as a path, such as `/v1`, an `http://` address on another computer, and an address with a user name or password in it are refused, so a token can't go to the docs site by mistake. "Another address" follows the same rules.
- It doesn't follow redirects, so sign-in values only ever go to the server chosen. When the API answers with a redirect, the panel says so and points to the curl sample.
- Everything from the file and from the answer is shown as text.

### What a browser can't do

- **Reach an API that doesn't allow it.** A browser lets a page read an answer from another site only when that site says so (this is called CORS). Your API must allow requests from your docs site's address: its answers need an `Access-Control-Allow-Origin` header naming that address, and its answer to the browser's `OPTIONS` check must allow the method and the headers the request sends, such as `Authorization` and `Content-Type`. When no answer comes back, the panel says the API may not allow requests from the docs site, or may be offline, and points to the curl sample.
- **Send cookies.** A page can't set cookies for another site. Cookie parameters are shown but can't be filled in, and an operation that signs in with an API key in a cookie, or with a client certificate, points to the curl sample instead.
- **Send a body with `GET`**, or send `TRACE` and `CONNECT` requests. The panel points to the curl sample for these too.

To leave the panel out, set `"tryIt": false` on the `openapi` entry. That also leaves it out of `APIOperation` for the same file; `tryIt={false}` leaves it out of one `APIOperation`. The samples stay either way.

## For AI agents

Each API page has a Markdown copy like any other page: the same content as headings, tables and nested lists, with the curl sample. So `llms-full.txt`, search and the MCP server's `read_page` and `search_docs` cover every operation.

A large file stays quick: a file with 400 operations on 40 tags builds in about a second, and each operation is one search result.
