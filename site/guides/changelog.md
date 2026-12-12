---
description: A page of releases with their dates and versions, an RSS feed, and releases saved from GitHub.
---

# Changelog

Add `layout: changelog` to a page's frontmatter to show it as a list of releases:

````markdown
---
title: Changelog
layout: changelog
---

What changed in each release.

## 2.1.0 (2026-12-01)

- Search can ask a server on large sites.

## 2.0.0 (2026-11-03)

- A new page layout.
````

Each `##` heading starts an entry, which runs to the next `##` or `#` heading. Text before the first entry stays above the entries, as written. The entries are drawn along a line, each with its date and version above its heading, or beside it on screens 1024 pixels wide or more.

The version and the date are picked out of the heading:

| Heading | Version | Date |
|---|---|---|
| `## 2.1.0 (2026-12-01)` | 2.1.0 | 1 December 2026 |
| `## v2.1.0 - 2026-12-01` | v2.1.0 | 1 December 2026 |
| `## [1.4.0]` | 1.4.0 | none |
| `## 3.0.0-beta.1` | 3.0.0-beta.1 | none |
| `## 2026-12-01` | none | 1 December 2026 |

A version is two to four numbers joined by dots, with an optional `v` before them and the pre-release and build parts that [semantic versioning](https://semver.org) allows. A date is written `YYYY-MM-DD`, and must be a day that exists.

Entries stay ordinary headings, so their ids, the table of contents, search and the page's Markdown copy are the same as on any page.

## The RSS feed

With `url` in [the settings](../reference/settings.md), a changelog page gets an RSS feed at its address plus `rss.xml`: `/changelog/` has `/changelog/rss.xml`, and the top-level `index.md` has `/rss.xml`. The page names its feed in its head, so a feed reader given the page's address finds it.

- The feed holds 50 entries. When every entry has a date, these are the newest, newest first; otherwise they are the first 50, in the page's order.
- Each item has the entry's heading as its title, a link to the entry, its date when it has one, and its content as HTML, with full addresses.
- The feed's description is the page's `description`, or else the site's.

A feed needs full addresses, so without `url` there is none, and the build prints a note saying so. Each changelog page gets its own feed.

## Releases from GitHub

`plainnib releases` saves a repository's GitHub releases as a changelog page:

```bash
npx plainnib releases owner/repo -o docs-site/changelog.md
```

It writes one entry for each release, newest first, with the release's name, or else its tag, and the day it was published:

````markdown
---
title: Changelog
layout: changelog
---

<!-- Written by plainnib releases from github.com/owner/repo. Running it again replaces this file, so change the releases on GitHub instead. -->

## Version 2.1.0 (2026-12-01)

**Pre-release**

The release's notes.
````

- Draft releases are left out. A pre-release is marked as one.
- Headings in the notes move down two levels, so they sit under their entry. HTML in the notes is shown as text, and HTML comments are left out.
- It reads up to the newest 1,000 releases, and prints a note when there are more.

Running the command again replaces the file, so change releases on GitHub, not in the file. It won't overwrite a file that lacks that comment after its frontmatter, so it can't replace a page you wrote.

Builds never contact GitHub. Run `releases` after publishing a release and commit the file, or run it before each build. A private repository, or a higher rate limit, needs a token; see [Commands](../reference/commands.md#releases) for that and the other options.
