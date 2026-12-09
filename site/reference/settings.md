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
  "logo": "images/logo.svg",
  "github": "https://github.com/example/my-project",
  "credit": true
}
```

| Setting | Default | What it does |
|---|---|---|
| `title` | `Documentation` | The site's name, in the header and every page title |
| `description` | none | A summary for the home page, `llms.txt` and search engines |
| `url` | none | Where the site will live. Gives `llms.txt`, the Markdown copies and the MCP tools full URLs, and sets the sub-path, such as `/my-project/` |
| `logo` | none | An image shown before the title, and used as the page icon. A path in your content folder, or a full URL |
| `github` | none | Adds a GitHub link to the header |
| `credit` | `true` | Shows "Built with plainnib" in the footer and a `generator` tag in each page. Set it to `false` to remove both |

Without `url`, links in `llms.txt` and the Markdown copies are paths, and `build` says so.
