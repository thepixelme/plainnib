import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { buildSite, type PagesFile } from '../src/build.ts';
import { formatDay } from '../src/content/git.ts';

let scratch: string;
let repo: string;

/** Runs git with a fixed identity and no hooks, so the machine's own settings don't matter. */
function git(cwd: string, args: string[], date?: string): Promise<string> {
  const env = { ...process.env, ...(date ? { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } : {}) };
  const settings = ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null'];
  return new Promise((done, fail) => {
    execFile('git', [...settings, ...args], { cwd, env }, (error, stdout) => (error ? fail(error) : done(stdout)));
  });
}

before(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'plainnib-git-'));
  repo = join(scratch, 'repo');
  await mkdir(join(repo, 'docs', 'guides'), { recursive: true });
  await git(repo, ['init', '-q']);
  await writeFile(join(repo, 'docs', 'plainnib.json'), '{ "lastUpdated": true, "url": "https://example.com/" }');
  await writeFile(join(repo, 'docs', 'index.md'), '# Home\n');
  await writeFile(join(repo, 'docs', 'guides', 'setup.md'), '# Setup\n');
  await git(repo, ['add', '.']);
  // Late in the evening in New York is already the next day in UTC.
  await git(repo, ['commit', '-q', '-m', 'one'], '2026-12-01T23:30:00-05:00');
  await writeFile(join(repo, 'docs', 'index.md'), '# Home\n\nChanged.\n');
  await git(repo, ['commit', '-q', '-am', 'two'], '2026-12-08T12:00:00Z');
  await writeFile(join(repo, 'docs', 'new.md'), '# New\n');
});
after(() => rm(scratch, { recursive: true, force: true }));

test('"lastUpdated" shows the day each page was last committed, in UTC', async () => {
  const build = await buildSite(join(repo, 'docs'));
  assert.deepEqual(build.warnings, []);
  const html = (path: string) => String(build.files.get(path)?.data);
  assert.match(html('index.html'), /<p class="last-updated">Last updated <time datetime="2026-12-08">8 December 2026<\/time><\/p>/);
  assert.match(html('guides/setup/index.html'), /<time datetime="2026-12-02">2 December 2026<\/time>/);
  assert.doesNotMatch(html('new/index.html'), /last-updated/, 'a page not committed yet has no date');
  const pages = JSON.parse(html('_plainnib/pages.json')) as PagesFile;
  assert.deepEqual(
    pages.pages.map((page) => [page.path, page.lastUpdated]),
    [
      ['', '2026-12-08'],
      ['guides/setup', '2026-12-02'],
      ['new', undefined],
    ],
  );
});

test('dates are off unless asked for', async () => {
  const dir = await mkdtemp(join(scratch, 'plain-'));
  await writeFile(join(dir, 'index.md'), '# Home\n');
  const build = await buildSite(dir);
  assert.doesNotMatch(String(build.files.get('index.html')?.data), /last-updated/);
});

test('outside a repository, or in a shallow clone, the build warns and carries on', async () => {
  const outside = await mkdtemp(join(scratch, 'outside-'));
  await writeFile(join(outside, 'plainnib.json'), '{ "lastUpdated": true }');
  await writeFile(join(outside, 'index.md'), '# Home\n');
  const plain = await buildSite(outside);
  assert.match(plain.warnings.join('\n'), /"lastUpdated" needs the content folder to be in a git repository/);
  assert.equal(plain.pages.length, 1);

  const shallow = join(scratch, 'shallow');
  await git(scratch, ['clone', '-q', '--depth', '1', `file://${repo}`, shallow]);
  const build = await buildSite(join(shallow, 'docs'));
  assert.match(build.warnings.join('\n'), /shallow clone[^]*fetch-depth: 0/);
});

test('days are written out in words', () => {
  assert.equal(formatDay('2026-12-08'), '8 December 2026');
  assert.equal(formatDay('2027-01-31'), '31 January 2027');
});
