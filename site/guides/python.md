---
title: Python pages
description: Pages made from a Python package's docstrings, one for each module and each class, from the JSON griffe writes.
---

plainnib makes pages for a Python package from the JSON that [griffe](https://mkdocstrings.github.io/griffe/) writes about it: a page for each module and each class, with every function, attribute and type alias, their signatures, and their docstrings. plainnib doesn't run Python itself. You make the JSON with griffe, and plainnib reads it when the site is built.

## Make the JSON

griffe reads a package's source without running it, and `griffe dump` writes what it found as JSON:

```bash
pip install griffe
griffe dump mypackage --full --docstyle google -o docs-site/api/mypackage.json
```

- `--full` is needed. Without it, the JSON doesn't say which file each object is in, so the pages can't link to the source, and docstrings aren't split into sections. A file made without it builds, with a warning saying so.
- `--docstyle` names the style your docstrings are written in: `google`, `numpy` or `sphinx`. griffe then splits each docstring into its parts, such as the parameters and what is returned, and the pages show each part as a list. Without it, docstrings are shown whole, as Markdown.
- When the package is in a folder such as `src`, add `-s src` so griffe finds it: `griffe dump mypackage -s src --full …`.

There are two places to make it.

### Keep it in the content folder

Run the command when the package changes, and commit the file with your docs. The site is then built with plainnib alone. The JSON names the folder it was made in, such as `/home/you/project`. plainnib never shows that path, and the site doesn't serve the file under any name, even when `file` names it through a link or in other capitals, but a committed file keeps it in your repository.

### Make it when the site is built

Run griffe in the job that builds the site, before `plainnib build`, and don't commit the file. In a GitHub Actions workflow, such as the one in [GitHub Pages](../deploy/github-pages.md), that is one step more:

```yaml
      - run: npm ci
      - run: pipx run --spec griffe griffe dump mypackage -s src --full --docstyle google -o docs-site/api/mypackage.json
      - run: npx plainnib build docs-site --strict
```

The pages then always match the code being published, and the file never reaches the repository. Write the version you use, such as `--spec griffe==2.4.1`, so every build reads the package the same way.

## Set it up

Add a `python` entry to `plainnib.json`:

```json
{
  "github": { "repo": "owner/mypackage" },
  "python": [{ "file": "api/mypackage.json", "folder": "reference/python", "source": "src" }]
}
```

| Key | Default | What it does |
|---|---|---|
| `file` | none, required | griffe's JSON, written relative to the content folder. It must be inside it |
| `folder` | none, required | The folder the pages go in, relative to the content folder |
| `source` | `""` | The folder in the repository that holds the package, such as `"src"`, for [links to the source](#links-to-the-source). `""` is the repository's top |
| `private` | `false` | `true` shows [private names](#which-names-are-shown) too |

Add an entry for each package, each with its own folder. plainnib reads the JSON of griffe 2.

## The pages

The pages are made in memory each time the site is built, and follow the package. For a package `geometry`, the folder holds:

- the folder's own page, "Python API", which lists every module and class with the first line of its docstring;
- a page for each module, such as `reference/python/geometry/measure/` for `geometry.measure`, titled with its full name;
- a page for each class, in the folder of its module, such as `reference/python/geometry/shapes/point/` for `geometry.shapes.Point`, titled with its name. A class inside a class is in the folder of the outer one.

A module with pages inside it, such as a package with submodules, is the own page of its folder. Two names that make the same address, such as a class `Point` and a module `point` in the same package, get `point` and `point-1`, and a module or class named `index` gets `index-1`, since `index` is the folder's own page.

The pages are like pages written by hand: they are in the sidebar, search, `llms.txt`, the Markdown copies and the [MCP server](ai-agents.md), and links to them are checked. An `index.md` or a `_meta.json` in the folder works as it does for [API reference pages](api-reference.md#pages-of-your-own-in-the-folder).

Functions, attributes and type aliases are shown on the page of their module or class, each under a heading whose id is its full dotted name, as Python's own tools link them. Link to one by that name:

```markdown
See [how to move a point](../reference/python/geometry/shapes/point.md#geometry.shapes.Point.moved).
```

## What a page shows

A module's page shows its docstring, then:

- its submodules and its classes, each linked to its page;
- its type aliases, attributes and functions, each in full.

A class's page starts with how Python writes it, such as `class geometry.shapes.Circle(Shape)`, with each base class linked to its page. Then it shows its docstring, its attributes and methods in full, and the classes inside it.

Each function, attribute and type alias shows:

- its signature as Python writes it, such as `moved(dx: float, /, dy: float = 0.0, *, scale: float = 1.0) -> Point`, with its decorators above it. A method's `self` or `cls` is left out, and a signature longer than 88 characters has a line for each parameter;
- what griffe says about it, such as `property`, `classmethod` or `instance-attribute`;
- a link to its lines on GitHub, and a notice when it is deprecated;
- its docstring.

Names in annotations and base classes link to the page that shows them, wherever the package defines them. Names from elsewhere, such as `float` or `typing.Any`, are plain text.

## Docstrings

With `--docstyle`, each docstring is shown in its parts, each under a label:

- **Parameters**, **Other parameters** and **Type parameters**: each with its type and default, from the docstring or else from the signature, and its description;
- **Returns**, **Yields**, **Receives**, **Raises** and **Warns**: each with its type and description;
- **Attributes**, and other lists of members: each name links to its heading;
- **Examples**: the prose, and the code typed at Python's prompt (`>>>`) as code;
- notes, warnings and deprecations, with their text.

Text in a docstring, and a docstring shown whole, is Markdown. Code typed at Python's prompt, from a `>>>` line to the next blank line, is shown as code too, rather than as the quotes Markdown would make of `>`.

Docstrings come from the package's source, and are shown as text: any HTML in them is shown as written, and only links to web pages, to pages of the site and to `#` anchors are kept. A file with HTML in its docstrings gets one warning, saying how many have it, so `--strict` catches it.

## Which names are shown

- **Private names**, which start with `_`, are left out, with what is inside them, such as a private module and its classes. Special names that start and end with two underscores, such as `__init__` and `__call__`, aren't private: they are part of how a class is used, so they are shown. With `"private": true`, private names are shown too.
- **`__all__`**: a module that lists `__all__` shows those names, in that order, and nothing else of its own. Its submodules are shown whether it lists them or not.
- **Imported names**: a module without `__all__` shows what it defines, in the order of its lines, and leaves out what it imports. A name a module imports and lists in `__all__` links to where it is defined. When that place isn't shown, such as a class kept in a private module, `_units.py`, and exported by the package, the class is shown where the package exports it, as `geometry.Unit`, with its own page. A name imported from outside the package is listed as such.

## Links to the source

With [`github`](github.md) naming a repository, each module, class, function and attribute links to its lines on GitHub, such as `https://github.com/owner/mypackage/blob/main/src/geometry/shapes.py#L86-L116`. The link is the repository, the branch `github` names, or else the repository's default branch, then `source`, then the file's path in the package.

Pages name a file only by its path in the package, such as `geometry/shapes.py`, never by where it was on the computer that made the JSON. Without `github`, or with only its address, there are no links to the source.

With [edit links](github.md#edit-links) on, `"edit": true` in `github`, a module's or class's page opens its source file in GitHub's editor, such as `https://github.com/owner/mypackage/edit/main/src/geometry/shapes.py`, on the branch the edit links use. The overview page, and every page of a site that doesn't link to the source, has no edit link, rather than one to the JSON.

## Problems in the file

- A file that isn't griffe's JSON for a package, or that isn't there, stops the build, naming the file.
- A file made without `--full` builds, with a warning.
- A field or kind of object that griffe 2 doesn't write, which may mean a newer griffe, gets one warning naming it, and the pages show the rest.
- A package can't make the build slow or huge. Modules and classes nested more than 64 deep are left out from there, with a warning, an expression nested more than 64 deep, counting the `lambda`s inside it, is cut short with `…`, and a file larger than 50 MB stops the build.

## For AI agents

Each page has a Markdown copy like any other page: the signatures as Python code blocks, and the docstrings' parts as lists. So `llms-full.txt`, search and the MCP server's `read_page` and `search_docs` cover every module, class and function.
