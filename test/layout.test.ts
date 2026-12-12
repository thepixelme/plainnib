import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { before, test } from 'node:test';
import { buildSite, type SiteBuild } from '../src/build.ts';
import { loadConfig, siteUrls } from '../src/config.ts';
import { accentWarnings, contrast } from '../src/theme/colour.ts';

const TABS = new URL('./fixtures/tabs/', import.meta.url).pathname;
let build: SiteBuild;
const html = (path: string) => {
  const data = build.files.get(path)?.data;
  assert.ok(data !== undefined, `${path} was not built`);
  return String(data);
};

before(async () => {
  build = await buildSite(TABS);
});

/** Loads settings from a temporary folder holding only `plainnib.json`. */
async function configFrom(settings: unknown) {
  const dir = await mkdtemp(join(tmpdir(), 'plainnib-config-'));
  try {
    await writeFile(join(dir, 'plainnib.json'), JSON.stringify(settings));
    return await loadConfig(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test('breadcrumbs list the folders above a page, linking those with an index page', () => {
  assert.match(
    html('help/faq/q1/index.html'),
    /<nav class="breadcrumbs" aria-label="Breadcrumbs"><ol><li><a href="\/help\/">Help center<\/a><\/li><li><span>Faq<\/span><\/li><\/ol><\/nav>/,
  );
  assert.doesNotMatch(html('help/index.html'), /class="breadcrumbs"/, "a folder's own page doesn't list the folder");
  assert.doesNotMatch(html('status/index.html'), /class="breadcrumbs"/, 'top-level pages have none');
});

test('header links appear in the header and, for phones, in the menu', () => {
  const page = html('status/index.html');
  assert.match(page, /<nav class="nav-links" aria-label="Links"><a href="https:\/\/example\.com\/blog">Blog<\/a><a href="\/status\/">Status<\/a><\/nav>/);
  assert.match(page, /<ul class="sidebar-extra"><li><a href="https:\/\/example\.com\/blog">Blog<\/a><\/li>/);
});

test('the banner shows on every page, with a close button when it has an id', () => {
  for (const path of ['index.html', 'help/orders/index.html', '404.html']) {
    assert.match(html(path), /<div class="banner" data-banner="v2"><p><a href="\/changelog\/">Version 2 is out\.<\/a><\/p><button type="button" class="icon-btn" data-banner-close/);
  }
  assert.match(html('index.html'), /localStorage\.getItem\("plainnib-banner"\)==="v2"\)d\.classList\.add\("banner-closed"\)/);
});

test('a home page has a hero with checked buttons, and no sidebar column, contents or pager', () => {
  const page = html('index.html');
  assert.match(page, /<div class="layout home">/);
  assert.match(page, /<header class="hero"><h1>Tabs Site<\/h1><p class="lead">Everything about the test site, in one place\.<\/p>/);
  assert.match(page, /<a class="button primary" href="\/help\/">Get started<\/a><a class="button" href="\/developers\/sdk\/">Developers<\/a>/);
  assert.doesNotMatch(page, /class="pager"|class="toc-inline"/);
  assert.doesNotMatch(html('status/index.html'), /class="hero"/);
});

test('the accent colour and the dark-mode logo reach every page', () => {
  const page = html('status/index.html');
  assert.match(page, /<style>:root\{--accent:light-dark\(#0b6bcb,#58a6ff\);--accent-soft:light-dark\(color-mix\(/);
  assert.match(page, /<img class="logo-light" src="\/img\/logo-light\.svg" alt=""><img class="logo-dark" src="\/img\/logo-dark\.svg" alt="">/);
  assert.match(page, /<link rel="icon" href="\/img\/logo-dark\.svg" media="\(prefers-color-scheme: dark\)">/);
  assert.equal(build.warnings.filter((w) => w.includes('accent')).length, 0);
});

test('contrast follows the accessibility guidelines, and hard-to-read accents are warnings', () => {
  assert.equal(contrast('#000000', '#ffffff').toFixed(1), '21.0');
  assert.equal(contrast('#fff', '#ffffff').toFixed(1), '1.0');
  assert.equal(contrast('#0b6bcb', '#ffffff').toFixed(1), '5.3');
  assert.equal(contrast('#0b6bcb', '#101412').toFixed(1), '3.5');
  const single = accentWarnings({ light: '#0b6bcb', dark: '#0b6bcb' });
  assert.equal(single.length, 1);
  assert.match(single[0] ?? '', /#0b6bcb is hard to read on the dark background: its contrast is 3\.5 to 1[^]*own colour/);
  assert.deepEqual(accentWarnings({ light: '#0b6bcb', dark: '#58a6ff' }), []);
});

test('the new settings are checked, with the setting named in the error', async () => {
  const config = await configFrom({ logo: 'logo.svg', theme: { accent: '#abc' }, links: [] });
  assert.deepEqual(config.logo, { light: 'logo.svg', dark: 'logo.svg' });
  assert.deepEqual(config.accent, { light: '#abc', dark: '#abc' });
  await assert.rejects(configFrom({ theme: { accent: 'blue' } }), /"theme\.accent" must use colours written as #rgb or #rrggbb, not blue/);
  await assert.rejects(configFrom({ theme: { accent: { light: '#fff' } } }), /"theme\.accent" must be/);
  await assert.rejects(configFrom({ links: [{ text: 'Blog' }] }), /"links" must be a list of \{"text": …, "href": …\}/);
  await assert.rejects(configFrom({ banner: 'Hello' }), /"banner" must be \{"text": …\}/);
  await assert.rejects(configFrom({ banner: { text: 'Hi', id: 2 } }), /"banner\.id" must be a string/);
});

test('links from the settings get the site path; full addresses stay as they are', async () => {
  const urls = siteUrls(await configFrom({ url: 'https://example.com/docs/' }));
  assert.equal(urls.link('/guides/setup/?a=1#b'), '/docs/guides/setup/?a=1#b');
  assert.equal(urls.link('https://example.org/'), 'https://example.org/');
  assert.equal(urls.link('//cdn.example.org/x'), '//cdn.example.org/x');
});

test('a broken button link on a home page is a warning', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'plainnib-home-'));
  try {
    await writeFile(join(dir, 'index.md'), '---\nlayout: home\nactions:\n  - text: Go\n    href: missing.md\n---\n\nHi.\n');
    const site = await buildSite(dir);
    assert.ok(site.warnings.some((w) => /index\.md: a button links to missing\.md, but there is no such page/.test(w)));
    await writeFile(join(dir, 'index.md'), '---\nlayout: wide\n---\n\nHi.\n');
    await assert.rejects(buildSite(dir), /index\.md: "layout" in the frontmatter must be "docs", "home" or "changelog"/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
