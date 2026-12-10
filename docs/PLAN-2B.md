# plainnib: plan for phase 2b

Status: done 2026-12-09. Built, reviewed once, fixed, and checked in a browser: a request from the Try it panel reached a test API on this computer, and one the API refused for CORS showed the CORS message. The questions at the end were left open, so the plan's defaults apply: type tables are written by hand until TypeScript 7.1, and the test site uses OpenAPI 3.1.

Phase 2b is what a product's developer docs need: its HTTP API, its MCP tools and its npm packages (see the feature list in [PLAN.md](PLAN.md)). Phases 1 and 2a are done. The rules don't change: no framework, and every line is our own. Fumadocs is the reference for what a feature does, never for code. Each section says which ideas are borrowed and which are ours. Fumadocs' behaviour was read from its documentation at fumadocs.dev on 2026-12-09.

In short, phase 2b adds:
- code blocks with titles, line numbers, marked lines and words, a copy button, tabs, and install commands for every package manager;
- type tables;
- a view of a JSON Schema;
- API reference pages made from an OpenAPI file, with a panel to try each request;
- reference pages made from an MCP server's tools, and a `tools` command that saves the list.

Every new kind of content gets a Markdown form, so the Markdown copies, `llms-full.txt`, search and the MCP server cover it like any other page. Generated content becomes Markdown headings before the page is read for its headings, so it gets heading links, a place in the table of contents, and search sections.

Words used below:
- An **operation** is one request an API accepts, such as `GET /orders/{id}`.
- A **tag** is the group an OpenAPI file puts operations in, such as "Orders". It is not a sidebar tab.
- A **`$ref`** is a pointer from one part of a schema to another, in the same file or another.
- **stdio** is how an MCP server runs as a program on the same computer, rather than at a web address.

## Code blocks

Written in the fence's first line, after the language, and in comments inside the code:

| Feature | How it's written |
|---|---|
| Title | ```` ```ts title="src/app.ts" ```` |
| Line numbers | `lineNumbers`, or `lineNumbers=4` to start at 4 |
| Marked line | `// [!code highlight]` at the end of the line; `[!code highlight:3]` marks it and the next 2 |
| Marked word | `// [!code word:config]` marks that word in the following lines |
| Added or removed line | `// [!code ++]`, `// [!code --]` |
| Focus | `// [!code focus]` dims the other lines until the block is hovered or focused |
| Tabs | Code blocks in a row with `tab="npm"` become one set of tabs. `tab-group="pm"` keeps every set with that name on the same tab, on every page, remembered between visits |
| Install commands | A ```` ```package-install ```` block holding `my-package`, `-D my-package`, `npm i my-package -D`, `npx my-tool` or `npm create my-app` becomes tabs for npm, pnpm, Yarn and Bun, in the group `package-manager`, remembered across the site |

- The marks work with any comment style (`//`, `#`, `--`, `<!-- -->`), and the comment is removed from what's shown. `[\!code highlight]` shows the text itself, for docs that explain the marks.
- Every code block gets a copy button, which needs JavaScript and is hidden without it. It copies the code as shown. `"codeCopy": false` in the settings removes it.
- Built at build time with Shiki's transformer hooks, by about 200 lines of our own.
- Markdown copies and search see the code as shown: the marks, `tab=` and the other words are removed from the fences, install blocks are written out as the npm command plus the other three, and tabs become one labelled block per tab, as the 2a `Tabs` component does.
- Borrowed: the `title`, `lineNumbers`, `tab` and `tab-group` words, the `[!code …]` comments (from Shiki's transformers package, which Fumadocs uses), and `package-install`. Ours: tab groups always remembered, and the marks removed from Markdown copies and search.

## Type tables

```mdx
<TypeTable
  type={{
    timeout: { type: 'number', default: '30', description: 'Seconds to wait.' },
    url: { type: 'string', required: true, description: 'The page to check.' },
  }}
/>
```

- Each field has `type`, and may have `description` (Markdown), `default`, `required` and `deprecated`.
- Attributes in `{…}` may now hold objects, as long as they are plain data: text, numbers (including negative ones), true or false, `null`, lists and objects. Shorthand like `{ a }`, spreads and anything else is still an error, because pages run no code.
- Shown as a table with each field's name, type and default. The description sits under its field, so the table fits a phone.
- Markdown form: a Markdown table.
- Borrowed: the component's name and fields.

Generating a table from TypeScript (Fumadocs' `AutoTypeTable`) needs TypeScript's own reader. TypeScript 7.0.2, the newest stable release, offers it only under `typescript/unstable/…`. In the 7.1 release candidate the same reader is at `typescript/sync` and `typescript/async`, without `unstable`. See [Questions](#questions).

## A JSON Schema view

`<Schema src="./order.schema.json" />` shows a JSON Schema as a tree of properties: name, type, whether it's required, description, allowed values, default and examples. Objects and lists inside open and close with `<details>`, so the tree works without JavaScript.

- Reads JSON or YAML, drafts 2020-12 and 07: `properties`, `required`, `items`, `additionalProperties`, `enum`, `const`, `default`, `examples` (and OpenAPI 3.0's `example`), `format`, `nullable` and `type: ["string", "null"]`, `readOnly` and `writeOnly`, `deprecated`, `allOf` (merged), and `oneOf` and `anyOf` (shown as "one of").
- `src`, and `$ref`s to the same file (including `$defs` and `definitions`) or to another file, must point inside the content folder. A schema that refers to itself shows a link back instead of repeating forever.
- The OpenAPI pages and the MCP tool pages use this same view.
- Markdown form: a nested list.
- Borrowed: JSON Schema views appear in Fumadocs' OpenAPI pages. Ours: a component for a schema on its own, and `<details>` instead of a script.

## API pages from OpenAPI

In `plainnib.json`:

```json
{
  "openapi": [{ "file": "api/openapi.yaml", "folder": "reference/api" }]
}
```

- Reads OpenAPI 3.0 and 3.1, in JSON or YAML, from the content folder, with `$ref`s as above. A Swagger 2.0 file gets a clear error.
- The pages are made in memory at build time, in `folder`, so nothing goes stale when the API file changes:
  - One page per tag, at `folder/<tag>/`, and one for operations with no tag, at `folder/other/`. Two pages that would get the same address, such as a tag named "Other", stop the build with an error naming both. `"per": "operation"` makes one page per operation instead, at `folder/<operationId>/`, or the method and path when there is no `operationId`.
  - Each operation has its own heading and anchor, from its `operationId` or its method and path.
  - The folder's own page lists the API's title, version, description, servers and sign-in methods, and links to every operation. An `index.md` written in the folder replaces it.
  - A `_meta.json` in that folder can still order and label the pages.
- Each operation shows:
  - its method, path and description, and whether it's deprecated;
  - how it signs in, from `security`;
  - its parameters, grouped by where they go (path, query, header, cookie), with `style` and `explode` when they aren't the default;
  - the request body (JSON, form or file upload) and each response, with the JSON Schema view and the examples;
  - sample requests in curl, JavaScript and Python, as code tabs.
- Webhooks in 3.1 files get the same view, without the panel below.
- `<APIOperation file="api/openapi.yaml" operation="GET /orders/{id}" />` shows one operation in any `.mdx` page. `file`, like the setting's `file`, must be inside the content folder.
- Descriptions are Markdown, read like the rest of the page, but any HTML in them is shown as text, and links may only be web addresses, page paths or `#` anchors. Broken `$ref`s and unknown operations are warnings, so `--strict` catches them.
- Markdown form: the same content as headings, tables and lists, with the curl sample. Agents get each operation's text from `read_page` and search.
- Borrowed: pages generated from an OpenAPI file, and what each page shows. Ours: pages made in memory from a setting instead of generated files, one page per tag by default (Fumadocs makes one per operation), the `APIOperation` name (Fumadocs has `APIPage`), and the Markdown forms.

### Trying a request

Each operation has a "Try it" panel:
- fields for the parameters, the body (filled in with the example) and the sign-in values the operation needs: a token (also for OAuth, by pasting one), an API key in a header or the query, or a user name and password;
- a choice of server, from the file's `servers`, with their variables;
- the response's status, the headers the API lets the browser read, and its body.

Safety:
- Sign-in values stay in the page's memory. They are never saved, never put in the page's address, and never sent anywhere but the chosen server. The panel never fills itself in from the page's address.
- Requests go from the reader's browser straight to the API, without the reader's cookies. There is no proxy: one would forward readers' sign-in values through the docs host, and static hosts can't run one anyway.
- A server address that isn't a full `https://` address (or `http://localhost` for testing) is refused, so a token can't go to the docs site by mistake.
- API keys sent as cookies can't be set by a browser, so those operations show the curl sample instead.
- When a request fails without an answer, the panel says the API may not allow requests from the docs site (CORS) or may be offline, and shows the curl sample to run instead. So a site's API must allow requests from the docs site's address.
- Everything from the file is shown as text, and the response body too. What the panel needs from the file is written into the page as JSON with every `<` escaped, so no text in the file can end the script early.
- The panel's script loads only on pages that have one. `"tryIt": false` on an `openapi` entry turns it off. Without JavaScript, the panel is hidden.

Borrowed: a panel to send requests. Ours: no proxy, nothing saved, and refusing addresses that aren't full ones.

## Pages from an MCP server's tools

```mdx
<McpTools src="./tools.json" />
```

- `tools.json` is what an MCP server answers to `tools/list`. It must be inside the content folder.
- Each tool gets a heading (so it's in the table of contents and in search), its title and description, what its hints say (read-only, destructive, safe to repeat, reaches outside systems), and its input and output schemas in the JSON Schema view. As with OpenAPI, HTML in the text is shown as text, and only safe links are kept.
- `plainnib tools <server> [-o tools.json]` saves that list. The server is an address (Streamable HTTP) or, after `--`, a command to start (stdio).
  - `--header-env Authorization=DOCS_TOKEN` sends a header whose value is read from that environment variable, so a token never sits in the command line or the shell's history.
  - It does the MCP handshake, then sends the protocol version and the session id the server gives with each request. It reads answers sent as plain JSON or as a stream, follows `nextCursor` to get every page of tools, answers the server's `ping`, and declines its other requests. About 300 lines of our own.
- Markdown form: a heading per tool, its description, and its input as a nested list.
- Ours: Fumadocs has nothing like it.

## Also fixed

Links whose address starts with `javascript:` are refused on every page, with a warning. Today they pass through unchanged.

## Stack change

None: no new packages. `yaml` already reads YAML, and Shiki already has the transformer hooks.

If generated type tables are wanted (see [Questions](#questions)), `typescript` becomes an optional peer dependency: read from the site's own project, only when a page uses a generated table, and never installed by plainnib.

What else was considered, from npm on 2026-12-09:

| Package | Why not |
|---|---|
| `@shikijs/transformers` 4.6.1 | 38 KB and no other packages, but the marks must also come out of the Markdown copies and search, which it doesn't do, so we'd read them ourselves anyway. |
| `@modelcontextprotocol/client` 2.5.0 | 7.5 MB, for one command that sends three kinds of request. |

## Size, order of work, and when phase 2b is done

Size: about 4,500 lines of our own code, of which the OpenAPI pages and the panel are about 2,500. Order of work:
1. Code blocks: titles, line numbers, marks, the copy button, tabs, install commands and their Markdown forms. Refusing `javascript:` links.
2. Plain-data objects in attributes, and `TypeTable`.
3. The JSON Schema view and `<Schema>`.
4. `<McpTools>` and the `tools` command.
5. OpenAPI: reading the file, the pages, the samples and their Markdown forms.
6. The "Try it" panel.
7. Docs pages, tests and the browser check.

Phase 2b is done when:
- the tests pass on Node 24 and 26;
- a test site builds with `--strict` that has:
  - a `.md` page and an `.mdx` page using every code block feature;
  - a type table and a JSON Schema;
  - an OpenAPI 3.1 file with `$ref`s, sign-in, every kind of parameter, a form body and a webhook;
  - a saved tool list;
- a large public OpenAPI file builds, and its pages and search stay usable;
- a spec and a tool list holding HTML, `<script>` and `javascript:` links show them as harmless text;
- that site has been checked by hand at 375, 768 and 1280 px wide, in light and dark, with JavaScript on and off;
- the "Try it" panel sends a request to a test API on this computer and shows its answer, explains a request that got no answer ("may be CORS, or offline"), and a test shows a token never reaches the page's address or the browser's storage;
- `tools` saves the list from a server over HTTP and over stdio, with more than one page of tools;
- an agent reads an API page and a tools page through MCP and gets their Markdown forms;
- the project's own docs cover every new feature.

## Questions

1. Generated type tables: build them now on TypeScript 7.0's reader, which it labels unstable, or wait for TypeScript 7.1, whose release candidate drops that label, and write the tables by hand until then? The plan assumes waiting for 7.1.
2. Does the first real API to document have an OpenAPI file, and is it 3.0 or 3.1? The plan reads both either way; the answer decides which one the test site leans on.
