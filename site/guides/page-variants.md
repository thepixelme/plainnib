---
title: Page variants
description: Make a page once for each framework, platform or other value, and show parts of it for some values only.
---

Some guides differ only in a few words for each framework, package manager or platform. A folder named in square brackets, such as `[framework]`, makes each page inside it once for each value. In `.mdx` pages, `{props.framework}` writes the value, and `<show>` keeps a part for some values only.

```text
guides/
  [framework]/
    _meta.json        lists the values: next and astro
    install.mdx       at /guides/next/install/ and /guides/astro/install/
    deploy.mdx        at /guides/next/deploy/ and /guides/astro/deploy/
```

```json title="guides/[framework]/_meta.json"
{ "staticParams": [{ "framework": "next" }, { "framework": "astro" }] }
```

```mdx title="guides/[framework]/install.mdx"
---
title: Install for {props.framework}
---

Add plainnib to your {props.framework} project.

<show when={props.framework === 'astro'}>
Then add the integration to `astro.config.mjs`.
</show>
```

`/guides/astro/install/` is titled "Install for astro" and ends with the line about `astro.config.mjs`. `/guides/next/install/` is titled "Install for next", without it.

## Values

`staticParams` in the `[name]` folder's `_meta.json` lists the values, an item for each, named after the folder without its brackets: `[framework]` takes `"framework"`.

- Values become part of addresses, so they follow the rules for a [`slug`](writing-pages.md#page-addresses): letters of any language, digits, `-`, `_` and `.`. A value can't hold a `/`, start with `.`, or be `.`, `..` or `index`.
- A value is text, so a number goes in quotes: `"2"`, not `2`.
- The same value twice, or two values that differ only in capitals, stop the build.
- The folder's name starts with a letter, then has letters, digits or `_`, so pages can read it as `props.name`: `[my_framework]`, not `[my-framework]`.

Each of these mistakes stops the build, with a message naming the file. So does a `[name]` folder with no values, with a message saying where to list them. `staticParams` in the `_meta.json` of a folder that isn't a `[name]` folder is ignored, with a warning.

### One page, other values

A page's own frontmatter can list its values. They replace its folder's, for that page only:

```yaml title="guides/[framework]/migrate.mdx"
---
title: Migrate
staticParams:
  - framework: next
---
```

This page is made only for `next`, at `/guides/next/migrate/`. Outside a `[name]` folder, `staticParams` in the frontmatter is ignored, with a warning.

A value that only some pages' frontmatter lists, such as `remix` in a folder whose `_meta.json` lists `next` and `astro`, makes a folder of its own too. It comes after the `_meta.json`'s values, which keep their order.

### Folders inside folders

`[name]` folders inside each other make a page for every pair of values:

```text
guides/
  [framework]/
    _meta.json        next and astro
    [pm]/
      _meta.json      npm and pnpm
      run.mdx         at /guides/next/npm/run/, /guides/next/pnpm/run/,
                      /guides/astro/npm/run/ and /guides/astro/pnpm/run/
```

`run.mdx` has `props.framework` and `props.pm`. In its frontmatter, each item of `staticParams` gives both: `- { framework: next, pm: npm }`. Two folders with the same name in one path, such as `[v]/guide/[v]/`, stop the build.

The pages add up quickly: three folders of ten values make a thousand pages from each file. One file can make at most 1,000 pages, and all the files in `[name]` folders 20,000, in every language together. Past either, the build stops before making them, naming the file, its folders and how many pages they would make.

## A page written for one value

A page written for one value replaces the page made for it. With `guides/astro/deploy.mdx` beside `guides/[framework]/`, `/guides/astro/deploy/` shows that page, and `/guides/next/deploy/` the one made from `[framework]/deploy.mdx`.

```text
guides/
  [framework]/
    deploy.mdx        at /guides/next/deploy/
  astro/
    deploy.mdx        at /guides/astro/deploy/
```

The written page has the values of its place, so `{props.framework}` is `astro` in it. Its edit link opens its own file, and the edit links of the pages made from `[framework]/deploy.mdx` open that one. With [translations](#with-translations), it replaces the page made for its value in every language.

## In the sidebar

Each value is a folder in the sidebar, titled by the value with a capital first letter: "Next", "Astro". Each takes the `[name]` folder's `_meta.json` for its order, icon and other settings, except its title. To give one value's folder a title of its own, add a `_meta.json` to a folder with the value's name:

```json title="guides/astro/_meta.json"
{ "title": "Astro 5" }
```

In the `pages` list of the folder around them, the `[name]` folder's name stands for all its value folders, in the values' order:

```json title="guides/_meta.json"
{ "pages": ["overview", "[framework]", "..."] }
```

Without a list, they are sorted with the folder's other items, and keep the values' order among themselves: the order of the `[name]` folder's `_meta.json`, then any values only pages' frontmatter lists, in the order the build meets them.

An `index.mdx` in a `[name]` folder is the page of each value's folder. Without a title of its own, it takes its folder's title, so the page, the pager and the sidebar agree: "Next", or "Astro 5" with the `_meta.json` above.

## Writing the value

In an `.mdx` page, `{props.framework}` is replaced by the page's value:

- in text and headings: `## Steps for {props.framework}`. The heading's id and its line in the table of contents have the value too: `#steps-for-astro`;
- as an attribute's whole value: `<Callout title={props.framework}>`;
- in the frontmatter's `title` and `description`, in `.md` pages too.

The value goes in as plain text: Markdown or HTML in it is shown as written. Inside code, `{props.framework}` stays as written. Anything else in braces, such as `{props.framework.toUpperCase()}`, is code, and stops the build, as in any `.mdx` page.

A name the page doesn't have, such as `{props.fw}` in a page inside `[framework]`, stops the build, naming the ones it has:

```text
guides/[framework]/a.mdx:5:8: {props.fw} asks for the value "fw", but this page has only "framework". Each is named after its folder, without the brackets: [framework]/ gives props.framework.
```

So does `{props.…}` in a page outside `[name]` folders, in an `.mdx` page's body and in any page's title or description. In a title or description, only `{props.name}` is read: other braces, such as `{props}` or `{props.framework.name}`, stay as written. In the body of an `.md` page, `{props.…}` and `<show>` aren't read: they stay as written.

## Showing a part for some values

`<show when={…}>` keeps what it holds on the pages whose values meet the condition, and takes it out of the others. It works around blocks, and inside a sentence:

```mdx
<show when={props.framework === 'astro' && props.pm !== 'npm'}>
Run `pnpm astro add plainnib`.
</show>

Start it with <show when={props.pm === 'npm'}>`npm run dev`</show><show when={props.pm === 'pnpm'}>`pnpm dev`</show>.
```

`when` may use only:

- `props.name`;
- text in quotes, `'astro'` or `"astro"`;
- `===` and `!==`, which compare one `props.name` with one text;
- `&&`, `||` and `!`;
- brackets.

Pages run no code, so anything else stops the build, with the file, line and column of the part, and what to write instead:

```text
guides/[framework]/a.mdx:3:13: "when" on <show> can't use == in props.framework == 'astro'; write === instead. It may use only props.name, text in quotes, ===, !==, &&, ||, ! and brackets, because pages run no code.
```

More of them, each after `"when" on <show>`:

| `when` | The build says |
|---|---|
| `props.framework === 2` | can't use the number 2; write text in quotes, such as '2' |
| `props['framework'] === 'next'` | can't use props['framework']; write props.framework |
| `props.framework.startsWith('a')` | can't use props.framework.startsWith('a'), which calls a function |
| `` props.framework === `next` `` | can't use the template \`next\`; write text in 'quotes' or "quotes" |
| `props.framework === props.pm` | can't use props.framework === props.pm: === and !== compare one props.name with one text in quotes, such as props.framework === 'astro' |
| `props.framework ?? 'next'` | can't use ?? in props.framework ?? 'next' |
| `window.framework` | can't use window.framework; only props.name can be read, such as props.framework |

`<show>` needs one `when`, written in braces. `<show when="astro">`, two `when`s or another attribute stop the build too.

### Around steps, tabs and code

`<show>` can be nested, and can wrap:

- a [step](components.mdx#steps): the steps shown are numbered in order;
- a [tab](components.mdx#tabs), or a code block in a [group of code tabs](writing-pages.md#code-tabs): the hidden tab leaves the group, and a group with no tabs left is left out;
- a whole [`package-install` block](writing-pages.md#install-commands).

````mdx
```bash tab="npm"
npm i plainnib
```

<show when={props.framework === 'next'}>
```bash tab="bun"
bun add plainnib
```
</show>

```bash tab="pnpm"
pnpm add plainnib
```
````

The three blocks make one group, with a Bun tab on the Next pages only.

### What hidden content is left out of

Hidden content is left out of the page, its table of contents and heading ids, its Markdown copy, search and the llms files. Two parts shown for different values can use the same id.

It is still checked: a name the page doesn't have, or a `when` that isn't allowed, stops the build for every value, not only for the one that shows it. Both sides of `&&` and `||` are checked for the same reason. A file [included](including-files.md) in an `.mdx` page reads the page's values too.

## Links

A link between files in a `[name]` folder stays with the page's values: in `/guides/astro/install/`, `[deploy it](./deploy.mdx)` goes to `/guides/astro/deploy/`.

When a link can't stay with them, it goes to the first page made from the file. That happens with a link from outside the folder, which has no values, and with a link to a page that isn't made for the linking page's value: from an Astro page, `./migrate.mdx` above goes to `/guides/next/migrate/`. The build warns when the page it goes to isn't made for the linking page's value, as there, and when there was more than one page to choose from:

```text
warning: index.md:3 links to guides/[framework]/install.mdx, which is a page for each framework, so it goes to the first, /guides/next/install/. To choose one, link its address instead, such as /guides/astro/install/
```

To choose one, link its address, such as `/guides/astro/install/`.

## Search, llms files and agents

Each page made for a value has its own address, Markdown copy and search entries. In search results and `llms.txt`, its title is followed by the titles of its value folders, such as "Deploy (Astro 5)", unless its title already names the value, as "Install for astro" does.

The [MCP server's](ai-agents.md#languages-and-variants) `list_pages` and `read_page` add a line naming the values, such as `Variant: framework = astro, pm = pnpm.`, and `/_plainnib/pages.json` has each page's values under `props`.

## With translations

A [translation](translations.md) in a `[name]` folder, such as `guides/[framework]/install.vi.mdx`, is made for each value too: `/vi/guides/next/install/` and `/vi/guides/astro/install/`.

- The values come from the default language's `_meta.json` only, since every language has the same addresses. `staticParams` in `_meta.vi.json` is ignored, with a warning.
- A translation is made for the values its original is made for, unless its own frontmatter lists others.
- A page written for one value replaces the page made for it in every language, so each language shows that page at its address. With `guides/astro/deploy.mdx` and `guides/[framework]/deploy.vi.mdx`, `/vi/guides/astro/deploy/` shows the written page's translation, `guides/astro/deploy.vi.mdx`. Until there is one, it shows `guides/astro/deploy.mdx` untranslated, with the notice other untranslated pages have. `deploy.vi.mdx` in `[framework]` makes the Vietnamese pages for the other values, such as `/vi/guides/next/deploy/`.
- The written page's translation has its values, so `{props.framework}` is `astro` in `guides/astro/deploy.vi.mdx` too.
- A page written in another language only, such as `guides/astro/deploy.vi.mdx` with no `guides/astro/deploy.mdx`, replaces the page made for its value in its own language.
- Links in a translation stay with its language and its values.
