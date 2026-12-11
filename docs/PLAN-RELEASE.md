# plainnib: plan for the first npm release

Status: draft, 2026-12-11. One independent review found 16 things, all fixed, and a check of the fixes found 6 more, also fixed. Waiting on the maintainer's yes; nothing in it is built or published yet.

This plan puts plainnib on npm, so anyone can run `npx plainnib` or add it to a project with `npm install -D plainnib`. Phases 1 to 4 are done and merged ([PLAN.md](PLAN.md), [PLAN-4.md](PLAN-4.md)). The release adds no features. It fixes what the checks below found, adds install steps to the docs, runs the tests on Linux for every pull request, checks the exact package that will be published, and says who does what on npm.

Every fact below was read on 2026-12-11 from npm's registry and docs, GitHub's docs and API, and this repo. Nothing was published and nothing was added to the repo; the size and type checks used scratch folders outside it, since deleted.

Steps marked **(maintainer)** are the maintainer's alone: making or signing in to an npm account, two-factor codes, `npm publish` and every other command that changes something on npm, and settings on npmjs.com or GitHub. Everything else is done by a contributor or an agent, and each push, pull request, merge, tag and GitHub release waits on the maintainer's yes.

## In short

| Question | Proposed | Why |
|---|---|---|
| Version | 0.1.0 | The first release. No real site uses it yet, some parts are unchecked (Safari, Firefox, Bun, Windows), and some are experimental (WebMCP, the TypeScript 7.1 release candidate). |
| What ships | What `files` lists now: `lib/`, the browser assets, the starter, `README.md` and `LICENSE`; `lib/` is emptied before each build | A stale file from a moved source is in today's `lib/` and would ship. |
| Dependency ranges | Keep `^`, and publish no lock file | plainnib is a library as well as a command. Exact versions of its 13 dependencies wouldn't fix the 118 packages below them, and would hold back users' security fixes. |
| Who owns it | The maintainer's own npm account, with two-factor sign-in by security key, and a free npm organisation `plainnib` to hold the `@plainnib` scope | npm shows each maintainer's account email to anyone, so the account uses an address meant to be public. |
| How 0.1.0 is published | By the maintainer, from the exact package file the checks passed | npm lets trusted publishing be set up only once a package exists. |
| Later releases | From GitHub Actions with npm's trusted publishing, as a staged version the maintainer checks and approves with two-factor sign-in | No token is stored anywhere, each version carries a signed record of where it was built, and the maintainer's approval stays the last step. |
| Tests on pull requests | Part of this plan | Users' builds mostly run on Linux (GitHub Pages, Vercel), and the tests have only run on macOS. |
| Release notes | A GitHub release, and the site's changelog page made from it by `plainnib releases` | One source for the notes, and the first real job for the published package. |
| Licences | No third-party notices file in the package; built sites get MiniSearch's and Temml's full licence text | The package holds only plainnib's own code. Built sites copy MiniSearch without its notice today. |
| `npm create plainnib` | Not in 0.1.0 | `npx plainnib init` does the same, and a second package doubles the npm setup. |

## Checked on 2026-12-11

**The name.** `npm view plainnib` answered 404 at 13:36 ET, and so did `plain-nib`, `plain_nib`, `plain.nib`, `plainib`, `plainnibs`, `plain-nibs`, `create-plainnib` and `@plainnib/cli`. npm's search finds no user or organisation named `plainnib`. npm's [name guidelines](https://docs.npmjs.com/package-name-guidelines) refuse an unscoped name spelled like another package's, but give no rule for how close is too close, so the publish itself is the only sure check. The name is checked again just before publishing.

**The package.** `npm pack --dry-run` lists 255 files, 0.59 MB packed and 2.11 MB unpacked:
- `lib/`: 1.81 MB, 114 `.js` and 114 `.d.ts` files. **One is stale:** `lib/openapi/values.js` and its `.d.ts`, whose source moved to `src/api/` on 2026-12-11. `tsc` doesn't delete what it wrote for a file that's gone, and `files` takes all of `lib/`. Nothing imports it, but it would ship.
- 17 browser assets, 0.29 MB. They are every file the build reads from `assets/`: the stylesheet and script every page loads, the four layout stylesheets, and the Try it, graph, math, Mermaid, WebMCP and three search-service files. MiniSearch's browser file comes from the installed `minisearch` package; Mermaid, Temml and the other optional packages come from the site's own project.
- The starter's 7 files: the settings, two pages, a guides folder with `_meta.json`, `writing.md` and an `.mdx` page, and `_gitignore`, which `init` writes as `.gitignore` (npm drops `.gitignore` files from packages).
- `package.json`, `README.md` and `LICENSE`. Nothing private or test-only: no `src/`, `test/`, `site/`, `docs/`, `.private/`, `AGENTS.md`, `MEMORY.md` or `package-lock.json`.
- The command, `lib/cli/main.js`, starts with `#!/usr/bin/env node`. The types type-check in a scratch TypeScript project that imports `plainnib`, under both of TypeScript's modern module settings, once `@types/node` is there; they mention `node:fs` and `node:http`, so TypeScript users of the JavaScript API need it, as any Node project has.

**The install.** A user's install picks the newest versions the ranges allow, since no lock file is published. Resolved that way today:
- 131 packages, the same as `package-lock.json` except `acorn` 8.19.0 → 8.19.2; about 35 MB on disk, 37 MB with plainnib. The largest are `@shikijs/langs` (8.7 MB), `@modelcontextprotocol/server` (7.3 MB) and `zod` (6.2 MB).
- `npm audit` finds nothing. GitHub's advisory database has nothing for any of the 131 versions; the 17 advisories it lists for these packages' names are all for older versions, and each range starts above the fix: `@modelcontextprotocol/server` ^2.5.0 (fixed by 2.3.0), `zod` ^4.6.7 (fixed in 4.6.6), `yaml` ^2.9.1 (fixed in 2.8.3).
- None is deprecated (the registry was asked about each version), and none has an install script.
- Licences: 126 MIT, 2 ISC (`yaml`, `@ungap/structured-clone`) and 3 Apache-2.0 (`@modelcontextprotocol/core` and `server`, `@opentelemetry/api`).
- Node: the dependencies ask for Node 20 at most; plainnib's `engines` asks for 24, which npm only warns about. The newest releases are Node 24.24.0 and 26.15.0 (2026-12-07), each with npm 11.21.3. On this computer: 24.14.1 with npm 11.11.0, and 26.14.0 with npm 11.21.3.
- The 839 tests pass on Node 26 in 24 seconds on this computer.

# Part 1: the package and the docs

All of this is on one branch, this plan's, renamed `release-0.1.0` when the work starts, and reaches `main` in one pull request.

1. **`lib/` is emptied before each build.** The `build` script runs a one-line Node command that deletes `lib/`, then `tsc`. No package is needed.
2. **Third-party files in built sites carry their licence.** Every built site serves MiniSearch's browser file as `_plainnib/minisearch.js`, copied as it is. It has no copyright line, and MiniSearch's MIT licence asks for its notice in every copy, so the copy gets the text of the package's `LICENSE.txt` in a comment at the top. Temml's stylesheet, in `math.css` when math is on, has only a one-line credit and gets its full text the same way. Mermaid's files already have its `LICENSE` and `THIRD_PARTY_NOTICES` beside them. A test checks all three.
3. **`package.json`:** `homepage` becomes https://www.plainnib.com, which npm shows on the package's page. Nothing else changes; there's still no `author`, since no one is credited as the maker (decided 2026-12-10).
4. **Install steps in the README and on the site.** The README gets an "Install" section and the getting-started page an "Install" step, each with:
   - `npx plainnib init docs`, to try it with nothing installed;
   - `npm install -D plainnib` in a project, which keeps the version in `package.json` and the project's lock file so every build uses the same one. This is how to run it in CI;
   - `npm install plainnib` (not `-D`) for a project whose code uses the JavaScript API when it runs, such as a function serving `/mcp`, as [the Vercel guide](../site/deploy/vercel.md) already says;
   - Node 24 or newer, and a link to the table of optional features' packages.

   The README's links to `site/…` pages point at www.plainnib.com instead, since npm shows the README away from the repo. [Deploying](../site/deploy/index.md), which gives hosts `npx plainnib build docs --strict` as their build command, says to install plainnib in the project first, so a host builds with the version in the lock file rather than the newest.
5. **One install line is fixed.** The math guide says `npm i -D temml`; it becomes `npm i -D temml@^0.14.1`, as the settings table has it, so that a future Temml 0.15 isn't installed and then refused.
6. **`docs/RELEASING.md`** holds the release steps of this plan, briefly, and AGENTS.md links to it. MEMORY.md logs the decisions.

# Part 2: tests on every pull request

`.github/workflows/test.yml` is the first commit of the work, so the release's own pull request runs it.

- It runs on pull requests into `main` and on pushes to `main`, with permission only to read the repo, and no secrets.
- One job runs on `ubuntu-latest`, with Node 24 and with Node 26: `npm ci`, `npm run check`, `npm test`.
- A second job packs plainnib, installs the package file into an empty temporary folder, and runs `plainnib init site` and `plainnib build site --strict` there. It catches a missing asset or a stray file on every pull request, not only at release time.
- It uses `actions/checkout` and `actions/setup-node`, each pinned to a commit id, with its version in a comment. See [Outside code](#outside-code).
- Not run there: the extras tests, which need about 235 MB of optional packages and stay a step before each release; Windows; macOS.
- The tests have only run on macOS, so the first Linux run may fail. Linux tells capitals apart in file names, lists folders in another order, treats two spellings of an accented letter as two names, and runs in UTC. Fixes go in the same pull request.
- Making this check required before merging is a change to the "Protect main branch" ruleset, for the maintainer to make once it has passed a few times. It isn't part of this plan.

# Part 3: checking the exact package

On the maintainer's computer, in a scratch folder outside the repo with no `package.json` in any folder above it, and `NODE_PATH` unset, so nothing outside the test folders is found by accident. Node 24.14.1 and 26.14.0 are called by their paths, with no `nvm install`. Servers use ports 4181 and 4182.

1. Clone the branch's last commit into the scratch folder, then `npm ci` and `npm pack`, which runs the type check and the build. Note the package file's checksum (sha512).
2. Compare its file list with the one above: the same files without the stale one, plus the built files of any new source file. Every file in `lib/` has its source in `src/`.
3. For each Node version, in an empty folder: `npm init -y`, then `npm install <package file>`. This downloads about 131 packages, about 35 MB, from the npm registry. Note the time, the number of packages and the size.
4. In that folder, through `npx plainnib`, which uses the project's own copy:
   - `--version` prints 0.1.0, and `--help` and `search upload --help` print the help;
   - `init docs`, then `build docs --strict`;
   - `dev docs --port 4181`: the home page answers, and saving a page reloads it;
   - `serve dist --port 4182`: a page, `/llms.txt` and a `.md` copy answer; `plainnib tools http://127.0.0.1:4182/mcp` lists `list_pages`, `read_page` and `search_docs`, and a `search_docs` call finds the getting-started page;
   - `mcp` over stdio from the content folder, from `dist` and from https://www.plainnib.com: `plainnib tools -- npx plainnib mcp <source>` lists the three tools for each;
   - the JavaScript API: `import('plainnib')` gives the 13 functions `src/index.ts` exports, and a TypeScript file using them type-checks with `@types/node`, using the repo's own `tsc`.
5. **With nothing installed,** for each Node version: in an empty folder with no `package.json`, the same commands through `npx --package <package file> plainnib …`, as a first-time user runs them.
6. **Optional packages that are missing,** in both kinds of folder: turn on each feature in turn and build. The features: `"math": true` with `$x$` in a page, `"mermaid": true` with a diagram, a `ts ts2js` code block, a `graphql` entry with a `.graphql` file, an `html` folder, and `socialImages`. Each build stops with a message that names the feature and what asked for it, and gives the command to run and the folder to run it in. Without a `package.json`, it says to make one in the folder above (`npm init -y && npm i -D …`).
7. **Adding one:** run the command a message gives for Temml (2.2 MB) and for parse5 (0.7 MB with `entities`), and build again. It passes, and the pages show the math and the HTML page. Mermaid, TypeScript, Takumi and GraphQL are covered by the extras tests, which install the same versions.
8. Stop every server, and delete the scratch folders, the package file and the `npx` cache entry that step 5 made under `~/.npm/_npx/`.

The release notes say "checked on macOS" because of this part, and "tests also run on Linux" because of Part 2.

# Part 4: publishing 0.1.0

## The npm account

**(maintainer)**, any time before publishing:
1. **An npm account,** new or one you have. npm shows every maintainer's account email to anyone who runs `npm view <package> maintainers`, and each version's record names who published it, and for a staged version who approved it, with their email. So use an email address you're happy to have public, such as one at plainnib.com, and a user name that says nothing the GitHub account doesn't already.
2. **Two-factor sign-in** for "authorization and writes", with a security key or passkey, the only methods npm's docs describe now. npm requires two-factor sign-in, or a token allowed to skip it, for every publish. Keep the recovery codes safe: signing in with one holds publishing for 72 hours.
3. **A free npm organisation named `plainnib`.** npm's free plan covers unlimited public packages, and the organisation's name becomes the scope `@plainnib`. No one else can then publish `@plainnib/…` packages that look official, and a fallback name such as `@plainnib/cli` stays free in case `plainnib` is refused or taken. The `plainnib` package itself belongs to your user account; a second maintainer can be added later.

## Steps

1. With the maintainer's yes, push the branch and open the pull request. The test workflow runs on it; fix anything it finds.
2. **(maintainer)** Merge it on github.com. The `gh` command here may not be able to merge a pull request that adds a workflow file, because its sign-in lacks the `workflow` permission, and adding that permission is the maintainer's choice. Vercel then deploys the site with the install steps. Steps 2 to 5 happen in one sitting.
3. Clone `main` at the merge commit, then `npm ci` and `npm pack`. If the checksum differs from the one Part 3 checked, unpack both files and compare their contents (`tar -xzf`, then `diff -r`), since the same files can pack to different bytes. If the contents differ, run Part 3 again on this package file.
4. Check the name once more: `npm view plainnib` still answers 404.
5. **(maintainer)** With Node 26 on the path (npm 11.21.3): `npm login`, which opens the browser; `npm publish /full/path/to/plainnib-0.1.0.tgz`; then `npm logout`, so no npm sign-in stays on a computer where agents run. Publishing a package file runs none of its scripts, so what goes up is exactly what was checked. A new unscoped package is public by default.

   If npm refuses the name, or someone has taken it, stop. The fallback, `@plainnib/cli`, changes `name` in `package.json`, so it means a new pull request, a new package file and Part 3 again, and the docs change `npx plainnib` to `npx @plainnib/cli` and `import … from 'plainnib'` to `'@plainnib/cli'`. A first scoped publish needs `--access public`. The command stays `plainnib` once installed.
6. **(maintainer)** On npmjs.com, in the package's settings, under Publishing access, choose "Require two-factor authentication and disallow tokens".

## After publishing

- `npm view plainnib` shows 0.1.0 as `latest`, the version new installs get, and the checksum npm records matches the package file's.
- Install it from the registry into an empty folder, on Node 24 and on 26, and repeat Part 3's step 4 in short: `init`, `build --strict`, and `serve` with one MCP call. With nothing installed, `npx plainnib@latest --version` prints 0.1.0.
- With the maintainer's yes, add the tag `v0.1.0` on the merge commit and push it. With another yes, publish the GitHub release `v0.1.0` with [the notes below](#release-notes).
- A small follow-up pull request adds the site's changelog page, made with the published package: `npx plainnib releases thepixelme/plainnib -o site/changelog.md`, with the page added to `site/_meta.json`. The site then has a page of releases and an RSS feed.
- Delete each merged branch's local copy, and run `git fetch --prune`.

# Later releases: from GitHub Actions

From npm's [trusted publishing](https://docs.npmjs.com/trusted-publishers), [staged publishing](https://docs.npmjs.com/staged-publishing) and [access token](https://docs.npmjs.com/about-access-tokens) pages, and GitHub's changelog, read on 2026-12-11:
- **Trusted publishing** lets a GitHub Actions workflow, on GitHub's own machines, publish without a stored token. It needs npm 11.5.1 and Node 22.14 or later.
- It is set up in the package's settings on npmjs.com, or with `npm trust github`, and npm's [`npm trust` page](https://docs.npmjs.com/cli/v11/commands/npm-trust) says the package must exist first. That is why 0.1.0 is published by hand. A setup that no publish has used within 48 hours expires (GitHub's changelog, 2026-10-02), and npm doesn't check a setup when it's saved.
- Setups made since 2026-09-03 allow only **staged** publishing unless direct publishing is ticked. A staged version isn't public until a maintainer approves it, on npmjs.com or with `npm stage approve`, with two-factor sign-in; `npm stage download` fetches it for checking first. Staging needs npm 11.15.0.
- A version published this way from a public repository gets **provenance**: a signed record, shown on npm, of the commit and workflow it was built from. The docs don't say whether staged versions get it too, but the registry shows they do: `zod` 4.6.7, staged from GitHub Actions and approved by a maintainer, carries one. `repository.url` in `package.json` must match the GitHub repository exactly.
- Tokens allowed to skip two-factor sign-in stop being able to publish directly in January 2027.

**The pick:** by hand for 0.1.0, since npm requires it, then GitHub Actions with staged publishing. By hand needs nothing in the repo but gives no provenance, which npm makes only in supported CI. From GitHub Actions, the workflow can only stage a version, a tag push needs the maintainer's yes anyway, there's no token to leak, and the maintainer's two-factor approval stays the last step, as it is by hand.

**The workflow,** `.github/workflows/publish.yml`, comes in the next release's pull request:

```yaml
name: Publish
on:
  push:
    tags: ['v*']
permissions:
  contents: read
  id-token: write
jobs:
  publish:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          fetch-depth: 0
          persist-credentials: false
      - uses: actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce # v7.2.0
        with:
          node-version: 26
          registry-url: https://registry.npmjs.org
      - run: git merge-base --is-ancestor "$GITHUB_SHA" origin/main
      - run: test "v$(node -p 'require("./package.json").version')" = "$GITHUB_REF_NAME"
      - run: npm ci --ignore-scripts
      - run: npm test
      - run: npm stage publish
```

It stages nothing unless the tagged commit is on `main` and the tag matches `package.json`'s version. The protected-branch ruleset covers `main`, not tags; a ruleset for `v*` tags is the maintainer's to add if wanted.

**The next release,** step by step:
1. Work on a branch in a pull request, as now; the test workflow runs on it. Set the version with `npm version <patch|minor> --no-git-tag-version`, write the notes, and run the extras tests. The first time, add `publish.yml`.
2. Run Part 3 on the branch's package file, and note its checksum.
3. **(maintainer)** Merge on github.com, after a yes to merge.
4. **(maintainer)** The first time only, on npmjs.com: the package's settings, Trusted publisher, GitHub Actions; user `thepixelme`, repository `plainnib`, workflow `publish.yml`, no environment, staged publishing only. (`npm trust github plainnib --file publish.yml --repo thepixelme/plainnib --allow-stage-publish` does the same.) Steps 4 to 6 happen within 48 hours, or the setup expires and is made again.
5. With the maintainer's yes, push the tag, such as `v0.1.1`, on the merge commit. The workflow tests and stages the version.
6. **(maintainer)** Find the staged version's id with `npm stage list plainnib`, or on npmjs.com's Staged packages tab, and fetch it with `npm stage download <id>`. Then, not the maintainer's: unpack it and the file from step 2 and compare their contents (`tar -xzf`, then `diff -r`); a checksum alone won't do, since GitHub builds on Linux with another Node release and the same files can pack to different bytes. If the contents differ, run Part 3 on the downloaded file. Then **(maintainer)** approve it on npmjs.com or with `npm stage approve <id>`, and run `npm logout` if you signed in here.
7. Check that npm shows its provenance (`npm view plainnib@0.1.1 dist.attestations`) and install it from the registry. With the maintainer's yes, publish the GitHub release, then update the changelog page with `plainnib releases` in a small pull request.

# Dependencies

**Keep the `^` ranges.**
- plainnib is also a library, used in serverless functions through `createDocsMcpHandler`. Exact versions would leave users' projects with second copies of `shiki`, `zod` and the rest beside their own, and would hold back a fix in any of the 131 packages until plainnib released again.
- Exact versions of plainnib's 13 dependencies wouldn't fix the other 118. Only a published `npm-shrinkwrap.json` does that, and npm advises against one for packages that others build on.
- The risk of `^` is a bad release upstream reaching new installs before anyone notices, as with the compromised `debug` 4.4.2 in 2025. A project that installs plainnib keeps its own lock file, which stops surprise updates, and the install steps say to install it that way for CI.
- Each range starts at the version tested, which is above every fixed advisory.

**`package-lock.json` stays out of the package,** as npm always leaves it out, and stays in the repo for contributors and for `npm ci` in the workflows.

**No new packages and no release tools.** npm's own `pack`, `publish`, `stage`, `dist-tag` and `deprecate` cover the release, and one line of Node empties `lib/`.

## Outside code

The workflows run two of GitHub's own actions. They run code in the repo's CI, so they need the maintainer's yes, as a dependency does. Read from GitHub on 2026-12-11:

| | `actions/checkout` | `actions/setup-node` |
|---|---|---|
| Newest | 7.0.1, released 2026-07-20 | 7.2.0, released 2026-12-02 |
| Pinned to commit | `3d3c42e5aac5ba805825da76410c181273ba90b1` | `8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce` |
| Licence | MIT | MIT |
| Archived | no | no |
| Last commit on the main branch | 2026-07-20 (the repo was last pushed 2026-12-04) | 2026-12-08 |
| Issues, last 30 days | 5 opened, 2 closed | 3 opened, 4 closed |
| Use | 9,067 stars; the first step of most GitHub workflows | 5,041 stars |
| Advisories | none in GitHub's database or the repo's own | none in either |
| Install scripts and size | none: it runs on GitHub's machines and adds nothing to plainnib | the same |

Actions have no download counts, so stars stand in. No other action is used.

# The version, and what it promises

**0.1.0, not 1.0.0.** No real site has used plainnib yet, its surface is large (10 commands, 33 settings with many fields of their own, 13 exported functions and 3 MCP tools), and parts of it are unchecked or experimental. 1.0.0 comes once a real site has used it for a while and Safari and Firefox are checked; that is the maintainer's call.

**The public surface** is what sites, scripts and agents build on:
- the `plainnib` command: its commands, flags, defaults, and whether it exits with 0;
- `plainnib.json`: every setting in [the settings reference](../site/reference/settings.md), with its default;
- the content: frontmatter fields, `_meta.json`, the built-in components and their attributes, and `_components/`;
- the output: page addresses, the files in `/_plainnib/`, `llms.txt`, the `.md` copies, and the format of `pages.json` and `search.json`, which another version's `plainnib mcp <url>` reads;
- the JavaScript exports and their types;
- the MCP tools' names, inputs and answers, and the search endpoint's questions and answers;
- the Node versions: 24 and 26.

Not part of it: the pages' HTML and CSS beyond the CSS variables the docs name, the wording of messages, files inside `lib/` (the package's `exports` list already keeps them out of reach), and WebMCP, which is experimental.

**What each release promises.** Before 1.0, a project with `^0.1.0` gets only 0.1.x releases, so:
- a patch, such as 0.1.1, fixes things and may add things, but changes nothing already on the surface;
- a minor, such as 0.2.0, may change the surface, and its notes list each change and what to do.

From 1.0.0, a patch only fixes, a minor only adds, and only a major may break: remove or rename anything on the surface, stop a site that built before, change the format of `pages.json`, or drop a Node version.

Any release may add warnings, when a check finds something it missed before, and `--strict` turns warnings into errors: that is what it's for. A project that keeps plainnib's version in its lock file moves to a new version when it chooses.

# Release notes

The GitHub release `v0.1.0`, titled "plainnib 0.1.0":

> plainnib turns a folder of Markdown into a static docs website, with a built-in MCP server so AI agents can list, read and search the docs. This is its first release.
>
> To try it, run `npx plainnib init docs`. In a project, install it with `npm install -D plainnib`. It needs Node.js 24 or newer. The docs are at https://www.plainnib.com.
>
> **Known limits**
> - Checked in Chrome only. Safari and Firefox aren't checked yet.
> - Runs on Node.js 24 and 26. Bun and Deno aren't checked.
> - Checked on macOS, with the tests also run on Linux. Windows isn't checked.
> - OpenAPI 3.0 and 3.1 files are read; 3.2 files are refused. AsyncAPI 3 only.
> - Very large HTML tables use a lot of memory. The HTML reader takes in a whole file before plainnib can count what's in it, so a 5 MB file holding a table of 550,000 small rows takes about 2.6 GB. Files over 10 MB, and pages of more than 250,000 parts (table cells, paragraphs, runs of text and the like), are left out with a warning.
> - The TypeScript features need TypeScript 7.1, which is still a release candidate (7.1.1-rc).
> - WebMCP is experimental and off by default.
> - Before 1.0, a 0.x.0 release may change commands, settings, the JavaScript API or the MCP tools, and its notes say what changed and what to do. 0.1.x releases only fix and add.

**On the site:** yes. After the GitHub release, `plainnib releases` turns it into `site/changelog.md`. The GitHub release stays the one source, and each later release adds its entry the same way.

# Licences

- **The package** holds only plainnib's own code, under MIT (`LICENSE`, "plainnib contributors"): `lib/` is compiled from `src/`, and the assets and the starter are ours. npm installs the 131 packages it needs from the registry, each with its own licence file; plainnib doesn't copy them, so the package needs no third-party notices file. The three Apache-2.0 packages ask whoever passes them on to keep their NOTICE files, and npm installs them as they were published.
- **Built sites** do copy other projects' files: MiniSearch in every site, Temml's stylesheet with math, and Mermaid with diagrams. Part 1 makes each carry its full licence.
- **The open question about Mermaid's bundled parts** is about what a site serves, not about the package, so publishing doesn't change it. A site with diagrams serves Mermaid's files with its `LICENSE` and `THIRD_PARTY_NOTICES` beside them, and never its ELK layout file (EPL-2.0 or GPL-3.0). A fuller notices file would list each library inside Mermaid's files; the recommendation stays to leave it as it is.

# If a release is broken

These are the maintainer's commands, since each needs the npm sign-in. From npm's [unpublish policy](https://docs.npmjs.com/policies/unpublish), [deprecate](https://docs.npmjs.com/deprecating-and-undeprecating-packages-or-package-versions) and [dist-tag](https://docs.npmjs.com/cli/v11/commands/npm-dist-tag) pages:
1. **Point new installs back at the last good version:** `npm dist-tag add plainnib@0.1.0 latest`. `npx plainnib` and `npm install plainnib` then get 0.1.0.
2. **Warn anyone who installs the broken one:** `npm deprecate plainnib@0.1.1 "Broken: <what>. Use 0.1.2."` `npm undeprecate plainnib@0.1.1` takes the warning off.
3. **Publish the fix** as the next patch, which moves `latest` forward again.
4. **If 0.1.0 itself is broken,** there's nothing to go back to: deprecate it and publish 0.1.1.
5. **Unpublish only something that must not stay public,** such as a secret or a private file shipped by mistake. Within 72 hours a version can be unpublished if nothing depends on it; after that, only if it had fewer than 300 downloads in the last week, nothing depends on it, and it has one owner. A version number can never be used again, and a package unpublished whole can't be published again for 24 hours. A leaked secret is changed first in any case, since copies may already exist.

# Size, order of work, and when it's done

Size: about 220 lines. The test workflow is about 40 lines, the licence text in built sites about 40 with 40 of tests, the build script one line, and the docs about 100: the README, the getting-started and deploying pages, the math guide, `docs/RELEASING.md`, AGENTS.md and MEMORY.md. Add whatever the first Linux run needs, which can't be known before it runs. The publish workflow, about 30 lines, comes with the next release.

Order of work:
1. The test workflow.
2. Part 1's fixes: emptying `lib/`, the licence text, the Temml line and `homepage`.
3. Part 1's docs.
4. Checks here: `npm test` on Node 24 and 26, `npm run test:extras`, `npm run check`, and a `--strict` build of `site/`.
5. Part 3, on the branch's last commit.
6. One independent review of the branch, and its fixes.
7. Part 4: the pull request, the merge, the publish and what follows.

Steps 2 and 3 touch different files and can go to two helpers at once.

The release is done when:
- the test workflow passes on Linux with Node 24 and 26 on the release's pull request;
- the package file of the merge commit has no stale files, and Part 3 passed on that exact file on Node 24 and 26;
- `npm view plainnib` shows 0.1.0 as `latest`, its checksum matches the checked file, and an install from the registry runs `init`, `build`, `serve` and `mcp`;
- the package's settings require two-factor sign-in and refuse tokens, and no npm sign-in is left on this computer;
- built sites serve MiniSearch and Temml with their licence text;
- the README and www.plainnib.com give the install steps;
- the tag `v0.1.0` is on the merge commit, and the GitHub release states the known limits;
- the site has its changelog page;
- every scratch folder, package file, `npx` cache entry and server made along the way is gone.

# Questions

1. **The version.** Publish as 0.1.0, with the promises above? Needed before Part 1's docs and the release notes. **Answered 2026-12-11: yes.**
2. **The npm account.** Your own npm account, with an email address you're happy to have public and two-factor sign-in by security key or passkey; and a free npm organisation `plainnib` to hold the `@plainnib` scope? Making both is yours, any time before publishing. **Answered in part, 2026-12-11: yes to the free `plainnib` organisation, and the maintainer made it the same day (the registry lists it, with no packages). The account is `thepixelme`: two-factor sign-in for sign-in and writes, email verified, sole owner of the organisation. Still open: whether to publish from this account, whose email is the one npm would show.**
3. **How it's published.** npm lets a package be published automatically from GitHub only once it exists, so 0.1.0 goes up by hand, from the checked package file. From the next release on, three ways: by hand each time; by GitHub alone when a version tag is pushed (no token stored, and npm shows which commit built it); or by GitHub, held on npm until the maintainer approves it with a security key. The plan picks the last, which npm has made the default for new setups. Needed before Part 4. **Asked again 2026-12-11 with the options spelled out.**
4. **Tests on GitHub for every pull request.** The tests have only run on a Mac; most sites build on Linux. Part 2 adds a file that has GitHub run them on Linux, with Node 24 and 26, for each pull request, and pack and install the package. It needs two of GitHub's own building blocks, `actions/checkout` 7.0.1 (fetches the code) and `actions/setup-node` 7.2.0 (installs Node), pinned to exact commits. They're outside code, so they need a yes. Add it in this release? Needed before Part 2.
5. **`npm create plainnib`.** `npm create <name>` is a common way to start a project; npm runs a package called `create-<name>` for it. An earlier plan ([PLAN-2A.md](PLAN-2A.md)) said a second package, `create-plainnib`, would come with the first release, but `npx plainnib init` already does the same. Leave it for later? `npm create @plainnib` would run `@plainnib/create`, which only the organisation can publish; `create-plainnib` is still free and anyone could take it.
6. **The changelog page.** Make the site's changelog page from the GitHub releases with `plainnib releases`? Needed after publishing. **Answered 2026-12-11: yes.**

# Still open

Not part of this release, and nothing in it waits on them:
- **Safari and Firefox.** Decided on 2026-12-11: skipped for this release, which says so in its notes. The maintainer will check them by hand later, with [BROWSER-CHECKS.md](BROWSER-CHECKS.md).
- **Bun, Deno and Windows.** Unchecked, and said so in the notes.
- **Mermaid's bundled parts.** Whether to write a fuller notices file; see [Licences](#licences).
- **The first real API's OpenAPI file.** Whether it has one, and which version: 3.2 is refused.
- **Making the test check required** in the "Protect main branch" ruleset, and a ruleset for release tags.
- **`create-plainnib`,** if question 5 is answered "later".
