---
description: Every command and option of plainnib.
---

# Commands

```text
plainnib init [folder]    Start a new site in an empty folder
plainnib dev [folder]     Preview the site, reloading on save
plainnib build [folder]   Write the static site to dist/
plainnib check [folder]   Check the links to other sites, as well as the build's own checks
plainnib serve [dist]     Serve a built site, with the MCP endpoint at /mcp
plainnib mcp [source]     MCP server over stdio
plainnib build <file...>  dev, build, check and mcp also take OpenAPI, AsyncAPI or GraphQL
                          files in place of a folder, and make a site of their pages alone
plainnib tools <address>  Save the tools an MCP server lists, as JSON
plainnib tools -- <command> [args...]
                          The same, from a server that the command starts
plainnib releases <owner/repo>
                          Save a GitHub repository's releases as a changelog page
plainnib version <name> [folder]
                          Copy the current docs into versions/<name>/, as a version
plainnib theme init [name] [folder]
                          Start a theme of your own in a new folder of the docs
plainnib search upload [dist] --key-env <VAR>
                          Replace a search service's index with a built site's records
```

The folder defaults to the current folder, except for `serve` and `search upload`, which read `dist`, `tools`, which needs a server, and `releases`, which needs a repository.

## API files in place of a folder

`dev`, `build`, `check` and `mcp` take one or more OpenAPI, AsyncAPI or GraphQL files in place of the folder, and make a site of their pages alone, reading nothing else from the folder they are in. See [Sites from API files](../guides/api-sites.md).

```bash
npx plainnib dev api/openapi.yaml
npx plainnib build api/openapi.yaml api/events.yaml --title "Example APIs"
```

| Option | Meaning |
|---|---|
| `--title <text>` | The site's title. Without it, the `title` in a `plainnib.json` beside the first file, or else the first file's title |

A folder and files together are refused, and so is `--only-version`, since such a site has no versions.

## init

Writes a starter site into a new or empty folder: `plainnib.json`, a home page, a getting-started page, a `guides` folder with a `_meta.json`, a page on writing and an `.mdx` page using the components, and a `.gitignore`. The site's title comes from the folder's name. It refuses a folder that already holds files, other than a `.git` folder.

`npm create plainnib@latest [folder]` does the same with nothing installed. It runs the small package `create-plainnib`, which is released with plainnib at the same version and runs that plainnib's `init`.

## dev

Builds the site in memory and serves it at http://localhost:4180, or the next free port. It rebuilds and reloads the page whenever a file changes, and shows build errors in the browser.

| Option | Meaning |
|---|---|
| `-p`, `--port <n>` | The first port to try (default 4180) |
| `--only-version <name>` | Build and serve only that [version](../guides/versions.md) of the docs, at its own addresses, for speed on a large site. Its version menu still lists the others |

## build

Writes the site to `dist/`. If the output folder already exists, it's replaced, but only if it holds an earlier build: plainnib won't delete a folder it didn't make. Pages are written as they're made, into a hidden folder beside it, such as `.dist-1a2b3c4d`, that takes its place once the build is done, so a build that fails or is stopped leaves it as it was. When the folder it is in can't be written to, such as `/var/www` for `/var/www/html`, the hidden folder goes inside the output folder instead, and its files are moved out into place once the build is done, with a note saying so. Broken links and other problems are printed as warnings, and things worth knowing as notes.

| Option | Meaning |
|---|---|
| `-o`, `--out <dir>` | Output folder (default `dist`) |
| `--strict` | Fail on any warning, and write nothing |

## check

Runs the build's checks without writing anything, then checks every link to another site. Only a 404 or 410 answer counts as broken; other problems are listed as "couldn't check", and links to this computer or a private network are skipped. See [Checking links](../guides/checking-links.md).

| Option | Meaning |
|---|---|
| `--strict` | Fail when there is a warning or a broken link |

## serve

Serves a built site, the way a static host would, with the MCP endpoint at `/mcp`. It listens on 127.0.0.1, so only this computer can reach it. Like `dev`, it answers a page's address with its Markdown copy when the request asks for Markdown first.

When the site was built with `"search": {"server": true}`, it also answers the [search endpoint](../guides/search.md#a-search-endpoint) at `/_plainnib/search`, and prints its address. It learns the setting from the built site, so the content folder needn't be there.

| Option | Meaning |
|---|---|
| `-p`, `--port <n>` | The first port to try (default 4180) |
| `--host` | Listen on all addresses, so other machines can reach it |

## mcp

Runs the [MCP server](../guides/ai-agents.md) over stdio, for agents that start their own tools. The source can be:

- a site's address, such as `https://docs.example.com`;
- a built site folder, such as `dist`;
- a content folder, which is built in memory first;
- one or more [API files](../guides/api-sites.md), whose site is built in memory first.

## tools

Connects to an MCP server, asks for its tools (`tools/list`), and saves the list as JSON, for an [`McpTools`](../guides/mcp-tools.mdx) page. Give the server's address, or the command that starts it after `--`:

```bash
npx plainnib tools https://mcp.example.com/mcp -o docs-site/tools.json
npx plainnib tools -o docs-site/tools.json -- node server.js
```

| Option | Meaning |
|---|---|
| `-o`, `--out <file>` | The file to write (default: standard output) |
| `--header-env <Name=VAR>` | Sends the header `Name` with the value of the environment variable `VAR`, so a token stays out of the command. Repeatable; only for an address |

Everything after `--` is the server's command, so options go before it. Redirects aren't followed, and an address with a user name or password in it is refused. See [MCP tool pages](../guides/mcp-tools.mdx#save-the-tool-list) for the details.

## releases

Saves a repository's GitHub releases as a [changelog page](../guides/changelog.md), newest first. Give the repository as `owner/name`, or its address on github.com:

```bash
npx plainnib releases example/my-project -o docs-site/changelog.md
npx plainnib releases example/private-project -o docs-site/changelog.md --token-env GITHUB_TOKEN
```

| Option | Meaning |
|---|---|
| `-o`, `--out <file>` | The page to write, ending in `.md` (default: standard output) |
| `--token-env <VAR>` | Sends GitHub the token in the environment variable `VAR`, for a private repository or a higher rate limit. Give the variable's name, not the token |

- It won't overwrite a file that `releases` didn't write, and checks this before it asks GitHub.
- Draft releases are left out, and it says how many. It saves up to the newest 1,000.
- Without a token, GitHub allows 60 requests an hour, and with one 5,000. Each request reads 100 releases. When the limit is used up, it says when to try again.
- A variable named with `--token-env` that isn't set is a note, and GitHub is asked without a token.
- It waits up to 30 seconds for each answer from GitHub.

## version

Copies the current docs into `versions/<name>/` and adds the version to the `versions` setting in `plainnib.json`, after the current docs, as [Versions](../guides/versions.md) describes. It copies the files the build reads, and leaves out what the build leaves out: names starting with `.`, `node_modules` and links, and at the top of the content folder, `versions/`, `plainnib.json`, `package.json`, lock files and the output folder. Each entry of `openapi`, `asyncapi`, `graphql` and `python` whose file it copied gets a copy that points at the copied file, and each `html` folder whose files it copied is added again in the version's folder. It prints how many files it copied and what it changed in the settings.

```bash
npx plainnib version 2.0
npx plainnib version 3.0 docs-site --default
```

| Option | Meaning |
|---|---|
| `--default` | Make the new version the default one, whose addresses have no prefix |
| `-o`, `--out <dir>` | The output folder to leave out (default `dist`) |

It refuses, changing nothing, when `versions/<name>/` is already there, when `versions` lists the name already, when the name breaks the rules for a version's name, or when `plainnib.json` is missing or can't be read. A copy that fails partway leaves nothing behind.

## theme init

Writes a theme to start from into a new folder of the content folder, `brand/` unless you give a name, and names it in `plainnib.json` as `"theme": "./brand"`. [Themes](../guides/themes.md#making-your-own) explains what it writes.

```bash
npx plainnib theme init
npx plainnib theme init acme docs-site
```

The folder holds `theme.json`, with each of Airy's colours and its fonts, `theme.css`, which lists the variables a theme can change, and a `README.md`. It refuses, changing nothing, when the folder is already there, and when there is no `plainnib.json`, since the folder may then not be the docs; for docs with no settings yet, make `plainnib.json` holding `{}` first. When `plainnib.json` already names a theme, it leaves the settings as they are and prints the value to use.

## search upload

Reads the search records from a built site, every language and version of it, and replaces the index of the [search service](../guides/search.md#search-services) that `search.service` names. The site must have been built with the setting. Readers keep searching the old index until the new one takes its place, in one step.

```bash
npx plainnib search upload dist --key-env MEILISEARCH_WRITE_KEY
npx plainnib search upload dist --dry-run
```

| Option | Meaning |
|---|---|
| `--key-env <VAR>` | The environment variable that holds the service's key that can write. Give the variable's name, not the key |
| `--dry-run` | Say what it would upload, and where, without a key or asking the service |

- It prints how many records it read, from which languages and versions, each step, and what it replaced.
- The key is sent only to the service, in a header. It is never printed, and is taken out of the service's answers before they are shown, in whatever form they hold it, such as escaped, percent-encoded or in base64. Only a short part of an answer is shown, without lines that look like headers. The key in `search.service.searchKey` is refused, since every page carries it.
- It waits for each of the service's tasks, up to 5 minutes, and stops with a message saying where the task can be checked if one takes longer.
- If a step fails before the swap, the new index is deleted and the live one is left as it was. It says so, or which index to delete by hand if that fails too.
- If the answer to the swap itself is lost, as when the connection drops, it checks the service before saying anything: whether the alias points at the new collection, the swap's task was queued, or the temporary index has moved. If that can't be known, nothing is deleted, and the message says what may be left and what to look at.
- Last, it removes what earlier uploads left, such as one stopped half-way: only names it makes itself, an index's name, `-plainnib-` or `_tmp_`, and a time, and only those it can tell are no longer in use. It says what it removed.
