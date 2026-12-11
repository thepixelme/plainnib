import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { buildSite, type SiteBuild } from '../src/build.ts';
import { loadConfig } from '../src/config.ts';

let scratch: string;
before(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'plainnib-social-'));
});
after(() => rm(scratch, { recursive: true, force: true }));

const PNG = 'not really a png';
const PETS_API = `openapi: 3.1.0
info: { title: Pets API, version: '1' }
paths:
  /pets:
    get:
      operationId: listPets
      tags: [pets]
      responses: { '200': { description: OK } }
`;

/** Writes a content folder with these settings and files, in a folder of its own. */
async function writeContent(settings: object, files: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(join(scratch, 'site-'));
  const all = { 'plainnib.json': JSON.stringify(settings), ...files };
  for (const [path, data] of Object.entries(all)) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), data);
  }
  return dir;
}

const text = (site: SiteBuild, path: string) => {
  const data = site.files.get(path)?.data;
  assert.ok(data !== undefined, `the build has ${path}`);
  return String(data);
};
/** The preview tags in a page's head, in order, as `name=content`. */
const tags = (site: SiteBuild, path: string) =>
  [...text(site, path).matchAll(/<meta (?:property|name)="((?:og|twitter):[^"]+)" content="([^"]*)">/g)].map((match) => `${match[1]}=${match[2]}`);

const SETTINGS = { title: 'Shop docs', description: 'All about the shop.', url: 'https://docs.example.com/shop/', image: 'img/site.png' };
const FILES = {
  'index.md': '# Home\n',
  'img/site.png': PNG,
  'img/other pic.png': PNG,
  'guides/shot.png': PNG,
  'guides/setup.md': '---\ntitle: Set up "the shop" <now>\ndescription: Install it & go.\nimage: ./shot.png\n---\n\nText.\n',
  'guides/plain.md': '# Plain\n',
  'guides/rooted.md': '---\nimage: /img/other pic.png\n---\n# Rooted\n',
  'guides/remote.md': '---\nimage: https://cdn.example.com/a b.png?v="1"\n---\n# Remote\n',
  'api/pets.yaml': PETS_API,
};

test('with "url", each page gets the full set of preview tags, with its own picture', async () => {
  const site = await buildSite(await writeContent({ ...SETTINGS, openapi: [{ file: 'api/pets.yaml', folder: 'reference/api' }] }, FILES));
  assert.deepEqual(site.warnings, []);
  assert.deepEqual(tags(site, 'guides/setup/index.html'), [
    'og:title=Set up &quot;the shop&quot; &lt;now&gt;',
    'og:description=Install it &amp; go.',
    'og:url=https://docs.example.com/shop/guides/setup/',
    'og:site_name=Shop docs',
    'og:type=website',
    'og:image=https://docs.example.com/shop/guides/shot.png',
    'twitter:card=summary_large_image',
    'twitter:title=Set up &quot;the shop&quot; &lt;now&gt;',
    'twitter:description=Install it &amp; go.',
    'twitter:image=https://docs.example.com/shop/guides/shot.png',
  ]);
  // A page without a picture or a description of its own gets the site's.
  const plain = tags(site, 'guides/plain/index.html');
  assert.ok(plain.includes('og:description=All about the shop.'));
  assert.ok(plain.includes('og:image=https://docs.example.com/shop/img/site.png'));
  assert.ok(plain.includes('twitter:image=https://docs.example.com/shop/img/site.png'));
  // A path starting with / is read from the content folder's top, and its address is encoded.
  assert.ok(tags(site, 'guides/rooted/index.html').includes('og:image=https://docs.example.com/shop/img/other%20pic.png'));
  // A full address stays, tidied by the URL parser so it can't break out of the attribute.
  assert.ok(tags(site, 'guides/remote/index.html').includes('og:image=https://cdn.example.com/a%20b.png?v=%221%22'));
  // Pages made from an OpenAPI file have no frontmatter, so they use the site's picture.
  for (const path of ['reference/api/index.html', 'reference/api/pets/index.html']) {
    assert.ok(tags(site, path).includes('og:image=https://docs.example.com/shop/img/site.png'), path);
  }
  assert.deepEqual(tags(site, '404.html'), [], 'the "not found" page has none');
});

test('without "url", only the title and description tags are written, with no new note', async () => {
  const site = await buildSite(await writeContent({ ...SETTINGS, url: undefined }, FILES));
  assert.deepEqual(site.warnings, []);
  assert.deepEqual(tags(site, 'guides/setup/index.html'), [
    'og:title=Set up &quot;the shop&quot; &lt;now&gt;',
    'og:description=Install it &amp; go.',
    'twitter:title=Set up &quot;the shop&quot; &lt;now&gt;',
    'twitter:description=Install it &amp; go.',
  ]);
  assert.equal(site.notes.length, 1);
  assert.match(site.notes[0] ?? '', /has no "url"/);
  // Without any description, there are no description tags.
  const bare = await buildSite(await writeContent({}, { 'index.md': '# Home\n' }));
  assert.deepEqual(tags(bare, 'index.html'), ['og:title=Home', 'twitter:title=Home']);
});

test('without a picture, the card is the small one', async () => {
  const site = await buildSite(await writeContent({ url: 'https://docs.example.com/' }, { 'index.md': '# Home\n' }));
  const found = tags(site, 'index.html');
  assert.ok(found.includes('twitter:card=summary'));
  assert.ok(!found.some((tag) => tag.startsWith('og:image') || tag.startsWith('twitter:image')));
});

test('a picture that isn\'t there is a warning naming the page or the settings', async () => {
  const site = await buildSite(
    await writeContent(
      { ...SETTINGS, image: 'img/nope.png' },
      {
        'index.md': '# Home\n',
        'guides/shot.png': PNG,
        'guides/broken.md': '---\nimage: missing.png\n---\n# Broken\n',
        'guides/outside.md': '---\nimage: ../../secret.png\n---\n# Outside\n',
        'guides/fine.md': '---\nimage: shot.png\n---\n# Fine\n',
      },
    ),
  );
  assert.deepEqual(site.warnings, [
    "plainnib.json: the image img/nope.png isn't a file in the content folder.",
    "guides/broken.md:2: the image missing.png isn't a file in the content folder.",
    "guides/outside.md:2: the image ../../secret.png isn't a file in the content folder.",
  ]);
  assert.ok(!tags(site, 'guides/broken/index.html').some((tag) => tag.startsWith('og:image')));
  assert.ok(tags(site, 'guides/broken/index.html').includes('twitter:card=summary'));
  assert.ok(tags(site, 'guides/fine/index.html').includes('og:image=https://docs.example.com/shop/guides/shot.png'));

  // A page whose own picture is missing falls back to the site's.
  const fallback = await buildSite(
    await writeContent(SETTINGS, { 'index.md': '# Home\n', 'img/site.png': PNG, 'broken.md': '---\nimage: gone.png\n---\n# Broken\n' }),
  );
  assert.deepEqual(fallback.warnings, ["broken.md:2: the image gone.png isn't a file in the content folder."]);
  assert.ok(tags(fallback, 'broken/index.html').includes('og:image=https://docs.example.com/shop/img/site.png'));
});

test('a picture written as another kind of address stops the build, naming where it is', async () => {
  const settings = async (image: unknown) => loadConfig(await writeContent({ image }, {}));
  assert.equal((await settings(' ./img/site.png ')).image, './img/site.png');
  assert.equal((await settings('https://cdn.example.com/a.png')).image, 'https://cdn.example.com/a.png');
  assert.equal((await settings('')).image, undefined);
  for (const image of ['http://cdn.example.com/a.png', 'javascript:alert(1)', '//cdn.example.com/a.png', 'data:image/png;base64,AAAA']) {
    await assert.rejects(settings(image), /plainnib\.json: "image" must be a file in the content folder, written relative to it, such as "images\/preview\.png", or a full https:\/\/ address/, image);
  }
  await assert.rejects(settings(5), /"image" must be a string/);

  const page = async (image: string) => buildSite(await writeContent({}, { 'index.md': `---\nimage: ${image}\n---\n# Home\n` }));
  await assert.rejects(page('http://cdn.example.com/a.png'), /index\.md: "image" in the frontmatter must be a file in the content folder, written relative to the page, or a full https:\/\/ address, not "http:\/\/cdn\.example\.com\/a\.png"/);
  await assert.rejects(page('[1, 2]'), /index\.md: "image" in the frontmatter must be text/);
});
