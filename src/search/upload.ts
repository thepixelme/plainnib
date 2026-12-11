/**
 * `plainnib search upload`: sends a built site's search records to the search service its
 * settings name, replacing the service's index in one swap, so readers never search a half-filled
 * one. Each service is reached through its documented HTTP API with `fetch`. The key that can
 * write is read only from an environment variable, and never shown: not in what is printed, not in
 * errors, and not in a service's own error answers, which are passed on with it taken out.
 */
import { SEARCH_SERVICE_LABELS, type SearchService } from '../config.ts';
import { FILTERABLE_FIELDS, readSearchRecords, SEARCHABLE_FIELDS, type RecordsPart } from './records.ts';
import { uploadToAlgolia } from './services/algolia.ts';
import { count, hider, ServiceApi, type UploadContext } from './services/api.ts';
import { uploadToMeilisearch } from './services/meilisearch.ts';
import { uploadToTypesense } from './services/typesense.ts';

export interface UploadOptions {
  /** `--key-env`: the name of the environment variable that holds the key that can write. */
  keyEnv?: string;
  /** `--dry-run`: read the records and say what would be uploaded, without a key or the service. */
  dryRun?: boolean;
  env?: NodeJS.ProcessEnv;
  /** Reaches the service. Tests pass their own. */
  fetch?: typeof fetch;
  /** How long to wait for each of the service's tasks to finish, in milliseconds. Default: 5 minutes. */
  taskTimeout?: number;
  /** Says each step as it starts, one line at a time. */
  log?: (line: string) => void;
}

export interface UploadResult {
  service: SearchService;
  /** How many records were uploaded, or would be with `dryRun`. */
  count: number;
  /** Each index file read, with how many records it gave. */
  parts: RecordsPart[];
  /** What was done, in words, for the command to print. */
  summary: string;
  /** Things worth knowing, such as an old collection that couldn't be removed. */
  notes: string[];
}

const TASK_TIMEOUT = 5 * 60_000;

/**
 * What `plainnib search upload` does, apart from printing: reads the records, then, unless it is a
 * dry run, reads the key and has the service replace its index with them.
 */
export async function uploadSearch(dist: string, options: UploadOptions = {}): Promise<UploadResult> {
  const { service, records, parts } = await readSearchRecords(dist);
  if (!service) {
    throw new Error(
      `${dist} was built without "search": {"service": …} in plainnib.json, so there is no service to upload to. ` +
        'Set it, as the search guide describes, and build the site again.',
    );
  }
  const where = serviceTarget(service);
  if (options.dryRun) {
    const summary =
      `Would replace ${where} with ${count(records.length, 'record')}: ${partsLine(parts)}. ` +
      `Searchable: ${SEARCHABLE_FIELDS.join(', ')}. Filterable: ${FILTERABLE_FIELDS.join(', ')}.`;
    return { service, count: records.length, parts, summary, notes: [] };
  }
  const env = options.env ?? process.env;
  const key = writeKeyFrom(options.keyEnv, env);
  // Everything said from here on has the key taken out, wherever it came from.
  const hide = hider(key);
  const log = (line: string) => options.log?.(hide(line));
  if (key === service.searchKey) {
    throw new Error(
      `The key in ${options.keyEnv} is the same as "search.service.searchKey", which every page carries. ` +
        `Put a key that can only search in the settings, as the search guide describes, and keep the key that can write in ${options.keyEnv}.`,
    );
  }
  try {
    log(`Read ${count(records.length, 'record')} from ${dist}: ${partsLine(parts)}.`);
    const started = performance.now();
    const context: UploadContext = {
      api: (base, headers) => new ServiceApi(SEARCH_SERVICE_LABELS[service.name], base, headers, options.fetch ?? fetch, hide, `the key in ${options.keyEnv}`),
      key,
      say: log,
      stamp: stampOf(new Date()),
      taskTimeout: options.taskTimeout ?? TASK_TIMEOUT,
      notes: [],
    };
    const done =
      service.name === 'meilisearch'
        ? await uploadToMeilisearch(service, records, context)
        : service.name === 'typesense'
          ? await uploadToTypesense(service, records, context)
          : await uploadToAlgolia(service, records, context);
    const seconds = ((performance.now() - started) / 1000).toFixed(1);
    return { service, count: records.length, parts, summary: hide(`${done} in ${seconds} s.`), notes: context.notes.map(hide) };
  } catch (error) {
    throw new Error(hide((error as Error).message));
  }
}

/** How the target is named in messages: `Meilisearch index "docs" at https://search.example.com`. */
export function serviceTarget(service: SearchService): string {
  if (service.name === 'algolia') return `Algolia index "${service.index}" in application ${service.app}`;
  if (service.name === 'meilisearch') return `Meilisearch index "${service.index}" at ${service.host}`;
  return `Typesense collection "${service.collection}" at ${service.host}`;
}

/** The records read, by version and language: `en 40, vi 38`, or `2.0 en 40, 1.x en 31`. */
function partsLine(parts: RecordsPart[]): string {
  return parts.map((part) => `${part.version ? `${part.version} ` : ''}${part.lang} ${part.count}`).join(', ');
}

/** A time stamp for new indexes' names, in letters and digits every service takes: `20261211t153012345`. */
function stampOf(date: Date): string {
  return date.toISOString().replace(/[-:.Z]/g, '').toLowerCase();
}

/** Names that look like an environment variable's: not a key typed by mistake, so they can be shown. */
const SHOWN_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;

/**
 * The key in the environment variable `name`. Every way this can fail stops the upload, and no
 * message shows the value. A name that might itself be a key, such as a long run of letters and
 * digits, isn't shown either.
 */
export function writeKeyFrom(name: string | undefined, env: NodeJS.ProcessEnv): string {
  const example = 'such as MEILISEARCH_WRITE_KEY';
  if (name === undefined || name.trim() === '') {
    throw new Error(`Give the name of the environment variable that holds the service's key that can write, with --key-env, ${example}.`);
  }
  if (!SHOWN_NAME.test(name)) {
    throw new Error(`--key-env takes the name of an environment variable, ${example}, not the key itself.`);
  }
  // Only the environment's own variables: not `toString` or another name every object answers to.
  const set = Object.hasOwn(env, name) ? env[name] : undefined;
  const value = typeof set === 'string' ? set.trim() : '';
  if (!value) {
    // A name in capitals, with an underscore or without digits, is a variable's name; anything else may be a key, and isn't repeated.
    const named = /^[A-Z_][A-Z\d_]*$/.test(name) && (name.includes('_') || !/\d/.test(name)) ? name : 'The variable named with --key-env';
    throw new Error(`${named} is not set. Put the service's key that can write in it, then run the upload again. --key-env takes the variable's name, ${example}, not the key itself.`);
  }
  if (/[^\x21-\x7e]/.test(value)) throw new Error(`The value of ${name} has a space, a line break or another character a key can't hold.`);
  return value;
}

