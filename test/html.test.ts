import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { buildSite } from '../src/build.ts';
import { apiSiteFiles } from '../src/api/site.ts';
import { htmlFoldersOnDisk, loadConfig } from '../src/config.ts';
import { makeVersion } from '../src/content/make-version.ts';

/*
 * HTML pages without the parse5 package: the `html` setting and its checks, the message when the
 * package can't be used, and `plainnib version`, which copies the setting's folders without
 * reading them. The pages themselves are tested with the package in test/extras/html.extras.ts,
 * run by `npm run test:extras`.
 */

let scratch: string;
before(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'plainnib-html-'));
});
after(() => rm(scratch, { recursive: true, force: true }));

let count = 0;
/** A new folder holding these files. */
async function folder(files: Record<string, string>): Promise<string> {
  const dir = join(scratch, `site-${++count}`);
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), content);
  }
  return dir;
}

const REPORT = '<!doctype html><title>Q3</title><main><h2>Totals</h2><p>Up 12%.</p></main>\n';

test('"html" is off by default, and takes the folders in the content folder whose HTML files become pages', async () => {
  assert.deepEqual((await loadConfig(await folder({ 'plainnib.json': '{}' }))).html, []);
  const dir = await folder({
    'plainnib.json': '{"html": ["reports", "./reports/", "exports\\\\2026", "  manual  "]}',
    'reports/q3.html': REPORT,
    'exports/2026/a.html': REPORT,
    'manual/index.html': REPORT,
  });
  // Written as the settings like: with "./", a "/" at the end, a backslash or spaces. Each is read once.
  assert.deepEqual((await loadConfig(dir)).html, ['reports', 'exports/2026', 'manual']);
});

test('"html" refuses what isn\'t a folder inside the content folder', async () => {
  const dir = await folder({ 'reports/q3.html': REPORT, 'index.md': '# Home\n', '.hidden/a.html': REPORT, 'node_modules/x/a.html': REPORT });
  const outside = await folder({ 'a.html': REPORT });
  await symlink(outside, join(dir, 'linked'));
  // Checked as the build reads the content folder, before parse5 is looked for.
  const refused = async (value: unknown, message: string) => {
    await writeFile(join(dir, 'plainnib.json'), JSON.stringify({ html: value }));
    await assert.rejects(buildSite(dir), { message });
  };
  const list = 'plainnib.json: "html" must be a list of folders in the content folder whose .html files become pages, written relative to it, such as ["reports"].';
  await refused('reports', list);
  await refused([1], list);
  await refused({ folder: 'reports' }, list);
  const notInside = (written: string) =>
    `plainnib.json: "html" has ${JSON.stringify(written)}, which isn't a folder inside the content folder written relative to it, such as "reports". ` +
    'The content folder itself, folders outside it, and names starting with "." or in node_modules can\'t be used.';
  for (const written of ['', '.', './', '/srv/reports', '../reports', 'reports/../..', 'https://example.com/reports', '.hidden', 'node_modules/x']) {
    await refused([written], notInside(written));
  }
  await refused(['exports'], 'plainnib.json: "html" has "exports", but the content folder has no folder exports.');
  await refused(['reports/old'], 'plainnib.json: "html" has "reports/old", but the content folder has no folder reports/old.');
  await refused(['index.md'], 'plainnib.json: "html" has "index.md", but index.md is a file. Name the folder that holds the HTML files.');
  await refused(['linked'], 'plainnib.json: "html" has "linked", but linked is a link, which plainnib doesn\'t follow. Put the folder itself there, not a link to it.');
});

test('"html" names each folder as it is written on disk: accents written another way are read as it, other capitals are refused', async () => {
  // é as e and an accent on disk, and as one character in the settings, or the other way round: the same letters, as a Mac's disk finds them.
  const decomposed = 'rapporte\u0301';
  const composed = 'rapport\u00e9';
  const dir = await folder({ 'index.md': '# Home\n', [`${decomposed}/q3.html`]: REPORT, [`${composed}s/q4.html`]: REPORT, 'exports/2026/a.html': REPORT });
  // The name as the disk keeps it, which the content walk reads: an older Mac disk keeps é as e and an accent whichever way it was written.
  const onDisk = async (letters: string) => (await readdir(dir)).find((name) => name.normalize('NFC') === letters.normalize('NFC'));
  const setting = async (value: unknown, root = dir) => {
    await writeFile(join(dir, 'plainnib.json'), JSON.stringify({ html: value }));
    return htmlFoldersOnDisk((await loadConfig(root)).html, root);
  };
  assert.deepEqual(await setting([composed, `${decomposed}s`]), [await onDisk(decomposed), await onDisk(`${composed}s`)]);
  // Written both ways, it is one folder.
  assert.deepEqual(await setting([composed, decomposed]), [await onDisk(decomposed)]);

  const refused = async (value: string, path: string, written = value) => {
    await assert.rejects(setting([value]), {
      message:
        `plainnib.json: "html" has ${JSON.stringify(written)}, but the folder is written ${path} in the content folder. Write ${JSON.stringify(path)}, with its capitals as they are: ` +
        'on the servers most sites are built on, other capitals name another folder.',
    });
  };
  await refused('Exports', 'exports');
  await refused('exports/2026/../../EXPORTS/2026', 'exports/2026', 'EXPORTS/2026');
  await refused(`${composed.toUpperCase()}`, (await onDisk(decomposed)) as string);
  await assert.rejects(setting(['Exports/2027']), { message: 'plainnib.json: "html" has "Exports/2027", but the content folder has no folder Exports/2027.' });
  // The build stops on it as it reads the content folder.
  await writeFile(join(dir, 'plainnib.json'), JSON.stringify({ html: ['Exports'] }));
  await assert.rejects(buildSite(dir), { message: /^plainnib\.json: "html" has "Exports", but the folder is written exports in the content folder\./ });

  // The same through a link to the content folder, and for a version's copy.
  const linked = join(scratch, `linked-${++count}`);
  await symlink(dir, linked);
  assert.deepEqual(await setting([composed], linked), [await onDisk(decomposed)]);
  await assert.rejects(setting(['Exports'], linked), { message: /^plainnib\.json: "html" has "Exports", but the folder is written exports in the content folder\./ });
  await mkdir(join(dir, 'versions', '1.0', 'exports'), { recursive: true });
  await assert.rejects(setting(['versions/1.0/Exports']), { message: /^plainnib\.json: "html" has "versions\/1\.0\/Exports", but the folder is written versions\/1\.0\/exports in the content folder\./ });
});

test('plainnib version copies a folder of "html" written with accents another way, and names the copy as the disk does', async () => {
  const decomposed = 'rapporte\u0301';
  const dir = await folder({ 'plainnib.json': JSON.stringify({ html: ['rapport\u00e9'] }), 'index.md': '# Home\n', [`${decomposed}/q3.html`]: REPORT });
  const name = (await readdir(dir)).find((each) => each.normalize('NFC') === 'rapport\u00e9') as string;
  const made = await makeVersion(dir, '1.0');
  assert.ok(made.changes.includes(`Added versions/1.0/${name} to "html", so its HTML files are pages in the new version too.`), made.changes.join('\n'));
  assert.deepEqual(htmlFoldersOnDisk((await loadConfig(dir)).html, dir), [name, `versions/1.0/${name}`]);
  assert.equal(await readFile(join(dir, 'versions', '1.0', name, 'q3.html'), 'utf8'), REPORT);
});

test('a site made from API files doesn\'t stop on an "html" folder its settings name but it doesn\'t have', async () => {
  const dir = await folder({
    'plainnib.json': '{"html": ["reports"]}',
    'shop.yaml': 'openapi: 3.1.0\ninfo:\n  title: Shop API\n  version: 1.0.0\npaths: {}\n',
  });
  const api = apiSiteFiles([join(dir, 'shop.yaml')]);
  const site = await buildSite(api.root, { api });
  assert.ok(site.files.has('index.html'));
});

test('a site with "html" stops when parse5 isn\'t installed, with the command that installs it', async () => {
  const dir = await folder({ 'plainnib.json': '{"html": ["reports"]}', 'index.md': '# Home\n', 'reports/q3.html': REPORT });
  await assert.rejects(buildSite(dir), {
    message:
      'HTML pages needs the package parse5 8.0.0 or a newer 8.x, because plainnib.json has "html": ["reports"], but it isn\'t installed: ' +
      `no folder from ${dir} up has a package.json, so it was looked for only beside plainnib. To install it, the site needs a package.json, ` +
      `which lists the packages it uses: for example, run this in ${dirname(dir)}, the folder above the content folder: npm init -y && npm i -D parse5@^8.1.1`,
  });
  // Too old, or not the package plainnib reads with.
  const project = { 'package.json': '{}', 'plainnib.json': '{"html": ["reports"]}', 'reports/q3.html': REPORT };
  const old = await folder({ ...project, 'node_modules/parse5/package.json': '{"name": "parse5", "version": "7.3.0", "main": "index.js"}' });
  await assert.rejects(buildSite(old), {
    message: `HTML pages needs the package parse5 8.0.0 or a newer 8.x, because plainnib.json has "html": ["reports"], but the one found is 7.3.0, in ${join(old, 'node_modules', 'parse5')}. To update it, run this in ${old}: npm i -D parse5@^8.1.1`,
  });
  const other = await folder({
    ...project,
    'node_modules/parse5/package.json': '{"name": "parse5", "version": "8.1.1", "type": "module", "exports": "./index.js"}',
    'node_modules/parse5/index.js': 'export const serialize = () => "";\n',
  });
  await assert.rejects(buildSite(other), {
    message: `parse5 8.1.1 in ${join(other, 'node_modules', 'parse5')} has no parse, which plainnib uses to read HTML pages. Install it again, or another version.`,
  });
});

test('without "html", HTML files are copied as they are, and no package is looked for', async () => {
  const dir = await folder({ 'plainnib.json': '{}', 'index.md': '# Home\n\nSee [the report](reports/q3.html).\n', 'reports/q3.html': REPORT });
  const site = await buildSite(dir);
  assert.deepEqual(site.warnings, []);
  assert.equal(site.files.get('reports/q3.html')?.source, join(dir, 'reports', 'q3.html'));
  assert.match(String(site.files.get('index.html')?.data), /<a href="\/reports\/q3\.html">the report<\/a>/);
});

test('plainnib version copies the folders of "html" it copied, and keeps the entries of other versions', async () => {
  const dir = await folder({
    'plainnib.json': JSON.stringify({ html: ['reports', 'manual'], versions: [{ name: '2.0' }, { name: '1.0' }] }),
    'index.md': '# Home\n',
    'reports/q3.html': REPORT,
    'reports/2025/q4.html': REPORT,
    'versions/1.0/index.md': '# Home\n',
    'versions/1.0/reports/q2.html': REPORT,
  });
  // A folder with nothing the build reads is there, but has no files to copy.
  await mkdir(join(dir, 'manual', '.drafts'), { recursive: true });
  await writeFile(join(dir, 'manual', '.drafts', 'a.html'), REPORT);
  const settings = JSON.parse(await readFile(join(dir, 'plainnib.json'), 'utf8')) as { html: string[] };
  settings.html.push('versions/1.0/reports');
  await writeFile(join(dir, 'plainnib.json'), JSON.stringify(settings));

  const made = await makeVersion(dir, '1.5');
  assert.deepEqual(made.changes, [
    'Added the version "1.5" to "versions", after the current docs, "2.0".',
    'Added versions/1.5/reports to "html", so its HTML files are pages in the new version too.',
  ]);
  assert.deepEqual((JSON.parse(await readFile(join(dir, 'plainnib.json'), 'utf8')) as { html: string[] }).html, [
    'reports',
    'manual',
    'versions/1.0/reports',
    'versions/1.5/reports',
  ]);
  assert.equal(await readFile(join(dir, 'versions', '1.5', 'reports', '2025', 'q4.html'), 'utf8'), REPORT);
  // The setting it wrote is one the build reads.
  assert.deepEqual((await loadConfig(dir)).html, ['reports', 'manual', 'versions/1.0/reports', 'versions/1.5/reports']);
});
