import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { buildSite, writeSite, type PagesFile, type SiteBuild } from '../src/build.ts';
import { cleanText, gitDates, gitHistory, HISTORY_LENGTH } from '../src/content/git.ts';

/** Someone who commits: the name and email git is given, before `.mailmap`. */
interface Person {
  name: string;
  email: string;
}

const ANN: Person = { name: 'Ann Lee', email: 'ann.lee@example.com' };
// `.mailmap` turns "bobby" into "Robert Brown".
const BOB: Person = { name: 'bobby', email: 'bob@example.org' };
const CAROL: Person = { name: 'Carol Diaz', email: 'carol@example.net' };
// Someone whose name in git is an email address.
const FRANK: Person = { name: 'frank@example.com', email: 'frank@example.com' };

/** In a trailer straight under a message's first line. */
const SECRET = 'secret.person@example.com';
/** Every email address the repository holds, in commits, messages and `.mailmap`. None may reach the site. */
const EMAILS = [
  ...[ANN.email, BOB.email, CAROL.email, FRANK.email, SECRET],
  ...['dave@example.com', 'erin@example.com', 'grace@example.com', 'ann@example.com', 'bob@localhost', 'ops@intranet', 'root@10.0.0.1'],
];

let scratch: string;
let repo: string;
let docs: string;

/** Runs git with no hooks or signing, so the machine's own settings don't matter; `who` commits on `day`. */
function git(cwd: string, args: string[], who?: Person, day?: number): Promise<string> {
  const date = day === undefined ? undefined : new Date(Date.UTC(2026, 0, day, 12)).toISOString();
  const env = { ...process.env, ...(date ? { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } : {}) };
  const identity = who ? ['-c', `user.name=${who.name}`, '-c', `user.email=${who.email}`] : [];
  const settings = ['-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...identity];
  return new Promise((done, fail) => {
    execFile('git', [...settings, ...args], { cwd, env }, (error, stdout) => (error ? fail(error) : done(stdout)));
  });
}

/** Writes a file in the content folder, making folders as needed. */
async function put(path: string, data: string): Promise<void> {
  await mkdir(dirname(join(docs, path)), { recursive: true });
  await writeFile(join(docs, path), data);
}

/** Commits everything in the content folder as `who`, on `day` of January 2026. */
async function commit(who: Person, day: number, message: string): Promise<void> {
  await git(repo, ['add', '-A'], who);
  await git(repo, ['commit', '-q', '-m', message], who, day);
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

before(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'plainnib-history-'));
  repo = join(scratch, 'repo');
  docs = join(repo, 'docs');
  await mkdir(docs, { recursive: true });
  await git(repo, ['init', '-q', '-b', 'main']);
  // The repository's own identity, for commits that name no one.
  await git(repo, ['config', 'user.name', ANN.name]);
  await git(repo, ['config', 'user.email', ANN.email]);
  await writeFile(join(repo, '.mailmap'), `Robert Brown <${BOB.email}>\n`);
  await put('index.md', '---\nlayout: home\n---\n# Home\n');
  await put('guide.md', '# Guide\n');
  await commit(CAROL, 1, 'Start the docs');
  // Eleven more changes to the guide, so it has twelve: Bob on even days, Ann on odd ones.
  for (let day = 2; day <= 12; day++) {
    await put('guide.md', `# Guide\n\nVersion ${day}.\n`);
    await commit(day % 2 === 0 ? BOB : ANN, day, `Guide change ${day}`);
  }
  // A page renamed in a commit of its own, then changed again.
  const long = '# Page\n\nEnough words that git sees the file is the same after it moves.\n\nMore words.\n';
  await put('old-name.md', long);
  await commit(ANN, 13, 'Add the old page');
  await put('old-name.md', `${long}\nA line.\n`);
  await commit(BOB, 14, 'Edit the old page');
  await git(repo, ['mv', 'docs/old-name.md', 'docs/new-name.md']);
  await commit(ANN, 15, 'Rename the page');
  await put('new-name.md', `${long}\nA line.\nAnother line.\n`);
  await commit(CAROL, 16, 'Edit the renamed page');
  // A page whose last change is its move.
  await put('before.md', long.replace('# Page', '# Moved'));
  await commit(ANN, 17, 'Add a page to move');
  await git(repo, ['mv', 'docs/before.md', 'docs/moved.md']);
  await commit(ANN, 18, 'Move a page');
  // A new page at the old name has only its own history.
  await put('old-name.md', '# Old name again\n');
  await commit(ANN, 19, 'Reuse the old name');
  // Email addresses and HTML in a message, and a name that is an email address.
  await put('notes.md', '# Notes\n');
  await commit(
    ANN,
    20,
    'Thanks <dave@example.com> for <script>alert(1)</script> & more\n\nCo-authored-by: Erin Fox <erin@example.com>\nSigned-off-by: Ann <ann@example.com>',
  );
  await put('notes.md', '# Notes\n\nTidied.\n');
  await commit(FRANK, 21, 'grace@example.com');
  // Trailers straight under the first line, with no blank line: git's own subject joins them to it.
  await put('team.md', '# Team\n');
  await commit(ANN, 21, `Add the team page\nCo-authored-by: Secret Person <${SECRET}>\nReviewed-by: Bob <bob@localhost>`);
  // Addresses without a dot and two letters after the @.
  await put('team.md', '# Team\n\nAsk for access.\n');
  await commit(BOB, 21, 'Mail ops@intranet or root@10.0.0.1 or <bob@localhost> for access, as @ann says');
  // A page made from an OpenAPI file.
  await put('api/pets.yaml', PETS_API);
  await commit(ANN, 22, 'Add the API');
  await put('api/pets.yaml', PETS_API.replace("description: OK", "description: The pets"));
  await commit(BOB, 23, 'Describe the pets');
  // A page moved to the name an older, deleted page had.
  await put('faq.md', '# Old FAQ\n');
  await commit(CAROL, 24, 'Add an old FAQ');
  await rm(join(docs, 'faq.md'));
  await commit(CAROL, 25, 'Remove the old FAQ');
  await put('questions.md', long.replace('# Page', '# Questions'));
  await commit(ANN, 26, 'Add questions');
  await git(repo, ['mv', 'docs/questions.md', 'docs/faq.md']);
  await commit(ANN, 27, 'Rename the questions');
  // A merge, which names no files, as the newest commit.
  await git(repo, ['checkout', '-q', '-b', 'side']);
  await put('side.md', '# Side\n');
  await commit(BOB, 28, 'Add a side page');
  await git(repo, ['checkout', '-q', 'main']);
  await put('extra.md', '# Extra\n');
  await commit(ANN, 29, 'Add an extra page');
  await git(repo, ['merge', '-q', '--no-ff', '-m', 'Merge the side page', 'side'], ANN, 30);
});
after(() => rm(scratch, { recursive: true, force: true }));

/** Builds the content folder with these settings. */
async function build(settings: object): Promise<SiteBuild> {
  await writeFile(join(docs, 'plainnib.json'), JSON.stringify({ url: 'https://example.com/', ...settings }));
  return buildSite(docs);
}

const text = (site: SiteBuild, path: string) => {
  const data = site.files.get(path)?.data;
  assert.ok(data !== undefined, `the build has ${path}`);
  return String(data);
};
const historyOf = (site: SiteBuild, path: string) => /<details class="page-history">[^]*?<\/details>/.exec(text(site, path))?.[0];

interface Shown {
  day: string;
  subject: string;
  author?: string;
  href?: string;
}

/** The changes a page's history lists, as shown. */
function changesOf(site: SiteBuild, path: string): Shown[] {
  const html = historyOf(site, path) ?? '';
  const item = /<li><time datetime="([^"]+)">[^<]+<\/time> <(?:a|span) class="history-subject"(?: href="([^"]*)")?>([^<]*)<\/(?:a|span)>(?: <span class="history-author">by ([^<]*)<\/span>)?<\/li>/g;
  return [...html.matchAll(item)].map(([, day = '', href, subject = '', author]) => ({
    day,
    subject,
    ...(author === undefined ? {} : { author }),
    ...(href === undefined ? {} : { href }),
  }));
}
const peopleOf = (site: SiteBuild, path: string) => /<p class="history-people">Changed by ([^<]*)\.<\/p>/.exec(historyOf(site, path) ?? '')?.[1];
const day = (n: number) => `2026-01-${String(n).padStart(2, '0')}`;
const hashOf = async (path: string, skip = 0) => (await git(repo, ['log', `--skip=${skip}`, '-1', '--format=%H', '--', path])).trim();

test('a page lists the people who changed it and its last 10 changes, newest first', async () => {
  const site = await build({ pageHistory: true });
  assert.deepEqual(site.warnings, []);
  assert.equal(HISTORY_LENGTH, 10);
  const changes = changesOf(site, 'guide/index.html');
  assert.equal(changes.length, 10, 'twelve changes, ten shown');
  assert.deepEqual(changes[0], { day: day(12), subject: 'Guide change 12', author: 'Robert Brown' });
  assert.deepEqual(changes[1], { day: day(11), subject: 'Guide change 11', author: 'Ann Lee' });
  assert.deepEqual(changes.at(-1), { day: day(3), subject: 'Guide change 3', author: 'Ann Lee' });
  // Everyone who changed it, the most recent first, even those whose changes are too old to list.
  assert.equal(peopleOf(site, 'guide/index.html'), 'Robert Brown, Ann Lee and Carol Diaz');
  const html = text(site, 'guide/index.html');
  assert.match(html, /<details class="page-history"><summary>History<\/summary>/, 'closed until opened');
  assert.match(html, /<\/div>\n<details class="page-history">[^]*?<\/details>\n<\/article>/, 'under the page');
  assert.match(html, /<time datetime="2026-01-12">12 January 2026<\/time>/);
  // `.mailmap` names the author; git's own name for him never shows.
  assert.doesNotMatch(html, /bobby/);
});

test('a renamed page keeps the history from before its move', async () => {
  const site = await build({ pageHistory: true });
  assert.deepEqual(changesOf(site, 'new-name/index.html'), [
    { day: day(16), subject: 'Edit the renamed page', author: 'Carol Diaz' },
    { day: day(15), subject: 'Rename the page', author: 'Ann Lee' },
    { day: day(14), subject: 'Edit the old page', author: 'Robert Brown' },
    { day: day(13), subject: 'Add the old page', author: 'Ann Lee' },
  ]);
  assert.equal(peopleOf(site, 'new-name/index.html'), 'Carol Diaz, Ann Lee and Robert Brown');
  assert.deepEqual(changesOf(site, 'moved/index.html'), [
    { day: day(18), subject: 'Move a page', author: 'Ann Lee' },
    { day: day(17), subject: 'Add a page to move', author: 'Ann Lee' },
  ]);
  // The new page at the old name doesn't take the moved page's history.
  assert.deepEqual(changesOf(site, 'old-name/index.html'), [{ day: day(19), subject: 'Reuse the old name', author: 'Ann Lee' }]);
  assert.equal(peopleOf(site, 'old-name/index.html'), 'Ann Lee');
  // A page moved to the name of an older, deleted page doesn't take that page's history.
  assert.deepEqual(changesOf(site, 'faq/index.html'), [
    { day: day(27), subject: 'Rename the questions', author: 'Ann Lee' },
    { day: day(26), subject: 'Add questions', author: 'Ann Lee' },
  ]);
  assert.equal(peopleOf(site, 'faq/index.html'), 'Ann Lee');
  // A merge names no files, and the pages from its branches still get their history.
  assert.deepEqual(changesOf(site, 'side/index.html'), [{ day: day(28), subject: 'Add a side page', author: 'Robert Brown' }]);
  assert.deepEqual(changesOf(site, 'extra/index.html'), [{ day: day(29), subject: 'Add an extra page', author: 'Ann Lee' }]);
});

test('email addresses are taken out and the rest is shown as text', async () => {
  const site = await build({ pageHistory: true });
  const changes = changesOf(site, 'notes/index.html');
  // A first line that was only an email address, by someone whose name was one: the short hash, and no name.
  assert.deepEqual(changes[0], { day: day(21), subject: (await hashOf('docs/notes.md')).slice(0, 7) });
  assert.deepEqual(changes[1], {
    day: day(20),
    subject: 'Thanks for &lt;script&gt;alert(1)&lt;/script&gt; &amp; more',
    author: 'Ann Lee',
  });
  assert.equal(changes.length, 2);
  assert.equal(peopleOf(site, 'notes/index.html'), 'Ann Lee');
  // The rest of the message is never shown.
  assert.doesNotMatch(text(site, 'notes/index.html'), /Erin|Co-authored-by|Signed-off-by|alert\(1\)<\/script>/);
});

test('only the first line of a message is shown, even with trailers straight under it, and no address of any shape', async () => {
  const site = await build({ pageHistory: true });
  assert.deepEqual(changesOf(site, 'team/index.html'), [
    { day: day(21), subject: 'Mail or or for access, as @ann says', author: 'Robert Brown' },
    { day: day(21), subject: 'Add the team page', author: 'Ann Lee' },
  ]);
  assert.doesNotMatch(text(site, 'team/index.html'), /Secret|Person|Co-authored-by|Reviewed-by|localhost|intranet|10\.0\.0\.1/);
  // Nothing past the first line is kept.
  const history = (await gitHistory(docs, false)).history.get('team.md');
  assert.deepEqual(history?.changes.map((change) => change.subject), ['Mail or or for access, as @ann says', 'Add the team page']);
  assert.doesNotMatch(JSON.stringify(history), /Secret|Reviewed|localhost/);
});

test('no email address reaches any file the build writes', async () => {
  const site = await build({ pageHistory: true, lastUpdated: true, github: { repo: 'acme/widgets', edit: true } });
  const out = join(scratch, 'out');
  await writeSite(site, out);
  const files = (await readdir(out, { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile());
  assert.ok(files.length > 20);
  for (const file of files) {
    const data = await readFile(join(file.parentPath, file.name), 'utf8');
    for (const email of EMAILS) assert.ok(!data.includes(email), `${file.name} holds ${email}`);
    assert.doesNotMatch(data, /@example\.(?:com|org|net)/, file.name);
  }
});

test('changes link to their commits on GitHub only when "github" names the repository', async () => {
  const linked = await build({ pageHistory: true, github: { repo: 'acme/widgets' } });
  const changes = changesOf(linked, 'new-name/index.html');
  assert.equal(changes[0]?.href, `https://github.com/acme/widgets/commit/${await hashOf('docs/new-name.md')}`);
  assert.equal(changes[1]?.href, `https://github.com/acme/widgets/commit/${await hashOf('docs/new-name.md', 1)}`);
  assert.ok(changes.every((change) => /^https:\/\/github\.com\/acme\/widgets\/commit\/[\da-f]{40}$/.test(change.href ?? '')));

  for (const github of [undefined, 'https://github.com/acme/widgets']) {
    const plain = await build({ pageHistory: true, ...(github ? { github } : {}) });
    const html = historyOf(plain, 'new-name/index.html') ?? '';
    assert.match(html, /<span class="history-subject">Edit the renamed page<\/span>/);
    assert.doesNotMatch(html, /<a |\/commit\//);
  }
});

test('a page made from an OpenAPI file shows that file\'s history, and a home page shows none', async () => {
  const site = await build({ pageHistory: true, openapi: [{ file: 'api/pets.yaml', folder: 'reference/api' }] });
  assert.deepEqual(site.warnings, []);
  const expected = [
    { day: day(23), subject: 'Describe the pets', author: 'Robert Brown' },
    { day: day(22), subject: 'Add the API', author: 'Ann Lee' },
  ];
  assert.deepEqual(changesOf(site, 'reference/api/index.html'), expected);
  assert.deepEqual(changesOf(site, 'reference/api/pets/index.html'), expected);
  assert.equal(historyOf(site, 'index.html'), undefined, 'a home page has none');
  assert.equal(historyOf(site, '404.html'), undefined);
});

test('history stays out of the Markdown copies, search, the llms files and pages.json', async () => {
  const site = await build({ pageHistory: true, lastUpdated: true });
  assert.match(text(site, 'guide/index.html'), /Guide change 12/);
  for (const [path, file] of site.files) {
    if (path.endsWith('.html') || file.data === undefined) continue;
    const data = String(file.data);
    for (const shown of ['Guide change', 'Robert Brown', 'Carol Diaz', 'Rename the page', 'page-history']) {
      assert.ok(!data.includes(shown), `${path} holds "${shown}"`);
    }
  }
  assert.ok(site.files.has('guide.md') && site.files.has('llms-full.txt') && site.files.has('_plainnib/search.json'));
  const pages = JSON.parse(text(site, '_plainnib/pages.json')) as PagesFile;
  assert.ok(pages.pages.every((page) => Object.keys(page).every((key) => key !== 'history')));
});

test('"Last updated" dates are the same with history on and off, where a move counts as a change', async () => {
  const lastUpdated = (site: SiteBuild) => ({
    pages: (JSON.parse(text(site, '_plainnib/pages.json')) as PagesFile).pages.map((page) => [page.path, page.lastUpdated]),
    shown: [...site.files]
      .filter(([path]) => path.endsWith('.html'))
      .map(([path, file]) => [path, /<p class="last-updated">[^]*?<\/p>/.exec(String(file.data))?.[0]]),
  });
  const openapi = [{ file: 'api/pets.yaml', folder: 'reference/api' }];
  const without = await build({ lastUpdated: true, openapi });
  const withHistory = await build({ lastUpdated: true, pageHistory: true, openapi });
  assert.deepEqual(lastUpdated(withHistory), lastUpdated(without));
  const dates = new Map(lastUpdated(without).pages);
  assert.equal(dates.get('moved'), day(18), 'the move is its last change');
  assert.equal(dates.get('new-name'), day(16));
  assert.equal(dates.get('old-name'), day(19));
  assert.equal(dates.get('guide'), day(12));
  assert.equal(dates.get('faq'), day(27));
  assert.equal(dates.get('reference/api/pets'), undefined, 'a made page has no date');
  // Every path gets the same day from both logs, old names included.
  const [plain, followed] = await Promise.all([gitDates(docs), gitHistory(docs, true)]);
  assert.deepEqual(followed.dates, plain.dates);
  assert.equal(followed.dates.get('before.md'), day(18));

  // History works without dates.
  const historyOnly = await build({ pageHistory: true });
  assert.ok(lastUpdated(historyOnly).pages.every(([, date]) => date === undefined));
  assert.ok(lastUpdated(historyOnly).shown.every(([, shown]) => shown === undefined));
  assert.equal(changesOf(historyOnly, 'guide/index.html').length, 10);
});

test('history is off unless asked for', async () => {
  for (const settings of [{}, { lastUpdated: true }, { pageHistory: false, github: { repo: 'acme/widgets', edit: true } }]) {
    const site = await build(settings);
    for (const [path, file] of site.files) {
      if (path.endsWith('.html')) assert.doesNotMatch(String(file.data), /page-history|Guide change/, path);
    }
  }
  await assert.rejects(build({ pageHistory: 'yes' }), /"pageHistory" must be true or false/);
});

test('outside a repository, or in a shallow clone, the build warns and carries on', async () => {
  const outside = await mkdtemp(join(scratch, 'outside-'));
  await writeFile(join(outside, 'plainnib.json'), '{ "pageHistory": true }');
  await writeFile(join(outside, 'index.md'), '# Home\n');
  assert.deepEqual((await buildSite(outside)).warnings, [
    '"pageHistory" needs the content folder to be in a git repository, with git installed, so pages have no history.',
  ]);
  await writeFile(join(outside, 'plainnib.json'), '{ "pageHistory": true, "lastUpdated": true }');
  assert.match((await buildSite(outside)).warnings.join('\n'), /^"lastUpdated" and "pageHistory" need the content folder to be in a git repository/);

  const shallow = join(scratch, 'shallow');
  await git(scratch, ['clone', '-q', '--depth', '1', `file://${repo}`, shallow]);
  await writeFile(join(shallow, 'docs', 'plainnib.json'), '{ "pageHistory": true }');
  const site = await buildSite(join(shallow, 'docs'));
  assert.match(site.warnings.join('\n'), /shallow clone[^]*page history can be cut short[^]*fetch-depth: 0/);
  assert.doesNotMatch(site.warnings.join('\n'), /Last updated/);
  await writeFile(join(shallow, 'docs', 'plainnib.json'), '{ "pageHistory": true, "lastUpdated": true }');
  assert.match((await buildSite(join(shallow, 'docs'))).warnings.join('\n'), /shallow clone[^]*"Last updated" dates can be wrong and page history cut short[^]*fetch-depth: 0/);
  // With history off, the message is as before.
  await writeFile(join(shallow, 'docs', 'plainnib.json'), '{ "lastUpdated": true }');
  assert.deepEqual((await buildSite(join(shallow, 'docs'))).warnings, [
    'this is a shallow clone, with only part of the git history, so "Last updated" dates can be wrong. In GitHub Actions, set fetch-depth: 0 on actions/checkout.',
  ]);
});

test('a repository with no commits yet gives no dates or history, and no warning', async () => {
  const fresh = await mkdtemp(join(scratch, 'fresh-'));
  await git(fresh, ['init', '-q']);
  await writeFile(join(fresh, 'index.md'), '# Home\n');
  for (const settings of ['{ "lastUpdated": true }', '{ "pageHistory": true }', '{ "pageHistory": true, "lastUpdated": true }']) {
    await writeFile(join(fresh, 'plainnib.json'), settings);
    const site = await buildSite(fresh);
    assert.deepEqual(site.warnings, []);
    assert.doesNotMatch(String(site.files.get('index.html')?.data), /Last updated|history-subject/);
  }
});

test('names and first lines lose anything shaped like an email address', () => {
  assert.equal(cleanText('Thanks <ann@example.com> for the fix'), 'Thanks for the fix');
  assert.equal(cleanText('Mail mailto:ann@example.com or (bob.smith+docs@mail.example.org).'), 'Mail or');
  assert.equal(cleanText('ann@example.com'), '');
  assert.equal(cleanText('Bump @types/node@26.6.11 and plainnib@0.1.0 for @ann'), 'Bump @types/node@26.6.11 and plainnib@0.1.0 for @ann');
  assert.equal(cleanText('  Tabs\tand\u001b[31m colours  '), 'Tabs and[31m colours');
  // Any word with an @ after its first character, unless it names a package's version.
  assert.equal(cleanText('Mail ops@intranet or root@10.0.0.1 or ann.lee@ex.c0m or <bob@localhost> or a@b'), 'Mail or or or or');
  assert.equal(cleanText('Thanks @ann, (@bob) and "@carol" but not @dave@example.com'), 'Thanks @ann, (@bob) and "@carol" but not');
  assert.equal(
    cleanText('Bump pkg@1.2.0, (@scope/pkg@^2.0.0-beta.1+build.5) and `tool@v3.1.4`.'),
    'Bump pkg@1.2.0, (@scope/pkg@^2.0.0-beta.1+build.5) and `tool@v3.1.4`.',
  );
  assert.equal(cleanText('pkg@latest root@1.2.3.4 pkg@1.2.3x'), '');
});
