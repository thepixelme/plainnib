import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { buildSite, type SiteBuild } from '../src/build.ts';
import { siteUrls } from '../src/config.ts';
import { parsePage, type Page } from '../src/content/load.ts';
import { installCommands, readMarks } from '../src/markdown/code.ts';
import type { LinkTargets } from '../src/markdown/links.ts';
import { MarkdownRenderer } from '../src/markdown/render.ts';
import { buildSource } from '../src/mcp/source.ts';

const fence = '```';

/** A page body that uses every code block feature, written the same in `.md` and `.mdx`. */
const EVERY_FEATURE = [
  'Intro.',
  '',
  `${fence}ts title="src/app.ts" lineNumbers=4`,
  'const config = load(); // [!code highlight]',
  '// [!code word:config]',
  'start(config); // [!code focus]',
  'old(); // [!code --]',
  'neo(); // [!code ++]',
  fence,
  '',
  '## Tabs',
  '',
  `${fence}bash tab="macOS" tab-group="os"`,
  'brew install thing # [!code highlight]',
  fence,
  '',
  `${fence}powershell tab="Windows" tab-group="os"`,
  'winget install thing',
  fence,
  '',
  '## Install',
  '',
  `${fence}package-install`,
  '-D my-package',
  fence,
  '',
  '## Explaining the marks',
  '',
  `${fence}md`,
  'Add `// [\\!code highlight]` to a line.',
  fence,
  '',
  `${fence}nosuchlang`,
  'plain <!-- [!code highlight] -->',
  fence,
  '',
].join('\n');

/** The Markdown copy of that body, the same for both pages. */
const EVERY_FEATURE_COPY = [
  'Intro.',
  '',
  '**src/app.ts**',
  '',
  `${fence}ts`,
  'const config = load();',
  'start(config);',
  'old();',
  'neo();',
  fence,
  '',
  '## Tabs',
  '',
  '**macOS**',
  '',
  `${fence}bash`,
  'brew install thing',
  fence,
  '',
  '**Windows**',
  '',
  `${fence}powershell`,
  'winget install thing',
  fence,
  '',
  '## Install',
  '',
  ...['npm install', 'pnpm add', 'yarn add', 'bun add'].flatMap((command) => [
    `**${command.split(' ')[0]}**`,
    '',
    `${fence}bash`,
    `${command} -D my-package`,
    fence,
    '',
  ]),
  '## Explaining the marks',
  '',
  `${fence}md`,
  'Add `// [!code highlight]` to a line.',
  fence,
  '',
  `${fence}nosuchlang`,
  'plain',
  fence,
  '',
].join('\n');

let scratch: string;
let build: SiteBuild;
const file = (path: string, site = build) => {
  const data = site.files.get(path)?.data;
  assert.ok(data !== undefined, `${path} was not built`);
  return String(data);
};

before(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'plainnib-code-'));
  const dir = join(scratch, 'site');
  await mkdir(dir);
  await writeFile(join(dir, 'plainnib.json'), '{ "title": "Code", "url": "https://example.com/" }');
  await writeFile(join(dir, 'index.md'), '# Home\n');
  await writeFile(join(dir, 'plain.md'), `# Plain\n\n${EVERY_FEATURE}`);
  await writeFile(join(dir, 'rich.mdx'), `# Rich\n\n${EVERY_FEATURE}`);
  build = await buildSite(dir);
});
after(() => rm(scratch, { recursive: true, force: true }));

test('marks work in every comment style, and the comment is taken out of the code', () => {
  const { code, lines } = readMarks(
    [
      'a(); // [!code highlight]',
      'b = 1  # [!code ++]',
      'select 1 -- [!code --]',
      '<p>x</p> <!-- [!code focus] -->',
      'c { } /* [!code hl] */',
      '<div /> {/* [!code ++] [!code focus] */}',
      'd <!-- [!code ++]',
    ].join('\n'),
  );
  assert.equal(code, 'a();\nb = 1\nselect 1\n<p>x</p>\nc { }\n<div />\nd <!-- [!code ++]');
  assert.deepEqual(lines, [{ highlight: true }, { add: true }, { remove: true }, { focus: true }, { highlight: true }, { add: true, focus: true }]);
});

test('a mark on a line of its own marks the next line; counts and word marks run on', () => {
  const { code, lines } = readMarks(
    ['// [!code highlight:2]', 'one', 'two', 'three // [!code word:o]', 'four', '# [!code word:e:1]', 'five e', 'six e'].join('\n'),
  );
  assert.equal(code, 'one\ntwo\nthree\nfour\nfive e\nsix e');
  assert.deepEqual(lines, [
    { highlight: true },
    { highlight: true },
    { words: ['o'] },
    { words: ['o'] },
    { words: ['o', 'e'] },
    { words: ['o'] },
  ]);
});

test('[\\!code …] shows the mark as text, and an unknown mark is left as written, with a warning', () => {
  const problems: [number, string][] = [];
  const { code, lines } = readMarks('x(); // [\\!code highlight]\ny(); // [!code hightlight]', (line, message) => problems.push([line, message]));
  assert.equal(code, 'x(); // [!code highlight]\ny(); // [!code hightlight]');
  assert.deepEqual(lines, []);
  assert.equal(problems.length, 1);
  assert.equal(problems[0]?.[0], 1);
  assert.match(problems[0]?.[1] ?? '', /\[!code hightlight\] isn't a mark plainnib knows/);
});

test('package-install turns packages and npm commands into npm, pnpm, Yarn and Bun', () => {
  const cases: [string, string, string, string, string][] = [
    ['my-package', 'npm install my-package', 'pnpm add my-package', 'yarn add my-package', 'bun add my-package'],
    ['-D my-package', 'npm install -D my-package', 'pnpm add -D my-package', 'yarn add -D my-package', 'bun add -D my-package'],
    ['npm i my-package -D', 'npm i my-package -D', 'pnpm add -D my-package', 'yarn add -D my-package', 'bun add -D my-package'],
    ['npm install --save-dev --save-exact a b@2', 'npm install --save-dev --save-exact a b@2', 'pnpm add -D -E a b@2', 'yarn add -D -E a b@2', 'bun add -D -E a b@2'],
    ['npm install -O --save a', 'npm install -O --save a', 'pnpm add -O a', 'yarn add -O a', 'bun add --optional a'],
    ['npm i -g my-tool', 'npm i -g my-tool', 'pnpm add -g my-tool', 'yarn global add my-tool', 'bun add -g my-tool'],
    ['npm install', 'npm install', 'pnpm install', 'yarn install', 'bun install'],
    ['npm uninstall a', 'npm uninstall a', 'pnpm remove a', 'yarn remove a', 'bun remove a'],
    ['npx my-tool init', 'npx my-tool init', 'pnpm dlx my-tool init', 'yarn dlx my-tool init', 'bunx my-tool init'],
    ['npx -y my-tool --yes', 'npx -y my-tool --yes', 'pnpm dlx my-tool --yes', 'yarn dlx my-tool --yes', 'bunx my-tool --yes'],
    ['npm exec -- my-tool', 'npm exec -- my-tool', 'pnpm dlx my-tool', 'yarn dlx my-tool', 'bunx my-tool'],
    ['npm create my-app', 'npm create my-app', 'pnpm create my-app', 'yarn create my-app', 'bun create my-app'],
    [
      'npm create vite@latest app -- --template react',
      'npm create vite@latest app -- --template react',
      'pnpm create vite@latest app --template react',
      'yarn create vite@latest app --template react',
      'bun create vite@latest app --template react',
    ],
    ['npm init -y', 'npm init -y', 'pnpm init', 'yarn init -y', 'bun init -y'],
    ['npm run build -- --watch', 'npm run build -- --watch', 'pnpm run build --watch', 'yarn run build --watch', 'bun run build --watch'],
    ['npm test', 'npm test', 'pnpm test', 'yarn test', 'bun run test'],
  ];
  for (const [input, npm, pnpm, yarn, bun] of cases) {
    assert.deepEqual(installCommands(input), { npm, pnpm, yarn, bun }, input);
  }
  assert.deepEqual(installCommands('# both\nnpm i a\nnpx b'), {
    npm: '# both\nnpm i a\nnpx b',
    pnpm: '# both\npnpm add a\npnpm dlx b',
    yarn: '# both\nyarn add a\nyarn dlx b',
    bun: '# both\nbun add a\nbunx b',
  });
  const problems: number[] = [];
  const kept = installCommands('npm i a\npnpm add b\nnpm publish', (line) => problems.push(line));
  assert.deepEqual(problems, [1, 2], "another manager's command and npm commands it doesn't know are reported");
  assert.equal(kept.bun, 'bun add a\npnpm add b\nnpm publish');
});

test('a code block has its title, line numbers, marked lines and words, and a copy button', () => {
  const html = file('plain/index.html');
  const block = /<figure class="code-block"><figcaption class="code-title">src\/app\.ts<\/figcaption>[^]*?<\/figure>/.exec(html)?.[0] ?? '';
  assert.ok(block, 'the titled block');
  assert.match(block, /<pre class="shiki [^"]* has-focus line-numbers" style="[^"]*;--line-start:3;--line-digits:1" tabindex="0">/);
  assert.match(block, /<span class="line highlighted"><span[^>]*>const<\/span><span[^>]*> config<\/span>/, 'the word mark starts on the line after it');
  assert.match(block, /<span class="line focused"><span[^>]*>start<\/span><span[^>]*>\(<\/span><span style="[^"]*" class="marked-word">config<\/span>/);
  assert.match(block, /<span class="line removed">[^]*?old/);
  assert.match(block, /<span class="line added">[^]*?neo/);
  assert.doesNotMatch(block, /\[!code/);
  assert.match(block, /<button type="button" class="code-copy" data-code-copy hidden><span class="sr-only" aria-live="polite">Copy code<\/span><\/button><\/figure>$/);
  // An unknown language is shown as plain text, still with its marks.
  assert.match(html, /<span class="line highlighted"><span[^>]*>plain<\/span><\/span>/);
  assert.match(html, />`\/\/ \[!code highlight\]`</, '[\\!code is shown without the backslash');
  assert.doesNotMatch(html, /\[\\!code/);
  assert.deepEqual(build.warnings, []);
});

test('code blocks in a row with tab= become tabs, and tab-group is always remembered', () => {
  const html = file('plain/index.html');
  assert.match(
    html,
    /<div class="tabs code-tabs" data-group-id="os" data-persist=""><div class="tab-list"><button type="button" id="lg-tabs-1-tab-0" aria-controls="lg-tabs-1-0">macOS<\/button><button type="button" id="lg-tabs-1-tab-1" aria-controls="lg-tabs-1-1">Windows<\/button><\/div><div class="tab-panel" id="lg-tabs-1-0" data-value="macOS" data-selected=""><p class="tab-label">macOS<\/p><figure class="code-block"><pre[^>]*><code><span class="line highlighted">/,
  );
  assert.match(
    html,
    /<div class="tabs code-tabs" data-group-id="package-manager" data-persist="">[^]*?>npm<\/button>[^]*?>pnpm<\/button>[^]*?>yarn<\/button>[^]*?>bun<\/button>/,
  );
  assert.match(html, /data-value="yarn"><p class="tab-label">yarn<\/p><figure class="code-block"><pre[^>]*><code><span class="line"><span[^>]*>yarn<\/span><span[^>]*> add<\/span>/);
  assert.equal(file('rich/index.html').match(/class="tabs code-tabs"/g)?.length, 2, 'the same in an MDX page');
});

test('the Markdown copies of a .md and an .mdx page show the code as shown, and agree', () => {
  assert.equal(file('plain.md'), `# Plain\n\n${EVERY_FEATURE_COPY}`);
  assert.equal(file('rich.md'), `# Rich\n\n${EVERY_FEATURE_COPY}`);
  const full = file('llms-full.txt');
  assert.ok(full.includes(EVERY_FEATURE_COPY.trim()), 'llms-full.txt uses the copies');
  assert.doesNotMatch(full, /\[\\!code|title=|tab=|lineNumbers|package-install/);
  assert.equal(full.match(/\[!code/g)?.length, 2, 'only the mark each page explains');
});

test('agents reading a page through MCP get the copy as shown', async () => {
  const docs = await buildSource(build).load();
  const page = docs.site.pages.find((info) => info.path === 'rich');
  assert.ok(page);
  assert.equal(await docs.markdown(page), `# Rich\n\n${EVERY_FEATURE_COPY}`);
});

test('search reads the code as shown, with tab labels and titles, the same for .md and .mdx', () => {
  const stored = Object.values(
    (JSON.parse(file('_plainnib/search.json')) as { index: { storedFields: Record<string, { path: string; heading: string; text: string }> } }).index
      .storedFields,
  );
  const sections = (path: string) => stored.filter((doc) => doc.path === path).map((doc) => [doc.heading, doc.text]);
  assert.deepEqual(sections('plain'), [
    ['', 'Intro. src/app.ts const config = load(); start(config); old(); neo();'],
    ['Tabs', 'macOS brew install thing Windows winget install thing'],
    ['Install', 'npm npm install -D my-package pnpm pnpm add -D my-package yarn yarn add -D my-package bun bun add -D my-package'],
    ['Explaining the marks', 'Add `// [!code highlight]` to a line. plain'],
  ]);
  assert.deepEqual(sections('rich'), sections('plain'));
});

test('inside a list or a quote, a rewritten block keeps its place in the copy', async () => {
  const dir = await mkdtemp(join(scratch, 'nested-'));
  await writeFile(
    join(dir, 'index.md'),
    [
      '# Nested',
      '',
      '> A quote:',
      '>',
      `> ${fence}js title="q.js"`,
      '> q(); // [!code ++]',
      '>',
      '> r();',
      `> ${fence}`,
      '',
      '1. A step:',
      '',
      `   ${fence}sh tab="a"`,
      '   one',
      `   ${fence}`,
      '',
      `   ${fence}sh tab="b"`,
      '   two',
      `   ${fence}`,
      '',
      '2. Unchanged:',
      '',
      '   ~~~js',
      '   kept();',
      '   ~~~',
      '',
    ].join('\n'),
  );
  const site = await buildSite(dir);
  assert.equal(
    file('index.md', site),
    [
      '# Nested',
      '',
      '> A quote:',
      '>',
      '> **q.js**',
      '>',
      `> ${fence}js`,
      '> q();',
      '>',
      '> r();',
      `> ${fence}`,
      '',
      '1. A step:',
      '',
      '   **a**',
      '',
      `   ${fence}sh`,
      '   one',
      `   ${fence}`,
      '',
      '   **b**',
      '',
      `   ${fence}sh`,
      '   two',
      `   ${fence}`,
      '',
      '2. Unchanged:',
      '',
      '   ~~~js',
      '   kept();',
      '   ~~~',
      '',
    ].join('\n'),
  );
});

test('words and marks plainnib does not know are warnings, at their line in the file', async () => {
  const dir = await mkdtemp(join(scratch, 'warnings-'));
  await writeFile(
    join(dir, 'index.md'),
    [
      '---',
      'title: Warnings',
      '---',
      '',
      `${fence}ts title lineNumbers=two showLineNumbers tab-group="x"`,
      'a();',
      'b(); // [!code wrd:b]',
      fence,
      '',
      `${fence}package-install`,
      'my-package',
      'yarn add other',
      fence,
      '',
    ].join('\n'),
  );
  const site = await buildSite(dir);
  assert.deepEqual(site.warnings, [
    'index.md:5: "title" needs a value, such as title="src/app.ts".',
    'index.md:5: "lineNumbers" takes the first line\'s number, such as lineNumbers=4, not two.',
    'index.md:5: "showLineNumbers" isn\'t something plainnib reads after a code block\'s language, so it is ignored.',
    'index.md:5: "tab-group" works with "tab", such as tab="npm" tab-group="x", so it is ignored.',
    "index.md:7: [!code wrd:b] isn't a mark plainnib knows, so it is shown as written. The marks are highlight, word, ++, -- and focus.",
    'index.md:12: a package-install block can\'t turn "yarn add other" into the other package managers\' commands. Write a package name, or an npm command such as npm install, npx or npm create.',
  ]);
});

test('"codeCopy": false leaves the copy button out', async () => {
  const dir = await mkdtemp(join(scratch, 'no-copy-'));
  await writeFile(join(dir, 'plainnib.json'), '{ "codeCopy": false }');
  await writeFile(join(dir, 'index.md'), `# Home\n\n${fence}js\nx();\n${fence}\n`);
  const site = await buildSite(dir);
  assert.equal(site.config.codeCopy, false);
  assert.match(file('index.html', site), /<figure class="code-block"><pre[^]*?<\/pre><\/figure>/);
  assert.doesNotMatch(file('index.html', site), /data-code-copy/);
  assert.match(file('plain/index.html'), /data-code-copy/, 'it is there by default');
  await writeFile(join(dir, 'plainnib.json'), '{ "codeCopy": "no" }');
  await assert.rejects(buildSite(dir), /"codeCopy" must be true or false/);
});

test('the renderer gives a .md and an .mdx page the same search sections', async () => {
  const renderer = new MarkdownRenderer();
  try {
    const urls = siteUrls({ title: 'T', description: '', links: [], credit: true, lastUpdated: false, pageActions: true, codeCopy: true });
    const targets: LinkTargets = { byFile: new Map(), byPath: new Map(), assets: new Set(), urls };
    const render = (name: string) => renderer.render(parsePage(name, `# Page\n\n${EVERY_FEATURE}`) as Page, targets, () => {});
    const [md, mdx] = await Promise.all([render('a.md'), render('b.mdx')]);
    assert.deepEqual(md.sections, mdx.sections);
    assert.ok(md.sections.every((section) => !section.text.includes('[!code highlight]') || section.text.includes('Add `//')));
  } finally {
    await renderer.dispose();
  }
});
