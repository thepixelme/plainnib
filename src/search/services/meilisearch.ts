/**
 * Meilisearch, through its HTTP API (read for Meilisearch 1.60 from meilisearch.com/docs: the
 * indexes, documents, settings, tasks and swap-indexes references). Every write is a task, which
 * runs after the request is answered, so each is waited for.
 *
 * The records go into a new index; the new index then swaps with the live one, in one task, and the
 * old records, now in the new index's place, are deleted. The first upload, with no live index yet,
 * renames the new index instead.
 */
import type { SearchService } from '../../config.ts';
import { FILTERABLE_FIELDS, SEARCHABLE_FIELDS, type SearchRecord } from '../records.ts';
import { batches, count, waited, waitFor, type ServiceApi, type UploadContext } from './api.ts';

type Meilisearch = Extract<SearchService, { name: 'meilisearch' }>;

/** A task as Meilisearch answers a write: enqueued, with its id. */
interface Enqueued {
  taskUid?: unknown;
}

export async function uploadToMeilisearch(service: Meilisearch, records: SearchRecord[], context: UploadContext): Promise<string> {
  const api = context.api(service.host, { authorization: `Bearer ${context.key}` });
  const live = service.index;
  const next = `${live}-plainnib-${context.stamp}`;
  // Whether the new index may be on the server, so a failed upload deletes it.
  let made = false;
  const run = async (what: string, method: string, path: string, body: unknown) => {
    const { data } = await api.send(method, path, body);
    made = true;
    await task(api, (data as Enqueued)?.taskUid, what, context.taskTimeout);
  };
  let swapped = false;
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
    const exists = (await api.send('GET', `/indexes/${live}`, undefined, { allow: [404] })).status !== 404;
    if (exists) {
      context.say(`Swapping "${next}" with "${live}"…`);
      await run(`swap "${next}" with "${live}"`, 'POST', '/swap-indexes', [{ indexes: [live, next] }]);
    } else {
      // There is no index to swap with yet, so the new one takes its name.
      context.say(`Naming "${next}" "${live}"…`);
      await run(`name "${next}" "${live}"`, 'POST', '/swap-indexes', [{ indexes: [next, live], rename: true }]);
    }
    swapped = true;
    if (exists) {
      // After the swap, the new index's name holds the old records.
      try {
        await run(`delete the old records, now in "${next}"`, 'DELETE', `/indexes/${next}`, undefined);
      } catch (error) {
        context.notes.push(`The old records are left in the index "${next}", as deleting it failed: ${(error as Error).message} Delete it by hand.`);
      }
    }
  } catch (error) {
    if (swapped) throw error;
    throw new Error(`${(error as Error).message}${made ? await dropped(api, next, context.taskTimeout) : ''} The index "${live}" is as it was.`);
  }
  return `Replaced Meilisearch index "${live}" at ${service.host} with ${count(records.length, 'record')}, swapped in at once,`;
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
        throw new Error(`Meilisearch couldn't ${what}${why}.`);
      }
      return false;
    },
    timeout,
    `Meilisearch hasn't finished its task to ${what} (task ${uid}) after ${waited(timeout)}. It may still finish: see GET /tasks/${uid} on the server, then run the upload again.`,
  );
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
