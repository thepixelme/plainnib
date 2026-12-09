import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { siteUrls, type SiteConfig } from '../src/config.ts';
import { parsePage, type Page } from '../src/content/load.ts';
import { resolveLink, type LinkTargets } from '../src/markdown/links.ts';
import { MarkdownRenderer } from '../src/markdown/render.ts';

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
  assert.match(out.html, /<img src="\/img\/logo.png" alt="logo">/);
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
