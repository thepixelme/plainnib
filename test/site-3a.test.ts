// Phase 3a, end to end: one small site that uses every 3a feature at once, in a git repository,
// built as `plainnib build --strict` builds it, read through MCP, and broken on purpose.

import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { cp, mkdtemp, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildSite, writeSite, type PagesFile, type SiteBuild } from '../src/build.ts';
import { MarkdownRenderer } from '../src/markdown/render.ts';
import { createDocsMcpHandler, type DocsMcpHandler } from '../src/mcp/http.ts';
import { folderSource } from '../src/mcp/source.ts';

const FIXTURE = fileURLToPath(new URL('./fixtures/site-3a', import.meta.url));

/** Someone who commits. */
interface Person {
  name: string;
  email: string;
}
const ANN: Person = { name: 'Ann Lee', email: 'ann.lee@example.org' };
const BO: Person = { name: 'Bo Chen', email: 'bo.chen@example.net' };
/** Every email address the repository holds, in its settings, commits and messages. None may reach the site. */
const EMAILS = [ANN.email, BO.email, 'dave@example.org', 'erin@example.net'];

let scratch: string;
let repo: string;
let docs: string;
let out: string;
let site: SiteBuild;
// One renderer for every build, so code highlighting starts once.
const renderer = new MarkdownRenderer();

/** Runs git in the repository, with no hooks or signing, so the machine's own settings don't matter. */
function git(args: string[], env: Record<string, string> = {}): Promise<string> {
  const settings = ['-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null'];
  return new Promise((done, fail) => {
    execFile('git', [...settings, ...args], { cwd: repo, env: { ...process.env, ...env } }, (error, stdout) => (error ? fail(error) : done(stdout)));
  });
}

/** Commits everything on `day` of January 2026, written by `who`; the repository's own identity is Ann's. */
async function commit(day: number, message: string, who: Person = ANN): Promise<void> {
  const date = new Date(Date.UTC(2026, 0, day, 12)).toISOString();
  await git(['add', '-A']);
  await git(['commit', '-q', `--author=${who.name} <${who.email}>`, '-m', message], { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date });
}

/** Thrown as `plainnib build --strict` fails: with warnings, nothing is written. */
class StrictFailure extends Error {
  build: SiteBuild;
  constructor(build: SiteBuild) {
    const n = build.warnings.length;
    super(`${n} warning${n === 1 ? '' : 's'} with --strict, so nothing was written.\n${build.warnings.join('\n')}`);
    this.build = build;
  }
}

/** Builds a content folder as `plainnib build <folder> --out <into> --strict` does. */
async function buildStrict(folder: string, into: string): Promise<SiteBuild> {
  const build = await buildSite(folder, { ignore: [into], renderer });
  if (build.warnings.length > 0) throw new StrictFailure(build);
  await writeSite(build, into);
  return build;
}

before(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'plainnib-site-3a-'));
  repo = join(scratch, 'repo');
  docs = join(repo, 'docs');
  out = join(scratch, 'out');
  await cp(FIXTURE, docs, { recursive: true });
  await git(['init', '-q', '-b', 'main']);
  await git(['config', 'user.name', ANN.name]);
  await git(['config', 'user.email', ANN.email]);
  // The renamed page starts under its old name, is changed there, moves, and is changed again.
  await rename(join(docs, 'guides/renamed.md'), join(docs, 'guides/old-name.md'));
  await commit(1, 'Start the docs');
  await writeFile(join(docs, 'guides/old-name.md'), `${await readFile(join(docs, 'guides/old-name.md'), 'utf8')}\nA line from before the move.\n`);
  await commit(2, 'Edit the page under its old name', BO);
  await git(['mv', 'docs/guides/old-name.md', 'docs/guides/renamed.md']);
  await commit(3, 'Rename the page');
  await writeFile(join(docs, 'guides/renamed.md'), `${await readFile(join(docs, 'guides/renamed.md'), 'utf8')}\nA line from after the move.\n`);
  // Addresses in the first line are taken out; the rest of the message is never read.
  await commit(4, 'Thanks <dave@example.org> for the fix\n\nCo-authored-by: Erin Fox <erin@example.net>', BO);
  site = await buildStrict(docs, out);
});
after(async () => {
  await renderer.dispose();
  await rm(scratch, { recursive: true, force: true });
});

const fileOf = (build: SiteBuild, path: string) => {
  const data = build.files.get(path)?.data;
  assert.ok(data !== undefined, `${path} was not built`);
  return String(data);
};
const prose = (build: SiteBuild, path: string) => /<div class="prose">([^]*?)<\/div>\n(?:<form|<div class="page-meta"|<details class="page-history"|<\/article>)/.exec(fileOf(build, path))?.[1] ?? '';
const sideToc = (build: SiteBuild, path: string) =>
  [.../<aside class="toc"[^]*?<\/aside>/.exec(fileOf(build, path))?.[0].matchAll(/href="#([^"]*)"/g) ?? []].map((match) => match[1]);
/** The preview tags in a page's head, in order, as `name=content`. */
const tagsOf = (build: SiteBuild, path: string) =>
  [...fileOf(build, path).matchAll(/<meta (?:property|name)="((?:og|twitter):[^"]+)" content="([^"]*)">/g)].map((match) => `${match[1]}=${match[2]}`);
const pagesOf = (build: SiteBuild) => (JSON.parse(fileOf(build, '_plainnib/pages.json')) as PagesFile).pages;
const htmlOf = (path: string) => (path === '' ? 'index.html' : `${path}/index.html`);
/** The line of a file that `text` starts, counted from 1. */
const lineOf = (source: string, text: string) => source.slice(0, source.indexOf(text)).split('\n').length;

test('the site builds with --strict, with nothing to warn about', () => {
  assert.deepEqual(site.warnings, []);
  assert.deepEqual(
    site.pages.map((page) => page.path),
    ['', 'changelog', 'guides/intro', 'guides/components', 'guides/renamed', 'images', 'includes'],
  );
});

test('heading marks in a .md and an .mdx page, and an inline table of contents', () => {
  const home = prose(site, 'index.html');
  assert.match(home, /<h2 id="start">Start here<a class="anchor" href="#start"/);
  assert.match(home, /<h2 id="old-notes">Old notes<a class="anchor"/);
  assert.match(home, /<\/p>\n<a id="contents-only"><\/a>\n<p>Under a heading that only the table of contents shows\.<\/p>/);
  assert.match(home, /<h2 id="start-1">Start<a class="anchor"/, 'an automatic id moves past the one set by hand');
  assert.doesNotMatch(home, /\[#|\[!?toc\]|Contents only/);
  assert.deepEqual(sideToc(site, 'index.html'), ['start', 'contents-only', 'start-1']);
  // The Markdown copy has the headings without their marks, and none for a heading only in the contents.
  const copy = fileOf(site, 'index.md');
  assert.match(copy, /\n## Start here\n[^]*\n## Old notes\n[^]*\nUnder a heading that only the table of contents shows\.\n\n## Start\n/);
  assert.doesNotMatch(copy, /\[#|toc\]|Contents only/);

  const components = prose(site, 'guides/components/index.html');
  const list = '<ul><li><a href="#setup">Set it up</a></li><li><a href="#install">Install</a></li><li><a href="#listed-only">Listed only</a></li><li><a href="#last-part">Last part</a></li></ul>';
  assert.ok(components.startsWith(`<details class="inline-toc" open><summary>What this page covers</summary>${list}</details>`), components);
  assert.match(components, /<h2 id="setup">Set it up<a class="anchor"/);
  assert.match(components, /<h2 id="notes-kept-out">Notes kept out<a class="anchor"/);
  assert.match(components, /<a id="listed-only"><\/a>\n<h2 id="last-part">/);
  assert.deepEqual(sideToc(site, 'guides/components/index.html'), ['setup', 'install', 'listed-only', 'last-part']);
  assert.match(fileOf(site, 'guides/components.md'), /^# Components\n\n- \[Set it up\]\(#setup\)\n- \[Install\]\(#install\)\n- \[Listed only\]\(#listed-only\)\n- \[Last part\]\(#last-part\)\n\n## Set it up\n/);
});

test('includes: a whole file, a section, a code region, a code file and an include inside an include, with their links working', () => {
  const html = prose(site, 'includes/index.html');
  // A whole file, its frontmatter left out, its link and image read from where the snippet is.
  assert.match(html, /<h2 id="prerequisites">Prerequisites<a[^]*?<p>You need Node 24\. Read <a href="\/guides\/intro\/">the introduction<\/a> first\. <img src="\/_snippets\/diagram\.svg" alt="A small diagram" width="120" height="60" loading="lazy" decoding="async"><\/p>/);
  // A section, up to the next heading of its level.
  assert.match(html, /<h2 id="set-the-port">Set the port<a[^]*?<p>Use <code>port<\/code>, from 1 to 65535\.<\/p>/);
  // A code region, then the whole code file with a title.
  const blocks = [...html.matchAll(/<figure class="code-block">[^]*?<\/figure>/g)].map((match) => match[0]);
  assert.equal(blocks.length, 2);
  assert.match(blocks[0]?.replace(/<[^>]+>/g, '') ?? '', /^export const options = \{\n {2}\.\.\.defaults,\n {2}port: 4180,\n\};Copy code$/);
  assert.match(blocks[1] ?? '', /^<figure class="code-block"><figcaption class="code-title">config\.ts<\/figcaption>/);
  assert.match(blocks[1]?.replace(/<[^>]+>/g, '') ?? '', /^config\.tsimport \{ defaults \}[^]*\/\/ #region options[^]*export default options;Copy code$/);
  // An include inside an include, its link read from the innermost file and its anchor checked.
  assert.match(html, /<h2 id="nested">Nested<a[^]*?<p>Text from two files deep, with a link to <a href="\/changelog\/#100-2026-01-05">the first release<\/a>\.<\/p>$/);
  assert.doesNotMatch(html, /<include|&#x3C;include|Not included|Not a page/);

  // The same snippet from a page in another folder keeps its link and image.
  assert.match(prose(site, 'guides/intro/index.html'), /Read <a href="\/guides\/intro\/">the introduction<\/a> first\. <img src="\/_snippets\/diagram\.svg"/);
  // An .mdx file's section, by <section id>, into an .mdx page, with its component and link.
  const components = prose(site, 'guides/components/index.html');
  assert.match(components, /<h2 id="install">Install<a class="anchor"[^]*?<\/h2>\n<div class="callout callout-info"[^]*Run the installer\. See <a href="\/guides\/intro\/">the introduction<\/a>\./);
  assert.doesNotMatch(components, /<section|Setup|Hidden|Not included/);

  // Snippets are not pages and are not copied; the picture beside them is.
  assert.ok(site.files.has('_snippets/diagram.svg'));
  assert.deepEqual([...site.files.keys()].filter((path) => path.startsWith('_snippets/')), ['_snippets/diagram.svg']);
});

test('images: every format sized, @2x at half size, a remote image left alone and an image inside a link', () => {
  const tags = [...fileOf(site, 'images/index.html').matchAll(/<img [^>]*>/g)].map((match) => match[0]);
  const lazy = 'loading="lazy" decoding="async"';
  assert.deepEqual(tags, [
    `<img src="/img/photo.png" alt="PNG" width="30" height="20" ${lazy}>`,
    `<img src="/img/photo.jpg" alt="JPEG" width="30" height="20" ${lazy}>`,
    `<img src="/img/loop.gif" alt="GIF" width="30" height="20" ${lazy}>`,
    `<img src="/img/lossy.webp" alt="WebP" width="30" height="20" ${lazy}>`,
    `<img src="/img/photo.avif" alt="AVIF" width="30" height="20" ${lazy}>`,
    `<img src="/img/box.svg" alt="SVG" width="48" height="32" ${lazy}>`,
    // The file is 60 by 40.
    `<img src="/img/shot%402x.png" alt="a screenshot" title="Settings, at twice the pixels" width="30" height="20" ${lazy}>`,
    `<img src="/img/zoom.svg" alt="Three boxes" title="A diagram wider than the page" width="1600" height="800" ${lazy}>`,
    `<img src="https://example.com/remote.png" alt="remote" ${lazy}>`,
    `<img src="/img/photo.png" alt="linked" width="30" height="20" ${lazy}>`,
  ]);
  assert.match(fileOf(site, 'images/index.html'), /<a href="https:\/\/example\.com\/"><img src="\/img\/photo\.png" alt="linked"/);
});

test('a page with a slug, reached by a link to its file, and the schema\'s fields in pages.json', () => {
  assert.ok(site.files.has('guides/intro/index.html') && site.files.has('guides/intro.md'));
  assert.ok(!site.files.has('guides/01-intro/index.html'));
  assert.match(prose(site, 'index.html'), /Start with <a href="\/guides\/intro\/">the introduction<\/a>/);
  assert.match(fileOf(site, 'index.md'), /\[the introduction\]\(https:\/\/docs\.example\.com\/guides\/intro\.md\)/);

  const fields = Object.fromEntries(pagesOf(site).map((page) => [page.path, page.fields]));
  assert.deepEqual(fields, {
    '': { audience: 'everyone' },
    changelog: undefined,
    'guides/intro': { audience: 'developers', product: 'cli' },
    'guides/components': { audience: 'developers' },
    'guides/renamed': { audience: 'admins' },
    images: undefined,
    includes: { audience: 'everyone' },
  });
});

test('preview tags on every page, with the site\'s picture or the page\'s own', () => {
  for (const page of site.pages) {
    const url = `https://docs.example.com/${page.path ? `${page.path}/` : ''}`;
    const picture = `https://docs.example.com/img/${page.path === 'images' ? 'photo.jpg' : 'photo.png'}`;
    const description = page.description || 'Every phase 3a feature on one small site.';
    assert.deepEqual(tagsOf(site, htmlOf(page.path)), [
      `og:title=${page.title}`,
      `og:description=${description}`,
      `og:url=${url}`,
      'og:site_name=Phase 3a test site',
      'og:type=website',
      `og:image=${picture}`,
      'twitter:card=summary_large_image',
      `twitter:title=${page.title}`,
      `twitter:description=${description}`,
      `twitter:image=${picture}`,
    ], page.path);
  }
});

test('the changelog page shows a timeline, and its feed has every required part with full addresses', () => {
  const html = prose(site, 'changelog/index.html');
  assert.equal(html.match(/<section class="changelog-entry">/g)?.length, 3);
  assert.match(html, /<section class="changelog-entry"><div class="changelog-meta"><time datetime="2026-12-01">1 December 2026<\/time><span class="changelog-version">2\.1\.0<\/span><\/div><h2 id="210-2026-12-01">/);
  assert.match(fileOf(site, 'changelog/index.html'), /<link rel="alternate" type="application\/rss\+xml" title="Changelog \| Phase 3a test site" href="\/changelog\/rss\.xml">/);

  const feed = fileOf(site, 'changelog/rss.xml');
  assert.ok(feed.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0"'));
  const channel = feed.slice(0, feed.indexOf('<item>'));
  assert.match(channel, /<channel>\n<title>Changelog \| Phase 3a test site<\/title>\n<link>https:\/\/docs\.example\.com\/changelog\/<\/link>\n<description>What changed, and when\.<\/description>\n/);
  const items = [...feed.matchAll(/<item>\n([^]*?)\n<\/item>/g)].map(([, item = '']) => ({
    title: /<title>([^<]*)<\/title>/.exec(item)?.[1],
    link: /<link>([^<]*)<\/link>/.exec(item)?.[1],
    guid: /<guid isPermaLink="true">([^<]*)<\/guid>/.exec(item)?.[1],
    pubDate: /<pubDate>([^<]*)<\/pubDate>/.exec(item)?.[1],
  }));
  const entry = (title: string, id: string, pubDate: string) => ({ title, link: `https://docs.example.com/changelog/#${id}`, guid: `https://docs.example.com/changelog/#${id}`, pubDate });
  assert.deepEqual(items, [
    entry('2.1.0 (2026-12-01)', '210-2026-12-01', 'Tue, 01 Dec 2026 00:00:00 GMT'),
    entry('2.0.0 (2026-11-02)', '200-2026-11-02', 'Mon, 02 Nov 2026 00:00:00 GMT'),
    entry('1.0.0 (2026-01-05)', '100-2026-01-05', 'Mon, 05 Jan 2026 00:00:00 GMT'),
  ]);
  assert.match(feed, /&lt;a href=&quot;https:\/\/docs\.example\.com\/includes\/&quot;&gt;the includes&lt;\/a&gt;/);
});

test('feedback, edit links to each page\'s file, the stars, and history that follows a rename', () => {
  const intro = fileOf(site, 'guides/intro/index.html');
  assert.match(intro, /<form class="feedback" data-receiver="http:\/\/localhost:4181\/feedback" data-title="Introduction" data-address="https:\/\/docs\.example\.com\/guides\/intro\/" hidden>/);
  assert.match(fileOf(site, 'changelog/index.html'), /<form class="feedback" data-receiver="http:\/\/localhost:4181\/feedback" data-title="Changelog"/);
  // The branch and the content folder's place in the repository come from git; a page with a slug links to its file.
  assert.match(intro, /<a class="edit-link" href="https:\/\/github\.com\/thepixelme\/plainnib\/edit\/main\/docs\/guides\/01-intro\.md">/);
  assert.match(fileOf(site, 'guides/components/index.html'), /<a class="edit-link" href="https:\/\/github\.com\/thepixelme\/plainnib\/edit\/main\/docs\/guides\/components\.mdx">/);
  assert.match(intro, /<a class="icon-btn github-link" href="https:\/\/github\.com\/thepixelme\/plainnib" data-github-stars="thepixelme\/plainnib">GitHub<\/a>/);

  const history = /<details class="page-history">[^]*?<\/details>/.exec(fileOf(site, 'guides/renamed/index.html'))?.[0] ?? '';
  assert.match(history, /^<details class="page-history"><summary>History<\/summary>/);
  assert.match(history, /<p class="history-people">Changed by Bo Chen and Ann Lee\.<\/p>/);
  const changes = [...history.matchAll(/<li><time datetime="([^"]+)">[^<]+<\/time> <a class="history-subject" href="([^"]*)">([^<]*)<\/a> <span class="history-author">by ([^<]*)<\/span><\/li>/g)];
  assert.deepEqual(
    changes.map(([, day, , subject, author]) => `${day} ${subject} (${author})`),
    [
      '2026-01-04 Thanks for the fix (Bo Chen)',
      '2026-01-03 Rename the page (Ann Lee)',
      '2026-01-02 Edit the page under its old name (Bo Chen)',
      '2026-01-01 Start the docs (Ann Lee)',
    ],
  );
  assert.ok(changes.every(([, , href]) => /^https:\/\/github\.com\/thepixelme\/plainnib\/commit\/[\da-f]{40}$/.test(href ?? '')));
  assert.doesNotMatch(history, /Erin|Co-authored-by/);
  // History isn't content: it stays out of the Markdown copy.
  assert.doesNotMatch(fileOf(site, 'guides/renamed.md'), /Rename the page|Bo Chen/);
});

test('no email address from the repository reaches any file the build writes', async () => {
  const files = (await readdir(out, { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile());
  assert.equal(files.length, site.files.size);
  for (const file of files) {
    const data = await readFile(join(file.parentPath, file.name), 'latin1');
    for (const email of EMAILS) assert.ok(!data.includes(email), `${file.name} holds ${email}`);
    assert.doesNotMatch(data, /@example\.(?:org|net)/, file.name);
  }
});

let nextId = 1;
async function call(handler: DocsMcpHandler, name: string, args: object): Promise<string> {
  const response = await handler.fetch(
    new Request('http://localhost/mcp', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18' },
      body: JSON.stringify({ jsonrpc: '2.0', id: nextId++, method: 'tools/call', params: { name, arguments: args } }),
    }),
  );
  const body = await response.text();
  const message = JSON.parse(body.startsWith('{') ? body : (/^data: (.*)$/m.exec(body)?.[1] ?? 'null')) as { result?: { content?: { text: string }[] } };
  return message.result?.content?.[0]?.text ?? '';
}

test('an agent reads the built site through MCP: included content in place of the tags, changelog entries as Markdown, and fields', async () => {
  const handler = createDocsMcpHandler({ site: folderSource(out) });
  try {
    const includes = await call(handler, 'read_page', { url: '/includes/' });
    assert.ok(includes.startsWith('# Includes\n\nURL: https://docs.example.com/includes/\n'), includes.slice(0, 80));
    assert.ok(
      includes.includes(
        [
          '## Prerequisites',
          '',
          'You need Node 24. Read [the introduction](https://docs.example.com/guides/intro.md) first. ![A small diagram](https://docs.example.com/_snippets/diagram.svg)',
          '',
          '## Configure',
          '',
          '## Set the port',
          '',
          'Use `port`, from 1 to 65535.',
          '',
          '```ts',
          'export const options = {',
          '  ...defaults,',
          '  port: 4180,',
          '};',
          '```',
          '',
          '**config.ts**',
          '',
          '```ts',
          "import { defaults } from './defaults';",
        ].join('\n'),
      ),
      includes,
    );
    assert.ok(includes.endsWith('## Nested\n\nText from two files deep, with a link to [the first release](https://docs.example.com/changelog.md#100-2026-01-05).\n'), includes);
    assert.doesNotMatch(includes, /<include|Not included|Not a page/);

    const changelog = await call(handler, 'read_page', { url: 'https://docs.example.com/changelog/' });
    assert.ok(changelog.startsWith('# Changelog\n\nURL: https://docs.example.com/changelog/\n'), changelog.slice(0, 80));
    assert.ok(
      changelog.includes(
        '## 2.1.0 (2026-12-01)\n\nSearch now ignores accents. See [the includes](https://docs.example.com/includes.md).\n\n### Fixed\n\n- A crash on empty pages.\n\n## 2.0.0 (2026-11-02)\n',
      ),
      changelog,
    );
    assert.doesNotMatch(changelog, /<section|<time|changelog-/);

    const list = await call(handler, 'list_pages', {});
    assert.ok(list.includes('- Introduction: https://docs.example.com/guides/intro/\n  Fields: {"audience":"developers","product":"cli"}\n'), list);
  } finally {
    await handler.close();
  }
});

test('without "url", the same site builds with only the title and description tags, and no feed', async () => {
  const settingsFile = join(docs, 'plainnib.json');
  const settings = await readFile(settingsFile, 'utf8');
  const { url: _url, ...rest } = JSON.parse(settings) as Record<string, unknown>;
  await writeFile(settingsFile, JSON.stringify(rest));
  try {
    const plain = await buildStrict(docs, join(scratch, 'out-without-url'));
    assert.deepEqual(plain.warnings, []);
    for (const page of plain.pages) {
      const description = page.description || 'Every phase 3a feature on one small site.';
      assert.deepEqual(
        tagsOf(plain, htmlOf(page.path)),
        [`og:title=${page.title}`, `og:description=${description}`, `twitter:title=${page.title}`, `twitter:description=${description}`],
        page.path,
      );
    }
    assert.ok(![...plain.files.keys()].some((path) => path.endsWith('rss.xml')));
    assert.doesNotMatch(fileOf(plain, 'changelog/index.html'), /application\/rss\+xml/);
    assert.ok(plain.notes.some((note) => note.startsWith('changelog.md is a changelog page, but gets no RSS feed')), plain.notes.join('\n'));
  } finally {
    await writeFile(settingsFile, settings);
  }
});

/**
 * Copies the fixture into the repository, where git knows the folder but nothing in it is
 * committed, so its builds have no history and nothing to warn about, then changes one file.
 */
async function copyWith(name: string, file: string, change: (source: string) => string): Promise<{ dir: string; source: string }> {
  const dir = join(repo, name);
  await cp(FIXTURE, dir, { recursive: true });
  const source = change(await readFile(join(dir, file), 'utf8'));
  await writeFile(join(dir, file), source);
  return { dir, source };
}

test('planted mistakes each fail the build, naming the file and line', async () => {
  const into = join(scratch, 'out-mistake');
  const nothingWritten = () => assert.rejects(stat(into), { code: 'ENOENT' });

  // The fixture itself is clean.
  const clean = await copyWith('clean', 'index.md', (source) => source);
  await buildStrict(clean.dir, into);
  await rm(into, { recursive: true });

  // An include loop: the innermost snippet includes the one that includes it.
  const loop = await copyWith('loop', '_snippets/inner/part.md', (source) => `${source}\n<include>../outer.md</include>\n`);
  await assert.rejects(buildStrict(loop.dir, into), {
    message:
      `_snippets/inner/part.md:${lineOf(loop.source, '<include>')}: <include>../outer.md</include> makes a loop: ` +
      "includes.md includes _snippets/outer.md includes _snippets/inner/part.md includes _snippets/outer.md. A file can't include itself, directly or through other files.",
  });
  await nothingWritten();

  // An include of a secrets file is a warning, so --strict fails, and the secret is never in the site.
  const secret = await copyWith('secret', 'includes.md', (source) => `${source}\n<include>./.env</include>\n`);
  await writeFile(join(secret.dir, '.env'), 'TOKEN=planted-secret-value\n');
  await assert.rejects(buildStrict(secret.dir, into), (error: unknown) => {
    assert.ok(error instanceof StrictFailure);
    assert.equal(
      error.message,
      `1 warning with --strict, so nothing was written.\nincludes.md:${lineOf(secret.source, '<include>./.env')}: <include>./.env</include> goes through .env, ` +
        'and plainnib reads no file or folder whose name starts with "." or is node_modules, since the build leaves them out of the site.',
    );
    for (const [path, file] of error.build.files) assert.ok(!String(file.data ?? '').includes('planted-secret-value'), path);
    return true;
  });
  await nothingWritten();

  // `slug: ..` names a folder, not a page.
  const slug = await copyWith('slug', 'guides/01-intro.md', (source) => source.replace('slug: intro', 'slug: ..'));
  await assert.rejects(buildStrict(slug.dir, into), {
    message: `guides/01-intro.md:${lineOf(slug.source, 'slug:')}: "slug" in the frontmatter can't be "..", which names a folder rather than a page. Use letters, digits, "-", "_" and ".", such as "intro".`,
  });
  await nothingWritten();

  // A value the frontmatter schema doesn't allow is a warning, so --strict fails.
  const value = await copyWith('value', 'guides/renamed.md', (source) => source.replace('audience: admins', 'audience: managers'));
  await assert.rejects(buildStrict(value.dir, into), {
    message:
      `1 warning with --strict, so nothing was written.\nguides/renamed.md:${lineOf(value.source, 'audience:')}: ` +
      'the frontmatter schema says "audience" must be one of "everyone", "developers" or "admins", not "managers".',
  });
  await nothingWritten();

  // Two headings with one id set by hand.
  const ids = await copyWith('ids', 'index.md', (source) => `${source}\n## Again [#start]\n`);
  await assert.rejects(buildStrict(ids.dir, into), {
    message:
      `index.md:${lineOf(ids.source, '## Again')}: the heading "Again" sets the id "start", which is already used at ` +
      `index.md:${lineOf(ids.source, '## Start here')}. Each id on a page must be different.`,
  });
  await nothingWritten();
});
