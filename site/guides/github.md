---
title: GitHub and page history
description: A GitHub link with its star count, an edit link on each page, and each page's history from git.
---

## The GitHub link

```json
{ "github": "https://github.com/example/my-project" }
```

An address adds a GitHub link to the header. For more, name the repository instead:

```json
{
  "github": {
    "repo": "example/my-project",
    "edit": true,
    "stars": true
  }
}
```

| Key | Default | What it does |
|---|---|---|
| `repo` | none, required | The repository's owner and name. The header links to it |
| `edit` | `false` | Ends each page with a link to edit it on GitHub |
| `stars` | `false` | Shows the repository's star count beside the GitHub link |
| `branch` | the branch checked out | The branch the edit links open, and the [Python pages'](python.md#links-to-the-source) links to the source |
| `folder` | the content folder's place in the repository | The content folder's path in the repository, such as `docs-site`, or `""` for its top |

Any other key stops the build.

## Edit links

With `"edit": true`, each page ends with "Edit this page on GitHub", which opens its file in GitHub's editor, such as `https://github.com/example/my-project/edit/main/docs/guides/setup.md`. Landing pages (`layout: home`) and the 404 page have none. An [API reference page](api-reference.md) links to its OpenAPI file. A [Python page](python.md) links to its module's source file, and has none when the site doesn't link to the source.

plainnib asks git for the rest when the site is built:

- `branch` is the branch checked out, or `main` when git can't tell, such as on a detached HEAD or before the first commit. Set it when your default branch has another name. [Python pages](python.md#links-to-the-source) link to their source on it too; without it, those links open the repository's default branch.
- `folder` is where the content folder sits in the repository. When the site is built outside a repository, set it yourself; without it, pages get no edit links, and the build warns.

## Star count

With `"stars": true`, the reader's browser asks GitHub for the repository's star count and shows it beside the GitHub links, shortened, such as 1.2k. The count is kept in the browser for a day, so each reader asks GitHub at most once a day, and the request sends no referrer. If GitHub doesn't answer, or JavaScript is off, the link shows without a count.

It is off by default, since it has your readers' browsers contact GitHub.

## Page history

```json
{ "pageHistory": true }
```

With `"pageHistory": true`, each page ends with a "History" section, closed until the reader opens it. It is read from git when the site is built, and shows:

- everyone who changed the page, most recent first, such as "Changed by Ann, Bo and Cy.";
- its last 10 changes, each with its date, the first line of its commit message, and its author.

With `github` written as an object, each change links to its commit on GitHub.

- The history follows the file when it is renamed.
- Names come from git, through the repository's `.mailmap` when it has one. Anything shaped like an email address is taken out of names and first lines, and the rest of each commit message is never read.
- A commit whose message has an empty first line shows its short hash instead.
- Landing pages have no history. An API reference page shows its OpenAPI file's history.
- The history is only in the HTML page. The Markdown copies, search, the llms files and `/_plainnib/pages.json` leave it out.

Like the [`lastUpdated` dates](../reference/settings.md#dates-from-git), it needs the repository's history:

- Without git, or outside a repository, the build warns and leaves it out.
- In a shallow clone, which holds only the latest commits, the history would be cut short, so the build warns. In GitHub Actions, set `fetch-depth: 0` on `actions/checkout`, as in [GitHub Pages](../deploy/github-pages.md).
- In a repository with no commits yet, there is nothing to show, and no warning.
