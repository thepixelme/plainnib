/**
 * What the three services' uploads share: their HTTP APIs, reached with `fetch`, waiting for their
 * tasks, and the batches records are sent in.
 */
import { VERSION, withoutControls } from '../../util.ts';

/** The most records sent in one request. */
export const BATCH_SIZE = 1000;
const REQUEST_TIMEOUT = 30_000;

/** What each service's upload is given. */
export interface UploadContext {
  /** The service's API at `base`, sending `headers`, which carry the key, with every request. */
  api(base: string, headers: Record<string, string>): ServiceApi;
  /** The key that can write. */
  key: string;
  say(line: string): void;
  /** A time stamp for the names of new indexes: `20261211t153012345`. */
  stamp: string;
  taskTimeout: number;
  notes: string[];
}

export const count = (n: number, word: string) => `${n.toLocaleString('en')} ${word}${n === 1 ? '' : 's'}`;

/** Takes `key` out of a text, as written and in the forms JSON and addresses write it. */
export function hider(key: string): (text: string) => string {
  const forms = [...new Set([key, JSON.stringify(key).slice(1, -1), encodeURIComponent(key)])].filter(Boolean);
  return (text) => forms.reduce((shown, form) => shown.split(form).join('[the key]'), text);
}

/** What a service answered: its status, and its body, read as JSON when it is JSON. */
export interface Answer {
  status: number;
  data: unknown;
  text: string;
}

/**
 * A service's HTTP API at one address, with the headers that carry the key. Each request waits up
 * to 30 seconds. An answer whose status isn't 2xx, or one of `allow`, stops the upload with the
 * service's own message, which has the key taken out and is shortened to one line.
 */
export class ServiceApi {
  label: string;
  base: string;
  #headers: Record<string, string>;
  #fetch: typeof fetch;
  #hide: (text: string) => string;
  #keyName: string;

  constructor(label: string, base: string, headers: Record<string, string>, fetcher: typeof fetch, hide: (text: string) => string, keyName: string) {
    this.label = label;
    this.base = base;
    this.#headers = headers;
    this.#fetch = fetcher;
    this.#hide = hide;
    this.#keyName = keyName;
  }

  /** Sends a request. `body` is sent as JSON, or as it is when it is a string (`contentType` says what it is). */
  async send(method: string, path: string, body?: unknown, options: { allow?: number[]; contentType?: string } = {}): Promise<Answer> {
    const headers: Record<string, string> = { 'user-agent': `plainnib/${VERSION}`, accept: 'application/json', ...this.#headers };
    if (body !== undefined) headers['content-type'] = options.contentType ?? 'application/json';
    let response: Response;
    try {
      response = await this.#fetch(`${this.base}${path}`, {
        method,
        headers,
        ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
        redirect: 'error',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT),
      });
    } catch (error) {
      if ((error as Error).name === 'TimeoutError') throw new Error(`${this.label} didn't answer ${method} ${path} within ${REQUEST_TIMEOUT / 1000} s.`);
      const cause = (error as Error & { cause?: Error }).cause?.message ?? (error as Error).message;
      throw new Error(`Couldn't reach ${this.label} at ${this.base}: ${this.shown(cause).replace(/(?<!\.)\.*$/, '.')}`);
    }
    const text = await response.text();
    let data: unknown = text;
    try {
      data = text ? JSON.parse(text) : undefined;
    } catch {
      // Not JSON: kept as text.
    }
    const answer = { status: response.status, data, text };
    if (response.ok || options.allow?.includes(response.status)) return answer;
    throw new Error(this.refusal(method, path, answer));
  }

  /** Why the service said no, in its own words with the key taken out, and what to check. */
  refusal(method: string, path: string, answer: Answer): string {
    const said = this.said(answer);
    const detail = said ? `: ${said}` : '';
    if (answer.status === 401 || answer.status === 403) {
      return `${this.label} refused ${this.#keyName} (HTTP ${answer.status}) for ${method} ${path}${detail}. Check that it is the key that can write, and that it may do what the search guide lists.`;
    }
    return `${this.label} answered ${method} ${path} with HTTP ${answer.status}${detail}.`;
  }

  /** The message in a service's answer, as each of the three writes it: `message`, or the text itself. */
  said(answer: Pick<Answer, 'data' | 'text'>): string {
    const data = answer.data as { message?: unknown; error?: unknown } | undefined;
    const message = typeof data?.message === 'string' ? data.message : typeof data?.error === 'string' ? data.error : typeof answer.data === 'string' ? answer.text : '';
    return this.shown(message).replace(/(?<!\.)\.+$/, '');
  }

  /** Words from the service, made safe to print: on one line, without control characters or the key, and cut short. */
  shown(value: string, max = 300): string {
    const line = withoutControls(this.#hide(value)).replace(/\s+/g, ' ').trim();
    return line.length > max ? `${line.slice(0, max - 1)}…` : line;
  }
}

/**
 * Waits for one of the service's tasks: asks `check` until it says the task is done, first after a
 * twentieth of a second, then less often, up to once a second. Past `timeout`, it stops with a
 * message that says what was being waited for.
 */
export async function waitFor(check: () => Promise<boolean>, timeout: number, late: string): Promise<void> {
  const until = Date.now() + timeout;
  let pause = 50;
  for (;;) {
    if (await check()) return;
    const left = until - Date.now();
    if (left <= 0) throw new Error(late);
    await new Promise((done) => setTimeout(done, Math.min(pause, left)));
    pause = Math.min(pause * 2, 1000);
  }
}

/** A wait for a task, as messages say it: `5 minutes`, `2 s`. */
export function waited(ms: number): string {
  return ms >= 60_000 && ms % 60_000 === 0 ? count(ms / 60_000, 'minute') : `${(ms / 1000).toLocaleString('en')} s`;
}

/** Splits records into the batches sent one request each. */
export function batches<T>(items: T[], size = BATCH_SIZE): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

