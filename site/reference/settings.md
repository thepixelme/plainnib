---
description: The settings in plainnib.json.
---

# Settings

Settings live in `plainnib.json`, next to your pages. Every setting is optional.

```json
{
  "title": "My Project",
  "description": "Everything you need to use My Project.",
  "url": "https://example.github.io/my-project/",
  "logo": { "light": "images/logo.svg", "dark": "images/logo-dark.svg" },
  "github": "https://github.com/example/my-project",
  "links": [{ "text": "Blog", "href": "https://example.com/blog" }],
  "banner": { "text": "Version 2 is out.", "href": "/changelog/", "id": "v2" },
  "theme": { "accent": { "light": "#0b6bcb", "dark": "#58a6ff" } },
  "lastUpdated": true,
  "pageActions": true,
  "credit": true
}
```

| Setting | Default | What it does |
|---|---|---|
| `title` | `Documentation` | The site's name, in the header and every page title |
| `description` | none | A summary for the home page, `llms.txt` and search engines |
| `url` | none | Where the site will live. Gives `llms.txt`, the Markdown copies and the MCP tools full URLs, sets the sub-path, such as `/my-project/`, and turns on the "Open in" links |
| `logo` | none | An image shown before the title, and used as the page icon. A path in your content folder, or a full URL; or `{"light": …, "dark": …}` for one per mode |
| `github` | none | Adds a GitHub link to the header |
| `links` | none | Links in the header, and in the menu on phones: a list of `{"text": …, "href": …}` |
| `banner` | none | A message above the header on every page: `{"text": …}`, with an optional `href`, and an `id` that lets readers close it |
| `theme.accent` | `#2350c8`, and `#86a8ff` in dark mode | The colour of links, the current page and buttons: `"#0b6bcb"`, or `{"light": …, "dark": …}` |
| `lastUpdated` | `false` | Shows the day each page was last committed to git |
| `pageActions` | `true` | Shows "Copy Markdown", "Open in ChatGPT" and "Open in Claude" under each page's title |
| `credit` | `true` | Shows "Built with plainnib" in the footer and a `generator` tag in each page. Set it to `false` to remove both |

Without `url`, links in `llms.txt` and the Markdown copies are paths, and `build` prints a note saying so. [Home page and look](../guides/home-and-look.md) shows the logo, links, banner and accent in use.

## Dates from git

With `"lastUpdated": true`, the build runs one `git log` over the content folder and shows "Last updated 8 December 2026" under each page. The date is also in `/_plainnib/pages.json`.

- A page not committed yet has no date.
- The day is counted in UTC, so every computer builds the same page.
- Without git, or outside a repository, the build warns and leaves the dates out.
- In a shallow clone, which holds only the latest commits, dates can be wrong, and the build warns. In GitHub Actions, set `fetch-depth: 0` on `actions/checkout`.
