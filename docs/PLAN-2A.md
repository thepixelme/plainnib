# plainnib: plan for phase 2a

Status: approved 2026-12-09, after checking that each new dependency is the newest release and well maintained. Done 2026-12-09. The deploy setup gets its first real deploy with the first real site, so no separate test deploy was made.

Phase 2a is what a product's help center needs to launch (see the feature list in [PLAN.md](PLAN.md)). Phase 1 is done. The rules don't change: no framework, and every line is our own. Fumadocs is the reference for what a feature does, never for code. Each section below says which ideas are borrowed from Fumadocs and which are ours. Fumadocs' behaviour was read from fumadocs.dev on 2026-12-08 and 2026-12-09.

In short, phase 2a adds:
- pages written in MDX, with callouts, cards, steps, tabs, accordions and file trees, plus GitHub's alert syntax in plain Markdown;
- the rest of the folder file, and sidebar tabs (for example, a help center and developer docs in one site);
- breadcrumbs, links in the header, a site-wide banner and a home page layout;
- an accent colour, and a separate logo for dark mode;
- link checking (`plainnib check`, and `--strict` for automated checks), and "last updated" dates from git;
- buttons to copy a page or open it in an AI app, `llms-full.txt` per section, and Markdown served on request;
- search filtered by tab, and a section filter in the MCP search tool;
- `plainnib init`, and a deploy setup.

Words used below:
- A **section** is a top-level folder, named by its folder name (such as `help`).
- A **tab** is a section marked `"root": true`.

## Pages: MDX and built-in components

### Reading MDX

- `.mdx` files are MDX: Markdown plus tags such as `<Callout>`. `.md` files stay plain Markdown, so a `<` or `{` in them is still just text. Frontmatter and titles work the same in both, and links to `.mdx` files work like links to `.md` files.
- MDX is read with `remark-mdx`. It only parses the text into a tree of its parts. Nothing written in a page runs. Each built-in component becomes HTML through our own template functions. There is no React, and nothing that turns pages into JavaScript.
- Attribute values can be:
  - strings and numbers;
  - `true`/`false`, or a bare name (`defaultOpen` meaning true);
  - lists of strings (`items={['npm', 'pnpm']}`).

  They are read from the parsed tree, never run.
- Lowercase HTML tags (`<kbd>`, `<img>`, `<br>`) are kept as HTML, as they are in `.md`. Their attributes are escaped.
- `{/* … */}` is MDX's comment, and it is dropped. MDX doesn't allow `<!-- … -->`, so the error for it suggests `{/* … */}` instead.
- Every `href` and `src` goes through the same link handling and checks as Markdown links: on HTML tags and on components such as `Card`.
- The build stops on any of these:
  - an unknown component;
  - an `import` or `export`;
  - any other `{…}` expression;
  - two elements with the same id on a page.

  The error gives the file, line and column, counted from the top of the file with the frontmatter included, and says what is allowed. Using your own components is phase 4.

### The components

Names and attributes follow Fumadocs, so most pages can move between the two. Two things don't carry over:
- icons written as code (`icon={<HomeIcon />}`), which here are image paths or text;
- `updateAnchor` on tabs.

| Component | Attributes | Behaviour |
|---|---|---|
| `Callout` | `type` (`info` by default, `idea`, `warn`, `error`, `success`), `title` | GitHub's alert syntax (`> [!NOTE]`, `TIP`, `IMPORTANT`, `WARNING`, `CAUTION`) makes the same callouts in `.md` and `.mdx`, with GitHub's label as the title. |
| `Cards` holding `Card` | `title`, `href`, `icon`; the body is the description | One column on phones, two on wider screens. |
| `Steps` holding `Step` | none | Numbered with CSS. A step usually starts with a `###` heading. |
| `Tabs` holding `Tab` | `items`, `defaultIndex`, `groupId`, `persist`; `value` and `id` on each tab | See the list below. |
| `Accordions` holding `Accordion` | `type` (`single` or `multiple`); `title` and `id` on each | Built on the browser's own `<details>` element, so it opens and closes without JavaScript. In a `single` group, opening one closes the others, through the `name` attribute of `<details>`; each group gets its own name. |
| `Files` holding `Folder` and `File` | `name`; `defaultOpen` on folders | Nested `<details>`, with no JavaScript. |

Tabs:
- `groupId` switches every tab group with the same id on the page together.
- `persist` remembers the choice in the browser.
- Arrow keys move between tabs, following the accessibility pattern screen readers expect.
- Without JavaScript, every panel shows under its label.

Headings inside components:
- They stay in the table of contents, and search splits at them.
- When the address points at something inside a closed tab or accordion (`#id` in the URL, or a click in the table of contents), that tab or accordion opens first.

### The banner

The banner is a setting, not a component, because it belongs on every page: `"banner": {"text": "…", "href": "…", "id": "…"}`. With an `id`, it gets a close button. The choice is saved in the browser and applied before the page first paints, the same way as the theme.

### Markdown copies of MDX pages

AI tools, the MCP server and search get MDX pages as plain Markdown. The build turns each component into ordinary Markdown inside the parsed page:

| Component | Becomes |
|---|---|
| Callout | a quote with a bold label |
| Tabs | each tab's label in bold, then its content |
| Cards | a list of links |
| Steps | a numbered list |
| Accordion | its title in bold, then its content |
| File tree | a text tree in a code block |

Kept HTML tags become plain HTML first, and GitHub alerts in `.mdx` pages take the callout's form. Links take the copy's form, which is a full URL when `url` is set, as in phase 1's `.md` copies.

The build then writes the page out as Markdown with `mdast-util-to-markdown`. Search, the `.md` copy, `llms-full.txt` and the MCP tools all use this same converted page, so titles and labels can be found by search.

`.md` pages keep phase 1's copy, which is the source with links rewritten. GitHub alerts stay as written there, since AI tools read that syntax.

### What is not taken, and what is borrowed

- Not taken:
  - `remark-directive`'s `:::note` syntax, which would be a third way to write the same thing;
  - tabbed code blocks, which are phase 2b.
- Borrowed: the component names and attributes, single and multiple accordions, and tab groups that sync and persist. Ours:
  - parsing MDX without running it;
  - every fallback without JavaScript;
  - GitHub's alert syntax (borrowed from GitHub, not Fumadocs);
  - the banner as a setting;
  - the Markdown forms.

## Navigation

### The folder file

`_meta.json` gains the rest of Fumadocs' `meta.json`:
- New entries in `pages`:
  - `"---Label---"` is a separator;
  - `"[Text](https://…)"` is a link, opening in a new tab when it leads to another site;
  - `"...folder"` lists that folder's items in its place;
  - `"!name"` keeps an item out of `...`;
  - `"z...a"` is `...` in reverse order.
- New keys:
  - `icon`;
  - `defaultOpen`, so the folder starts open;
  - `root: true`, which makes a top-level folder a tab;
  - `description`, shown in the tab switcher.
- A folder whose name is in brackets, such as `(start)/`, groups pages without adding to their URL: `(start)/install.md` is `/install/`. It can have its own `_meta.json` for its title and order. A bracketed folder is never a section: its pages belong to the folder above it.
- Pages can set `icon` in their frontmatter.
- Icons:
  - A value starting with `/` or `./` is a path to an image in the content folder. Anything else is text, such as an emoji.
  - An SVG icon is drawn in the text colour, using a CSS mask, so it stays visible in dark mode. This suits one-colour icons. A file ending in `.color.svg` keeps its own colours, and other images show as they are.
  - SVG code is never pasted into the page, since an SVG file can carry scripts.
  - There is no icon package: `lucide-react`, the set Fumadocs suggests, is 37 MB.
- Errors and warnings:
  - Today, unknown keys are ignored and missing names are warnings. Both become warnings, which `--strict` turns into failures.
  - `$schema`, which editors add to JSON files, is accepted silently.
  - Duplicate URLs stay build errors.
- Borrowed: all the entry syntax and the bracketed group folders. Ours: icons as images or text.

### Sidebar tabs

- A top-level folder with `"root": true` becomes a tab. For a product with a help center and developer docs, that would be `help/` and `developers/`.
- Inside a tab:
  - the sidebar shows only that tab's pages, under a switcher that lists every tab with its icon, title and description, plus a way back to the top-level pages;
  - previous and next links stay inside the tab.
- Outside the tabs, on the home page and other top-level pages:
  - the sidebar lists everything except the tabs' contents, plus a link to each tab;
  - previous and next links skip pages that are inside tabs.
- A tab links to its folder's index page, or to its first page when it has none. Tabs follow the order in the top-level `_meta.json`.
- Only top-level folders can be tabs. Fumadocs also allows deeper folders and version switchers, which the first sites don't need yet.
- Borrowed: root folders shown as tabs, with the sidebar limited to the open tab. Ours: the sidebar outside the tabs, and tabs only at the top level.

### Breadcrumbs, header links and the home page

- Breadcrumbs above the title list the folders above the page. Each one links to its folder's index page, if there is one. Top-level pages have none.
- `"links": [{"text": "Blog", "href": "https://…"}]` in the settings adds links to the header. On phones they appear in the menu instead.
- `layout: home` in a page's frontmatter makes a landing page:
  - no sidebar or table of contents on wide screens;
  - a wider, centred column;
  - a large title, the description, and optional buttons (`actions: [{text, href}]`).

  The header, search and phone menu stay.
- Previous and next links already exist from phase 1.
- Borrowed: breadcrumbs taken from the folder tree, header links, and a home layout. Ours: all of it is set from settings and frontmatter, with no code to write.

## Look

- `"theme": {"accent": {"light": "#0b6bcb", "dark": "#58a6ff"}}` colours links, the current sidebar item, focus rings and buttons. A single colour (`"accent": "#0b6bcb"`) is used in both light and dark mode.
- The build warns when an accent is hard to read: when its contrast with the page background, in light or dark mode, is below 4.5 to 1, the minimum the web accessibility guidelines set for text. A single colour often fails in one of the two modes. For example, `#0b6bcb` is 5.3 on white but 3.6 on our dark background.
- The soft background behind the current sidebar item is mixed from the accent by CSS.
- `logo` takes a path, or `{"light": "…", "dark": "…"}`.
- Borrowed: theming through CSS variables. Fumadocs has eleven colour presets. We take one accent colour, which covers a brand, and presets can come later. Ours: the contrast check.

## Checking links, and dates from git

### Links

- Every build checks internal links: to pages, to files, and `#anchors` (heading, tab and accordion ids) on the same page or another one. Each broken link is a warning with the file and line, counted from the top of the file. Phase 1 checked links to pages and files, but not anchors, and not links in HTML tags.
- External links are checked by a separate command, `plainnib check <folder>`, not by every build. PLAN.md put them in the build, but checking means a request to every linked site, which would make each build slow and fail whenever some other site is down. The command:
  - checks only `http` and `https` links;
  - skips links to this computer or a private network, and lists them as skipped. The same rule covers redirects, and the address a site's name actually points to;
  - checks 8 links at a time, at most 2 per site, with a 10-second timeout;
  - asks for the headers only (a `HEAD` request). If a site refuses that, it starts a normal download (`GET`) and stops after the headers;
  - follows up to 5 redirects;
  - counts 404 and 410 ("not found", "gone") as broken. Other failures, such as 403, 429 or a timeout, are listed as "couldn't check", not as broken.
- `--strict` on `build` or `check` makes any warning fail the command, so an automated check, such as on each pull request, stops. A site without `url` gets a note instead of a warning, so `--strict` still passes for it.
- Borrowed: the idea of checking every link at build time, anchors included (PLAN.md lists it as a Fumadocs feature; fumadocs.dev has no page on it today). Ours: the checker itself.

### Dates from git

- `"lastUpdated": true` shows "Last updated 8 December 2026" under each page, and adds the date to `pages.json`. It is off by default.
- The dates come from one `git log` over the content folder, run through the `git` command, so no package is needed. Git gives paths from the top of the repository, and they are matched back to the pages.
- Pages not committed yet get no date. The day is in UTC.
- Without git, or outside a repository, the build warns and carries on.
- In a shallow clone, a copy without the full history, the dates are wrong, so the build warns. GitHub Actions makes shallow clones unless `fetch-depth: 0` is set.
- Borrowed: dates from git, and the warning about shallow clones.

## For AI agents

- Every section gets its own `llms-full.txt`, such as `/help/llms-full.txt`, and `llms.txt` links to them.
- Next to each page title:
  - "Copy Markdown" copies the page's Markdown. It needs JavaScript, so it is hidden without it.
  - "Open in ChatGPT" and "Open in Claude" are plain links. They open that app with a prompt to read the page's Markdown URL.
  - The open links appear only when `url` is set, since an app can't read a page on someone's own computer. The exact app URLs are checked when this is built.
  - `"pageActions": false` turns all three off.
- `dev` and `serve` send the Markdown copy instead of the page when a request asks for Markdown first: when it ranks `text/markdown` above `text/html`, or lists Markdown without HTML. A request that ranks them equally, or asks for anything (`*/*`), gets the page.
  - Both kinds of answer carry `Vary: Accept`, which tells caches the answer depends on that request header.
  - Static hosts can't do this. The deploy setup adds it where the host allows.
- MCP:
  - `search_docs` gets an optional `section` argument, the folder name. The tool's description lists the valid names, and an unknown name gets an error that lists them.
  - The filter runs inside the search, so `limit` counts only matching results.
  - `read_page` returns MDX pages in their Markdown form.
  - `search.json` moves to version 2, with each page's section. The MCP server still reads version 1 sites. Asking such a site for a section gets an error saying it needs rebuilding.
  - `pages.json` keeps `section`, the folder's title as shown to readers, and gains `sectionName`, the folder name used for filtering. `list_pages` shows both, as in "Help center (`help`)".
- Borrowed: `llms-full.txt` per section, the copy and open buttons, and answering requests for Markdown. Ours: the prompt, and showing the open links only when the site has an address.

## Search

When a site has tabs, the search dialog shows filter buttons: "All", plus one for each tab. It starts on the current page's tab.

Borrowed: Fumadocs documents a tag filter for its search, with one tag per page, often the first folder of its path. Ours: the tags come from the tabs, with nothing to set.

## Starting a site, and deploying

- `plainnib init [folder]` writes a starter site:
  - the settings file;
  - a home page and a getting-started page;
  - a folder with `_meta.json`;
  - an `.mdx` page that uses the components;
  - a `.gitignore`.

  It refuses a folder that isn't empty.
- `npm create plainnib`, as PLAN.md lists it, needs a second npm package: a few lines that call `init`. It's added when plainnib is first published. Both names were free on npm on 2026-12-10.
- Deploy setup (decided 2026-12-09): guides for any static host, for GitHub Pages and for Vercel.
  - Any static host: build with `--strict`, upload `dist`, and what the host must serve. Agents use URL mode.
  - GitHub Pages is free for public repositories but serves files only. A workflow rebuilds and publishes the site on every push. There's no `/mcp` endpoint and no Markdown on request, and agents use URL mode instead.
  - Vercel also runs small functions, so the site serves the `/mcp` endpoint: `api/mcp.js` calls `createDocsMcpHandler({ site: 'dist' })`, and `vercel.json` ships the page list, search index and Markdown copies with it.
  - Markdown on request on Vercel would need routing middleware and Vercel's `@vercel/functions` package in each user's project. Not in 2a; agents use the `.md` addresses.
- Borrowed: a starter command. Ours: `init` inside the main package, with no questions asked.

## Stack change

- One new runtime dependency: `remark-mdx` 3.1.1 (MIT), adding 26 packages and 1.2 MB. It reads MDX syntax and nothing more.
- Two more become direct dependencies, adding no packages: `mdast-util-to-markdown` 2.2.6 and `mdast-util-gfm` 3.1.0 (both MIT). They write Markdown out of a parsed page, including tables. They are already installed today, as part of `remark-gfm`.
- All runtime dependencies together become 131 packages and 33.6 MB.

What else was considered, from npm on 2026-12-09:

| Package | Why not |
|---|---|
| `@mdx-js/mdx` 3.1.1 | The full MDX compiler: 48 new packages. It turns each page into JavaScript that has to run, which isn't needed when we render the components ourselves. |
| `remark-directive` 4.0.0 | 10 packages and 0.25 MB, but its `:::` syntax isn't MDX, so Fumadocs pages wouldn't move over. |
| `lucide-react` 1.89.0 | Icons, at 37 MB. |

## Size, order of work, and when phase 2a is done

Size: about 2,500 more lines of our own code. Order of work:
1. The folder file, group folders and tabs.
2. Breadcrumbs, header links, the banner, the home layout, the accent colour and the logo.
3. MDX, the components and GitHub alerts, with their Markdown forms.
4. Link checks, `--strict`, and dates from git.
5. `llms-full.txt` per section, the page buttons, Markdown on request, and the MCP and search filters.
6. `init`.
7. The deploy setup, once the host is chosen.
8. Docs pages, tests and the browser check.

Phase 2a is done when:
- the tests pass on Node 24 and 26;
- a test site with two tabs and every component builds with `--strict`;
- that site has been checked by hand at 375, 768 and 1280 px wide, in light and dark, with JavaScript on and off;
- `check` reports a planted broken link, a missing anchor and an external 404;
- `init` makes a site that builds;
- Claude Code reads an MDX page through MCP and gets its Markdown form;
- the project's own docs cover every new feature;
- the deploy setup works in a test deploy, made only with a maintainer's yes. (A maintainer chose to make the first real site the first deploy instead.)
