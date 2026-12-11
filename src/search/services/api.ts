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

/** HTML's names for the characters it escapes. */
const ENTITIES: Record<string, string> = { '&': 'amp', '<': 'lt', '>': 'gt', '"': 'quot', "'": 'apos' };

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Hex digits that match in small letters or capitals. */
const anyCase = (hex: string) => [...hex].map((digit) => (/[a-f]/.test(digit) ? `[${digit}${digit.toUpperCase()}]` : digit)).join('');

/**
 * Each way a service or a proxy in front of it may write back one character of the key: as it
 * is, after a backslash (as JSON writes `"`, `\` and `/`), percent-encoded with small or capital
 * hex, as an HTML entity, named or numbered, or as a `\u` or `\x` escape.
 */
function charForms(char: string): string {
  const code = char.codePointAt(0) ?? 0;
  const hex = code.toString(16).padStart(2, '0');
  const forms = [`\\\\?${escapeRegExp(char)}`, `&#0*${code};`, `&#[xX]0*${anyCase(hex)};`, `\\\\u${anyCase(hex.padStart(4, '0'))}`];
  if (code < 0x80) forms.push(`%${anyCase(hex)}`, `\\\\x${anyCase(hex)}`);
  if (ENTITIES[char]) forms.push(`&${ENTITIES[char]};`);
  return `(?:${forms.join('|')})`;
}

/**
 * The parts of base64 that hold the key and nothing else, wherever it starts in the text encoded:
 * in a `Basic` header's user name or password, or after `Bearer `. Each of the three ways the key
 * can line up with base64's groups of three bytes gives its own, in the standard alphabet and the
 * one addresses use. The characters at either end, which also hold bits of what is around the
 * key, are left out, so padding doesn't matter either.
 */
function base64Forms(key: string): string[] {
  const bytes = Buffer.from(key);
  const forms: string[] = [];
  for (const offset of [0, 1, 2]) {
    const encoded = Buffer.concat([Buffer.alloc(offset), bytes]).toString('base64');
    const core = encoded.slice(Math.ceil((8 * offset) / 6), Math.floor((8 * (offset + bytes.length)) / 6));
    // Too short a part could match unrelated text.
    if (core.length >= 8) forms.push(core, core.replace(/\+/g, '-').replace(/\//g, '_'));
  }
  return forms;
}

/**
 * Takes `key` out of a text: as written; with each character escaped as JSON, HTML or an address
 * writes it, with small or capital hex; in base64, alone or inside a `Basic` or `Bearer` header,
 * in either alphabet, with or without padding; and in hex. A service or a proxy may echo the key
 * it was sent in any of these.
 */
export function hider(key: string): (text: string) => string {
  if (!key) return (text) => text;
  const forms = [[...key].map(charForms).join(''), ...base64Forms(key).map(escapeRegExp)];
  if (key.length >= 4) forms.push(anyCase(Buffer.from(key).toString('hex')));
  const pattern = new RegExp(forms.join('|'), 'g');
  return (text) => text.replace(pattern, '[the key]');
}

/**
 * A line that looks like an HTTP header, such as `Authorization: Bearer …` or
 * `X-Typesense-Api-Key: …`, which a proxy may echo back: it is never shown.
 */
const HEADER_LINE = /^\s*(?:[A-Za-z0-9]+(?:-[A-Za-z0-9]+)+|authorization|cookie)\s*:/i;
/** The longest piece of a service's words that is shown. */
const SHOWN_LENGTH = 200;

/** What a service answered: its status, and its body, read as JSON when it is JSON. */
export interface Answer {
  status: number;
  data: unknown;
  text: string;
}

/**
 * An answer whose status wasn't one asked for. Unlike a request that got no answer, it reached the
 * service, or a proxy in front of it. Below 500, the service said no, so it did nothing.
 */
export class Refused extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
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
    throw new Refused(this.refusal(method, path, answer), response.status);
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

  /**
   * Words from the service, made safe to print: without the key, without lines that look like
   * HTTP headers, on one line, without control characters, and cut short.
   */
  shown(value: string, max = SHOWN_LENGTH): string {
    const lines = this.#hide(value)
      .split(/\r\n|\r|\n/)
      .filter((line) => !HEADER_LINE.test(line));
    const line = withoutControls(lines.join(' ')).replace(/\s+/g, ' ').trim();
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

/**
 * How old a name left by an earlier upload must be before an upload removes it, when nothing else
 * shows that upload is over: no upload takes this long.
 */
export const LEFT_FOR = 60 * 60_000;

/** The time a stamp in an index's name stands for (see `stampOf` in upload.ts), or `NaN` for anything else. */
export function stampTime(stamp: string): number {
  const parts = /^(\d{4})(\d{2})(\d{2})t(\d{2})(\d{2})(\d{2})(\d{3})$/.exec(stamp)?.slice(1).map(Number);
  if (!parts) return NaN;
  const [year = 0, month = 1, day = 0, hours = 0, minutes = 0, seconds = 0, ms = 0] = parts;
  return Date.UTC(year, month - 1, day, hours, minutes, seconds, ms);
}

/**
 * The names among `names` that earlier uploads made, `<prefix><time stamp>`, with a stamp before
 * `before`. Names the scheme doesn't mark as plainnib's are never among them.
 */
export function leftovers(names: Iterable<string>, prefix: string, before: number): string[] {
  return [...new Set(names)].filter((name) => name.startsWith(prefix) && stampTime(name.slice(prefix.length)) < before);
}
