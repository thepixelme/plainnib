import { descriptionBlocks, joined, list, oneLine } from '../api/blocks.ts';
import { overviewBlocks, type OverviewGroup } from '../api/overview.ts';
import type { ReaderLinks } from '../api/reader.ts';
import { apiSchemaView } from '../api/schema.ts';
import { sampleValue } from '../api/values.ts';
import { cutNote, cutShort, MAX_NESTING, printed, type Cut } from '../limits.ts';
import { codeNode } from '../markdown/code.ts';
import { madeHeading, withCopy, type ExpandContext } from '../markdown/expand.ts';
import { el, inlineCode, paragraph, strong, text, type MdNode, type TypeField } from '../markdown/nodes.ts';
import { isSafeUrl } from '../markdown/snippet.ts';
import { typeTableNode } from '../markdown/type-table.ts';
import type {
  AsyncBindings,
  AsyncChannel,
  AsyncChannelMessage,
  AsyncExample,
  AsyncExternalDocs,
  AsyncModel,
  AsyncOperation,
  AsyncPayload,
  AsyncReply,
  AsyncSecurityScheme,
  AsyncServer,
} from './model.ts';

/*
 * What AsyncAPI pages show. An operation says first who does what, in the file's own terms:
 * "Account service **sends** to `user/{userId}/signedup`", with the file's title and the
 * operation's own action, never turned around for the reader. Then its channel, with its address
 * and parameters; the servers the channel is on, with their protocols, variables and security;
 * the operation's own security; each message, with its headers and payload in the JSON Schema view
 * (or, for a schema in another format such as Avro, its text), content type, correlation ID, and
 * examples or a generated sample; the reply; and the bindings, as JSON.
 *
 * On an operation's own page, its parts ("Channel", "Messages") are headings of the page, in the
 * table of contents and search. On a tag's page, each operation is one heading, and its parts are
 * titles in the HTML and the Markdown copy but stay out of the table of contents and search, so
 * each operation is one search result, as on OpenAPI's pages.
 *
 * Text from the file is shown as text: names, addresses and summaries as text nodes, descriptions
 * as untrusted Markdown, with any HTML shown as text and only safe links kept, and examples as code.
 */

/** How an operation is drawn. */
export interface OperationOptions {
  /**
   * The id its heading is made from, on a tag's page, where it is one heading among others. On
   * its own page, it has no heading of its own: the page's title is its.
   */
  anchor?: string;
  /** Show its summary as a paragraph, when it isn't its title or the page's lead. */
  summary: boolean;
  /** Show its description, when it isn't the page's lead. */
  description: boolean;
}

/** An operation's title: its `title`, else its `summary`, else its name in the file. */
export function operationTitle(operation: AsyncOperation): string {
  return oneLine(operation.title ?? '') || oneLine(operation.summary ?? '') || oneLine(operation.id) || 'Operation';
}

/** The blocks of an operation: on its own page, or under its heading on a tag's page. */
export function operationBlocks(model: AsyncModel, operation: AsyncOperation, options: OperationOptions, context: ExpandContext): MdNode[] {
  const own = options.anchor === undefined;
  const parts = new Parts(model, context, own);
  const blocks: MdNode[] = [];
  if (!own) {
    const heading = madeHeading(2, [text(operationTitle(operation))], context, options.anchor);
    heading.data = { ...heading.data, hProperties: { className: ['api-operation-title'] } };
    blocks.push(heading);
  }
  if (options.summary && operation.summary?.trim()) blocks.push(paragraph([text(oneLine(operation.summary))]));
  blocks.push(whoDoesWhat(model, operation));
  if (options.description) blocks.push(...descriptionBlocks(operation.description, context, model.file));
  blocks.push(...externalDocs(operation.externalDocs, context));

  const channel = operation.channel;
  if (channel) {
    blocks.push(parts.section('Channel'));
    blocks.push(...channelBlocks(channel, parts));
    if (channel.servers.length > 0) {
      blocks.push(parts.section(channel.servers.length === 1 ? 'Server' : 'Servers'));
      blocks.push(itemList(channel.servers.map((server) => serverItem(server, parts))));
    }
  }
  if (operation.security.length > 0) {
    blocks.push(parts.section('Security'));
    if (operation.security.length > 1) blocks.push(paragraph([text('Any one of these:')]));
    blocks.push(itemList(operation.security.map((scheme) => schemeItem(scheme, parts))));
  }
  if (operation.messages.length > 0) {
    blocks.push(parts.section(operation.messages.length === 1 ? 'Message' : 'Messages'));
    for (const message of operation.messages) blocks.push(...messageBlocks(message, parts));
  }
  if (operation.reply) blocks.push(parts.section('Reply'), ...replyBlocks(operation.reply, parts));
  if (operation.bindings) blocks.push(parts.section('Bindings'), ...bindingsBlocks(operation.bindings, undefined, parts));
  return blocks;
}

/** What drawing an operation's parts needs, and its titles at the right level. */
class Parts {
  readonly model: AsyncModel;
  readonly context: ExpandContext;
  /** On the operation's own page, its parts are headings of the page; on a tag's page, quiet titles. */
  readonly #own: boolean;

  constructor(model: AsyncModel, context: ExpandContext, own: boolean) {
    this.model = model;
    this.context = context;
    this.#own = own;
  }

  /** A part's title, such as "Channel". */
  section(words: string): MdNode {
    return this.#own ? madeHeading(2, [text(words)], this.context) : quietTitle(3, [text(words)]);
  }

  /** A title inside a part, such as a message's. */
  subsection(words: string): MdNode {
    return this.#own ? madeHeading(3, [text(words)], this.context) : quietTitle(4, [text(words)]);
  }

  /** Passes a warning on, once for the whole build. */
  warn(message: string): void {
    (this.context.apis?.warn ?? this.context.warn)(message);
  }
}

/**
 * A title inside an operation on a tag's page, such as "Messages": a heading in the HTML and in
 * the Markdown copy, but not one the table of contents or search sees.
 */
function quietTitle(depth: number, words: MdNode[]): MdNode {
  const copy: MdNode = { type: 'heading', depth, children: structuredClone(words), data: { quiet: true } };
  return withCopy(el(`h${depth}`, { className: ['api-title'] }, words), [copy]);
}

/**
 * A list whose items are set apart when any has more than one block, so in the HTML each block
 * keeps its own line rather than running on from the one before.
 */
function itemList(items: MdNode[][]): MdNode {
  if (!items.some((item) => item.length > 1)) return list(items);
  return { type: 'list', ordered: false, spread: true, children: items.map((children) => ({ type: 'listItem', spread: true, children })) };
}

/** A short bold label above a view or a block, such as "Payload". */
function groupLabel(words: string): MdNode {
  return { type: 'paragraph', children: [strong(words)], data: { hProperties: { className: ['api-group'] } } };
}

/** "Account service **sends** to `user/{userId}/signedup`.", in the file's own terms. */
function whoDoesWhat(model: AsyncModel, operation: AsyncOperation): MdNode {
  const sends = operation.action === 'send';
  const words: MdNode[] = [text(`${oneLine(model.info.title) || 'The application'} `), strong(sends ? 'sends' : 'receives')];
  const channel = operation.channel;
  if (!channel) words.push(text(' messages.'));
  else if (channel.address !== undefined) words.push(text(sends ? ' to ' : ' from '), inlineCode(channel.address), text('.'));
  else words.push(text(sends ? ' to the channel ' : ' from the channel '), inlineCode(channel.id), text(', whose address is known only when the messages are sent.'));
  return { type: 'paragraph', children: words, data: { hProperties: { className: ['api-endpoint'] } } };
}

function externalDocs(docs: AsyncExternalDocs | undefined, context: ExpandContext): MdNode[] {
  if (!docs || !isSafeUrl(docs.url)) return [];
  const words = oneLine(docs.description ?? '') || docs.url;
  return [{ type: 'paragraph', position: context.position, children: [text('See also: '), { type: 'link', url: docs.url, position: context.position, children: [text(words)] }, text('.')] }];
}

// ---- Channels and servers ----------------------------------------------------------------------

/** A channel's name and address in one line: "**userSignedUp**: `user/{userId}/signedup`". */
function channelLine(channel: AsyncChannel): MdNode[] {
  const name = oneLine(channel.title ?? '') || channel.id;
  return [strong(name), text(': '), ...(channel.address !== undefined ? [inlineCode(channel.address)] : [text('its address is known only when the messages are sent')])];
}

function channelBlocks(channel: AsyncChannel, parts: Parts): MdNode[] {
  const { model, context } = parts;
  const blocks: MdNode[] = [paragraph(channelLine(channel))];
  if (channel.summary?.trim()) blocks.push(paragraph([text(oneLine(channel.summary))]));
  blocks.push(...descriptionBlocks(channel.description, context, model.file));
  blocks.push(...externalDocs(channel.externalDocs, context));
  if (channel.parameters.length > 0) {
    blocks.push(groupLabel('Parameters'));
    const fields = channel.parameters.map((parameter) => {
      const field: TypeField = { name: parameter.name, type: 'string', required: true, deprecated: false };
      if (parameter.default !== undefined) field.default = parameter.default;
      const notes: MdNode[][] = [];
      if (parameter.enum) notes.push([text('Allowed values: '), ...joined(parameter.enum.map((value) => inlineCode(oneLine(value))), ', '), text('.')]);
      if (parameter.examples) notes.push([text(parameter.examples.length > 1 ? 'Examples: ' : 'Example: '), ...joined(parameter.examples.map((value) => inlineCode(oneLine(value))), ', '), text('.')]);
      if (parameter.location) notes.push([text('Taken from '), inlineCode(parameter.location), text(' in each message.')]);
      return { field, description: [...descriptionBlocks(parameter.description, context, model.file), ...notesParagraph(notes)] };
    });
    blocks.push(typeTableNode(fields, { nameLabel: 'Parameter', position: context.position }));
  }
  if (channel.bindings) blocks.push(...bindingsBlocks(channel.bindings, 'Channel bindings', parts));
  return blocks;
}

function notesParagraph(notes: MdNode[][]): MdNode[] {
  return notes.length === 0 ? [] : [paragraph(notes.flatMap((note, i) => (i === 0 ? note : [text(' '), ...note])))];
}

/** A server's address as written, with `{variables}` left in: its host and path. */
export function serverAddress(server: AsyncServer): string {
  return `${server.host}${server.pathname ?? ''}`;
}

/** A server's protocol and its version, such as `mqtt 5`. */
export function serverProtocol(server: AsyncServer): string {
  return server.protocolVersion === undefined ? server.protocol : `${server.protocol} ${server.protocolVersion}`;
}

/** A server in a list: its name, address and protocol, description, variables, security and bindings. */
function serverItem(server: AsyncServer, parts: Parts): MdNode[] {
  const { model, context } = parts;
  const words: MdNode[] = [strong(oneLine(server.title ?? '') || server.id), text(': '), inlineCode(serverAddress(server)), text(` (${oneLine(serverProtocol(server))})`)];
  const item: MdNode[] = [paragraph(words)];
  if (server.summary?.trim()) item.push(paragraph([text(oneLine(server.summary))]));
  item.push(...descriptionBlocks(server.description, context, model.file));
  item.push(...externalDocs(server.externalDocs, context));
  if (server.variables.length > 0) {
    item.push(
      itemList(
        server.variables.map((variable) => {
          const words: MdNode[] = [inlineCode(variable.name), text(': ')];
          const facts: MdNode[][] = [];
          if (variable.default !== undefined) facts.push([text('default '), inlineCode(variable.default)]);
          if (variable.enum) facts.push([text('one of '), ...joined(variable.enum.map((value) => inlineCode(value)), ', ')]);
          if (variable.examples) facts.push([text('for example '), ...joined(variable.examples.map((value) => inlineCode(value)), ' or ')]);
          if (facts.length === 0) facts.push([text('a value of your own')]);
          words.push(...facts.flatMap((fact, i) => (i === 0 ? fact : [text(', '), ...fact])), text('.'));
          return [paragraph(words), ...descriptionBlocks(variable.description, context, model.file)];
        }),
      ),
    );
  }
  if (server.security.length > 0) {
    item.push(paragraph([strong(server.security.length === 1 ? 'Security:' : 'Security, any one of:')]));
    item.push(itemList(server.security.map((scheme) => schemeItem(scheme, parts))));
  }
  if (server.bindings) item.push(...bindingsBlocks(server.bindings, 'Server bindings', parts));
  return item;
}

// ---- Security ------------------------------------------------------------------------------------

/** A security scheme in a list of those any one of which will do: what it is, its description and its OAuth flows. */
function schemeItem(scheme: AsyncSecurityScheme, parts: Parts): MdNode[] {
  const { model, context } = parts;
  const words: MdNode[] = [];
  if (scheme.name !== undefined) words.push(inlineCode(scheme.name), text(': '));
  words.push(...schemeWords(scheme));
  if (scheme.scopes.length > 0) words.push(text(` with the scope${scheme.scopes.length > 1 ? 's' : ''} `), ...joined(scheme.scopes.map((scope) => inlineCode(scope))));
  words.push(text('.'));
  const item: MdNode[] = [paragraph(words)];
  item.push(...descriptionBlocks(scheme.description, context, model.file));
  if (scheme.type === 'openIdConnect' && scheme.openIdConnectUrl) item.push(paragraph([text('Discovery: '), inlineCode(scheme.openIdConnectUrl), text('.')]));
  if (scheme.type === 'oauth2' && scheme.flows.length > 0) {
    const names = { implicit: 'Implicit', password: 'Password', clientCredentials: 'Client credentials', authorizationCode: 'Authorization code' };
    item.push(
      itemList(
        scheme.flows.map((flow) => {
          const words: MdNode[] = [text(`${names[flow.type]} flow`)];
          const urls: [string, string | undefined][] = [['authorize at', flow.authorizationUrl], ['token from', flow.tokenUrl], ['refresh at', flow.refreshUrl]];
          for (const [label, url] of urls) if (url) words.push(text(`, ${label} `), inlineCode(url));
          words.push(text('.'));
          const blocks: MdNode[] = [paragraph(words)];
          if (flow.scopes.length > 0) {
            blocks.push(list(flow.scopes.map((scope) => [paragraph([inlineCode(scope.name), ...(scope.description.trim() ? [text(`: ${oneLine(scope.description)}`)] : [])])])));
          }
          return blocks;
        }),
      ),
    );
  }
  return item;
}

/** A security scheme in words, such as "an API key in the `X-API-Key` header". */
function schemeWords(scheme: AsyncSecurityScheme): MdNode[] {
  switch (scheme.type) {
    case 'userPassword':
      return [text('a user name and password')];
    case 'apiKey':
      return [text(scheme.in === 'user' ? 'an API key as the user name' : scheme.in === 'password' ? 'an API key as the password' : 'an API key')];
    case 'X509':
      return [text('a client certificate (X.509)')];
    case 'symmetricEncryption':
      return [text('symmetric encryption')];
    case 'asymmetricEncryption':
      return [text('asymmetric encryption')];
    case 'httpApiKey': {
      if (scheme.parameter === undefined) return [text('an API key over HTTP')];
      const where = scheme.in === 'query' ? ' query parameter' : scheme.in === 'cookie' ? ' cookie' : ' header';
      return [text('an API key in the '), inlineCode(scheme.parameter), text(where)];
    }
    case 'http':
      if (scheme.scheme === 'bearer') {
        return [text(`a bearer token${scheme.bearerFormat ? ` (${oneLine(scheme.bearerFormat)})` : ''} in the `), inlineCode('Authorization'), text(' header')];
      }
      if (scheme.scheme === 'basic') return [text('a user name and password (HTTP Basic)')];
      return [text('HTTP '), inlineCode(scheme.scheme ?? ''), text(' authorization in the '), inlineCode('Authorization'), text(' header')];
    case 'oauth2':
      return [text('an OAuth 2.0 token')];
    case 'openIdConnect':
      return [text('an OpenID Connect token')];
    case 'plain':
      return [text('a user name and password (SASL PLAIN)')];
    case 'scramSha256':
      return [text('a user name and password (SASL SCRAM-SHA-256)')];
    case 'scramSha512':
      return [text('a user name and password (SASL SCRAM-SHA-512)')];
    case 'gssapi':
      return [text('Kerberos (SASL GSSAPI)')];
    default:
      return [text('the security scheme '), inlineCode(scheme.type)];
  }
}

// ---- Messages ------------------------------------------------------------------------------------

/** A message's title: its `title`, else its `name`, else its name in the channel. */
export function messageTitle(entry: AsyncChannelMessage): string {
  return oneLine(entry.message.title ?? '') || oneLine(entry.message.name ?? '') || entry.id;
}

function messageBlocks(entry: AsyncChannelMessage, parts: Parts): MdNode[] {
  const { model, context } = parts;
  const { message } = entry;
  const title = messageTitle(entry);
  const blocks: MdNode[] = [parts.subsection(title)];
  if (message.summary?.trim()) blocks.push(paragraph([text(oneLine(message.summary))]));
  blocks.push(...descriptionBlocks(message.description, context, model.file));
  blocks.push(...externalDocs(message.externalDocs, context));
  const facts: MdNode[][] = [];
  const name = message.name === undefined ? undefined : oneLine(message.name);
  if (name && name.toLowerCase() !== title.toLowerCase()) facts.push([text('Name: '), inlineCode(name), text('.')]);
  if (message.contentType) facts.push([text('Content type: '), inlineCode(oneLine(message.contentType)), text('.')]);
  if (message.correlationId) facts.push([text('Correlation ID: '), inlineCode(message.correlationId.location), text('.')]);
  blocks.push(...notesParagraph(facts));
  blocks.push(...descriptionBlocks(message.correlationId?.description, context, model.file));
  if (message.headers) blocks.push(groupLabel('Headers'), ...payloadBlocks(message.headers, parts));
  if (message.payload) blocks.push(groupLabel('Payload'), ...payloadBlocks(message.payload, parts));

  const examples = message.examples.filter((example) => example.hasHeaders || example.hasPayload);
  if (examples.length > 0) {
    blocks.push(groupLabel(examples.length > 1 ? 'Examples' : 'Example'));
    examples.forEach((example, i) => blocks.push(...exampleBlocks(example, examples.length > 1 ? `Example ${i + 1}` : 'Example', message.contentType, parts)));
  } else {
    // No example given: a sample made from the schemas, so a reader still sees a message's shape.
    const samples: [string, unknown][] = [];
    for (const [label, part] of [['Sample headers', message.headers], ['Sample payload', message.payload]] as const) {
      const value = part?.kind === 'schema' ? sampleValue(part.schema, model.files, 'response') : undefined;
      if (value !== undefined) samples.push([label, value]);
    }
    if (samples.length > 0) {
      blocks.push(groupLabel('Sample'));
      for (const [label, value] of samples) blocks.push(...valueBlocks(value, label, undefined, parts));
    }
  }
  if (message.bindings) blocks.push(...bindingsBlocks(message.bindings, 'Message bindings', parts));
  return blocks;
}

/** A schema format's usual name, for those AsyncAPI lists. */
function formatName(format: string): string | undefined {
  const base = format.split(';')[0]?.trim().toLowerCase() ?? '';
  if (base.includes('avro')) return 'Avro';
  if (base.includes('protobuf')) return 'Protocol Buffers';
  if (base.includes('raml')) return 'RAML';
  if (base.includes('openapi')) return 'OpenAPI';
  if (base.startsWith('application/schema')) return 'JSON Schema';
  return undefined;
}

/** Headers or a payload: the schema view, or a schema in another format as its text, with the format named. */
function payloadBlocks(payload: AsyncPayload, parts: Parts): MdNode[] {
  const { model, context } = parts;
  const blocks: MdNode[] = [];
  const format = payload.format;
  if (format !== undefined && !/^application\/vnd\.aai\.asyncapi\b/i.test(format)) {
    const name = formatName(format);
    blocks.push(paragraph([text('Schema format: '), inlineCode(oneLine(format)), text(name ? ` (${name}).` : '.')]));
  }
  if (payload.kind === 'schema') {
    blocks.push(apiSchemaView(payload.schema, model.files, context));
  } else {
    const cut: Cut = {};
    blocks.push(codeNode({ lang: payload.lang, code: cutShort(payload.text.replace(/\s+$/, ''), cut), lines: [] }, context.position));
    const note = cutNote(cut);
    if (note) blocks.push(paragraph([text(note)]));
  }
  return blocks;
}

function exampleBlocks(example: AsyncExample, fallback: string, contentType: string | undefined, parts: Parts): MdNode[] {
  const title = oneLine(example.name ?? '') || oneLine(example.summary ?? '') || fallback;
  const both = example.hasHeaders && example.hasPayload;
  const blocks: MdNode[] = [];
  if (example.name !== undefined && example.summary?.trim()) blocks.push(paragraph([text(oneLine(example.summary))]));
  if (example.hasHeaders) blocks.push(...valueBlocks(example.headers, both ? `${title}: headers` : title, undefined, parts));
  if (example.hasPayload) blocks.push(...valueBlocks(example.payload, both ? `${title}: payload` : title, contentType, parts));
  return blocks;
}

/**
 * A value from the file as a code block: JSON, or a string as it is written when the message's
 * content type isn't JSON, such as XML. Cut short, with a note, when it is too long or nested too
 * deeply.
 */
function valueBlocks(value: unknown, title: string | undefined, contentType: string | undefined, parts: Parts): MdNode[] {
  const { model, context } = parts;
  const raw = typeof value === 'string' && contentType !== undefined && !/json/i.test(contentType);
  const cut: Cut = {};
  const code = raw ? cutShort(value, cut) : printed(value, cut);
  const blocks: MdNode[] = [codeNode({ lang: raw ? textLanguage(contentType) : 'json', code, lines: [], ...(title === undefined ? {} : { title }) }, context.position)];
  if (cut.deep) parts.warn(`${model.file}: a value is nested more than ${MAX_NESTING} levels deep, so it is cut short there (shown at ${context.at}).`);
  const note = cutNote(cut);
  if (note) blocks.push(paragraph([text(note)]));
  return blocks;
}

/** The highlighting for a message written as text, by its content type. */
function textLanguage(contentType: string): string {
  const type = contentType.toLowerCase();
  if (/[/+]xml\b/.test(type)) return 'xml';
  if (/[/+]ya?ml\b/.test(type)) return 'yaml';
  if (/\/csv\b/.test(type)) return 'csv';
  return 'text';
}

function bindingsBlocks(bindings: AsyncBindings, title: string | undefined, parts: Parts): MdNode[] {
  return valueBlocks(bindings, title, undefined, parts);
}

// ---- The reply -----------------------------------------------------------------------------------

function replyBlocks(reply: AsyncReply, parts: Parts): MdNode[] {
  const { model, context } = parts;
  const blocks: MdNode[] = [];
  const channel = reply.channel;
  const name = channel && strong(oneLine(channel.title ?? '') || channel.id);
  if (reply.address) {
    blocks.push(paragraph([text('Replies go to the address in '), inlineCode(reply.address.location), ...(name ? [text(', on the channel '), name] : []), text('.')]));
    blocks.push(...descriptionBlocks(reply.address.description, context, model.file));
  } else if (channel && name) {
    const where = channel.address !== undefined ? [inlineCode(channel.address), text(', the channel '), name, text('.')] : [text('the channel '), name, text(', whose address is known only when the messages are sent.')];
    blocks.push(paragraph([text('Replies go to '), ...where]));
  }
  if (channel) {
    if (channel.summary?.trim()) blocks.push(paragraph([text(oneLine(channel.summary))]));
    blocks.push(...descriptionBlocks(channel.description, context, model.file));
  }
  for (const message of reply.messages) blocks.push(...messageBlocks(message, parts));
  return blocks;
}

// ---- The overview ----------------------------------------------------------------------------------

/** What the overview needs to know of each operation's page. */
export interface OverviewOperation {
  operation: AsyncOperation;
  slug: string;
  /** Its heading's id, on a tag's page. */
  anchor?: string;
}

/**
 * The folder's own page: the API's version, description, servers and channels, and a link to each
 * operation, in groups: by page on tag pages, else by each operation's first tag.
 */
export function overviewPageBlocks(
  model: AsyncModel,
  homes: OverviewOperation[],
  groups: OverviewGroup[],
  options: { lead: boolean },
  links: ReaderLinks,
  context: ExpandContext,
): MdNode[] {
  return overviewBlocks(
    {
      file: model.file,
      ...(model.info.version ? { version: model.info.version } : {}),
      format: `AsyncAPI ${model.asyncapi}`,
      ...(options.lead || model.info.description === undefined ? {} : { description: model.info.description }),
      servers: model.servers.map((server) => ({
        name: server.id,
        url: serverAddress(server),
        protocol: serverProtocol(server),
        ...(server.description ?? server.summary ? { description: server.description ?? server.summary } : {}),
        variables: server.variables.map((variable) => ({
          name: variable.name,
          default: variable.default ?? '',
          ...(variable.enum ? { enum: variable.enum } : {}),
          ...(variable.description === undefined ? {} : { description: variable.description }),
        })),
      })),
      sections: channelsSection(model, homes, links, context),
      pagesTitle: 'Operations',
      groups,
    },
    links,
    context,
  );
}

/** A "Channels" section: each channel's address, description, messages, and the operations on it. */
function channelsSection(model: AsyncModel, homes: OverviewOperation[], links: ReaderLinks, context: ExpandContext): MdNode[] {
  const shown = model.channels.filter((channel) => channel.messages.length > 0 || homes.some((home) => home.operation.channel === channel));
  if (shown.length === 0) return [];
  return [
    madeHeading(2, [text('Channels')], context),
    itemList(
      shown.map((channel) => {
        const item: MdNode[] = [paragraph(channelLine(channel))];
        if (channel.summary?.trim()) item.push(paragraph([text(oneLine(channel.summary))]));
        item.push(...descriptionBlocks(channel.description, context, model.file));
        const facts: MdNode[][] = [];
        if (channel.messages.length > 0) {
          facts.push([text(channel.messages.length > 1 ? 'Messages: ' : 'Message: '), ...joined(channel.messages.map((message) => inlineCode(messageTitle(message)))), text('.')]);
        }
        const users = homes.filter((home) => home.operation.channel === channel);
        if (users.length > 0) {
          const named = users.map(({ operation, slug, anchor }): MdNode[] => [
            { type: 'link', url: links.to(slug, anchor), position: context.position, children: [text(operationTitle(operation))] },
            text(operation.action === 'send' ? ' (sends)' : ' (receives)'),
          ]);
          facts.push([text(named.length > 1 ? 'Operations: ' : 'Operation: '), ...named.flatMap((words, i) => (i === 0 ? words : [text(i === named.length - 1 ? ' and ' : ', '), ...words])), text('.')]);
        }
        item.push(...notesParagraph(facts));
        return item;
      }),
    ),
  ];
}
