---
title: GitHub Pages
description: Publish the docs on GitHub Pages, rebuilt on every push.
---

GitHub Pages hosts a website from a GitHub repository, free for public repositories. With the workflow below, every push to your main branch rebuilds the docs and publishes them.

GitHub Pages serves files only, so there's no `/mcp` endpoint. Agents connect through `plainnib mcp` and the site's address; see [Connect an agent](#connect-an-agent).

These steps assume your pages are in a `docs-site` folder and your main branch is `main`. Change both in the workflow if yours differ.

## 1. Add plainnib to the repository

```bash
npm install --save-dev plainnib
```

This records plainnib in `package.json` and its exact version in `package-lock.json`, so every build uses the same version. Commit both files.

## 2. Set the site's address

A repository's site is at `https://<owner>.github.io/<repository>/`. Set `url` in `docs-site/plainnib.json` to it:

```json
{
  "url": "https://example.github.io/my-project/"
}
```

plainnib then makes every link work under the `/my-project/` sub-path. If you give the site your own domain in GitHub's settings, use that address instead, such as `https://docs.example.com/`.

## 3. Add the workflow

Save this as `.github/workflows/docs.yml`:

```yaml
name: Docs

on:
  push:
    branches: [main]
  workflow_dispatch:

permissions:
  contents: read
  pages: write
  id-token: write

concurrency:
  group: pages
  cancel-in-progress: false

jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
        with:
          fetch-depth: 0
      - uses: actions/setup-node@v7
        with:
          node-version: lts/*
          cache: npm
      - run: npm ci
      - run: npx plainnib build docs-site --strict
      - uses: actions/configure-pages@v6
      - uses: actions/upload-pages-artifact@v5
        with:
          path: dist

  deploy:
    needs: build
    runs-on: ubuntu-latest
    environment:
      name: github-pages
      url: ${{ steps.deployment.outputs.page_url }}
    steps:
      - id: deployment
        uses: actions/deploy-pages@v5
```

- It runs on every push to `main`, and from the repository's **Actions** tab (`workflow_dispatch`).
- `fetch-depth: 0` fetches the whole git history, which [`lastUpdated`](../reference/settings.md#dates-from-git) needs for its dates, and [`pageHistory`](../guides/github.md#page-history) for each page's history. Without either, you can remove those two lines.
- `--strict` stops the workflow, and publishes nothing, when a link is broken.
- The permissions let the workflow publish to GitHub Pages, and nothing more.
- `concurrency` lets one publish finish before the next starts.

## 4. Turn on GitHub Pages

In the repository on GitHub, open **Settings**, then **Pages**, and set **Source** to **GitHub Actions**. Then push a change, or run the workflow from the **Actions** tab. When it finishes, the run shows the site's address.

## Connect an agent

Agents read the site through the MCP server on their own computer:

```bash
claude mcp add my-docs -- npx -y plainnib mcp https://example.github.io/my-project/
```

[AI agents](../guides/ai-agents.md#run-it-on-your-computer) shows the setup for other apps.

## Publishing from a branch instead

GitHub Pages can also publish the files on a branch, without a workflow. Put the contents of `dist` on that branch, with `.nojekyll` included. That file stops GitHub from running Jekyll on the site, which would leave out the `_plainnib` folder, and with it the site's styles, fonts, scripts and search.
