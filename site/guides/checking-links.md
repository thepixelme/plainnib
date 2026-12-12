---
title: Checking links
description: Broken links and missing headings on every build, and links to other sites with check.
---

## On every build

Every build checks the links between your pages: links to pages, to files, and to a heading or other element with `#`, on the same page or another one. That includes links in HTML tags, in components, in `_meta.json` and on home page buttons.

Each broken link is a warning with the file and the line, counted from the top of the file:

```text
warning: guides/setup.md:37 links to missing.md, but there is no such page (or it is a draft)
warning: index.md:12 links to #instal, but this page has no heading or element with that id.
```

A `#` link can point to a heading, a tab or accordion `id`, or any `id` in the page's HTML. `#top` always works. Links to [API pages](api-reference.md#linking-to-an-operation) and their operations are checked the same way.

A link whose address starts with `javascript:` would run code, so it is never linked: the page keeps its words, and the build warns. In the settings, such a link stops the build.

## Links to other sites

```bash
npx plainnib check docs-site
```

`check` runs the build's checks, then tries every `http` and `https` link to another site, from your pages, the settings and `_meta.json` files:

- A link counts as broken only when the site answers 404 or 410, which mean the page is gone.
- Anything else that goes wrong, such as 403, 429 or no answer in 10 seconds, is listed as "couldn't check", since the page may still be fine.
- Links to this computer or a private network, such as `localhost` or `192.168.1.1`, are skipped and listed. They are refused even when a public address redirects to one, or a name points to one.
- It checks 8 links at a time, and no more than 2 on the same site. It asks for the headers only, and follows up to 5 redirects.

## Failing on warnings

Add `--strict` to `build` or `check` to make any warning fail the command, for example in CI:

```bash
npx plainnib build docs-site --strict
```

With `--strict`, `build` writes nothing when there is a warning. A site without `url` gets a note rather than a warning, so it still passes.
