// Variant folders: a folder named `[name]` makes each page inside it once for each of its values,
// from `staticParams` in its `_meta.json` or a page's frontmatter. The sidebar, links, search,
// pages.json and the MCP tools tell the pages apart, and a page written for one value wins.

import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildSite, type PagesFile, type SiteBuild } from '../src/build.ts';
import { loadContent } from '../src/content/load.ts';
import { buildTree, type TreeFolder } from '../src/content/tree.ts';
import { addVariantPages } from '../src/content/variants.ts';
import { MarkdownRenderer } from '../src/markdown/render.ts';
import { createDocsMcpHandler, type DocsMcpHandler } from '../src/mcp/http.ts';
import { buildSource } from '../src/mcp/source.ts';
import type { SearchFile } from '../src/search/index.ts';

/** Warnings other than the one an i18n site without interface strings gets, which these tests don't set. */
const withoutTextWarning = (warnings: string[]) => warnings.filter((warning) => !warning.includes('"i18n" has no "text"'));

const SITE = fileURLToPath(new URL('./fixtures/variants', import.meta.url));
const fence = '```';

let scratch: string;
let site: SiteBuild;
// One renderer for every build, so code highlighting starts once.
const renderer = new MarkdownRenderer();

before(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'plainnib-variants-'));
  site = await buildSite(SITE, { renderer });
});
after(async () => {
  await renderer.dispose();
  await rm(scratch, { recursive: true, force: true });
});

const text = (build: SiteBuild, path: string) => {
  const data = build.files.get(path)?.data;
  assert.ok(data !== undefined, `the build has ${path}`);
  return typeof data === 'string' ? data : Buffer.from(data).toString('utf8');
};
const pagesOf = (build: SiteBuild) => (JSON.parse(text(build, '_plainnib/pages.json')) as PagesFile).pages;
/** The page's own content, between the title and the end of the article. */
const prose = (html: string) => /<div class="prose">([^]*?)<\/article>/.exec(html)?.[1] ?? '';
const links = (html: string) => [...prose(html).matchAll(/<a href="([^"]*)"/g)].map((match) => match[1]);

/** Writes a content folder of its own, with `plainnib.json` made from `config`. */
async function writeSite(files: Record<string, string>, config: object = {}): Promise<string> {
  const folder = await mkdtemp(join(scratch, 'site-'));
  for (const [path, data] of Object.entries({ 'plainnib.json': JSON.stringify({ title: 'Docs', ...config }), ...files })) {
    await mkdir(dirname(join(folder, path)), { recursive: true });
    await writeFile(join(folder, path), data);
  }
  return folder;
}
/** The message a site's build stops with. */
async function failure(files: Record<string, string>, config?: object): Promise<string> {
  try {
    await buildSite(await writeSite(files, config), { renderer });
  } catch (error) {
    return (error as Error).message;
  }
  assert.fail('the build should stop');
}

/** Each sidebar entry as a line: pages as `title /path`, folders as `[title]`, indented by depth. */
function outline(folder: TreeFolder, depth = 0): string[] {
  const pad = '  '.repeat(depth);
  return folder.children.flatMap((node) => {
    if (node.type === 'page') return [`${pad}${node.page.title} /${node.page.path}`];
    if (node.type !== 'folder') return [`${pad}${node.type}`];
    const own = node.index ? ` /${node.index.path}` : '';
    return [`${pad}[${node.title}]${own}`, ...outline(node, depth + 1)];
  });
}

const FRAMEWORKS = '{ "staticParams": [{ "framework": "next" }, { "framework": "astro" }] }';

// ---- Pages and addresses ------------------------------------------------------------------------

test('each page in a [name] folder is made once for each value, with its values in props', () => {
  assert.deepEqual(site.warnings, []);
  assert.deepEqual(
    pagesOf(site).map((page) => `/${page.path} ${JSON.stringify(page.props ?? {})}`),
    [
      '/ {}',
      '/guides/overview {}',
      '/guides/next {"framework":"next"}',
      '/guides/next/install {"framework":"next"}',
      '/guides/next/deploy {"framework":"next"}',
      '/guides/next/migrate {"framework":"next"}',
      '/guides/next/npm/run {"framework":"next","pm":"npm"}',
      '/guides/next/pnpm/run {"framework":"next","pm":"pnpm"}',
      '/guides/astro {"framework":"astro"}',
      '/guides/astro/install {"framework":"astro"}',
      '/guides/astro/deploy {"framework":"astro"}',
      '/guides/astro/npm/run {"framework":"astro","pm":"npm"}',
      '/guides/astro/pnpm/run {"framework":"astro","pm":"pnpm"}',
    ],
  );
  // Each page has its own address, Markdown copy and file; nothing is left at the folder's own name.
  for (const path of ['guides/next/install', 'guides/astro/install', 'guides/astro/pnpm/run']) {
    assert.ok(site.files.has(`${path}/index.html`));
    assert.ok(site.files.has(`${path}.md`));
  }
  assert.ok(![...site.files.keys()].some((path) => path.includes('[')), 'no address keeps a [name] folder');
});

test('{props.name} in the frontmatter title and description, and in a heading, takes each page its value', () => {
  const next = text(site, 'guides/next/install/index.html');
  const astro = text(site, 'guides/astro/install/index.html');
  assert.match(next, /<title>Install for next \| Variants test site<\/title>/);
  assert.match(next, /<meta name="description" content="Set up next with plainnib\.">/);
  assert.match(next, /<h2 id="steps-for-next">Steps for next<a class="anchor"/);
  assert.match(astro, /<title>Install for astro \| Variants test site<\/title>/);
  assert.match(astro, /<h2 id="steps-for-astro">Steps for astro<a class="anchor"/);
  assert.match(text(site, 'guides/astro/install.md'), /^# Install for astro\n\n> Set up astro with plainnib\.\n\nHow to add plainnib to a astro project\.\n/);
  // An index page with no title of its own is named as its folder is: by its value, or its written folder's _meta.json.
  assert.match(text(site, 'guides/next.md'), /^# Next\n\nThese guides are for next\./);
});

test("an index page without a title takes its value's folder title, from a written folder's _meta.json too", async () => {
  assert.match(text(site, 'guides/astro.md'), /^# Astro 5\n\nThese guides are for astro\./);
  assert.match(text(site, 'guides/astro/index.html'), /<title>Astro 5 \| Variants test site<\/title>/);
  // The pager names it as the sidebar does.
  assert.match(text(site, 'guides/astro/install/index.html'), /<a class="prev" rel="prev" href="\/guides\/astro\/"><small>Previous<\/small>Astro 5<\/a>/);
  // In another language, as that language's sidebar names the folder.
  const build = await buildSite(
    await writeSite(
      {
        'index.md': '# Home\n',
        'guides/[framework]/_meta.json': FRAMEWORKS,
        'guides/[framework]/index.mdx': 'For {props.framework}.\n',
        'guides/[framework]/index.vi.mdx': 'Cho {props.framework}.\n',
        'guides/astro/_meta.json': '{ "title": "Astro 5" }',
        'guides/astro/_meta.vi.json': '{ "title": "Astro bản 5" }',
      },
      { i18n: { defaultLanguage: 'en', languages: ['en', 'vi'] } },
    ),
    { renderer },
  );
  assert.deepEqual(
    pagesOf(build).map((page) => `${page.language} /${page.path} ${page.title}`),
    ['en / Home', 'en /guides/next Next', 'en /guides/astro Astro 5', 'vi /vi/guides/next Next', 'vi /vi/guides/astro Astro bản 5'],
  );
});

test('<show> around a step and around a code block in a tab group shows it for one value only', () => {
  const steps = (html: string) => [...html.matchAll(/<h3 id="([^"]*)"/g)].map((match) => match[1]);
  const tabs = (html: string) => [...html.matchAll(/<div class="tabs code-tabs">[^]*?<\/div>/g)].map((group) => [...group[0].matchAll(/<button[^>]*>([^<]*)</g)].map((match) => match[1]));
  const next = text(site, 'guides/next/install/index.html');
  const astro = text(site, 'guides/astro/install/index.html');
  assert.deepEqual(steps(next), ['make-a-project', 'add-the-docs']);
  assert.deepEqual(steps(astro), ['make-a-project', 'add-the-integration', 'add-the-docs']);
  assert.deepEqual(tabs(next), [['npm', 'bun', 'pnpm']]);
  assert.deepEqual(tabs(astro), [['npm', 'pnpm']]);
  // Hidden content stays out of the Markdown copy and search.
  assert.doesNotMatch(text(site, 'guides/astro/install.md'), /bun|migration/);
  assert.doesNotMatch(text(site, 'guides/next/install.md'), /integration/);
  assert.match(text(site, 'guides/next/pnpm/run.md'), /```bash\npnpm dev\n```/);
  assert.doesNotMatch(text(site, 'guides/next/pnpm/run.md'), /npm run dev/);
});

test("a page's frontmatter staticParams replaces its folders' values for it", () => {
  assert.ok(site.files.has('guides/next/migrate/index.html'));
  assert.ok(!site.files.has('guides/astro/migrate/index.html'));
});

test('a page written for one value replaces the page made for it, and has its values', () => {
  const written = text(site, 'guides/astro/deploy/index.html');
  assert.match(written, /Astro builds into <code>dist\/<\/code>\. This page is written for astro only\./);
  assert.match(written, /<meta name="description" content="Astro&#39;s own way to deploy, for astro\.">/);
  assert.doesNotMatch(written, /Never shown|static host/);
  assert.match(text(site, 'guides/next/deploy/index.html'), /Build the next site and put the output folder on any static host\./);
  // Each page's edit link opens the file it is written in.
  const edit = (path: string) => /class="edit-link" href="https:\/\/github\.com\/thepixelme\/plainnib\/edit\/[^"]*\/test\/fixtures\/variants\/([^"]*)"/.exec(text(site, path))?.[1];
  assert.equal(edit('guides/next/deploy/index.html'), 'guides/%5Bframework%5D/deploy.mdx');
  assert.equal(edit('guides/astro/install/index.html'), 'guides/%5Bframework%5D/install.mdx');
  assert.equal(edit('guides/astro/deploy/index.html'), 'guides/astro/deploy.mdx');
});

// ---- The sidebar --------------------------------------------------------------------------------

test("in the sidebar each value is a folder, titled by its value or a written folder's _meta.json, in the values' order", async () => {
  const content = await loadContent(SITE);
  addVariantPages(content);
  assert.deepEqual(outline(buildTree(content)), [
    'Home /',
    '[Guides]',
    '  Overview /guides/overview',
    '  [Next] /guides/next',
    '    Install for next /guides/next/install',
    '    Deploy /guides/next/deploy',
    '    Migrate /guides/next/migrate',
    '    [Npm]',
    '      Run with npm /guides/next/npm/run',
    '    [Pnpm]',
    '      Run with pnpm /guides/next/pnpm/run',
    '  [Astro 5] /guides/astro',
    '    Install for astro /guides/astro/install',
    '    Deploy /guides/astro/deploy',
    '    [Npm]',
    '      Run with npm /guides/astro/npm/run',
    '    [Pnpm]',
    '      Run with pnpm /guides/astro/pnpm/run',
  ]);
  assert.deepEqual(content.warnings, [], '"migrate", made only for next, is not missing from the astro folder');
});

test("without a list, the values' folders keep the values' order among the folder's other entries", async () => {
  const folder = await writeSite({
    'index.md': '# Home\n',
    'guides/alpha.md': '# Alpha\n',
    'guides/zulu.md': '# Zulu\n',
    'guides/[v]/_meta.json': '{ "staticParams": [{ "v": "solid" }, { "v": "beta" }] }',
    'guides/[v]/page.md': '# Page\n',
  });
  const content = await loadContent(folder);
  addVariantPages(content);
  assert.deepEqual(outline(buildTree(content)), [
    'Home /',
    '[Guides]',
    '  Alpha /guides/alpha',
    '  [Solid]',
    '    Page /guides/solid/page',
    '  [Beta]',
    '    Page /guides/beta/page',
    '  Zulu /guides/zulu',
  ]);
});

test("the values' folders follow the folder's _meta.json, then values only frontmatter lists, in the order first met", async () => {
  const folder = await writeSite({
    'index.md': '# Home\n',
    'guides/[framework]/_meta.json': FRAMEWORKS,
    // Pages earlier by name that list a later value, or values the folder lacks, don't change the folder's order.
    'guides/[framework]/aaa.mdx': '---\ntitle: Extras\nstaticParams: [{ framework: remix }, { framework: astro }]\n---\n',
    'guides/[framework]/bbb.mdx': '---\ntitle: More\nstaticParams: [{ framework: solid }, { framework: remix }]\n---\n',
    'guides/[framework]/install.mdx': '# Install\n',
  });
  const content = await loadContent(folder);
  addVariantPages(content);
  assert.deepEqual(outline(buildTree(content)), [
    'Home /',
    '[Guides]',
    '  [Next]',
    '    Install /guides/next/install',
    '  [Astro]',
    '    Extras /guides/astro/aaa',
    '    Install /guides/astro/install',
    '  [Remix]',
    '    Extras /guides/remix/aaa',
    '    More /guides/remix/bbb',
    '  [Solid]',
    '    More /guides/solid/bbb',
  ]);
});

// ---- Links --------------------------------------------------------------------------------------

test('a link between pages in the same [name] folder stays with the same values', () => {
  assert.deepEqual(links(text(site, 'guides/next/install/index.html')), ['/guides/next/deploy/', '/guides/next/migrate/#before-you-start']);
  assert.deepEqual(links(text(site, 'guides/astro/install/index.html')), ['/guides/astro/deploy/']);
  assert.deepEqual(links(text(site, 'guides/astro/pnpm/run/index.html')), ['/guides/astro/install/']);
  assert.deepEqual(links(text(site, 'guides/next/index.html')), ['/guides/next/install/']);
  // A page written for one value links with its value, and a link to its own file or address names it.
  assert.deepEqual(links(text(site, 'guides/astro/deploy/index.html')), ['/guides/astro/install/']);
  assert.deepEqual(links(text(site, 'index.html')), ['/guides/next/install/', '/guides/astro/deploy/']);
  assert.match(text(site, 'guides/next/install.md'), /\[deploy it\]\(https:\/\/docs\.example\.com\/guides\/next\/deploy\.md\)/);
});

test('a link from outside to a file in a [name] folder goes to the first value, with a warning naming an address to link', async () => {
  const build = await buildSite(
    await writeSite({
      'index.md': '# Home\n\nSee [install](guides/[framework]/install.md).\n',
      'guides/[framework]/_meta.json': FRAMEWORKS,
      'guides/[framework]/install.md': '# Install\n',
      'guides/[framework]/[pm]/_meta.json': '{ "staticParams": [{ "pm": "npm" }, { "pm": "pnpm" }] }',
      'guides/[framework]/[pm]/run.md': '# Run\n',
      'guides/[framework]/setup.mdx': '# Setup\n\n[Run it](./[pm]/run.md).\n',
      'guides/[framework]/only.mdx': '---\nstaticParams: [{ framework: next }, { framework: remix }]\n---\n\n# Only\n',
      'guides/[framework]/other.mdx': '# Other\n\n[Only](./only.mdx).\n',
    }),
    { renderer },
  );
  assert.deepEqual(links(text(build, 'index.html')), ['/guides/next/install/']);
  assert.deepEqual(links(text(build, 'guides/astro/setup/index.html')), ['/guides/astro/npm/run/']);
  assert.deepEqual(links(text(build, 'guides/next/other/index.html')), ['/guides/next/only/']);
  assert.deepEqual(links(text(build, 'guides/astro/other/index.html')), ['/guides/next/only/']);
  assert.deepEqual(build.warnings, [
    'index.md:3 links to guides/[framework]/install.md, which is a page for each framework, so it goes to the first, /guides/next/install/. ' +
      'To choose one, link its address instead, such as /guides/astro/install/',
    // Each page made from the file warns with its own addresses, in the sidebar's order.
    'guides/[framework]/setup.mdx:3 links to ./[pm]/run.md, which is a page for each pm, so it goes to the first, /guides/next/npm/run/. ' +
      'To choose one, link its address instead, such as /guides/next/pnpm/run/',
    'guides/[framework]/other.mdx:3 links to ./only.mdx, which has no page for framework "astro", so it goes to the first, /guides/next/only/. ' +
      'To choose one, link its address instead, such as /guides/remix/only/',
    'guides/[framework]/setup.mdx:3 links to ./[pm]/run.md, which is a page for each pm, so it goes to the first, /guides/astro/npm/run/. ' +
      'To choose one, link its address instead, such as /guides/astro/pnpm/run/',
  ]);
});

test("a link to a page not made for the linking page's value warns, even when the file makes only one page", async () => {
  const build = await buildSite(
    await writeSite({
      'index.md': '# Home\n\nSee [only](guides/[framework]/only.mdx).\n',
      'guides/[framework]/_meta.json': FRAMEWORKS,
      'guides/[framework]/only.mdx': '---\nstaticParams: [{ framework: next }]\n---\n\n# Only\n',
      'guides/[framework]/other.mdx': '# Other\n\n[Only](./only.mdx).\n',
    }),
    { renderer },
  );
  assert.deepEqual(links(text(build, 'index.html')), ['/guides/next/only/']);
  assert.deepEqual(links(text(build, 'guides/next/other/index.html')), ['/guides/next/only/']);
  assert.deepEqual(links(text(build, 'guides/astro/other/index.html')), ['/guides/next/only/']);
  // A link from a page without values to the only page made has nothing to choose, so only the Astro page warns.
  assert.deepEqual(build.warnings, [
    'guides/[framework]/other.mdx:3 links to ./only.mdx, which has no page for framework "astro", so it goes to the first, /guides/next/only/. ' +
      'To choose one, link its address instead, such as /guides/next/only/',
  ]);
});

// ---- Search, pages.json, llms files and MCP -----------------------------------------------------

test("search entries name the values of a page made for each, unless its title does", () => {
  const file = JSON.parse(text(site, '_plainnib/search.json')) as SearchFile;
  const stored = Object.values((file.index as unknown as { storedFields: Record<string, { title: string; url: string }> }).storedFields);
  const titles = [...new Set(stored.filter((entry) => !entry.url.includes('#')).map((entry) => `${entry.title} ${entry.url}`))];
  assert.deepEqual(titles, [
    'Home /',
    'Overview /guides/overview/',
    'Next /guides/next/',
    'Install for next /guides/next/install/',
    'Deploy (Next) /guides/next/deploy/',
    'Run with npm (Next) /guides/next/npm/run/',
    'Run with pnpm (Next) /guides/next/pnpm/run/',
    'Astro 5 /guides/astro/',
    'Install for astro /guides/astro/install/',
    'Deploy (Astro 5) /guides/astro/deploy/',
    'Run with npm (Astro 5) /guides/astro/npm/run/',
    'Run with pnpm (Astro 5) /guides/astro/pnpm/run/',
  ]);
  assert.match(text(site, 'llms.txt'), /- \[Deploy \(Next\)\]\(https:\/\/docs\.example\.com\/guides\/next\/deploy\.md\)\n/);
  assert.match(text(site, 'llms.txt'), /- \[Deploy \(Astro 5\)\]\(https:\/\/docs\.example\.com\/guides\/astro\/deploy\.md\): Astro's own way to deploy, for astro\.\n/);
});

let nextId = 1;
async function callTool(handler: DocsMcpHandler, name: string, args: object): Promise<string> {
  const response = await handler.fetch(
    new Request('http://localhost/mcp', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18' },
      body: JSON.stringify({ jsonrpc: '2.0', id: nextId++, method: 'tools/call', params: { name, arguments: args } }),
    }),
  );
  const body = await response.text();
  const json = body.startsWith('{') ? body : (/^data: (.*)$/m.exec(body)?.[1] ?? 'null');
  return (JSON.parse(json) as { result?: { content: { text: string }[] } }).result?.content[0]?.text ?? '';
}

test('list_pages, read_page and search_docs name the values, so the pages made from one file can be told apart', async () => {
  const handler = createDocsMcpHandler({ site: buildSource(site) });
  try {
    const list = await callTool(handler, 'list_pages', {});
    assert.match(
      list,
      /- Deploy: https:\/\/docs\.example\.com\/guides\/next\/deploy\/\n {2}Variant: framework = next\.\n[^]*- Deploy: https:\/\/docs\.example\.com\/guides\/astro\/deploy\/\n {2}Astro's own way to deploy, for astro\.\n {2}Variant: framework = astro\.\n/,
    );
    assert.match(list, /- Run with pnpm: https:\/\/docs\.example\.com\/guides\/astro\/pnpm\/run\/\n {2}Variant: framework = astro, pm = pnpm\.$/);
    assert.match(list, /- Overview: https:\/\/docs\.example\.com\/guides\/overview\/\n- Next:/, 'other pages have no Variant line');

    const page = await callTool(handler, 'read_page', { url: '/guides/astro/pnpm/run/' });
    assert.match(page, /^# Run with pnpm\n\nURL: https:\/\/docs\.example\.com\/guides\/astro\/pnpm\/run\/\nVariant: framework = astro, pm = pnpm\.\n\nStart the astro dev server:/);

    const hits = await callTool(handler, 'search_docs', { query: 'deploy' });
    assert.match(hits, /\d\. Deploy \(Next\)\n {3}https:\/\/docs\.example\.com\/guides\/next\/deploy\/\n/);
    assert.match(hits, /\d\. Deploy \(Astro 5\)\n {3}https:\/\/docs\.example\.com\/guides\/astro\/deploy\/\n/);
  } finally {
    await handler.close();
  }
});

// ---- Translations -------------------------------------------------------------------------------

for (const parser of ['dot', 'dir'] as const) {
  test(`${parser}: a translation in a [name] folder is translated for every value`, async () => {
    const file = (language: string, path: string) =>
      parser === 'dir' ? `${language}/${path}` : language === 'en' ? path : path.replace(/(\.mdx?)$/, `.${language}$1`);
    const folder = await writeSite(
      {
        [file('en', 'index.md')]: '# Home\n',
        [parser === 'dir' ? 'en/guides/[framework]/_meta.json' : 'guides/[framework]/_meta.json']: FRAMEWORKS,
        [file('en', 'guides/[framework]/install.mdx')]: '---\ntitle: Install {props.framework}\n---\n\nSee [setup](./setup.mdx).\n',
        [file('vi', 'guides/[framework]/install.mdx')]: '---\ntitle: Cài đặt {props.framework}\n---\n\nXem [setup](./setup.mdx).\n',
        [file('en', 'guides/[framework]/setup.mdx')]: '# Setup for {props.framework}\n',
      },
      { i18n: { defaultLanguage: 'en', languages: ['en', 'vi'], parser } },
    );
    const build = await buildSite(folder, { renderer });
    assert.deepEqual(withoutTextWarning(build.warnings), []);
    assert.deepEqual(
      pagesOf(build).map((page) => `${page.language} /${page.path} ${page.title} ${JSON.stringify(page.props ?? {})}`),
      [
        'en / Home {}',
        'en /guides/next/install Install next {"framework":"next"}',
        'en /guides/next/setup Setup for next {"framework":"next"}',
        'en /guides/astro/install Install astro {"framework":"astro"}',
        'en /guides/astro/setup Setup for astro {"framework":"astro"}',
        'vi /vi/guides/next/install Cài đặt next {"framework":"next"}',
        'vi /vi/guides/astro/install Cài đặt astro {"framework":"astro"}',
      ],
    );
    // The page not translated is shown in Vietnamese as it is, for each value, and links stay in the language and the value.
    assert.ok(build.files.has('vi/guides/astro/setup/index.html'));
    assert.deepEqual(links(text(build, 'vi/guides/astro/install/index.html')), ['/vi/guides/astro/setup/']);
    assert.deepEqual(links(text(build, 'guides/astro/install/index.html')), ['/guides/astro/setup/']);
  });

  test(`${parser}: a page written for one value wins in every language, through its translation or a copy of it`, async () => {
    const file = (language: string, path: string) =>
      parser === 'dir' ? `${language}/${path}` : language === 'en' ? path : path.replace(/(\.mdx?)$/, `.${language}$1`);
    const folder = await writeSite(
      {
        [file('en', 'index.md')]: '# Home\n',
        [parser === 'dir' ? 'en/guides/[framework]/_meta.json' : 'guides/[framework]/_meta.json']:
          '{ "staticParams": [{ "framework": "next" }, { "framework": "astro" }, { "framework": "remix" }] }',
        [file('en', 'guides/[framework]/deploy.mdx')]: '---\ntitle: Deploy\n---\n\nDeploy with {props.framework}.\n',
        [file('vi', 'guides/[framework]/deploy.mdx')]: '---\ntitle: Triển khai\n---\n\nTriển khai với {props.framework}.\n',
        [file('en', 'guides/astro/deploy.mdx')]: '---\ntitle: Deploy Astro\n---\n\nWritten for {props.framework}.\n',
        [file('vi', 'guides/astro/deploy.mdx')]: '---\ntitle: Triển khai Astro\n---\n\nViết cho {props.framework}.\n',
        // Not translated: shown in Vietnamese as it is, rather than the Vietnamese page made from [framework].
        [file('en', 'guides/remix/deploy.mdx')]: '---\ntitle: Deploy Remix\n---\n\nWritten for {props.framework} too.\n',
      },
      { i18n: { defaultLanguage: 'en', languages: ['en', 'vi'], parser } },
    );
    const build = await buildSite(folder, { renderer });
    assert.deepEqual(withoutTextWarning(build.warnings), []);
    assert.deepEqual(
      pagesOf(build).map((page) => `${page.language} /${page.path} ${page.title} ${JSON.stringify(page.props ?? {})}`),
      [
        'en / Home {}',
        'en /guides/next/deploy Deploy {"framework":"next"}',
        'en /guides/astro/deploy Deploy Astro {"framework":"astro"}',
        'en /guides/remix/deploy Deploy Remix {"framework":"remix"}',
        'vi /vi/guides/next/deploy Triển khai {"framework":"next"}',
        'vi /vi/guides/astro/deploy Triển khai Astro {"framework":"astro"}',
      ],
    );
    // The written page's translation has its values; the template's translation is used only for the value with no written page.
    assert.match(text(build, 'vi/guides/astro/deploy.md'), /^# Triển khai Astro\n\nViết cho astro\.\n/);
    assert.match(text(build, 'vi/guides/next/deploy.md'), /^# Triển khai\n\nTriển khai với next\.\n/);
    const copy = text(build, 'vi/guides/remix/deploy/index.html');
    assert.match(copy, /<p>Written for remix too\.<\/p>/);
    assert.doesNotMatch(copy, /Triển khai với/);
    assert.match(copy, /class="callout callout-info untranslated"/);
    // The language menu, which the header and the phone menu both hold, and the links for search engines pair each page with its own translation.
    const menu = (html: string) => [...new Set([...html.matchAll(/<li><a href="([^"]*)" hreflang="([^"]*)"/g)].map((match) => `${match[2]} ${match[1]}`))];
    assert.deepEqual(menu(text(build, 'guides/astro/deploy/index.html')), ['en /guides/astro/deploy/', 'vi /vi/guides/astro/deploy/']);
    assert.deepEqual(menu(text(build, 'guides/remix/deploy/index.html')), ['en /guides/remix/deploy/', 'vi /vi/guides/remix/deploy/']);
    assert.match(text(build, 'guides/astro/deploy/index.html'), /<link rel="alternate" hreflang="vi" href="\/vi\/guides\/astro\/deploy\/">/);
  });
}

test("a translation of a page written for one value has its values, with the [name] folder's page not translated", async () => {
  const build = await buildSite(
    await writeSite(
      {
        'index.md': '# Home\n',
        'guides/[framework]/_meta.json': FRAMEWORKS,
        'guides/[framework]/deploy.mdx': '---\ntitle: Deploy\n---\n\nDeploy with {props.framework}.\n',
        'guides/astro/deploy.mdx': '---\ntitle: Deploy\ndescription: For {props.framework}.\n---\n\nWritten for {props.framework}.\n',
        'guides/astro/deploy.vi.mdx': '---\ntitle: Triển khai\ndescription: Cho {props.framework}.\n---\n\nViết cho {props.framework}.\n',
      },
      { i18n: { defaultLanguage: 'en', languages: ['en', 'vi'] } },
    ),
    { renderer },
  );
  assert.deepEqual(withoutTextWarning(build.warnings), []);
  assert.match(text(build, 'vi/guides/astro/deploy.md'), /^# Triển khai\n\n> Cho astro\.\n\nViết cho astro\.\n/);
  assert.equal(pagesOf(build).find((page) => page.path === 'vi/guides/astro/deploy')?.props?.framework, 'astro');
  // The Next page isn't translated, so Vietnamese readers see it as it is.
  assert.match(text(build, 'vi/guides/next/deploy/index.html'), /<p>Deploy with next\.<\/p>/);
});

test('a page written for one value in another language only replaces the page made for it there, with its values', async () => {
  const build = await buildSite(
    await writeSite(
      {
        'index.md': '# Home\n',
        'guides/[framework]/_meta.json': FRAMEWORKS,
        'guides/[framework]/deploy.mdx': '---\ntitle: Deploy\n---\n\nDeploy with {props.framework}.\n',
        'guides/astro/deploy.vi.mdx': '---\ntitle: Triển khai\n---\n\nViết riêng cho {props.framework}.\n',
      },
      { i18n: { defaultLanguage: 'en', languages: ['en', 'vi'] } },
    ),
    { renderer },
  );
  assert.deepEqual(withoutTextWarning(build.warnings), []);
  assert.match(text(build, 'vi/guides/astro/deploy.md'), /^# Triển khai\n\nViết riêng cho astro\.\n/);
  assert.match(text(build, 'guides/astro/deploy.md'), /^# Deploy\n\nDeploy with astro\.\n/);
});

// ---- Warnings and errors ------------------------------------------------------------------------

test('staticParams outside a [name] folder, or in another language, is ignored with a warning', async () => {
  const build = await buildSite(
    await writeSite({
      'index.md': '---\nstaticParams: [{ framework: next }]\n---\n\n# Home\n',
      'guides/_meta.json': FRAMEWORKS,
      'guides/a.md': '# A\n',
    }),
    { renderer },
  );
  assert.deepEqual(build.warnings, [
    'guides/_meta.json: "staticParams" gives the values of a [name] folder, and the folder guides isn\'t one, so it is ignored.',
    'index.md:2: "staticParams" in the frontmatter gives the values of the [name] folders a page is in, and this page isn\'t in one, so it is ignored.',
  ]);
  const translated = await buildSite(
    await writeSite(
      {
        'index.md': '# Home\n',
        'guides/[framework]/_meta.json': FRAMEWORKS,
        'guides/[framework]/_meta.vi.json': '{ "staticParams": [{ "framework": "vue" }] }',
        'guides/[framework]/a.md': '# A\n',
      },
      { i18n: { defaultLanguage: 'en', languages: ['en', 'vi'] } },
    ),
    { renderer },
  );
  assert.deepEqual(withoutTextWarning(translated.warnings), [
    'guides/[framework]/_meta.vi.json: "staticParams" is read only from the default language\'s _meta.json, since every language has the same addresses, so it is ignored here.',
  ]);
});

test('a [name] folder without values stops the build, saying where to list them', async () => {
  assert.equal(
    await failure({ 'index.md': '# Home\n', 'guides/[framework]/install.md': '# Install\n' }),
    'guides/[framework]/install.md: the folder guides/[framework] has no values, so its pages can\'t be made. ' +
      'List them in guides/[framework]/_meta.json, such as { "staticParams": [{ "framework": "one" }, { "framework": "two" }] }, or in this page\'s frontmatter.',
  );
  // Inside each other, each folder needs its values.
  assert.equal(
    await failure({ 'index.md': '# Home\n', 'g/[framework]/_meta.json': FRAMEWORKS, 'g/[framework]/[pm]/run.md': '# Run\n' }),
    'g/[framework]/[pm]/run.md: the folder g/[framework]/[pm] has no values, so its pages can\'t be made. ' +
      'List them in g/[framework]/[pm]/_meta.json, such as { "staticParams": [{ "pm": "one" }, { "pm": "two" }] }, or in this page\'s frontmatter.',
  );
});

test('a value that is not one part of an address stops the build, naming the file, the folder and the value', async () => {
  const meta = (values: string) => ({ 'index.md': '# Home\n', 'guides/[framework]/_meta.json': `{ "staticParams": ${values} }`, 'guides/[framework]/a.md': '# A\n' });
  const after = 'Values become part of addresses, so use letters, digits, "-", "_" and ".".';
  assert.equal(
    await failure(meta('[{ "framework": "next" }, { "framework": ".." }]')),
    `guides/[framework]/_meta.json: in "staticParams", the value of [framework] can't be "..", which names a folder rather than a page. ${after}`,
  );
  assert.equal(
    await failure(meta('[{ "framework": "a/b" }]')),
    `guides/[framework]/_meta.json: in "staticParams", the value of [framework] must be one part of an address, not "a/b". ${after}`,
  );
  assert.equal(
    await failure(meta('[{ "framework": ".hidden" }]')),
    `guides/[framework]/_meta.json: in "staticParams", the value of [framework] can't start with ".", as files and folders whose names do are left out of the site. ${after}`,
  );
  assert.equal(
    await failure(meta('[{ "framework": "Index" }]')),
    `guides/[framework]/_meta.json: in "staticParams", the value of [framework] can't be "Index", the name of a folder's own page. ${after}`,
  );
  assert.equal(
    await failure(meta('[{ "framework": 2 }]')),
    'guides/[framework]/_meta.json: in "staticParams", the value of [framework] must be text, not 2; write it in quotes, such as "2".',
  );
  assert.equal(
    await failure(meta('[{ "pm": "npm" }]')),
    'guides/[framework]/_meta.json: item 1 of "staticParams" has "pm", but this folder is [framework]. Each item gives this folder\'s value, such as { "framework": "…" }.',
  );
  assert.equal(
    await failure(meta('{ "framework": "next" }')),
    'guides/[framework]/_meta.json: "staticParams" must be a list with an item for each value, such as [{ "framework": "one" }, { "framework": "two" }].',
  );
  assert.equal(
    await failure(meta('[]')),
    'guides/[framework]/_meta.json: "staticParams" is empty, so no page would be made. List an item for each value, such as [{ "framework": "…" }].',
  );
  // In the frontmatter, the message points at the item's line.
  assert.equal(
    await failure({ 'index.md': '# Home\n', 'guides/[framework]/a.md': '---\ntitle: A\nstaticParams:\n  - framework: next\n  - framework: ..\n---\n' }),
    `guides/[framework]/a.md:5: in "staticParams", the value of [framework] can't be "..", which names a folder rather than a page. ${after}`,
  );
  assert.equal(
    await failure({ 'index.md': '# Home\n', 'g/[framework]/[pm]/a.md': '---\nstaticParams:\n  - { framework: next }\n---\n' }),
    'g/[framework]/[pm]/a.md:3: item 1 of "staticParams" has no "pm". Each item gives a value for each [name] folder the page is in, such as { "framework": "…", "pm": "…" }.',
  );
});

test('the same value twice, or two values that differ only in capitals, stops the build', async () => {
  const meta = (values: string) => ({ 'index.md': '# Home\n', 'guides/[framework]/_meta.json': `{ "staticParams": ${values} }`, 'guides/[framework]/a.md': '# A\n' });
  assert.equal(
    await failure(meta('[{ "framework": "next" }, { "framework": "next" }]')),
    'guides/[framework]/_meta.json: "staticParams" lists "next" twice. Keep one of them.',
  );
  assert.equal(
    await failure(meta('[{ "framework": "next" }, { "framework": "Next" }]')),
    'guides/[framework]/_meta.json: "staticParams" lists "next" and "Next", which differ only in capitals or in how accented letters are written, ' +
      'so on a Mac or Windows one would replace the other. Keep one of them.',
  );
  assert.equal(
    await failure({ 'index.md': '# Home\n', 'g/[framework]/[pm]/a.md': '---\nstaticParams:\n  - { framework: next, pm: npm }\n  - { pm: npm, framework: next }\n---\n' }),
    'g/[framework]/[pm]/a.md:4: "staticParams" lists { "framework": "next", "pm": "npm" } twice. Keep one of them.',
  );
});

test('a [name] folder whose name pages cannot read as props.name stops the build', async () => {
  assert.equal(
    await failure({ 'index.md': '# Home\n', 'guides/[my-framework]/a.md': '# A\n' }),
    'guides/[my-framework]/a.md is in the folder [my-framework], whose name pages can\'t read as props.my-framework. ' +
      'A [name] folder\'s name starts with a letter, then has letters, digits or "_". Rename the folder, such as [my_framework].',
  );
  assert.equal(
    await failure({ 'index.md': '# Home\n', 'guides/[]/a.md': '# A\n' }),
    'guides/[]/a.md is in the folder [], which has no name. A [name] folder\'s name starts with a letter, then has letters, digits or "_". Rename the folder, such as [framework].',
  );
  assert.equal(
    await failure({ 'index.md': '# Home\n', 'a/[v]/b/[v]/c.md': '# C\n' }),
    'a/[v]/b/[v]/c.md is in two folders named [v], so props.v would have two values. Rename one of them.',
  );
});

test('{props.name} with a name the page lacks, and a bad when, stop the build as in the page', async () => {
  const site = (files: Record<string, string>) => ({ 'index.md': '# Home\n', 'guides/[framework]/_meta.json': FRAMEWORKS, ...files });
  assert.equal(
    await failure(site({ 'guides/[framework]/a.md': '---\ntitle: For {props.fw}\n---\n' })),
    'guides/[framework]/a.md:2: {props.fw} in the title asks for the value "fw", but this page has only "framework". ' +
      'Each is named after its folder, without the brackets: [framework]/ gives props.framework.',
  );
  assert.equal(
    await failure(site({ 'guides/[framework]/a.mdx': '---\ntitle: A\n---\n\n## For {props.fw}\n' })),
    'guides/[framework]/a.mdx:5:8: {props.fw} asks for the value "fw", but this page has only "framework". ' +
      'Each is named after its folder, without the brackets: [framework]/ gives props.framework.',
  );
  // A page written for one value is checked once it has the values.
  assert.equal(
    await failure(site({ 'guides/[framework]/a.md': '# A\n', 'guides/astro/a.md': '---\ndescription: About {props.pm}\n---\n' })),
    'guides/astro/a.md: {props.pm} in the description asks for the value "pm", but this page has only "framework". ' +
      'Each is named after its folder, without the brackets: [framework]/ gives props.framework.',
  );
  assert.equal(
    await failure(site({ 'guides/[framework]/a.mdx': "# A\n\n<show when={props.framework == 'astro'}>\nHi.\n</show>\n" })),
    "guides/[framework]/a.mdx:3:13: \"when\" on <show> can't use == in props.framework == 'astro'; write === instead. " +
      'It may use only props.name, text in quotes, ===, !==, &&, ||, ! and brackets, because pages run no code.',
  );
});

test('{props.name} in the title or description of a page outside [name] folders stops the build; other braces stay text', async () => {
  const outside = (name: string) =>
    `{props.${name}} asks for the value "${name}", but this page isn't inside a [name] folder, so it has no values. Values come from the folders a page sits in, such as [${name}]/.`;
  assert.equal(await failure({ 'index.md': '---\ntitle: Hi {props.framework}\n---\n' }), `index.md: ${outside('framework').replace('asks', 'in the title asks')}`);
  assert.equal(await failure({ 'index.md': '# Install {props.pm}\n' }), `index.md: ${outside('pm').replace('asks', 'in the title asks')}`);
  // In a site with [name] folders too, and in .mdx pages, as in their bodies.
  assert.equal(
    await failure({ 'index.md': '# Home\n', 'guides/[framework]/_meta.json': FRAMEWORKS, 'guides/[framework]/a.md': '# A\n', 'guides/b.mdx': '---\ndescription: For {props.framework}\n---\n' }),
    `guides/b.mdx: ${outside('framework').replace('asks', 'in the description asks')}`,
  );
  const build = await buildSite(await writeSite({ 'index.md': '---\ntitle: Use {props} or {props.a.b} or {x}\ndescription: "{props.framework.name}"\n---\n' }), { renderer });
  assert.match(text(build, 'index.html'), /<title>Use \{props\} or \{props\.a\.b\} or \{x\} \| Docs<\/title>/);
  assert.match(text(build, 'index.html'), /<meta name="description" content="\{props\.framework\.name\}">/);
});

test('a file that would make more than 1,000 pages, or a site more than 20,000, stops the build before they are made', async () => {
  const values = (name: string, count: number) => JSON.stringify({ staticParams: Array.from({ length: count }, (_, i) => ({ [name]: `${name}${i}` })) });
  // Six folders of ten values, one inside another, would make a million pages from one file.
  const nested: Record<string, string> = { 'index.md': '# Home\n' };
  const folders: string[] = [];
  for (const name of ['a', 'b', 'c', 'd', 'e', 'f']) {
    folders.push([...folders.slice(-1), `[${name}]`].join('/'));
    nested[`${folders.at(-1)}/_meta.json`] = values(name, 10);
  }
  nested[`${folders.at(-1)}/page.md`] = '# Page\n';
  assert.equal(
    await failure(nested),
    `[a]/[b]/[c]/[d]/[e]/[f]/page.md would be made 1,000,000 times, once for each set of values, one from each of the folders ` +
      `${folders.slice(0, -1).map((folder) => `${folder} (10 values)`).join(', ')} and ${folders.at(-1)} (10 values). ` +
      'One file can make at most 1,000 pages. Give the folders fewer values, or list the values this page needs in "staticParams" in its frontmatter.',
  );
  const fix = 'Give the folders fewer values, or list the values this page needs in "staticParams" in its frontmatter.';
  assert.equal(
    await failure({ 'index.md': '# Home\n', 'g/[v]/_meta.json': values('v', 1001), 'g/[v]/a.md': '# A\n' }),
    `g/[v]/a.md would be made 1,001 times, once for each value of the folder g/[v] (1,001 values). One file can make at most 1,000 pages. ${fix}`,
  );
  const list = `[${Array.from({ length: 1001 }, (_, i) => `{ v: v${i} }`).join(', ')}]`;
  assert.equal(
    await failure({ 'index.md': '# Home\n', 'g/[v]/a.md': `---\nstaticParams: ${list}\n---\n` }),
    'g/[v]/a.md would be made 1,001 times, once for each item of "staticParams" in its frontmatter, for the folder g/[v]. One file can make at most 1,000 pages. List fewer values.',
  );
  // 1,000 pages from each of 21 files.
  const many: Record<string, string> = { 'index.md': '# Home\n', 'g/[v]/_meta.json': values('v', 1000) };
  for (let i = 0; i < 21; i++) many[`g/[v]/p${String(i).padStart(2, '0')}.md`] = '# P\n';
  assert.equal(
    await failure(many),
    'g/[v]/p20.md would be made 1,000 times, once for each value of the folder g/[v] (1,000 values), which would bring the pages made in [name] folders to 21,000. ' +
      `A site can make at most 20,000 pages in them, in all its languages. ${fix}`,
  );
});

test('two pages that would share an address stop the build, as other pages do', async () => {
  assert.equal(
    await failure({ 'index.md': '# Home\n', 'guides/[framework]/_meta.json': FRAMEWORKS, 'guides/[framework]/a.md': '# A\n', 'guides/next/a/index.md': '# A\n' }),
    'guides/[framework]/a.md and guides/next/a/index.md would both be the page at /guides/next/a. Rename one of them.',
  );
});

test('a # link is checked against the page it goes to, named by its address only when the others have the id', async () => {
  const build = await buildSite(
    await writeSite({
      'index.md': '# Home\n',
      'g/[framework]/_meta.json': FRAMEWORKS,
      'g/[framework]/a.mdx': "# A\n\n<show when={props.framework === 'astro'}>\n\n## Astro only\n\n</show>\n\n[Here](#astro-only) and [there](./b.md#nope).\n",
      'g/[framework]/b.md': '# B\n',
    }),
    { renderer },
  );
  assert.deepEqual(build.warnings, [
    'g/[framework]/a.mdx:9 links to #astro-only, but this page at /g/next/a/ has no heading or element with that id.',
    'g/[framework]/a.mdx:9 links to #nope, but g/[framework]/b.md has no heading or element with that id.',
  ]);
});

test('{props.name} in code stays as written: values go into text, headings and attributes', async () => {
  const build = await buildSite(
    await writeSite({
      'index.md': '# Home\n',
      'g/[framework]/_meta.json': FRAMEWORKS,
      'g/[framework]/a.mdx': `# A\n\n${fence}js\nconst framework = '{props.framework}';\n${fence}\n`,
    }),
    { renderer },
  );
  // Code is shown as written: values go into text, headings and attributes, not code.
  assert.match(text(build, 'g/astro/a.md'), /const framework = '\{props\.framework\}';/);
});
