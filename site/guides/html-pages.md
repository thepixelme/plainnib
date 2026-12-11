---
title: HTML pages
description: Pages made from HTML files a site receives, such as exported reports, written out again from a list of allowed tags so that only their content reaches the site.
---

Some pages arrive as HTML rather than Markdown: a report a tool exports, a notebook saved as HTML, a manual from a vendor. Name the folders that hold them, and each HTML file there becomes a page of the site. Like a page you write, it is in the sidebar, search, `llms.txt`, the Markdown copies and the [MCP server](ai-agents.md), and its links are checked.

plainnib doesn't copy the file. It reads it as a browser would, keeps its headings, paragraphs, lists, tables, links, images, code and the like, and writes them out again itself. Scripts, styles, frames, forms and everything else are left out, so a file can't run code on your site or change how it looks.

## Set it up

Put the files in a folder of your content folder, and name the folder in `plainnib.json`:

```json
{
  "html": ["reports"]
}
```

- Name each folder relative to the content folder. It must be there, inside the content folder, and not the content folder itself.
- Write its name with the capitals it has on disk. `"Reports"` for a folder `reports` stops the build, with a message naming the folder as it is written: the servers most sites are built on read other capitals as another folder. An accented letter can be written either way, such as `é` as one character or as `e` and an accent.
- Every `.html` and `.htm` file in the folder, and in the folders inside it, becomes a page. The files themselves aren't copied into the site, so the HTML as it was written is never served.
- An `.html` file anywhere else is still copied into the site as it is, as before.

The files are read with the `parse5` package, which reads HTML the way browsers do, unclosed and misnested tags included. A site installs it itself: `npm i -D parse5@^8.1.1`. Without it, the build stops and says how to install it. See [Optional packages](../reference/settings.md#optional-packages).

## The pages

Each file is a page at the address a Markdown file of the same name would have: `reports/q3.html` is the page `/reports/q3/`, and `reports/index.html` is the folder's own page, `/reports/`. A `_meta.json` in the folder orders and names them as usual (see [Sidebar](sidebar.md)). A Markdown file and an HTML file with the same name, such as `q3.md` and `q3.html`, would be the same page, so the build stops and names both.

What the page shows:

- **The content**: the file's only `<main>`. Without one, its only `<article>`. Without either, its whole `<body>`, without the `<header>`, `<nav>` and `<footer>` that belong to the page itself rather than to an `<article>`, `<aside>`, `<main>` or `<section>`.
- **The title**: the file's `<title>`, or else the first `<h1>` of the content, or else the file's name, as for a Markdown file. An `<h1>` that gives the title, or says the same words, isn't shown a second time under it.
- **The description**: the file's `<meta name="description">`.

## What is kept

| In the file | On the page |
|---|---|
| `<h1>` to `<h6>` | Headings, with ids. `<h2>` and `<h3>` are in the table of contents, and each heading starts a section in search |
| `<p>`, `<br>`, `<hr>` | Paragraphs, line breaks and rules. Two `<br>` in a row part two paragraphs |
| `<ul>`, `<ol>`, `<li>` | Lists. An ordered list keeps its `start` |
| `<table>`, with `<thead>`, `<tbody>`, `<tfoot>` and `<caption>` | Tables, described [below](#tables) |
| `<pre>` | Code blocks, highlighted when a `language-…` or `lang-…` class on the `<pre>` or its `<code>` names the language, as in `<pre><code class="language-python">` |
| `<a>` | Links, checked like a Markdown page's |
| `<img>` | Images, checked and copied like a Markdown page's |
| `<strong>`, `<b>`, `<em>`, `<i>`, `<s>`, `<del>`, `<code>`, `<kbd>`, `<samp>`, `<cite>`, `<dfn>`, `<var>` | Bold, italics, struck-out words and inline code, as Markdown writes them |
| `<q>` | Its words, in quotation marks |
| `<mark>`, `<sub>`, `<sup>`, `<small>`, `<u>`, `<ins>`, `<abbr>` | The same elements |
| `<blockquote>`, `<figure>`, `<figcaption>`, `<dl>`, `<dt>`, `<dd>`, `<details>`, `<summary>` | The same elements |

Of the attributes, only these are kept: a link's `href` and `title`; an image's `src`, `alt` and `title`; an `id`; an ordered list's `start`; a table cell's `colspan`, `rowspan` and `align`, or `text-align` in its `style`; an abbreviation's `title`; and whether `<details>` is `open`. A code block's `class` is read only for its language. Everything else, `class`, `style` and event handlers such as `onclick` included, is left out, so it can't reach the page.

An `id` is kept when it is made of letters, digits, `_`, `.`, `:` and `-`, up to 128 characters, so links to it keep working, unless the page around the content uses it itself, as with `content` and `sidebar`. An id used twice gets `-1` the second time, as headings do. `<a name="…">` counts as an id.

Other elements keep their text, but not the element: `<div>`, `<section>`, `<span>`, `<font>`, `<label>`, `<form>` and `<fieldset>`, whose `<legend>` becomes a paragraph, and elements a page makes up, such as `<report-row>`. Math written in MathML keeps its text.

Their text is laid out as a browser lays it out. Those a browser shows as blocks, such as `<div>`, `<section>`, `<article>`, `<header>`, `<form>` and `<fieldset>`, each start a new line, so `<div>Revenue: 10</div><div>Cost: 5</div>` is two lines of a paragraph, not "Revenue: 10Cost: 5". An empty line between them, such as `<div><br></div>`, parts two paragraphs, as two `<br>` in a row do. `<span>`, `<font>`, `<label>` and elements a page makes up stay on the line, as in a browser. In a code block, a `<div>` for each line keeps the lines apart.

Left out with all they hold:

- scripts and styles: `<script>`, `<style>`, `<noscript>`, `<template>`, and `<link>`, `<meta>` and `<base>` in the head;
- frames and embedded things: `<iframe>`, `<frame>`, `<object>`, `<embed>`, `<video>`, `<audio>`, `<canvas>` and `<svg>`;
- forms' controls: `<input>`, `<button>`, `<select>`, `<textarea>` and the like, and `<dialog>`;
- any element marked `hidden`.

### Addresses

A link or an image keeps its address only when it is a web address (`https://` or `http://`), a path, or a `#` anchor. Any other address, such as `javascript:`, `data:` or `mailto:`, is left out: a link keeps its words, and an image keeps its `alt` text. Images left out this way get one warning for the file, so `--strict` catches it. Many tools write a chart into the file as a `data:` address; save the picture as a file in the content folder instead, and point to it.

Paths are read from the HTML file's folder, as a Markdown file's are. A link to another HTML page's file goes to its page, so `<a href="q3.html#totals">` in one report links to the other's heading, and the anchor is checked. A Markdown page links to an HTML page by its file too:

```markdown
See [the totals](reports/q3.html#totals).
```

### Tables

A table's first row is its header, as in a Markdown table. A cell that spans columns or rows (`colspan`, `rowspan`) is followed by empty cells where it reaches, so each row has a cell for each column. A cell's words are kept on one line; blocks inside it, such as paragraphs or a list, each start a new line. The caption becomes a paragraph before the table.

## Limits

A file can't make the build slow or huge, and one that is too much gets a warning naming it instead of stopping the build:

- A file larger than 10 MB is left out of the site.
- A file that would make a page of more than 250,000 parts (headings, paragraphs, table cells, runs of text and the like) is left out of the site. Every row of a table has a cell for each of its columns, so one wide row above many short ones counts a cell for each column in each row. A table's cells are counted as it is read, so such a file is left out without reading the rest.
- What is nested more than 256 elements deep, MathML's included, more than 64 lists, quotes and tables inside each other, or more than 16 bold, italic and other inline elements inside each other, is shown as plain text.
- `colspan` and `rowspan` can add at most 100,000 cells to a file's tables. Past that, they count as 1.

The file's character set is read as a browser reads it: from a byte order mark, or else from `<meta charset>` near its start, or else it is read as UTF-8. A character set Node can't read is read as UTF-8, with a warning.

Warnings name the file and, where they can, the line, as `reports/q3.html:72`.

## Versions

`plainnib version` copies the folders of `html` along with the rest of the docs, and adds each copied folder to `html`, such as `versions/2.0/reports`, so the version keeps the pages it had. See [Versions](versions.md).

## For AI agents

Each page has a Markdown copy written from what was kept: headings, paragraphs, lists, tables as Markdown tables, and code blocks with their language. So `llms-full.txt`, search and the MCP server's `read_page` and `search_docs` cover the HTML pages like the others.
