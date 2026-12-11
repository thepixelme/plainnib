import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';

/*
 * Stand-ins for Meilisearch, Typesense and Algolia, each answering the requests `plainnib search
 * upload` sends as the service's documentation says it answers them: Meilisearch 1.60's and
 * Algolia's writes as tasks that finish a little after the answer, Typesense 30.2's at once. Each
 * also answers searches on the live index, so a test can search it while an upload runs, and lists
 * its indexes, as an upload does to find those earlier ones left. They listen on port 0, on this
 * computer only.
 */

export type Doc = Record<string, unknown>;

export interface Seen {
  method: string;
  path: string;
  /** The header that carried the key. */
  key: string;
}

/** Lets a test answer a request itself, such as with an error, before the stand-in does. */
export type Intercept = (seen: Seen, body: unknown) => { status: number; body: unknown } | undefined;

/**
 * A `fetch` whose answer to the first request `lost` picks is lost on the way back, as when the
 * connection drops or a proxy gives up waiting: the request is carried out, then it fails as a
 * request that got no answer does. `after` runs once it is carried out, before it fails.
 */
export function losing(lost: (method: string, url: string) => boolean, after: () => unknown = () => {}, through: typeof fetch = fetch): typeof fetch {
  let done = false;
  return async (input, init) => {
    const response = await through(input, init);
    if (done || !lost(init?.method ?? 'GET', String(input))) return response;
    done = true;
    await response.arrayBuffer();
    await after();
    throw new TypeError('fetch failed', { cause: new Error('other side closed') });
  };
}

export interface StandInOptions {
  /** The key that can write, and can list the indexes. */
  writeKey: string;
  /** The key that can only search. */
  searchKey: string;
  /** How long each write takes, in milliseconds: a task finishes this long after it is answered, and Typesense answers this late. */
  delay?: number;
  intercept?: Intercept;
}

export interface StandIn {
  url: string;
  /** Every request, in order. */
  seen: Seen[];
  close(): Promise<void>;
}

interface Reply {
  status: number;
  body: unknown;
  /** Sent as it is, for Typesense's JSON Lines. */
  raw?: string;
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

async function listenOn(handle: (req: IncomingMessage, text: string) => Promise<Reply>, seen: Seen[]): Promise<StandIn> {
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    readBody(req)
      .then((text) => handle(req, text))
      .then((reply) => {
        res.writeHead(reply.status, { 'content-type': reply.raw !== undefined ? 'text/plain; charset=utf-8' : 'application/json' });
        res.end(reply.raw ?? (reply.body === undefined ? '' : JSON.stringify(reply.body)));
      })
      .catch((error: Error) => {
        res.writeHead(500, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ message: `stand-in failed: ${error.message}` }));
      });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  return {
    url: `http://127.0.0.1:${port}`,
    seen,
    close: () =>
      new Promise<void>((done) => {
        server.closeAllConnections();
        server.close(() => done());
      }),
  };
}

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
/** A wait that doesn't keep the tests running once everything else is done, for tasks that are never meant to finish. */
const idle = (ms: number) => new Promise((done) => setTimeout(done, ms).unref());

const parse = (text: string): unknown => {
  try {
    return text ? JSON.parse(text) : undefined;
  } catch {
    return text;
  }
};

/** The documents whose searchable fields hold the query's first word, as a search would find them. */
function matching(docs: Iterable<Doc>, query: string): Doc[] {
  const word = query.trim().toLowerCase().split(/\s+/)[0] ?? '';
  return [...docs].filter((doc) => ['title', 'heading', 'text'].some((field) => String(doc[field] ?? '').toLowerCase().includes(word)));
}

/** Tasks that run one at a time, in order, each `delay` milliseconds after the one before, as a service's task queue does. */
class Queue {
  #last: Promise<void> = Promise.resolve();
  #delay: number;
  constructor(delay: number) {
    this.#delay = delay;
  }
  add(work: () => void): void {
    this.#last = this.#last.then(async () => {
      await idle(this.#delay);
      work();
    });
  }
}

/** The ids a search of the live index finds now: all of them, since an empty query matches every record. */
export type Snapshot = () => Promise<string[]>;

/**
 * Searches the live index again and again while an upload runs, then once after. Each search must
 * find the old records or the new ones, whole, never a half-filled index or a mix.
 */
export async function searchedDuring(upload: Promise<unknown>, snapshot: Snapshot, before: string[], after: string[]): Promise<number> {
  let done = false;
  const finished = upload.finally(() => {
    done = true;
  });
  const seen: string[][] = [];
  while (!done) seen.push(await snapshot());
  await finished;
  seen.push(await snapshot());
  const old = JSON.stringify([...before].sort());
  const now = JSON.stringify([...after].sort());
  assert.notEqual(old, now);
  for (const [i, ids] of seen.entries()) {
    const shown = JSON.stringify([...ids].sort());
    assert.ok(shown === old || shown === now, `search ${i} during the upload found ${ids.length} records: neither the old ${before.length} nor the new ${after.length}`);
  }
  assert.equal(JSON.stringify([...(seen.at(-1) ?? [])].sort()), now, 'the last search finds the new records');
  assert.ok(seen.length > 3, `the index was searched ${seen.length} times during the upload`);
  return seen.length;
}

// ---- Meilisearch ------------------------------------------------------------------------------

export interface MeiliIndex {
  primaryKey: string | null;
  docs: Map<string, Doc>;
  settings: Record<string, unknown>;
  /** When the index was made. It moves with the index when indexes are swapped or renamed, as Meilisearch's does. */
  createdAt: string;
}

export interface MeiliTask {
  uid: number;
  indexUid: string | null;
  status: 'enqueued' | 'processing' | 'succeeded' | 'failed' | 'canceled';
  type: string;
  error: { message: string; code: string; type: string; link: string } | null;
  /** What the task was asked to do, such as the swaps of an index swap. */
  details: Record<string, unknown> | null;
  enqueuedAt: string;
}

export interface MeiliStandIn extends StandIn {
  indexes: Map<string, MeiliIndex>;
  tasks: MeiliTask[];
  /** Stops tasks from finishing, so a wait runs out. */
  hold(): void;
  /** An empty index, as one made by hand. */
  add(uid: string): void;
}

export interface MeiliStandInOptions extends StandInOptions {
  /** Answers as Meilisearch before 1.18 did, without `rename` in swaps. */
  beforeRename?: boolean;
  /**
   * The indexes the key that can write may reach, as a key made with `"indexes"` is limited: names,
   * or the start of names followed by `*`. Meilisearch refuses it the other indexes, lists only
   * these, and shows it only their tasks: not those that swap indexes, which have no index of their
   * own and are shown only to keys that may reach every index. Every index, `["*"]`, by default.
   */
  writeIndexes?: string[];
}

const meiliError = (message: string, code: string, type = 'invalid_request') => ({ message, code, type, link: `https://docs.meilisearch.com/errors#${code}` });

export async function meilisearchStandIn(options: MeiliStandInOptions): Promise<MeiliStandIn> {
  const indexes = new Map<string, MeiliIndex>();
  const tasks: MeiliTask[] = [];
  const seen: Seen[] = [];
  const queue = new Queue(options.delay ?? 2);
  let held = false;
  // Creation times, a millisecond apart at least, so no two indexes share one.
  let clock = 0;
  const now = () => new Date((clock = Math.max(clock + 1, Date.now()))).toISOString();
  const reach = options.writeIndexes ?? ['*'];
  /** Whether the key that can write may reach an index, or see a task of it: a task with no index only a key that reaches every index sees. */
  const reaches = (uid: string | null) =>
    reach.includes('*') || (uid !== null && reach.some((name) => (name.endsWith('*') ? uid.startsWith(name.slice(0, -1)) : uid === name)));
  const unreachable = (uid: string): Reply => ({
    status: 403,
    body: meiliError(`The API key cannot access the index \`${uid}\`, authorized indexes are ${JSON.stringify(reach)}.`, 'invalid_api_key', 'auth'),
  });
  const enqueue = (indexUid: string | null, type: string, work: () => MeiliTask['error'], details: MeiliTask['details'] = null): Reply => {
    const task: MeiliTask = { uid: tasks.length, indexUid, status: 'enqueued', type, error: null, details, enqueuedAt: new Date().toISOString() };
    tasks.push(task);
    queue.add(() => {
      if (held) return;
      const error = work();
      task.status = error ? 'failed' : 'succeeded';
      task.error = error;
    });
    return { status: 202, body: { taskUid: task.uid, indexUid, status: 'enqueued', type, enqueuedAt: task.enqueuedAt } };
  };
  const indexOf = (uid: string) => {
    let index = indexes.get(uid);
    if (!index) {
      index = { primaryKey: null, docs: new Map(), settings: {}, createdAt: now() };
      indexes.set(uid, index);
    }
    return index;
  };
  const notFound = (uid: string) => meiliError(`Index \`${uid}\` not found.`, 'index_not_found');
  const described = (uid: string, index: MeiliIndex) => ({ uid, createdAt: index.createdAt, updatedAt: index.createdAt, primaryKey: index.primaryKey });

  const stand = await listenOn(async (req, text) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const path = url.pathname;
    const method = req.method ?? 'GET';
    const key = (req.headers.authorization ?? '').replace(/^Bearer /, '');
    const body = parse(text);
    const entry = { method, path, key };
    seen.push(entry);
    const intercepted = options.intercept?.(entry, body);
    if (intercepted) return intercepted;
    const search = /^\/indexes\/([^/]+)\/search$/.exec(path);
    if (key !== options.writeKey && !(search && key === options.searchKey)) {
      return { status: 403, body: meiliError('The provided API key is invalid.', 'invalid_api_key', 'auth') };
    }
    // The index a request names, in its path or, to make one, its body.
    const named = /^\/indexes\/([^/]+)/.exec(path)?.[1] ?? (path === '/indexes' && method === 'POST' ? (body as { uid?: string })?.uid : undefined);
    if (key === options.writeKey && named !== undefined && !reaches(named)) return unreachable(named);
    if (search && method === 'POST') {
      const index = indexes.get(search[1] ?? '');
      if (!index) return { status: 404, body: notFound(search[1] ?? '') };
      const hits = matching(index.docs.values(), String((body as { q?: unknown })?.q ?? ''));
      return { status: 200, body: { hits, query: (body as { q?: unknown })?.q, estimatedTotalHits: hits.length } };
    }
    if (path === '/indexes' && method === 'POST') {
      const { uid, primaryKey } = body as { uid: string; primaryKey?: string };
      return enqueue(uid, 'indexCreation', () => {
        if (indexes.has(uid)) return meiliError(`Index \`${uid}\` already exists.`, 'index_already_exists');
        indexes.set(uid, { primaryKey: primaryKey ?? null, docs: new Map(), settings: {}, createdAt: now() });
        return null;
      });
    }
    if (path === '/swap-indexes' && method === 'POST') {
      const swaps = body as { indexes: [string, string]; rename?: boolean }[];
      // Before 1.18, as its changelog says, `rename` was refused as a field it didn't know.
      if (options.beforeRename && swaps.some((swap) => 'rename' in swap)) {
        return { status: 400, body: meiliError('Unknown field `rename` inside `[0]`: expected one of `indexes`', 'bad_request') };
      }
      const outside = swaps.flatMap((swap) => swap.indexes).find((uid) => !reaches(uid));
      if (outside !== undefined) return unreachable(outside);
      return enqueue(null, 'indexSwap', () => {
        for (const { indexes: [a, b], rename } of swaps) {
          if (!indexes.has(a)) return notFound(a);
          if (rename) {
            if (indexes.has(b)) return meiliError(`Index \`${b}\` already exists.`, 'index_already_exists');
            indexes.set(b, indexes.get(a) as MeiliIndex);
            indexes.delete(a);
          } else {
            if (!indexes.has(b)) return notFound(b);
            const first = indexes.get(a) as MeiliIndex;
            indexes.set(a, indexes.get(b) as MeiliIndex);
            indexes.set(b, first);
          }
        }
        return null;
      }, { swaps });
    }
    if (path === '/tasks' && method === 'GET') {
      // Newest first, as Meilisearch lists them.
      const types = url.searchParams.get('types')?.split(',');
      const results = tasks
        .filter((each) => reaches(each.indexUid) && (!types || types.includes(each.type)))
        .reverse()
        .slice(0, Number(url.searchParams.get('limit') ?? 20));
      return { status: 200, body: { results, total: results.length, limit: results.length, from: results[0]?.uid ?? null, next: null } };
    }
    if (path === '/indexes' && method === 'GET') {
      const offset = Number(url.searchParams.get('offset') ?? 0);
      const limit = Number(url.searchParams.get('limit') ?? 20);
      const all = [...indexes.keys()].filter(reaches).sort();
      const results = all.slice(offset, offset + limit).map((uid) => described(uid, indexes.get(uid) as MeiliIndex));
      return { status: 200, body: { results, offset, limit, total: all.length } };
    }
    const task = /^\/tasks\/(\d+)$/.exec(path);
    if (task && method === 'GET') {
      const found = tasks[Number(task[1])];
      // A task the key may not see is answered as one that isn't there, as Meilisearch does.
      if (!found || !reaches(found.indexUid)) return { status: 404, body: meiliError(`Task \`${task[1]}\` not found.`, 'task_not_found') };
      return { status: 200, body: found };
    }
    const settings = /^\/indexes\/([^/]+)\/settings$/.exec(path);
    if (settings && method === 'PATCH') {
      const uid = settings[1] ?? '';
      return enqueue(uid, 'settingsUpdate', () => {
        Object.assign(indexOf(uid).settings, body);
        return null;
      });
    }
    const documents = /^\/indexes\/([^/]+)\/documents$/.exec(path);
    if (documents && method === 'POST') {
      const uid = documents[1] ?? '';
      if (!Array.isArray(body)) return { status: 400, body: meiliError('The payload must be an array.', 'malformed_payload') };
      return enqueue(uid, 'documentAdditionOrUpdate', () => {
        const index = indexOf(uid);
        const primaryKey = index.primaryKey ?? 'id';
        for (const doc of body as Doc[]) {
          const id = doc[primaryKey];
          if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,511}$/.test(id)) {
            return meiliError(`Document identifier \`${JSON.stringify(id)}\` is invalid.`, 'invalid_document_id');
          }
        }
        for (const doc of body as Doc[]) index.docs.set(doc[primaryKey] as string, doc);
        return null;
      });
    }
    const one = /^\/indexes\/([^/]+)$/.exec(path);
    if (one && method === 'GET') {
      const index = indexes.get(one[1] ?? '');
      return index ? { status: 200, body: described(one[1] ?? '', index) } : { status: 404, body: notFound(one[1] ?? '') };
    }
    if (one && method === 'DELETE') {
      const uid = one[1] ?? '';
      return enqueue(uid, 'indexDeletion', () => (indexes.delete(uid) ? null : notFound(uid)));
    }
    return { status: 404, body: meiliError(`No route ${method} ${path}.`, 'not_found') };
  }, seen);
  return {
    ...stand,
    indexes,
    tasks,
    hold: () => {
      held = true;
    },
    add: (uid) => {
      indexes.set(uid, { primaryKey: 'id', docs: new Map(), settings: {}, createdAt: now() });
    },
  };
}

// ---- Typesense --------------------------------------------------------------------------------

export interface TypesenseCollection {
  fields: { name: string; type: string; facet?: boolean }[];
  docs: Map<string, Doc>;
}

export interface TypesenseStandIn extends StandIn {
  collections: Map<string, TypesenseCollection>;
  aliases: Map<string, string>;
}

export async function typesenseStandIn(options: StandInOptions): Promise<TypesenseStandIn> {
  const collections = new Map<string, TypesenseCollection>();
  const aliases = new Map<string, string>();
  const seen: Seen[] = [];
  const delay = options.delay ?? 2;
  const notFound = { status: 404, body: { message: 'Not Found' } };
  const resolve = (name: string) => collections.get(aliases.get(name) ?? name);

  const stand = await listenOn(async (req, text) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const path = url.pathname;
    const method = req.method ?? 'GET';
    const key = String(req.headers['x-typesense-api-key'] ?? '');
    const entry = { method, path, key };
    seen.push(entry);
    const body = req.headers['content-type']?.startsWith('text/plain') ? text : parse(text);
    const intercepted = options.intercept?.(entry, body);
    if (intercepted) return intercepted;
    const search = /^\/collections\/([^/]+)\/documents\/search$/.exec(path);
    if (key !== options.writeKey && !(search && key === options.searchKey)) {
      return { status: 401, body: { message: 'Forbidden - a valid `x-typesense-api-key` header must be sent.' } };
    }
    if (search && method === 'GET') {
      const collection = resolve(search[1] ?? '');
      if (!collection) return notFound;
      const hits = matching(collection.docs.values(), url.searchParams.get('q') ?? '').map((document) => ({ document }));
      return { status: 200, body: { found: hits.length, hits } };
    }
    // Writes take a moment, so a test can search while an upload runs.
    if (method !== 'GET') await sleep(delay);
    const alias = /^\/aliases\/([^/]+)$/.exec(path);
    if (alias && method === 'GET') {
      const target = aliases.get(alias[1] ?? '');
      return target ? { status: 200, body: { name: alias[1], collection_name: target } } : notFound;
    }
    if (alias && method === 'PUT') {
      const target = (body as { collection_name?: string })?.collection_name ?? '';
      if (!collections.has(target)) return { status: 404, body: { message: `Collection \`${target}\` not found.` } };
      aliases.set(alias[1] ?? '', target);
      return { status: 200, body: { name: alias[1], collection_name: target } };
    }
    if (path === '/collections' && method === 'POST') {
      const schema = body as { name: string; fields: TypesenseCollection['fields'] };
      if (collections.has(schema.name)) return { status: 409, body: { message: `A collection with name \`${schema.name}\` already exists.` } };
      collections.set(schema.name, { fields: schema.fields, docs: new Map() });
      return { status: 201, body: { ...schema, num_documents: 0 } };
    }
    const importing = /^\/collections\/([^/]+)\/documents\/import$/.exec(path);
    if (importing && method === 'POST') {
      const collection = resolve(importing[1] ?? '');
      if (!collection) return notFound;
      const lines = String(body)
        .split('\n')
        .filter((line) => line.trim() !== '');
      const results = lines.map((line) => {
        let doc: Doc;
        try {
          doc = JSON.parse(line) as Doc;
        } catch {
          return { success: false, error: 'Bad JSON.', document: line };
        }
        const missing = collection.fields.find((field) => typeof doc[field.name] !== 'string');
        if (missing) return { success: false, error: `Field \`${missing.name}\` has been declared in the schema, but is not found in the document.`, document: line };
        const id = String(doc.id ?? '');
        if (url.searchParams.get('action') === 'create' && collection.docs.has(id)) {
          return { success: false, error: `A document with id ${id} already exists.`, document: line };
        }
        collection.docs.set(id, doc);
        return { success: true };
      });
      return { status: 200, body: undefined, raw: results.map((result) => JSON.stringify(result)).join('\n') };
    }
    if (path === '/collections' && method === 'GET') {
      // Newest first, as Typesense lists them.
      return { status: 200, body: [...collections].reverse().map(([name, collection]) => ({ name, num_documents: collection.docs.size })) };
    }
    const one = /^\/collections\/([^/]+)$/.exec(path);
    if (one && method === 'GET') {
      const collection = collections.get(one[1] ?? '');
      return collection ? { status: 200, body: { name: one[1], fields: collection.fields, num_documents: collection.docs.size } } : notFound;
    }
    if (one && method === 'DELETE') {
      const collection = collections.get(one[1] ?? '');
      if (!collection) return notFound;
      collections.delete(one[1] ?? '');
      return { status: 200, body: { name: one[1], fields: collection.fields } };
    }
    return notFound;
  }, seen);
  return { ...stand, collections, aliases };
}

// ---- Algolia ----------------------------------------------------------------------------------

export interface AlgoliaIndex {
  settings: Record<string, unknown>;
  synonyms: Doc[];
  rules: Doc[];
  objects: Map<string, Doc>;
}

export interface AlgoliaStandIn extends StandIn {
  indexes: Map<string, AlgoliaIndex>;
  /** A `fetch` that sends what is meant for `https://<app>.algolia.net` here. */
  fetch: typeof fetch;
}

export async function algoliaStandIn(options: StandInOptions & { app: string }): Promise<AlgoliaStandIn> {
  const indexes = new Map<string, AlgoliaIndex>();
  const published = new Map<number, boolean>();
  const seen: Seen[] = [];
  const queue = new Queue(options.delay ?? 2);
  let nextTask = 1000;
  const enqueue = (work: () => void, extra: Doc = {}): Reply => {
    const taskID = nextTask++;
    published.set(taskID, false);
    queue.add(() => {
      work();
      published.set(taskID, true);
    });
    return { status: 200, body: { taskID, updatedAt: new Date().toISOString(), ...extra } };
  };
  const indexOf = (name: string) => {
    let index = indexes.get(name);
    if (!index) {
      index = { settings: {}, synonyms: [], rules: [], objects: new Map() };
      indexes.set(name, index);
    }
    return index;
  };
  const missing = { status: 404, body: { message: 'Index does not exist', status: 404 } };

  const stand = await listenOn(async (req, text) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const path = decodeURIComponent(url.pathname);
    const method = req.method ?? 'GET';
    const key = String(req.headers['x-algolia-api-key'] ?? '');
    const entry = { method, path, key };
    seen.push(entry);
    const body = parse(text) as Record<string, unknown> | undefined;
    const intercepted = options.intercept?.(entry, body);
    if (intercepted) return intercepted;
    const match = /^\/1\/indexes\/([^/]+)(\/.*)?$/.exec(path);
    const name = match?.[1] ?? '';
    const rest = match?.[2] ?? '';
    const search = rest === '/query' && method === 'POST';
    if (req.headers['x-algolia-application-id'] !== options.app || (key !== options.writeKey && !(search && key === options.searchKey))) {
      return { status: 403, body: { message: 'Invalid Application-ID or API key', status: 403 } };
    }
    if (path === '/1/indexes' && method === 'GET') {
      const page = Number(url.searchParams.get('page') ?? 0);
      const size = Number(url.searchParams.get('hitsPerPage') ?? 100);
      const names = [...indexes.keys()];
      const items = names.slice(page * size, (page + 1) * size).map((each) => ({ name: each, entries: indexes.get(each)?.objects.size ?? 0, pendingTask: false }));
      return { status: 200, body: { items, nbPages: Math.ceil(names.length / size) } };
    }
    if (!match) return { status: 404, body: { message: 'Not found', status: 404 } };
    if (search) {
      const index = indexes.get(name);
      if (!index) return missing;
      const hits = matching(index.objects.values(), String(body?.query ?? ''));
      return { status: 200, body: { hits, nbHits: hits.length, query: body?.query } };
    }
    if (rest === '/settings' && method === 'GET') return indexes.has(name) ? { status: 200, body: indexes.get(name)?.settings } : missing;
    if (rest === '/settings' && method === 'PUT') return enqueue(() => Object.assign(indexOf(name).settings, body));
    const task = /^\/task\/(\d+)$/.exec(rest);
    if (task && method === 'GET') {
      const state = published.get(Number(task[1]));
      if (state === undefined) return { status: 404, body: { message: 'Task does not exist', status: 404 } };
      return { status: 200, body: { status: state ? 'published' : 'notPublished', pendingTask: false } };
    }
    if (rest === '/batch' && method === 'POST') {
      const requests = (body?.requests ?? []) as { action: string; body: Doc }[];
      if (requests.some((request) => request.action !== 'addObject' || typeof request.body?.objectID !== 'string')) {
        return { status: 400, body: { message: 'Each request needs "action": "addObject" and a body with an objectID.', status: 400 } };
      }
      return enqueue(() => {
        const index = indexOf(name);
        for (const request of requests) index.objects.set(request.body.objectID as string, request.body);
      }, { objectIDs: requests.map((request) => request.body.objectID) });
    }
    if (rest === '/operation' && method === 'POST') {
      const { operation, destination, scope } = body as { operation: string; destination: string; scope?: string[] };
      const source = indexes.get(name);
      if (!source) return missing;
      return enqueue(() => {
        if (operation === 'move') {
          indexes.set(destination, source);
          indexes.delete(name);
          return;
        }
        const target = indexOf(destination);
        const parts = scope ?? ['settings', 'synonyms', 'rules', 'records'];
        if (parts.includes('settings')) target.settings = structuredClone(source.settings);
        if (parts.includes('synonyms')) target.synonyms = structuredClone(source.synonyms);
        if (parts.includes('rules')) target.rules = structuredClone(source.rules);
        if (parts.includes('records')) target.objects = new Map(source.objects);
      });
    }
    if (rest === '' && method === 'DELETE') return enqueue(() => indexes.delete(name), { deletedAt: new Date().toISOString() });
    return { status: 404, body: { message: 'Not found', status: 404 } };
  }, seen);
  const host = `https://${options.app}.algolia.net`;
  const redirected: typeof fetch = (input, init) => {
    const target = String(input instanceof Request ? input.url : input);
    if (!target.startsWith(`${host}/`)) throw new Error(`The Algolia stand-in was asked for ${target}.`);
    return fetch(`${stand.url}${target.slice(host.length)}`, init);
  };
  return { ...stand, indexes, fetch: redirected };
}
