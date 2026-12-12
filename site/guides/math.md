---
title: Math
description: Formulas written in TeX between dollar signs, drawn as MathML when the site is built.
---

With the `math` setting, TeX between dollar signs becomes math:

````markdown
The energy is $E = mc^2$, and the area under the curve is

$$
\int_0^1 x^2 \, dx = \frac{1}{3}
$$
````

The first formula sits in its sentence, and the second is a block of its own. Each is drawn when the site is built, by [Temml](https://temml.org), as MathML, which browsers draw themselves, so pages run no script for math. Temml's [list of functions](https://temml.org/docs/en/supported.html) shows the TeX it reads.

## Turn it on

```json title="plainnib.json"
{ "math": true }
```

Then install Temml in your project:

```bash
npm i -D temml@^0.14.1
```

plainnib doesn't install Temml itself, so sites without math download nothing for it. Without Temml, or with a version other than 0.14, the build stops and says what to run, and where. See [Optional packages](../reference/settings.md#optional-packages).

Math is off by default because docs often hold prices and shell variables, such as `$5` and `$HOME`.

## Writing math

- `$…$` is math inside a line: `$x^2$`. It can run over several lines of one paragraph.
- A line holding only `$$` starts a block, and the next line holding only `$$` ends it.
- `$$…$$` alone in a paragraph is a block too: `$$\sum_{i=1}^{n} i$$`. Inside a sentence, it is drawn as a block on a line of its own, in the middle of the paragraph.
- A `math` code block is a block:

  ````markdown
  ```math
  a^2 + b^2 = c^2
  ```
  ````

- A line of three or more dollar signs starts a block that only a line of at least as many ends, so the block can hold a line of `$$`.

Math works wherever text does: in lists, quotes, notes, tables, components and [included files](including-files.md). In a table, `|` ends a cell even inside math, so write `\|` for a bar, as in code: `$\|x\|$` is the absolute value of x. For the double bar that `\|` is in TeX, write `\Vert` there.

In an image's alt text, math stays as written, with its dollar signs, since alt text can only be text.

## Dollar signs that stay text

Prices and other dollar signs stay as they are:

```markdown
It costs $5 and $10, or US$20.
```

- A `$` followed by a space, or at the end of a line, doesn't start math.
- A closing `$` must follow something other than a space, and can't be followed by a digit. In `$5 and $10`, the second `$` follows a space, so it doesn't close the first.
- `\$` writes a dollar sign: `\$x\$` shows the letter between two dollar signs, not math.
- Dollar signs in code spans and code blocks are code: `` `$HOME` `` stays as written.
- `$$ $$`, with nothing between, isn't math.

Inside math, `\$` is TeX's own dollar sign, and doesn't end the formula.

## In .mdx pages

Inside math, nothing else is read, so `{`, `}`, `<` and `_` are TeX in `.mdx` pages too:

```mdx
Half is $\frac{1}{2}$, and the set $\{x \mid x < 1\}$ is open.
```

Without the `math` setting, `{1}` there would be code, which `.mdx` pages can't hold, and the build would stop.

## Formulas Temml can't read

A formula Temml can't read is shown as code, and the build warns, with the file, line and Temml's reason:

```text
warning: guide.md:30: Temml can't read the formula $\frac{1}{$: Unexpected end of input in a macro argument, expected '}' at end of input. It is shown as code.
```

A `$$` line with no `$$` line to end it is a warning too. Its block runs to the end of what holds it: the quote, the list item or the page. With `--strict`, either warning fails the build.

## Formulas too large to draw

A few lines of TeX can define macros that grow to millions of characters. So that one formula can't make a page of many megabytes, or use up the build's memory, each is held to limits. A formula past one is shown as code, with a warning that names the file, the line and the limit:

| Limit | Size |
| --- | --- |
| TeX in one formula | 10,000 characters |
| Memory to draw one formula | 32 MB |
| MathML one formula draws | 500,000 characters |
| MathML on one page | 5,000,000 characters |

Real formulas stay far below these: a page of ordinary math draws a few hundred kilobytes. Past the page's limit, the build warns once, and that formula and those after it on the page are shown as code.

## Equation numbers and references

`\tag{…}` and environments such as `equation` number a formula. `\label{…}` gives a numbered formula an id, for a link such as `[the energy equation](#energy)`. When a heading or another formula on the page already has that id, the formula's gets `-1`, `-2` and so on added, as headings do, so `#energy` stays the heading's.

`\ref{…}` and `\eqref{…}` aren't supported: Temml fills them in only with a script, which pages don't load. A formula using either is shown as code, with a warning.

## Math in headings

```markdown
## The $\alpha$ parameter
```

The heading shows the math, and so does the table of contents beside the page and in `<InlineTOC>`. Its id leaves the math out: `#the-parameter`.

## Math in titles

A page's title can have math, whether it comes from `title` or from the first `#` heading:

```markdown
---
title: The $\lambda$ calculus
---
```

The math is drawn in the page's heading, the sidebar, the breadcrumbs and the previous and next links. Places that can only hold text show the TeX as written, with its dollar signs: the browser tab, the preview image and tags for links shared elsewhere, search results, `llms.txt`, the Markdown copies and the MCP server.

## Markdown copies, search and agents

The [Markdown copies](ai-agents.md#llmstxt-and-markdown-copies), `llms-full.txt` and the [MCP server](ai-agents.md#the-mcp-server) keep each formula as it was written, between its dollar signs or in its `math` block, so agents read the TeX.

[Search](search.md) leaves math out: a formula isn't found by its TeX, but the words around it are.

## What pages load

A page with math loads one stylesheet, `/_plainnib/math/math.css`, about 10 KB: Temml's, with a few lines of plainnib's. A page whose sidebar shows a title with math loads it too. Other pages don't, and a site with no math anywhere doesn't get the file.

The stylesheet draws math in a math font from the reader's computer, such as Cambria Math or STIX Two Math, or else the browser's own, a little larger than the text around it, since math fonts draw their letters small.

Browsers draw MathML themselves, and Chrome and Safari draw a few symbols less well than Firefox, such as arrows under a long label, `\xrightarrow{…}`, which don't stretch.

Temml also has a small font for script letters, the ones `\mathscr` writes. plainnib doesn't copy it into the site, because the font file says it may not be used for commercial purposes. `\mathscr` letters are drawn in a font the reader has instead, so they may look different from Temml's examples.
