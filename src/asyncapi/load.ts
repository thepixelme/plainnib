import { stringify as yamlText } from 'yaml';
import { readApiFile } from '../api/files.ts';
import { child, listAt, RefReader, scalarText, topOf, words, type Found, type Here } from '../api/refs.ts';
import { MAX_DATA_FILE_BYTES, plain } from '../limits.ts';
import { lineIn } from '../markdown/expand.ts';
import { walk } from '../markdown/nodes.ts';
import { markdownBlocks } from '../markdown/snippet.ts';
import type { DataFiles } from '../schema/files.ts';
import { isObject, resolveRef } from '../schema/resolve.ts';
import type {
  AsyncBindings,
  AsyncChannel,
  AsyncChannelMessage,
  AsyncExample,
  AsyncExternalDocs,
  AsyncMessage,
  AsyncModel,
  AsyncOAuthFlow,
  AsyncOperation,
  AsyncParameter,
  AsyncPayload,
  AsyncReply,
  AsyncSecurityScheme,
  AsyncServer,
  AsyncServerVariable,
  AsyncTag,
} from './model.ts';
import { applyTraits } from './traits.ts';

/*
 * Reads an AsyncAPI 3 file, in JSON or YAML, from the content folder into the model in
 * `model.ts`. AsyncAPI 3.0 and 3.1 are read alike, as is any later 3.x, which AsyncAPI keeps
 * compatible. `$ref`s to servers, channels, messages, parameters, security schemes, traits and
 * the rest are followed by the shared `$ref` reader (src/api/refs.ts), in the same file or another
 * one inside the content folder. `$ref`s inside schemas are left for the JSON Schema view, which
 * follows them itself.
 *
 * Anything a page can be shown without, such as a broken `$ref`, an operation whose action isn't
 * `send` or `receive`, or HTML in a description, is passed to `warn` as `file:line: …`.
 */

type Obj = Record<string, unknown>;

const FLOWS = ['implicit', 'password', 'clientCredentials', 'authorizationCode'] as const;

/**
 * Reads an AsyncAPI file. `file` is relative to the content folder, and must stay inside it.
 * Throws an error naming the file when it can't be read or isn't AsyncAPI 3, with AsyncAPI's own
 * command for converting a 2.x file.
 */
export function loadAsyncApi(file: string, files: DataFiles, warn: (message: string) => void): AsyncModel {
  const data = readApiFile('AsyncAPI', file, files);
  const asyncapi = checkVersion(data.file, data.data);
  return new Reader(data.file, files, warn).read(data.data as Obj, asyncapi);
}

function checkVersion(file: string, doc: unknown): string {
  if (!isObject(doc)) {
    throw new Error(`The AsyncAPI file ${file} isn't an AsyncAPI document: it should be an object that starts with "asyncapi": "3.0.0".`);
  }
  if (doc.asyncapi === undefined) {
    if (doc.openapi !== undefined || doc.swagger !== undefined) {
      throw new Error(`The AsyncAPI file ${file} is an OpenAPI file. Name it in the "openapi" setting instead.`);
    }
    throw new Error(`The AsyncAPI file ${file} doesn't say its version: it needs "asyncapi": "3.0.0" at the top.`);
  }
  const version = scalarText(doc.asyncapi) ?? '';
  if (/^[12]\./.test(version)) {
    throw new Error(
      `The AsyncAPI file ${file} is AsyncAPI ${version}, and plainnib reads AsyncAPI 3. ` +
        `Convert it first with AsyncAPI's own command, run in the content folder: asyncapi convert ${file} --output ${file}`,
    );
  }
  if (!/^3\.\d+(?:\.\d+)?(?:-[\w.]+)?$/.test(version)) {
    throw new Error(`The AsyncAPI file ${file} is AsyncAPI ${JSON.stringify(doc.asyncapi)}. plainnib reads AsyncAPI 3, such as "asyncapi": "3.0.0".`);
  }
  return version;
}

/** Names a place in a file uniquely, as `file#pointer`, to read each server, channel and message once. */
const keyOf = (here: Here): string => `${here.source.file}#${here.pointer}`;

/**
 * What a part of the file is called where a `$ref` leads to it: the last part of its JSON pointer,
 * such as the message's name in `#/channels/a/messages/b`, or its file's name when it is a whole file.
 */
function nameOf(here: Here): string {
  if (here.pointer !== '') return (here.pointer.split('/').at(-1) ?? '').replaceAll('~1', '/').replaceAll('~0', '~');
  return here.source.file.split('/').at(-1)?.replace(/\.(?:json|ya?ml)$/i, '') ?? here.source.file;
}

class Reader {
  readonly #file: string;
  readonly #files: DataFiles;
  readonly #warn: (message: string) => void;
  readonly #warned = new Set<string>();
  /** AsyncAPI's `$ref`s take no other keys beside them. */
  readonly #refs: RefReader;
  readonly #servers = new Map<string, AsyncServer>();
  readonly #channels = new Map<string, AsyncChannel>();
  /** Each channel's messages, by where each is written in the end, to find those an operation names. */
  readonly #channelMessages = new Map<AsyncChannel, Map<string, AsyncChannelMessage>>();
  readonly #messages = new Map<string, AsyncMessage>();
  readonly #schemes = new Map<string, AsyncSecurityScheme | undefined>();
  #defaultContentType: string | undefined;

  constructor(file: string, files: DataFiles, warn: (message: string) => void) {
    this.#file = file;
    this.#files = files;
    this.#warn = warn;
    this.#refs = new RefReader(files, warn);
  }

  read(doc: Obj, asyncapi: string): AsyncModel {
    const root = topOf({ file: this.#file, document: doc });
    this.#defaultContentType = words(doc.defaultContentType);
    const infoAt = this.#refs.deref(doc.info, child(root, 'info'));
    const info = infoAt?.value ?? {};

    const servers: AsyncServer[] = [];
    if (isObject(doc.servers)) {
      for (const [id, raw] of Object.entries(doc.servers)) {
        const server = this.#server(id, raw, child(root, 'servers', id));
        if (server) servers.push(server);
      }
    }
    const allServers = [...servers];
    const channels: AsyncChannel[] = [];
    if (isObject(doc.channels)) {
      for (const [id, raw] of Object.entries(doc.channels)) {
        const channel = this.#channel(id, raw, child(root, 'channels', id), allServers);
        if (channel && !channels.includes(channel)) channels.push(channel);
      }
    }
    const operations: AsyncOperation[] = [];
    if (isObject(doc.operations)) {
      for (const [id, raw] of Object.entries(doc.operations)) {
        const operation = this.#operation(id, raw, child(root, 'operations', id), allServers);
        if (operation) operations.push(operation);
      }
    }
    // Channels that only operations name, such as one in another file, come after the file's own.
    for (const channel of this.#channels.values()) if (!channels.includes(channel)) channels.push(channel);

    const tags = infoAt ? this.#tags(info.tags, infoAt) : [];
    for (const operation of operations) {
      for (const tag of operation.tags) if (!tags.some((known) => known.name === tag.name)) tags.push(tag);
    }
    return {
      file: this.#file,
      asyncapi,
      info: {
        title: words(info.title)?.trim() ?? 'API',
        version: scalarText(info.version) ?? '',
        ...optional('description', infoAt && this.#description(info, infoAt)),
      },
      ...optional('defaultContentType', this.#defaultContentType),
      servers,
      channels,
      operations,
      tags,
      files: this.#files,
    };
  }

  // ---- Servers ---------------------------------------------------------------------------------

  #server(id: string, raw: unknown, here: Here): AsyncServer | undefined {
    const found = this.#refs.deref(raw, here);
    if (!found) return undefined;
    const key = keyOf(found);
    if (this.#servers.has(key)) return this.#servers.get(key);
    const value = found.value;
    const host = words(value.host);
    const protocol = words(value.protocol);
    if (host === undefined || protocol === undefined) {
      this.#problem(found, `the server "${id}" needs a "host" and a "protocol", so it is left out`);
      return undefined;
    }
    const variables: AsyncServerVariable[] = [];
    if (isObject(value.variables)) {
      for (const [name, rawVariable] of Object.entries(value.variables)) {
        const at = this.#refs.deref(rawVariable, child(found, 'variables', name));
        if (!at) continue;
        const variable: AsyncServerVariable = { name, ...optional('default', scalarText(at.value.default)) };
        const values = scalarList(at.value.enum);
        const examples = scalarList(at.value.examples);
        if (values) variable.enum = values;
        if (examples) variable.examples = examples;
        const description = this.#description(at.value, at);
        if (description !== undefined) variable.description = description;
        variables.push(variable);
      }
    }
    const server: AsyncServer = {
      id,
      host,
      protocol,
      ...optional('protocolVersion', scalarText(value.protocolVersion)),
      ...optional('pathname', words(value.pathname)),
      ...optional('title', words(value.title)),
      ...optional('summary', words(value.summary)),
      ...optional('description', this.#description(value, found)),
      variables,
      security: this.#security(value.security, found),
      ...optional('externalDocs', this.#externalDocs(value.externalDocs, child(found, 'externalDocs'))),
      ...optional('bindings', this.#bindings(value.bindings, child(found, 'bindings'))),
    };
    this.#servers.set(key, server);
    return server;
  }

  /** A list of security schemes, or `$ref`s to them, any one of which will do. */
  #security(list: unknown, parent: Here): AsyncSecurityScheme[] {
    const schemes: AsyncSecurityScheme[] = [];
    for (const { raw, here } of listAt(list, parent, 'security')) {
      const found = this.#refs.deref(raw, here);
      if (!found) continue;
      const key = keyOf(found);
      if (!this.#schemes.has(key)) {
        const name = /^\/components\/securitySchemes\/[^/]+$/.test(found.pointer) ? nameOf(found) : undefined;
        const scheme = readScheme(found.value, name);
        if (scheme) {
          const description = this.#description(found.value, found);
          if (description !== undefined) scheme.description = description;
        } else {
          this.#problem(found, `a security scheme has no "type", so it is left out`);
        }
        this.#schemes.set(key, scheme);
      }
      const scheme = this.#schemes.get(key);
      if (scheme) schemes.push(scheme);
    }
    return schemes;
  }

  // ---- Channels --------------------------------------------------------------------------------

  #channel(id: string, raw: unknown, here: Here, allServers: AsyncServer[]): AsyncChannel | undefined {
    const found = this.#refs.deref(raw, here);
    if (!found) return undefined;
    const key = keyOf(found);
    const known = this.#channels.get(key);
    if (known) return known;
    const value = found.value;
    const channel: AsyncChannel = {
      id,
      ...optional('address', typeof value.address === 'string' ? value.address : undefined),
      ...optional('title', words(value.title)),
      ...optional('summary', words(value.summary)),
      ...optional('description', this.#description(value, found)),
      messages: [],
      servers: [],
      parameters: [],
      ...optional('externalDocs', this.#externalDocs(value.externalDocs, child(found, 'externalDocs'))),
      ...optional('bindings', this.#bindings(value.bindings, child(found, 'bindings'))),
    };
    // Kept before its parts are read, so a `$ref` back to it finds it.
    this.#channels.set(key, channel);
    const byKey = new Map<string, AsyncChannelMessage>();
    this.#channelMessages.set(channel, byKey);
    if (isObject(value.messages)) {
      for (const [name, rawMessage] of Object.entries(value.messages)) {
        const message = this.#message(rawMessage, child(found, 'messages', name));
        if (!message) continue;
        const entry = { id: name, message: message.message };
        channel.messages.push(entry);
        byKey.set(message.key, entry);
      }
    }
    if (Array.isArray(value.servers) && value.servers.length > 0) {
      for (const { raw: rawServer, here: at } of listAt(value.servers, found, 'servers')) {
        const server = this.#refs.deref(rawServer, at);
        if (!server) continue;
        const read = this.#server(nameOf(server), rawServer, at);
        if (read && !channel.servers.includes(read)) channel.servers.push(read);
      }
    } else {
      channel.servers.push(...allServers);
    }
    if (isObject(value.parameters)) {
      for (const [name, rawParameter] of Object.entries(value.parameters)) {
        const at = this.#refs.deref(rawParameter, child(found, 'parameters', name));
        if (!at) continue;
        const parameter: AsyncParameter = {
          name,
          ...optional('description', this.#description(at.value, at)),
          ...optional('default', scalarText(at.value.default)),
          ...optional('enum', scalarList(at.value.enum)),
          ...optional('examples', scalarList(at.value.examples)),
          ...optional('location', words(at.value.location)),
        };
        channel.parameters.push(parameter);
      }
    }
    return channel;
  }

  /** The channel a `$ref` names, read once however many operations name it. */
  #channelAt(raw: unknown, here: Here, allServers: AsyncServer[]): AsyncChannel | undefined {
    const found = this.#refs.deref(raw, here);
    if (!found) return undefined;
    return this.#channels.get(keyOf(found)) ?? this.#channel(nameOf(found), raw, here, allServers);
  }

  /**
   * The messages a list of `$ref`s names, as their channel names them; a message that isn't one
   * of the channel's own is still shown, named by its `$ref`.
   */
  #messagesAt(list: unknown, parent: Here, channel: AsyncChannel | undefined): AsyncChannelMessage[] {
    const byKey = channel && this.#channelMessages.get(channel);
    const messages: AsyncChannelMessage[] = [];
    for (const { raw, here } of listAt(list, parent, 'messages')) {
      const found = this.#refs.deref(raw, here);
      if (!found) continue;
      const known = byKey?.get(keyOf(found));
      if (known) {
        if (!messages.includes(known)) messages.push(known);
        continue;
      }
      const message = this.#message(raw, here);
      if (message) messages.push({ id: nameOf(found), message: message.message });
    }
    return messages;
  }

  // ---- Operations ------------------------------------------------------------------------------

  #operation(id: string, raw: unknown, here: Here, allServers: AsyncServer[]): AsyncOperation | undefined {
    const found = this.#refs.deref(raw, here);
    if (!found) return undefined;
    const action = found.value.action;
    if (action !== 'send' && action !== 'receive') {
      this.#problem(
        child(found, 'action'),
        `the operation "${id}" has the action ${JSON.stringify(action ?? null)}, which should be "send" or "receive", so the operation is left out`,
      );
      return undefined;
    }
    const traits = listAt(found.value.traits, found, 'traits').flatMap(({ raw: trait, here: at }) => this.#refs.deref(trait, at) ?? []);
    const value = traits.length > 0 ? applyTraits(found, traits, this.#refs) : found.value;
    let channel: AsyncChannel | undefined;
    if (value.channel === undefined) this.#problem(found, `the operation "${id}" names no channel`);
    else channel = this.#channelAt(value.channel, child(found, 'channel'), allServers);
    const messages = Array.isArray(value.messages) ? this.#messagesAt(value.messages, found, channel) : [...(channel?.messages ?? [])];
    const operation: AsyncOperation = {
      id,
      action,
      ...optional('channel', channel),
      ...optional('title', words(value.title)),
      ...optional('summary', words(value.summary)),
      ...optional('description', this.#description(value, found)),
      security: this.#security(value.security, found),
      tags: this.#tags(value.tags, found),
      ...optional('externalDocs', this.#externalDocs(value.externalDocs, child(found, 'externalDocs'))),
      ...optional('bindings', this.#bindings(value.bindings, child(found, 'bindings'))),
      messages,
      ...optional('reply', value.reply === undefined ? undefined : this.#reply(value.reply, child(found, 'reply'), allServers)),
    };
    return operation;
  }

  #reply(raw: unknown, here: Here, allServers: AsyncServer[]): AsyncReply | undefined {
    const found = this.#refs.deref(raw, here);
    if (!found) return undefined;
    const value = found.value;
    const channel = value.channel === undefined ? undefined : this.#channelAt(value.channel, child(found, 'channel'), allServers);
    const reply: AsyncReply = {
      ...optional('channel', channel),
      messages: Array.isArray(value.messages) ? this.#messagesAt(value.messages, found, channel) : [...(channel?.messages ?? [])],
    };
    if (value.address !== undefined) {
      const address = this.#refs.deref(value.address, child(found, 'address'));
      const location = address && words(address.value.location);
      if (address && location !== undefined) reply.address = { location, ...optional('description', this.#description(address.value, address)) };
    }
    return reply;
  }

  // ---- Messages --------------------------------------------------------------------------------

  /** A message, with its traits applied, read once however many channels and operations name it; with where it is written in the end. */
  #message(raw: unknown, here: Here): { message: AsyncMessage; key: string } | undefined {
    const found = this.#refs.deref(raw, here);
    if (!found) return undefined;
    const key = keyOf(found);
    const known = this.#messages.get(key);
    if (known) return { message: known, key };
    const traits = listAt(found.value.traits, found, 'traits').flatMap(({ raw: trait, here: at }) => this.#refs.deref(trait, at) ?? []);
    const value = traits.length > 0 ? applyTraits(found, traits, this.#refs) : found.value;
    const correlation = value.correlationId === undefined ? undefined : this.#refs.deref(value.correlationId, child(found, 'correlationId'));
    const location = correlation && words(correlation.value.location);
    const message: AsyncMessage = {
      ...optional('name', words(value.name)),
      ...optional('title', words(value.title)),
      ...optional('summary', words(value.summary)),
      ...optional('description', this.#description(value, found)),
      ...optional('contentType', words(value.contentType) ?? this.#defaultContentType),
      ...optional('headers', this.#payload(value.headers, child(found, 'headers'))),
      ...optional('payload', this.#payload(value.payload, child(found, 'payload'))),
      ...optional(
        'correlationId',
        correlation && location !== undefined ? { location, ...optional('description', this.#description(correlation.value, correlation)) } : undefined,
      ),
      examples: readExamples(value.examples),
      tags: this.#tags(value.tags, found),
      ...optional('externalDocs', this.#externalDocs(value.externalDocs, child(found, 'externalDocs'))),
      ...optional('bindings', this.#bindings(value.bindings, child(found, 'bindings'))),
    };
    this.#messages.set(key, message);
    return { message, key };
  }

  /**
   * A message's payload or headers: a schema, a `$ref` to one, or a schema in a format it names
   * (`schemaFormat`). A format of JSON Schema's family (AsyncAPI's, JSON Schema's or OpenAPI's) is
   * shown in the schema view; any other, such as Avro or Protobuf, as its text.
   */
  #payload(raw: unknown, here: Here): AsyncPayload | undefined {
    if (raw === undefined || raw === null) return undefined;
    let multi: Found | undefined;
    if (isObject(raw) && typeof raw.$ref === 'string') {
      // Followed here to see whether it stands for a schema in a named format; a plain schema is
      // left to the schema view, which names it after its `$ref`.
      const found = this.#refs.deref(raw, here);
      if (!found) return undefined;
      if (typeof found.value.schemaFormat !== 'string') return { kind: 'schema', schema: { schema: raw, source: here.source } };
      multi = found;
    } else if (isObject(raw) && typeof raw.schemaFormat === 'string') {
      multi = { value: raw, ...here };
    } else {
      return { kind: 'schema', schema: { schema: raw, source: here.source } };
    }
    const format = (multi.value.schemaFormat as string).trim();
    if (isJsonSchemaFormat(format)) return { kind: 'schema', schema: { schema: multi.value.schema, source: multi.source }, format };
    const text = this.#schemaText(multi.value.schema, child(multi, 'schema'), format);
    return text && { kind: 'text', format, ...text };
  }

  /**
   * A schema in a format other than JSON Schema, as text: as written when it is text, such as a
   * Protobuf file's; printed as JSON, or YAML for a YAML format, when it is data, such as an Avro
   * schema; and a file's whole text when a `$ref` names the file alone, such as `user.proto`.
   */
  #schemaText(schema: unknown, here: Here, format: string): { text: string; lang: string } | undefined {
    const lang = formatLanguage(format);
    let value = schema;
    if (isObject(schema) && typeof schema.$ref === 'string') {
      const ref = schema.$ref;
      const hash = ref.indexOf('#');
      const path = hash === -1 ? ref : ref.slice(0, hash);
      if (path !== '' && (hash === -1 || hash === ref.length - 1)) {
        const located = this.#files.locate(path, here.source.file);
        if ('problem' in located) {
          this.#refs.report(here.source, ref, located.problem);
          return undefined;
        }
        try {
          return { text: this.#files.readText(located.file, MAX_DATA_FILE_BYTES), lang };
        } catch (error) {
          this.#refs.report(here.source, ref, (error as Error).message);
          return undefined;
        }
      }
      const target = resolveRef(ref, here.source, this.#files);
      if ('problem' in target) {
        this.#refs.report(here.source, ref, target.problem);
        return undefined;
      }
      value = target.schema;
    }
    if (typeof value === 'string') return { text: value, lang };
    if (value === undefined) return undefined;
    if (lang === 'yaml') return { text: yamlText(plain(value)).trimEnd(), lang };
    return { text: JSON.stringify(plain(value), null, 2) ?? 'null', lang: 'json' };
  }

  // ---- Small parts -------------------------------------------------------------------------------

  /** Tags, or `$ref`s to them; a tag without a name is left out. */
  #tags(list: unknown, parent: Here): AsyncTag[] {
    const tags: AsyncTag[] = [];
    for (const { raw, here } of listAt(list, parent, 'tags')) {
      const found = this.#refs.deref(raw, here);
      const name = found && words(found.value.name);
      if (!found || name === undefined || tags.some((tag) => tag.name === name)) continue;
      tags.push({
        name,
        ...optional('description', this.#description(found.value, found)),
        ...optional('externalDocs', this.#externalDocs(found.value.externalDocs, child(found, 'externalDocs'))),
      });
    }
    return tags;
  }

  #externalDocs(raw: unknown, here: Here): AsyncExternalDocs | undefined {
    if (raw === undefined) return undefined;
    const found = this.#refs.deref(raw, here);
    const url = found && words(found.value.url);
    if (!found || url === undefined) return undefined;
    return { url, ...optional('description', words(found.value.description)) };
  }

  /** Bindings, or a `$ref` to them, with each protocol's own `$ref` followed. Shown as JSON as they are. */
  #bindings(raw: unknown, here: Here): AsyncBindings | undefined {
    if (raw === undefined) return undefined;
    const found = this.#refs.deref(raw, here);
    if (!found) return undefined;
    const bindings: [string, unknown][] = [];
    for (const [protocol, binding] of Object.entries(found.value)) {
      const followed = isObject(binding) && typeof binding.$ref === 'string' ? this.#refs.deref(binding, child(found, protocol))?.value : binding;
      if (followed !== undefined) bindings.push([protocol, followed]);
    }
    return bindings.length > 0 ? Object.fromEntries(bindings) : undefined;
  }

  /** An object's `description`, after warning when it has HTML in it, which pages show as text. */
  #description(value: Obj, here: Here): string | undefined {
    const description = words(value.description);
    const html = description === undefined ? undefined : firstHtml(description);
    if (html !== undefined) {
      this.#problem(child(here, 'description'), `a description has HTML in it, which is shown as text, not as HTML: ${html}. Write Markdown instead`);
    }
    return description;
  }

  /** Passes on a problem once, as `file:line: problem.` */
  #problem(here: Here, problem: string): void {
    const line = this.#lineAt(here);
    const message = `${here.source.file}${line === undefined ? '' : `:${line}`}: ${problem}.`;
    if (this.#warned.has(message)) return;
    this.#warned.add(message);
    this.#warn(message);
  }

  /** The line a place is written on, or else the line of the nearest place around it that is written. */
  #lineAt(here: Here): number | undefined {
    let file;
    try {
      file = this.#files.read(here.source.file);
    } catch {
      return undefined;
    }
    const parts = here.pointer.split('/').slice(1).map((part) => part.replaceAll('~1', '/').replaceAll('~0', '~'));
    for (let length = parts.length; length > 0; length--) {
      const line = lineIn(file, parts.slice(0, length));
      if (line !== undefined) return line;
    }
    return undefined;
  }
}

// ---- Parts that need no `$ref`s followed -------------------------------------------------------

function readScheme(value: Obj, name: string | undefined): AsyncSecurityScheme | undefined {
  const type = words(value.type);
  if (type === undefined) return undefined;
  const scheme: AsyncSecurityScheme = { ...optional('name', name), type, flows: [], scopes: [] };
  const where = words(value.in);
  const parameter = words(value.name);
  const http = words(value.scheme);
  const format = words(value.bearerFormat);
  const url = words(value.openIdConnectUrl);
  if (where !== undefined) scheme.in = where;
  if (parameter !== undefined) scheme.parameter = parameter;
  if (http !== undefined) scheme.scheme = http.toLowerCase();
  if (format !== undefined) scheme.bearerFormat = format;
  if (url !== undefined) scheme.openIdConnectUrl = url;
  if (Array.isArray(value.scopes)) scheme.scopes = value.scopes.filter((scope) => typeof scope === 'string');
  if (isObject(value.flows)) {
    for (const type of FLOWS) {
      const flow = value.flows[type];
      if (!isObject(flow)) continue;
      const read: AsyncOAuthFlow = { type, scopes: [] };
      for (const key of ['authorizationUrl', 'tokenUrl', 'refreshUrl'] as const) {
        const address = words(flow[key]);
        if (address !== undefined) read[key] = address;
      }
      if (isObject(flow.availableScopes)) {
        for (const [scope, about] of Object.entries(flow.availableScopes)) read.scopes.push({ name: scope, description: typeof about === 'string' ? about : '' });
      }
      scheme.flows.push(read);
    }
  }
  return scheme;
}

function readExamples(raw: unknown): AsyncExample[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(isObject).map((example) => ({
    ...optional('name', words(example.name)),
    ...optional('summary', words(example.summary)),
    hasHeaders: Object.hasOwn(example, 'headers'),
    headers: example.headers,
    hasPayload: Object.hasOwn(example, 'payload'),
    payload: example.payload,
  }));
}

/** Whether a `schemaFormat` names a schema the JSON Schema view reads: AsyncAPI's, JSON Schema's or OpenAPI's. */
export function isJsonSchemaFormat(format: string): boolean {
  const base = format.split(';')[0]?.trim().toLowerCase() ?? '';
  return /^application\/(?:vnd\.aai\.asyncapi|schema|vnd\.oai\.openapi)(?:\+(?:json|yaml))?$/.test(base);
}

/** The highlighting for a schema in another format, by the format's name. */
function formatLanguage(format: string): string {
  const base = format.split(';')[0]?.trim().toLowerCase() ?? '';
  if (base.includes('protobuf') || base.includes('proto')) return 'proto';
  if (base.includes('raml') || /[+/]ya?ml$/.test(base)) return 'yaml';
  if (base.includes('avro') || /[+/]json$/.test(base)) return 'json';
  if (/[+/]xml$/.test(base) || base.includes('xsd')) return 'xml';
  return 'text';
}

/** The first HTML in a piece of Markdown, in one short line, or `undefined` when there is none. */
function firstHtml(markdown: string): string | undefined {
  if (!markdown.includes('<')) return undefined;
  let found: string | undefined;
  for (const block of markdownBlocks(markdown)) {
    walk(block, (node) => {
      if (found === undefined && node.type === 'html' && node.value?.trim()) found = node.value.replace(/\s+/g, ' ').trim();
      return found === undefined;
    });
  }
  return found === undefined || found.length <= 60 ? found : `${found.slice(0, 59)}…`;
}

/** Each string, number or true/false of a list as text, or `undefined` when there is no list. */
function scalarList(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const values = raw.map(scalarText).filter((value) => value !== undefined);
  return values.length > 0 ? values : undefined;
}

/** `{ key: value }` when there is a value, and `{}` when it is `undefined`, for objects whose keys are optional. */
function optional<Key extends string, Value>(key: Key, value: Value | undefined): { [K in Key]?: Value } {
  return (value === undefined ? {} : { [key]: value }) as { [K in Key]?: Value };
}
