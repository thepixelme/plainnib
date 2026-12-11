// The search dialog of assets/app.js with a search service, a search endpoint, an address, or none,
// run here under Node with stand-ins for the browser kept in this file: `document`, with the
// dialog's parts as the page has them; `location`; `sessionStorage`; and `fetch`, which reads a
// built site's files, answers its search endpoint and an address with plainnib's own handler, and
// answers as each service does. The page is on https://example.com/docs/, the sample's address,
// with `data-base="/docs/"`, and a hook loads what the dialog imports from there, MiniSearch and a
// service's script, from the built site's folder, as a browser loads them from the site.

import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { registerHooks } from 'node:module';
import { after, before, beforeEach, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildSite, writeSite } from '../src/build.ts';
import type { SearchFile } from '../src/search/index.ts';
import { createDocsSearchHandler, type DocsSearchHandler } from '../src/search/server.ts';
import { browser, browserIndex, type Shown } from './browser-search.ts';
import { within } from './time.ts';

const SAMPLE = fileURLToPath(new URL('./fixtures/sample', import.meta.url));
const START = '';
const END = '';

// ---- A stand-in for the page's elements ------------------------------------------------------------------

type Listener = (event: object) => unknown;

/** An element, with what the search dialog uses of one. Its text is only ever set as text. */
class FakeElement {
  readonly tagName: string;
  children: (FakeElement | string)[] = [];
  readonly attributes = new Map<string, string>();
  readonly dataset: Record<string, string> = {};
  readonly listeners = new Map<string, Listener[]>();
  id = '';
  href = '';
  className = '';
  value = '';
  open = false;
  /** What `querySelector` finds inside, by selector. */
  parts: Record<string, FakeElement> = {};
  /** What `querySelectorAll` finds inside, by selector. */
  lists: Record<string, FakeElement[]> = {};
  constructor(tagName: string) {
    this.tagName = tagName;
  }
  get textContent(): string {
    return this.children.map((child) => (typeof child === 'string' ? child : child.textContent)).join('');
  }
  set textContent(text: string) {
    this.children = text ? [String(text)] : [];
  }
  set innerHTML(_html: string) {
    throw new Error('The search dialog never sets HTML.');
  }
  append(...nodes: (FakeElement | string)[]) {
    this.children.push(...nodes);
  }
  replaceChildren(...nodes: (FakeElement | string)[]) {
    this.children = nodes;
  }
  setAttribute(name: string, value: string) {
    this.attributes.set(name, String(value));
  }
  getAttribute(name: string) {
    return this.attributes.get(name) ?? null;
  }
  removeAttribute(name: string) {
    this.attributes.delete(name);
  }
  addEventListener(type: string, listener: Listener) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }
  /** Fires an event, and waits for what its listeners started, such as a search. */
  async fire(type: string, event: object = {}) {
    await Promise.all((this.listeners.get(type) ?? []).map((listener) => listener({ target: this, preventDefault() {}, ...event })));
  }
  querySelector(selector: string) {
    return this.parts[selector] ?? null;
  }
  querySelectorAll(selector: string) {
    return this.lists[selector] ?? [];
  }
  scrollIntoView() {}
  select() {}
  focus() {}
}

class FakeDialog extends FakeElement {
  showModal() {
    this.open = true;
  }
  close() {
    this.open = false;
  }
}

const globals = globalThis as unknown as Record<string, unknown>;
globals.HTMLElement = FakeElement;
globals.HTMLDialogElement = FakeDialog;
for (const name of ['HTMLFormElement', 'HTMLDetailsElement']) globals[name] = class {};
globals.addEventListener = () => {};

/** `sessionStorage`, kept for the visit: across the pages a test opens, until it clears it. */
const storage = new Map<string, string>();
Object.defineProperty(globalThis, 'sessionStorage', {
  configurable: true,
  writable: true,
  value: { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, String(value)), removeItem: (key: string) => storage.delete(key) },
});

// ---- A stand-in for `fetch` ---------------------------------------------------------------------------------------

interface Fetched {
  url: URL;
  init: RequestInit;
}

/** Every address fetched, in order. */
const fetched: Fetched[] = [];
let endpoint: DocsSearchHandler;
/** How the search endpoint answers, and the address, and each search service, which a test can change. */
let endpointAnswer: (request: Fetched) => Response | Promise<Response>;
let addressAnswer: (request: Fetched) => Response | Promise<Response>;
let serviceAnswer: (request: Fetched) => Response | Promise<Response>;

const SERVICE_HOSTS = ['latin1-dsn.algolia.net', 'meili.example.com', 'typesense.example.com'];

globalThis.fetch = async (input: string | URL | Request, init: RequestInit = {}) => {
  // A path is on the page's origin.
  const url = new URL(String(input), (globals.location as { href: string }).href);
  const request = { url, init };
  fetched.push(request);
  init.signal?.throwIfAborted();
  if (url.href.startsWith(SITE_URL)) {
    if (url.pathname.endsWith('/_plainnib/search')) return endpointAnswer(request);
    try {
      return new Response(await readFile(join(site, decodeURIComponent(url.pathname.slice(base.length)))));
    } catch {
      return new Response('Not found.', { status: 404 });
    }
  }
  if (SERVICE_HOSTS.includes(url.hostname)) return serviceAnswer(request);
  // An address on another host, or on the docs' own.
  if (url.hostname === 'search.example.com' || url.href.startsWith('https://example.com/api/search')) return addressAnswer(request);
  return new Response('Not a host the tests serve.', { status: 404 });
};

/** plainnib's own search endpoint, for the built site, answering what was asked. */
const asEndpoint = ({ url }: Fetched) => endpoint.fetch(new Request(`http://localhost/_plainnib/search${url.search}`, { headers: { accept: 'application/json' } }));
const failing = () => Response.json({ error: 'Down for the test.' }, { status: 500 });
/** A request that waits until it is stopped, as `fetch` does with its signal. */
const waiting = ({ init }: Fetched) => new Promise<Response>((_, reject) => init.signal?.addEventListener('abort', () => reject(init.signal?.reason)));

/** A result of a search service's, with the words it marked, for the record the service holds. */
interface Record {
  path: string;
  anchor: string;
  title: string;
  heading: string;
  url: string;
  section: string;
  text: string;
}
const FROM_SERVICE: Record = { path: 'guides/deploy', anchor: '', title: 'Deploy from the service', heading: 'Upload', url: '/docs/guides/deploy/', section: 'guides', text: 'Upload the dist folder anywhere.' };
const HOSTILE: Record = { path: 'guides/x', anchor: 'y', title: '<img src=x onerror="alert(1)">', heading: '<script>alert(1)</script>', url: '/docs/guides/x/#y', section: 'guides', text: 'Upload <b onclick="alert(1)">it</b> now.' };

/** Each service's answer for records, in its own shape, with `word` marked in the text, as its documentation shows. */
function serviceHits(name: string, records: Record[], word: string): Response {
  const marked = (text: string) => text.replace(word, `${START}${word}${END}`);
  if (name === 'algolia') {
    return Response.json({ hits: records.map((record) => ({ ...record, objectID: record.path, _highlightResult: { title: { value: record.title, matchLevel: 'none' }, heading: { value: marked(record.heading), matchLevel: 'full' } }, _snippetResult: { text: { value: marked(record.text), matchLevel: 'full' } } })) });
  }
  if (name === 'meilisearch') return Response.json({ hits: records.map((record) => ({ ...record, _formatted: { ...record, heading: marked(record.heading), text: marked(record.text) } })), estimatedTotalHits: records.length });
  return Response.json({ found: records.length, hits: records.map((record) => ({ document: record, highlight: { heading: { snippet: marked(record.heading), matched_tokens: [word] }, text: { snippet: marked(record.text), matched_tokens: [word] } } })) });
}

const SERVICES = {
  algolia: { name: 'algolia', app: 'LATIN1', index: 'docs', searchKey: 'search-only-key' },
  meilisearch: { name: 'meilisearch', host: 'https://meili.example.com', index: 'docs', searchKey: 'search-only-key' },
  typesense: { name: 'typesense', host: 'https://typesense.example.com', collection: 'docs', searchKey: 'search-only-key' },
};

// ---- Pages -------------------------------------------------------------------------------------------------

let scratch: string;
let site: string;
/** The site's address, which its pages are on, as the sample's settings give it, and its base, as `data-base` gives it. */
const SITE_URL = 'https://example.com/docs/';
const base = '/docs/';
let indexFile: SearchFile;
let opened = 0;

// Scripts the page imports from the site, by path as app.js does, are read from the built site's folder.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (!specifier.startsWith(base)) return nextResolve(specifier, context);
    const [file = '', query] = specifier.slice(base.length).split('?');
    return { url: `${pathToFileURL(join(site, file)).href}${query === undefined ? '' : `?${query}`}`, shortCircuit: true };
  },
});

before(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'plainnib-search-dialog-'));
  site = join(scratch, 'site');
  await writeSite(await buildSite(SAMPLE), site);
  // The build writes the script of the service a site uses; this site has all three.
  await mkdir(join(site, '_plainnib', 'search'));
  for (const name of Object.keys(SERVICES)) await cp(fileURLToPath(new URL(`../assets/search/${name}.js`, import.meta.url)), join(site, '_plainnib', 'search', `${name}.js`));
  endpoint = createDocsSearchHandler({ site });
  indexFile = JSON.parse(await readFile(join(site, '_plainnib', 'search.json'), 'utf8')) as SearchFile;
});

after(() => rm(scratch, { recursive: true, force: true }));

beforeEach(() => {
  storage.clear();
  endpointAnswer = asEndpoint;
  addressAnswer = asEndpoint;
  serviceAnswer = failing;
});

interface PageSetup {
  service?: object | string;
  /** `''` for `"server": true`, or an address. */
  server?: string;
  version?: string;
  /** The tab the search starts in, `''` for all of them. */
  section?: string;
}

interface Page {
  input: FakeElement;
  list: FakeElement;
  status: FakeElement;
  dialog: FakeDialog;
  /** Opens the dialog, as the search button does. */
  open(): Promise<void>;
  /** Types a query, and waits for its results. */
  search(query: string): Promise<Shown[]>;
}

/** Shows a page of the built site with these settings, and runs its app.js, as a new page of the visit. */
async function openPage(setup: PageSetup = {}): Promise<Page> {
  const attributes: Record<string, string> = { 'data-base': base, ...(setup.version ? { 'data-version': setup.version } : {}) };
  if (setup.service !== undefined) attributes['data-search-service'] = typeof setup.service === 'string' ? setup.service : JSON.stringify(setup.service);
  if (setup.server !== undefined) attributes['data-search-server'] = setup.server;
  const root = {
    lang: 'en',
    dataset: { base, ...(setup.version ? { version: setup.version } : {}), ...(attributes['data-search-service'] ? { searchService: attributes['data-search-service'] } : {}) },
    getAttribute: (name: string) => attributes[name] ?? null,
    hasAttribute: (name: string) => name in attributes,
    classList: { add() {}, toggle() {}, contains: () => false },
    style: { setProperty() {} },
  };
  const dialog = new FakeDialog('dialog');
  const input = new FakeElement('input');
  const list = new FakeElement('ul');
  const status = new FakeElement('p');
  const filters = ['', 'guides'].map((section) => {
    const button = new FakeElement('button');
    button.dataset.searchSection = section;
    button.textContent = section ? 'Guides' : 'All';
    button.setAttribute('aria-pressed', String(section === (setup.section ?? '')));
    return button;
  });
  dialog.parts = { input, '.search-results': list, '.search-empty': status };
  dialog.lists = { '[data-search-section]': filters };
  const opener = new FakeElement('button');
  globals.document = {
    documentElement: root,
    getElementById: () => null,
    querySelector: (selector: string) => (selector === 'dialog.search' ? dialog : null),
    querySelectorAll: (selector: string) => (selector === '[data-search-open]' ? [opener] : []),
    addEventListener() {},
    createElement: (tag: string) => new FakeElement(tag),
  };
  globals.location = { href: 'https://example.com/docs/guides/setup/', origin: 'https://example.com', pathname: '/docs/guides/setup/', hash: '', search: '' };
  // Each page runs its own app.js, as each page of a visit does.
  await import(`${base}_plainnib/app.js?page=${++opened}`);
  return {
    input,
    list,
    status,
    dialog,
    open: async () => {
      await opener.fire('click');
      await new Promise((done) => setTimeout(done, 20));
    },
    search: async (query) => {
      input.value = query;
      await input.fire('input');
      return shown(list);
    },
  };
}

/** The results the dialog shows: each link's address, title, heading, and snippet with its marked words. */
function shown(list: FakeElement): Shown[] {
  return list.children.map((item) => {
    assert.ok(item instanceof FakeElement && item.tagName === 'li');
    const [link] = item.children;
    assert.ok(link instanceof FakeElement && link.tagName === 'a');
    const [title, snippet] = link.children;
    assert.ok(title instanceof FakeElement && snippet instanceof FakeElement);
    const [name, heading] = title.children;
    return {
      title: typeof name === 'string' ? name : '',
      heading: heading instanceof FakeElement ? heading.textContent.replace(/^ › /, '') : '',
      url: link.href,
      snippet: snippet.textContent,
      terms: snippet.children.filter((part): part is FakeElement => part instanceof FakeElement && part.tagName === 'mark').map((mark) => mark.textContent),
    };
  });
}

/** What the site's own index finds, as the dialog shows it, with the marked words in place of the terms. */
function fromIndex(query: string, section = ''): Shown[] {
  const search = browser();
  return search.searchHere(browserIndex(indexFile, search), query, section, 10).map((hit) => ({
    ...hit,
    heading: hit.heading === hit.title ? '' : hit.heading,
    terms: search.termSpans(hit.snippet, hit.terms).map(([start, end]) => hit.snippet.slice(start, end)),
  }));
}

/** The addresses fetched since `from`, as written, with the site's own folder shortened to `site:`. */
function fetchedSince(from: number): string[] {
  return fetched.slice(from).map(({ url }) => url.href.replace(SITE_URL, 'site:'));
}

// ---- Without a service ----------------------------------------------------------------------------------------

test('without a service or an endpoint, the dialog searches the site’s own index, as it always has', async () => {
  const page = await openPage();
  const from = fetched.length;
  await page.open();
  assert.deepEqual(fetchedSince(from), ['site:_plainnib/search.json'], 'the index downloads as the dialog opens');
  const results = await page.search('upload');
  assert.ok(results.length > 0);
  assert.deepEqual(results, fromIndex('upload'));
  assert.deepEqual(fetchedSince(from), ['site:_plainnib/search.json'], 'nothing else is asked');
  assert.equal(storage.size, 0);
});

test('with the search endpoint, as before: asked as it always was, and given up for the index when it fails', async () => {
  const page = await openPage({ server: '' });
  let from = fetched.length;
  await page.open();
  assert.deepEqual(fetchedSince(from), [], 'the index isn’t downloaded');
  assert.deepEqual(await page.search('upload'), fromIndex('upload'));
  assert.deepEqual(fetchedSince(from), ['site:_plainnib/search?q=upload&limit=10']);
  assert.deepEqual(fetched.at(-1)?.init.headers, { accept: 'application/json' });
  assert.equal(fetched.at(-1)?.init.credentials, 'same-origin', 'the site’s own endpoint gets the page’s cookies, as before');
  endpointAnswer = failing;
  from = fetched.length;
  assert.deepEqual(await page.search('deploy'), fromIndex('deploy'));
  assert.deepEqual(fetchedSince(from), ['site:_plainnib/search?q=deploy&limit=10', 'site:_plainnib/search.json']);
  assert.deepEqual([...storage.keys()], [`plainnib-search-server:${base}`]);
  // Later searches, on this page and the next, search the index.
  endpointAnswer = asEndpoint;
  from = fetched.length;
  await page.search('upload');
  const next = await openPage({ server: '' });
  await next.open();
  await next.search('upload');
  assert.deepEqual(fetchedSince(from), ['site:_plainnib/search.json']);
});

// ---- A service ----------------------------------------------------------------------------------------------

test('with a service, each search asks it, for the page’s language, version and tab, and shows its results as the site’s own', async () => {
  for (const [name, service] of Object.entries(SERVICES)) {
    storage.clear();
    serviceAnswer = () => serviceHits(name, [FROM_SERVICE, HOSTILE], 'Upload');
    const page = await openPage({ service, version: '2.x', section: 'guides' });
    const from = fetched.length;
    await page.open();
    assert.deepEqual(fetchedSince(from), [], `${name}: the index isn’t downloaded`);
    const results = await page.search('upload');
    assert.deepEqual(
      results,
      [
        { title: 'Deploy from the service', heading: 'Upload', url: '/docs/guides/deploy/', snippet: 'Upload the dist folder anywhere.', terms: ['Upload'] },
        // The service's text is shown as text, markup and all.
        { title: HOSTILE.title, heading: HOSTILE.heading, url: HOSTILE.url, snippet: HOSTILE.text, terms: ['Upload'] },
      ],
      name,
    );
    assert.equal(page.status.textContent, '', name);
    const asked = fetched.slice(from);
    assert.equal(asked.length, 1, `${name}: only the service is asked`);
    assert.ok(SERVICE_HOSTS.includes(asked[0]?.url.hostname ?? ''), name);
    // The page's language, `<html lang>`, its version and the tab searched.
    const request = asked[0]!;
    const sentText = decodeURIComponent(`${request.url.search} ${String(request.init.body ?? '')}`);
    for (const [field, value] of [['lang', 'en'], ['version', '2.x'], ['section', 'guides']]) assert.match(sentText, new RegExp(`${field}\\W+${value.replace('.', '\\.')}`), `${name}: ${field}`);
    assert.equal(storage.size, 0, name);
  }
});

test('a service that fails, or answers with a link off the site, is given up for the site’s own index for the rest of the visit', async () => {
  // Links that lead off the site, as a browser reads them: a tab or a line break after the first
  // slash is dropped, which makes `//evil.example`; and a path that leaves the site's base.
  const offSite = ['https://evil.example/', '/\t/evil.example/phish', '/\n/evil.example/phish', '/\r/evil.example/phish', '/\\evil.example/', '/docs/../admin/'];
  for (const answer of [failing, ...offSite.map((url) => () => serviceHits('algolia', [FROM_SERVICE, { ...FROM_SERVICE, url }], 'Upload'))]) {
    storage.clear();
    serviceAnswer = answer;
    const page = await openPage({ service: SERVICES.algolia });
    let from = fetched.length;
    assert.deepEqual(await page.search('upload'), fromIndex('upload'));
    assert.deepEqual(fetchedSince(from), ['https://latin1-dsn.algolia.net/1/indexes/docs/query', 'site:_plainnib/search.json']);
    assert.deepEqual([...storage.keys()], [`plainnib-search-service:${base}`]);
    // Later searches on this page, and the next page, don't ask it again, even once it answers.
    serviceAnswer = () => serviceHits('algolia', [FROM_SERVICE], 'Upload');
    from = fetched.length;
    assert.deepEqual(await page.search('deploy'), fromIndex('deploy'));
    const next = await openPage({ service: SERVICES.algolia });
    await next.open();
    assert.deepEqual(await next.search('deploy'), fromIndex('deploy'));
    assert.deepEqual(fetchedSince(from), ['site:_plainnib/search.json'], 'the next page downloads the index as the dialog opens');
  }
  // In a new visit, the service is asked again.
  storage.clear();
  const page = await openPage({ service: SERVICES.algolia });
  assert.equal((await page.search('upload'))[0]?.title, 'Deploy from the service');
});

test('a service that takes more than 3 seconds is given up for the index, even if its request never stops', async () => {
  // This one doesn't stop when told to; the dialog stops waiting for it all the same.
  serviceAnswer = () => new Promise(() => {});
  const page = await openPage({ service: SERVICES.meilisearch });
  const started = Date.now();
  assert.deepEqual(await page.search('upload'), fromIndex('upload'));
  const waited = Date.now() - started;
  assert.ok(waited >= 2900 && waited < within(6000), `waited ${waited} ms`);
  assert.equal(fetched.at(-2)?.init.signal?.aborted, true, 'its request was told to stop');
  assert.deepEqual([...storage.keys()], [`plainnib-search-service:${base}`]);
});

test('a newer query stops the service’s answer to an older one without giving the service up', async () => {
  serviceAnswer = waiting;
  const page = await openPage({ service: SERVICES.typesense });
  page.input.value = 'up';
  const older = page.input.fire('input');
  await new Promise((done) => setTimeout(done, 50));
  serviceAnswer = () => serviceHits('typesense', [FROM_SERVICE], 'Upload');
  const results = await page.search('upload');
  await older;
  assert.deepEqual(results.map((result) => result.title), ['Deploy from the service']);
  assert.deepEqual(shown(page.list), results, 'the older query’s answer never replaces the newer one’s');
  assert.equal(storage.size, 0);
});

test('a service that fails gives way to the search endpoint when the site has one, and that to the index', async () => {
  const page = await openPage({ service: SERVICES.typesense, server: '' });
  let from = fetched.length;
  assert.deepEqual(await page.search('upload'), fromIndex('upload'));
  assert.deepEqual(fetchedSince(from).map((url) => url.replace(/\?.*/, '')), ['https://typesense.example.com/collections/docs/documents/search', 'site:_plainnib/search']);
  endpointAnswer = failing;
  from = fetched.length;
  await page.search('deploy');
  assert.deepEqual(fetchedSince(from), ['site:_plainnib/search?q=deploy&limit=10', 'site:_plainnib/search.json']);
  assert.deepEqual([...storage.keys()].sort(), [`plainnib-search-server:${base}`, `plainnib-search-service:${base}`]);
});

test('a page naming no service the dialog knows, or settings that can’t be read, searches as if it named none', async () => {
  for (const service of ['{"name":"elastic"}', '{"name":"../../evil"}', 'not JSON', '[]', 'null']) {
    const page = await openPage({ service });
    const from = fetched.length;
    await page.open();
    assert.deepEqual(await page.search('upload'), fromIndex('upload'), service);
    assert.deepEqual(fetchedSince(from), ['site:_plainnib/search.json'], service);
  }
});

// ---- An address ------------------------------------------------------------------------------------------------

test('with an address, each search asks it with the endpoint’s query, kept beside its own, and gives it up for the index when it fails', async () => {
  const address = 'https://search.example.com/docs/search?key=abc';
  const page = await openPage({ server: address, section: 'guides' });
  let from = fetched.length;
  await page.open();
  assert.deepEqual(fetchedSince(from), [], 'the index isn’t downloaded');
  assert.deepEqual(await page.search('upload'), fromIndex('upload', 'guides'));
  assert.deepEqual(fetchedSince(from), ['https://search.example.com/docs/search?key=abc&q=upload&limit=10&section=guides']);
  assert.deepEqual(fetched.at(-1)?.init.headers, { accept: 'application/json' });
  assert.equal(fetched.at(-1)?.init.credentials, 'omit', 'no cookies');
  addressAnswer = failing;
  from = fetched.length;
  assert.deepEqual(await page.search('deploy'), fromIndex('deploy', 'guides'));
  assert.deepEqual(fetchedSince(from), ['https://search.example.com/docs/search?key=abc&q=deploy&limit=10&section=guides', 'site:_plainnib/search.json']);
  assert.deepEqual([...storage.keys()], [`plainnib-search-server:${base}`]);
  // An address that isn't one on the web is never asked.
  storage.clear();
  for (const server of ['javascript:alert(1)', 'not an address', 'file:///etc/passwd']) {
    const other = await openPage({ server });
    from = fetched.length;
    await other.open();
    await other.search('upload');
    assert.deepEqual(fetchedSince(from), ['site:_plainnib/search.json'], server);
  }
});

test('an address on the docs’ own origin is sent no cookies either, and a service never is', async () => {
  const page = await openPage({ server: 'https://example.com/api/search' });
  const from = fetched.length;
  assert.deepEqual(await page.search('upload'), fromIndex('upload'));
  assert.deepEqual(fetchedSince(from), ['https://example.com/api/search?q=upload&limit=10']);
  assert.equal(fetched.at(-1)?.init.credentials, 'omit');
  for (const [name, service] of Object.entries(SERVICES)) {
    storage.clear();
    serviceAnswer = () => serviceHits(name, [FROM_SERVICE], 'Upload');
    const withService = await openPage({ service });
    await withService.search('upload');
    assert.equal(fetched.at(-1)?.init.credentials, 'omit', name);
  }
});

test('results lead only under the site’s base, on the page’s origin', async () => {
  // A result may lead anywhere on the site, but not to another app on the same host.
  serviceAnswer = () => serviceHits('meilisearch', [{ ...FROM_SERVICE, url: '/docs/guides/deploy/?tab=npm#upload' }], 'Upload');
  const page = await openPage({ service: SERVICES.meilisearch });
  assert.equal((await page.search('upload'))[0]?.url, '/docs/guides/deploy/?tab=npm#upload');
  storage.clear();
  serviceAnswer = () => serviceHits('meilisearch', [{ ...FROM_SERVICE, url: '/admin/' }], 'Upload');
  const other = await openPage({ service: SERVICES.meilisearch });
  assert.deepEqual(await other.search('upload'), fromIndex('upload'));
  assert.deepEqual([...storage.keys()], [`plainnib-search-service:${base}`]);
});
