/**
 * Typesense, through its HTTP API (read for Typesense 30.2 from typesense.org/docs/30.2/api: the
 * collections, documents, collection alias and API keys references, and the guide to syncing data
 * with zero downtime). Its writes are done when they are answered.
 *
 * `collection` in the settings names an alias. Each upload makes a new collection, imports the
 * records into it, points the alias at it, and removes the collection the alias pointed at before.
 */
import type { SearchService } from '../../config.ts';
import { FILTERABLE_FIELDS, SEARCHABLE_FIELDS, type SearchRecord } from '../records.ts';
import { batches, count, type ServiceApi, type UploadContext } from './api.ts';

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
  const next = `${alias}-plainnib-${context.stamp}`;
  const current = await api.send('GET', `/aliases/${alias}`, undefined, { allow: [404] });
  const old = current.status === 404 ? undefined : (current.data as { collection_name?: unknown })?.collection_name;
  if (current.status !== 404 && typeof old !== 'string') throw new Error(`Typesense's answer for the alias "${alias}" names no collection.`);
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
    context.say(`Pointing the alias "${alias}" at "${next}"…`);
    await api.send('PUT', `/aliases/${alias}`, { collection_name: next });
  } catch (error) {
    throw new Error(`${(error as Error).message}${made ? await dropped(api, next) : ''} The alias "${alias}" is as it was.`);
  }
  let removed = '';
  if (old !== undefined && old !== next) {
    try {
      await api.send('DELETE', `/collections/${old}`, undefined, { allow: [404] });
      removed = `, and removed the old collection "${old}"`;
    } catch (error) {
      context.notes.push(`The old collection "${old}" is left on the server, as removing it failed: ${(error as Error).message} Remove it by hand.`);
    }
  }
  return `Pointed Typesense alias "${alias}" at ${service.host} to the new collection "${next}" with ${count(records.length, 'record')}${removed},`;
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
