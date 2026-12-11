import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import type MiniSearch from 'minisearch';
import { buildSite, writeSite, type PagesFile, type SiteBuild } from '../src/build.ts';
import { buildSearchFile, loadSearchFile, makeSnippet, type SearchFile } from '../src/search/index.ts';
import { browser } from './browser-search.ts';

const SAMPLE = new URL('./fixtures/sample/', import.meta.url).pathname;
let build: SiteBuild;
const text = (path: string) => {
  const data = build.files.get(path)?.data;
  assert.ok(data !== undefined, `${path} was not built`);
  return String(data);
};

before(async () => {
  build = await buildSite(SAMPLE);
});

test('every page gets an HTML file and a Markdown copy, plus the site files', () => {
  for (const path of [
    'index.html',
    'getting-started/index.html',
    'guides/index.html',
    'guides/setup/index.html',
    'guides/deploy/index.html',
    'index.md',
    'getting-started.md',
    'guides.md',
    'guides/setup.md',
    '404.html',
    '.nojekyll',
    'llms.txt',
    'llms-full.txt',
    '_plainnib/pages.json',
    '_plainnib/search.json',
    '_plainnib/style.css',
    '_plainnib/app.js',
    '_plainnib/minisearch.js',
    'img/logo.svg',
  ]) {
    assert.ok(build.files.has(path), `missing ${path}`);
  }
  assert.ok(!build.files.has('guides/draft.md'), 'drafts are left out');
  assert.ok(!build.files.has('plainnib.json'), 'the settings file is not published');
  assert.ok(!build.files.has('guides/_meta.json'), '_meta.json is not published');
});

test('links and site files follow the sub-path in the site URL', () => {
  const html = text('guides/setup/index.html');
  assert.match(html, /<html lang="en" data-base="\/docs\/">/);
  assert.match(html, /href="\/docs\/_plainnib\/style\.css"/);
  assert.match(html, /<link rel="alternate" type="text\/markdown" href="\/docs\/guides\/setup\.md">/);
  assert.match(html, /<link rel="canonical" href="https:\/\/example\.com\/docs\/guides\/setup\/">/);
  assert.match(html, /<a href="\/docs\/guides\/setup\/" aria-current="page">Setup<\/a>/);
  assert.match(html, /<meta name="generator" content="plainnib">/);
  assert.match(html, /<footer class="footer">Built with <a href="https:\/\/github\.com\/thepixelme\/plainnib">plainnib<\/a><\/footer>/);
  assert.match(html, /rel="prev" href="\/docs\/guides\/"/);
  assert.match(html, /rel="next" href="\/docs\/guides\/deploy\/"/);
  assert.deepEqual(build.warnings, ['guides/setup.md:37 links to missing.md, but there is no such page (or it is a draft)']);
});

test('pages.json lists every page in sidebar order with full URLs', () => {
  const site = JSON.parse(text('_plainnib/pages.json')) as PagesFile;
  assert.equal(site.version, 1);
  assert.equal(site.url, 'https://example.com/docs/');
  assert.deepEqual(
    site.pages.map((page) => [page.path, page.url, page.markdown, page.section]),
    [
      ['', 'https://example.com/docs/', 'index.md', ''],
      ['getting-started', 'https://example.com/docs/getting-started/', 'getting-started.md', ''],
      ['guides', 'https://example.com/docs/guides/', 'guides.md', 'Guides'],
      ['guides/setup', 'https://example.com/docs/guides/setup/', 'guides/setup.md', 'Guides'],
      ['guides/deploy', 'https://example.com/docs/guides/deploy/', 'guides/deploy.md', 'Guides'],
    ],
  );
});

test('llms.txt has one section per top-level folder, with full Markdown URLs', () => {
  assert.equal(
    text('llms.txt'),
    [
      '# Sample Docs',
      '',
      '> A small site used by the tests.',
      '',
      '## Docs',
      '',
      '- [Welcome](https://example.com/docs/index.md): Start here.',
      '- [Getting started](https://example.com/docs/getting-started.md)',
      '',
      '## Guides',
      '',
      '- [Guides, every page in one file](https://example.com/docs/guides/llms-full.txt): the whole section as Markdown',
      '- [Guides overview](https://example.com/docs/guides.md)',
      '- [Setup](https://example.com/docs/guides/setup.md): Set up the sample project.',
      '- [Deploy](https://example.com/docs/guides/deploy.md)',
      '',
    ].join('\n'),
  );
  const full = text('llms-full.txt');
  assert.match(full, /^# Sample Docs\n/);
  assert.match(full, /# Deploy\n\nURL: https:\/\/example\.com\/docs\/guides\/deploy\/\n\nUpload the `dist` folder anywhere\./);
  assert.ok(full.indexOf('# Welcome') < full.indexOf('# Setup'), 'pages follow the sidebar order');
});

test('the search index finds sections and links straight to the heading', () => {
  const search = loadSearchFile(JSON.parse(text('_plainnib/search.json')));
  const [first] = search.search('configure', 5);
  assert.equal(first?.path, 'guides/setup');
  assert.equal(first?.url, '/docs/guides/setup/#configure');
  assert.equal(search.search('deplay', 5)[0]?.path, 'guides/deploy', 'small typos still match');
  assert.equal(search.search('confi', 5)[0]?.path, 'guides/setup', 'prefixes match');
});

test("the site's MiniSearch starts with MiniSearch's licence, then is its file as it is, and searches", async () => {
  const served = build.files.get('_plainnib/minisearch.js')?.data;
  assert.ok(served instanceof Uint8Array);
  const script = Buffer.from(served);
  const licence = (await readFile(new URL('../../LICENSE.txt', import.meta.resolve('minisearch')), 'utf8')).trim();
  const end = script.indexOf('\n*/\n') + 4;
  const comment = script.subarray(0, end).toString();
  assert.match(comment, /^\/\*!\nMiniSearch \d+\.\d+\.\d+, under this licence, from its file LICENSE\.txt:\n\n/);
  assert.ok(comment.endsWith(`\n\n${licence}\n*/\n`), comment);
  assert.ok(script.subarray(end).equals(await readFile(new URL(import.meta.resolve('minisearch')))), 'the rest is MiniSearch byte for byte');
  // The browser imports it as app.js does, and searches the index with it.
  const { default: Served } = (await import(`data:text/javascript;base64,${script.toString('base64')}`)) as { default: typeof MiniSearch };
  const file = JSON.parse(text('_plainnib/search.json')) as SearchFile;
  const search = browser();
  const index = Served.loadJS(file.index, { ...file.options, tokenize: search.searchTerms, searchOptions: file.searchOptions });
  assert.equal(search.searchHere(index, 'configure', '', 5)[0]?.url, '/docs/guides/setup/#configure');
});

test('snippets centre on the match', () => {
  const textBody = `${'word '.repeat(80)}needle ${'more '.repeat(80)}`;
  const snippet = makeSnippet(textBody, ['needle'], 60);
  assert.ok(snippet.startsWith('…') && snippet.endsWith('…'));
  assert.ok(snippet.includes('needle'));
  assert.equal(makeSnippet('short', ['x']), 'short');
  const file = buildSearchFile([{ id: 0, path: 'a', anchor: '', title: 'A', heading: '', url: '/a/', text: 'hello' }]);
  assert.equal(loadSearchFile(file).search('hello', 1)[0]?.snippet, 'hello');
});

test('credit: false removes the footer credit and the generator tag; no url falls back to paths', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'plainnib-'));
  try {
    await writeFile(join(dir, 'plainnib.json'), '{ "title": "Plain", "credit": false }');
    await writeFile(join(dir, 'index.md'), '# Home\n\n[Other](other.md)');
    await writeFile(join(dir, 'other.md'), '# Other');
    const plain = await buildSite(dir);
    const html = String(plain.files.get('index.html')?.data);
    assert.doesNotMatch(html, /Built with/);
    assert.doesNotMatch(html, /name="generator"/);
    assert.match(String(plain.files.get('index.md')?.data), /\[Other\]\(\/other\.md\)/);
    assert.match(String(plain.files.get('llms.txt')?.data), /- \[Other\]\(\/other\.md\)/);
    assert.match(plain.notes.join('\n'), /has no "url"/);
    assert.doesNotMatch(plain.warnings.join('\n'), /has no "url"/, 'a site without a url still passes --strict');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('llms.txt and llms-full.txt write titles and descriptions as text, so none can make a link or a heading of its own', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'plainnib-'));
  const evil = 'x](javascript:alert(1)) [y <b>z</b>\n# Not a heading';
  try {
    await writeFile(join(dir, 'plainnib.json'), JSON.stringify({ title: `Site ${evil}`, description: evil }));
    await writeFile(join(dir, 'index.md'), `---\ntitle: ${JSON.stringify(`Home ${evil}`)}\ndescription: ${JSON.stringify(evil)}\n---\n\nHi.\n`);
    await mkdir(join(dir, 'part'));
    await writeFile(join(dir, 'part', '_meta.json'), JSON.stringify({ title: `Part ${evil}` }));
    await writeFile(join(dir, 'part', 'a.md'), '---\ntitle: "C# & .NET: 1. Steps"\ndescription: Set up the sample project.\n---\n\nText.\n');
    const site = await buildSite(dir);
    const llms = String(site.files.get('llms.txt')?.data);
    const full = String(site.files.get('llms-full.txt')?.data);
    const part = String(site.files.get('part/llms-full.txt')?.data);
    const escaped = 'x]\\(javascript:alert(1)) \\[y \\<b>z\\</b> # Not a heading';
    assert.equal(
      llms,
      [
        `# Site ${escaped}`,
        '',
        `> ${escaped}`,
        '',
        '## Docs',
        '',
        `- [Home x\\](javascript:alert(1)) \\[y \\<b>z\\</b> # Not a heading](/index.md): ${escaped}`,
        '',
        `## Part ${escaped}`,
        '',
        `- [Part x\\](javascript:alert(1)) \\[y \\<b>z\\</b> # Not a heading, every page in one file](/part/llms-full.txt): the whole section as Markdown`,
        '- [C# & .NET: 1. Steps](/part/a.md): Set up the sample project.',
        '',
      ].join('\n'),
    );
    assert.match(full, new RegExp(`^# Site ${escaped.replace(/[\\[\]().*+?^$|]/g, '\\$&')}\n`));
    assert.match(full, /\n# Home x\]\\\(javascript:alert\(1\)\) \\\[y \\<b>z\\<\/b> # Not a heading\n\nURL: \/\n\n> x\]\\\(javascript/);
    assert.match(part, /^# Site [^\n]*: Part x\]\\\(javascript:alert\(1\)\) [^\n]*\n\n> [^\n]*\n\nEvery page of the "Part x\]\\\(javascript/);
    assert.match(part, /\n# C# & \.NET: 1\. Steps\n/, 'a title with nothing to escape reads as it did');
    for (const file of [llms, full, part]) assert.doesNotMatch(file, /(?<!\\)\]\(javascript|^# Not a heading|(?<!\\)<b>/m);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

let out: string;
before(async () => {
  out = await mkdtemp(join(tmpdir(), 'plainnib-out-'));
});
after(async () => {
  await rm(out, { recursive: true, force: true });
});

test('writeSite writes the files and only replaces an earlier build', async () => {
  const target = join(out, 'dist');
  await writeSite(build, target);
  assert.match(await readFile(join(target, 'guides', 'setup', 'index.html'), 'utf8'), /<h1>Setup<\/h1>/);
  assert.equal(await readFile(join(target, 'img', 'logo.svg'), 'utf8'), String(await readFile(join(SAMPLE, 'img', 'logo.svg'))));
  await writeSite(build, target); // an earlier build is replaced
  const other = join(out, 'other');
  await mkdir(other);
  await writeFile(join(other, 'notes.txt'), 'keep me');
  await assert.rejects(writeSite(build, other), /already has files that plainnib didn't make/);
  assert.equal(await readFile(join(other, 'notes.txt'), 'utf8'), 'keep me');
  await assert.rejects(writeSite(build, join(SAMPLE, '..')), /holds the content folder/);
});

test('writeSite refuses a file that would land outside the output folder, before writing anything', async () => {
  for (const path of ['../escaped.txt', 'a/../../escaped.txt']) {
    const target = join(out, `escape-${Math.random().toString(36).slice(2)}`);
    const files = new Map([...build.files, [path, { data: 'x' }]]);
    await assert.rejects(writeSite({ ...build, files }, target), {
      message: `The build would write "${path}" outside the output folder ${target}, so nothing was written.`,
    });
    await assert.rejects(readdir(target), { code: 'ENOENT' });
  }
  await assert.rejects(readFile(join(out, 'escaped.txt')), { code: 'ENOENT' });
});
