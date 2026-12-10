import type { Page } from '../content/load.ts';
import { codeNode, tabSet } from '../markdown/code.ts';
import { fileMarkdown, madeHeading, placeholder, withCopy, type ExpandContext } from '../markdown/expand.ts';
import { el, inlineCode, mdText, paragraph, strong, text, type MdNode, type Props, type TypeField } from '../markdown/nodes.ts';
import { isSafeUrl, markdownBlocks } from '../markdown/snippet.ts';
import { typeTableNode } from '../markdown/type-table.ts';
import { cutNote, cutShort, MAX_NESTING, plain, printed, type Cut } from '../limits.ts';
import { isObject } from '../schema/resolve.ts';
import { schemaTypeLabel, schemaView, type SchemaContext } from '../schema/view.ts';
import { icons } from '../theme/icons.ts';
import { createSlugger, encodePath } from '../util.ts';
import type {
  ApiExample,
  ApiExternalDocs,
  ApiHeader,
  ApiMediaType,
  ApiModel,
  ApiOperation,
  ApiParameter,
  ApiSchema,
  ApiSecurityRequirement,
  ApiSecurityScheme,
  ParameterLocation,
} from './model.ts';
import { PARAMETER_LOCATIONS } from './model.ts';
import { findOperation, operationAnchorText, type ApiPage, type ApiPagePlan } from './pages.ts';
import { samples } from './samples.ts';
import { tryItData, tryItJson } from './try-it.ts';
import { flatSchema, type Direction } from './values.ts';

/*
 * What API pages show: each operation as a heading with its method and path, description,
 * sign-in, parameters, request body, responses, sample requests and the "Try it" panel's place;
 * a tag's page of operations; the API folder's own page; and `<APIOperation>`, which shows one
 * operation in any `.mdx` page.
 *
 * Everything becomes blocks of the page's Markdown tree before the page is read for its headings
 * (see `src/markdown/expand.ts`). So each operation's heading gets its anchor, a place in the table
 * of contents and a search section of its own, and the Markdown copy holds the same content as
 * headings, tables and lists, with the curl sample. The titles inside an operation ("Parameters",
 * "Responses") are headings in the HTML and in the copy, but stay out of the table of contents and
 * search, so each operation is one search result.
 *
 * Text from the file is shown as text: names, paths and summaries as text nodes, descriptions as
 * Markdown with any HTML shown as text and only safe links kept, examples and samples as code.
 * The panel's data is JSON with every `<` escaped. Borrowed from Fumadocs: what an operation's
 * view shows. Ours: the Markdown form, and the panel's place being filled by a separate script.
 */

/** Code tabs of every sample request share this group, so the reader's language holds across the site. */
export const SAMPLE_GROUP = 'api-sample';

/** What drawing one operation needs. */
export interface OperationOptions {
  model: ApiModel;
  operation: ApiOperation;
  /** The depth of its heading: 2 on API pages. The titles inside it are one and two deeper. */
  depth: number;
  /** What its heading's id is made from: the anchor `planPages` chose, or `operationAnchorText`. */
  idText: string;
  /** Show the "Try it" panel (never for a webhook). */
  tryIt: boolean;
}

/** The heading of an operation and everything under it. */
export function operationBlocks(options: OperationOptions, context: ExpandContext): MdNode[] {
  const { model, operation, depth } = options;
  const title = operation.summary?.replace(/\s+/g, ' ').trim() || operation.key;
  const heading = madeHeading(depth, [text(title)], context, options.idText);
  heading.data = { ...heading.data, hProperties: { className: ['api-operation-title'] } };
  const blocks: MdNode[] = [heading, endpoint(operation)];
  if (operation.deprecated) blocks.push(deprecatedNotice(operation.isWebhook ? 'webhook' : 'operation'));
  if (operation.description?.trim()) blocks.push(...fileMarkdown(operation.description, context, model.file));
  if (operation.externalDocs) blocks.push(...externalDocs(operation.externalDocs, context));
  // A webhook is sent by the API, so the file's own sign-in (for requests to the API) isn't its.
  if (!operation.isWebhook || hasOwn(operation, 'security')) blocks.push(signIn(operation.security, model, 'Sign-in'));
  blocks.push(...parameters(operation, model, depth, context));
  blocks.push(...requestBody(operation, model, depth, context));
  blocks.push(...responses(operation, model, depth, context));
  const base = createSlugger()(options.idText);
  const code = samples(operation, model);
  const curlId = context.claimId(`${base}.curl`);
  blocks.push(sectionTitle(depth + 1, [text('Sample request')]));
  const set = tabSet(
    [
      { label: 'curl', node: codeNode({ lang: 'bash', code: code.curl, lines: [] }, context.position), id: curlId },
      { label: 'JavaScript', node: codeNode({ lang: 'js', code: code.javascript, lines: [] }, context.position) },
      { label: 'Python', node: codeNode({ lang: 'python', code: code.python, lines: [] }, context.position) },
    ],
    SAMPLE_GROUP,
    context.position,
  );
  // The Markdown copy keeps the curl sample only: it runs anywhere, and agents read one form.
  blocks.push(withCopy(el('div', { className: ['api-samples'] }, [set]), [{ type: 'code', lang: 'bash', value: code.curl }]));
  if (code.note) blocks.push(paragraph([text(code.note)]));
  if (options.tryIt && !operation.isWebhook) {
    const data = tryItData(operation, model);
    if (data) {
      // Hidden until the panel's script fills it; text inside <script> is written as it is, and the JSON escapes every `<`.
      const script = el('script', { type: 'application/json', className: ['try-it-data'] }, [text(tryItJson(data))]);
      const panel = el('section', { className: ['try-it'], hidden: true, ariaLabel: 'Try it', dataCurl: curlId }, [script]);
      panel.data = { ...panel.data, tryIt: true };
      blocks.push(withCopy(panel, []));
    }
  }
  return blocks;
}

// ---- Parts of an operation ---------------------------------------------------------------------

/**
 * A title inside an operation, such as "Parameters": a heading in the HTML and in the Markdown
 * copy, but not one the table of contents or search sees.
 */
function sectionTitle(depth: number, words: MdNode[], copyWords?: MdNode[]): MdNode {
  const level = Math.min(depth, 6);
  const copy: MdNode = { type: 'heading', depth: level, children: copyWords ?? structuredClone(words), data: { quiet: true } };
  return withCopy(el(`h${level}`, { className: ['api-title'] }, words), [copy]);
}

/** A short bold label above a table or a list, such as "Query parameters". */
function groupLabel(words: string): MdNode {
  return { type: 'paragraph', children: [strong(words)], data: { hProperties: { className: ['api-group'] } } };
}

/** The method, in words as well as colour, and the path with its parameters marked. */
function endpoint(operation: ApiOperation): MdNode {
  const method = operation.method;
  const parts: MdNode[] = [];
  if (operation.isWebhook) parts.push(el('span', { className: ['api-webhook'] }, [text('Webhook')]), text(' '));
  parts.push(
    el('span', { className: ['api-method', `api-method-${method.toLowerCase().replace(/[^a-z]/g, '')}`] }, [text(method)]),
    text(' '),
    el('code', { className: ['api-path'] }, pathParts(operation.path, operation.isWebhook)),
  );
  const copy = paragraph([...(operation.isWebhook ? [text('Webhook: ')] : []), inlineCode(`${method} ${operation.path}`)]);
  return withCopy(el('p', { className: ['api-endpoint'] }, parts), [copy]);
}

function pathParts(path: string, webhook: boolean): MdNode[] {
  if (webhook) return [text(path)];
  return path
    .split(/(\{[^{}]*\})/)
    .filter((part) => part !== '')
    .map((part) => (/^\{.*\}$/.test(part) ? el('span', { className: ['api-path-param'] }, [text(part)]) : text(part)));
}

function deprecatedNotice(what: 'operation' | 'webhook'): MdNode {
  const words = `This ${what} is deprecated: it may be removed in a later version of the API.`;
  const notice = el('div', { className: ['callout', 'callout-warn', 'api-deprecated'], role: 'note' }, [
    { type: 'html', value: `<span class="callout-icon">${icons.warn}</span>` },
    el('div', { className: ['callout-content'] }, [el('p', { className: ['callout-title'] }, [text('Deprecated')]), paragraph([text(words)])]),
  ]);
  return withCopy(notice, [{ type: 'blockquote', children: [paragraph([strong('Deprecated')]), paragraph([text(words)])] }]);
}

function externalDocs(docs: ApiExternalDocs, context: ExpandContext): MdNode[] {
  if (!isSafeUrl(docs.url)) return [];
  const words = docs.description?.replace(/\s+/g, ' ').trim() || docs.url;
  return [{ type: 'paragraph', position: context.position, children: [text('See also: '), { type: 'link', url: docs.url, position: context.position, children: [text(words)] }, text('.')] }];
}

/** Whether the operation, as written, has `key` itself, rather than taking it from the file. */
function hasOwn(operation: ApiOperation, key: string): boolean {
  let value: unknown = operation.source.document;
  for (const part of operation.pointer.split('/').slice(1)) {
    if (!isObject(value)) return false;
    value = value[part.replaceAll('~1', '/').replaceAll('~0', '~')];
  }
  return isObject(value) && Object.hasOwn(value, key);
}

/** How an operation signs in, as one paragraph: "Sign-in: a bearer token …, or an API key in …". */
function signIn(security: ApiSecurityRequirement[], model: ApiModel, label: string): MdNode {
  const ways = security.filter((requirement) => requirement.schemes.length > 0);
  const optional = ways.length < security.length;
  const words: MdNode[] = [strong(`${label}:`), text(' ')];
  if (ways.length === 0) {
    words.push(text('none needed.'));
  } else {
    if (optional) words.push(text('optional. To sign in, use '));
    ways.forEach((requirement, i) => {
      if (i > 0) words.push(text(i === ways.length - 1 ? ', or ' : ', '));
      requirement.schemes.forEach((scheme, j) => {
        if (j > 0) words.push(text(' and '));
        words.push(...schemeWords(scheme.name, scheme.scopes, model));
      });
    });
    words.push(text('.'));
  }
  return { type: 'paragraph', children: words, data: { hProperties: { className: ['api-sign-in'] } } };
}

function schemeWords(name: string, scopes: string[], model: ApiModel): MdNode[] {
  const scheme = model.securitySchemes.find((candidate) => candidate.name === name);
  const scoped = scopes.length > 0 ? [text(` with the scope${scopes.length > 1 ? 's' : ''} `), ...joined(scopes.map((scope) => inlineCode(scope)))] : [];
  return [...(scheme ? describeScheme(scheme) : [text('the sign-in '), inlineCode(name)]), ...scoped];
}

/** A sign-in scheme in words, such as "an API key in the `X-API-Key` header". */
function describeScheme(scheme: ApiSecurityScheme): MdNode[] {
  switch (scheme.type) {
    case 'http':
      if (scheme.scheme === 'bearer') {
        return [text(`a bearer token${scheme.bearerFormat ? ` (${oneLine(scheme.bearerFormat)})` : ''} in the `), inlineCode('Authorization'), text(' header')];
      }
      if (scheme.scheme === 'basic') return [text('a user name and password (HTTP Basic)')];
      return [text('HTTP '), inlineCode(scheme.scheme), text(' sign-in in the '), inlineCode('Authorization'), text(' header')];
    case 'apiKey': {
      const where = scheme.in === 'header' ? ' header' : scheme.in === 'query' ? ' query parameter' : ' cookie';
      return [text('an API key in the '), inlineCode(scheme.parameter), text(where)];
    }
    case 'oauth2':
      return [text('an OAuth 2.0 token')];
    case 'openIdConnect':
      return [text('an OpenID Connect token')];
    case 'mutualTLS':
      return [text('a client certificate (mutual TLS)')];
  }
}

/** `a`, `b` and `c`, as inline nodes. */
function joined(nodes: MdNode[], last = ' and '): MdNode[] {
  return nodes.flatMap((node, i) => (i === 0 ? [node] : [text(i === nodes.length - 1 ? last : ', '), node]));
}

const LOCATION_LABELS: Record<ParameterLocation, string> = {
  path: 'Path parameters',
  query: 'Query parameters',
  header: 'Headers',
  cookie: 'Cookies',
};

function parameters(operation: ApiOperation, model: ApiModel, depth: number, context: ExpandContext): MdNode[] {
  const groups = PARAMETER_LOCATIONS.filter((location) => operation.parameters[location].length > 0);
  if (groups.length === 0) return [];
  const blocks = [sectionTitle(depth + 1, [text('Parameters')])];
  for (const location of groups) {
    blocks.push(groupLabel(LOCATION_LABELS[location]));
    const fields = operation.parameters[location].map((parameter) => parameterField(parameter, model, context));
    blocks.push(typeTableNode(fields, { nameLabel: 'Name', position: context.position }));
  }
  return blocks;
}

function parameterField(parameter: ApiParameter, model: ApiModel, context: ExpandContext): { field: TypeField; description: MdNode[] } {
  const { field, notes, flat } = fieldFacts(parameter.name, parameter.schema, parameter.examples, model, context);
  field.required = parameter.required;
  field.deprecated = parameter.deprecated;
  if (parameter.mediaType) notes.push([text('Sent as '), inlineCode(parameter.mediaType), text('.')]);
  if (parameter.styleNoted) {
    notes.push([text('Style: '), inlineCode(parameter.style), text(parameter.explode ? ', exploded.' : ', not exploded.')]);
  }
  if (parameter.allowEmptyValue) notes.push([text('May be sent empty.')]);
  const description = parameter.description?.trim() ? fileMarkdown(parameter.description, context, model.file) : [];
  return { field, description: [...description, ...notesParagraph(notes), ...objectView(parameter.schema, flat, model, context)] };
}

function headerField(header: ApiHeader, model: ApiModel, context: ExpandContext): { field: TypeField; description: MdNode[] } {
  const { field, notes } = fieldFacts(header.name, header.schema, header.examples, model, context);
  field.required = header.required;
  field.deprecated = header.deprecated;
  const description = header.description?.trim() ? fileMarkdown(header.description, context, model.file) : [];
  return { field, description: [...description, ...notesParagraph(notes)] };
}

/** What a parameter or header's schema says, for a row of a type table: its type, default, format, allowed values and examples. */
function fieldFacts(name: string, schema: ApiSchema | undefined, examples: ApiExample[], model: ApiModel, context: ExpandContext) {
  const flat = flatSchema(schema, model.files);
  const field: TypeField = { name, type: schema ? schemaTypeLabel(schema.schema, schemaContext(schema, model, context)) : 'any', required: false, deprecated: false };
  const notes: MdNode[][] = [];
  const value = flat?.value;
  if (value && value.default !== undefined) field.default = shown(value.default);
  if (value && typeof value.format === 'string') notes.push([text('Format: '), inlineCode(oneLine(value.format)), text('.')]);
  let allowed = value && Array.isArray(value.enum) ? value.enum : undefined;
  let each = false;
  if (!allowed && value && value.items !== undefined && flat) {
    const items = flatSchema({ schema: value.items, source: flat.source }, model.files)?.value;
    if (items && Array.isArray(items.enum)) {
      allowed = items.enum;
      each = true;
    }
  }
  if (allowed && allowed.length > 0) {
    notes.push([text(each ? 'Each item one of: ' : 'Allowed values: '), ...joined(allowed.map((item) => inlineCode(shown(item))), ', '), text('.')]);
  }
  const given = examples.filter((example) => example.value !== undefined).map((example) => example.value);
  if (given.length === 0 && value) {
    if (Array.isArray(value.examples)) given.push(...value.examples);
    else if (value.example !== undefined) given.push(value.example);
  }
  if (given.length > 0) {
    notes.push([text(given.length > 1 ? 'Examples: ' : 'Example: '), ...joined(given.slice(0, 5).map((item) => inlineCode(shown(item))), ', '), text('.')]);
  }
  return { field, notes, flat };
}

function notesParagraph(notes: MdNode[][]): MdNode[] {
  return notes.length === 0 ? [] : [paragraph(notes.flatMap((note, i) => (i === 0 ? note : [text(' '), ...note])))];
}

/** An object's fields, for a parameter sent as an object (such as `deepObject`), under its row. */
function objectView(schema: ApiSchema | undefined, flat: { value: Record<string, unknown> } | undefined, model: ApiModel, context: ExpandContext): MdNode[] {
  if (!schema || !flat || !isObject(flat.value.properties)) return [];
  return [schemaView(schema.schema, schemaContext(schema, model, context), { label: '', pointer: namedPointer(schema), direction: 'request' })];
}

function requestBody(operation: ApiOperation, model: ApiModel, depth: number, context: ExpandContext): MdNode[] {
  const body = operation.requestBody;
  if (!body) return [];
  const words: MdNode[] = [text('Request body')];
  if (body.required) words.push(text(' '), el('span', { className: ['type-tag', 'type-tag-required'] }, [text('required')]));
  const blocks = [sectionTitle(depth + 1, words, [text(body.required ? 'Request body (required)' : 'Request body')])];
  if (body.description?.trim()) blocks.push(...fileMarkdown(body.description, context, model.file));
  // A webhook's body is sent by the API, so it is read as an answer is.
  blocks.push(...mediaBlocks(body.content, model, operation.isWebhook ? 'response' : 'request', context));
  return blocks;
}

/** Common statuses in words, after the number. */
const STATUS_TEXT: Record<string, string> = {
  '100': 'Continue', '101': 'Switching Protocols', '200': 'OK', '201': 'Created', '202': 'Accepted', '203': 'Non-Authoritative Information',
  '204': 'No Content', '205': 'Reset Content', '206': 'Partial Content', '207': 'Multi-Status', '301': 'Moved Permanently', '302': 'Found',
  '303': 'See Other', '304': 'Not Modified', '307': 'Temporary Redirect', '308': 'Permanent Redirect', '400': 'Bad Request',
  '401': 'Unauthorized', '402': 'Payment Required', '403': 'Forbidden', '404': 'Not Found', '405': 'Method Not Allowed',
  '406': 'Not Acceptable', '408': 'Request Timeout', '409': 'Conflict', '410': 'Gone', '411': 'Length Required',
  '412': 'Precondition Failed', '413': 'Content Too Large', '414': 'URI Too Long', '415': 'Unsupported Media Type',
  '416': 'Range Not Satisfiable', '422': 'Unprocessable Content', '423': 'Locked', '425': 'Too Early', '428': 'Precondition Required',
  '429': 'Too Many Requests', '431': 'Request Header Fields Too Large', '451': 'Unavailable For Legal Reasons',
  '500': 'Internal Server Error', '501': 'Not Implemented', '502': 'Bad Gateway', '503': 'Service Unavailable', '504': 'Gateway Timeout',
  '1XX': 'Information', '2XX': 'Success', '3XX': 'Redirection', '4XX': 'Client error', '5XX': 'Server error', DEFAULT: 'any other status',
};

function responses(operation: ApiOperation, model: ApiModel, depth: number, context: ExpandContext): MdNode[] {
  if (operation.responses.length === 0) return [];
  const blocks = [sectionTitle(depth + 1, [text('Responses')])];
  for (const response of operation.responses) {
    const status = response.status;
    const kind = /^[1-5]/.test(status) ? `${status[0]}xx` : 'default';
    const words = STATUS_TEXT[status.toUpperCase()];
    blocks.push(
      sectionTitle(
        depth + 2,
        [el('span', { className: ['api-status', `api-status-${kind}`] }, [text(status)]), ...(words ? [text(` ${words}`)] : [])],
        [text(kind === 'default' ? `${status} (${words})` : words ? `${status} ${words}` : status)],
      ),
    );
    if (response.description?.trim()) blocks.push(...fileMarkdown(response.description, context, model.file));
    if (response.headers.length > 0) {
      blocks.push(groupLabel('Headers'));
      blocks.push(typeTableNode(response.headers.map((header) => headerField(header, model, context)), { nameLabel: 'Header', position: context.position }));
    }
    blocks.push(...mediaBlocks(response.content, model, 'response', context));
  }
  return blocks;
}

/** A body's media types: one shown under its name, several as tabs. */
function mediaBlocks(content: ApiMediaType[], model: ApiModel, direction: Direction, context: ExpandContext): MdNode[] {
  const parts = content.map((media) => ({ label: media.type, blocks: mediaContent(media, model, direction, context) }));
  const [only] = parts;
  if (!only) return [];
  if (parts.length === 1) {
    const label: MdNode = { type: 'paragraph', children: [text('Content type: '), inlineCode(only.label)], data: { hProperties: { className: ['api-media'] } } };
    return [label, ...only.blocks];
  }
  const props: Props = {};
  return [
    {
      type: 'mdxJsxFlowElement',
      name: 'Tabs',
      position: context.position,
      data: { props, copyProps: { ...props } },
      children: parts.map((part) => ({
        type: 'mdxJsxFlowElement',
        name: 'Tab',
        position: context.position,
        data: { props: { value: part.label }, copyProps: { value: part.label } },
        children: part.blocks.length > 0 ? part.blocks : [placeholder('No schema or example.', context)],
      })),
    },
  ];
}

function mediaContent(media: ApiMediaType, model: ApiModel, direction: Direction, context: ExpandContext): MdNode[] {
  const blocks: MdNode[] = [];
  if (media.schema) {
    blocks.push(schemaView(media.schema.schema, schemaContext(media.schema, model, context), { pointer: namedPointer(media.schema), direction }));
  }
  blocks.push(...exampleBlocks(media, model, context));
  return blocks;
}

/** Each example, cut short with a note when it is nested too deeply or too long. */
function exampleBlocks(media: ApiMediaType, model: ApiModel, context: ExpandContext): MdNode[] {
  const { examples } = media;
  return examples.flatMap((example, i) => {
    const title = oneLine(example.summary ?? '') || example.name || (examples.length > 1 ? `Example ${i + 1}` : 'Example');
    const blocks: MdNode[] = [];
    if (example.value !== undefined) {
      const raw = typeof example.value === 'string' && media.kind !== 'json';
      const cut: Cut = {};
      const code = raw ? cutShort(example.value as string, cut) : printed(example.value, cut);
      blocks.push(codeNode({ lang: raw ? textLanguage(media.type) : 'json', code, lines: [], title }, context.position));
      if (cut.deep) {
        (context.apis?.warn ?? context.warn)(`${model.file}: an example is nested more than ${MAX_NESTING} levels deep, so it is cut short there (shown at ${context.at}).`);
      }
      const note = cutNote(cut);
      if (note) blocks.push(paragraph([text(note)]));
    } else if (example.externalValue && isSafeUrl(example.externalValue)) {
      blocks.push(paragraph([text(`${title}: `), { type: 'link', url: example.externalValue, position: context.position, children: [text(example.externalValue)] }]));
    }
    if (example.description?.trim()) blocks.push(...fileMarkdown(example.description, context, model.file));
    return blocks;
  });
}

/** The highlighting for an example written as text. */
function textLanguage(mediaType: string): string {
  const type = mediaType.toLowerCase();
  if (/[/+]xml\b/.test(type)) return 'xml';
  if (/[/+]ya?ml\b/.test(type)) return 'yaml';
  if (/\/html\b/.test(type)) return 'html';
  if (/\/csv\b/.test(type)) return 'csv';
  return 'text';
}

/**
 * A schema's pointer when it names the schema, such as `/components/schemas/Order`, so the view
 * calls it by that name and links back to it. A pointer such as `…/content/application~1json/schema`
 * names nothing, and the view names the schema from its `$ref` instead.
 */
function namedPointer(schema: ApiSchema): string | undefined {
  return schema.pointer && /^\/(?:components\/schemas|\$defs|definitions)\/[^/]+$/.test(schema.pointer) ? schema.pointer : undefined;
}

function schemaContext(schema: ApiSchema, model: ApiModel, context: ExpandContext): SchemaContext {
  return { source: schema.source, files: model.files, warn: context.apis?.warn ?? context.warn, shownAt: context.at, position: context.position };
}

/** A value from the file in one line: text as it is, anything else as JSON, cut short when long. */
function shown(value: unknown): string {
  const words = typeof value === 'string' ? value : (JSON.stringify(plain(value)) ?? 'null');
  const line = oneLine(words);
  return line.length > 200 ? `${line.slice(0, 199)}…` : line;
}

const oneLine = (value: string) => value.replace(/\s+/g, ' ').trim();

// ---- Pages ---------------------------------------------------------------------------------------

/**
 * Text that can be a page's lead under its title, and its description in `llms.txt`: one plain
 * paragraph with no links, code, emphasis or HTML. Anything richer is shown in the page instead.
 */
export function plainLine(markdown: string | undefined): string | undefined {
  if (!markdown?.trim() || /[<>&\\`*_[\]|]/.test(markdown)) return undefined;
  const blocks = markdownBlocks(markdown);
  const [only] = blocks;
  if (blocks.length !== 1 || only?.type !== 'paragraph') return undefined;
  if (!(only.children ?? []).every((child) => child.type === 'text' || child.type === 'break')) return undefined;
  return mdText(only) || undefined;
}

/** A tag's page, or an operation's page: its description, unless it is the lead, then each operation. */
export function apiPageBlocks(model: ApiModel, page: ApiPage, options: { lead: boolean; tryIt: boolean }, context: ExpandContext): MdNode[] {
  const blocks: MdNode[] = [];
  if (page.description?.trim() && !options.lead) blocks.push(...fileMarkdown(page.description, context, model.file));
  if (page.tag?.externalDocs && page.description !== undefined) blocks.push(...externalDocs(page.tag.externalDocs, context));
  for (const placed of page.operations) {
    blocks.push(...operationBlocks({ model, operation: placed.operation, depth: 2, idText: placed.anchor, tryIt: options.tryIt }, context));
  }
  return blocks;
}

/**
 * The API folder's own page: the API's title (the page's), version, description, servers and
 * sign-in methods, and a link to every operation, grouped by page.
 */
export function apiIndexBlocks(
  model: ApiModel,
  plan: ApiPagePlan,
  pageOf: (page: ApiPage) => Page,
  options: { lead: boolean; per: 'tag' | 'operation' },
  context: ExpandContext,
): MdNode[] {
  const { info } = model;
  const blocks: MdNode[] = [paragraph([text('Version '), inlineCode(oneLine(info.version)), text(` · OpenAPI ${oneLine(model.openapi)}`)])];
  if (info.summary?.trim() && !options.lead) blocks.push(paragraph([text(oneLine(info.summary))]));
  if (info.description?.trim()) blocks.push(...fileMarkdown(info.description, context, model.file));
  const about: MdNode[][] = [];
  const link = (url: string, words: string): MdNode => (isSafeUrl(url) ? { type: 'link', url, position: context.position, children: [text(words)] } : text(words));
  if (info.termsOfService) about.push([text('Terms of service: '), link(info.termsOfService, info.termsOfService), text('.')]);
  if (info.contact && (info.contact.name || info.contact.url || info.contact.email)) {
    const who: MdNode[] = [];
    if (info.contact.name) who.push(text(oneLine(info.contact.name)));
    if (info.contact.url) who.push(...(who.length > 0 ? [text(', ')] : []), link(info.contact.url, info.contact.url));
    if (info.contact.email) who.push(...(who.length > 0 ? [text(', ')] : []), inlineCode(oneLine(info.contact.email)));
    about.push([text('Contact: '), ...who, text('.')]);
  }
  if (info.license) about.push([text('License: '), info.license.url ? link(info.license.url, oneLine(info.license.name)) : text(oneLine(info.license.name)), text('.')]);
  if (about.length > 0) blocks.push(paragraph(about.flatMap((part, i) => (i === 0 ? part : [text(' '), ...part]))));
  if (info.externalDocs) blocks.push(...externalDocs(info.externalDocs, context));

  if (model.servers.length > 0) {
    blocks.push(madeHeading(2, [text('Servers')], context));
    blocks.push(list(model.servers.map((server) => {
      const item: MdNode[] = [paragraph([inlineCode(server.url)])];
      if (server.description?.trim()) item.push(...fileMarkdown(server.description, context, model.file));
      if (server.variables.length > 0) {
        item.push(list(server.variables.map((variable) => {
          const words: MdNode[] = [inlineCode(variable.name), text(': '), text('default '), inlineCode(variable.default)];
          if (variable.enum && variable.enum.length > 0) words.push(text(', one of '), ...joined(variable.enum.map((value) => inlineCode(value)), ', '));
          words.push(text('.'));
          return [paragraph(words), ...(variable.description?.trim() ? fileMarkdown(variable.description, context, model.file) : [])];
        })));
      }
      return item;
    })));
  }

  if (model.securitySchemes.length > 0) {
    blocks.push(madeHeading(2, [text('Sign-in')], context));
    if (model.security.length > 0) blocks.push(signIn(model.security, model, 'Unless an operation says otherwise'));
    blocks.push(list(model.securitySchemes.map((scheme) => schemeItem(scheme, model, context))));
  }

  blocks.push(madeHeading(2, [text('Operations')], context));
  const href = (page: ApiPage, anchor?: string) => encodePath(`/${pageOf(page).file}`) + (anchor ? `#${encodeURIComponent(anchor)}` : '');
  const item = (page: ApiPage, placed: ApiPage['operations'][number]): MdNode[] => {
    const { operation } = placed;
    const words: MdNode[] = [
      { type: 'link', url: href(page, placed.anchor), position: context.position, children: [text(oneLine(operation.summary ?? '') || operation.key)] },
      text(' '),
      inlineCode(`${operation.method} ${operation.path}`),
    ];
    const marks = [operation.isWebhook ? 'webhook' : '', operation.deprecated ? 'deprecated' : ''].filter(Boolean);
    if (marks.length > 0) words.push(text(` (${marks.join(', ')})`));
    return [paragraph(words)];
  };
  if (options.per === 'tag') {
    for (const page of plan.pages) {
      blocks.push(madeHeading(3, [{ type: 'link', url: href(page), position: context.position, children: [text(page.title)] }], context));
      blocks.push(list(page.operations.map((placed) => item(page, placed))));
    }
  } else {
    // One page per operation: grouped by each operation's first tag, in the file's order.
    const groups = new Map<string, MdNode[][]>();
    for (const page of plan.pages) {
      const name = page.tag?.name ?? 'Other';
      groups.set(name, [...(groups.get(name) ?? []), ...page.operations.map((placed) => item(page, placed))]);
    }
    for (const [name, items] of groups) {
      blocks.push(madeHeading(3, [text(name)], context));
      blocks.push(list(items));
    }
  }
  return blocks;
}

function schemeItem(scheme: ApiSecurityScheme, model: ApiModel, context: ExpandContext): MdNode[] {
  const item: MdNode[] = [paragraph([inlineCode(scheme.name), text(': '), ...describeScheme(scheme), text('.')])];
  if (scheme.description?.trim()) item.push(...fileMarkdown(scheme.description, context, model.file));
  if (scheme.type === 'openIdConnect') item.push(paragraph([text('Discovery: '), inlineCode(scheme.url), text('.')]));
  if (scheme.type === 'oauth2' && scheme.flows.length > 0) {
    const names = { implicit: 'Implicit', password: 'Password', clientCredentials: 'Client credentials', authorizationCode: 'Authorization code' };
    item.push(list(scheme.flows.map((flow) => {
      const words: MdNode[] = [text(`${names[flow.type]} flow`)];
      const urls: [string, string | undefined][] = [['authorize at', flow.authorizationUrl], ['token from', flow.tokenUrl], ['refresh at', flow.refreshUrl]];
      for (const [label, url] of urls) if (url) words.push(text(`, ${label} `), inlineCode(url));
      words.push(text('.'));
      const blocks: MdNode[] = [paragraph(words)];
      if (flow.scopes.length > 0) {
        blocks.push(list(flow.scopes.map((scope) => [paragraph([inlineCode(scope.name), ...(scope.description.trim() ? [text(`: ${oneLine(scope.description)}`)] : [])])])));
      }
      return blocks;
    })));
  }
  return item;
}

function list(items: MdNode[][]): MdNode {
  return { type: 'list', ordered: false, spread: false, children: items.map((children) => ({ type: 'listItem', spread: false, children })) };
}

// ---- <APIOperation> ------------------------------------------------------------------------------

/**
 * `<APIOperation file="api/openapi.yaml" operation="GET /orders/{id}" />`: one operation, named by
 * its operationId or its method and path, in any `.mdx` page. `file` is read from the content
 * folder, like the `openapi` setting's, so the same value works in every page.
 */
export function expandApiOperation(props: Props, context: ExpandContext): MdNode[] {
  const file = String(props.file);
  const name = String(props.operation);
  const depth = props.depth ?? 2;
  if (depth !== 2 && depth !== 3) context.fail(`"depth" on <APIOperation> must be 2 or 3, not ${depth}.`);
  if (!context.apis) {
    context.warn(`${context.at}: <APIOperation file="${file}"> can't be shown here, because there is no content folder.`);
    return [placeholder(`Couldn't read ${file}.`, context)];
  }
  let model: ApiModel;
  try {
    model = context.apis.model(file);
  } catch (error) {
    context.warn(`${context.at}: <APIOperation> can't be shown. ${(error as Error).message}`);
    return [placeholder(`Couldn't read ${file}.`, context)];
  }
  const operation = findOperation(model, name);
  if (!operation) {
    context.warn(
      `${context.at}: <APIOperation operation="${name}"> isn't an operation in ${model.file}. ` +
        'Name it by its operationId, or by its method and path, such as GET /orders/{id}.',
    );
    return [placeholder(`There is no operation ${name} in ${model.file}.`, context)];
  }
  const tryIt = typeof props.tryIt === 'boolean' ? props.tryIt : context.apis.tryIt(file);
  return operationBlocks({ model, operation, depth, idText: operationAnchorText(operation), tryIt }, context);
}
