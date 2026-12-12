---
title: TypeScript code
description: JavaScript tabs, hover info and type tables, made by TypeScript 7.1 when the site is built.
---

Three features read code with TypeScript when the site is built:

- `ts2js` after a code block's language adds a tab with the JavaScript that TypeScript writes from it. See [JavaScript tabs](#javascript-tabs).
- `twoslash` has TypeScript check the block, and shows what each name is when the reader points at it. See [Hover info](#hover-info).
- `<AutoTypeTable>`, in an `.mdx` page, makes a type table from a type in a TypeScript file. See [Generated type tables](#generated-type-tables).

Each is drawn into the page as HTML, so readers' browsers run no TypeScript, and pages work without JavaScript.

## Install TypeScript

No setting turns these on: a page that uses one asks for TypeScript. Install TypeScript 7.1 in your project, the folder with the `package.json` that holds the content folder:

```bash
npm i -D typescript@^7.1.1-rc
```

On 10 December 2026, TypeScript 7.1 is still a release candidate, 7.1.1-rc. plainnib works with it, and with later release candidates, whose versions end in `-rc` or `-rc.` and a number, such as 7.1.2-rc.1. The command installs the release once there is one. Older versions, such as 5.x and 7.0, don't work, and neither do betas or nightly builds.

plainnib doesn't install TypeScript itself, so sites that don't use these features download nothing for them, and their builds never look for it. It uses the project's own `typescript` package, so installing 7.1 changes the version the rest of the project uses too.

Without TypeScript, or with another version, the build stops, naming the page and line that need it and the command to run:

```text
error: Writing JavaScript from TypeScript needs the package typescript 7.1.0 or a newer 7.x, because guide.md:12 has a `ts ts2js` block, but it isn't installed: it was looked for from /projects/shop, which holds the site's package.json, and beside plainnib. To install it, run this in /projects/shop: npm i -D typescript@^7.1.1-rc
```

Every command that reads the pages needs it: `build`, `dev`, `check`, and `mcp` given a content folder. TypeScript runs as a program of its own, started at the first page that needs it. A build stops it when it ends, and `dev` keeps it running until you stop `dev`. See [Optional packages](../reference/settings.md#optional-packages) for where packages are looked for.

Stopped with Ctrl+C, or by a signal to end, such as a cancelled CI job's, `build`, `check` and `mcp` stop TypeScript too, remove the files they wrote for it, and exit with 130 for Ctrl+C or 143 for the signal. If TypeScript is in the middle of a page, they stop once it answers. Files left by a plainnib that couldn't remove them, such as one killed outright, are removed by the next build of the project.

### The project's tsconfig.json

Hover info and type tables read code with the `tsconfig.json` beside the project's `package.json`, so its `paths`, `types` and `jsx` work as they do in the project. Settings that write files or tie code to the project's folders, such as `outDir`, `rootDir`, `declaration` and `composite`, are left out, since nothing is written.

Without a `tsconfig.json`, code is read with strict settings, for today's JavaScript, with modules found as a bundler finds them, and JSX for React.

A problem in the `tsconfig.json`, such as a setting TypeScript doesn't know, is a warning, once per build, however many pages read it. JavaScript tabs don't read it: they always write the same kind of JavaScript.

### Files TypeScript reads

For hover info and type tables, TypeScript follows a file's imports, as it does in the project. For pages, it reads only:

- TypeScript's own types, and packages in `node_modules` folders.
- Files in the content folder, the project folder and the folders named in [`typeSources`](#where-types-are-read-from), outside any folder or file whose name starts with `.`, such as `.env` or `.private/`.

So a page can't show what is in a file elsewhere on the computer, or in a hidden folder of the project, through an import, a `paths` entry, or a `/// <reference>`. A block or table that leads TypeScript to such a file is a warning naming the file and the page's line. A `twoslash` block is then shown as plain code, without hover info, and a type table as "Couldn't read …". Nothing of the file reaches the site:

```text
warning: guide.md:12: this twoslash block leads TypeScript to .private/keys.ts, which it may not read: it reads for pages only packages in node_modules, and files in the content folder, the project folder and the "typeSources" folders, outside any folder or file whose name starts with ".". It is shown as plain code, without hover info.
```

A package linked into `node_modules` from outside the project, such as one of a workspace, is read where the link leads. To use its types, name its folder in `typeSources`.

### How much code TypeScript is given

TypeScript is given at most 300 lines and 10,000 characters from one block, in lines of at most 200 characters, and at most 30,000 characters of `twoslash` code from one page. Examples in docs are rarely more than a few dozen lines. TypeScript repeats the lines each error is on in the error, so a block of long lines with many errors can take gigabytes of memory, and stop the build.

A block past a limit is a warning naming its line and the limit. A `twoslash` block is then shown as plain code, without hover info, and a `ts2js` block as TypeScript only:

```text
warning: guide.md:20: this twoslash block has 340 lines, more than the 300 TypeScript is given from one block, so it is shown as plain code, without hover info.
```

## JavaScript tabs

`ts2js` after `ts` or `tsx` shows the code in two tabs, TypeScript and JavaScript:

````markdown
```ts ts2js title="src/greet.ts"
interface Person {
  name: string;
}

export function greet(person: Person): string {
  return `Hello, ${person.name}`;
}
```
````

The TypeScript tab shows the block as written. The JavaScript tab shows what TypeScript writes from it:

```js title="src/greet.js"
export function greet(person) {
    return `Hello, ${person.name}`;
}
```

- The JavaScript is TypeScript's own, for today's JavaScript, with modules. Types and `import type` lines are taken out, and an `enum` becomes the code TypeScript writes for it. Nothing formats it, so it is indented as TypeScript indents, with four spaces. Blank lines are kept where they can be.
- After `tsx`, the tab is `jsx`, with the JSX kept as JSX.
- The JavaScript tab has the same line numbers, and the block's title with its extension changed: `app.tsx` becomes `app.jsx`, and `.mts` becomes `.mjs`. Other titles stay as they are.
- [Marks](writing-pages.md#marking-lines-and-words) such as `[!code highlight]` mark lines of the TypeScript, so only its tab shows them.
- Every set of these tabs is in one group, so a reader who picks JavaScript sees JavaScript on every page, and the browser remembers the choice for the next visit. Without JavaScript running in the browser, both blocks show, one after the other, under their labels, as other [code tabs](writing-pages.md#code-tabs) do.
- The code isn't type-checked, so a type error doesn't stop the tabs. A block TypeScript can't read, such as one with a missing bracket, shows as TypeScript only, with a warning naming its line. So does a block of types alone, which gives no JavaScript, and a block past [the limits](#how-much-code-typescript-is-given).
- The JavaScript starts with `"use strict";` only when the block does, and ends with `export {};` only when the block has its own.
- `ts2js` makes tabs of its own, so `tab` and `tab-group` on the same block are ignored, with a warning.
- It works in `.md` and `.mdx` pages, inside components, and in [included files](including-files.md): `<include lang="ts" meta="ts2js">./_code/greet.ts</include>`.

On a [translated](translations.md#every-string) site, the labels are the strings `code.typescript` and `code.javascript`. They are asked of each language once a page has a `ts2js` block.

## Hover info

`twoslash` after `ts` or `tsx` has TypeScript check the block when the site is built:

````markdown
```ts twoslash
interface Person {
  /** What the person is called. */
  name: string;
}

const ada: Person = { name: 'Ada' };
const greeting = `Hello, ${ada.name}`;
//    ^?
```
````

Each name then shows what TypeScript says it is, in a popup, when the reader points at it or reaches it with the Tab key. `ada` shows `const ada: Person`, and `name` in `ada.name` shows `(property) Person.name: string`, with its doc comment under it. The `// ^?` line isn't shown. In its place, a box under the line above points up at `greeting` and says `const greeting: string`.

The marks come from [Twoslash](https://github.com/twoslashes/twoslash), which Fumadocs uses, so most blocks move between the two as they are. plainnib asks TypeScript itself, and doesn't use the Twoslash package.

### Marks

A mark is a line holding only a `//` comment. Its line isn't shown.

| Mark | What it does |
|---|---|
| `// ^?` | Shows the type of the name above its `^`, in a box under that line. Several in a row can ask about one line |
| `// @errors: 2322 2588` | Lists the errors the block expects, by number. Each is shown in a box under its line, with the code it is about underlined |
| `// @noErrors` | Expects any error, and shows none |
| `// ---cut---` | Hides the lines above it. They are still checked, so they can hold the setup the code shown needs |
| `// ---cut-after---` | Hides the lines from it to the end |

````markdown
```ts twoslash
// @errors: 2339
const prices = { tea: 3, cake: 5 };
// ---cut---
const total = prices.tea + prices.coffee;
```
````

Readers see one line, with `coffee` underlined, and under it TypeScript's message: "Property 'coffee' does not exist on type '{ tea: number; cake: number; }'. TS2339".

A block's title, its line numbers and its `[!code …]` marks work as on any code block.

### Errors

An error the block doesn't list is a warning, with the page's file and line, so `--strict` catches code that no longer compiles:

```text
warning: guide.md:14: TypeScript finds an error this twoslash block doesn't expect: Type 'number' is not assignable to type 'string' (2322). Fix the code, or list 2322 in a "// @errors:" line to show it.
```

An error that `// @errors:` lists and TypeScript doesn't raise is a warning too. So is a `^?` whose caret is under no name.

Names that are declared and never used aren't errors, even with `noUnusedLocals` in the `tsconfig.json`, since docs declare names to show them.

### Imports

Each block is a module of its own, so two blocks on a page can declare the same names. A block that declares names for every file, with `declare global`, `declare module` or a `/// <reference>`, is checked apart from the page's other blocks, so what it declares doesn't change theirs.

The build writes each block to a file in `node_modules/.cache/plainnib/`, in the site's project, and removes the files when TypeScript stops. A block can import the project's packages, as the project's own files do:

````markdown
```ts twoslash
import { createClient } from 'my-package';
```
````

A relative import, such as `./greet`, is read from that folder, not from the page, so it isn't found. To import the site's own files, name them in `paths` in the `tsconfig.json`:

```json title="tsconfig.json"
{
  "compilerOptions": {
    "paths": { "#docs/*": ["./docs-site/*"] }
  }
}
```

A block can then import `#docs/greet`.

A site without a `package.json` has no project folder, so its blocks are checked in a temporary folder instead, where only TypeScript's own types are found.

### What readers see

- A popup shows the name's kind, such as `const` or `(property)`, and its type, highlighted as TypeScript, then its doc comment and tags, such as `@param`, as text.
- It opens when the reader points at the name or reaches it with Tab, and closes when they move away. Escape closes it too.
- Popups are HTML and CSS, so they work without JavaScript. Only Escape needs it, and leaving an open popup out of code the reader selects and copies. A screen reader reads each popup as its name's description, and the words "Type:" and "Error:" before each box.
- The copy button copies the code as shown, without the popups and boxes. So does selecting the code and copying it; text selected inside a popup is copied as it is.
- A printed page has the boxes, and no popups.

On a [translated](translations.md#every-string) site, the words before the boxes are the strings `code.type` and `code.error`. They are asked of each language once a page has a `twoslash` block.

## Generated type tables

In an `.mdx` page, `<AutoTypeTable>` makes a [type table](components.mdx#type-tables) from a type in a TypeScript file. Say a package keeps its docs in `docs-site/` and its source in `src/`:

```text
my-package/
├── package.json
├── src/
│   └── options.ts
└── docs-site/         the content folder
    ├── plainnib.json
    └── client.mdx
```

```ts title="src/options.ts"
/** How a client is made. */
export interface ClientOptions {
  /** The address of the API, such as `https://api.example.com`. */
  baseUrl: string;
  /**
   * How long to wait for an answer, in milliseconds.
   * @default 5000
   */
  timeout?: number;
  /** @deprecated Use `timeout`. */
  wait?: number;
  /** @internal */
  debug?: boolean;
}
```

```json title="docs-site/plainnib.json"
{ "typeSources": ["../src"] }
```

```mdx title="docs-site/client.mdx"
<AutoTypeTable path="../src/options.ts" name="ClientOptions" />
```

The page shows the table `<TypeTable>` draws, with three rows. `baseUrl` is a required `string`, `timeout` a `number` whose default is `5000`, and `wait` is struck through and marked deprecated, with "Use `timeout`." under it. `debug` is left out, as it is marked `@internal`.

- `path` is the file, written relative to the page, as for `<include>`. Fumadocs reads it from the project folder instead. When a path written that way isn't found, the warning says how to write it.
- `name` is a type the file exports: an interface, a type alias of an object type, or object types joined with `&`. It can be exported where it is written, or from another file with `export { … } from`.
- The fields come in TypeScript's order: an interface's own fields as written, then those it extends.
- A field's type is as TypeScript writes it. A union's members come in TypeScript's order, not as written: `'small' | 'large'` is shown as `"large" | "small"`. A long type is shortened as an editor shortens it, with `... 82 more ...` in place of the middle of a union. A type named from another file keeps its name, such as `Size`. An optional field's type is shown without the `| undefined` TypeScript adds to it.
- The default comes from `@default`, or TSDoc's `@defaultValue`. `@deprecated` strikes the field through, and its note follows the description.
- The doc comment is the description, read as Markdown. It comes from a file, so it is read as a [JSON Schema's](components.mdx#json-schema) descriptions are: HTML in it is shown as written, and a link that could run code keeps only its words. Links in it are checked like the page's own.
- Index signatures, such as `[key: string]: unknown`, aren't fields, and are left out.
- A table can be inside tabs and other components, and in an included file, where `path` is read from that file.

### Where types are read from

The file must be in the content folder, or in a folder named in `typeSources`:

```json title="plainnib.json"
{ "typeSources": ["../src"] }
```

- Each folder is written relative to `plainnib.json`, and must be there, or the build stops.
- The rules for files that pages read hold inside each: no file or folder whose name starts with `.`, no `node_modules`, no link (symlink) that leads out of the folders, and at most 1 MB. Only `.ts`, `.tsx`, `.mts` and `.cts` files are read.
- TypeScript follows the file's imports, so a field's type can come from another file, among those it [reads for pages](#files-typescript-reads). A file that leads it to another is a warning, and the table's place says "Couldn't read …".

### When a table can't be made

A problem in the tag stops the build, with the file, line and column, as for other components: a missing `path` or `name`, something inside the tag, or a `type` attribute. Fumadocs' `type` writes the type in the page; for that, write the table out with `<TypeTable>`.

A file that can't be read, a name the file doesn't export, or a type with no fields to show, such as a class, a function, an enum or a union, is a warning. The page shows "Couldn't read ClientOptions from ../src/options.ts." in the table's place:

```text
warning: client.mdx:7:1: <AutoTypeTable path="../src/options.ts" name="Client"> finds no "Client" exported from ../src/options.ts. The types it exports are ClientOptions.
```

A table shows at most 1,000 fields, and a type longer than 1,000 characters is cut short with `…`.

## Markdown copies, search and agents

The [Markdown copies](ai-agents.md#llmstxt-and-markdown-copies), `llms-full.txt` and the [MCP server](ai-agents.md#the-mcp-server) have each of these as plain Markdown:

- JavaScript tabs are two code blocks, each after its label in bold, as other code tabs are.
- A hover info block is its code as shown, without its marks or the lines a cut hides. Each `^?` is answered in its comment, and each expected error is a comment under its line:

  ```ts
  const greeting = `Hello, ${ada.name}`;
  //    ^? const greeting: string
  ```

  The popups' types aren't in the copy.
- A generated type table is a table, with a column for each field's description, as a written `<TypeTable>` is.

[Search](search.md) reads the same: both tabs' code, a hover info block with its `^?` answers and errors, and a type table's rows.

## What isn't supported

- Twoslash's other settings, such as `// @filename`, which splits a block into files, and `// @strict: false`, aren't read. Each is shown as written, with a warning. A block can't change the project's settings for itself.
- Twoslash's `// ^|`, for completions, and `// ^^^`, for highlights, aren't read either. They stay in the code as comments.
- TypeScript's own comments, such as `// @ts-expect-error`, are code, and work as they do in the project.
- A relative import in a `twoslash` block isn't found, since the block is checked from the cache folder. Use `paths` or a package's name; see [Imports](#imports).
- JSX in a `tsx twoslash` block needs `jsx` in the `tsconfig.json`, and the types of the JSX library, such as React's, installed in the project. Without them, TypeScript finds errors in the block, and each is a warning.
- `ts2js` and `twoslash` work after `ts`, `typescript` and `tsx`. After another language, such as `js` or `mts`, they are ignored, with a warning. One block can't have both: `twoslash` is kept, and `ts2js` ignored, with a warning.
- A popup's words follow the hover text of an editor, such as `(property) Person.name: string`. TypeScript 7.1's reader has no hover text of its own, so plainnib writes them from what TypeScript says the name is, and they can differ from an editor's in places. As in an editor, a call to a function with overloads shows the overload it calls, with that overload's doc comment, and so does each overload's declaration. A name that is a value and a type, such as `Promise` or `Math`, is the value where code uses it as one, `var Math: Math`, and the interface where it is a type. Unlike an editor, a generic call shows its types as worked out, without the type arguments: `resolve(value: number): Promise<number>`, not `resolve<number>(value: number): Promise<number>`.
- Type tables show interfaces and object types only. A class, a function, an enum, a union, an array or a tuple is a warning.
