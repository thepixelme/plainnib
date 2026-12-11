import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { buildSite, type SiteBuild } from '../src/build.ts';
import { MOST_RELEASES, saveReleases, type GitHubRelease } from '../src/cli/releases.ts';
import { feedHtml } from '../src/feed/rss.ts';
import { changelogEntries, readEntryHeading } from '../src/markdown/changelog.ts';
import { MarkdownRenderer, type RenderedPage } from '../src/markdown/render.ts';
import { within } from './time.ts';

const FIXTURE = new URL('./fixtures/changelog/', import.meta.url).pathname;
const CLI = new URL('../src/cli/main.ts', import.meta.url).pathname;

let scratch: string;
let fixture: { build: SiteBuild; pages: Map<string, RenderedPage> };

/** A renderer that keeps what it rendered, for the table of contents and the search sections. */
class Recorder extends MarkdownRenderer {
  pages = new Map<string, RenderedPage>();
  override async render(...args: Parameters<MarkdownRenderer['render']>): Promise<RenderedPage> {
    const rendered = await super.render(...args);
    this.pages.set(args[0].file, rendered);
    return rendered;
  }
}

async function buildWith(folder: string): Promise<{ build: SiteBuild; pages: Map<string, RenderedPage> }> {
  const renderer = new Recorder();
  try {
    return { build: await buildSite(folder, { renderer }), pages: renderer.pages };
  } finally {
    await renderer.dispose();
  }
}

/** Writes a site from a list of files into a new folder. */
async function siteOf(files: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(join(scratch, 'site-'));
  for (const [path, data] of Object.entries(files)) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), data);
  }
  return dir;
}

before(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'plainnib-changelog-'));
  fixture = await buildWith(FIXTURE);
});
after(() => rm(scratch, { recursive: true, force: true }));

const fileOf = (build: SiteBuild, path: string) => {
  const data = build.files.get(path)?.data;
  assert.ok(data !== undefined, `${path} was not built`);
  return String(data);
};
const prose = (build: SiteBuild, path: string) => /<div class="prose">([^]*?)<\/div>\n<\/article>/.exec(fileOf(build, path))?.[1] ?? '';

// A small XML reader for the feed: it checks that tags nest and close, that text holds no bare
// `<` or `&`, and gives each element's text with the five XML escapes undone.

interface XmlElement {
  name: string;
  attributes: Record<string, string>;
  children: XmlElement[];
  text: string;
}

const unescapeXml = (text: string) =>
  text.replace(/&(amp|lt|gt|quot|apos);/g, (_whole, name: string) => ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" })[name] ?? '');

function readXml(source: string): XmlElement {
  assert.ok(source.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n'), 'the feed starts with the XML declaration');
  const body = source.slice(source.indexOf('\n') + 1);
  const root: XmlElement = { name: '', attributes: {}, children: [], text: '' };
  const stack = [root];
  const token = /<(\/?)([\w:]+)((?:\s+[\w:]+="[^"<]*")*)\s*(\/?)>|([^<]+)/gy;
  let at = 0;
  for (let match = token.exec(body); match; match = token.exec(body)) {
    at = token.lastIndex;
    const [, close, name, attributes, selfClosing, text] = match;
    const top = stack.at(-1)!;
    if (text !== undefined) {
      assert.doesNotMatch(text, /&(?!(?:amp|lt|gt|quot|apos);)/, `a bare & in ${JSON.stringify(text.slice(0, 80))}`);
      top.text += unescapeXml(text);
    } else if (close) {
      assert.equal(name, top.name, `</${name}> closes <${top.name}>`);
      stack.pop();
    } else {
      const element: XmlElement = { name: name!, attributes: {}, children: [], text: '' };
      for (const [, key, value] of attributes!.matchAll(/([\w:]+)="([^"]*)"/g)) element.attributes[key!] = unescapeXml(value!);
      top.children.push(element);
      if (!selfClosing) stack.push(element);
    }
  }
  assert.equal(at, body.length, `the feed reads to its end, not stopping at ${JSON.stringify(body.slice(at, at + 40))}`);
  assert.equal(stack.length, 1, 'every element is closed');
  assert.equal(root.children.length, 1);
  return root.children[0]!;
}

const child = (element: XmlElement, name: string) => element.children.find((item) => item.name === name);
const textOf = (element: XmlElement, name: string) => child(element, name)?.text;

interface FeedItem {
  title?: string;
  link?: string;
  guid?: string;
  pubDate?: string;
  description?: string;
}

function readFeed(source: string): { title?: string; link?: string; description?: string; self?: string; items: FeedItem[] } {
  const rss = readXml(source);
  assert.equal(rss.name, 'rss');
  assert.equal(rss.attributes.version, '2.0');
  const channel = child(rss, 'channel');
  assert.ok(channel);
  const items = channel.children
    .filter((item) => item.name === 'item')
    .map((item) => {
      const guid = child(item, 'guid');
      if (guid) assert.equal(guid.attributes.isPermaLink, 'true');
      return { title: textOf(item, 'title'), link: textOf(item, 'link'), guid: guid?.text, pubDate: textOf(item, 'pubDate'), description: textOf(item, 'description') };
    });
  return { title: textOf(channel, 'title'), link: textOf(channel, 'link'), description: textOf(channel, 'description'), self: child(channel, 'atom:link')?.attributes.href, items };
}

test('a version and a date are picked out of an entry heading in its usual forms', () => {
  assert.deepEqual(readEntryHeading('2.1.0 (2026-12-01)'), { version: '2.1.0', date: '2026-12-01' });
  assert.deepEqual(readEntryHeading('v2.1.0 - 2026-12-01'), { version: 'v2.1.0', date: '2026-12-01' });
  assert.deepEqual(readEntryHeading('2026-12-01'), { date: '2026-12-01' });
  assert.deepEqual(readEntryHeading('2.1.0'), { version: '2.1.0' });
  assert.deepEqual(readEntryHeading('Unreleased'), {});
  // Keep a Changelog's `## [1.4.0] - 2026-01-05`, as its words read.
  assert.deepEqual(readEntryHeading('[1.4.0] - 2026-01-05'), { version: '1.4.0', date: '2026-01-05' });
  assert.deepEqual(readEntryHeading('3.0.0-beta.1+build.5 (2026-03-04)'), { version: '3.0.0-beta.1+build.5', date: '2026-03-04' });
  assert.deepEqual(readEntryHeading('plainnib@1.2.3, released 2026-07-08.'), { version: '1.2.3', date: '2026-07-08' });
  assert.deepEqual(readEntryHeading('Release 2026.12.1'), { version: '2026.12.1' });
  // A day that doesn't exist, a number that isn't a version, and digits inside longer ones.
  assert.deepEqual(readEntryHeading('2.0 (2026-02-30)'), { version: '2.0' });
  assert.deepEqual(readEntryHeading('Version 10 (2026-13-01)'), {});
  assert.deepEqual(readEntryHeading('1.2.3.4.5 and 120260101'), {});
});

test('a changelog page shows its entries as a timeline, with the date and version beside each heading', () => {
  const html = prose(fixture.build, 'changelog/index.html');
  // Text before the first entry stays outside the entries.
  assert.ok(html.startsWith('<p>Every release, newest first.</p>\n<section class="changelog-entry">'), html.slice(0, 200));
  assert.equal(html.match(/<section class="changelog-entry">/g)?.length, 6);
  assert.match(
    html,
    /<section class="changelog-entry"><div class="changelog-meta"><time datetime="2026-12-01">1 December 2026<\/time><span class="changelog-version">2\.1\.0<\/span><\/div><h2 id="210-2026-12-01">2\.1\.0 \(2026-12-01\)<a class="anchor" href="#210-2026-12-01" aria-label="Link to this section">#<\/a><\/h2><div class="changelog-content"><p>Search now ignores accents\./,
  );
  // The heading's sub-headings, code and lists stay inside its entry.
  const first = html.split('<section class="changelog-entry">')[1]!;
  assert.match(first, /<h3 id="fixed">Fixed<a class="anchor"/);
  assert.match(first, /<figure class="code-block">/);
  // A comment ends each entry, so the feed knows where it stops.
  assert.match(first, /<li>A crash on empty pages\.<\/li>\n<\/ul><\/div><!--end of changelog entry--><\/section>\n$/);
  // A date without a version, a version without a date, and a version label as written.
  assert.match(html, /<div class="changelog-meta"><time datetime="2026-08-15">15 August 2026<\/time><\/div><h2 id="2026-08-15">/);
  assert.match(html, /<div class="changelog-meta"><span class="changelog-version">1\.0\.0<\/span><\/div><h2 id="100">/);
  assert.match(html, /<span class="changelog-version">v2\.0\.0<\/span>/);
  // The page links its feed from its head.
  assert.match(fileOf(fixture.build, 'changelog/index.html'), /<link rel="alternate" type="application\/rss\+xml" title="Changelog \| Fixture Docs" href="\/docs\/changelog\/rss\.xml">/);
  // Other pages are as they were.
  assert.doesNotMatch(fileOf(fixture.build, 'guide/index.html'), /changelog-entry|application\/rss\+xml/);
});

test('entries stay ordinary headings: in the table of contents, in search, and in the Markdown copy', () => {
  const page = fixture.pages.get('changelog.md')!;
  assert.deepEqual(
    page.toc.map((heading) => `${heading.depth}:${heading.id}`),
    ['2:210-2026-12-01', '3:fixed', '2:v200---2026-11-02', '2:190-tom--jerry-fast-2026-09-01', '2:2026-08-15', '2:100'],
  );
  assert.deepEqual(
    page.sections.map((section) => [section.id, section.heading]),
    [
      ['', ''],
      ['210-2026-12-01', '2.1.0 (2026-12-01)'],
      ['fixed', 'Fixed'],
      ['v200---2026-11-02', 'v2.0.0 - 2026-11-02'],
      ['190-tom--jerry-fast-2026-09-01', '1.9.0 "Tom & Jerry" <fast> (2026-09-01)'],
      ['2026-08-15', '2026-08-15'],
      ['150', '1.5.0'],
      ['100', '1.0.0'],
    ],
  );
  const search = JSON.parse(fileOf(fixture.build, '_plainnib/search.json')) as { docs?: unknown };
  assert.match(JSON.stringify(search), /"210-2026-12-01"/);
  // The copy is the page as written, with links made full.
  const copy = fileOf(fixture.build, 'changelog.md');
  assert.match(copy, /^# Changelog\n\n> What changed, and when\.\n\nEvery release, newest first\.\n\n## 2\.1\.0 \(2026-12-01\)\n/);
  assert.match(copy, /\[guide\]\(https:\/\/example\.com\/docs\/guide\.md#setup\)/);
  assert.doesNotMatch(copy, /section|changelog-meta/);
});

test('a .mdx page can be a changelog, with components inside its entries', () => {
  const html = prose(fixture.build, 'product/changelog/index.html');
  assert.equal(html.match(/<section class="changelog-entry">/g)?.length, 2);
  assert.match(html, /<h2 id="300-2026-12-02">3\.0\.0 \(2026-12-02\)<a class="anchor"[^>]*>#<\/a><\/h2><div class="changelog-content"><div class="callout callout-info"/);
  // A heading inside a component belongs to the entry and starts none of its own.
  assert.match(html, /<div class="changelog-content"><div class="steps"><div class="step"><h3 id="update">/);
  assert.deepEqual(
    fixture.pages.get('product/changelog.mdx')!.toc.map((heading) => heading.id),
    ['300-2026-12-02', '290-2026-11-20', 'update'],
  );
  const feed = readFeed(fileOf(fixture.build, 'product/changelog/rss.xml'));
  assert.deepEqual(
    feed.items.map((item) => item.link),
    ['https://example.com/docs/product/changelog/#300-2026-12-02', 'https://example.com/docs/product/changelog/#290-2026-11-20'],
  );
  assert.match(feed.items[0]!.description!, /<a href="https:\/\/example\.com\/docs\/guide\/">guide<\/a>/);
});

test('the feed has the channel and each entry with full addresses, in page order when some entries have no date', () => {
  const feed = readFeed(fileOf(fixture.build, 'changelog/rss.xml'));
  assert.equal(feed.title, 'Changelog | Fixture Docs');
  assert.equal(feed.link, 'https://example.com/docs/changelog/');
  assert.equal(feed.description, 'What changed, and when.');
  assert.equal(feed.self, 'https://example.com/docs/changelog/rss.xml');
  assert.deepEqual(
    feed.items.map(({ title, link, guid, pubDate }) => ({ title, link, guid, pubDate })),
    [
      ['2.1.0 (2026-12-01)', '210-2026-12-01', 'Tue, 01 Dec 2026 00:00:00 GMT'],
      ['v2.0.0 - 2026-11-02', 'v200---2026-11-02', 'Mon, 02 Nov 2026 00:00:00 GMT'],
      ['1.9.0 "Tom & Jerry" <fast> (2026-09-01)', '190-tom--jerry-fast-2026-09-01', 'Tue, 01 Sep 2026 00:00:00 GMT'],
      ['2026-08-15', '2026-08-15', 'Sat, 15 Aug 2026 00:00:00 GMT'],
      ['1.5.0', '150', undefined],
      ['1.0.0', '100', undefined],
    ].map(([title, id, pubDate]) => ({ title, link: `https://example.com/docs/changelog/#${id}`, guid: `https://example.com/docs/changelog/#${id}`, pubDate })),
  );
  // The same page always makes the same feed: nothing in it says when it was built.
  assert.doesNotMatch(fileOf(fixture.build, 'changelog/rss.xml'), /lastBuildDate|2026-12-09/);
});

test('the feed escapes everything for XML, and makes the links and pictures in its entries full', () => {
  const source = fileOf(fixture.build, 'changelog/rss.xml');
  assert.match(source, /<title>1\.9\.0 &quot;Tom &amp; Jerry&quot; &lt;fast&gt; \(2026-09-01\)<\/title>/);
  assert.doesNotMatch(source, /<!\[CDATA\[|]]>/);
  const [latest, before, escaped] = readFeed(source).items.map((item) => item.description ?? '');
  // HTML from the page, as text: what was escaped in the HTML stays escaped once the XML is read.
  assert.equal(escaped, '<p>Escaping: a &#x3C; b &#x26; c > d, and ]]> too.</p>');
  assert.match(latest!, /<a href="https:\/\/example\.com\/docs\/guide\/#setup">guide<\/a>/);
  assert.match(latest!, /<a href="https:\/\/example\.com\/docs\/changelog\/#v200---2026-11-02">release before<\/a>/);
  assert.match(latest!, /<a href="https:\/\/github\.com\/thepixelme\/plainnib">GitHub<\/a>/);
  assert.match(latest!, /<img src="https:\/\/example\.com\/docs\/shot\.svg" alt="The new search" width="8" height="4"[^>]*>/);
  // Raw HTML too, with each picture of a srcset read from the page's address as a browser would.
  assert.match(before!, /<a href="https:\/\/example\.com\/docs\/guide\/">link<\/a>/);
  assert.match(before!, /srcset="https:\/\/example\.com\/docs\/changelog\/shot\.svg 1x, https:\/\/example\.com\/shot\.svg 2x"/);
  // What only works on the site is left out: heading links, copy buttons, and the code colours' variables.
  assert.match(latest!, /<h3 id="fixed">Fixed<\/h3>/);
  assert.doesNotMatch(latest!, /class="anchor"|code-copy|--shiki/);
  assert.match(latest!, /<code><span class="line"><span>const<\/span>/);
  for (const item of readFeed(source).items) {
    for (const [, address] of (item.description ?? '').matchAll(/\s(?:href|src)="([^"]*)"/g)) assert.match(address!, /^https:\/\//);
  }
});

test('the feed holds the newest 50 entries, newest first when every entry has a date; a changelog at the top gets rss.xml', async () => {
  const days = Array.from({ length: 60 }, (_, i) => new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10));
  // Oldest first, as some changelogs are written.
  const entries = days.map((day, i) => `## 1.${i}.0 (${day})\n\nRelease ${i}.\n`).join('\n');
  const dir = await siteOf({
    'plainnib.json': '{ "title": "Top", "url": "https://example.com" }',
    'index.md': `---\ntitle: Top\nlayout: changelog\n---\n\n${entries}`,
  });
  const { build } = await buildWith(dir);
  assert.deepEqual(build.notes, []);
  assert.equal(build.files.has('index/rss.xml'), false);
  const feed = readFeed(fileOf(build, 'rss.xml'));
  assert.equal(feed.title, 'Top');
  assert.equal(feed.link, 'https://example.com/');
  assert.equal(feed.self, 'https://example.com/rss.xml');
  assert.equal(feed.items.length, 50);
  assert.equal(feed.items[0]!.title, '1.59.0 (2026-03-01)');
  assert.equal(feed.items[0]!.link, 'https://example.com/#1590-2026-03-01');
  assert.equal(feed.items[49]!.title, '1.10.0 (2026-01-11)');
  const dates = feed.items.map((item) => Date.parse(item.pubDate ?? ''));
  assert.deepEqual(dates, [...dates].sort((a, b) => b - a));
  assert.match(fileOf(build, 'index.html'), /<link rel="alternate" type="application\/rss\+xml" title="Top" href="\/rss\.xml">/);
});

test('without "url" there is no feed, and the build says why', async () => {
  const dir = await siteOf({
    'plainnib.json': '{ "title": "No address" }',
    'news/changelog.md': '---\nlayout: changelog\n---\n\n## 1.0.0 (2026-12-01)\n\nFirst.\n',
  });
  const { build } = await buildWith(dir);
  assert.equal([...build.files.keys()].some((path) => path.endsWith('rss.xml')), false);
  assert.doesNotMatch(fileOf(build, 'news/changelog/index.html'), /application\/rss\+xml/);
  // The timeline doesn't need the address.
  assert.match(fileOf(build, 'news/changelog/index.html'), /<section class="changelog-entry">/);
  assert.ok(
    build.notes.includes('news/changelog.md is a changelog page, but gets no RSS feed: a feed needs full addresses, so add "url" to plainnib.json.'),
    build.notes.join('\n'),
  );
  assert.deepEqual(build.warnings, []);
});

test('each item of the feed holds only its own entry, not a # heading or text after it, nor the footnotes', async () => {
  const dir = await siteOf({
    'plainnib.json': '{ "title": "T", "url": "https://example.com/docs" }',
    'changelog.md': [
      '---',
      'layout: changelog',
      '---',
      '# Changelog',
      '',
      '## 3.0.0 (2026-03-01)',
      '',
      'Newest.',
      '',
      // HTML of its own that closes a <div> and a <section>, as the entry's own end does.
      '<div class="box"><section>Boxed</section></div>',
      '',
      '# Between',
      '',
      'Text under a top heading.',
      '',
      '## 2.0.0 (2026-02-01)',
      '',
      'New.',
      '',
      '## 1.0.0 (2026-01-01)',
      '',
      'Old.[^1]',
      '',
      '# Older releases',
      '',
      'See the archive.',
      '',
      '[^1]: A footnote.',
      '',
    ].join('\n'),
  });
  const { build } = await buildWith(dir);
  assert.deepEqual(build.warnings, []);
  const items = readFeed(fileOf(build, 'changelog/rss.xml')).items;
  assert.deepEqual(
    items.map((item) => item.title),
    ['3.0.0 (2026-03-01)', '2.0.0 (2026-02-01)', '1.0.0 (2026-01-01)'],
  );
  const [newest, middle, last] = items.map((item) => item.description ?? '');
  assert.equal(newest, '<p>Newest.</p><div class="box"><section>Boxed</section></div>');
  assert.equal(middle, '<p>New.</p>');
  assert.match(last!, /^<p>Old\.<sup><a href="https:\/\/example\.com\/docs\/changelog\/#user-content-fn-1"[^>]*>1<\/a><\/sup><\/p>$/);
  for (const item of items) assert.doesNotMatch(item.description ?? '', /Between|Older releases|archive|A footnote|<h1|<\/?section class|end of changelog entry/);
  // The page shows them all, in order.
  const html = prose(build, 'changelog/index.html');
  assert.match(html, /<\/div><!--end of changelog entry--><\/section>\n<h1 id="between">[^]*<\/div><!--end of changelog entry--><\/section>\n<h1 id="older-releases">[^]*<p>See the archive\.<\/p>\n<section data-footnotes/);
});

test('the feed keeps a style that sets more than CSS variables, and reads addresses in tags with < in a quoted value', () => {
  const page = 'https://example.com/docs/changelog/';
  assert.equal(
    feedHtml('<span style="--a:1; --b : 2;">x</span><span style="--a:1;color:red">y</span><span style="">z</span>', page),
    '<span>x</span><span style="--a:1;color:red">y</span><span style="">z</span>',
  );
  assert.equal(feedHtml('<img alt="a <b> c" src="shot.png">', page), '<img alt="a <b> c" src="https://example.com/docs/changelog/shot.png">');
});

test('the feed reads hostile HTML of a few hundred KB in well under a second', () => {
  const page = 'https://example.com/docs/changelog/';
  /** About 300 KB of a piece of HTML, over and over. */
  const many = (piece: string) => piece.repeat(Math.ceil(300_000 / piece.length));
  const entry = (heading: string, content = '') =>
    `<section class="changelog-entry"><h2 id="x">${heading}</h2><div class="changelog-content">${content}</div><!--end of changelog entry--></section>`;
  const cases: [string, () => unknown][] = [
    // Before, each `--a:` more doubled the time: 30 of them took 13 seconds.
    ['a style of variables that ends in something else', () => feedHtml(`<div style="${'--a:'.repeat(30)};c">x</div>`, page)],
    ['a long style of variables that ends in something else', () => feedHtml(`<div style="${many('--a:')};c">x</div>`, page)],
    // Before, 280 KB of this took 27 seconds.
    ['start tags that never close', () => feedHtml(many('<div a '), page)],
    ['quoted values that never close', () => feedHtml(many('<div a="'), page)],
    ['heading links that never close', () => feedHtml(many('<a class="anchor"'), page)],
    ['copy buttons that never close', () => feedHtml(many('<button type="button" class="code-copy">'), page)],
    ['styles in one tag that never closes', () => feedHtml(`<div${many(' style="')}`, page)],
    ['an entry of headings that never close', () => changelogEntries(`<section class="changelog-entry">${many('<h2 id="a">')}`)],
    ['entries that never end', () => changelogEntries(many('<section class="changelog-entry"><h2 id="a">'))],
    ['a heading full of heading links that never close', () => changelogEntries(entry(many('<a class="anchor"')))],
    ['a heading full of pictures that never close', () => changelogEntries(entry(`<img${many(' alt="x"')}`))],
    ['an entry full of ends that are not its own', () => changelogEntries(entry('x', many('</div></section>')))],
  ];
  for (const [label, run] of cases) {
    const started = performance.now();
    run();
    const ms = performance.now() - started;
    assert.ok(ms < within(250), `${label} took ${Math.round(ms)} ms`);
  }
});

// `releases`, against a fake GitHub that never touches the network.

interface Call {
  url: string;
  headers: Record<string, string>;
}

/** A fake `fetch` that answers each page of releases from `pages`, and notes every request. */
function fakeGitHub(pages: GitHubRelease[][], calls: Call[] = []): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    calls.push({ url: url.href, headers: Object.fromEntries(new Headers(init?.headers).entries()) });
    const page = Number(url.searchParams.get('page'));
    const next = page < pages.length ? { link: `<https://api.github.com/repositories/1/releases?per_page=100&page=${page + 1}>; rel="next"` } : {};
    return new Response(JSON.stringify(pages[page - 1] ?? []), { status: 200, headers: { 'content-type': 'application/json', ...next } });
  }) as typeof fetch;
}

/** A fake `fetch` that answers every request with one response. */
function answering(status: number, body: unknown, headers: Record<string, string> = {}): typeof fetch {
  return (async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } })) as typeof fetch;
}

const GENERATED_NOTES = [
  '<!-- Release notes generated using configuration in .github/release.yml at main -->',
  '',
  "## What's Changed",
  '### Fixes',
  '* Fix the search by @ann in https://github.com/acme/widgets/pull/12 <!-- a note to self -->',
  '',
  '<details>',
  '<summary>Screenshots</summary>',
  '',
  '<img src="https://example.com/x.png" onerror="alert(1)">',
  '</details>',
  '',
  'Inline <b>bold</b> HTML, and a [reference][docs].',
  '',
  '## New Contributors',
  '* @ann made their first contribution in https://github.com/acme/widgets/pull/12',
  '',
  '[docs]: https://example.com/docs',
  '',
  '**Full Changelog**: https://github.com/acme/widgets/compare/v1.0.0...v2.0.0',
].join('\r\n');

const RELEASES: GitHubRelease[][] = [
  [
    { name: 'Next one', tag_name: 'v3.0.0', draft: true, body: 'Not out yet.', published_at: null, created_at: '2026-12-08T09:00:00Z' },
    { name: '', tag_name: 'v2.1.0-beta.1', prerelease: true, body: 'Try it.', published_at: '2026-12-05T10:00:00Z' },
    { name: 'v2.0.0', tag_name: 'v2.0.0', body: GENERATED_NOTES, published_at: '2026-12-01T10:00:00Z' },
  ],
  [{ name: null, tag_name: 'v1.0.0', body: null, published_at: '2026-01-02T23:30:00Z' }],
];

test('releases reads every page from GitHub and saves a changelog page, newest first', async () => {
  const calls: Call[] = [];
  const out = join(scratch, 'releases', 'docs', 'changelog.md');
  const saved = await saveReleases('acme/widgets', { out, fetch: fakeGitHub(RELEASES, calls), env: {} });
  assert.deepEqual(calls.map((call) => call.url), [
    'https://api.github.com/repos/acme/widgets/releases?per_page=100&page=1',
    'https://api.github.com/repos/acme/widgets/releases?per_page=100&page=2',
  ]);
  for (const call of calls) assert.deepEqual(call.headers, { 'user-agent': 'plainnib', accept: 'application/vnd.github+json' });
  assert.deepEqual({ ...saved, markdown: undefined }, { repo: 'acme/widgets', markdown: undefined, count: 3, drafts: 1, notes: [] });

  const markdown = await readFile(out, 'utf8');
  assert.equal(markdown, saved.markdown);
  assert.equal(
    markdown.split('\n## ')[0],
    '---\ntitle: Changelog\nlayout: changelog\n---\n\n' +
      '<!-- Written by plainnib releases from github.com/acme/widgets. Running it again replaces this file, so change the releases on GitHub instead. -->\n',
  );
  // Drafts are left out; a release without a name goes by its tag; a pre-release says so.
  assert.deepEqual([...markdown.matchAll(/^## (.*)$/gm)].map((match) => match[1]), ['v2.1.0-beta.1 (2026-12-05)', 'v2.0.0 (2026-12-01)', 'v1.0.0 (2026-01-02)']);
  assert.doesNotMatch(markdown, /Not out yet/);
  assert.match(markdown, /## v2\.1\.0-beta\.1 \(2026-12-05\)\n\n\*\*Pre-release\*\*\n\nTry it\.\n\n## v2\.0\.0/);

  // GitHub's headings move down two levels, so they stay inside their release's entry.
  const entry = markdown.split('\n## ')[2]!;
  assert.match(entry, /^v2\.0\.0 \(2026-12-01\)\n\n#### What's Changed\n\n##### Fixes\n\n- Fix the search by @ann in <https:\/\/github\.com\/acme\/widgets\/pull\/12>\n/);
  assert.match(entry, /\n#### New Contributors\n/);
  // Comments are dropped, other HTML shows as written, and the reference link carries its address.
  assert.doesNotMatch(entry, /<!--|note to self|Release notes generated/);
  // Each block of HTML is a paragraph of text, keeping its lines; the `\:` keeps the address from becoming a link.
  assert.match(entry, /\n\\<details>\\\n\\<summary>Screenshots\\<\/summary>\n\n\\<img src="https\\:\/\/example\.com\/x\.png" onerror="alert\(1\)">\\\n\\<\/details>\n/);
  assert.match(entry, /Inline \\<b>bold\\<\/b> HTML, and a \[reference]\(https:\/\/example\.com\/docs\)\./);
  assert.doesNotMatch(entry, /^\[docs]:/m);

  // The page it saves builds, with the HTML as text and GitHub's headings inside the entry.
  const dir = await siteOf({ 'plainnib.json': '{ "title": "Widgets", "url": "https://example.com/" }', 'changelog.md': markdown });
  const { build } = await buildWith(dir);
  assert.deepEqual(build.warnings, []);
  const html = prose(build, 'changelog/index.html');
  assert.doesNotMatch(html, /<details>|<img src="https:\/\/example\.com\/x\.png"|<b>/);
  assert.match(html, /&#x3C;details>/);
  const second = html.split('<section class="changelog-entry">')[2]!;
  assert.match(second, /<h2 id="v200-2026-12-01">[^]*<h4 id="whats-changed">What's Changed[^]*<h4 id="new-contributors">/);
  assert.equal(readFeed(fileOf(build, 'changelog/rss.xml')).items.length, 3);

  // A file releases wrote can be written again.
  await saveReleases('https://github.com/acme/widgets', { out, fetch: fakeGitHub(RELEASES), env: {} });
});

test('releases sends a token only when --token-env names a variable that is set, and never shows it', async () => {
  const calls: Call[] = [];
  const env = { PLAINNIB_TEST_TOKEN: ' sekrit-value \n' };
  await saveReleases('acme/widgets', { tokenEnv: 'PLAINNIB_TEST_TOKEN', env, fetch: fakeGitHub(RELEASES, calls) });
  assert.equal(calls.length, 2);
  for (const call of calls) assert.equal(call.headers.authorization, 'Bearer sekrit-value');

  calls.length = 0;
  const unset = await saveReleases('acme/widgets', { tokenEnv: 'PLAINNIB_TEST_TOKEN', env: {}, fetch: fakeGitHub(RELEASES, calls) });
  assert.ok(calls.every((call) => !('authorization' in call.headers)));
  assert.deepEqual(unset.notes, ['PLAINNIB_TEST_TOKEN is not set, so GitHub is asked without a token.']);

  for (const name of ['ghp_abcdef0123456789', 'github_pat_11ABC', 'not a name']) {
    await assert.rejects(saveReleases('acme/widgets', { tokenEnv: name, env: {}, fetch: fakeGitHub(RELEASES) }), (error: Error) => {
      assert.equal(error.message, '--token-env takes the name of an environment variable, such as GITHUB_TOKEN, not the token itself.');
      return true;
    });
  }
  await assert.rejects(saveReleases('acme/widgets', { tokenEnv: 'T', env: { T: 'two words' }, fetch: fakeGitHub(RELEASES) }), /^Error: The value of T has a space/);
});

test('releases stops at 1,000 releases and says there are more', async () => {
  const calls: Call[] = [];
  const page = Array.from({ length: 100 }, (_, i): GitHubRelease => ({ tag_name: `v0.${i}`, published_at: '2026-01-01T00:00:00Z' }));
  const saved = await saveReleases('acme/widgets', { fetch: fakeGitHub(Array.from({ length: 20 }, () => page), calls), env: {} });
  assert.equal(calls.length, 10);
  assert.equal(saved.count, MOST_RELEASES);
  assert.deepEqual(saved.notes, ['acme/widgets has more than 1,000 releases; the newest 1,000 are saved.']);
});

test('releases refuses a file it did not write and a file that is not .md, before asking GitHub', async () => {
  let asked = false;
  const fetch = (async () => {
    asked = true;
    throw new Error('no network in tests');
  }) as typeof fetch;
  const handwritten = join(scratch, 'handwritten.md');
  const words = '---\ntitle: Changelog\nlayout: changelog\n---\n\n## 1.0.0\n\nWritten by hand.\n';
  await writeFile(handwritten, words);
  await assert.rejects(saveReleases('acme/widgets', { out: handwritten, fetch, env: {} }), (error: Error) => {
    assert.equal(error.message, `${handwritten} wasn't written by plainnib releases, so it is left as it is. Name another file, or move this one away first.`);
    return true;
  });
  assert.equal(await readFile(handwritten, 'utf8'), words);
  for (const out of ['changelog.mdx', 'changelog.txt', 'changelog']) {
    await assert.rejects(saveReleases('acme/widgets', { out: join(scratch, out), fetch, env: {} }), /^Error: -o must name a \.md file, such as changelog\.md/);
  }
  assert.equal(asked, false);
});

test('releases explains in plain words what went wrong', async () => {
  await assert.rejects(saveReleases('acme widgets', { fetch: fakeGitHub(RELEASES) }), (error: Error) => {
    assert.equal(error.message, '"acme widgets" isn\'t a GitHub repository. Give its owner and name, as in plainnib releases thepixelme/plainnib');
    return true;
  });
  for (const bad of ['acme', 'acme/widgets/extra', '-acme/widgets', 'acme/..']) {
    await assert.rejects(saveReleases(bad, { fetch: fakeGitHub(RELEASES) }), /isn't a GitHub repository/);
  }
  await assert.rejects(
    saveReleases('acme/gone', { fetch: answering(404, { message: 'Not Found' }), env: {} }),
    /^Error: GitHub has no repository acme\/gone, or it is private\. For a private repository, pass a token with --token-env GITHUB_TOKEN\.$/,
  );
  await assert.rejects(
    saveReleases('acme/gone', { fetch: answering(404, { message: 'Not Found' }), tokenEnv: 'T', env: { T: 'x' } }),
    /^Error: GitHub has no repository acme\/gone that this token can see\.$/,
  );
  const reset = String(Date.UTC(2026, 11, 9, 14, 5) / 1000);
  await assert.rejects(
    saveReleases('acme/widgets', { fetch: answering(403, { message: 'API rate limit exceeded for 1.2.3.4.' }, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': reset }), env: {} }),
    /^Error: GitHub's rate limit is used up\. Try again after 14:05 UTC\. A token raises the limit from 60 requests an hour to 5,000: pass one with --token-env GITHUB_TOKEN\.$/,
  );
  await assert.rejects(saveReleases('acme/widgets', { fetch: answering(401, { message: 'Bad credentials' }), tokenEnv: 'T', env: { T: 'x' } }), /^Error: GitHub didn't accept the token \(HTTP 401\)/);
  await assert.rejects(saveReleases('acme/widgets', { fetch: answering(500, { message: 'Server \u001b[31mError.' }), env: {} }), /^Error: GitHub answered with HTTP 500: Server \[31mError\.$/);
  await assert.rejects(saveReleases('acme/widgets', { fetch: answering(200, { message: 'not a list' }), env: {} }), /^Error: GitHub's answer for acme\/widgets's releases isn't a list\.$/);
  const offline = (async () => {
    throw new TypeError('fetch failed', { cause: new Error('getaddrinfo ENOTFOUND api.github.com') });
  }) as typeof fetch;
  await assert.rejects(saveReleases('acme/widgets', { fetch: offline, env: {} }), /^Error: Couldn't reach GitHub: getaddrinfo ENOTFOUND api\.github\.com$/);
});

/** Runs `plainnib` and collects what it prints. Only cases that stop before GitHub is asked run this way. */
function runCli(args: string[]): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, [CLI, ...args]);
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => (stdout += chunk));
    child.stderr.on('data', (chunk: Buffer) => (stderr += chunk));
    child.on('error', fail);
    child.on('close', (code) => done({ code, stdout, stderr }));
  });
}

test('plainnib releases gives plain errors from the command line', async () => {
  const handwritten = join(scratch, 'cli-handwritten.md');
  await writeFile(handwritten, '# Changelog\n\nBy hand.\n');
  const cases: [string[], string][] = [
    [['releases'], "error: Give the repository's owner and name, as in plainnib releases thepixelme/plainnib\n"],
    [['releases', 'not a repo'], '"not a repo" isn\'t a GitHub repository'],
    [['releases', 'acme/widgets', '-o', join(scratch, 'out.mdx')], 'error: -o must name a .md file'],
    [['releases', 'acme/widgets', '-o', handwritten], "wasn't written by plainnib releases, so it is left as it is."],
  ];
  for (const [args, message] of cases) {
    const run = await runCli(args);
    assert.equal(run.code, 1, run.stderr);
    assert.equal(run.stdout, '');
    assert.ok(run.stderr.includes(message), run.stderr);
  }
  const help = await runCli(['--help']);
  assert.match(help.stdout, /plainnib releases <owner\/repo>/);
  assert.match(help.stdout, /--token-env <VAR>/);
  assert.match(help.stdout, /Docs: https:\/\/www\.plainnib\.com$/m);
});
