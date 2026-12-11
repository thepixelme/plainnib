/**
 * Typesense, through its HTTP API (read for Typesense 30.2 from typesense.org/docs/30.2/api: the
 * collections, documents, collection alias and API keys references, and the guide to syncing data
 * with zero downtime). Its writes are done when they are answered.
 *
 * `collection` in the settings names an alias. Each upload makes a new collection, imports the
 * records into it, points the alias at it, and removes the collection the alias pointed at before,
 * with any that earlier uploads left behind.
 */
import type { SearchService } from '../../config.ts';
import { listed } from '../../markdown/show.ts';
import { FILTERABLE_FIELDS, SEARCHABLE_FIELDS, type SearchRecord } from '../records.ts';
import { batches, count, LEFT_FOR, leftovers, Refused, stampTime, type ServiceApi, type UploadContext } from './api.ts';

type Typesense = Extract<SearchService, { name: 'typesense' }>;

/**
 * The new collection's fields: the searchable ones, and the filterable ones as facets, which
 * Typesense keeps whole rather than split into words. The other fields of each record are stored
 * without being indexed, and come back with each result.
 */
const FIELDS = [
  ...SEARCHABLE_FIELDS.map((name) => ({ name, type: 'string' })),
  ...FILTERABLE_FIELDS.map((name) => ({ name, type: 'string', facet: true })),
];

export async function uploadToTypesense(service: Typesense, records: SearchRecord[], context: UploadContext): Promise<string> {
  const api = context.api(service.host, { 'x-typesense-api-key': context.key });
  const alias = service.collection;
  const prefix = `${alias}-plainnib-`;
  const next = `${prefix}${context.stamp}`;
  const old = await aliasTarget(api, alias);
  if (old === undefined && (await api.send('GET', `/collections/${alias}`, undefined, { allow: [404] })).status !== 404) {
    throw new Error(
      `Typesense has a collection named "${alias}", not an alias. Each upload makes a new collection and points an alias at it, ` +
        'so "search.service.collection" must name an alias: give another name, or delete that collection first.',
    );
  }
  // Whether the new collection is on the server, so a failed upload removes it.
  let made = false;
  try {
    context.say(`Making the collection "${next}" for the new records…`);
    await api.send('POST', '/collections', { name: next, fields: FIELDS });
    made = true;
    for (const [i, batch] of batches(records).entries()) {
      context.say(`Importing ${count(batch.length, 'record')} into "${next}"${records.length > batch.length ? ` (batch ${i + 1})` : ''}…`);
      await importBatch(api, next, batch);
    }
  } catch (error) {
    throw new Error(`${(error as Error).message}${made ? await dropped(api, next) : ''} The alias "${alias}" is as it was.`);
  }
  context.say(`Pointing the alias "${alias}" at "${next}"…`);
  try {
    await api.send('PUT', `/aliases/${alias}`, { collection_name: next });
  } catch (error) {
    await afterLostAnswer(api, alias, next, old, (error as Error).message, context);
  }
  const removed = await removeOld(api, alias, prefix, next, old, context);
  return `Pointed Typesense alias "${alias}" at ${service.host} to the new collection "${next}" with ${count(records.length, 'record')}${removed},`;
}

/** The collection an alias points at, or nothing when there is no such alias. */
async function aliasTarget(api: ServiceApi, alias: string): Promise<string | undefined> {
  const answer = await api.send('GET', `/aliases/${alias}`, undefined, { allow: [404] });
  if (answer.status === 404) return undefined;
  const target = (answer.data as { collection_name?: unknown })?.collection_name;
  if (typeof target !== 'string') throw new Error(`Typesense's answer for the alias "${alias}" names no collection.`);
  return target;
}

/**
 * After the alias update failed. It may have reached Typesense even so, its answer lost on the way
 * back, as when the connection drops or a proxy gives up waiting, so the alias is read again
 * before anything is removed: if it points at the new collection, the upload went through, and
 * this returns; if not, the new collection is removed. If the alias can't be read either, nothing
 * is removed, and the message says what may be left and what to check.
 */
async function afterLostAnswer(api: ServiceApi, alias: string, next: string, old: string | undefined, failed: string, context: UploadContext): Promise<void> {
  let now: string | undefined;
  try {
    now = await aliasTarget(api, alias);
  } catch (error) {
    const before = old === undefined ? 'still be missing' : `still point at "${old}"`;
    const then = old === undefined ? '' : `, and "${old}" can be removed`;
    throw new Error(
      `${failed} Reading the alias "${alias}" again failed too: ${(error as Error).message} So it may point at the new collection "${next}", or ${before}. ` +
        `Nothing was removed: check it with GET /aliases/${alias}. If it points at "${next}", the upload went through${then}; if not, remove "${next}".`,
    );
  }
  if (now === next) {
    context.notes.push(`Typesense's answer to the alias update was lost (${failed.replace(/(?<!\.)\.+$/, '')}), but the alias "${alias}" points at "${next}", so the upload went through.`);
    return;
  }
  const state = now === old ? 'is as it was' : now === undefined ? 'points at no collection' : `points at "${now}", as another upload set it`;
  throw new Error(`${failed}${await dropped(api, next)} The alias "${alias}" ${state}.`);
}

/**
 * Removes what earlier uploads left once the alias points at the new collection: the collection
 * it pointed at before, and collections named as uploads name them that the alias doesn't point
 * at, left by an upload that stopped half-way or that ran beside another. Of those, only ones
 * older than the collection the alias pointed at before are removed, as their uploads are over,
 * and any older than this upload by more than an hour: a newer one may belong to an upload still
 * running. Collections not named so are left alone. Says what it removed, as words for the summary.
 */
async function removeOld(api: ServiceApi, alias: string, prefix: string, next: string, old: string | undefined, context: UploadContext): Promise<string> {
  const ours = stampTime(next.slice(prefix.length));
  const oldTime = old === undefined ? NaN : stampTime(old.slice(prefix.length));
  const before = Number.isNaN(oldTime) ? ours - LEFT_FOR : Math.min(ours, Math.max(ours - LEFT_FOR, oldTime));
  let names: string[] = [];
  try {
    const { data } = await api.send('GET', '/collections?exclude_fields=fields');
    if (!Array.isArray(data)) throw new Error("Typesense's answer isn't a list of collections.");
    names = data.map((collection: { name?: unknown }) => collection?.name).filter((name): name is string => typeof name === 'string');
  } catch (error) {
    const hint = error instanceof Refused && (error.status === 401 || error.status === 403) ? ' The key needs the action "collections:list", as the search guide lists.' : '';
    context.notes.push(`Couldn't list the collections to look for ones earlier uploads left, named "${prefix}" and a time: ${(error as Error).message}${hint}`);
  }
  const candidates = [...new Set([...(old === undefined ? [] : [old]), ...leftovers(names, prefix, before)])].filter((name) => name !== next);
  if (candidates.length === 0) return '';
  // Checked again just before, so a collection the alias points at is never removed.
  let live: string | undefined;
  try {
    live = await aliasTarget(api, alias);
  } catch (error) {
    context.notes.push(`Nothing old was removed, as reading the alias "${alias}" again failed: ${(error as Error).message} Remove ${listed(candidates)} by hand, unless the alias points at one.`);
    return '';
  }
  if (live !== next) context.notes.push(`Since this upload pointed the alias "${alias}" at "${next}", another one pointed it at ${live === undefined ? 'no collection' : `"${live}"`}.`);
  const removed: string[] = [];
  for (const name of candidates.filter((each) => each !== live)) {
    try {
      // Another upload at the same time may have removed it first.
      if ((await api.send('DELETE', `/collections/${name}`, undefined, { allow: [404] })).status !== 404) removed.push(name);
    } catch (error) {
      context.notes.push(`The old collection "${name}" is left on the server, as removing it failed: ${(error as Error).message} Remove it by hand.`);
    }
  }
  if (removed.length === 0) return '';
  return `, and removed the old ${removed.length === 1 ? 'collection' : 'collections'} ${listed(removed)}`;
}

/**
 * Imports records as JSON Lines. Typesense answers 200 with a line for each record, saying whether
 * it went in, so every line is checked.
 */
async function importBatch(api: ServiceApi, collection: string, batch: SearchRecord[]): Promise<void> {
  const body = batch.map((record) => JSON.stringify(record)).join('\n');
  const { text } = await api.send('POST', `/collections/${collection}/documents/import?action=create`, body, { contentType: 'text/plain' });
  const lines = text.split('\n').filter((line) => line.trim() !== '');
  let failed = 0;
  let first = '';
  for (const line of lines) {
    let result: { success?: unknown; error?: unknown };
    try {
      result = JSON.parse(line) as typeof result;
    } catch {
      result = { success: false, error: line };
    }
    if (result?.success === true) continue;
    failed++;
    first ||= typeof result?.error === 'string' ? api.shown(result.error) : 'no reason given';
  }
  if (failed > 0 || lines.length !== batch.length) {
    const why = failed > 0 ? `${count(failed, 'record')} of ${batch.length} didn't go in, the first because: ${first.replace(/(?<!\.)\.+$/, '')}` : `its answer has ${lines.length} lines for ${batch.length} records`;
    throw new Error(`Typesense couldn't import the records into "${collection}": ${why}.`);
  }
}

/** Removes the new collection after a failed upload, and says if that failed too. */
async function dropped(api: ServiceApi, name: string): Promise<string> {
  try {
    await api.send('DELETE', `/collections/${name}`, undefined, { allow: [404] });
    return '';
  } catch {
    return ` The collection "${name}" may be left on the server: remove it by hand.`;
  }
}
