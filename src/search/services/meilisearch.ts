/**
 * Meilisearch, through its HTTP API (read for Meilisearch 1.60 from meilisearch.com/docs: the
 * indexes, documents, settings, tasks and swap-indexes references; renaming with `rename` came in
 * 1.18, as its changelog says). Every write is a task, which runs after the request is answered,
 * so each is waited for.
 *
 * The records go into a new index; the new index then swaps with the live one, in one task, and the
 * old records, now in the new index's place, are deleted. The first upload, with no live index yet,
 * renames the new index instead. Last, indexes that earlier uploads left are deleted.
 */
import type { SearchService } from '../../config.ts';
import { listed } from '../../markdown/show.ts';
import { FILTERABLE_FIELDS, SEARCHABLE_FIELDS, type SearchRecord } from '../records.ts';
import { batches, count, LEFT_FOR, leftovers, Refused, stampTime, waited, waitFor, type Answer, type ServiceApi, type UploadContext } from './api.ts';

type Meilisearch = Extract<SearchService, { name: 'meilisearch' }>;

/** A task as Meilisearch answers a write: enqueued, with its id. */
interface Enqueued {
  taskUid?: unknown;
}

/** A task Meilisearch says failed or was canceled: what it was to do wasn't done. */
class TaskFailed extends Error {}

export async function uploadToMeilisearch(service: Meilisearch, records: SearchRecord[], context: UploadContext): Promise<string> {
  const api = context.api(service.host, { authorization: `Bearer ${context.key}` });
  const live = service.index;
  const prefix = `${live}-plainnib-`;
  const next = `${prefix}${context.stamp}`;
  // Whether the new index may be on the server, so a failed upload deletes it.
  let made = false;
  const run = async (what: string, method: string, path: string, body: unknown) => {
    const { data } = await api.send(method, path, body);
    made = true;
    await task(api, (data as Enqueued)?.taskUid, what, context.taskTimeout);
  };
  let exists: boolean;
  try {
    context.say(`Making the index "${next}" for the new records…`);
    await run(`make the index "${next}"`, 'POST', '/indexes', { uid: next, primaryKey: 'id' });
    await run(`set the searchable and filterable fields of "${next}"`, 'PATCH', `/indexes/${next}/settings`, {
      searchableAttributes: SEARCHABLE_FIELDS,
      filterableAttributes: FILTERABLE_FIELDS,
    });
    for (const [i, batch] of batches(records).entries()) {
      context.say(`Adding ${count(batch.length, 'record')} to "${next}"${records.length > batch.length ? ` (batch ${i + 1})` : ''}…`);
      await run(`add records to "${next}"`, 'POST', `/indexes/${next}/documents`, batch);
    }
    exists = (await api.send('GET', `/indexes/${live}`, undefined, { allow: [404] })).status !== 404;
  } catch (error) {
    throw new Error(`${(error as Error).message}${made ? await dropped(api, next, context.taskTimeout) : ''} The index "${live}" is as it was.`);
  }
  // There is no index to swap with on the first upload, so the new one takes its name.
  context.say(exists ? `Swapping "${next}" with "${live}"…` : `Naming "${next}" "${live}"…`);
  await swapIn(api, service.host, live, next, exists, context);
  if (exists) {
    // After the swap, the new index's name holds the old records.
    try {
      const { data } = await api.send('DELETE', `/indexes/${next}`);
      await task(api, (data as Enqueued)?.taskUid, `delete the old records, now in "${next}"`, context.taskTimeout);
    } catch (error) {
      context.notes.push(`The old records are left in the index "${next}", as deleting it failed: ${(error as Error).message} Delete it by hand.`);
    }
  }
  const removed = await removeLeftovers(api, prefix, next, context);
  return `Replaced Meilisearch index "${live}" at ${service.host} with ${count(records.length, 'record')}, swapped in at once${removed},`;
}

/**
 * Swaps the new index with the live one, or on the first upload names it as the live one, and
 * waits for that. The request may reach Meilisearch even when its answer is lost on the way back,
 * as when the connection drops or a proxy gives up waiting, and its task may still be waiting when
 * the wait runs out, so nothing is said about the live index, and nothing deleted, without
 * checking: the task is looked for, and waited for. When that can't be known, the message says
 * what may be left and what to check.
 */
async function swapIn(api: ServiceApi, host: string, live: string, next: string, exists: boolean, context: UploadContext): Promise<void> {
  const what = exists ? `swap "${next}" with "${live}"` : `name "${next}" "${live}"`;
  const asItWas = async (message: string) => new Error(`${message}${await dropped(api, next, context.taskTimeout)} The index "${live}" is as it was.`);
  const pending = (uid: unknown) =>
    exists
      ? `Until task ${uid} is done, "${live}" keeps the old records. If it succeeds, "${live}" has the new ones, and "${next}" the old ones: delete "${next}" by hand. If it fails, "${live}" is as it was: delete "${next}" by hand.`
      : `Until task ${uid} is done, there is no index "${live}". If it succeeds, "${live}" has the new records. If it fails, delete "${next}" by hand.`;
  let answer: Answer | undefined;
  let failed = '';
  try {
    answer = await api.send('POST', '/swap-indexes', exists ? [{ indexes: [live, next] }] : [{ indexes: [next, live], rename: true }], { allow: [400] });
  } catch (error) {
    // Meilisearch checks a request before it queues a task, so one it refused did nothing.
    if (error instanceof Refused && error.status < 500) throw await asItWas(error.message);
    failed = (error as Error).message;
  }
  if (answer?.status === 400) {
    if (!exists && /\brename\b/.test(api.said(answer))) {
      throw await asItWas(
        `Meilisearch at ${host} doesn't know "rename", which the first upload needs to name "${next}" "${live}": it came in Meilisearch 1.18. ` +
          `Update the server, or make an empty index "${live}" first, so that the upload swaps the new one in.`,
      );
    }
    throw await asItWas(api.refusal('POST', '/swap-indexes', answer));
  }
  const given = (answer?.data as Enqueued | undefined)?.taskUid;
  let uid = typeof given === 'number' ? given : undefined;
  let lost = '';
  if (uid === undefined) {
    failed ||= `Meilisearch's answer when asked to ${what} has no task id.`;
    try {
      uid = await findSwap(api, live, next);
    } catch (error) {
      const then = exists ? `, and "${next}" the old ones: delete "${next}" by hand` : '';
      throw new Error(
        `${failed} Looking for its task failed too: ${(error as Error).message} So it may have been queued, and nothing was deleted. ` +
          `See GET /tasks?types=indexSwap on the server. If a task to ${what} is there and succeeds, "${live}" has the new records${then}. ` +
          `If there is none, or it fails, "${live}" is as it was: delete "${next}" by hand.`,
      );
    }
    if (uid === undefined) throw await asItWas(failed);
    lost = `Meilisearch's answer when asked to ${what} was lost (${failed.replace(/(?<!\.)\.+$/, '')}), but its task, task ${uid}, was queued all the same, and succeeded.`;
  }
  try {
    await task(api, uid, what, context.taskTimeout);
  } catch (error) {
    if (error instanceof TaskFailed) throw await asItWas(error.message);
    throw new Error(`${(error as Error).message} ${pending(uid)}`);
  }
  if (lost) context.notes.push(lost);
}

/**
 * The task that swaps or names `next` with `live`, among the latest swaps Meilisearch has, or
 * nothing when there is none.
 */
async function findSwap(api: ServiceApi, live: string, next: string): Promise<number | undefined> {
  const { data } = await api.send('GET', '/tasks?types=indexSwap&limit=100');
  const results = (data as { results?: unknown })?.results;
  if (!Array.isArray(results)) throw new Error("Meilisearch's answer has no list of tasks.");
  for (const found of results as { uid?: unknown; details?: { swaps?: { indexes?: unknown }[] } | null }[]) {
    const swaps = Array.isArray(found?.details?.swaps) ? found.details.swaps : [];
    if (typeof found.uid === 'number' && swaps.some((swap) => Array.isArray(swap?.indexes) && swap.indexes.includes(live) && swap.indexes.includes(next))) return found.uid;
  }
  return undefined;
}

/** Waits for a task to succeed, or says why it failed. */
async function task(api: ServiceApi, uid: unknown, what: string, timeout: number): Promise<void> {
  if (typeof uid !== 'number') throw new Error(`Meilisearch's answer when asked to ${what} has no task id.`);
  await waitFor(
    async () => {
      const { data } = await api.send('GET', `/tasks/${uid}`);
      const found = data as { status?: unknown; error?: { message?: unknown; code?: unknown } | null };
      if (found?.status === 'succeeded') return true;
      if (found?.status === 'failed' || found?.status === 'canceled') {
        const why = typeof found.error?.message === 'string' ? `: ${api.shown(found.error.message).replace(/(?<!\.)\.+$/, '')}` : ` (the task was ${found.status})`;
        throw new TaskFailed(`Meilisearch couldn't ${what}${why}.`);
      }
      return false;
    },
    timeout,
    `Meilisearch hasn't finished its task to ${what} (task ${uid}) after ${waited(timeout)}. It may still finish: see GET /tasks/${uid} on the server, then run the upload again.`,
  );
}

/**
 * Deletes the indexes earlier uploads left, named `<index>-plainnib-` and a time, as by an upload
 * that stopped half-way: only those more than an hour older than this upload, since a newer one may
 * belong to an upload still running, and a write to an index that is gone makes it again. Indexes
 * not named so are left alone. Says what it deleted, as words for the summary.
 */
async function removeLeftovers(api: ServiceApi, prefix: string, next: string, context: UploadContext): Promise<string> {
  const names: string[] = [];
  try {
    for (let offset = 0, pages = 0; pages < 100; pages++) {
      const { data } = await api.send('GET', `/indexes?offset=${offset}&limit=100`);
      const { results, total } = (data ?? {}) as { results?: unknown; total?: unknown };
      if (!Array.isArray(results)) throw new Error("Meilisearch's answer has no list of indexes.");
      names.push(...results.map((index: { uid?: unknown }) => index?.uid).filter((uid): uid is string => typeof uid === 'string'));
      offset += results.length;
      if (results.length === 0 || typeof total !== 'number' || offset >= total) break;
    }
  } catch (error) {
    context.notes.push(`Couldn't list the indexes to look for ones earlier uploads left, named "${prefix}" and a time: ${(error as Error).message}`);
    return '';
  }
  const removed: string[] = [];
  for (const name of leftovers(names, prefix, stampTime(context.stamp) - LEFT_FOR).filter((each) => each !== next)) {
    try {
      const { status, data } = await api.send('DELETE', `/indexes/${name}`, undefined, { allow: [404] });
      if (status === 404) continue;
      await task(api, (data as Enqueued)?.taskUid, `delete the index "${name}"`, Math.min(context.taskTimeout, 10_000));
      removed.push(name);
    } catch (error) {
      if (error instanceof TaskFailed && /not found/i.test(error.message)) continue;
      context.notes.push(`The index "${name}", left by an earlier upload, is still on the server, as deleting it failed: ${(error as Error).message} Delete it by hand.`);
    }
  }
  if (removed.length === 0) return '';
  return `, and deleted ${listed(removed)}, left by ${removed.length === 1 ? 'an earlier upload' : 'earlier uploads'}`;
}

/**
 * Deletes the new index after a failed upload, waiting for that a while, and says if it failed
 * too. A task still running before it, which the deletion waits for, may make it late.
 */
async function dropped(api: ServiceApi, name: string, timeout: number): Promise<string> {
  try {
    const { data } = await api.send('DELETE', `/indexes/${name}`);
    await task(api, (data as Enqueued)?.taskUid, `delete the index "${name}"`, Math.min(timeout, 10_000));
    return '';
  } catch {
    return ` The index "${name}" may be left on the server: delete it by hand.`;
  }
}
