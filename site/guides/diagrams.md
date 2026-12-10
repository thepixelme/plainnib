---
title: Diagrams
description: Flowcharts, sequence diagrams and other Mermaid diagrams, written as text and drawn in the reader's browser.
---

With the `mermaid` setting, a code block in `mermaid` becomes a diagram:

````markdown
```mermaid
flowchart LR
  A[Write Markdown] --> B{Build}
  B -->|pages| C[Site]
  B -->|copies| D[llms.txt]
```
````

The reader sees, from left to right, a box for "Write Markdown", an arrow to a diamond for "Build", and two arrows from it, labelled "pages" and "copies", to boxes for "Site" and "llms.txt". [Mermaid](https://mermaid.js.org) draws it in the reader's browser. Its [syntax reference](https://mermaid.js.org/intro/syntax-reference.html) shows every kind of diagram, such as sequence, class and state diagrams, and pie charts.

## Turn it on

```json title="plainnib.json"
{ "mermaid": true }
```

Then install Mermaid 12 in your project, the folder with the `package.json` that holds the content folder:

```bash
npm i -D mermaid@^12.4.1
```

plainnib doesn't install Mermaid itself, so sites without diagrams download nothing for it. Without Mermaid, or with a version other than 12, the build stops and says what to run, and where. See [Optional packages](../reference/settings.md#optional-packages).

## Writing diagrams

- The code block's language is `mermaid`, in any capitals. Other names, such as `mmd`, stay code blocks, highlighted as Mermaid.
- Diagrams work in `.md` and `.mdx` pages, in notes, callouts and tabs, in [included files](including-files.md), in translations and in [page variants](page-variants.md).
- A [title](writing-pages.md#titles-and-line-numbers) on the code block, such as `` ```mermaid title="Build steps" ``, is shown above the diagram.
- Without the `mermaid` setting, these blocks are code blocks like any other.

The build doesn't read the diagrams, so it doesn't catch their mistakes. Look at them in `plainnib dev`, which draws them too.

## Light and dark

Diagrams are drawn in Mermaid's default theme in light mode, and in its dark theme in dark mode, with the page's font. When the reader switches between the two, or the computer's setting changes while the page follows it, every diagram is drawn again.

## Before it is drawn, and when it can't be

Until the browser draws it, a diagram shows as its code block. Without JavaScript, the code block is what readers see.

When Mermaid can't read a diagram, or its files can't be loaded, the code block stays, with a note above it:

> This diagram couldn't be drawn, so its source is shown.

The browser's console says why. On a [translated](translations.md#every-string) site, `diagram.failed` gives the note in each language. It is asked of each language only when `mermaid` is on.

## Security

Mermaid draws at its strict security level, so a diagram runs no code in the reader's browser:

- Scripts and event handlers, such as `onclick`, are taken out of a diagram's labels. Harmless HTML, such as `<b>`, may stay in them.
- A `click` line can't call a function. It may still link to an address, such as `click A "https://example.com"`; an address that could run code, such as one starting with `javascript:`, is replaced with `about:blank`.

## The ELK layout

Mermaid places the shapes of some kinds of diagram, such as flowcharts and state diagrams, with a layout: dagre or ELK. ELK's file is licensed EPL-2.0 or GPL-3.0, unlike the rest of Mermaid, so plainnib doesn't copy it into the site, and the site serves only files under permissive licences. Diagrams are laid out with dagre instead, including the kinds Mermaid 12 lays out with ELK by default, such as flowcharts.

A diagram that asks for ELK, with `layout: elk` in its frontmatter or in a `%%{init: …}%%` line, or as a `flowchart-elk`, is drawn with dagre too, and the build warns:

```text
warning: guide.md:71: the diagram asks for Mermaid's ELK layout (layout: elk), which isn't copied into the site, as it is licensed EPL-2.0 or GPL-3.0, unlike the rest of Mermaid. It is drawn with Mermaid's dagre layout instead.
```

To quiet the warning, take the request out of the diagram.

## The files the site serves

When a page has a diagram, the build copies Mermaid's browser files, about 110 files and 4 MB, into `/_plainnib/mermaid/`, with Mermaid's licence and its notices for the code it includes. plainnib adds a small script and stylesheet of its own, `/_plainnib/mermaid.js` and `/_plainnib/mermaid.css`.

- A page with a diagram loads the script and stylesheet. The script loads Mermaid's main files, about 750 KB before compression, then only the parts the page's kinds of diagram need.
- Pages without diagrams load nothing for them.
- A site with the setting on and no diagram gets none of these files.

Mermaid's files end in `.mjs`. The host must serve them as JavaScript, with a type such as `text/javascript`, as most hosts and `plainnib serve` do. A browser won't run them with another type, and the diagrams then show their source, with the note. See [What the host must do](../deploy/index.md#what-the-host-must-do).

## Markdown copies, search and agents

The [Markdown copies](ai-agents.md#llmstxt-and-markdown-copies), `llms-full.txt` and the [MCP server](ai-agents.md#the-mcp-server) keep each diagram as its `mermaid` code block, as it was written, so agents read the text it is drawn from.

[Search](search.md) holds the diagram's source as text, so a word in a diagram, such as a box's label, finds its page.
