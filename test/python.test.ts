// Python pages from griffe's JSON: a page per module and per class, docstrings in sections in
// Google's and NumPy's styles or whole, private names, `__all__`, imported names, links to the
// source on GitHub, untrusted docstrings, problems in the file, MCP, and versions. The dumps in
// test/fixtures/python/api were made with griffe from the package beside them (see _dumps.md there).

import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { link, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildSite, type SiteBuild } from '../src/build.ts';
import { loadConfig } from '../src/config.ts';
import { makeVersion } from '../src/content/make-version.ts';
import { MarkdownRenderer } from '../src/markdown/render.ts';
import { createDocsMcpHandler, type DocsMcpHandler } from '../src/mcp/http.ts';
import { buildSource } from '../src/mcp/source.ts';
import { exprText, parameterItems } from '../src/python/expr.ts';
import type { PyExpr } from '../src/python/model.ts';
import { builtOrTooDeep } from '../src/python/site.ts';
import { withDoctests } from '../src/python/view.ts';

const FIXTURE = fileURLToPath(new URL('./fixtures/python', import.meta.url));
const DUMPS = ['google', 'numpy', 'plain'].map((style) => `api/geometry-${style}.json`);
const GOOGLE = { file: 'api/geometry-google.json', folder: 'reference/python', source: 'src' };

let scratch: string;
let fixture: SiteBuild;
// One renderer for every build, so code highlighting starts once.
const renderer = new MarkdownRenderer();

before(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'plainnib-python-'));
  fixture = await buildSite(FIXTURE, { renderer });
});
after(() => rm(scratch, { recursive: true, force: true }));

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

/** Writes a content folder with the fixture's dumps in `api/`, and `files` over them. */
async function writeSite(files: Record<string, string> = {}, python: unknown[] = [GOOGLE], more: Record<string, unknown> = { github: { repo: 'example/geometry', branch: 'main' } }): Promise<string> {
  const dir = await mkdtemp(join(scratch, 'site-'));
  const dumps = Object.fromEntries(await Promise.all(DUMPS.map(async (file) => [file, await readFile(join(FIXTURE, file), 'utf8')])));
  const all = { 'plainnib.json': json({ title: 'Geometry', url: 'https://docs.example.com/', python, ...more }), 'index.md': '# Home\n', ...dumps, ...files };
  for (const [path, data] of Object.entries(all)) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), data);
  }
  return dir;
}

async function build(files?: Record<string, string>, python?: unknown[], more?: Record<string, unknown>): Promise<SiteBuild> {
  return buildSite(await writeSite(files, python, more), { renderer });
}

const text = (site: SiteBuild, path: string) => {
  const data = site.files.get(path)?.data;
  assert.ok(data !== undefined, `the build has ${path}`);
  return typeof data === 'string' ? data : Buffer.from(data).toString('utf8');
};
const prose = (site: SiteBuild, path: string) => /<div class="prose">([^]*?)<\/div>\n<\/article>/.exec(text(site, path))?.[1] ?? '';
const sidebar = (site: SiteBuild, path = 'index.html') => /<aside class="sidebar"[^]*?<\/aside>/.exec(text(site, path))?.[0] ?? '';
const pathsIn = (site: SiteBuild, folder: string) => site.pages.map((page) => page.path).filter((path) => path === folder || path.startsWith(`${folder}/`));

/** Every file of a build, as text: the files it makes, and those it copies from the content folder. */
async function everyFile(site: SiteBuild): Promise<Map<string, string>> {
  const files = new Map<string, string>();
  for (const [path, file] of site.files) {
    const data = file.data ?? (file.source ? await readFile(file.source) : '');
    files.set(path, typeof data === 'string' ? data : Buffer.from(data).toString('utf8'));
  }
  return files;
}

// ---- Dumps written by hand ----------------------------------------------------------------------------------

type Json = Record<string, unknown>;
const fileOf = (path: string) => `${path.replaceAll('.', '/')}.py`;
const pyModule = (path: string, members: Record<string, Json> = {}, more: Json = {}): Json => ({
  kind: 'module',
  name: path.split('.').pop(),
  path,
  filepath: `/home/dev/pylib/src/${fileOf(path)}`,
  relative_package_filepath: fileOf(path),
  lineno: 1,
  endlineno: 20,
  members,
  ...more,
});
const pyClass = (path: string, members: Record<string, Json> = {}, more: Json = {}): Json => ({ kind: 'class', name: path.split('.').pop(), path, lineno: 2, endlineno: 9, bases: [], decorators: [], members, ...more });
const pyFunction = (path: string, more: Json = {}): Json => ({ kind: 'function', name: path.split('.').pop(), path, lineno: 3, endlineno: 4, parameters: [], returns: null, decorators: [], ...more });
const docstring = (value: string, parsed = true): Json => ({ value, lineno: 1, endlineno: 1, ...(parsed ? { parsed: [{ kind: 'text', value }] } : {}) });

// ---- The pages ----------------------------------------------------------------------------------------------

test('a dump makes a page per module and per class, in folders that follow the package, with no warnings', () => {
  assert.deepEqual(fixture.warnings, []);
  assert.deepEqual(pathsIn(fixture, 'reference/python'), [
    'reference/python',
    'reference/python/geometry',
    // `Unit` is kept in the private module `_units`, and the package exports it, so its page is in the package's folder.
    'reference/python/geometry/unit',
    'reference/python/geometry/io',
    'reference/python/geometry/io/svg',
    'reference/python/geometry/measure',
    'reference/python/geometry/shapes',
    'reference/python/geometry/shapes/shape',
    'reference/python/geometry/shapes/point',
    'reference/python/geometry/shapes/circle',
    'reference/python/geometry/shapes/circle/style',
  ]);
  const nav = sidebar(fixture);
  for (const title of ['Python API', 'geometry', 'geometry.shapes', 'Point', 'Style']) assert.match(nav, new RegExp(`>${title.replaceAll('.', '\\.')}<`));
  // The overview lists every module and class, with the first line of each docstring.
  const overview = text(fixture, 'reference/python.md');
  assert.match(overview, /^# Python API\n\n> Points and shapes on a flat plane, and the distances between them\.\n\n## Modules\n\n- \[`geometry`\]\(https:\/\/docs\.example\.com\/reference\/python\/geometry\.md\) – Points and shapes/);
  assert.match(overview, /## Classes\n\n- \[`geometry\.Unit`\]\([^)]*\/geometry\/unit\.md\) – A unit of length\.\n/);
  assert.match(overview, /- \[`geometry\.shapes\.Circle\.Style`\]\([^)]*\/geometry\/shapes\/circle\/style\.md\) – How a circle is drawn\./);
  assert.match(text(fixture, 'llms.txt'), /- \[geometry\.measure\]\(https:\/\/docs\.example\.com\/reference\/python\/geometry\/measure\.md\): Distances between points\./);
  // The home page links to a function's heading, whose id is its dotted path.
  assert.match(prose(fixture, 'index.html'), /href="\/reference\/python\/geometry\/shapes\/point\/#geometry\.shapes\.Point\.moved"/);
});

test("a module's page shows its docstring, its submodules and classes, and its attributes and functions in full", () => {
  const page = text(fixture, 'reference/python/geometry.md');
  assert.match(page, /^# geometry\n\n> Points and shapes on a flat plane, and the distances between them\.\n\n`module geometry`\n\nSource: \[`geometry\/__init__\.py`\]\(https:\/\/github\.com\/example\/geometry\/blob\/main\/src\/geometry\/__init__\.py\)\.\n\nImport what you need from the package itself:\n\n```python\nfrom geometry import Point, distance\n```\n/);
  assert.match(page, /## Modules\n\n- \[`geometry\.io`\]\([^)]*\) – Reading and writing shapes\.\n- \[`geometry\.measure`\]\([^)]*\) – Distances between points\.\n- \[`geometry\.shapes`\]/);
  assert.match(page, /### `ORIGIN`\n\n```python\nORIGIN: Point = Point\(0\.0, 0\.0\)\n```\n\nSource: \[`geometry\/__init__\.py`\]\([^)]*#L16\), line 16\.\n\nThe point where both axes cross\.\n/);
  assert.match(page, /### `make_unit`\n\n```python\nmake_unit\(unit: Unit \| None = None\) -> Point\n```\n/);
  const html = prose(fixture, 'reference/python/geometry/index.html');
  assert.match(html, /<h3 id="geometry\.make_unit"><code>make_unit<\/code>/);
  // Names in an annotation link to where the package shows them, in the page; the Markdown copy has the code alone.
  assert.match(html, /<code><a href="\/reference\/python\/geometry\/unit\/">Unit<\/a> \| None<\/code> \(default <code>None<\/code>\) – What one step is\./);
  assert.match(page, /- `unit`: `Unit \| None` \(default `None`\) – What one step is\. Without it, a step is 1\./);
});

test("__all__ decides what a module's page shows, in its order; elsewhere members follow their lines, and imported names are left out", () => {
  const page = text(fixture, 'reference/python/geometry.md');
  const headings = [...page.matchAll(/^#{2,3} (.+)$/gm)].map((match) => match[1]);
  assert.deepEqual(headings, ['Modules', 'Classes', 'Attributes', '`ORIGIN`', 'Functions', '`distance`', '`make_unit`']);
  assert.match(page, /## Classes\n\n- \[`Point`\][^\n]*\n- \[`Circle`\][^\n]*\n- \[`Unit`\][^\n]*\n/);
  // A public function `__all__` leaves out, and a private attribute, aren't shown.
  assert.doesNotMatch(page, /not_listed|_registry/);
  // A module without `__all__` shows what it defines, by line, but not what it imports (`math`, `ClassVar`).
  const shapes = text(fixture, 'reference/python/geometry/shapes.md');
  assert.deepEqual([...shapes.matchAll(/^#{2,3} (.+)$/gm)].map((match) => match[1]), ['Classes', 'Type aliases', '`Pair`', 'Attributes', '`DEFAULT_NAME`']);
  assert.match(shapes, /## Classes\n\n- \[`Shape`\][^\n]*\n- \[`Point`\][^\n]*\n- \[`Circle`\]/);
  assert.doesNotMatch(shapes, /`math`|ClassVar/);
});

test('an imported name links to where it is defined, and a class kept in a private module is shown where the package exports it', () => {
  const page = text(fixture, 'reference/python/geometry.md');
  assert.match(page, /- \[`Point`\]\(https:\/\/docs\.example\.com\/reference\/python\/geometry\/shapes\/point\.md\) \(imported from `geometry\.shapes\.Point`\) – A point on the plane\./);
  assert.match(page, /### `distance`\n\nImported from \[`geometry\.measure\.distance`\]\(https:\/\/docs\.example\.com\/reference\/python\/geometry\/measure\.md#geometry\.measure\.distance\)\.\n\nMeasure the straight line between two points\.\n/);
  assert.match(page, /- \[`Unit`\]\(https:\/\/docs\.example\.com\/reference\/python\/geometry\/unit\.md\) – A unit of length\.\n/);
  const unit = text(fixture, 'reference/python/geometry/unit.md');
  assert.match(unit, /^# Unit\n\n> A unit of length\.\n\n`class geometry\.Unit`\n\nSource: \[`geometry\/_units\.py`\]\(https:\/\/github\.com\/example\/geometry\/blob\/main\/src\/geometry\/_units\.py#L4-L25\), lines 4–25\.\n/);
  assert.match(prose(fixture, 'reference/python/geometry/unit/index.html'), /<h3 id="geometry\.Unit\.to_metres">/);
  // Its module's private helper isn't shown anywhere.
  assert.ok(![...fixture.files.keys()].some((path) => path.includes('_units') && !path.startsWith('pylib/')));
});

test("a class's page shows its bases, its docstring in sections, and its attributes and methods, special methods too", () => {
  const circle = text(fixture, 'reference/python/geometry/shapes/circle.md');
  assert.match(circle, /^# Circle\n\n> A circle, from its centre and radius\.\n\n`class geometry\.shapes\.Circle\(Shape\)`\n/);
  assert.match(prose(fixture, 'reference/python/geometry/shapes/circle/index.html'), /<code class="api-path">geometry\.shapes\.Circle\(<a href="\/reference\/python\/geometry\/shapes\/shape\/">Shape<\/a>\)<\/code>/);
  assert.match(circle, /See \[the measures\]\(https:\/\/example\.com\/measures\) for more\./);
  assert.match(circle, /## Classes\n\n- \[`Style`\]\([^)]*\/circle\/style\.md\) – How a circle is drawn\.\n/);

  const point = text(fixture, 'reference/python/geometry/shapes/point.md');
  assert.deepEqual(
    [...point.matchAll(/^#{2,3} (.+)$/gm)].map((match) => match[1]),
    ['Attributes', '`x`', '`y`', '`norm`', 'Methods', '`__init__`', '`__repr__`', '`from_pair`', '`moved`'],
  );
  // A private method isn't shown.
  assert.doesNotMatch(point, /_check/);
  assert.match(point, /### `norm`\n\n\(property\)\n\n```python\nnorm: float\n```\n/);
  assert.match(point, /### `from_pair`\n\n```python\n@classmethod\nfrom_pair\(pair: Pair\) -> Point\n```\n/);
  // A long signature has a line for each parameter, with `/` and `*` where Python puts them, and no `self`.
  assert.match(point, /```python\nmoved\(\n    dx: float,\n    \/,\n    dy: float = 0\.0,\n    \*steps: float,\n    scale: float = 1\.0,\n    \*\*labels: str,\n\) -> Point\n```/);
  assert.match(point, /\*\*Parameters\*\*\n\n- `dx`: `float` – How far to move right\.\n- `dy`: `float` \(default `0\.0`\) – How far to move up\.\n- `\*steps`: `float` – More moves right, one after another\.\n/);
  assert.match(point, /\*\*Returns\*\*\n\n- \[`Point`\]\(https:\/\/docs\.example\.com\/reference\/python\/geometry\/shapes\/point\.md\) – A new point; this one stays where it is\.\n\n\*\*Raises\*\*\n\n- `ValueError` – When `scale` is zero\.\n\n\*\*Examples\*\*\n\n```python\n>>> Point\(1\.0, 2\.0\)\.moved\(1\.0\)\nPoint\(2\.0, 2\.0\)\n```/);
  // A type alias of its module links to its heading there.
  assert.match(point, /- `pair`: \[`Pair`\]\(https:\/\/docs\.example\.com\/reference\/python\/geometry\/shapes\.md#geometry\.shapes\.Pair\) – The coordinates\./);
  // The class's own docstring: an Examples section with prose and code.
  assert.match(point, /\*\*Examples\*\*\n\nPoints are made from two coordinates:\n\n```python\n>>> Point\(3\.0, 4\.0\)\.norm\n5\.0\n```\n\n## Attributes/);
});

test("docstrings are split into sections in NumPy's style too, and a docstring in another style is shown whole", () => {
  const numpy = text(fixture, 'reference/numpy/geometry/measure.md');
  assert.match(numpy, /\*\*Parameters\*\*\n\n- `a`: \[`Point`\]\(https:\/\/docs\.example\.com\/reference\/numpy\/geometry\/shapes\/point\.md\) – The first point\.\n- `b`: /);
  assert.match(numpy, /\*\*Returns\*\*\n\n- `float` – How far apart they are\.\n\n\*\*Raises\*\*\n\n- `TypeError` – When either isn't a point\.\n/);
  assert.match(numpy, /- `exact`: `bool` \(default `False`\) – Whether to work it out exactly, by default False\./);
  // The Google dump reads measure.py's NumPy docstrings as text; its examples are code all the same.
  const google = text(fixture, 'reference/python/geometry/measure.md');
  assert.doesNotMatch(google, /- `a`: /);
  assert.match(google, /\*\*Parameters\*\*\n\na : Point\nThe first point\./);
  assert.match(google, /```python\n>>> distance\(Point\(0\.0, 0\.0\), Point\(3\.0, 4\.0\)\)\n5\.0\n```/);
});

test('without a docstring style, docstrings are shown whole, as Markdown', () => {
  const point = text(fixture, 'reference/plain/geometry/shapes/point.md');
  assert.doesNotMatch(point, /\*\*Parameters\*\*|\*\*Returns\*\*/);
  assert.match(point, /Move the point\.\n\nArgs:\ndx: How far to move right\.\ndy: How far to move up\.\n/);
  // The entry names no `source` folder, so links go to the repository's top.
  assert.match(point, /\(https:\/\/github\.com\/example\/geometry\/blob\/main\/geometry\/shapes\.py#L86-L116\), lines 86–116\./);
});

test('private names are shown with "private": true, and an exported class then links to its page in the private module', async () => {
  const site = await build({}, [{ ...GOOGLE, private: true }]);
  assert.deepEqual(site.warnings, []);
  assert.deepEqual(pathsIn(site, 'reference/python/geometry/_units'), ['reference/python/geometry/_units', 'reference/python/geometry/_units/unit']);
  assert.ok(!pathsIn(site, 'reference/python').includes('reference/python/geometry/unit'));
  assert.match(text(site, 'reference/python/geometry.md'), /- \[`Unit`\]\(https:\/\/docs\.example\.com\/reference\/python\/geometry\/_units\/unit\.md\) \(imported from `geometry\._units\.Unit`\)/);
  assert.match(text(site, 'reference/python/geometry/shapes/point.md'), /### `_check`\n/);
  assert.match(text(site, 'reference/python/geometry/shapes.md'), /### `_helper`\n/);
  assert.match(text(site, 'reference/python/geometry/_units.md'), /### `_scale`\n/);
  // `__all__` still decides what the package's page shows.
  assert.doesNotMatch(text(site, 'reference/python/geometry.md'), /_registry|not_listed/);
});

test('links to the source go to the lines of each object, on the branch "github" names or else the default one, and need a repository', async () => {
  const point = text(fixture, 'reference/python/geometry/shapes/point.md');
  assert.match(point, /### `moved`[^#]*Source: \[`geometry\/shapes\.py`\]\(https:\/\/github\.com\/example\/geometry\/blob\/main\/src\/geometry\/shapes\.py#L86-L116\), lines 86–116\./);
  assert.match(point, /^Source: \[`geometry\/shapes\.py`\]\(https:\/\/github\.com\/example\/geometry\/blob\/main\/src\/geometry\/shapes\.py#L41-L120\), lines 41–120\.$/m);
  const head = await build({}, [GOOGLE], { github: { repo: 'example/geometry' } });
  assert.match(text(head, 'reference/python/geometry/shapes/point.md'), /\(https:\/\/github\.com\/example\/geometry\/blob\/HEAD\/src\/geometry\/shapes\.py#L41-L120\)/);
  for (const github of [undefined, 'https://github.com/example/geometry']) {
    const site = await build({}, [GOOGLE], github === undefined ? {} : { github });
    assert.deepEqual(site.warnings, []);
    assert.doesNotMatch(text(site, 'reference/python/geometry/shapes/point.md'), /Source:|github\.com/);
  }
});

test("with edit links, a module's or class's page opens its source file in GitHub's editor, and a page without one has none", async () => {
  const editLink = (site: SiteBuild, path: string) => /<a class="edit-link" href="([^"]*)"/.exec(text(site, path))?.[1];
  const github = { github: { repo: 'example/geometry', branch: 'main', edit: true, folder: 'docs' } };
  const site = await build({}, [GOOGLE, { file: 'api/geometry-plain.json', folder: 'reference/plain' }], github);
  assert.deepEqual(site.warnings, []);
  assert.equal(editLink(site, 'reference/python/geometry/shapes/point/index.html'), 'https://github.com/example/geometry/edit/main/src/geometry/shapes.py');
  assert.equal(editLink(site, 'reference/python/geometry/index.html'), 'https://github.com/example/geometry/edit/main/src/geometry/__init__.py');
  // A class kept in a private module and shown where the package exports it opens the file it is in.
  assert.equal(editLink(site, 'reference/python/geometry/unit/index.html'), 'https://github.com/example/geometry/edit/main/src/geometry/_units.py');
  // Without "source", the package is at the top of the repository.
  assert.equal(editLink(site, 'reference/plain/geometry/shapes/point/index.html'), 'https://github.com/example/geometry/edit/main/geometry/shapes.py');
  // The overview has no source file of its own, and never opens the JSON; a page written by hand opens its own file.
  assert.equal(editLink(site, 'reference/python/index.html'), undefined);
  assert.ok(![...site.files.values()].some((file) => typeof file.data === 'string' && /edit\/main\/docs\/api\//.test(file.data)));
  assert.equal(editLink(site, '404.html'), undefined);

  // A dump made without --full says no file, so its pages have no edit link.
  const short = { pkg: { kind: 'module', name: 'pkg', members: { C: { kind: 'class', name: 'C', members: {} } } } };
  const without = await build({ 'api/short.json': json(short) }, [{ file: 'api/short.json', folder: 'py' }], github);
  for (const path of ['py/index.html', 'py/pkg/index.html', 'py/pkg/c/index.html']) assert.equal(editLink(without, path), undefined, path);
});

test("the dump is never copied into the site, and no absolute path from it reaches a page", async () => {
  const dumps = await Promise.all(DUMPS.map((file) => readFile(join(FIXTURE, file), 'utf8')));
  assert.ok(dumps.every((dump) => dump.includes('"filepath": "/home/dev/pylib/src/geometry/shapes.py"')));
  const files = await everyFile(fixture);
  assert.ok(![...files.keys()].some((path) => path.startsWith('api/') || path.endsWith('.json') && path.includes('geometry-')), [...files.keys()].join('\n'));
  for (const [path, data] of files) {
    assert.doesNotMatch(data, /\/home\/dev|relative_package_filepath|"filepath"|geometry-(google|numpy|plain)/, path);
    for (const dump of dumps) assert.ok(!data.includes(dump.slice(0, 200)), path);
  }
  // A path that leaves the package, or an absolute one, gives no link to the source.
  const odd = pyModule('odd', {
    up: pyFunction('odd.up', { relative_package_filepath: '../../secret.py' }),
    root: pyFunction('odd.root', { relative_package_filepath: '/srv/odd/root.py' }),
    drive: pyFunction('odd.drive', { relative_package_filepath: 'C:\\odd\\drive.py' }),
  });
  const site = await build({ 'api/odd.json': json({ odd }) }, [{ file: 'api/odd.json', folder: 'odd' }]);
  const page = text(site, 'odd/odd.md');
  assert.match(page, /^Source: \[`odd\.py`\]/m);
  assert.equal([...page.matchAll(/Source:/g)].length, 4, page);
  assert.doesNotMatch(page, /secret|\/srv|drive\.py/);
  assert.ok(!site.files.has('api/odd.json'));
});

test('the dump is left out under every name it has: through a link, in other capitals, or as a second name for the file', async () => {
  /** The files of a build that hold the dump, by their paths in the site. */
  const dumpsIn = async (site: SiteBuild) => [...(await everyFile(site))].filter(([, data]) => data.includes('/home/dev/pylib')).map(([path]) => path);
  // Named through a link (symlink) to it: the file the link leads to isn't served either.
  const linked = await writeSite({}, [{ ...GOOGLE, file: 'api/latest.json' }]);
  await symlink('geometry-google.json', join(linked, 'api', 'latest.json'));
  const throughLink = await buildSite(linked, { renderer });
  assert.ok(pathsIn(throughLink, 'reference/python').includes('reference/python/geometry/shapes/point'));
  assert.ok(!throughLink.files.has('api/geometry-google.json'));
  // The other dumps, which no entry reads, are still served, as any other file.
  assert.deepEqual((await dumpsIn(throughLink)).sort(), ['api/geometry-numpy.json', 'api/geometry-plain.json']);

  // A second name for the same file (a hard link) holds the same paths, so it is left out too.
  const twice = await writeSite();
  await link(join(twice, 'api', 'geometry-google.json'), join(twice, 'api', 'copy.json'));
  const hardLinked = await buildSite(twice, { renderer });
  assert.ok(!hardLinked.files.has('api/copy.json') && !hardLinked.files.has('api/geometry-google.json'));

  // Named in other capitals, on a disk that doesn't tell them apart, such as a Mac's.
  const capitals = await writeSite({}, [{ ...GOOGLE, file: 'api/Geometry-Google.json' }]);
  if (existsSync(join(capitals, 'api', 'Geometry-Google.json'))) {
    const site = await buildSite(capitals, { renderer });
    assert.ok(pathsIn(site, 'reference/python').includes('reference/python/geometry/shapes/point'));
    assert.deepEqual((await dumpsIn(site)).sort(), ['api/geometry-numpy.json', 'api/geometry-plain.json']);
  }
});

test('a dump nested too deeply to show stops the build with words for a file griffe made, naming it', async () => {
  // Lambdas inside each other's defaults, a thousand deep, are cut at 64 levels, as any expression is.
  let fallback: Json | string = 'None';
  for (let i = 0; i < 1000; i++) fallback = { cls: 'ExprLambda', parameters: [{ cls: 'ExprParameter', name: 'a', kind: 'positional or keyword', default: fallback }], body: { cls: 'ExprName', name: 'a' } };
  const dump = { pkg: pyModule('pkg', { f: pyFunction('pkg.f', { parameters: [{ name: 'x', kind: 'positional or keyword', default: fallback }] }) }) };
  const site = await build({ 'api/pkg.json': json(dump) }, [{ file: 'api/pkg.json', folder: 'py' }]);
  assert.deepEqual(site.warnings, []);
  assert.match(text(site, 'py/pkg.md'), /\n {4}x=(lambda a=){64}…: …(: a){63},\n/);
  // Should anything else in it be too deep to follow, the build names the file and says what to do, not how to write Markdown.
  const overflow = () => {
    throw new RangeError('Maximum call stack size exceeded');
  };
  assert.throws(
    () => builtOrTooDeep('api/pkg.json', 'the Python page for the module pkg', overflow),
    (error: Error) =>
      !(error instanceof RangeError) &&
      error.message ===
        'api/pkg.json is nested too deeply to build the Python page for the module pkg. griffe doesn\'t write files like it, so it may have been changed since: make it again with griffe, such as "griffe dump mypackage --full -o api/pkg.json".',
  );
  assert.throws(() => builtOrTooDeep('api/pkg.json', 'a page', () => { throw new RangeError('Invalid string length'); }), /^RangeError: Invalid string length$/);
});

// ---- Untrusted text --------------------------------------------------------------------------------------

test('docstrings are untrusted Markdown: HTML in them is shown as text, with one warning for the file, and unsafe links are dropped', async () => {
  const shady = '<script>alert("doc")</script>\n\nSee [the guide](javascript:alert(1)) or [the docs](https://example.com/docs).';
  const dump = {
    shady: pyModule('shady', {
      run: pyFunction('shady.run', {
        docstring: { value: `Run it.\n\n${shady}`, parsed: [{ kind: 'text', value: `Run it.\n\n${shady}` }, { kind: 'parameters', value: [{ name: 'x', annotation: '<b>int</b>', description: '<img src=x onerror=alert(1)> A number.', value: "'<i>'" }] }] },
        parameters: [{ name: 'x', kind: 'positional or keyword', annotation: '<b>int</b>', default: "'<i>'" }],
      }),
    }, { docstring: docstring('Shady things.') }),
  };
  const site = await build({ 'api/shady.json': json(dump) }, [{ file: 'api/shady.json', folder: 'shady' }]);
  assert.equal(site.warnings.length, 1, site.warnings.join('\n'));
  assert.match(site.warnings[0] ?? '', /^api\/shady\.json(:\d+)?: 2 descriptions have HTML in them, which pages show as text\. Write Markdown instead\.$/);
  const html = prose(site, 'shady/shady/index.html');
  assert.match(html, /<p>&#x3C;script>alert\("doc"\)&#x3C;\/script><\/p>\n<p>See the guide or <a href="https:\/\/example\.com\/docs">the docs<\/a>\.<\/p>/);
  assert.match(html, /<code>&#x3C;b>int&#x3C;\/b><\/code> \(default <code>'&#x3C;i>'<\/code>\) – &#x3C;img src=x onerror=alert\(1\)> A number\./);
  assert.doesNotMatch(html, /<script|<img|<b>|<i>|javascript:/);
  assert.match(text(site, 'shady/shady.md'), /\\<script>alert\("doc"\)\\<\/script>\n\nSee the guide or \[the docs\]\(https:\/\/example\.com\/docs\)\./);
});

// ---- Problems ----------------------------------------------------------------------------------------------

test('problems in the file warn or stop the build, naming the file', async () => {
  const entry = (file: string) => [{ file, folder: 'py' }];
  await assert.rejects(build({}, entry('api/missing.json')), /^Error: The griffe file api\/missing\.json isn't there\.$/);
  await assert.rejects(
    build({ 'api/other.json': json({ openapi: '3.1.0' }) }, entry('api/other.json')),
    /^Error: api\/other\.json isn't griffe's JSON for a Python package: it has no package, written as \{"mypackage": \{"kind": "module", …\}\}\. Make it with griffe, such as "griffe dump mypackage --full -o api\/other\.json"\.$/,
  );
  await assert.rejects(build({ 'api/list.json': '[]' }, entry('api/list.json')), /api\/list\.json isn't griffe's JSON for a Python package: it should hold an object/);

  // A dump made without --full: docstrings whole, no links to the source.
  const short = { pkg: { kind: 'module', name: 'pkg', filepath: '/home/dev/pkg/__init__.py', docstring: { value: 'A package.\n\nArgs:\n    x: Nothing.' }, members: {} } };
  const site = await build({ 'api/short.json': json(short) }, entry('api/short.json'));
  assert.deepEqual(site.warnings, [
    'api/short.json was made without --full, so docstrings are shown whole and nothing links to its source. Make it with "griffe dump mypackage --full", adding "--docstyle google" or the style your docstrings are in.',
  ]);
  assert.match(text(site, 'py/pkg.md'), /^# pkg\n\n> A package\.\n\n`module pkg`\n\nArgs:\n/);
  assert.doesNotMatch(text(site, 'py/pkg.md'), /Source:|\/home\/dev/);

  // A field griffe 2.x doesn't write warns once, naming griffe's version when the file says it.
  const newer = { griffe_version: '3.0.0', pkg: pyModule('pkg', { f: pyFunction('pkg.f', { colour: 'blue' }), g: pyFunction('pkg.g', { shade: 'grey' }) }) };
  const later = await build({ 'api/newer.json': json(newer) }, entry('api/newer.json'));
  assert.deepEqual(later.warnings, [
    'api/newer.json: plainnib doesn\'t know the field "colour", on pkg.f, so the file may be from griffe 3.0.0, which plainnib doesn\'t read yet. Its pages show what plainnib knows.',
  ]);
  const unknownKind = await build({ 'api/kind.json': json({ pkg: pyModule('pkg', { f: { kind: 'macro', name: 'f' } }) }) }, entry('api/kind.json'));
  assert.deepEqual(unknownKind.warnings, ['api/kind.json: plainnib doesn\'t know the kind "macro", on pkg.f, so the file may be from a griffe newer than 2.x. Its pages show what plainnib knows.']);

  // Classes nested past 64 levels are cut there, with a warning.
  let inner: Json = pyClass('deep');
  for (let i = 0; i < 70; i++) inner = pyClass('deep', { deep: inner });
  const nested = await build({ 'api/nested.json': json({ pkg: pyModule('pkg', { deep: inner }) }) }, entry('api/nested.json'));
  assert.equal(nested.warnings.length, 1, nested.warnings.join('\n'));
  assert.match(nested.warnings[0] ?? '', /^api\/nested\.json: pkg(\.deep){64} is nested more than 64 levels deep, so what is inside it is left out\.$/);
});

test('a module and a class whose names make the same address, or `index`, get addresses of their own', async () => {
  const dump = {
    pkg: pyModule('pkg', {
      Point: pyClass('pkg.Point', {}, { docstring: docstring('A class.') }),
      Index: pyClass('pkg.Index'),
      point: pyModule('pkg.point', {}, { docstring: docstring('A module.') }),
    }),
  };
  const site = await build({ 'api/pkg.json': json(dump) }, [{ file: 'api/pkg.json', folder: 'py' }]);
  assert.deepEqual(site.warnings, []);
  assert.deepEqual(pathsIn(site, 'py'), ['py', 'py/pkg', 'py/pkg/index-1', 'py/pkg/point', 'py/pkg/point-1']);
  assert.match(text(site, 'py/pkg/point.md'), /^# Point\n\n> A class\./);
  assert.match(text(site, 'py/pkg/point-1.md'), /^# pkg\.point\n\n> A module\./);
});

test('the python setting checks its own keys', async () => {
  const config = async (entry: Json) => {
    const dir = await writeSite({}, [entry]);
    return loadConfig(dir);
  };
  await assert.rejects(config({ ...GOOGLE, source: '../outside' }), /"python\[0\]"\."source" must be the folder in the repository that holds the package, such as "src", or "" for its top, not "\.\.\/outside"\./);
  await assert.rejects(config({ ...GOOGLE, private: 'yes' }), /"python\[0\]"\."private" must be true or false\./);
  const read = await config({ ...GOOGLE, source: '/src/' });
  assert.deepEqual(read.python, [{ file: 'api/geometry-google.json', folder: 'reference/python', source: 'src', private: false }]);
});

// ---- Expressions and docstrings ------------------------------------------------------------------------

test('expressions are written as Python writes them, with brackets only where the order of operations needs them', () => {
  const name = (value: string): PyExpr => ({ cls: 'ExprName', name: value });
  const op = (left: PyExpr, operator: string, right: PyExpr): PyExpr => ({ cls: 'ExprBinOp', left, operator, right });
  const [a, b, c] = [name('a'), name('b'), name('c')];
  assert.equal(exprText(op(op(a, '+', b), '*', c)), '(a + b) * c');
  assert.equal(exprText(op(a, '-', op(b, '-', c))), 'a - (b - c)');
  assert.equal(exprText(op(op(a, '-', b), '-', c)), 'a - b - c');
  assert.equal(exprText(op(a, '**', op(b, '**', c))), 'a ** b ** c');
  assert.equal(exprText(op(op(a, '**', b), '**', c)), '(a ** b) ** c');
  assert.equal(exprText({ cls: 'ExprUnaryOp', operator: '-', value: op(a, '**', b) }), '-a ** b');
  assert.equal(exprText(op({ cls: 'ExprUnaryOp', operator: '-', value: a }, '**', b)), '(-a) ** b');
  assert.equal(exprText(op(a, '**', { cls: 'ExprUnaryOp', operator: '-', value: b })), 'a ** -b');
  assert.equal(exprText({ cls: 'ExprUnaryOp', operator: 'not', value: { cls: 'ExprBoolOp', operator: 'and', values: [a, b] } }), 'not (a and b)');
  assert.equal(exprText({ cls: 'ExprBoolOp', operator: 'and', values: [a, { cls: 'ExprBoolOp', operator: 'or', values: [b, c] }] }), 'a and (b or c)');
  assert.equal(exprText({ cls: 'ExprCompare', left: a, operators: ['<', '<='], comparators: [b, c] }), 'a < b <= c');
  assert.equal(exprText({ cls: 'ExprIfExp', body: a, test: b, orelse: { cls: 'ExprIfExp', body: c, test: a, orelse: b } }), 'a if b else c if a else b');
  const optional: PyExpr = { cls: 'ExprAttribute', values: [name('typing'), name('Optional')] };
  assert.equal(exprText({ cls: 'ExprSubscript', left: optional, slice: { cls: 'ExprSubscript', left: name('list'), slice: name('Point') } }), 'typing.Optional[list[Point]]');
  assert.equal(exprText({ cls: 'ExprSubscript', left: name('tuple'), slice: { cls: 'ExprTuple', elements: [name('int'), '...'], implicit: true } }), 'tuple[int, ...]');
  assert.equal(exprText({ cls: 'ExprTuple', elements: [a], implicit: false }), '(a,)');
  assert.equal(exprText({ cls: 'ExprCall', function: name('field'), arguments: [{ cls: 'ExprKeyword', name: 'default', value: '1' }, { cls: 'ExprVarKeyword', value: name('kw') }] }), 'field(default=1, **kw)');
  assert.equal(exprText({ cls: 'ExprLambda', parameters: [{ cls: 'ExprParameter', name: 'x', kind: 'positional or keyword', default: null }], body: op(name('x'), '+', '1') }), 'lambda x: x + 1');
  assert.equal(exprText({ cls: 'ExprJoinedStr', values: ['a{', { cls: 'ExprFormatted', value: name('x'), conversion: 'r', format_spec: [] }] }), 'f"a{{{x!r}"');
  assert.equal(exprText({ cls: 'ExprDict', keys: ['1', null], values: [a, b] }), '{1: a, **b}');
  assert.equal(exprText({ cls: 'ExprListComp', element: a, generators: [{ cls: 'ExprComprehension', target: a, iterable: b, conditions: [c], is_async: false }] }), '[a for a in b if c]');
  // Nested past 64 levels, an expression is cut there.
  let deep: PyExpr = a;
  for (let i = 0; i < 100; i++) deep = { cls: 'ExprSubscript', left: name('list'), slice: deep };
  assert.match(exprText(deep), /^(list\[){63}…\[…\](\]){63}$/);
  // A lambda's defaults are parts of it, so lambdas inside each other are cut there too.
  let lambdas: PyExpr = a;
  for (let i = 0; i < 1000; i++) lambdas = { cls: 'ExprLambda', parameters: [{ cls: 'ExprParameter', name: 'a', kind: 'positional or keyword', default: lambdas }], body: a };
  assert.match(exprText(lambdas), /^(lambda a=){64}…: …(: a){63}$/);
  assert.equal(parameterItems([{ name: 'f', kind: 'positional or keyword', default: lambdas }], 61).join(), 'f=lambda a=lambda a=lambda a=…: …: a: a');
  assert.deepEqual(
    parameterItems([
      { name: 'a', kind: 'positional-only' },
      { name: 'b', kind: 'positional or keyword', default: '1' },
      { name: 'c', kind: 'keyword-only', annotation: 'int', default: '2' },
      { name: 'd', kind: 'variadic keyword', default: '{}' },
    ]),
    ['a', '/', 'b=1', '*', 'c: int = 2', '**d'],
  );
});

test("examples typed at Python's prompt become code in a docstring's Markdown, but not inside code already", () => {
  assert.equal(withDoctests('Text.\n\n>>> f(1)\n2\n\nMore.'), 'Text.\n\n```python\n>>> f(1)\n2\n```\n\nMore.');
  assert.equal(withDoctests('```\n>>> f(1)\n```\n\n    >>> g()'), '```\n>>> f(1)\n```\n\n    >>> g()');
  assert.equal(withDoctests('>>> print("```")\n```'), '````python\n>>> print("```")\n```\n````');
});

// ---- Agents ------------------------------------------------------------------------------------------------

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
  const message = JSON.parse(body.startsWith('{') ? body : (/^data: (.*)$/m.exec(body)?.[1] ?? 'null')) as { result?: { content: { text: string }[] } };
  return message.result?.content[0]?.text ?? '';
}

test('an agent lists, reads and searches the pages through MCP, and gets their Markdown', async () => {
  const handler = createDocsMcpHandler({ site: buildSource(fixture) });
  const pages = await callTool(handler, 'list_pages', {});
  assert.match(pages, /reference\/python\/geometry\/shapes\/point/);
  assert.match(pages, /reference\/numpy\/geometry\/measure/);
  const page = await callTool(handler, 'read_page', { url: 'reference/python/geometry/shapes/point' });
  assert.match(page, /`class geometry\.shapes\.Point`/);
  assert.match(page, /```python\nmoved\(\n    dx: float,/);
  assert.match(await callTool(handler, 'search_docs', { query: 'multiply each move' }), /reference\/python\/geometry\/shapes\/point/);
  assert.match(await callTool(handler, 'search_docs', { query: 'colour of its edge' }), /reference\/python\/geometry\/shapes\/circle\/style/);
});

// ---- Versions ----------------------------------------------------------------------------------------------

test("plainnib version copies the entry's file, and each version's pages show its own file, which neither serves", async () => {
  const dir = await writeSite({}, [GOOGLE], { versions: [{ name: '2.0' }] });
  const made = await makeVersion(dir, '1.0');
  assert.ok(made.changes.includes('Added a "python" entry for versions/1.0/api/geometry-google.json, with its pages in versions/1.0/reference/python.'), made.changes.join('\n'));
  // The current docs change; the copy keeps what it had.
  const current = join(dir, 'api', 'geometry-google.json');
  await writeFile(current, (await readFile(current, 'utf8')).replaceAll('A point on the plane.', 'A point on a flat plane.'));
  const site = await buildSite(dir, { renderer });
  assert.deepEqual(site.warnings, []);
  assert.deepEqual(
    site.pages.filter((page) => page.path.endsWith('shapes/point')).map((page) => `${page.version} ${page.path}`),
    ['2.0 reference/python/geometry/shapes/point', '1.0 1.0/reference/python/geometry/shapes/point'],
  );
  assert.match(text(site, 'reference/python/geometry/shapes/point.md'), /> A point on a flat plane\./);
  assert.match(text(site, '1.0/reference/python/geometry/shapes/point.md'), /> A point on the plane\./);
  assert.match(prose(site, '1.0/reference/python/geometry/index.html'), /href="\/1\.0\/reference\/python\/geometry\/shapes\/point\/"/);
  // The other dumps, which no entry reads, are files of the site like any other.
  assert.ok(site.files.has('1.0/api/geometry-numpy.json'));
  assert.ok(![...site.files.keys()].some((path) => path.endsWith('geometry-google.json')));
});

test('in every version, the dump is left out however the entry names it, and plainnib version copies the entry for the file the name leads to', async () => {
  const served = (site: SiteBuild) => [...site.files.keys()].filter((path) => path.endsWith('geometry-google.json'));
  // Named through a link, which the copy leaves out: the version's entry names the file copied.
  const dir = await writeSite({}, [{ ...GOOGLE, file: 'api/latest.json' }], { versions: [{ name: '2.0' }] });
  await symlink('geometry-google.json', join(dir, 'api', 'latest.json'));
  const made = await makeVersion(dir, '1.0');
  assert.ok(made.changes.includes('Added a "python" entry for versions/1.0/api/geometry-google.json, with its pages in versions/1.0/reference/python.'), made.changes.join('\n'));
  const site = await buildSite(dir, { renderer });
  assert.deepEqual(site.warnings, []);
  assert.ok(site.files.has('1.0/reference/python/geometry/shapes/point/index.html'));
  assert.deepEqual(served(site), []);

  // A version's entry that reads the current docs' file through a link leaves it out of the current docs too.
  const across = await writeSite({ 'versions/1.0/index.md': '# Home\n' }, [{ file: 'versions/1.0/api/new.json', folder: 'versions/1.0/reference/python' }], {
    versions: [{ name: '2.0' }, { name: '1.0' }],
  });
  await mkdir(join(across, 'versions', '1.0', 'api'));
  await symlink('../../../api/geometry-google.json', join(across, 'versions', '1.0', 'api', 'new.json'));
  const both = await buildSite(across, { renderer });
  assert.deepEqual(both.warnings, []);
  assert.ok(both.files.has('1.0/reference/python/geometry/shapes/point/index.html'));
  assert.deepEqual(served(both), []);
  assert.ok(both.files.has('api/geometry-numpy.json'));
});
