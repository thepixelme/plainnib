import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { buildSite } from '../src/build.ts';
import { siteUrls, type SiteConfig } from '../src/config.ts';
import { parsePage, type Page } from '../src/content/load.ts';
import { decodeReferences, resolveLink, type LinkTargets } from '../src/markdown/links.ts';
import { MarkdownRenderer } from '../src/markdown/render.ts';
import { isScriptUrl } from '../src/util.ts';

const config = (url?: string): SiteConfig => ({ title: 'T', description: '', url, credit: true });

function targets(url?: string): LinkTargets {
  const pages = ['index.md', 'guides/index.md', 'guides/setup.md', 'faq.md'].map((file) => parsePage(file, 'x') as Page);
  return {
    byFile: new Map(pages.map((page) => [page.file, page])),
    byPath: new Map(pages.map((page) => [page.path, page])),
    assets: new Set(['img/logo.png']),
    urls: siteUrls(config(url)),
  };
}

test('links to .md files become page links, and Markdown copy links', () => {
  const t = targets('https://example.com/docs/');
  const pick = (link: ReturnType<typeof resolveLink>) =>
    link && { html: link.html, markdown: link.markdown, page: link.page?.path, fragment: link.fragment };
  assert.deepEqual(pick(resolveLink('setup.md#install', 'guides/index.md', t)), {
    html: '/docs/guides/setup/#install',
    markdown: 'https://example.com/docs/guides/setup.md#install',
    page: 'guides/setup',
    fragment: 'install',
  });
  assert.deepEqual(pick(resolveLink('../index.md', 'guides/setup.md', t)), {
    html: '/docs/',
    markdown: 'https://example.com/docs/index.md',
    page: '',
    fragment: undefined,
  });
  assert.equal(resolveLink('/faq.md', 'guides/setup.md', t)?.html, '/docs/faq/');
});

test('relative file links are made from the site root, because pages sit a folder deeper', () => {
  const t = targets();
  assert.equal(resolveLink('../img/logo.png', 'guides/setup.md', t)?.html, '/img/logo.png');
  assert.equal(resolveLink('img/logo.png?v=2', 'index.md', t)?.html, '/img/logo.png?v=2');
  assert.equal(resolveLink('./setup', 'guides/index.md', t)?.html, '/guides/setup/');
});

test('broken links are reported; full URLs and fragments are left alone', () => {
  const t = targets();
  assert.match(resolveLink('nope.md', 'index.md', t)?.broken ?? '', /no such page/);
  assert.match(resolveLink('img/none.png', 'index.md', t)?.broken ?? '', /no such file/);
  assert.equal(resolveLink('https://example.com', 'index.md', t), undefined);
  assert.equal(resolveLink('mailto:a@example.com', 'index.md', t), undefined);
  assert.equal(resolveLink('#top', 'index.md', t), undefined);
  assert.equal(resolveLink('../../outside.md', 'index.md', t), undefined);
});

const renderer = new MarkdownRenderer();
after(() => renderer.dispose());

test('a page renders with heading ids, a table of contents, sections and highlighted code', async () => {
  const page = parsePage(
    'guides/setup.md',
    [
      '---',
      'description: How to set up.',
      '---',
      '# Setup',
      '',
      'Intro with a [link](../faq.md) and ![logo](../img/logo.png).',
      '',
      '## Install it',
      '',
      '```js',
      'const a = 1;',
      '```',
      '',
      '### Install it',
      '',
      '| A | B |',
      '|---|---|',
      '| 1 | 2 |',
      '',
      '<img src="../img/logo.png">',
    ].join('\n'),
  ) as Page;
  const warnings: string[] = [];
  const out = await renderer.render(page, targets('https://example.com/'), (w) => warnings.push(w));
  assert.deepEqual(warnings, []);
  assert.deepEqual(
    out.toc.map((h) => `${h.depth}:${h.id}`),
    ['2:install-it', '3:install-it-1'],
  );
  assert.match(out.html, /<h2 id="install-it">Install it<a class="anchor" href="#install-it"/);
  assert.match(out.html, /<a href="\/faq\/">link<\/a>/);
  assert.match(out.html, /<img src="\/img\/logo.png" alt="logo" loading="lazy" decoding="async">/);
  assert.match(out.html, /<pre class="shiki[^"]*"[^>]*><code><span class="line">/);
  assert.match(out.html, /<div class="table-wrap"><table>/);
  assert.match(out.html, /<img src="\/img\/logo.png">/);
  assert.deepEqual(
    out.sections.map((s) => [s.id, s.heading]),
    [
      ['', ''],
      ['install-it', 'Install it'],
      ['install-it-1', 'Install it'],
    ],
  );
  assert.equal(out.sections[1]?.text, 'const a = 1;');
  assert.ok(out.markdown.startsWith('# Setup\n\n> How to set up.\n\n'));
  assert.match(out.markdown, /\[link\]\(https:\/\/example\.com\/faq\.md\)/);
  assert.match(out.markdown, /!\[logo\]\(https:\/\/example\.com\/img\/logo\.png\)/);
  assert.match(out.markdown, /<img src="https:\/\/example\.com\/img\/logo\.png">/);
  assert.match(out.markdown, /```js\nconst a = 1;\n```/);
});

test('raw HTML is kept, unknown code languages show as plain text, and broken links warn', async () => {
  const page = parsePage('index.md', '<div class="note">Hi</div>\n\n```nosuchlang\nx\n```\n\n[gone](gone.md)') as Page;
  const warnings: string[] = [];
  const out = await renderer.render(page, targets(), (w) => warnings.push(w));
  assert.match(out.html, /<div class="note">Hi<\/div>/);
  assert.match(out.html, /<pre class="shiki/);
  assert.deepEqual(warnings, ['index.md:7 links to gone.md, but there is no such page (or it is a draft)']);
});

test('javascript: addresses are found in any case, behind spaces and control characters, and spelled with references', () => {
  for (const url of ['javascript:alert(1)', 'JavaScript:x', '  javascript:x', '\u0001\u0010 javascript:x', 'java\tscr\nipt:x', '\njavascript:x']) {
    assert.equal(isScriptUrl(url), true, JSON.stringify(url));
  }
  for (const url of ['https://example.com/javascript:x', 'guides/javascript.md', '#javascript:x', 'xjavascript:x', '\u00a0javascript:x']) {
    assert.equal(isScriptUrl(url), false, JSON.stringify(url));
  }
  assert.equal(decodeReferences('&#106;ava&#x73;cript&colon;x&Tab;&#106'), 'javascript:x\tj');
  assert.equal(resolveLink('javascript:alert(1)', 'index.md', targets())?.refused, true);
});

test('javascript: links are not linked, in Markdown and raw HTML, and each is a warning at its line', async () => {
  const page = parsePage(
    'index.md',
    [
      '[a](javascript:alert(1)) and ![c](JAVASCRIPT:x) and <javascript:alert(1)>', // line 1
      '',
      'A [reference][ref] and [fine](faq.md).', // line 3
      '',
      '<a href="  javascript:alert(1)">e</a>', // line 5
      '',
      '<p><a href=javascript:alert(1)>f</a> <a href=faq.md>fine</a></p>', // line 7
      '',
      '<a href="&#106;avascript:alert(1)" title="g">g</a>', // line 9
      '',
      '<img src="java&#x09;script&colon;x" alt="h"> <svg><a xlink:href="javascript:x">i</a></svg>', // line 11
      '',
      '[ref]: javascript:void(0)', // line 13
    ].join('\n'),
  ) as Page;
  const warnings: string[] = [];
  const out = await renderer.render(page, targets('https://example.com/'), (w) => warnings.push(w));
  const refused = 'has a javascript: link, which would run code, so it is not linked';
  assert.deepEqual(warnings, [
    `index.md:1 ${refused}`,
    `index.md:1 ${refused}`,
    `index.md:1 ${refused}`,
    `index.md:5 ${refused}`,
    `index.md:7 ${refused}`,
    `index.md:9 ${refused}`,
    `index.md:11 ${refused}`,
    `index.md:11 ${refused}`,
    `index.md:13 ${refused}`,
  ]);
  // No address is left that names a script, plainly or spelled with references.
  assert.doesNotMatch(out.html, /\s(?:xlink:)?(?:href|src)=(?:"[^"]*|[^\s>]*)(?:script|&#)/i);
  assert.match(out.html, /<p><a>a<\/a> and <img alt="c" loading="lazy" decoding="async"> and <a>javascript:alert\(1\)<\/a><\/p>/, 'an autolink keeps its text, unlinked');
  assert.match(out.html, /A <a>reference<\/a> and <a href="\/faq\/">fine<\/a>\./);
  assert.match(out.html, /<a>e<\/a>/);
  assert.match(out.html, /<p><a>f<\/a> <a href="\/faq\/">fine<\/a><\/p>/, 'addresses without quotes are read too');
  assert.match(out.html, /<a title="g">g<\/a>/);
  assert.match(out.html, /<img alt="h"> <svg><a>i<\/a><\/svg>/);
  assert.equal(
    out.markdown,
    [
      '# Home',
      '',
      'a and c and javascript:alert(1)',
      '',
      'A [reference][ref] and [fine](https://example.com/faq.md).',
      '',
      '<a>e</a>',
      '',
      '<p><a>f</a> <a href="https://example.com/faq.md">fine</a></p>',
      '',
      '<a title="g">g</a>',
      '',
      '<img alt="h"> <svg><a>i</a></svg>',
      '',
      '[ref]: <>',
      '',
    ].join('\n'),
  );
});

test('javascript: links in the folder file, a home page button or the settings are refused too', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'plainnib-js-'));
  try {
    await mkdir(join(dir, 'guides'));
    await writeFile(join(dir, 'guides', '_meta.json'), '{ "pages": ["[Run](javascript:alert(1))", "a"] }');
    await writeFile(join(dir, 'guides', 'a.md'), '# A\n');
    await writeFile(join(dir, 'index.md'), '---\nlayout: home\nactions:\n  - { text: Go, href: "javascript:alert(1)" }\n  - { text: A, href: guides/a.md }\n---\n# Home\n');
    const site = await buildSite(dir);
    assert.deepEqual(site.warnings, [
      'guides/_meta.json: the link "Run" is a javascript: link, which would run code, so it is left out.',
      'index.md: a button has a javascript: link, which would run code, so it is not linked.',
    ]);
    const home = String(site.files.get('index.html')?.data);
    assert.doesNotMatch(home, /javascript/i);
    assert.match(home, /<p class="hero-actions"><a class="button primary" href="\/guides\/a\/">A<\/a><\/p>/);
    for (const settings of ['{ "links": [{ "text": "Run", "href": " javascript:alert(1)" }] }', '{ "banner": { "text": "Hi", "href": "JavaScript:x" } }', '{ "github": "javascript:x" }']) {
      await writeFile(join(dir, 'plainnib.json'), settings);
      await assert.rejects(buildSite(dir), /plainnib\.json: a link in the settings is a javascript: link/, settings);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
