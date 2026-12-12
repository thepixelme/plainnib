---
title: Vercel
description: Host the docs on Vercel, with the MCP endpoint at /mcp, and a search endpoint for large sites.
---

Vercel serves the site's files, and can also run a small function for each request to `/mcp`. With the setup below, an agent connects to your docs with nothing but their address.

Vercel's free Hobby plan is for personal, non-commercial use only. Docs for a business need a paid plan. See Vercel's [fair use guidelines](https://vercel.com/docs/limits/fair-use-guidelines).

These steps assume your pages are in a `docs-site` folder. The finished project looks like this:

```text
api/mcp.js
api/search.js    only for the search endpoint, below
docs-site/       your pages and plainnib.json
package.json
package-lock.json
vercel.json
```

## 1. Add plainnib and a build script

```bash
npm install plainnib
```

plainnib goes in `dependencies`, not `devDependencies`, because the function loads it when it runs. Then add these two lines to `package.json`:

```json
{
  "type": "module",
  "scripts": {
    "build": "plainnib build docs-site"
  }
}
```

`"type": "module"` lets the function use `import`. The `build` script is what Vercel runs to build the site.

## 2. Add the function

Save this as `api/mcp.js`:

```js
import { createDocsMcpHandler } from 'plainnib';

export default createDocsMcpHandler({ site: 'dist' });
```

The function reads the built site in `dist`: the page list, the search index and the Markdown copies. It keeps nothing between requests.

## 3. Add vercel.json

Save this as `vercel.json`:

```json
{
  "$schema": "https://openapi.vercel.sh/vercel.json",
  "framework": null,
  "buildCommand": "npm run build",
  "outputDirectory": "dist",
  "rewrites": [{ "source": "/mcp", "destination": "/api/mcp" }],
  "functions": {
    "api/mcp.js": { "includeFiles": "dist/{_plainnib/**/*.json,**/*.md}" }
  }
}
```

| Line | What it does |
|---|---|
| `framework`, `buildCommand`, `outputDirectory` | Builds the site with the script from step 1, and serves the `dist` folder |
| `rewrites` | Sends requests for `/mcp` to the function |
| `includeFiles` | Puts the page list, the search index and the Markdown copies inside the function, which can't read the site's files otherwise |

## 4. Set the address and deploy

Set `url` in `docs-site/plainnib.json` to the site's production address: the `vercel.app` address Vercel gives the project, or your own domain.

Then import the repository in Vercel's dashboard, or run `vercel deploy` from the project folder. Vercel reads `vercel.json`, so there are no other settings to change. Each push to the repository makes a new deployment.

## Connect an agent

```bash
claude mcp add --transport http my-docs https://docs.example.com/mcp
```

Use the production address. Vercel can put preview deployments behind a sign-in, which an agent can't get past.

These docs are hosted this way, so you can try an endpoint before setting up your own:

```bash
claude mcp add --transport http plainnib https://www.plainnib.com/mcp
```

[AI agents](../guides/ai-agents.md) covers other apps. Agents that start their own server can still use `plainnib mcp` with the site's address, as on any host.

## Add the search endpoint

On a large site, a [search endpoint](../guides/search.md#a-search-endpoint) saves each reader from downloading the whole search index. A small site doesn't need it.

Turn it on in `docs-site/plainnib.json`:

```json
{ "search": { "server": true } }
```

Save this as `api/search.js`:

```js
import { createDocsSearchHandler } from 'plainnib';

export default createDocsSearchHandler({ site: 'dist' });
```

Then send `/_plainnib/search` to it in `vercel.json`, next to `/mcp`:

```json
{
  "$schema": "https://openapi.vercel.sh/vercel.json",
  "framework": null,
  "buildCommand": "npm run build",
  "outputDirectory": "dist",
  "rewrites": [
    { "source": "/mcp", "destination": "/api/mcp" },
    { "source": "/_plainnib/search", "destination": "/api/search" }
  ],
  "functions": {
    "api/mcp.js": { "includeFiles": "dist/{_plainnib/**/*.json,**/*.md}" },
    "api/search.js": { "includeFiles": "dist/_plainnib/**/*.json" }
  }
}
```

The search function needs only the page list and the search index, so it ships only the JSON files in `_plainnib`, those of older versions included. If the function fails, readers' browsers download the index and search it themselves, so search keeps working.

## Good to know

- Don't name a top-level page or folder `mcp`. Vercel serves files before it applies rewrites, so a page at `/mcp` would hide the endpoint.
- Pages are served as plain files. The functions run only for requests to `/mcp` and, with the search endpoint, `/_plainnib/search`.
- A page's own address doesn't answer with Markdown when an agent asks for it; agents use the `.md` address and `llms.txt`.
- [`lastUpdated`](../reference/settings.md#dates-from-git) dates and [page history](../guides/github.md#page-history) come from git. If Vercel's build can't see the whole history, the build log has a warning saying so.
- To try the endpoints before deploying, run `npx plainnib build docs-site` and then `npx plainnib serve`, which serves `/mcp`, and `/_plainnib/search` when it is on, on your computer.
