/**
 * Algolia, through its REST API (read from algolia.com/doc/rest-api/search: copy or move an index,
 * batch indexing operations, update index settings and check task status, and the guide to
 * replacing all records). Every write is a task, which is waited for.
 *
 * The records go into a temporary index, `<index>_tmp_<time>`, which starts with the live index's
 * settings, synonyms and rules, so what was set in Algolia's dashboard is kept. The temporary
 * index then moves onto the live one, replacing it in one step.
 */
import type { SearchService } from '../../config.ts';
import { FILTERABLE_FIELDS, SEARCHABLE_FIELDS, type SearchRecord } from '../records.ts';
import { batches, count, waited, waitFor, type ServiceApi, type UploadContext } from './api.ts';

type Algolia = Extract<SearchService, { name: 'algolia' }>;

export async function uploadToAlgolia(service: Algolia, records: SearchRecord[], context: UploadContext): Promise<string> {
  const api = context.api(`https://${service.app}.algolia.net`, { 'x-algolia-application-id': service.app, 'x-algolia-api-key': context.key });
  const live = service.index;
  const next = `${live}_tmp_${context.stamp}`;
  const path = (index: string, rest: string) => `/1/indexes/${encodeURIComponent(index)}${rest}`;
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
    context.say(`Moving "${next}" onto "${live}"…`);
    await run(`move "${next}" onto "${live}"`, 'POST', path(next, '/operation'), { operation: 'move', destination: live });
  } catch (error) {
    throw new Error(`${(error as Error).message}${made ? await dropped(api, path(next, ''), next, context.taskTimeout) : ''} The index "${live}" is as it was.`);
  }
  return `Replaced Algolia index "${live}" in application ${service.app} with ${count(records.length, 'record')}, moved in at once,`;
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
async function dropped(api: ServiceApi, at: string, name: string, timeout: number): Promise<string> {
  try {
    const { status, data } = await api.send('DELETE', at, undefined, { allow: [404] });
    if (status !== 404) await task(api, at, (data as { taskID?: unknown })?.taskID, `delete the index "${name}"`, Math.min(timeout, 10_000));
    return '';
  } catch {
    return ` The index "${name}" may be left in the application: delete it in Algolia's dashboard.`;
  }
}
