import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { buildSite, type SiteBuild } from '../src/build.ts';
import { loadConfig } from '../src/config.ts';
import { gitBranch, gitFolder } from '../src/content/git.ts';

let scratch: string;
before(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'plainnib-github-'));
});
after(() => rm(scratch, { recursive: true, force: true }));

/** Runs git with a fixed identity and no hooks, so the machine's own settings don't matter. */
function git(cwd: string, args: string[]): Promise<string> {
  const settings = ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null'];
  return new Promise((done, fail) => {
    execFile('git', [...settings, ...args], { cwd }, (error, stdout) => (error ? fail(error) : done(stdout)));
  });
}

const PETS_API = `openapi: 3.1.0
info: { title: Pets API, version: '1' }
paths:
  /pets:
    get:
      operationId: listPets
      tags: [pets]
      responses: { '200': { description: OK } }
`;

/** Writes these files into `dir`, making folders as needed. */
async function writeFiles(dir: string, files: Record<string, string>): Promise<string> {
  for (const [path, data] of Object.entries(files)) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), data);
  }
  return dir;
}

/** Writes a content folder with these settings, outside any git repository. */
async function writeContent(settings: object, files: Record<string, string> = {}): Promise<string> {
  const dir = await mkdtemp(join(scratch, 'site-'));
  return writeFiles(dir, { 'plainnib.json': JSON.stringify(settings), 'index.md': '---\nlayout: home\n---\n# Home\n', ...files });
}

const configOf = async (github: unknown) => loadConfig(await writeContent({ github }));

const text = (site: SiteBuild, path: string) => {
  const data = site.files.get(path)?.data;
  assert.ok(data !== undefined, `the build has ${path}`);
  return String(data);
};
const editLink = (site: SiteBuild, path: string) => /<a class="edit-link" href="([^"]*)">/.exec(text(site, path))?.[1];

test('the string form of "github" is still only the header link', async () => {
  assert.deepEqual((await configOf('https://github.com/acme/widgets')).github, {
    href: 'https://github.com/acme/widgets',
    edit: false,
    stars: false,
  });
  assert.equal((await configOf('')).github, undefined);
  const site = await buildSite(await writeContent({ github: 'https://github.com/acme/widgets' }, { 'guide.md': '# Guide\n' }));
  const page = text(site, 'guide/index.html');
  assert.match(page, /<a class="icon-btn github-link" href="https:\/\/github\.com\/acme\/widgets">GitHub<\/a>/);
  assert.match(page, /<ul class="sidebar-extra"><li><a href="https:\/\/github\.com\/acme\/widgets">GitHub<\/a><\/li><\/ul>/);
  assert.doesNotMatch(page, /data-github-stars|class="edit-link"|class="page-meta"/);
});

test('the object form names the repository, with a branch, a folder, edit links and stars', async () => {
  assert.deepEqual((await configOf({ repo: 'acme/widgets' })).github, {
    href: 'https://github.com/acme/widgets',
    repo: 'acme/widgets',
    edit: false,
    stars: false,
  });
  assert.deepEqual((await configOf({ repo: 'acme/my.widgets_2', branch: ' release/2.0 ', folder: './site\\docs/', edit: true, stars: true })).github, {
    href: 'https://github.com/acme/my.widgets_2',
    repo: 'acme/my.widgets_2',
    branch: 'release/2.0',
    folder: 'site/docs',
    edit: true,
    stars: true,
  });
  for (const folder of ['', '.', '/', './']) assert.equal((await configOf({ repo: 'acme/widgets', folder })).github?.folder, '', folder);

  const refused: [unknown, RegExp][] = [
    [42, /"github" must be the repository's address, or an object such as \{"repo": "owner\/name", "edit": true\}/],
    [{}, /"github\.repo" must be the repository's owner and name, such as "thepixelme\/plainnib"\./],
    [{ repo: 'acme' }, /"github\.repo" must be the repository's owner and name, such as "thepixelme\/plainnib", not "acme"/],
    [{ repo: 'https://github.com/acme/widgets' }, /not "https:\/\/github\.com\/acme\/widgets"/],
    [{ repo: 'acme/widgets/tree' }, /"github\.repo" must be/],
    [{ repo: '-acme/widgets' }, /"github\.repo" must be/],
    [{ repo: 'acme/..' }, /"github\.repo" must be/],
    [{ repo: 'acme/wid gets' }, /"github\.repo" must be/],
    [{ repo: 'acme/widgets', edits: true }, /"github" has "edits", which isn't one of its settings: "repo", "branch", "folder", "edit", "stars"/],
    [{ repo: 'acme/widgets', edit: 'yes' }, /"github\.edit" must be true or false/],
    [{ repo: 'acme/widgets', stars: 1 }, /"github\.stars" must be true or false/],
    [{ repo: 'acme/widgets', branch: ' ' }, /"github\.branch" must be the name of a branch, such as "main"/],
    [{ repo: 'acme/widgets', folder: '../docs' }, /"github\.folder" must be the content folder's path in the repository, such as "docs-site", or "" for its top, not "\.\.\/docs"/],
    [{ repo: 'acme/widgets', folder: 7 }, /"github\.folder" must be the content folder's path in the repository/],
  ];
  for (const [github, message] of refused) {
    await assert.rejects(configOf(github), message, JSON.stringify(github));
  }

  const site = await buildSite(await writeContent({ github: { repo: 'acme/widgets' } }, { 'guide.md': '# Guide\n' }));
  assert.match(text(site, 'guide/index.html'), /<a class="icon-btn github-link" href="https:\/\/github\.com\/acme\/widgets">GitHub<\/a>/);
  assert.equal(editLink(site, 'guide/index.html'), undefined, 'no edit links without "edit"');
  assert.deepEqual(site.warnings, []);
});

test('edit links open each file in GitHub\'s editor, with every part of the address encoded', async () => {
  const github = { repo: 'acme/widgets', branch: 'release/2.0#1', folder: 'site docs', edit: true };
  const site = await buildSite(
    await writeContent(
      { github, openapi: [{ file: 'api/pets.yaml', folder: 'reference/api' }] },
      { 'guides/my page.md': '# My page\n', 'guides/ünï?.md': '# Odd\n', 'api/pets.yaml': PETS_API },
    ),
  );
  assert.deepEqual(site.warnings, []);
  const start = 'https://github.com/acme/widgets/edit/release/2.0%231/site%20docs/';
  assert.equal(editLink(site, 'guides/my page/index.html'), `${start}guides/my%20page.md`);
  assert.equal(editLink(site, 'guides/ünï?/index.html'), `${start}guides/%C3%BCn%C3%AF%3F.md`);
  assert.match(
    text(site, 'guides/my page/index.html'),
    /<div class="page-meta"><a class="edit-link" href="[^"]+"><svg [^>]*>[^]*?<\/svg><span>Edit this page on GitHub<\/span><\/a><\/div>\n<\/article>/,
  );
  // Pages made from an OpenAPI file link to that file.
  assert.equal(editLink(site, 'reference/api/index.html'), `${start}api/pets.yaml`);
  assert.equal(editLink(site, 'reference/api/pets/index.html'), `${start}api/pets.yaml`);
  assert.equal(editLink(site, 'index.html'), undefined, 'a home page has none');
  assert.equal(editLink(site, '404.html'), undefined);

  // With the content folder at the repository's top, the address has no folder.
  const top = await buildSite(await writeContent({ github: { ...github, branch: 'main', folder: '' } }, { 'guide.md': '# Guide\n' }));
  assert.equal(editLink(top, 'guide/index.html'), 'https://github.com/acme/widgets/edit/main/guide.md');
});

test('the stars attribute is on the GitHub links only with "stars"', async () => {
  const site = await buildSite(await writeContent({ github: { repo: 'acme/widgets', stars: true } }, { 'guide.md': '# Guide\n' }));
  const page = text(site, 'guide/index.html');
  assert.match(page, /<a class="icon-btn github-link" href="https:\/\/github\.com\/acme\/widgets" data-github-stars="acme\/widgets">GitHub<\/a>/);
  assert.match(page, /<li><a href="https:\/\/github\.com\/acme\/widgets" data-github-stars="acme\/widgets">GitHub<\/a><\/li>/);
  assert.match(text(site, 'index.html'), /data-github-stars="acme\/widgets"/);
  assert.equal(editLink(site, 'guide/index.html'), undefined);

  for (const github of [{ repo: 'acme/widgets' }, { repo: 'acme/widgets', stars: false, edit: true, folder: '' }]) {
    const other = await buildSite(await writeContent({ github }, { 'guide.md': '# Guide\n' }));
    assert.doesNotMatch(text(other, 'guide/index.html'), /data-github-stars/, JSON.stringify(github));
  }
});

test('the branch and folder default to what git says, or main', async () => {
  const repo = await mkdtemp(join(scratch, 'repo-'));
  const content = join(repo, 'site docs');
  await git(repo, ['init', '-q']);
  await git(repo, ['checkout', '-q', '-b', 'trunk']);
  await writeFiles(content, {
    'plainnib.json': JSON.stringify({ github: { repo: 'acme/widgets', edit: true } }),
    'guide.md': '# Guide\n',
  });
  // Before the first commit, git knows no branch.
  assert.equal(await gitBranch(content), 'main');
  await git(repo, ['add', '.']);
  await git(repo, ['commit', '-q', '-m', 'one']);
  assert.equal(await gitBranch(content), 'trunk');
  assert.equal(await gitFolder(content), 'site docs');
  assert.equal(await gitFolder(repo), '');

  const built = await buildSite(content);
  assert.deepEqual(built.warnings, []);
  assert.equal(editLink(built, 'guide/index.html'), 'https://github.com/acme/widgets/edit/trunk/site%20docs/guide.md');

  // With no branch checked out, it is main; what the settings say wins over git.
  await git(repo, ['checkout', '-q', '--detach']);
  assert.equal(await gitBranch(content), 'main');
  assert.equal(editLink(await buildSite(content), 'guide/index.html'), 'https://github.com/acme/widgets/edit/main/site%20docs/guide.md');
  await writeFile(join(content, 'plainnib.json'), JSON.stringify({ github: { repo: 'acme/widgets', edit: true, branch: 'dev', folder: 'docs' } }));
  assert.equal(editLink(await buildSite(content), 'guide/index.html'), 'https://github.com/acme/widgets/edit/dev/docs/guide.md');
});

test('outside a repository, edit links need "folder", and the build says so', async () => {
  const outside = await writeContent({ github: { repo: 'acme/widgets', edit: true } }, { 'guide.md': '# Guide\n' });
  assert.equal(await gitBranch(outside), 'main');
  assert.equal(await gitFolder(outside), undefined);
  const site = await buildSite(outside);
  assert.equal(editLink(site, 'guide/index.html'), undefined);
  assert.equal(site.warnings.length, 1);
  assert.match(site.warnings[0] ?? '', /"edit" in "github" needs to know where the content folder is in the repository[^]*Set "folder" in "github", such as "docs-site"/);

  const named = await buildSite(await writeContent({ github: { repo: 'acme/widgets', edit: true, folder: 'docs' } }, { 'guide.md': '# Guide\n' }));
  assert.deepEqual(named.warnings, []);
  assert.equal(editLink(named, 'guide/index.html'), 'https://github.com/acme/widgets/edit/main/docs/guide.md');
});
