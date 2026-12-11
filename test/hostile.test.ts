import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { promisify } from 'node:util';
import { toMarkdown } from 'mdast-util-to-markdown';
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import { unified } from 'unified';
import { buildSite } from '../src/build.ts';
import { MAX_NESTING, MAX_PRINTED, plain, printed, type Cut } from '../src/limits.ts';
import { readMarks } from '../src/markdown/code.ts';
import { paragraph, text, walk, type MdNode } from '../src/markdown/nodes.ts';
import { markdownBlocks } from '../src/markdown/snippet.ts';
import { typeTableMarkdown, typeTableNode } from '../src/markdown/type-table.ts';
import { schemaFacts } from '../src/api/values.ts';
import { resolveRef } from '../src/schema/resolve.ts';
import { schemaView, schemaViewMarkdown } from '../src/schema/view.ts';
import { isScriptUrl } from '../src/util.ts';
import { within } from './time.ts';

/*
 * Files written to break a build: nested thousands of levels deep, with long runs of spaces and
 * slashes, and HTML, scripts and `javascript:` links in every piece of text. A build must report
 * them as warnings, stay quick and small, and let nothing unsafe into its pages.
 */

const CLI = new URL('../src/cli/main.ts', import.meta.url).pathname;
const run = promisify(execFile);

let scratch: string;
before(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'plainnib-hostile-'));
});
after(() => rm(scratch, { recursive: true, force: true }));

/** A value `depth` levels deep, built without recursion. */
function nested(depth: number, wrap: (inner: unknown) => unknown, bottom: unknown = 'bottom'): unknown {
  let value = bottom;
  for (let i = 0; i < depth; i++) value = wrap(value);
  return value;
}

/** JSON text `depth` levels deep, for depths that `JSON.stringify` can't write. */
const deepJson = (depth: number, open: string, bottom: string, close: string) => `${open.repeat(depth)}${bottom}${close.repeat(depth)}`;

const markdownOf = (nodes: MdNode[]) => toMarkdown({ type: 'root', children: nodes } as never);

// ---- Deep values ----------------------------------------------------------------------------------

test('a value nested past the limit is cut there, and a long one is printed cut short', () => {
  const cut: Cut = {};
  let copy = plain(nested(4000, (inner) => [inner]), cut);
  let depth = 0;
  for (; Array.isArray(copy); depth++) copy = copy[0];
  assert.equal(depth, MAX_NESTING);
  assert.equal(cut.deep, true);

  // Indented JSON grows with the square of the depth: a 4 KB file once made a 47 MB page this way.
  const deep: Cut = {};
  assert.ok(printed(nested(2000, (inner) => [inner]), deep).length <= MAX_PRINTED + 2);
  assert.equal(deep.deep, true);
  const long: Cut = {};
  const shown = printed(Array.from({ length: 5000 }, (_, i) => ({ i })), long);
  assert.ok(shown.length <= MAX_PRINTED + 2 && shown.endsWith('\n…'), 'cut at a line, with … after it');
  assert.deepEqual(long, { long: true });
  const fine: Cut = {};
  assert.equal(printed({ a: [1, 2] }, fine), '{\n  "a": [\n    1,\n    2\n  ]\n}');
  assert.deepEqual(fine, {});
});

test('a schema nested thousands deep is shown cut short, with a warning naming its file, instead of stopping the build', () => {
  const warnings: string[] = [];
  const context = { source: { file: 'deep.json', document: {} }, warn: (message: string) => warnings.push(message), shownAt: 'page.mdx:5:1' };
  const allOf = { properties: { top: { type: 'string' } }, ...(nested(4000, (inner) => ({ allOf: [inner] }), { properties: { bottom: { type: 'string' } } }) as object) };
  const view = markdownOf(schemaViewMarkdown(schemaView(allOf, context), (nodes) => nodes));
  assert.match(view, /`top` \(string\)/, 'what is within the limit is still shown');
  assert.doesNotMatch(view, /bottom/);
  assert.match(view, /nested too deeply to show in full/);
  assert.deepEqual(warnings, ['deep.json: a schema\'s allOf is nested more than 64 levels deep, so what is deeper is left out (shown at page.mdx:5:1).']);

  warnings.length = 0;
  const example = markdownOf(schemaViewMarkdown(schemaView({ type: 'array', example: nested(4000, (inner) => [inner]) }, context), (nodes) => nodes));
  assert.ok(example.length < MAX_PRINTED, `${example.length} characters`);
  assert.match(example, /Example:\n\n```json\n\[\n  \[/);
  assert.match(example, /Cut short: this value is nested too deeply to show in full\./);
  assert.deepEqual(warnings, ['deep.json: an example is nested more than 64 levels deep, so it is cut short there (shown at page.mdx:5:1).']);

  // Looking for a `$anchor` goes through the whole document.
  const document = nested(8000, (inner) => ({ a: inner }), { $anchor: 'here', type: 'string' });
  const found = resolveRef('#here', { file: 'deep.json', document }, undefined);
  assert.ok(!('problem' in found) && (found.schema as { type: string }).type === 'string');
  assert.deepEqual(resolveRef('#nowhere', { file: 'deep.json', document }, undefined), { problem: 'points to nothing in deep.json: no schema there has "$anchor": "nowhere"' });

  // A list of lists of lists…: its items' type is read only so far down.
  const items = JSON.parse(deepJson(20_000, '{"type":"array","items":', '{"type":"string"}', '}')) as unknown;
  const facts = schemaFacts({ schema: items, source: { file: 'deep.json', document: {} } }, undefined);
  assert.equal(facts.type, 'array');
  assert.equal(facts.itemType, 'array');
});

test('Markdown from a file nested too deeply is shown as text', () => {
  for (const depth of [3000, 20_000]) {
    let told = 0;
    const blocks = markdownBlocks(`${'>'.repeat(depth)} deep`, { untrusted: true, tooDeep: () => told++ });
    assert.equal(blocks.length, 1);
    assert.equal(blocks[0]?.type, 'paragraph');
    assert.equal(told, 1);
  }
  let told = 0;
  assert.equal(markdownBlocks('> > quoted\n\n- a\n  - b', { untrusted: true, tooDeep: () => told++ })[0]?.type, 'blockquote');
  assert.equal(told, 0);
});

test("a page nested too deeply to build stops the build with a message naming it, not the JavaScript engine's", async () => {
  const dir = await mkdtemp(join(scratch, 'page-'));
  await writeFile(join(dir, 'plainnib.json'), '{ "title": "T" }');
  await writeFile(join(dir, 'deep.md'), `# Deep\n\n${'>'.repeat(3000)} deep\n`);
  await assert.rejects(buildSite(dir), { message: 'deep.md is nested too deeply to build. Keep quotes and lists within a few dozen levels.' });
});

// ---- Slow patterns --------------------------------------------------------------------------------

test('long runs of spaces and comment openers in code take no time to read', () => {
  const lines = [
    `x${' '.repeat(50_000)}y`,
    `// [!code${' '.repeat(50_000)}x`,
    `// [!code highlight]${' '.repeat(50_000)}x`,
    `#${' '.repeat(50_000)}[!code`,
    '# [!code x '.repeat(5000),
    `${'-'.repeat(50_000)} [!code`,
  ];
  for (const line of lines) {
    const started = performance.now();
    readMarks(line);
    const ms = performance.now() - started;
    assert.ok(ms < within(100), `${JSON.stringify(line.slice(0, 30))}… took ${Math.round(ms)} ms`);
  }
  const field = { name: 'a', type: `string${' '.repeat(50_000)}x`, default: `${' '.repeat(50_000)}x`, required: false, deprecated: false };
  const started = performance.now();
  typeTableMarkdown(typeTableNode([{ field, description: [paragraph([text(`a${' '.repeat(50_000)}b`)])] }], {}), (nodes) => nodes);
  const ms = performance.now() - started;
  assert.ok(ms < within(100), `a type table took ${Math.round(ms)} ms`);
});

// ---- A hostile site -------------------------------------------------------------------------------

/** HTML, a script, an image that runs code, and a name that closes a link to start one of its own. */
const X = 'x](javascript:alert(1)) </script><script>alert(2)</script> <img src=x onerror=alert(3)> <b>bold</b>';
const SPACES = ' '.repeat(50_000);
const SLASHES = '/'.repeat(50_000);
const DEEP_MARKDOWN = `${'>'.repeat(3000)} deep`;

function hostileApi(): string {
  const doc = {
    openapi: '3.1.0',
    info: {
      title: `API ${X}`,
      version: X,
      description: `${X}\n\n${DEEP_MARKDOWN}\n\n\`\`\`js\nrun(); // [!code${SPACES}x\n\`\`\`\n\n${'- '.repeat(2000)}list`,
      termsOfService: 'javascript:alert(4)',
    },
    servers: [{ url: `https://api.example.com/v1${SLASHES}x`, description: X }],
    tags: [{ name: `Tag ${X}`, description: `${X}${SPACES}\n${SPACES}end [a](a${SLASHES}b)` }],
    paths: {
      '/things/{id}': {
        post: {
          operationId: `op ${X}`,
          summary: X,
          description: `${X}\n\n${DEEP_MARKDOWN}`,
          tags: [`Tag ${X}`],
          parameters: [
            { name: X, in: 'query', required: true, description: `${X}${SPACES}x`, schema: { type: 'string', enum: [X], example: X } },
            { name: 'id', in: 'path', required: true, schema: { type: 'array', items: { type: 'string' } }, example: '@deep-array' },
            { name: 'deep', in: 'query', required: true, style: 'deepObject', explode: true, schema: { type: 'object', properties: { a: { type: 'string' } } }, example: '@deep-object' },
            { name: 'items', in: 'query', required: true, schema: { $ref: '#/components/schemas/Items' } },
          ],
          requestBody: { content: { 'application/json': { schema: { $ref: '#/components/schemas/Deep' }, example: '@deep-array' } } },
          responses: {
            '200': {
              description: X,
              headers: { [X]: { description: X, schema: { type: 'string', default: X } } },
              content: {
                'application/json': {
                  schema: { $ref: '#far' },
                  examples: { big: { summary: X, description: X, value: Array.from({ length: 3000 }, (_, i) => ({ i, text: X })) } },
                },
                'text/plain': { example: `${X}${SPACES}` },
              },
            },
          },
        },
      },
    },
    components: {
      schemas: {
        Deep: '@deep-allof',
        Items: '@deep-items',
        Far: '@deep-anchor',
      },
    },
  };
  const property = { type: 'object', description: X, properties: { [X]: { type: 'string', description: X, enum: [X], default: X, example: '@deep-array' } } };
  const parts: Record<string, string> = {
    '@deep-array': deepJson(10_000, '[', '"bottom"', ']'),
    '@deep-object': deepJson(10_000, '{"a":', '"bottom"', '}'),
    '@deep-allof': deepJson(10_000, '{"allOf":[', JSON.stringify(property), ']}'),
    '@deep-items': deepJson(20_000, '{"type":"array","items":', '{"type":"string"}', '}'),
    '@deep-anchor': deepJson(10_000, '{"x":', JSON.stringify({ $anchor: 'far', ...property }), '}'),
  };
  return JSON.stringify(doc).replace(/"(@deep-[a-z]+)"/g, (_, name: string) => parts[name] ?? 'null');
}

function hostileTools(): string {
  const schema = (depth: number) => deepJson(depth, '{"allOf":[', JSON.stringify({ type: 'object', properties: { [X]: { type: 'string', description: X } } }), ']}');
  const tool = { name: `tool ${X}`, title: X, description: `${X}\n\n${DEEP_MARKDOWN}\n\n${SPACES}x`, inputSchema: '@input', outputSchema: '@output' };
  return JSON.stringify({ tools: [tool] }).replace('"@input"', schema(10_000)).replace('"@output"', schema(100));
}

async function hostileSite(): Promise<string> {
  const outer = await mkdtemp(join(scratch, 'site-'));
  const dir = join(outer, 'content');
  const files: Record<string, string> = {
    'plainnib.json': JSON.stringify({ title: `Docs ${X}`, description: X, url: 'https://docs.example.com/', openapi: [{ file: 'api/hostile.json', folder: 'api-ref' }] }),
    'index.md': `---\ntitle: "Home ${X.replaceAll('"', '\\"')}"\ndescription: "${X.replaceAll('"', '\\"')}"\n---\n\nHi.\n\n<form action="javascript:alert(5)"><button formaction="javascript:alert(6)">Go</button></form> <object data="javascript:alert(7)"></object>\n`,
    'tools.mdx': '---\ntitle: Tools\n---\n\n<McpTools src="tools.json" />\n\n<form action="javascript:alert(8)"><button formAction="javascript:alert(9)">Go</button></form>\n',
    'tools.json': hostileTools(),
    'api/hostile.json': hostileApi(),
  };
  for (const [path, data] of Object.entries(files)) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), data);
  }
  return dir;
}

const parser = unified().use(remarkParse).use(remarkGfm);

/**
 * What in a piece of Markdown would be unsafe on a page: raw HTML (other than `<br>` and the tags
 * written by hand in the pages), and links, images and addresses to `javascript:`.
 */
function unsafeMarkdown(markdown: string): string[] {
  const found: string[] = [];
  const written = ['<br>', '<form><button>Go</button></form> <object></object>', '<form><button>Go</button></form>'];
  walk(parser.parse(markdown) as unknown as MdNode, (node) => {
    if (node.type === 'html' && !written.includes(node.value ?? '')) found.push(`HTML ${JSON.stringify(node.value?.slice(0, 60))}`);
    if ((node.type === 'link' || node.type === 'image' || node.type === 'definition') && isScriptUrl(node.url ?? '')) found.push(`${node.type} to ${node.url}`);
  });
  return found;
}

test('a hostile OpenAPI file and tool list give warnings, a quick and small build, and nothing unsafe in any page or copy', async () => {
  const dir = await hostileSite();
  const started = performance.now();
  const site = await buildSite(dir);
  const ms = performance.now() - started;
  assert.ok(ms < within(5000), `the build took ${Math.round(ms)} ms`);

  const warnings = site.warnings.join('\n');
  assert.match(warnings, /^api\/hostile\.json: a schema's allOf is nested more than 64 levels deep/m);
  assert.match(warnings, /^api\/hostile\.json: an example is nested more than 64 levels deep/m);
  assert.match(warnings, /^api\/hostile\.json: a description is nested too deeply to show as Markdown, so it is shown as text/m);
  assert.match(warnings, /^tools\.json: a schema's allOf is nested more than 64 levels deep/m);
  assert.match(warnings, /^tools\.json: a description is nested too deeply to show as Markdown/m);
  assert.match(warnings, /^index\.md:\d+ has a javascript: link/m);
  assert.match(warnings, /^tools\.mdx:\d+:\d+: <form> has a javascript: address in "action", which would run code, so it is left out\./m);

  let size = 0;
  for (const [path, file] of site.files) {
    // What the files make is counted: not the files copied as they are, nor MiniSearch's script, the same in every site.
    if (file.data === undefined || path === '_plainnib/minisearch.js') continue;
    const data = String(file.data);
    size += Buffer.byteLength(data);
    if (path.endsWith('.html')) {
      // The panels' data is JSON inside a script, with every `<` escaped; the rest is the theme's.
      const html = data.replace(/<script type="application\/json" class="try-it-data">[^<]*<\/script>/g, '');
      // Text from the files is shown as text; the tags written by hand in the pages keep everything but their javascript: addresses.
      assert.doesNotMatch(html, /<script>alert|<img src=x|<b>bold/i, path);
      assert.doesNotMatch(html, /\s[\w:-]+\s*=\s*["']?\s*javascript:/i, `${path} has no javascript: address`);
    } else if (path.endsWith('.md') || path.endsWith('.txt')) {
      assert.deepEqual(unsafeMarkdown(data), [], path);
    }
  }
  assert.ok(size < 2_000_000, `the build is ${size} bytes`);
  assert.match(String(site.files.get('index.html')?.data), /<p>Hi\.<\/p>\n<form><button>Go<\/button><\/form> <object><\/object>/);
  assert.match(String(site.files.get('tools/index.html')?.data), /<form><button>Go<\/button><\/form>/);
  assert.ok(site.files.has('llms.txt') && site.files.has('llms-full.txt') && site.files.has('api-ref/llms-full.txt'));

  // --strict reports the warnings and writes nothing, rather than crashing.
  const out = join(dir, '..', 'out');
  const failed = await run(process.execPath, [CLI, 'build', dir, '--strict', '--out', out]).then(
    () => undefined,
    (error: { code: number; stderr: string }) => error,
  );
  assert.equal(failed?.code, 1);
  assert.match(failed?.stderr ?? '', /^warning: api\/hostile\.json: /m);
  assert.match(failed?.stderr ?? '', /^error: \d+ warnings with --strict, so nothing was written\.$/m);
  assert.doesNotMatch(failed?.stderr ?? '', /RangeError|Maximum call stack|\n\s+at /);
});
