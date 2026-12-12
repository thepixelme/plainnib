---
title: GraphQL pages
description: Pages made from a GraphQL schema, one for each query, mutation and subscription, with examples and a panel to try each query.
---

Name a GraphQL schema in the settings, and plainnib makes a page for each query, mutation and subscription when the site is built. Each page shows the operation's arguments, the type it returns, an example request with a sample answer, and a panel that sends the query from the reader's browser. Pages for the schema's types can be made too.

An **operation** here is one field of the schema's `Query`, `Mutation` or `Subscription` type, such as `book(id: ID!): Book`. A **type** is one of the schema's named types, such as `Book`, an enum such as `Genre`, or an input type.

## Set it up

Put the schema in your content folder, and add a `graphql` entry to `plainnib.json`:

```json
{
  "graphql": [{ "file": "api/schema.graphql", "folder": "reference/graphql", "types": true }]
}
```

| Key | Default | What it does |
|---|---|---|
| `file` | none, required | The schema, written relative to the content folder. It must be inside it |
| `folder` | none, required | The folder the pages go in, relative to the content folder |
| `examples` | none | A file of named operations to show as [examples](#examples), written relative to the content folder |
| `types` | `false` | `true` makes a page for each of the schema's types |
| `tryIt` | none | The address the [Try it](#trying-a-query) panel sends queries to, such as `"https://api.example.com/graphql"`. Without it, there is no panel |

Add an entry for each schema, each with its own folder.

The schema can be written two ways, and both give the same pages:

- **In GraphQL's own language**, in a `.graphql` or `.gql` file, as a server's code often has it. plainnib reads it with the `graphql` package, which a site installs itself: `npm i -D graphql@^17.1.0`. Without it, the build stops and says how to install it. See [Optional packages](../reference/settings.md#optional-packages).
- **As an introspection result**, in a `.json` file: what a GraphQL server answers when it is asked to describe itself, with `"__schema"` at the top or inside `"data"`. Many GraphQL tools save this as `schema.json`. plainnib reads it on its own, with no package.

A `.graphql` file that isn't a valid schema, such as one that uses a type it doesn't define, stops the build with the package's message, naming the file and, when it can, the line.

## The pages

The pages are made in memory each time the site is built, so they never fall behind the schema and there is nothing to commit. In the folder there is:

- the folder's own page, with the schema's description, the address queries are sent to, and a link to every page;
- a page for each query in `queries/`, each mutation in `mutations/` and each subscription in `subscriptions/`, named after the field in lower case, such as `reference/graphql/queries/book/`, in the schema's order;
- with `"types": true`, a page for each type in `types/`, such as `reference/graphql/types/book/`, by name.

The scalars every schema has (`String`, `Int`, `Float`, `Boolean` and `ID`) get no page, and nor do `Query`, `Mutation` and `Subscription`: their fields are the operations' pages. Two names that differ only in case, such as `Book` and `BOOK`, get `book` and `book-1`. A query named `index`, or a type named `Index`, gets `index-1`, since `index` is the folder's own page.

The pages are like pages written by hand: they are in the sidebar, search, `llms.txt`, the Markdown copies and the [MCP server](ai-agents.md), and links to them are checked. An `index.md` or a `_meta.json` in the folder works as it does for [API reference pages](api-reference.md#pages-of-your-own-in-the-folder).

Link to a page as if it were a Markdown file in the folder, and to a part of it by its heading:

```markdown
See [the `book` query](../reference/graphql/queries/book.md#arguments).
```

## What an operation's page shows

- its kind and signature, such as `query book(id: ID!): Book`, and a notice when it is deprecated, with the reason the schema gives;
- its description;
- its arguments, each with its type, its default, and whether it is required or deprecated;
- what it returns: the type, its description, and its fields, values or members. A subscription's page says what each event holds;
- its example: the request, its variables and a sample answer;
- the [Try it](#trying-a-query) panel.

With `"types": true`, every type's name links to its page, in the page and in its Markdown copy. Without it, names are plain text.

A deprecated field, argument or enum value is marked "deprecated" wherever it is listed, with its reason.

## Type pages

A type's page starts with how GraphQL writes it, such as `type Book implements Node` or `union SearchResult = Book | Author`, then shows:

- its description, and for a scalar, the address of the document that specifies it;
- its fields, with their arguments, or an enum's values, a union's members, or an input type's fields with their defaults. For an input type marked `@oneOf`, it says to give exactly one;
- the interfaces it implements, and for an interface, the types that implement it;
- where it is used: each field, argument and input field of that type, and each union it is in, linked to the page that shows it.

## Examples

### Examples plainnib makes

Without an examples file, plainnib makes one for each operation. It selects the fields of the type the operation returns, two levels deep, with scalars and enums at the last level. It leaves out deprecated fields and fields with required arguments. For a union, it selects `__typename` and the fields of each member. Required arguments become variables, with sample values.

So that a large schema still makes short examples, a made request selects at most 300 fields, with a `# … more fields left out` line where it leaves some out. Made variables hold at most 300 values, 8 levels deep, and leave out the fields past that.

### An examples file

To show requests of your own, write them in one file of named operations, and name it in `examples`:

```graphql
"Looks a book up, with who wrote it."
query FindBook($id: ID!) {
  book(id: $id) {
    title
    ...Credits
  }
}

fragment Credits on Book {
  authors {
    name
  }
}

query Catalogue($genre: Genre = HISTORY) {
  books(genre: $genre, first: 5) {
    title
  }
  me {
    name
  }
}
```

- Each operation is the example on the pages of the fields it selects at its top. `Catalogue` above is the example of both `books` and `me`. A field with several examples shows each, under its name.
- An operation's example shows it as written, with the fragments it uses.
- A description written before an operation is shown above its example. It isn't part of the request.
- A variable with a default takes it as its value; the others get sample values.
- An operation no example uses gets one made, as above.

The file is read with the `graphql` package, which must be installed even for a `.json` schema, and checked against the schema. A mistake, such as a field the type doesn't have, stops the build, naming the file and the line. So does an operation without a name, since the name labels its example.

### Sample answers

Answers are always made up from the types, the same on every build: `"1"` for an `ID`, `"string"` for a `String`, `0` for numbers, `true` for a `Boolean`, the first value of an enum, and a date, an address or an email address for scalars named like one, such as `DateTime`. A list holds one item, and an interface or a union is answered by the first of its types that the request names, or else by its first type.

## Trying a query

With `tryIt`, each query and mutation has a Try it panel. It sends the request from the reader's browser and shows the answer. It has:

- the address, or "Another address";
- the query and its variables, filled in with the page's example. A query or variables longer than 20 KB start empty, since the page shows them cut short;
- headers to send, such as `Authorization`, which starts empty. A header with no value isn't sent.

The panel sends a POST with `{"query": …, "variables": …}` as JSON, with `Content-Type: application/json`. The answer shows its status, the headers the API lets the browser read, and the body, cut short past 512 KB.

Subscriptions have no panel: their events come over a connection that stays open, which the panel doesn't make.

The panel follows the [safety rules of API reference pages](api-reference.md#safety). Header values are password fields, kept only in the page's memory, and gone when the page closes. Requests go from the reader's browser straight to the address, without the reader's cookies, and redirects aren't followed. `tryIt` must be a full `https://` address, or `http://localhost`, `http://127.0.0.1` or `http://[::1]` for testing, and so must "Another address".

The server must allow requests from your docs site's address (this is called CORS): its answers need an `Access-Control-Allow-Origin` header naming that address, and its answer to the browser's `OPTIONS` check must allow `POST` and the headers the request sends, such as `Content-Type` and `Authorization`.

## Text from the schema

Text from the schema is shown as text. Descriptions are Markdown, but any HTML in them is shown as written, and only links to web pages, to pages of the site and to `#` anchors are kept. A schema with HTML in its descriptions gets one warning, naming the first line it is on and how many descriptions have it, so `--strict` catches it.

Parts of an introspection result that can't be read, such as a field without a type or a type the file doesn't define, are warnings naming the file, and the line where it can say, so `--strict` catches them. The rest of the pages are still made. A type, field, argument or enum value listed twice is a warning too, and only the first is read.

A schema can't make the build slow or huge:

- A type written more than 64 lists deep is left out.
- A made example selects at most 300 fields.
- An operation in the examples file that selects more than 5,000 fields, counting its fragments each time they are used, gets a warning, and its sample answer is cut short.
- An example or a sample answer longer than 20 KB is cut short, with a note under it.
- A schema or examples file larger than 50 MB stops the build.

## For AI agents

Each page has a Markdown copy like any other page: the signature, the arguments and fields as lists, and the example as code blocks. So `llms-full.txt`, search and the MCP server's `read_page` and `search_docs` cover every operation and type.
