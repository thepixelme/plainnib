# Releasing plainnib

The steps for each release, in short. The reasons behind them are in [PLAN-RELEASE.md](PLAN-RELEASE.md).

Steps marked **(maintainer)** are the maintainer's alone: signing in to npm, two-factor codes, every npm command that changes something on npm, settings on npmjs.com and GitHub, and merging. Every other step can be done by a contributor or an agent, and each push, pull request, tag and GitHub release waits on the maintainer's yes.

## Two packages, one version

- `plainnib` is the repo's root, and `create-plainnib`, which `npm create plainnib` runs, is the `create-plainnib/` folder.
- Both are released together with the same version, even when `create-plainnib` hasn't changed, and `create-plainnib` depends on plainnib at that exact version. A test checks this.
- Before 1.0, a patch (0.1.1) fixes and may add, but changes nothing on the public surface; a minor (0.2.0) may change it, and its notes say what changed and what to do. See [what each release promises](PLAN-RELEASE.md#the-version-and-what-it-promises).
- Nothing in the repo publishes. Every release is published by hand, from the exact package files that were checked.

## The theme packages

- `themes/mono`, `themes/canvas` and `themes/night` are `@plainnib/theme-mono`, `@plainnib/theme-canvas` and `@plainnib/theme-night`, in the maintainer's `plainnib` organisation on npm.
- Each has its own version, and is released only when it changes. A theme's notes say which plainnib it needs: `api` 1 needs plainnib 0.2.0 or newer.
- A release that changes a theme bumps it in step 1 (`npm version <patch|minor> --no-git-tag-version` in its folder), packs it in step 2 (`npm pack ./themes/<name>`), and publishes it in step 3 after plainnib and `create-plainnib`, since it needs the plainnib that reads it.

## 1. On a branch

- [ ] Work on a branch, in a pull request into `main`. The test workflow runs on it. Everything the release needs goes in this one pull request before its first push: the version, the notes, the changelog entry and any doc fixes. Each push costs a CI run and each merge a deploy, so nothing is left for a pull request after it.
- [ ] Set the new version in both packages, and the same number for `create-plainnib`'s `plainnib` dependency:
  ```bash
  npm version <patch|minor> --no-git-tag-version
  cd create-plainnib
  npm version <patch|minor> --no-git-tag-version
  npm pkg set dependencies.plainnib=<new version>
  ```
- [ ] Write the release notes, with the known limits. [Release notes](PLAN-RELEASE.md#release-notes) has 0.1.0's.
- [ ] Put the release on the changelog page in this pull request, so the merge deploys it: at the top of `site/changelog.md`, under the comment, add `## plainnib <version> (<date>)` with the day it will be published, then the notes with each heading two levels lower (`##` becomes `####`), as `plainnib releases` writes them. The GitHub release isn't out yet, so the command can't write it; step 4 checks that it would write the same.
- [ ] Run `npm run check`, `npm test` and `npm run test:extras`.

## 2. Check the exact package files

[Part 3](PLAN-RELEASE.md#part-3-checking-the-exact-package) in full, on the pull request's last commit once the test workflow has passed on it, with Node 24 and Node 26 called by their paths:

- [ ] In a scratch folder outside the repo, with no `package.json` above it and `NODE_PATH` unset: clone the commit, then `npm ci`, `npm pack` and `npm pack ./create-plainnib`. Note each file's sha512 checksum.
- [ ] Check the file lists: every file in `lib/` has its source in `src/`, and `create-plainnib`'s holds its four files and nothing else. A theme's holds `theme.json`, `theme.css`, its fonts and their `-OFL.txt` licences, `README.md`, `LICENSE` and `package.json`.
- [ ] For each theme being released: install its package file beside plainnib's, set `"theme"` to its short name, and run `build --strict`. The page names the theme (`data-theme-name`) and the site holds its fonts.
- [ ] Install each package file into an empty project and run `--version`, `--help`, `init`, `build --strict`, `dev`, `serve` with an MCP call, `mcp` over stdio, and the JavaScript API. Servers use ports 4181 and 4182.
- [ ] With nothing installed, run the same through `npx --package <file> plainnib`, and `create-plainnib docs` through `npm exec` with both package files.
- [ ] Turn on each optional feature without its package: the build stops and gives the command to run. Add Temml and parse5, and the build passes.
- [ ] Stop every server, and delete the scratch folders and the new entries in `~/.npm/_npx/`. Keep the two package files, outside the repo: they are what step 3 publishes. Delete them once published.

## 3. Publish, then merge

The packages go on npm before the merge, since merging deploys the site's install steps. If npm refuses a name, stop: nothing has gone live. Do this whole step in one sitting.

- [ ] The pull request's last commit is the one step 2 checked, and it holds all of `main` (`git fetch`, then `git merge-base --is-ancestor origin/main <commit>`), so merging changes no file in it. If `main` has moved, bring it into the branch and go back to step 2. Don't use GitHub's "Update branch" after this: it adds a commit.
- [ ] First release only: `npm view plainnib` and `npm view create-plainnib` still answer 404. If a name is refused or taken, stop and don't merge; [Steps](PLAN-RELEASE.md#steps) gives the fallbacks, including what to do if plainnib is out and only `create-plainnib` is refused.
- [ ] **(maintainer)** With Node 26 on the path, publish the package files step 2 checked, plainnib first, since `create-plainnib` needs it, then sign out:
  ```bash
  npm login
  npm publish /full/path/to/plainnib-<version>.tgz
  npm publish /full/path/to/create-plainnib-<version>.tgz
  npm publish /full/path/to/plainnib-theme-<name>-<version>.tgz --access public
  npm logout
  ```
  The third line is for each theme being released, if any.
  Publishing a package file runs none of its scripts, so what goes up is what was checked.
- [ ] **(maintainer)** First release only: in each package's settings on npmjs.com, under Publishing access, choose "Require two-factor authentication and disallow tokens".
- [ ] **(maintainer)** Merge the pull request on github.com, with no new commits. Merging deploys the site.
- [ ] `git diff <checked commit> <merge commit>` shows nothing. If it shows changes, pack the merge commit and compare its contents with the published files (`tar -xzf`, then `diff -r`); if they differ, the next patch release publishes what `main` holds.

## 4. After publishing

- [ ] `npm view plainnib` and `npm view create-plainnib` show the new version as `latest`, and `dist.integrity` matches each package file's checksum. The same for each theme released, with `npm view @plainnib/theme-<name>`.
- [ ] Install plainnib from the registry into an empty folder, on Node 24 and 26: `init`, `build --strict`, and `serve` with one MCP call. With nothing installed, `npx plainnib@latest --version` prints the new version, and `npm create plainnib@latest docs` writes a site that `npx plainnib build docs --strict` builds.
- [ ] With the maintainer's yes, tag the merge commit `v<version>` and push the tag.
- [ ] With another yes, publish the GitHub release `v<version>`, titled "plainnib <version>", with the notes.
- [ ] Check the changelog page: `npx plainnib releases thepixelme/plainnib -o site/changelog.md`, then `git diff` shows nothing. If it shows a difference, undo it with `git checkout site/changelog.md` and put it right in the next release's pull request; never open a pull request just for it.
- [ ] Delete merged branches' local copies, and run `git fetch --prune`.

## If a release is broken

**(maintainer)**, since each command needs the npm sign-in. Run each for `create-plainnib` too, with the same version numbers. See [If a release is broken](PLAN-RELEASE.md#if-a-release-is-broken).

1. Point new installs back at the last good version: `npm dist-tag add plainnib@<good> latest`.
2. Warn anyone who installs the broken one: `npm deprecate plainnib@<broken> "Broken: <what>. Use <fixed>."` `npm undeprecate plainnib@<broken>` takes the warning off.
3. Publish the fix as the next patch, which moves `latest` forward again. If the first version itself is broken, deprecate it and publish the next patch.
4. Unpublish only what must not stay public, such as a secret shipped by mistake, and change the secret first. npm allows it within 72 hours if nothing depends on the version; after that, only with fewer than 300 downloads in the last week, nothing depending on it, and one owner. A version number can never be used again. `create-plainnib` depends on plainnib at the same version, so unpublish `create-plainnib`'s version first.
