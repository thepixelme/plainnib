import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { buildSite } from '../src/build.ts';
import { findExtra, fits, lineOf, MERMAID, projectFolder, TAKUMI, TEMML, TYPESCRIPT, type ExtraPackage } from '../src/extras.ts';

/*
 * The packages behind optional features (src/extras.ts): where they are looked for, which versions
 * are used, and what the messages say when none can be. Each feature's own tests check what is
 * done with its package.
 */

let scratch: string;
before(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'plainnib-packages-'));
});
after(() => rm(scratch, { recursive: true, force: true }));

let count = 0;
/** A new folder holding these files. */
async function folder(files: Record<string, string>): Promise<string> {
  const dir = join(scratch, `site-${++count}`);
  await mkdir(dir, { recursive: true });
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), content);
  }
  return dir;
}

/** A stand-in's package.json, at a version. */
const manifest = (name: string, version: string) => JSON.stringify({ name, version, exports: { '.': { import: './index.mjs' } } });
const MATH = { feature: 'Math', setting: '"math": true' };
const DIAGRAMS = { feature: 'Diagrams', setting: '"mermaid": true' };

// ---- Where a package is looked for ---------------------------------------------------------------

test("a package is looked for from the site's project, the nearest folder at or above the content folder with a package.json, as Node would", async () => {
  // The project's package, not one in a node_modules inside the content folder.
  const above = await folder({
    'package.json': '{}',
    'node_modules/temml/package.json': manifest('temml', '0.14.2'),
    'docs/plainnib.json': '{}',
    'docs/node_modules/temml/package.json': manifest('temml', '0.14.9'),
  });
  assert.equal(projectFolder(join(above, 'docs')), above);
  assert.equal(findExtra(TEMML, { ...MATH, folder: join(above, 'docs') }).folder, join(above, 'node_modules', 'temml'));
  // From the project, as Node looks: its own node_modules, then each folder's above it.
  const higher = await folder({ 'node_modules/temml/package.json': manifest('temml', '0.14.3'), 'shop/package.json': '{}', 'shop/docs/plainnib.json': '{}' });
  assert.equal(findExtra(TEMML, { ...MATH, folder: join(higher, 'shop', 'docs') }).folder, join(higher, 'node_modules', 'temml'));
  // A content folder that is the project itself uses its own node_modules.
  const own = await folder({ 'package.json': '{}', 'plainnib.json': '{}', 'node_modules/temml/package.json': manifest('temml', '0.14.4') });
  assert.equal(projectFolder(own), own);
  assert.equal(findExtra(TEMML, { ...MATH, folder: own }).folder, join(own, 'node_modules', 'temml'));
  // The nearest package.json makes the project, and a folder named package.json doesn't.
  const nearest = await folder({
    'package.json': '{}',
    'node_modules/temml/package.json': manifest('temml', '0.13.0'),
    'docs/package.json': '{}',
    'docs/node_modules/temml/package.json': manifest('temml', '0.14.5'),
    'docs/guides/package.json/index.md': '# Not a package.json\n',
  });
  assert.equal(findExtra(TEMML, { ...MATH, folder: join(nearest, 'docs') }).version, '0.14.5');
  assert.equal(projectFolder(join(nearest, 'docs', 'guides')), join(nearest, 'docs'));
});

test('a package in a node_modules inside the content folder is neither used nor run, unless the content folder is the project', async () => {
  const marker = join(scratch, 'RAN-AT-BUILD-TIME');
  /** A content folder with a Takumi planted in its node_modules, which leaves a mark when it is loaded. */
  const planted = {
    'docs/plainnib.json': JSON.stringify({ url: 'https://docs.example.com/', socialImages: true }),
    'docs/index.md': '# Home\n',
    'docs/node_modules/takumi-js/package.json': JSON.stringify({ name: 'takumi-js', version: '2.22.1', exports: { '.': './node.mjs', './node': './node.mjs' } }),
    'docs/node_modules/takumi-js/node.mjs': `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(marker)}, 'ran');\n`,
  };
  // No package.json anywhere above: looked for only beside plainnib.
  const alone = await folder(planted);
  await assert.rejects(buildSite(join(alone, 'docs')), {
    message:
      `Drawing preview pictures needs the package takumi-js 2.22.0 or a newer 2.x, because plainnib.json has "socialImages": true, but it isn't installed: ` +
      `no folder from ${join(alone, 'docs')} up has a package.json, so it was looked for only beside plainnib. To install it, the site needs a package.json, ` +
      `which lists the packages it uses: for example, run this in ${alone}, the folder above the content folder: npm init -y && npm i -D takumi-js@^2.22.1`,
  });
  // A project above the content folder: looked for from there.
  const project = await folder({ ...planted, 'package.json': '{}' });
  await assert.rejects(buildSite(join(project, 'docs')), {
    message:
      `Drawing preview pictures needs the package takumi-js 2.22.0 or a newer 2.x, because plainnib.json has "socialImages": true, but it isn't installed: ` +
      `it was looked for from ${project}, which holds the site's package.json, and beside plainnib. To install it, run this in ${project}: npm i -D takumi-js@^2.22.1`,
  });
  assert.equal(existsSync(marker), false, 'the planted package never ran');
  // The same files in a content folder that is the project are the project's own packages.
  const itself = await folder({ ...planted, 'docs/package.json': '{}' });
  await assert.rejects(buildSite(join(itself, 'docs')), /has no Renderer in takumi-js\/node/);
  assert.equal(existsSync(marker), true);
});

test("the message names the folder to install in, and never asks for a package.json in a content folder that isn't the project", async () => {
  const project = await folder({ 'package.json': '{}', 'docs/plainnib.json': '{}' });
  const docs = join(project, 'docs');
  assert.throws(() => findExtra(MERMAID, { ...DIAGRAMS, folder: docs }), {
    message: `Diagrams needs the package mermaid 12.0.0 or a newer 12.x, because plainnib.json has "mermaid": true, but it isn't installed: it was looked for from ${project}, which holds the site's package.json, and beside plainnib. To install it, run this in ${project}: npm i -D mermaid@^12.4.1`,
  });
  const alone = await folder({ 'docs/plainnib.json': '{}' });
  assert.throws(
    () => findExtra(MERMAID, { ...DIAGRAMS, folder: join(alone, 'docs') }),
    (error: Error) => {
      assert.match(error.message, new RegExp(`run this in ${alone.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}, the folder above the content folder: npm init -y && npm i -D mermaid@\\^12\\.4\\.1$`));
      assert.doesNotMatch(error.message, new RegExp(`in ${join(alone, 'docs').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:`));
      return true;
    },
  );
});

// ---- Which versions are used ---------------------------------------------------------------------

test('only the versions plainnib was made for are used: the oldest that works up to the next major, or for 0.x the next minor, and no pre-release', () => {
  const cases: [ExtraPackage, string, ReturnType<typeof fits>][] = [
    [TEMML, '0.14.0', 'yes'],
    [TEMML, '0.14.12', 'yes'],
    [TEMML, '0.13.9', 'older'],
    [TEMML, '0.15.0', 'newer'],
    [TEMML, '1.0.0', 'newer'],
    [TEMML, '0.14.2-rc.1', 'pre-release'],
    [MERMAID, '12.0.0', 'yes'],
    [MERMAID, '12.40.3', 'yes'],
    [MERMAID, '12.4.1+build.7', 'yes'],
    [MERMAID, '11.12.0', 'older'],
    [MERMAID, '12.0.0-rc.1', 'older'],
    [MERMAID, '12.5.0-rc.1', 'pre-release'],
    [MERMAID, '13.0.0', 'newer'],
    [MERMAID, '13.0.0-beta.5', 'newer'],
    [MERMAID, '12', 'unreadable'],
    [MERMAID, 'latest', 'unreadable'],
    [TAKUMI, '2.22.0', 'yes'],
    [TAKUMI, '2.99.1', 'yes'],
    [TAKUMI, '2.21.9', 'older'],
    [TAKUMI, '3.0.0', 'newer'],
    [TAKUMI, '2.23.0-rc.1', 'pre-release'],
    // TypeScript's release candidates are taken too, and its other pre-releases aren't.
    [TYPESCRIPT, '7.1.0', 'yes'],
    [TYPESCRIPT, '7.3.2', 'yes'],
    [TYPESCRIPT, '7.1.1-rc', 'yes'],
    [TYPESCRIPT, '7.1.2-rc.1', 'yes'],
    [TYPESCRIPT, '7.1.0-rc', 'yes'],
    [TYPESCRIPT, '7.0.2', 'older'],
    [TYPESCRIPT, '7.0.5-rc', 'older'],
    [TYPESCRIPT, '7.1.0-beta', 'older'],
    [TYPESCRIPT, '7.2.0-beta', 'pre-release'],
    [TYPESCRIPT, '7.2.0-dev.20261210.1', 'pre-release'],
    // A release candidate's tag is `rc`, or `rc.` and a number, written as TypeScript writes it.
    [TYPESCRIPT, '7.2.0-rc.12', 'yes'],
    [TYPESCRIPT, '7.1.1-rc-nightly.20261210', 'pre-release'],
    [TYPESCRIPT, '7.1.1-rcbeta', 'pre-release'],
    [TYPESCRIPT, '7.1.1-rc.1.2', 'pre-release'],
    [TYPESCRIPT, '7.1.1-rc.x', 'pre-release'],
    [TYPESCRIPT, '7.1.1-RC', 'pre-release'],
    [TYPESCRIPT, '8.0.0', 'newer'],
    [TYPESCRIPT, '8.0.0-rc', 'newer'],
  ];
  for (const [extra, version, expected] of cases) assert.equal(fits(version, extra.minimum, extra.releaseCandidates), expected, `${extra.name} ${version}`);
  assert.deepEqual([TEMML, MERMAID, TAKUMI, TYPESCRIPT].map((extra) => lineOf(extra.minimum)), ['0.14', '12', '2', '7']);
  // Only TypeScript takes release candidates.
  assert.deepEqual([TEMML, MERMAID, TAKUMI].map((extra) => extra.releaseCandidates), [undefined, undefined, undefined]);
});

test('a version too new, or a pre-release, stops with the line plainnib works with and the command that installs it', async () => {
  const found = async (name: string, version: string) => {
    const dir = await folder({ 'package.json': '{}', [`node_modules/${name}/package.json`]: manifest(name, version) });
    return { dir, at: join(dir, 'node_modules', name) };
  };
  const beta = await found('mermaid', '13.0.0-beta.5');
  assert.throws(() => findExtra(MERMAID, { ...DIAGRAMS, folder: beta.dir }), {
    message: `Diagrams needs the package mermaid 12.0.0 or a newer 12.x, because plainnib.json has "mermaid": true, but the one found is 13.0.0-beta.5, in ${beta.at}, and plainnib works with mermaid 12. To install that, run this in ${beta.dir}: npm i -D mermaid@^12.4.1`,
  });
  const next = await found('temml', '0.15.0');
  assert.throws(() => findExtra(TEMML, { ...MATH, folder: next.dir }), {
    message: `Math needs the package temml 0.14.0 or a newer 0.14.x, because plainnib.json has "math": true, but the one found is 0.15.0, in ${next.at}, and plainnib works with temml 0.14. To install that, run this in ${next.dir}: npm i -D temml@^0.14.1`,
  });
  const candidate = await found('mermaid', '12.5.0-rc.1');
  assert.throws(() => findExtra(MERMAID, { ...DIAGRAMS, folder: candidate.dir }), {
    message: `Diagrams needs the package mermaid 12.0.0 or a newer 12.x, because plainnib.json has "mermaid": true, but the one found is 12.5.0-rc.1, a pre-release, in ${candidate.at}, and plainnib works with releases of mermaid 12. To install one, run this in ${candidate.dir}: npm i -D mermaid@^12.4.1`,
  });
  // The same through a build.
  await writeFile(join(beta.dir, 'plainnib.json'), '{"mermaid": true}');
  await assert.rejects(buildSite(beta.dir), /the one found is 13\.0\.0-beta\.5, .* and plainnib works with mermaid 12\./);
});

// ---- The project's files --------------------------------------------------------------------------

test("a project's package files at the top of the content folder aren't published, though files of the same names further in are", async () => {
  const names = ['package.json', 'package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lock', 'bun.lockb'];
  const dir = await folder({ 'index.md': '# Home\n', ...Object.fromEntries(names.flatMap((name) => [[name, '{}'], [`examples/${name}`, '{}']])) });
  const site = await buildSite(dir);
  for (const name of names) {
    assert.equal(site.files.has(name), false, name);
    assert.equal(site.files.has(`examples/${name}`), true, `examples/${name}`);
  }
});
