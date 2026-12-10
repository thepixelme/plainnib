# plainnib: plan for phase 3

Status: approved 2026-12-09. Phase 3a is done (2026-12-09): built, reviewed, fixed and checked in a browser. Phase 3b is done (2026-12-10): built, reviewed, fixed and checked in Chrome; Safari and Firefox weren't available, so search in them is unchecked. Phase 3c is done (2026-12-10) without the TypeScript features: math, Mermaid diagrams and preview images are built, reviewed, fixed and checked in Chrome. TypeScript 7.1 was still a release candidate (7.1.1-rc), so hover info, JavaScript tabs and generated type tables follow as their own step. On 2026-12-10 the maintainer approved building them on the release candidate, and the step is done the same day: built, reviewed, fixed and checked in Chrome, with a guide; a project on TypeScript 6 installs plainnib and builds pages that don't use these features. Safari and Firefox are unchecked, and there popups use a fallback without anchor positioning. Answered on 2026-12-09: 3b next, then 3c; yes to the four 3c packages; yes to type tables reading folders named in the settings. Still open: the docs site's address.

Phase 3 is writing and site extras (see the feature list in [PLAN.md](PLAN.md)). Phases 1, 2a and 2b are done. The rules don't change: no framework, and every line is our own. Fumadocs is the reference for what a feature does, never for code. Each section says which ideas are borrowed and which are ours. Fumadocs' behaviour was read from its documentation at fumadocs.dev on 2026-12-09.

In short, phase 3 adds:
- heading ids written by hand, headings kept out of the table of contents, and a table of contents inside the page;
- including another file's content in a page;
- image sizes read at build time, and zoomable images;
- page addresses set in frontmatter, and a frontmatter schema with a site's own fields;
- social preview tags, edit links, GitHub stars and page history from git;
- a changelog page with an RSS feed, and a command that saves a GitHub repo's releases as one;
- feedback buttons;
- a search endpoint for large sites;
- translations of content, interface and search;
- page variants: one file shown for several frameworks, with content shown on a condition;
- math, Mermaid diagrams, TypeScript hover info and TypeScript-to-JavaScript tabs, type tables generated from TypeScript, and generated social preview images.

As in 2b, every new kind of content gets a Markdown form, so the Markdown copies, `llms-full.txt`, search and the MCP server cover it like any other page.

## The split

Phase 3 is about 9,000 lines, nearly as much as 2a and 2b together (about 10,000 lines as built), so it comes in three parts. Each is built, reviewed and checked in a browser before the next starts.

| Part | What | New packages | Size |
|---|---|---|---|
| 3a, writing and site extras | Everything from headings to the search endpoint in the list above | none | about 4,300 lines |
| 3b, one source, several versions | Translations, and page variants with content shown on a condition | none | about 2,700 lines |
| 3c, code, math and diagrams | Math, Mermaid, the TypeScript features, generated preview images | four, each optional and each needing a yes | about 2,000 lines |

The sizes are set from what earlier phases took: 2a was planned at 2,500 lines and came to about 2,250, and 2b was planned at 4,500 and came to about 7,700.

Why this split:
- 3a needs no packages and no decisions, so it can start as soon as the plan is approved.
- 3b changes page addresses, the sidebar, search, the llms files and the MCP server at once. Coming after 3a, it covers 3a's features from the start. Variants need the same groundwork as translations, and showing content on a condition depends on which variant a page is, so all three go together.
- 3c waits on yeses for its packages, and its TypeScript features wait for TypeScript 7.1 to be stable.
- 3b and 3c don't depend on each other. Which comes second is [question 1](#questions).

## Already there

Checked in the code on 2026-12-09:
- **Dates from git** (2a): one `git log` for the whole folder gives each page's "last updated" day, with a warning for shallow clones. Page history builds on that call.
- **Ids set by hand** (2a): in MDX, an HTML element's `id` and a `Tab` or `Accordion` id, with an error when two are the same. Headings can't set their own id yet.
- **Table of contents**: `##` and `###` headings in the side column, and an "On this page" fold-out on narrow screens (phase 1). Nothing places one inside the page.
- **`github` setting**: an address, shown as a link in the header. No edit links, stars or history.
- **Images**: copied with the site, their links checked, and kept within the page's width. No sizes, no zoom.
- **Frontmatter**: `title`, `description`, `icon`, `layout`, `actions` and `draft`. Other keys are ignored without a word. No custom addresses, no schema.
- **The page's head**: title, description, the canonical address (when `url` is set) and a link to the Markdown copy. No social preview tags. `<html lang="en">` is fixed.
- **Search**: one index file for the whole site, which the browser downloads on the first search. The MCP server's `search_docs` already searches on the server, and `serve` already answers MCP at `/mcp`.
- **Code fences**: `mermaid` fences are highlighted as code; `math` fences are plain text.
- **The `tools` command** (2b) saves an MCP server's tool list into the content folder. The `releases` command below follows its pattern.
- Nothing yet for including files, conditions, variants, translations, a changelog, a feed or feedback.

Measured today: the project's own docs (20 pages) build in 0.4 s, and their search file is 177 KB, or 46 KB compressed, for 129 sections. At that rate a 1,000-page site's search file is about 2 MB compressed, downloaded on each reader's first search. That's what the search endpoint is for.

## Words used below

- A **variant** is one of several pages made from one file, such as an install guide shown once for Next.js and once for Astro. Fumadocs calls the values "page props".
- A **feed** is a file that feed readers check for new entries. RSS is its usual format.
- **Social preview tags** tell chat apps and social sites which title, description and picture to show for a link.
- **MathML** is the web's own way to write math. Every current browser draws it without scripts.
- **Hover info** is the type of a name in a TypeScript code block, worked out by TypeScript at build time and shown when the reader points at the name. Fumadocs calls it Twoslash, after the package it uses.

# Phase 3a: writing and site extras

## Headings and the table of contents

```md
## Install the CLI [#install]
## Old notes [!toc]
## Contents only [toc]
```

- `[#install]` at the end of a heading sets its id. Letters, digits, `-` and `_` only; anything else is a warning, and the mark stays as text. Ids are checked against the page's other ids, as hand-set ids are today: two the same stop the build. Automatic ids skip ids set by hand, so a later `## Install` gets `install-1`. `check` knows the new ids, so links to `#install` from other pages are checked.
- `[!toc]` keeps a heading out of the table of contents. `[toc]` puts it only there: the page gets an empty anchor at that spot, and the heading isn't shown.
- The marks work in `.md` and `.mdx` pages, and are removed from the Markdown copies and search. A `[!toc]` heading is still in both, since it's on the page; a `[toc]` heading is in neither.
- `<InlineTOC />` in an `.mdx` page places a table of contents inside the page: a `<details>` list of the page's headings, open by default. Text inside it becomes its label.
- Fumadocs pages write `<InlineTOC items={toc} />`. That is accepted and ignored, since the page's own headings are used. It's the one exception to the 2b rule that attributes hold only plain data.
- Markdown form of `InlineTOC`: a list of links to the headings.
- Borrowed: the `[#id]`, `[!toc]` and `[toc]` marks and the `InlineTOC` name. Ours: the id checks, and the list working without JavaScript.

## Including another file

```mdx
<include>./_prerequisites.md</include>
<include>./_setup.mdx#install</include>
<include>../examples/config.ts#options</include>
<include lang="ts" meta='title="config.ts"'>../examples/config.ts</include>
```

- The path is relative to the page, as for `<Schema>` in 2b. Paths starting with `/` are refused, as they are there.
- `#install` in a Markdown file takes that heading's section, up to the next heading of the same level or higher. In an `.mdx` file it also finds `<section id="install">`.
- A file that isn't Markdown becomes a code block. Its language comes from `lang` or the file's extension, and `meta` gives the fence's other words, such as `title` or `lineNumbers`. `#options` takes only the lines between `#region options` and `#endregion` comments, in any comment style.
- Works in `.mdx` pages, and in `.md` pages as a paragraph holding only the `<include>` tag. An `.mdx` file can be included only into an `.mdx` page, since a `.md` page can't show components.
- Included content is part of the page: its headings join the table of contents and search, and the Markdown copy shows the content, not the tag. Its links and images are read relative to the included file, so a snippet works from any page. Errors and warnings name the included file and its line.
- Markdown files whose names start with `_`, or that sit in a folder whose name does, are no longer pages and aren't copied into the site, so snippets stay out of the sidebar. Other files there, such as images, are copied as today. Today `_` files are pages; the docs will say this changed.
- Safety:
  - Every path must stay inside the content folder, after following links in the file system.
  - Paths through a file or folder whose name starts with `.`, or through `node_modules`, are refused, since the build leaves those out of the site. Without this rule, `<include>./.env</include>` would publish a secrets file.
  - Included files over 1 MB are refused.
  - A file that includes itself, directly or through others, is an error, and includes nest at most 10 deep.
- Fumadocs' other forms:
  - `::include[…]` stays as text, with a warning that says to write `<include>`, because `::` directives aren't read (decided in 2a);
  - an include with `cwd` is an error with a hint, because its path is written from the project folder, which may be outside the content folder.
- The dev server already rebuilds when any file in the folder changes, so editing a snippet updates every page that includes it.
- Borrowed: `<include>`, the `#section` and `#region` parts, `lang`, `meta` and `<section id>`. Ours: links read relative to the included file, `_` files, and the limits.

## Images: sizes and zoom

- At build time, each local image's width and height are read and written into the page, so the text doesn't jump as images load. About 150 lines of our own read the headers of PNG, JPEG, GIF, WebP, AVIF and SVG files. A size written by hand, in an `.mdx` page or in HTML, wins.
- An image named with `@2x`, such as `settings@2x.png`, is shown at half its size, so screenshots stay sharp on high-density screens.
- Every image gets `loading="lazy"` and `decoding="async"`.
- Images at other addresses are left as they are: their sizes aren't fetched, so builds stay offline. (Fumadocs fetches them by default.)
- Zoom: an image shown smaller than its real size can be clicked to open it full size in a `<dialog>`, with its title as the caption. Escape, the close button or a click outside closes it. Images inside links keep their links instead. It needs JavaScript; without it, an image is just an image. `"imageZoom": false` in the settings turns it off.
- Images written as HTML in `.md` pages are left alone.
- Borrowed: sizes read at build time, and zoom with the title as caption. Ours: no fetching, `@2x`, and a `<dialog>` instead of a library.

## Page addresses and a frontmatter schema

### Page addresses

```yaml
---
slug: intro
---
```

- `slug` replaces the last part of a page's address: `guides/01-intro.md` with `slug: intro` is at `/guides/intro/`. One part only: letters, digits, `-`, `_` and `.`, but never `.` or `..` on its own. Not on `index` pages, whose address is their folder's.
- The page keeps its place in the sidebar, its tab and its section, which follow where the file is. `_meta.json` still lists it by file name, and links written as file paths (`./01-intro.md`) still work, because they're matched by file.
- Two pages at one address stop the build, as today.
- Borrowed: custom page addresses. Ours: a frontmatter key, where Fumadocs sets them in code.

### A frontmatter schema

```json
{ "frontmatter": "frontmatter.schema.json" }
```

- A JSON Schema, in a file inside the content folder or written in the settings, lists the keys a site adds to its pages, such as `audience` or `product`.
- With a schema set, the build warns for a page whose frontmatter breaks it (a wrong type, a missing required key, a value not allowed) and for keys that are neither built in nor in the schema, so typos show up. `--strict` makes these fail the build. Without a schema, nothing changes.
- The checks are ours, about 250 lines: `type`, `required`, `enum`, `const`, `properties`, `items`, `additionalProperties`, `minimum` and `maximum`, `minLength` and `maxLength`, and `pattern`. A `pattern` is the site's own, run on its own pages, so a slow one only slows that site's build.
- The schema's keys and their values go into `pages.json` as `fields`, and into the MCP server's `list_pages` results, so agents can tell pages apart by them.
- Borrowed: a schema for frontmatter with a site's own fields. Ours: a JSON Schema in the settings, where Fumadocs uses code, and the fields reaching agents.

## Social preview tags

- Every page gets the tags chat apps and social sites read (Open Graph's and Twitter's): title, description, address, site name and picture.
- The picture is `image` in the page's frontmatter (a file in the content folder, or a full address), or else the site's `"image"` setting. Generated pictures come in 3c.
- These tags need full addresses, so they need `url` in the settings. Without it, the build writes only the title and description tags and notes it once, as it does today for the canonical address. The project's own site has no `url` yet (see [Questions](#questions)).
- Borrowed: a preview picture per page. Ours: pictures chosen in frontmatter.

## GitHub: edit links, stars and history

```json
{
  "github": { "repo": "thepixelme/plainnib", "branch": "main", "folder": "site", "edit": true, "stars": true },
  "pageHistory": true
}
```

The string form of `github` keeps working, as the header link.

- `edit` adds "Edit this page on GitHub" to each page, linking to its file. `branch` and `folder` default to the checked-out branch (or `main` when git can't tell) and the content folder's place in the repo, read from git. Pages made from an OpenAPI file link to that file.
- `stars` shows the repo's star count beside the header link. The reader's browser fetches it from GitHub's public API and remembers it for a day; nothing shows if that fails. It's off by default, because it makes every reader's browser contact GitHub. Builds stay offline.
- `pageHistory` adds a closed "History" section under each page: the people who changed its file, by name, and its last 10 changes with their dates, first lines and authors, linked to GitHub when `repo` is set.
  - Today's `git log` turns off rename detection for speed. With history on, the build runs it with rename detection instead, and follows each renamed file back to its old names, so its history stays whole. A rename still counts as a change for "last updated", as today. With history off, nothing changes.
  - Only the first line of each change's message is used. Anything in it shaped like an email address is removed, and the rest of the message, where `Co-authored-by:` lines and their addresses sit, is never read. Names follow the repo's `.mailmap`.
  - Shown as text. History isn't part of the page's content, so it stays out of the Markdown copies, search and the llms files.
  - Off by default, because it publishes names and commit messages, which a repo's owners should choose to do. Shallow clones get the same warning as dates: deploys need the full history (`fetch-depth: 0` on GitHub Actions).
- Borrowed: GitHub stars, edit links, and page history (from a community Fumadocs package). Ours: stars read by the browser and off by default, one git call for the whole site, and no email addresses.

## A changelog page

```md
---
title: Changelog
layout: changelog
---

## 2.1.0 (2026-12-01)

Search now ignores accents.
```

- With `layout: changelog`, each `##` is an entry. A version and a date (`YYYY-MM-DD`) in its heading are picked out and shown as a timeline, with the date beside the entry on wide screens. Entries stay ordinary headings, with anchors, a place in the table of contents and search sections.
- The page gets a feed beside it, such as `/changelog/rss.xml`, linked from the page's head: RSS 2.0, the newest 50 entries, each with its title, date, content and a link to its anchor. About 150 lines of our own. A feed needs full addresses, so without `url` there's no feed and the build says why.
- A site can have more than one changelog page, one per product for example; each gets its own feed. A feed of every page in the site was considered and not taken: docs pages change all the time, and readers follow what's new, which is the changelog.
- `plainnib releases <owner/repo> [-o changelog.md]` saves a GitHub repo's releases, every page of them, as a changelog page:
  - each release becomes a `##` entry with its name and date, and headings inside its notes move down two levels, so GitHub's "What's Changed" and "New Contributors" stay inside their entry;
  - HTML comments in the notes are dropped, and other HTML is escaped, so it shows as text;
  - `--token-env GITHUB_TOKEN` reads a token from that environment variable, for private repos or higher rate limits, so it never sits in the command line;
  - `-o` must name a `.md` file, since release notes are Markdown;
  - the file starts with a comment saying `releases` wrote it. Unlike the list `tools` saves, a changelog may be written by hand, so `releases` won't overwrite a file without that comment.
  - Builds never contact GitHub; the command runs when someone runs it, by hand or in a scheduled job.
- Borrowed: a changelog page and GitHub releases as its source (Fumadocs' changelog package). Ours: a layout for any Markdown page, the feed, and saving releases to a file instead of fetching them at build time.

## Feedback buttons

```json
{ "feedback": { "url": "https://example.com/docs-feedback" } }
```

or `{ "feedback": { "github": true } }`.

- Each page asks "Was this page helpful?" with Yes and No, then offers an optional comment and Send.
- With `url`, the browser posts `{ "page", "url", "helpful", "comment" }` as JSON to that address, without cookies, with a comment of up to 2,000 characters. What happens next is up to the site, such as a form service or a function. The address must be `https://`, or `http://localhost` for testing. Because the docs and the receiver are usually on different addresses, the receiver must allow requests from the docs site (CORS); the docs say so, as they do for the Try it panel. The reader sees a thank-you, or a note that it wasn't sent.
- With `github`, Send opens a new issue in the `github` repo, filled in with the page and the comment. The comment travels in the issue's address, so it's capped at 500 characters here; the reader can add more on GitHub. Nothing is sent until the reader submits it there.
- Nothing is stored in the browser, and nothing identifies the reader beyond what any web request shows, such as the IP address. `feedback: false` in a page's frontmatter removes it from that page. It needs JavaScript and is hidden without it.
- Not taken: Fumadocs' feedback on each paragraph. It adds a button to every block of text; it can come later if asked for.
- Borrowed: page feedback with an optional message. Ours: a plain JSON post or a GitHub issue, where Fumadocs uses a function in the site's framework.

## A search endpoint for large sites

```json
{ "search": { "server": true } }
```

- `serve` and `dev` answer `GET <base>_plainnib/search?q=…&section=…&limit=…` from the same index file, with the same results as the browser's search.
- For hosts that run functions instead of `serve`, `createDocsSearchHandler({ site })` returns a standard `Request` to `Response` handler, as `createDocsMcpHandler` does for MCP. The deploy guides show how to send `/_plainnib/search` to it where the host needs that, such as Vercel.
- The browser asks the endpoint. If it doesn't answer, as on a static host without a function, the page stops asking and downloads the index as today, so search never breaks. The index file is always built.
- Limits: `q` up to 200 characters, `limit` up to 20, `GET` only. Other sites' pages can't call it from a reader's browser.
- Without the setting, nothing changes.
- Borrowed: a search endpoint (Fumadocs' search server). Ours: one index file for the browser, MCP and the endpoint, and the fallback.

## Also fixed

- Every file the build writes is checked to be inside the output folder. There's no such check today, and `slug`, variant values and language codes would each need one.
- The files pages read in 2b (`Schema`, `APIOperation`, `McpTools`) get the include rule: no paths through names starting with `.`, or through `node_modules`.

## Size, order of work, and when phase 3a is done

Size: about 4,300 lines of our own code, of which the changelog, its feed and `releases` are about 800, and including files about 700. Order of work:
1. Heading marks and `InlineTOC`. The two fixes above.
2. Including files.
3. Images: sizes and zoom.
4. Page addresses and the frontmatter schema.
5. Social preview tags, edit links and stars.
6. Page history.
7. The changelog layout, its feed and `releases`.
8. Feedback buttons.
9. The search endpoint.
10. Docs pages, tests and the browser check.

Steps that touch different files can go two at a time, as in 2b: for example 2 beside 6, and 4 beside 9.

Phase 3a is done when:
- the tests pass on Node 24 and 26, and `npm run check` passes;
- a test site with `url` set builds with `--strict` that has:
  - heading marks in a `.md` and an `.mdx` page, and an inline table of contents;
  - includes of a whole file, a section, a code region, an `.mdx` file into an `.mdx` page, a code file, and an include inside an include, with snippets whose links still work;
  - images in every format read, an `@2x` image, a remote image and an image inside a link;
  - a page with `slug`, linked from another page by its file path, and a frontmatter schema whose fields reach `list_pages`;
  - preview tags on every page, a changelog page with its feed, feedback buttons, `github` in its new form, and page history;
- the same site without `url` builds with only the title and description tags, and no feed;
- planted mistakes fail with messages that name the file and line: an include loop, an include of `.env`, `slug: ..`, a bad frontmatter value and two headings with one id;
- that site has been checked by hand at 375, 768 and 1280 px wide, in light and dark, with JavaScript on and off: zoom, the inline table of contents, feedback, the changelog timeline and stars;
- a test checks the feed's required parts: the channel's title, link and description, and each entry's title, link, `guid` and date, with full addresses;
- feedback reaches a test receiver on this computer, on port 4181, and the GitHub choice opens a filled-in issue form;
- `releases` saves a public repo's releases, with their headings inside their entries, and refuses to overwrite a file it didn't write;
- page history follows a renamed file in a test repo, and no email address appears anywhere in the built site;
- a generated 1,000-page site builds; with the endpoint on, the browser searches through it and falls back to the index when it's gone; the endpoint, through `serve` and through `createDocsSearchHandler`, answers each search in under 100 ms on this computer;
- an agent reads a page with includes and the changelog through MCP and gets their Markdown forms;
- the project's own docs cover every new feature.

# Phase 3b: one source, several versions

## Translations

```json
{
  "i18n": {
    "defaultLanguage": "en",
    "languages": ["en", "vi"],
    "parser": "dot",
    "names": { "vi": "Tiếng Việt" },
    "text": "i18n/text.json"
  }
}
```

Content:
- With `"parser": "dot"`, a translation sits beside its page: `install.vi.md` beside `install.md`. With `"dir"`, each language has its own folder: `vi/install.md`.
- `_meta.vi.json` gives the sidebar's labels and order in that language.
- The default language has no prefix in its addresses; the others do: `/vi/guides/install/`. Language codes are checked (such as `vi` or `pt-BR`), since they become part of addresses.
- A page that isn't translated yet still exists in each language, showing the default language's content with a notice saying so, and a canonical link to the original. It stays out of that language's search, llms files and Markdown copies, which hold only real translations.

The interface:
- Every built-in string (the search box, "On this page", "Last updated", "Edit this page", the feedback buttons, the page buttons and the rest) is in one table. English is built in. A site gives other languages in `text`, as an object or a file. A missing string falls back to English, with a warning.
- The browser scripts read their strings from the page, so they change with the page's language.
- Dates are written in the page's language with the date formatting built into Node and browsers, still by UTC day.
- Each page gets the right `<html lang>`, links that tell search engines which pages are translations of each other, and a language menu of plain links that works without JavaScript.

Search and agents:
- Each language gets its own index, such as `/_plainnib/search.vi.json`, so readers search only their language. The search endpoint takes `lang`.
- Text in scripts written without spaces between words, such as Chinese, Japanese and Thai, is indexed as overlapping pairs of characters, and searches are split the same way. That works the same in Node and in every browser, which splitting by dictionary wouldn't.
- Accents are ignored in every language, and letters that aren't accented forms get their own rule, so `duong` finds `đường`, and `ø` and `ł` match `o` and `l`. The index format changes, so the MCP server learns to read both the old and the new.
- `llms.txt`, `llms-full.txt` and the Markdown copies are made per language, such as `/vi/llms.txt`. The MCP tools take an optional `language`.

Borrowed: Fumadocs' setup for translations: the default language without a prefix, the `dot` and `dir` file layouts, a folder file per language, falling back to the default language, translated interface strings and a search per language. Ours: the settings in the JSON file, the notice on untranslated pages, the menu without JavaScript, search that ignores accents, and llms files per language.

## Page variants, and content shown on a condition

```
guides/
  [framework]/
    _meta.json        { "staticParams": [{ "framework": "next" }, { "framework": "astro" }] }
    install.mdx
```

- A folder named `[framework]` makes a copy of each page inside it for each value: `/guides/next/install/` and `/guides/astro/install/`. Values come from `staticParams`, a new key in `_meta.json`, or from the frontmatter of a page inside, which then replaces its folder's list. Folders inside folders, such as `[framework]/[language]`, make every pair. Values follow the `slug` rules, since they become part of addresses.
- A page written for one value wins over its variant: `guides/astro/install.mdx` replaces the Astro copy.
- In the sidebar, each value is a folder, titled from the value ("Next", "Astro") or by the `_meta.json` of a written folder with that name.
- In `.mdx` pages, `{props.framework}` writes the value into text, headings and attributes. It is read, never run as code.
- Content shown on a condition:
  ```mdx
  <show when={props.framework === 'astro'}>
  Add the integration to `astro.config.mjs`.
  </show>
  ```
  `when` may use only `props.…`, text in quotes, `===`, `!==`, `&&`, `||`, `!` and brackets. Anything else is an error, since pages run no code. `<show>` can wrap steps, tabs and code blocks in a tab group. Hidden content is left out of that variant's table of contents, search, Markdown copy and llms files.
- Search results and `list_pages` name the variant, so copies of a page can be told apart. Each copy has its own address for `read_page`.
- Borrowed, from Fumadocs' pages on path params and Remark Show: `[name]` folders, `staticParams` in folder files and frontmatter, written pages winning, `props` and `<show when>`. Ours: a small strict reader for `when` instead of running code, and variants named in search.

## Size, order of work, and when phase 3b is done

Size: about 2,700 lines: translations about 1,900, variants and `<show>` about 800. Order of work:
1. Translated content: files, addresses, the sidebar and untranslated pages.
2. Interface strings, dates, the language menu and the links for search engines.
3. Search per language, pairs of characters, accents, and the endpoint's `lang`.
4. llms files, Markdown copies and MCP per language.
5. Variants, `{props.…}` and `<show>`.
6. Docs pages, tests and the browser check.

Most steps build on the one before and touch the same files, so 3b runs mostly in order. Steps 2 and 4 touch different files and can go together.

Phase 3b is done when:
- the tests pass on Node 24 and 26, and `npm run check` passes;
- a test site in English, Vietnamese and Japanese builds with `--strict`, once with each file layout: a translated `_meta`, an untranslated page, translated interface strings, and a planted missing string that warns;
- searching in each language finds only that language's pages, Japanese words are found, the same searches give the same results through the endpoint and in Chrome, Safari and Firefox, and searches without accents find Vietnamese words;
- an agent lists and reads pages in each language through MCP;
- a variant site builds with two values, a nested pair, a written page that wins, `{props.…}` in a heading, and `<show>` around a step and a code tab group; a planted bad `when` and a value of `..` fail with clear messages;
- the sites have been checked by hand as in 3a, including the language menu without JavaScript;
- the project's own docs cover both features.

# Phase 3c: code, math and diagrams

Each feature here rests on a package that plainnib doesn't install.
- A site that turns a feature on installs its package itself (`npm i -D temml`, for example). The build looks for it from the site's project, the nearest folder at or above the content folder with a `package.json`, as Node would, then beside plainnib; never in a `node_modules` inside the content folder, unless the content folder is the project. It checks the version: the major version plainnib was made for (for a 0.x package, the minor), and no pre-release. When it's missing or of another version, the build stops and names the command to install it and the folder to run it in. Sites that don't use these features download nothing more.
- plainnib doesn't list these packages as dependencies at all, not even optional ones. npm refuses to install a package whose optional dependency clashes with a version the project already has, so a project using TypeScript 6 for its own code couldn't install plainnib.
- Their tests live in their own folder with its own package list, `test/extras/`, run by `npm run test:extras`. The four packages come to about 235 MB, Mermaid alone 186 MB, so a contributor's usual `npm install` stays as it is.
- The code loads them while it runs, and describes the parts it uses with types of our own, so `npm run check` works without them.
- Each package needs a maintainer's yes; the evidence is under [Stack change](#stack-change).

## Math

```md
Inline $E = mc^2$, or a block:

$$
\int_0^1 x^2 \, dx
$$
```

- `"math": true` turns it on. It's off by default, because dollar signs are common in docs.
- Read by a Markdown extension of our own, about 250 lines: `$…$`, `$$…$$` and ```` ```math ```` fences. A `$` followed by a space doesn't open math, and a closing `$` followed by a digit doesn't close it, so "$5 and $10" stays text. `\$` writes a dollar sign. Inside math nothing else is read, so `{` in `.mdx` pages is safe.
- Drawn at build time as MathML by **Temml**. Pages with math load Temml's stylesheet and its small math font (9 KB each), copied into the site; other pages load nothing for math. The stylesheet uses the computer's own math font. Temml's docs say Chrome and Safari draw a few symbols, such as stretchy arrows, less well with it than Firefox does; the browser check looks at them.
- A formula Temml can't read gets a warning naming the file and line, and shows as code.
- Markdown copies keep the TeX, which agents read well. Search leaves math out.
- Borrowed: the `$`, `$$` and `math` syntax (from remark-math, which Fumadocs uses). Ours: the reader, and MathML instead of KaTeX's HTML.

## Mermaid diagrams

- With `"mermaid": true`, ```` ```mermaid ```` fences become diagrams, drawn by **Mermaid** in the reader's browser.
- Mermaid's browser files (110 files, 5.6 MB in all) are copied into the site at `_plainnib/mermaid/`. A page with diagrams loads the 30 KB entry file and only the parts its kinds of diagram need. Pages without diagrams load nothing.
- Mermaid runs at its strict security level: scripts and event handlers are taken out of diagram labels, though harmless HTML such as `<b>` may stay, and a `click` line can't call a function, though it may still link to an address. Diagrams are drawn again when the reader switches between light and dark.
- Without JavaScript, the diagram's source shows as code. Markdown copies and search keep the source.
- One of Mermaid's files, its ELK layout (1.6 MB), is licensed EPL-2.0 or GPL-3.0, unlike the rest (MIT, plus DOMPurify under MPL-2.0 or Apache-2.0). It isn't copied, so a site serves only code under permissive licences. A diagram that asks for `layout: elk` gets a warning.
- Drawing at build time would need a browser run during the build, or beautiful-mermaid, whose upkeep has slowed (see the table below).
- Borrowed: `mermaid` fences drawn by Mermaid, Fumadocs' recommended way. Ours: loading only where used, and redrawing for the theme.

## TypeScript: hover info, JavaScript tabs and generated type tables

One package, `typescript` 7.1, from the site's own project, gives three features. On 2026-12-10, with 7.1 still a release candidate (7.1.1-rc, 2026-12-04), the maintainer approved building on the release candidate instead of waiting, as Fumadocs does: its own Twoslash package already depends on the 7.1 beta. So for `typescript` only, the version rule also accepts 7.1's release candidates (a pre-release tagged `rc`, such as `7.1.1-rc`), and the install command is `npm i -D typescript@^7.1.1-rc`, which takes the release once there is one. Betas and nightly builds are still refused.

- **Nothing in the settings turns these on**: a block or a table that uses one asks for TypeScript. The package is looked for at the first one, and if it's missing or of another version, the build stops, naming that page and line, and the install command.

- **Hover info**: ```` ```ts twoslash ```` blocks are checked by TypeScript at build time. Each block is written to `node_modules/.cache/plainnib/` in the site's project (the nearest folder above the content folder with a `package.json`) and checked with its `tsconfig.json` settings, so imports of the site's own packages work. A site without a `package.json`, run through `npx`, uses a temporary folder instead, where only imports of TypeScript's own types work. Pointing at a name shows its type. `// ^?` writes a type under the line above it, `// @errors: 2322` shows an error the block expects, and `// ---cut---` hides the setup lines above it. An unexpected error is a warning naming the file and line. The popups are HTML and CSS, so they work without JavaScript and with the keyboard. Markdown copies show the code without the marks, with `^?` results as comments.
- **JavaScript tabs**: ```` ```ts ts2js ```` becomes two tabs, the TypeScript and the JavaScript that TypeScript writes from it, with JSX kept. The chosen tab is remembered across the site, as the 2b tab groups are.
- **Generated type tables**: `<AutoTypeTable path="./types.ts" name="Options" />` reads a type's fields, their types, `@default` values and doc comments into the 2b type table. This is the item carried over from 2b. The file may be inside the content folder, or in a folder named in the settings, such as `"typeSources": ["../src"]`, since the types usually live in a package's own source. Those paths are relative to the settings file, and the include rules apply inside them: no names starting with `.`, no `node_modules`, and no links out of the folder. That loosens the 2b rule that pages show only files inside the content folder: see [question 4](#questions).
- **How 7.1's reader is called**, checked against 7.1.1-rc on 2026-12-10: `typescript/sync` starts one TypeScript process, which answers in order without `await`. A build starts it at the first block or table that needs it and closes it when the build ends; `dev` keeps it between rebuilds. `createProgram` takes the files and settings, and settings such as `target` are given as numbers (its `ScriptTarget` and `ModuleKind`), not words. `getSemanticDiagnostics` gives each error's code, position and text. `checker.getSymbolAtPosition`, `getTypeOfSymbol` and `typeToString` give hover info; 7.1's reader has no hover text of its own, so the popup is written from the name's kind, name and type. `transpileModule` with `jsx` kept writes the JavaScript tab. `getPropertiesOfType`, `getDocumentationCommentOfSymbol` and `getJsDocTagsOfSymbol` give a type table's fields, doc comments and `@default`s. If a later release candidate or the release changes these, this section is updated first.
- Borrowed: the `^?`, `@errors` and `---cut---` marks (from Twoslash), `ts2js`, and `AutoTypeTable`. Ours: built on TypeScript 7.1's own reader instead of the Twoslash package, and popups without JavaScript.

## Generated social preview images

- With `"socialImages": true`, each page without its own `image` gets a 1200 × 630 PNG at `/_plainnib/og/<page>.png`: the site's logo and title, the page's title and description, in the accent colour. **Takumi** draws it from an HTML template of our own.
- It needs `url`, like the other preview tags.
- Latin text uses Takumi's built-in font. Other scripts need a font file named in the settings (`"socialImages": { "font": "fonts/NotoSans.ttf" }`), and a page with characters the fonts lack gets a warning.
- Made by `build`, not by `dev`, to keep rebuilds fast.
- Borrowed: a generated preview image per page. Ours: the HTML template, and files made at build time instead of on request.

## Size, order of work, and when phase 3c is done

Size: about 2,000 lines: math about 450, Mermaid about 250, the TypeScript features about 900, preview images about 300, and finding the packages about 100. Order of work:
1. Finding the packages and checking their versions, with the message when one is missing, and the separate test folder.
2. Math.
3. Mermaid.
4. Generated preview images.
5. The TypeScript features, once TypeScript 7.1 is stable. (On 2026-12-10 the maintainer approved building them on the release candidate.)
6. Docs pages, tests and the browser check.

Steps 2, 3 and 4 touch different files and can go two at a time. If 7.1 isn't stable by step 5, 3c finishes without it, and the TypeScript features follow as their own step later.

Phase 3c is done when:
- the tests pass on Node 24 and 26, `npm run test:extras` passes with the packages installed, and `npm run check` passes;
- a site that uses none of these features builds as before, and a project on TypeScript 6 installs plainnib without errors;
- turning a feature on without its package, or with too old a version, stops the build with a message naming the install command;
- a test page with inline and block math, prices in dollars that stay text, and a planted bad formula that warns;
- a page with flowchart, sequence, class and state diagrams, checked in light and dark, with the source shown without JavaScript; a page without diagrams loads no Mermaid file;
- preview images for pages in English, and in Vietnamese and Japanese with a font file, opened in a browser and checked by eye, and the time for 1,000 pages reported;
- with TypeScript 7.1 (its release candidate until the release): hover info with `^?`, `@errors`, `---cut---` and an import from the site's packages, a `ts2js` block with JSX, and an `AutoTypeTable` from a named source folder;
- the browser check as in 3a, and the project's own docs cover each feature.

## Stack change

3a and 3b: none. No new packages.

3c: four packages that a site installs itself when it uses the feature, and that plainnib uses in `test/extras/`. Each needs a maintainer's yes. Read from npm and GitHub on 2026-12-09:

| | `temml` | `mermaid` | `takumi-js` | `typescript` |
|---|---|---|---|---|
| For | math | diagrams | preview images | hover info, JavaScript tabs, type tables |
| Version | 0.14.1, released 2026-12-09 | 12.4.1, 2026-12-01 | 2.22.1, 2026-11-20 | 7.1 once stable; the release candidate is 7.1.1-rc, 2026-12-04, and on 2026-12-10 the maintainer approved using it |
| Licence | MIT | MIT | MIT or Apache-2.0 | Apache-2.0 |
| Deprecated | no | no | no | no |
| Repo | ronkok/Temml, not archived | mermaid-js/mermaid, not archived | kane50613/takumi, not archived | microsoft/TypeScript, not archived (the native compiler's old repo, typescript-go, is archived, last pushed 2026-08-31, and the package now points here) |
| Last commit | 2026-12-09 | 2026-12-09 | 2026-12-09 | 2026-12-09 |
| Issues, last 30 days | 4 opened, 12 closed | 68 opened, 227 closed | 26 opened, 20 closed | 158 opened, 127 closed |
| Weekly downloads, 2026-12-02 to 08 | 1.96 million | 30.8 million | 0.70 million | 478 million |
| `npm audit` | nothing found | nothing found | nothing found | nothing found |
| GitHub advisories | none | 16, all fixed by 11.16.1; none affect 12.x | none | none |
| Install scripts | none | none | none | none |
| Size | 1 package, 2.2 MB | 116 packages, 186 MB installed; a site serves 5.6 MB of it | 5 packages, 12.9 MB (a native file of 7.6 MB, and a WebAssembly fallback of 4.7 MB) | 2 packages on a Mac, 34 MB, like the 7.0 already used to develop plainnib |

Mermaid 13 is in beta (13.0.0-beta.5, 2026-12-04), so its version is read again before 3c starts.

What else was considered, from npm and GitHub on 2026-12-09:

| Package | Why not |
|---|---|
| `remark-math` 6.0.0, with `rehype-katex` | Last release 2023-11, last commit 2025-02, no issues opened or closed in 30 days. Through `micromark-extension-math` it allows only KaTeX 0.16, and every 0.16 release has a low-severity advisory (GHSA-238p-pmpm-9mq7, fixed in 0.18.2). 57 packages, 6.3 MB. |
| `katex` 0.19.1 | Active and 2 packages, 4.3 MB, but its HTML output needs a larger stylesheet and a set of font files on every page with math. 4 issues opened and 1 closed in 30 days, 412 open. |
| `beautiful-mermaid` 1.1.3 | Draws diagrams at build time, 3 packages, 10.5 MB, 8 MB of it the EPL-licensed ELK layout. Last commit 2026-05-06; 3 issues opened and none closed in 30 days, 101 open. |
| `twoslash` 0.3.9 with `@shikijs/twoslash` 4.6.1 | The usual hover info, but it needs TypeScript 5.5 to 6, so a site on 7 would install a second TypeScript (24.8 MB). Twoslash's last commit was 2026-06-22, with no issues opened or closed in 30 days. |
| `oxc-transform` 0.162.0 | Fast and very active, 2 packages, 9.1 MB with a native file, but it only writes JavaScript; TypeScript covers all three features. |
| `sucrase` 3.35.1 | 17 packages, 1.9 MB; last release 2025-11, 2 issues opened and none closed in 30 days. |
| Node's built-in `stripTypeScriptTypes` | Free, but marked experimental on Node 24 and 26, leaves spaces where the types were, and Node 26 dropped the mode that handles enums. |
| `satori` 0.64.3 with `@resvg/resvg-js` 2.6.2 | Fumadocs' way: 21 packages and 34.3 MB plus a 3.6 MB native file, both under MPL-2.0. resvg-js's last commit was 2026-03-26. |
| `@resvg/resvg-wasm` 2.6.2 with our own SVG | 2.5 MB, but we'd lay out text ourselves, and it comes from the same repo as resvg-js. |
| `image-size` 2.3.0 | 1 package, 0.1 MB, and widely used, but reading image headers is about 150 lines of our own. |
| `medium-zoom` 1.1.2 | 0.1 MB, no issues opened or closed in 30 days; a `<dialog>` does the same in fewer lines. |
| `feed` 6.0.0 | 3 packages, 0.5 MB; an RSS file is about 150 lines of our own. |

## Questions

1. After 3a, which part next: translations and variants (3b), or math, diagrams and the rest (3c)? The plan assumes 3b. **Answered: 3b, then 3c.**
2. May 3c use Temml (math), Mermaid (diagrams), Takumi (preview images) and TypeScript 7.1 once it's stable? Sites install each only if they turn its feature on, and plainnib uses them only in its separate extras tests. Nothing is needed before 3c starts. **Answered: yes.**
3. What address will the project's own docs have? `site/plainnib.json` has no `url`, and the feed, preview tags and preview images need one. It doesn't block building: the tests use a test site with an address.
4. Generated type tables usually read a package's own source, outside the content folder. May a site name extra folders for them in its settings? The 2b rule says pages show only files inside the content folder. The plan assumes yes, for folders named in the settings only. Nothing is needed before 3c. **Answered: yes.**

Still open from 2b, and not part of phase 3: whether the first real API to document has an OpenAPI file, and which version. 3.0 and 3.1 are read; 3.2 is refused.
