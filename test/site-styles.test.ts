// The site's own stylesheets and scripts: `"styles"` and `"scripts"` in the settings.

import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { buildSite } from '../src/build.ts';

const made: string[] = [];
after(async () => {
  for (const dir of made) await rm(dir, { recursive: true, force: true });
});

/** A site in a new folder, from file paths and their text. */
async function site(files: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'plainnib-styles-'));
  made.push(dir);
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), text);
  }
  return dir;
}

test('the site\'s own styles and scripts are linked from every page after plainnib\'s, in order', async () => {
  const dir = await site({
    'plainnib.json': JSON.stringify({
      url: 'https://example.com/docs/',
      theme: { accent: { light: '#0b6bcb', dark: '#58a6ff' } },
      styles: ['theme/site.css', './theme/more.css'],
      scripts: ['theme/site.js', 'theme/widget.mjs'],
    }),
    'index.md': '# Home\n\nHello.',
    'guide/setup.md': '# Setup\n\nSteps.',
    'theme/site.css': ':root { --content-max: 52rem; }',
    'theme/more.css': '.badge { color: red; }',
    'theme/site.js': 'console.log("site");',
    'theme/widget.mjs': 'customElements.define("my-widget", class extends HTMLElement {});',
  });
  const build = await buildSite(dir);
  assert.deepEqual(build.warnings, []);
  for (const path of ['index.html', 'guide/setup/index.html', '404.html']) {
    const html = String(build.files.get(path)?.data);
    const at = (needle: string) => {
      const i = html.indexOf(needle);
      assert.ok(i !== -1, `${path} has no ${needle}`);
      return i;
    };
    const own = at('<link rel="stylesheet" href="/docs/_plainnib/style.css">');
    const accent = at('<style>:root{--accent:');
    const first = at('<link rel="stylesheet" href="/docs/theme/site.css">');
    const second = at('<link rel="stylesheet" href="/docs/theme/more.css">');
    assert.ok(own < accent && accent < first && first < second, `${path}: the site's stylesheets come after plainnib's and the accent, in order`);
    const app = at('<script type="module" src="/docs/_plainnib/app.js"></script>');
    const script = at('<script type="module" src="/docs/theme/site.js"></script>');
    const widget = at('<script type="module" src="/docs/theme/widget.mjs"></script>');
    assert.ok(app < script && script < widget, `${path}: the site's scripts come after plainnib's, in order`);
  }
  // The files themselves are copied as they are.
  for (const path of ['theme/site.css', 'theme/more.css', 'theme/site.js', 'theme/widget.mjs']) assert.ok(build.files.has(path), path);
});

test('without the settings, pages link nothing more', async () => {
  const dir = await site({ 'index.md': '# Home', 'theme/site.css': 'body {}' });
  const build = await buildSite(dir);
  const html = String(build.files.get('index.html')?.data);
  assert.ok(!html.includes('theme/site.css'));
});

test('a translated site with a folder per language links the files where they are served', async () => {
  const dir = await site({
    'plainnib.json': JSON.stringify({ i18n: { defaultLanguage: 'en', languages: ['en', 'vi'], parser: 'dir' }, styles: ['theme/site.css'] }),
    'en/index.md': '# Home',
    'vi/index.md': '# Trang chủ',
    'en/theme/site.css': 'body {}',
  });
  const build = await buildSite(dir);
  for (const path of ['index.html', 'vi/index.html']) {
    assert.match(String(build.files.get(path)?.data), /<link rel="stylesheet" href="\/theme\/site\.css">/, path);
  }
});

test('mistakes in the settings stop the build and say what to write', async () => {
  const cases: [unknown, unknown, RegExp][] = [
    ['theme/site.css', undefined, /"styles" must be a list of CSS files in the content folder, such as \["theme\/site\.css"\]/],
    [['theme/site.js'], undefined, /"styles" has "theme\/site\.js", but it takes CSS files/],
    [undefined, ['theme/site.ts'], /"scripts" has "theme\/site\.ts", but it takes JavaScript files \(\.js or \.mjs\)/],
    [['../outside.css'], undefined, /"styles" has "\.\.\/outside\.css", which isn't a file in the content folder/],
    [['/theme/site.css'], undefined, /isn't a file in the content folder/],
    [['https://cdn.example.com/x.css'], undefined, /isn't a file in the content folder/],
    [undefined, ['.hidden/x.js'], /names starting with "\." or in node_modules are left out/],
    [undefined, ['node_modules/pkg/x.js'], /names starting with "\." or in node_modules are left out/],
    [['theme/missing.css'], undefined, /"styles" names theme\/missing\.css, but the content folder has no such file/],
  ];
  for (const [styles, scripts, message] of cases) {
    const dir = await site({ 'plainnib.json': JSON.stringify({ styles, scripts }), 'index.md': '# Home', 'theme/site.css': '' });
    await assert.rejects(buildSite(dir), message, JSON.stringify({ styles, scripts }));
  }
});
