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
npm i -D temml
```

plainnib doesn't install Temml itself, so sites without math download nothing for it. Without Temml, or with too old a version, the build stops and says what to run. See [Optional packages](../reference/settings.md#optional-packages).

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

Math works wherever text does: in lists, quotes, notes, tables, components and [included files](including-files.md). In a table, `|` ends a cell even inside math, so write `\vert` instead, or `\lvert x \rvert`.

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

## Math in headings

```markdown
## The $\alpha$ parameter
```

The heading shows the math. Its id leaves the math out, `#the-parameter`, and the table of contents shows the TeX: "The \alpha parameter".

A page's title isn't drawn as math, whether it comes from `title` or from the first `#` heading: it shows the TeX with its dollar signs, there and in the browser tab, the sidebar and search results. Keep math out of titles.

## Markdown copies, search and agents

The [Markdown copies](ai-agents.md#llmstxt-and-markdown-copies), `llms-full.txt` and the [MCP server](ai-agents.md#the-mcp-server) keep each formula as it was written, between its dollar signs or in its `math` block, so agents read the TeX.

[Search](search.md) leaves math out: a formula isn't found by its TeX, but the words around it are.

## What pages load

A page with math loads one stylesheet, `/_plainnib/math/math.css`, about 9 KB: Temml's, with a few lines of plainnib's. Pages without math don't load it, and a site where no page has math doesn't get the file.

The stylesheet draws math in a math font from the reader's computer, such as Cambria Math or STIX Two Math, or else the browser's own.

Temml also has a small font for script letters, the ones `\mathscr` writes. plainnib doesn't copy it into the site, because the font file says it may not be used for commercial purposes. `\mathscr` letters are drawn in a font the reader has instead, so they may look different from Temml's examples.
