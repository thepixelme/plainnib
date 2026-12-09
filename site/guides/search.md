---
description: Search that works on any static host.
---

# Search

Open search with the button in the header, the `/` key, or Ctrl K (⌘ K on a Mac). Results show the page, the section and a snippet, and lead straight to the heading. Use the arrow keys and Enter to pick one.

## Searching one tab

When the site has [tabs](sidebar.md#tabs), the search dialog has a button for each, plus "All". It starts on the tab of the page you're on, so a reader in the help center searches the help center first.

## How it works

When the site is built, each page is split into sections, one per heading, and indexed with [MiniSearch](https://github.com/lucaong/minisearch). The index is written once, to `/_plainnib/search.json`. The browser loads it the first time someone searches, and searches without a server. Searches match the starts of words and allow small typos.

The [MCP server](ai-agents.md) reads the same index, so agents and people get the same results, and agents can limit a search to one tab too.
