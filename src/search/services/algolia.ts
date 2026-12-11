/**
 * Algolia, through its REST API (read from algolia.com/doc/rest-api/search: copy or move an index,
 * batch indexing operations, update index settings and check task status, and the guide to
 * replacing all records). Every write is a task, which is waited for.
 *
 * The records go into a temporary index, `<index>_tmp_<time>`, which starts with the live index's
 * settings, synonyms and rules, so what was set in Algolia's dashboard is kept. The temporary
 * index then moves onto the live one, replacing it in one step. Last, temporary indexes that
 * earlier uploads left are deleted.
 */
import type { SearchService } from '../../config.ts';
import { listed } from '../../markdown/show.ts';
import { FILTERABLE_FIELDS, SEARCHABLE_FIELDS, type SearchRecord } from '../records.ts';
import { batches, count, LEFT_FOR, leftovers, Refused, stampTime, waited, waitFor, type ServiceApi, type UploadContext } from './api.ts';

type Algolia = Extract<SearchService, { name: 'algolia' }>;

/** An index's address in the API, with `rest` after it. */
const path = (index: string, rest: string) => `/1/indexes/${encodeURIComponent(index)}${rest}`;

export async function uploadToAlgolia(service: Algolia, records: SearchRecord[], context: UploadContext): Promise<string> {
  const api = context.api(`https://${service.app}.algolia.net`, { 'x-algolia-application-id': service.app, 'x-algolia-api-key': context.key });
  const live = service.index;
  const prefix = `${live}_tmp_`;
  const next = `${prefix}${context.stamp}`;
  // Whether the temporary index may be in the application, so a failed upload deletes it.
  let made = false;
  /** Sends a write, then waits for its task, checked under the temporary index, as Algolia's guide to replacing all records does. */
  const run = async (what: string, method: string, at: string, body: unknown) => {
    const { data } = await api.send(method, at, body);
    made = true;
    await task(api, path(next, ''), (data as { taskID?: unknown })?.taskID, what, context.taskTimeout);
  };
  try {
    const exists = (await api.send('GET', path(live, '/settings'), undefined, { allow: [404] })).status !== 404;
    if (exists) {
      context.say(`Copying the settings, synonyms and rules of "${live}" to "${next}"…`);
      await run(`copy the settings of "${live}"`, 'POST', path(live, '/operation'), { operation: 'copy', destination: next, scope: ['settings', 'synonyms', 'rules'] });
    }
    await run(`set the searchable and filterable fields of "${next}"`, 'PUT', path(next, '/settings'), {
      searchableAttributes: SEARCHABLE_FIELDS,
      attributesForFaceting: FILTERABLE_FIELDS.map((name) => `filterOnly(${name})`),
    });
    for (const [i, batch] of batches(records).entries()) {
      context.say(`Adding ${count(batch.length, 'record')} to "${next}"${records.length > batch.length ? ` (batch ${i + 1})` : ''}…`);
      const requests = batch.map(({ id, ...record }) => ({ action: 'addObject', body: { objectID: id, ...record } }));
      await run(`add records to "${next}"`, 'POST', path(next, '/batch'), { requests });
    }
  } catch (error) {
    throw new Error(`${(error as Error).message}${made ? await dropped(api, next, context.taskTimeout) : ''} The index "${live}" is as it was.`);
  }
  context.say(`Moving "${next}" onto "${live}"…`);
  await moveIn(api, live, next, context);
  const removed = await removeLeftovers(api, prefix, next, context);
  return `Replaced Algolia index "${live}" in application ${service.app} with ${count(records.length, 'record')}, moved in at once${removed},`;
}

/**
 * Moves the temporary index onto the live one, and waits for that. The request may reach Algolia
 * even when its answer is lost on the way back, as when the connection drops or a proxy gives up
 * waiting, and its task may still be waiting when the wait runs out, so nothing is said about the
 * live index, and nothing deleted, without checking. Algolia removes the temporary index once it
 * has moved, so whether it is still there tells.
 */
async function moveIn(api: ServiceApi, live: string, next: string, context: UploadContext): Promise<void> {
  const what = `move "${next}" onto "${live}"`;
  const later = `If "${next}" is gone later, "${live}" has the new records; if it stays, "${live}" is as it was: delete "${next}" in Algolia's dashboard.`;
  let id: unknown;
  try {
    id = ((await api.send('POST', path(next, '/operation'), { operation: 'move', destination: live })).data as { taskID?: unknown })?.taskID;
  } catch (error) {
    const failed = (error as Error).message;
    // Algolia, rather than a proxy, said no: nothing was moved.
    if (error instanceof Refused && error.status < 500) throw new Error(`${failed}${await dropped(api, next, context.taskTimeout)} The index "${live}" is as it was.`);
    const wait = Math.min(context.taskTimeout, 60_000);
    let gone: boolean;
    try {
      gone = await goneWithin(api, next, wait);
    } catch (checking) {
      throw new Error(`${failed} Checking whether "${next}" moved failed too: ${(checking as Error).message} So it may have moved, and nothing was deleted. ${later}`);
    }
    if (!gone) throw new Error(`${failed} "${next}" is still there after ${waited(wait)}, so the move hasn't happened, or is still waiting, and nothing was deleted. ${later}`);
    context.notes.push(`Algolia's answer when asked to ${what} was lost (${failed.replace(/(?<!\.)\.+$/, '')}), but "${next}" is gone, so it moved.`);
    return;
  }
  try {
    await task(api, path(next, ''), id, what, context.taskTimeout);
  } catch (error) {
    throw new Error(`${(error as Error).message} Nothing was deleted. ${later}`);
  }
}

/** Whether an index is gone, asked until it is or `timeout` runs out. */
async function goneWithin(api: ServiceApi, index: string, timeout: number): Promise<boolean> {
  const still = 'still there';
  try {
    await waitFor(async () => (await api.send('GET', path(index, '/settings'), undefined, { allow: [404] })).status === 404, timeout, still);
    return true;
  } catch (error) {
    if ((error as Error).message === still) return false;
    throw error;
  }
}

/**
 * Deletes the temporary indexes earlier uploads left, `<index>_tmp_` and a time, as by an upload
 * that stopped half-way: only those more than an hour older than this upload, since a newer one may
 * belong to an upload still running, and a write to an index that is gone makes it again. Indexes
 * not named so are left alone. Says what it deleted, as words for the summary.
 */
async function removeLeftovers(api: ServiceApi, prefix: string, next: string, context: UploadContext): Promise<string> {
  const names: string[] = [];
  try {
    for (let page = 0, pages = 1; page < pages && page < 100; page++) {
      const { data } = await api.send('GET', `/1/indexes?page=${page}&hitsPerPage=100`);
      const { items, nbPages } = (data ?? {}) as { items?: unknown; nbPages?: unknown };
      if (!Array.isArray(items)) throw new Error("Algolia's answer has no list of indexes.");
      names.push(...items.map((index: { name?: unknown }) => index?.name).filter((name): name is string => typeof name === 'string'));
      pages = typeof nbPages === 'number' ? nbPages : 0;
    }
  } catch (error) {
    const hint = error instanceof Refused && (error.status === 401 || error.status === 403) ? ' The key needs the ACL "listIndexes", as the search guide lists.' : '';
    context.notes.push(`Couldn't list the indexes to look for ones earlier uploads left, named "${prefix}" and a time: ${(error as Error).message}${hint}`);
    return '';
  }
  const removed: string[] = [];
  for (const name of leftovers(names, prefix, stampTime(context.stamp) - LEFT_FOR).filter((each) => each !== next)) {
    try {
      const { status, data } = await api.send('DELETE', path(name, ''), undefined, { allow: [404] });
      if (status === 404) continue;
      await task(api, path(name, ''), (data as { taskID?: unknown })?.taskID, `delete the index "${name}"`, Math.min(context.taskTimeout, 10_000));
      removed.push(name);
    } catch (error) {
      context.notes.push(`The index "${name}", left by an earlier upload, is still in the application, as deleting it failed: ${(error as Error).message} Delete it in Algolia's dashboard.`);
    }
  }
  if (removed.length === 0) return '';
  return `, and deleted ${listed(removed)}, left by ${removed.length === 1 ? 'an earlier upload' : 'earlier uploads'}`;
}

/** Waits until Algolia says a task is published. */
async function task(api: ServiceApi, index: string, id: unknown, what: string, timeout: number): Promise<void> {
  if (typeof id !== 'number') throw new Error(`Algolia's answer when asked to ${what} has no task id.`);
  await waitFor(
    async () => ((await api.send('GET', `${index}/task/${id}`)).data as { status?: unknown })?.status === 'published',
    timeout,
    `Algolia hasn't finished its task to ${what} (task ${id}) after ${waited(timeout)}. It may still finish: see the index in Algolia's dashboard, then run the upload again.`,
  );
}

/** Deletes the temporary index after a failed upload, waiting for that a while, and says if it failed too. */
async function dropped(api: ServiceApi, name: string, timeout: number): Promise<string> {
  try {
    const { status, data } = await api.send('DELETE', path(name, ''), undefined, { allow: [404] });
    if (status !== 404) await task(api, path(name, ''), (data as { taskID?: unknown })?.taskID, `delete the index "${name}"`, Math.min(timeout, 10_000));
    return '';
  } catch {
    return ` The index "${name}" may be left in the application: delete it in Algolia's dashboard.`;
  }
}
