---
description: Use one file's text, one section of it, or a piece of code in several pages.
---

# Including files

`<include>` puts the content of another file where the tag is. Write a note once, and include it on every page that needs it:

````markdown
## Before you start

<include>./_prerequisites.md</include>
````

The path is written relative to the page. The included file's frontmatter is left out, and the rest becomes part of the page: its headings join the table of contents and search, and the Markdown copy, `llms-full.txt` and the [MCP server](ai-agents.md) get its text as if the page held it. Links and images in it are read from the included file's own folder, so they work wherever it is included. A warning about it names the included file and its line.

An included file can include others.

## Files that aren't pages

A Markdown file whose name starts with `_`, or that sits in a folder whose name starts with `_`, isn't a page. It isn't in the sidebar and isn't copied into the site; pages include it instead.

```text
docs/
  _snippets/
    prerequisites.md   included, not a page
    diagram.svg        copied, like any image
  _license.md          included, not a page
  install.md           a page
```

Other files in those folders, such as images, are copied as before, and `_meta.json` works as it always has.

This is a change: earlier versions of plainnib made pages of `_` files too. To keep such a file as a page, rename it.

## One section of a file

Add `#` and a heading's id to include only that section: the heading, and everything after it up to the next heading of the same level or higher.

````markdown
<include>./_options.md#set-the-port</include>
````

The id is the one the heading would get on a page: one set by hand with a [heading mark](writing-pages.md#heading-ids), such as `[#port]`, or else the one made from its words.

In an `.mdx` file, a `<section id="…">` element is looked for first, and what it holds is included, without the element itself:

````mdx
<section id="install">

Run the installer.

</section>
````

When a page has [variants](page-variants.md#showing-a-part-for-some-values), the section is looked for in what the page shows for its value. A section inside a `<show>` is included only on the pages it shows on; the others include nothing in its place, with no warning. Each value can have its own section with the same id.

## Code from a file

A file that isn't Markdown is shown as a code block, in the language its extension names, or its name when it has none, such as `Dockerfile`:

````markdown
<include>../examples/config.ts</include>
````

To show part of a file, mark it with `#region` and `#endregion` comments, and name the region after `#`:

```ts title="examples/config.ts"
// #region options
export const options = {
  port: 4180,
};
// #endregion
```

````markdown
<include>../examples/config.ts#options</include>
````

Any comment style works, such as `//`, `#`, `/* */`, `<!-- -->` and `--`, and so does `#region` on its own, as C# writes it. The marker lines are left out, and so are the marker lines of regions inside it. A region with no `#endregion` runs to the end of the file, with a warning.

`lang` sets the language, and `meta` the words that would follow it on a [code block's](writing-pages.md#code-blocks) opening fence, such as a title and line numbers:

````markdown
<include lang="js" meta='title="config.js" lineNumbers'>../examples/config.ts</include>
````

`lang` on a Markdown file shows the file as written, frontmatter included, as a code block. A page can show its own source this way. `meta` on a Markdown file without `lang` does nothing, and is a warning.

## Where the tag goes

- In a `.md` page, the tag must be a paragraph of its own, with a blank line before and after it. Anywhere else, such as inside a sentence, it is kept as HTML, with a warning.
- In an `.mdx` page, it must be on a line of its own, with a blank line before and after it, or the build stops.
- It works inside a list item or a quote, too.
- An `.md` page can't include an `.mdx` file, since it can't show components. An `.mdx` page can include either.
- `::include[file]` isn't read: it stays as text, with a warning to write `<include>`.

## What it can't read

plainnib reads only text files inside the content folder. It won't include:

- an absolute path, a web address, or a path that leaves the content folder;
- a link (symlink) that leads outside it;
- a path through a file or folder whose name starts with `.`, or through `node_modules`, so `.env` and `.git` stay private;
- a file larger than 1 MB, or one that isn't text, such as a picture.

Each of these, and a file, section or region that isn't there, is a warning, and the page shows "Couldn't include" and the path in its place. With `--strict`, the build fails.

These stop the build, with the file and line:

- a loop, where a file includes itself, directly or through other files;
- includes nested more than 10 deep;
- more than 1,000 includes in one page, or more than 5 MB of included text, counting a file each time it is included, so a few small files that include each other many times can't make a huge page;
- a `cwd` attribute, which reads the path from the project folder, outside the content folder. Write the path relative to the file instead.

The same warning from a file included on many pages is given once.
