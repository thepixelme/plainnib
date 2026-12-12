---
title: AsyncAPI pages
description: Pages made from an AsyncAPI file, saying what each operation sends or receives, where, and in which messages.
---

Name an AsyncAPI file in the settings, and plainnib makes a page for each operation when the site is built. Each page says what the application sends or receives, on which channel and servers, and shows its messages with their headers, payloads and examples.

An **operation** is one thing the application does: it sends messages to a channel, or receives them from one. A **channel** is where messages travel, such as an MQTT topic or a Kafka topic, at an address such as `user/{userId}/signedup`. A **message** is what travels there: its headers and its payload.

## Set it up

Put the AsyncAPI file in your content folder, and add an `asyncapi` entry to `plainnib.json`:

```json
{
  "asyncapi": [{ "file": "api/events.yaml", "folder": "reference/events" }]
}
```

| Key | Default | What it does |
|---|---|---|
| `file` | none, required | The AsyncAPI file, in JSON or YAML, written relative to the content folder. It must be inside it |
| `folder` | none, required | The folder the pages go in, relative to the content folder |
| `per` | `"operation"` | `"operation"` makes one page per operation; `"tag"` makes one page per tag |

Add an entry for each file, each with its own folder.

plainnib reads AsyncAPI 3 files, such as 3.0 and 3.1. A 2.x file stops the build with AsyncAPI's own command for converting it, which you run in the content folder:

```bash
asyncapi convert api/events.yaml --output api/events.yaml
```

Any other file, such as one that doesn't say its version, stops the build with a message naming it. Write the version in quotes, as in `asyncapi: "3.0.0"`. Without them, YAML reads `asyncapi: 3.0` as the number 3, and the build stops to say so.

## A small file

This file describes an account service that sends a message each time someone signs up:

```yaml
asyncapi: "3.0.0"
info:
  title: Account service
  version: 1.0.0
channels:
  userSignedUp:
    address: user/{userId}/signedup
    parameters:
      userId:
        description: The new user's ID.
    messages:
      signedUp:
        payload:
          type: object
          properties:
            email:
              type: string
              format: email
operations:
  sendUserSignedUp:
    action: send
    channel:
      $ref: '#/channels/userSignedUp'
```

It makes the folder's own page and a page for `sendUserSignedUp`, which starts:

> Account service **sends** to `user/{userId}/signedup`.

## The pages

The pages are made in memory each time the site is built, so they never fall behind the file and there is nothing to commit. In the folder there is:

- the folder's own page, with the file's title, version and description, its servers, its channels with their messages and the operations on each, and a link to every operation, grouped by each one's first tag;
- a page for each operation, named after its key in `operations`, in lower case: `reference/events/sendusersignedup/`, in the file's order. An operation called `index` gets `index-1/`, since `index` is the folder's own page.

With `"per": "tag"`, there is a page for each tag instead, such as `reference/events/accounts/` (and `index-1/` for a tag called `index`), in the order of the tags in `info`, then of first use, and a page called "Other", at `reference/events/other/`, for operations with no tag. Each operation is a heading there. An operation with several tags is shown in full on each of their pages; links to it from the folder's page go to its first tag's page.

The pages are like pages written by hand: they are in the sidebar, search, `llms.txt`, the Markdown copies and the [MCP server](ai-agents.md), and links to them are checked.

### Pages of your own in the folder

- An `index.md` in the folder takes the place of the folder's own page.
- A `_meta.json` in the folder orders and labels its pages, as in any folder. Without one, the AsyncAPI pages come first, in the file's order, then pages written by hand.

Two pages can't have the same address. If an operation's or a tag's page would land on another page, such as a written page of the same name, or if two operations' names differ only in case or punctuation, the build stops, names both, and says what to rename.

### Linking to an operation

Link to an AsyncAPI page as if it were a Markdown file in the folder:

```markdown
See [the sign-up event](../reference/events/sendusersignedup.md).
```

With `"per": "tag"`, link to an operation by its anchor on its tag's page: its key in `operations`, in lower case, such as `accounts.md#sendusersignedup`. A link to an operation that doesn't exist is reported like any broken link.

## What an operation shows

An operation says first what the application the file describes does, in the file's own words: "Account service **sends** to `user/{userId}/signedup`". It is never turned around for the reader: when the file's application sends, the readers' own code is usually the one that receives. Then:

- its description;
- its channel, with its address, description and parameters. A channel with no address, whose address is known only when the messages are sent, says so;
- the servers the channel is on, with each one's protocol and its version, its host and path with their variables, how it signs in, and its bindings. A channel that names no servers is on all of the file's servers;
- how the operation itself signs in, from `security`, with any OAuth flows and scopes;
- each of its messages, with its content type (or the file's `defaultContentType`), its correlation ID, its headers and payload in the [JSON Schema view](components.mdx#json-schema), and its examples. A message without examples shows a sample made from its schemas instead;
- the reply, when there is one: where replies go, on which channel, and in which messages;
- its bindings, as JSON.

Operation traits and message traits are applied first, in the order they are listed, the way AsyncAPI merges them: a trait fills in what the operation or message leaves out, and never overrides what it says itself. Where a trait and the operation or message both set a key, such as a message's headers, and one of the two is a `$ref`, the `$ref` is followed and the two are merged; deeper inside, a `$ref` on either side isn't followed, and the operation's or message's own value wins whole. Merging stops after 10,000 keys for one operation or message, with a warning naming the file and line, and from there its own values are kept as written.

### Schemas in other formats

A payload or headers with a `schemaFormat` of AsyncAPI's own, of JSON Schema or of OpenAPI are shown in the JSON Schema view. A schema in another format, such as Avro, Protobuf or RAML, is shown as its text, in a code block, with its format named. A `$ref` to a whole file, such as a `.proto` file, shows that file.

### `$ref`s and safety

`$ref`s work as they do in the [`Schema` component](components.mdx#json-schema): inside the file, or to other files inside the content folder, for servers, channels, messages, parameters, traits, security schemes and schemas alike.

Text from the file is shown as text. Descriptions are Markdown, but any HTML in them is shown as written, and only links to web pages, to pages of the site and to `#` anchors are kept. A file with HTML in its descriptions outside its schemas gets one warning, naming the first line it is on and how many descriptions have it. A `$ref` that leads outside the content folder, back to itself or to nothing, and an operation whose `action` isn't `send` or `receive` are warnings naming the file and line. `--strict` catches them all.

A file can't make the build slow or huge. A schema, an example or a description nested more than 64 levels deep is shown cut short there, and an example, a sample or a schema's text longer than 20 KB is cut short too, each with a note under it.

## For AI agents

Each AsyncAPI page has a Markdown copy like any other page: the same content as headings, lists and code blocks. So `llms-full.txt`, search and the MCP server's `read_page` and `search_docs` cover every operation.
