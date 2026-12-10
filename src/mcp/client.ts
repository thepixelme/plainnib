/**
 * A small MCP client for `plainnib tools`. It does the handshake and reads every page of
 * `tools/list`, over Streamable HTTP or stdio, and nothing else: the official client package
 * is 7.5 MB for what is three kinds of request here.
 */
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
// The newest protocol revision that starts with `initialize`, from the SDK we already use for
// the server. The SDK also knows 2026-07-28, which drops the handshake this client does.
import { LATEST_PROTOCOL_VERSION } from '@modelcontextprotocol/server';
import { VERSION, withoutControls } from '../util.ts';

/** A server at a web address, or a program to start that speaks MCP on stdin and stdout. */
export type McpTarget = { url: string } | { command: string; args?: string[] };

export interface ListToolsOptions {
  /** Headers sent with every HTTP request, such as `Authorization`. Never shown in messages. */
  headers?: Record<string, string>;
  /** How long to wait for each answer, in milliseconds. Default: 30 seconds. */
  timeout?: number;
}

const DEFAULT_TIMEOUT = 30_000;
/** JSON-RPC's code for "method not found", which declines whatever the server asks of us. */
const METHOD_NOT_FOUND = -32601;
/** A header name, as HTTP defines a token. */
const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;

type Id = string | number;
interface Message {
  jsonrpc?: string;
  id?: Id | null;
  method?: string;
  params?: unknown;
  result?: unknown;
  error?: { code?: number; message?: string };
}

/** One way to reach a server: send a request and get its result, or send a notification. */
interface Connection {
  label: string;
  request(method: string, params: object): Promise<unknown>;
  notify(method: string): Promise<void>;
  close(): Promise<void>;
}

/** How a server is named in messages: an address without its query, or the command line. */
export function labelOf(target: McpTarget): string {
  if ('command' in target) return [target.command, ...(target.args ?? [])].join(' ');
  const address = URL.parse(target.url);
  return address ? `${address.origin}${address.pathname}` : target.url;
}

/**
 * Reads `--header-env Name=VARIABLE` settings into headers. Values come only from the
 * environment, so a token is never typed on the command line, and no message shows one.
 */
export function headersFromEnv(specs: string[], env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const spec of specs) {
    const equals = spec.indexOf('=');
    const name = spec.slice(0, Math.max(equals, 0)).trim();
    const variable = spec.slice(equals + 1).trim();
    if (equals === -1 || !HEADER_NAME.test(name)) {
      throw new Error('--header-env needs a header name, = and an environment variable, as in --header-env Authorization=DOCS_TOKEN.');
    }
    // Not echoed: a value typed here by mistake may be the token itself.
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(variable)) {
      throw new Error(`--header-env ${name}=…: after = goes the name of an environment variable, such as DOCS_TOKEN, not the value itself.`);
    }
    const value = env[variable]?.trim();
    if (!value) throw new Error(`--header-env ${name}=${variable}: the environment variable ${variable} is not set, or is empty.`);
    if (/[^\t\x20-\x7e\x80-\xff]/.test(value)) {
      throw new Error(`--header-env ${name}=${variable}: the value of ${variable} has a line break or another character a header can't hold.`);
    }
    headers[name] = value;
  }
  return headers;
}

/** Connects to an MCP server, does the handshake, and returns every tool it lists. */
export async function listTools(target: McpTarget, options: ListToolsOptions = {}): Promise<unknown[]> {
  const timeout = options.timeout ?? DEFAULT_TIMEOUT;
  let connection: Connection;
  if ('url' in target) {
    connection = httpConnection(target.url, options.headers ?? {}, timeout);
  } else {
    if (options.headers && Object.keys(options.headers).length > 0) {
      throw new Error('--header-env only works with an address. A server started by a command reads its own environment.');
    }
    connection = stdioConnection(target.command, target.args ?? [], timeout);
  }
  const { label } = connection;
  try {
    const init = (await connection.request('initialize', {
      protocolVersion: LATEST_PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: 'plainnib', version: VERSION },
    })) as { protocolVersion?: unknown } | null;
    if (typeof init?.protocolVersion !== 'string') throw new Error(`${label} answered initialize without a protocol version. Is it an MCP server?`);
    await connection.notify('notifications/initialized');

    const tools: unknown[] = [];
    const cursors = new Set<string>();
    let cursor: string | undefined;
    do {
      const page = (await connection.request('tools/list', cursor === undefined ? {} : { cursor })) as { tools?: unknown; nextCursor?: unknown } | null;
      if (!Array.isArray(page?.tools)) throw new Error(`${label} answered tools/list without a list of tools.`);
      tools.push(...(page.tools as unknown[]));
      cursor = typeof page.nextCursor === 'string' && page.nextCursor !== '' ? page.nextCursor : undefined;
      if (cursor !== undefined) {
        if (cursors.has(cursor)) throw new Error(`${label} sent the same nextCursor twice, so the list would never end.`);
        cursors.add(cursor);
      }
    } while (cursor !== undefined);
    return tools;
  } finally {
    await connection.close();
  }
}

/** What we answer when the server asks us something: `ping` gets an empty result, the rest are declined. */
function answer(request: Message): Message {
  if (request.method === 'ping') return { jsonrpc: '2.0', id: request.id, result: {} };
  const message = `plainnib tools doesn't handle ${request.method}.`;
  return { jsonrpc: '2.0', id: request.id, error: { code: METHOD_NOT_FOUND, message } };
}

/** The result in an answer, or its error as an exception. */
function resultOf(reply: Message, method: string, label: string): unknown {
  if (!reply.error) return reply.result;
  const { message = 'no message', code } = reply.error;
  throw new Error(`${label} answered ${method} with an error: ${shown(String(message))}${code === undefined ? '' : ` (code ${shown(String(code), 40)})`}`);
}

/**
 * Words the server chose, made safe to print in an error: on one line, without control characters
 * that would move the cursor or retitle the terminal, and cut short at `max` characters.
 */
function shown(text: string, max = 200): string {
  const line = withoutControls(text).replace(/\s+/g, ' ').trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

const isRequest = (message: Message) => typeof message.method === 'string' && message.id !== undefined && message.id !== null;
const seconds = (ms: number) => `${ms / 1000} s`;

/** Parses one JSON-RPC message, or a batch of them, into a list. */
function messagesIn(text: string, label: string): Message[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(`${label} sent something that isn't JSON.`);
  }
  return (Array.isArray(parsed) ? parsed : [parsed]).filter((item): item is Message => typeof item === 'object' && item !== null);
}

/** What an event stream has said that outlives one event. */
export interface EventStreamState {
  /** The last event's `id`, sent back as `Last-Event-ID` to pick the stream up again. */
  lastId?: string;
  /** How long the server asks a client to wait before reconnecting, in milliseconds. */
  retry?: number;
}

/**
 * Reads a `text/event-stream` body as the HTML standard describes it: lines end with CR, LF or
 * both; `:` starts a comment; `data` lines join with newlines; an empty line ends the event.
 * An event cut off by the end of the stream is dropped.
 */
export async function* readEvents(
  body: AsyncIterable<Uint8Array>,
  state: EventStreamState = {},
): AsyncGenerator<{ event: string; data: string }> {
  const decoder = new TextDecoder();
  const lineEnd = /\r\n|\r(?!$)|\n/g; // A CR at the very end may be half of a CRLF still on its way.
  let buffer = '';
  let event = '';
  let data: string[] = [];
  for await (const chunk of body) {
    buffer += decoder.decode(chunk, { stream: true });
    let start = 0;
    lineEnd.lastIndex = 0;
    for (let match = lineEnd.exec(buffer); match; match = lineEnd.exec(buffer)) {
      const line = buffer.slice(start, match.index);
      start = lineEnd.lastIndex;
      if (line === '') {
        if (data.length > 0) yield { event: event || 'message', data: data.join('\n') };
        event = '';
        data = [];
        continue;
      }
      if (line.startsWith(':')) continue;
      const colon = line.indexOf(':');
      const field = colon === -1 ? line : line.slice(0, colon);
      let value = colon === -1 ? '' : line.slice(colon + 1);
      if (value.startsWith(' ')) value = value.slice(1);
      if (field === 'event') event = value;
      else if (field === 'data') data.push(value);
      else if (field === 'id' && !value.includes('\0')) state.lastId = value;
      else if (field === 'retry' && /^\d+$/.test(value)) state.retry = Number(value);
    }
    buffer = buffer.slice(start);
  }
}

/**
 * Streamable HTTP: each message is a POST, answered with JSON or an event stream. The session
 * id and protocol version from the handshake go with every later request.
 */
function httpConnection(url: string, extra: Record<string, string>, timeout: number): Connection {
  const parsed = URL.parse(url);
  if (!parsed || (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')) {
    throw new Error(`"${url}" isn't a web address. To start a server program, put its command after --, as in: plainnib tools -- node server.js`);
  }
  const address: URL = parsed;
  if (address.username || address.password) throw new Error('Put sign-in details in a header with --header-env, not in the address.');
  const label = labelOf({ url });
  let session: string | undefined;
  let version: string | undefined;
  let nextId = 1;

  /** Sends one HTTP request. Its errors say what failed and never show the headers. */
  async function send(method: string, what: string, signal: AbortSignal, body?: Message, more: Record<string, string> = {}) {
    const headers = new Headers(extra);
    headers.set('accept', method === 'GET' ? 'text/event-stream' : 'application/json, text/event-stream');
    if (body) headers.set('content-type', 'application/json');
    if (session) headers.set('mcp-session-id', session);
    if (version) headers.set('mcp-protocol-version', version);
    for (const [name, value] of Object.entries(more)) headers.set(name, value);
    let response: Response;
    try {
      // Redirects aren't followed, so the headers only ever go to the address given.
      response = await fetch(address, { method, headers, body: body && JSON.stringify(body), signal, redirect: 'manual' });
    } catch (error) {
      if (signal.aborted) throw new Error(`${label} didn't answer ${what} within ${seconds(timeout)}.`);
      const cause = (error as Error & { cause?: Error }).cause?.message ?? (error as Error).message;
      throw new Error(`Couldn't reach ${label}: ${cause}`);
    }
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel();
      const location = response.headers.get('location');
      const to = location ? URL.parse(location, address)?.href : undefined;
      throw new Error(`${label} sent ${what} on to ${to ? shown(to) : 'another address'}. Use that address instead.`);
    }
    if (!response.ok) {
      const text = (await response.text().catch(() => '')).trim();
      let detail = '';
      try {
        detail = (JSON.parse(text) as Message).error?.message ?? '';
      } catch {
        if (response.headers.get('content-type')?.startsWith('text/plain')) detail = text.split('\n')[0]!.slice(0, 200);
      }
      detail = shown(String(detail)).replace(/(?<!\.)\.+$/, ''); // The look-behind keeps this quick on a long run of dots.
      const hint = response.status === 401 || response.status === 403 ? ' Check the headers given with --header-env.' : '';
      const status = `HTTP ${response.status}${response.statusText ? ` ${shown(response.statusText, 80)}` : ''}`;
      throw new Error(`${label} answered ${what} with ${status}${detail ? `: ${detail}` : ''}.${hint}`);
    }
    return response;
  }

  /** Posts a message that needs no answer back, such as our reply to the server's `ping`. */
  async function post(message: Message, what: string) {
    const response = await send('POST', what, AbortSignal.timeout(timeout), message);
    await response.body?.cancel();
  }

  /** Acts on one message from the server; returns it if it is the answer we wait for. */
  async function handle(message: Message, id: number): Promise<Message | undefined> {
    if (isRequest(message)) await post(answer(message), `the answer to ${message.method}`);
    else if (message.method === undefined && message.id === id) return message;
    return undefined;
  }

  /** Reads the answer to request `id`, from plain JSON or from an event stream. */
  async function readAnswer(response: Response, id: number, method: string, signal: AbortSignal): Promise<Message> {
    const type = response.headers.get('content-type')?.toLowerCase() ?? '';
    if (type.startsWith('application/json')) {
      for (const message of messagesIn(await response.text(), label)) {
        const reply = await handle(message, id);
        if (reply) return reply;
      }
    } else if (type.startsWith('text/event-stream')) {
      const state: EventStreamState = {};
      let body = response.body;
      while (body) {
        for await (const { event, data } of readEvents(body, state)) {
          if (event !== 'message' || data.trim() === '') continue;
          for (const message of messagesIn(data, label)) {
            const reply = await handle(message, id);
            if (reply) return reply; // Leaving the loop closes the stream.
          }
        }
        // The server may end a stream early and leave the answer for later: pick it up again
        // from the last event, after the wait it asked for.
        if (state.lastId === undefined) break;
        await sleep(state.retry ?? 1000, undefined, { signal });
        body = (await send('GET', method, signal, undefined, { 'last-event-id': state.lastId })).body;
      }
    } else {
      await response.body?.cancel();
      throw new Error(`${label} answered ${method} with ${type ? shown(type, 80) : 'no content type'}, not JSON or an event stream.`);
    }
    throw new Error(`${label} didn't answer ${method}.`);
  }

  return {
    label,
    async request(method, params) {
      const id = nextId++;
      const signal = AbortSignal.timeout(timeout);
      try {
        const response = await send('POST', method, signal, { jsonrpc: '2.0', id, method, params });
        const reply = await readAnswer(response, id, method, signal);
        const result = resultOf(reply, method, label);
        if (method === 'initialize') {
          session = response.headers.get('mcp-session-id') ?? undefined;
          const negotiated = (result as { protocolVersion?: unknown } | null)?.protocolVersion;
          if (typeof negotiated === 'string') version = negotiated;
        }
        return result;
      } catch (error) {
        if (signal.aborted) throw new Error(`${label} didn't answer ${method} within ${seconds(timeout)}.`);
        throw error;
      }
    },
    async notify(method) {
      await post({ jsonrpc: '2.0', method }, method);
    },
    async close() {
      if (!session) return;
      try {
        const response = await send('DELETE', 'the end of the session', AbortSignal.timeout(Math.min(timeout, 5000)));
        await response.body?.cancel();
      } catch {
        // The tools are already read. A server that keeps sessions (405) or has gone doesn't matter now.
      }
    },
  };
}

/**
 * stdio: starts the server and exchanges one JSON message per line on its stdin and stdout.
 * Its stderr goes to ours, so its own messages show.
 */
function stdioConnection(command: string, args: string[], timeout: number): Connection {
  const label = labelOf({ command, args });
  const child = spawn(command, args, { stdio: ['pipe', 'pipe', 'inherit'] });
  const exited = new Promise<void>((done) => {
    child.once('exit', () => done());
    child.once('error', () => done());
  });
  const waiting = new Map<number, { method: string; resolve(value: unknown): void; reject(error: Error): void; timer: NodeJS.Timeout }>();
  let gone: ((method: string) => Error) | undefined;
  let nextId = 1;
  let buffer = '';

  /** Ends every request still waiting: the server can't answer any more. */
  const stop = (why: (method: string) => Error) => {
    gone ??= why;
    for (const wait of waiting.values()) {
      clearTimeout(wait.timer);
      wait.reject(gone(wait.method));
    }
    waiting.clear();
  };
  child.on('error', (error) => stop(() => new Error(`Couldn't start ${command}: ${error.message}`)));
  // `close` comes after stdout is read to the end, so an answer sent just before exiting still counts.
  child.on('close', (code, signal) =>
    stop((method) => new Error(`${label} ${signal ? `was stopped by ${signal}` : `exited with code ${code}`} before answering ${method}.`)),
  );
  child.stdin.on('error', () => {
    // Writing to a server that has exited; `close` reports it.
  });

  const write = (message: Message) => child.stdin.write(`${JSON.stringify(message)}\n`);
  const receive = (line: string) => {
    let messages: Message[];
    try {
      messages = messagesIn(line, label);
    } catch {
      return; // Some servers log to stdout by mistake; lines that aren't JSON are skipped.
    }
    for (const message of messages) {
      if (isRequest(message)) write(answer(message));
      if (message.method !== undefined || typeof message.id !== 'number') continue;
      const wait = waiting.get(message.id);
      if (!wait) continue;
      waiting.delete(message.id);
      clearTimeout(wait.timer);
      try {
        wait.resolve(resultOf(message, wait.method, label));
      } catch (error) {
        wait.reject(error as Error);
      }
    }
  };
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk: string) => {
    buffer += chunk;
    for (let end = buffer.indexOf('\n'); end !== -1; end = buffer.indexOf('\n')) {
      const line = buffer.slice(0, end).trim();
      buffer = buffer.slice(end + 1);
      if (line) receive(line);
    }
  });

  /** Whether the server exited within `ms`. */
  const exitsWithin = async (ms: number) => {
    const controller = new AbortController();
    const timer = sleep(ms, false, { signal: controller.signal }).catch(() => false);
    const result = await Promise.race([exited.then(() => true), timer]);
    controller.abort();
    return result;
  };

  return {
    label,
    request(method, params) {
      if (gone) return Promise.reject(gone(method));
      const id = nextId++;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          waiting.delete(id);
          reject(new Error(`${label} didn't answer ${method} within ${seconds(timeout)}.`));
        }, timeout);
        waiting.set(id, { method, resolve, reject, timer });
        write({ jsonrpc: '2.0', id, method, params });
      });
    },
    async notify(method) {
      if (gone) throw gone(method);
      write({ jsonrpc: '2.0', method });
    },
    async close() {
      // As the MCP spec asks: close its input, wait, then SIGTERM, then SIGKILL.
      child.stdin.end();
      if (child.exitCode !== null || child.signalCode !== null || child.pid === undefined) return;
      if (await exitsWithin(2000)) return;
      child.kill('SIGTERM');
      if (await exitsWithin(2000)) return;
      child.kill('SIGKILL');
      await exited;
    },
  };
}
