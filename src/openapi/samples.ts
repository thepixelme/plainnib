import { exampleValue, objectFields, schemaFacts, type Direction } from '../api/values.ts';
import { cutShort, type Cut } from '../limits.ts';
import { isObject } from '../schema/resolve.ts';
import { withoutControls } from '../util.ts';
import type { ApiMediaType, ApiModel, ApiOperation, ApiParameter, ApiServer } from './model.ts';

/*
 * Sample requests for an operation, in curl, JavaScript (fetch) and Python (requests). Each is
 * built from the operation's first server, its path parameters, its required query, header and
 * cookie parameters, the sign-in it needs as placeholders read from environment variables
 * (`$TOKEN`, `$API_KEY`, `$USERNAME` and `$PASSWORD`), and its body.
 *
 * Everything from the file is quoted for the language it lands in: shell words in single quotes,
 * JavaScript and Python strings escaped, header values kept to one line and URL parts
 * percent-encoded. Control characters are left out of shell words, so a pasted sample can't
 * send escape codes to a terminal.
 */

export interface CodeSamples {
  curl: string;
  javascript: string;
  python: string;
  /** Says that the samples were cut short, because the values they send are too long. */
  note?: string;
}

/** The address samples use when the file gives no full server address (none, or a relative one such as `/v1`). */
export const PLACEHOLDER_SERVER = 'https://api.example.com';
/** Where a webhook's samples send it: the reader's own server, which receives it. */
export const WEBHOOK_URL = 'https://example.com/webhook';
/** The file a sample uploads. */
const FILE_PATH = 'path/to/file';

/** Literal text, or the value of an environment variable. */
type Part = string | { env: string };

interface NamedValue {
  name: string;
  value: Part[];
}

type Body =
  | { kind: 'json'; value: unknown }
  | { kind: 'form'; fields: [string, string][] }
  | { kind: 'multipart'; fields: { name: string; value: string; file: boolean }[] }
  | { kind: 'text'; text: string }
  | { kind: 'file' };

/** A request, ready to be written out in each language. */
interface SampleRequest {
  method: string;
  /** With the query, its parts percent-encoded. */
  url: string;
  /** API keys sent in the query. */
  queryKeys: { name: string; env: string }[];
  headers: NamedValue[];
  cookies: NamedValue[];
  basic: boolean;
  clientCert: boolean;
  body?: Body;
}

/** Sample requests for an operation, each cut short when it is too long to show. */
export function samples(operation: ApiOperation, model: ApiModel): CodeSamples {
  const request = buildRequest(operation, model);
  const cut: Cut = {};
  const made: CodeSamples = { curl: cutShort(curl(request), cut), javascript: cutShort(javascript(request), cut), python: cutShort(python(request), cut) };
  return cut.long ? { ...made, note: 'Cut short: the values this sample sends are too long to show in full.' } : made;
}

// ---- The request ---------------------------------------------------------------------------------

const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;

function buildRequest(operation: ApiOperation, model: ApiModel): SampleRequest {
  const files = model.files;
  const { parameters } = operation;
  const valueOf = (parameter: ApiParameter): unknown => exampleValue(parameter.examples, parameter.schema, files) ?? parameter.name;

  let url: string;
  if (operation.isWebhook) {
    url = WEBHOOK_URL;
  } else {
    const path = operation.path.replace(/\{([^{}]*)\}/g, (_, name: string) => {
      const parameter = parameters.path.find((candidate) => candidate.name === name);
      return parameter ? pathValue(parameter, valueOf(parameter)) : encode(name);
    });
    url = serverAddress(operation.servers[0]) + path;
  }
  const query = parameters.query
    .filter((parameter) => parameter.required)
    .map((parameter) => queryValue(parameter, valueOf(parameter)))
    .filter((part) => part !== '')
    .join('&');
  if (query) url += (url.includes('?') ? '&' : '?') + query;

  const request: SampleRequest = { method: operation.method, url, queryKeys: [], headers: [], cookies: [], basic: false, clientCert: false };
  addSignIn(request, operation, model);
  for (const parameter of parameters.header) {
    if (parameter.required && HEADER_NAME.test(parameter.name)) request.headers.push({ name: parameter.name, value: [oneLine(simpleValue(parameter, valueOf(parameter)))] });
  }
  for (const parameter of parameters.cookie) {
    if (parameter.required && HEADER_NAME.test(parameter.name)) request.cookies.push({ name: parameter.name, value: [encode(simpleValue(parameter, valueOf(parameter)))] });
  }

  const content = operation.requestBody?.content ?? [];
  const media = content.find((candidate) => candidate.kind === 'json') ?? content[0];
  if (media) {
    // A webhook's body is sent by the API, so its read-only fields are in it.
    request.body = buildBody(media, model, operation.isWebhook ? 'response' : 'request');
    if (request.body.kind === 'json' || request.body.kind === 'text' || request.body.kind === 'file') {
      request.headers.push({ name: 'Content-Type', value: [oneLine(media.type)] });
    }
  }
  return request;
}

/** The first server's address, with its variables' defaults filled in, or a placeholder when it isn't a full address. */
function serverAddress(server: ApiServer | undefined): string {
  let url = server ? server.url.replace(/\{([^{}]*)\}/g, (whole, name: string) => server.variables.find((variable) => variable.name === name)?.default ?? whole) : '';
  if (url.startsWith('//')) url = `https:${url}`;
  else if (!/^[a-z][a-z\d+.-]*:\/\//i.test(url)) url = PLACEHOLDER_SERVER + (url === '' || url.startsWith('/') ? '' : '/') + url;
  // The look-behind keeps this quick on a long run of slashes that isn't at the end.
  return url.replace(/(?<!\/)\/+$/, '');
}

/** Adds the sign-in of the operation's first way to sign in, as placeholders. */
function addSignIn(request: SampleRequest, operation: ApiOperation, model: ApiModel): void {
  const requirement = operation.security[0];
  if (!requirement) return;
  const schemes = requirement.schemes.flatMap(({ name }) => model.securitySchemes.filter((scheme) => scheme.name === name));
  const keys = schemes.filter((scheme) => scheme.type === 'apiKey').length;
  const usedEnv = new Set<string>();
  const authorization = (value: Part[]) => {
    if (!request.headers.some((header) => header.name.toLowerCase() === 'authorization')) request.headers.push({ name: 'Authorization', value });
  };
  for (const scheme of schemes) {
    switch (scheme.type) {
      case 'http':
        if (scheme.scheme === 'basic') request.basic = true;
        else if (scheme.scheme === '' || scheme.scheme === 'bearer' || !HEADER_NAME.test(scheme.scheme)) authorization(['Bearer ', { env: 'TOKEN' }]);
        else authorization([`${scheme.scheme.charAt(0).toUpperCase()}${scheme.scheme.slice(1)} `, { env: 'TOKEN' }]);
        break;
      case 'oauth2':
      case 'openIdConnect':
        authorization(['Bearer ', { env: 'TOKEN' }]);
        break;
      case 'mutualTLS':
        request.clientCert = true;
        break;
      case 'apiKey': {
        let env = keys === 1 ? 'API_KEY' : scheme.name.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '').toUpperCase() || 'API_KEY';
        if (/^\d/.test(env)) env = `KEY_${env}`;
        for (let n = 2; usedEnv.has(env); n++) env = `${env.replace(/_\d+$/, '')}_${n}`;
        usedEnv.add(env);
        if (scheme.in === 'query') request.queryKeys.push({ name: scheme.parameter, env });
        else if (!HEADER_NAME.test(scheme.parameter)) break;
        else if (scheme.in === 'header') request.headers.push({ name: scheme.parameter, value: [{ env }] });
        else request.cookies.push({ name: scheme.parameter, value: [{ env }] });
        break;
      }
    }
  }
}

function buildBody(media: ApiMediaType, model: ApiModel, direction: Direction): Body {
  const files = model.files;
  const value = exampleValue(media.examples, media.schema, files, direction);
  switch (media.kind) {
    case 'json':
      return { kind: 'json', value: value ?? {} };
    case 'form': {
      const fields: [string, string][] = [];
      if (isObject(value)) {
        for (const [name, inner] of Object.entries(value)) {
          for (const item of Array.isArray(inner) ? inner : [inner]) fields.push([name, scalar(item)]);
        }
      }
      return { kind: 'form', fields };
    }
    case 'multipart': {
      const given = isObject(value) ? value : {};
      const fields: { name: string; value: string; file: boolean }[] = [];
      const schemaFields = objectFields(media.schema, files).map((field) => ({ field, facts: schemaFacts(field.schema, files) }));
      if (schemaFields.length > 0) {
        for (const { field, facts } of schemaFields) {
          if (direction === 'request' ? facts.readOnly : facts.writeOnly) continue;
          if (facts.file) fields.push({ name: field.name, value: '', file: true });
          else if (Object.hasOwn(given, field.name)) {
            const inner = given[field.name];
            for (const item of Array.isArray(inner) ? inner : [inner]) fields.push({ name: field.name, value: scalar(item), file: false });
          }
        }
      } else {
        for (const [name, inner] of Object.entries(given)) fields.push({ name, value: scalar(inner), file: false });
      }
      return { kind: 'multipart', fields };
    }
    default:
      return typeof value === 'string' && value !== '' && !schemaFacts(media.schema, files).file ? { kind: 'text', text: value } : { kind: 'file' };
  }
}

// ---- Parameter values ----------------------------------------------------------------------------

/** A path parameter's value, written in its style and percent-encoded. */
function pathValue(parameter: ApiParameter, value: unknown): string {
  if (parameter.mediaType) return encode(JSON.stringify(value));
  const name = encode(parameter.name);
  const { explode } = parameter;
  const pairs = isObject(value) ? Object.entries(value).map(([key, inner]) => [encode(key), encode(scalar(inner))] as const) : undefined;
  const items = Array.isArray(value) ? value.map((item) => encode(scalar(item))) : undefined;
  if (parameter.style === 'matrix') {
    if (items) return explode ? items.map((item) => `;${name}=${item}`).join('') : `;${name}=${items.join(',')}`;
    if (pairs) return explode ? pairs.map(([key, inner]) => `;${key}=${inner}`).join('') : `;${name}=${pairs.flat().join(',')}`;
    return `;${name}=${encode(scalar(value))}`;
  }
  const prefix = parameter.style === 'label' ? '.' : '';
  const separator = parameter.style === 'label' && explode ? '.' : ',';
  if (items) return prefix + items.join(separator);
  if (pairs) return prefix + (explode ? pairs.map(([key, inner]) => `${key}=${inner}`).join(separator) : pairs.flat().join(','));
  return prefix + encode(scalar(value));
}

/**
 * A query parameter as `name=value` pairs, in its style (`form`, `spaceDelimited`, `pipeDelimited`
 * or `deepObject`, exploded or not) and percent-encoded. The "Try it" panel's `queryParts`, in
 * `assets/try-it.js`, writes them the same way, and a test holds the two to it.
 */
function queryValue(parameter: ApiParameter, value: unknown): string {
  const name = encode(parameter.name);
  const valueOf = (inner: unknown) => encodeValue(scalar(inner), parameter.allowReserved);
  if (parameter.mediaType) return `${name}=${encodeValue(JSON.stringify(value) ?? '', parameter.allowReserved)}`;
  const separator = parameter.style === 'spaceDelimited' ? '%20' : parameter.style === 'pipeDelimited' ? '%7C' : ',';
  if (Array.isArray(value)) {
    if (value.length === 0) return '';
    if (parameter.explode) return value.map((item) => `${name}=${valueOf(item)}`).join('&');
    return `${name}=${value.map(valueOf).join(separator)}`;
  }
  if (isObject(value)) {
    if (parameter.style === 'deepObject') return deepParts(name, value, valueOf).join('&');
    const pairs = Object.entries(value).map(([key, inner]) => [encode(key), valueOf(inner)]);
    if (parameter.explode) return pairs.map(([key, inner]) => `${key}=${inner}`).join('&');
    return `${name}=${pairs.flat().join(separator)}`;
  }
  return `${name}=${valueOf(value)}`;
}

/** An object as `name[key]=value` parts, objects inside it as `name[key][inner]=value`, and a list as one part per item. */
function deepParts(prefix: string, value: Record<string, unknown>, valueOf: (inner: unknown) => string, parts: string[] = []): string[] {
  for (const [key, inner] of Object.entries(value)) {
    const name = `${prefix}%5B${encode(key)}%5D`;
    if (isObject(inner)) deepParts(name, inner, valueOf, parts);
    else if (Array.isArray(inner)) for (const item of inner) parts.push(`${name}=${valueOf(item)}`);
    else parts.push(`${name}=${valueOf(inner)}`);
  }
  return parts;
}

/** A header or cookie value, in the `simple` style. */
function simpleValue(parameter: ApiParameter, value: unknown): string {
  if (parameter.mediaType) return JSON.stringify(value);
  if (Array.isArray(value)) return value.map(scalar).join(',');
  if (isObject(value)) return Object.entries(value).map(([key, inner]) => `${key}${parameter.explode ? '=' : ','}${scalar(inner)}`).join(',');
  return scalar(value);
}

/** A value as text: strings as they are, lists and objects as JSON. */
function scalar(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

function encode(text: string): string {
  return encodeURIComponent(text.toWellFormed());
}

/** A query value, percent-encoded. `allowReserved` leaves the reserved characters that can't break the query (`:/?[]@$,;`) as they are. */
function encodeValue(text: string, allowReserved: boolean): string {
  const encoded = encode(text);
  return allowReserved ? encoded.replace(/%(3A|2F|3F|5B|5D|40|24|2C|3B)/gi, (ch) => decodeURIComponent(ch)) : encoded;
}

function oneLine(text: string): string {
  return text.replace(/[\r\n]+/g, ' ');
}

// ---- curl ----------------------------------------------------------------------------------------

function curl(request: SampleRequest): string {
  const first = ['curl'];
  if (request.method === 'HEAD') first.push('--head');
  else if (request.method !== 'GET') first.push('-X', request.method);
  // Brackets and braces left in an address (an IPv6 host, a server variable with no default) aren't curl's patterns.
  if (/[[\]{}]/.test(request.url)) first.push('--globoff');
  first.push(shellQuote(request.url));
  const lines = [first.join(' ')];
  for (const key of request.queryKeys) lines.push(`--url-query ${shellWord([`${key.name}=`, { env: key.env }])}`);
  for (const header of request.headers) lines.push(`-H ${shellWord([`${header.name}: `, ...header.value])}`);
  if (request.cookies.length > 0) lines.push(`--cookie ${shellWord(cookieParts(request.cookies))}`);
  if (request.basic) lines.push('-u "$USERNAME:$PASSWORD"');
  if (request.clientCert) lines.push('--cert client.crt --key client.key');
  const body = request.body;
  switch (body?.kind) {
    case 'json':
      lines.push(`-d ${shellQuote(JSON.stringify(body.value, null, 2))}`);
      break;
    case 'form':
      for (const [name, value] of body.fields) lines.push(`--data-urlencode ${shellQuote(`${encode(name)}=${value}`)}`);
      break;
    case 'multipart':
      // --form-string sends text as it is: with -F, a value starting with @ or < would read a file.
      for (const field of body.fields) {
        lines.push(field.file ? `-F ${shellQuote(`${formName(field.name)}=@${FILE_PATH}`)}` : `--form-string ${shellQuote(`${formName(field.name)}=${field.value}`)}`);
      }
      break;
    case 'text':
      lines.push(`--data-raw ${shellQuote(body.text)}`);
      break;
    case 'file':
      lines.push(`--data-binary @${FILE_PATH}`);
      break;
  }
  return lines.join(' \\\n  ');
}

/** A multipart field's name for curl, which reads `;`, `=` and `@` in it as instructions. */
function formName(name: string): string {
  return name.toWellFormed().replace(/[^\w.[\]-]/g, (ch) => encodeURIComponent(ch));
}

/** Text as one shell word in single quotes, without control characters. */
function shellQuote(text: string): string {
  return `'${withoutControls(text).replaceAll("'", `'\\''`)}'`;
}

/** Text and environment variables as one shell word: in double quotes when the text allows it, else in pieces. */
function shellWord(parts: Part[]): string {
  if (parts.every((part) => typeof part === 'string')) return shellQuote(parts.join(''));
  const literal = parts.filter((part) => typeof part === 'string').join('');
  if (!/[$`"\\!\n]/.test(literal)) {
    return `"${parts.map((part) => (typeof part === 'string' ? withoutControls(part) : `$${part.env}`)).join('')}"`;
  }
  return parts.map((part) => (typeof part !== 'string' ? `"$${part.env}"` : part === '' ? '' : shellQuote(part))).join('');
}

function cookieParts(cookies: NamedValue[]): Part[] {
  return cookies.flatMap((cookie, i) => [`${i > 0 ? '; ' : ''}${cookie.name}=`, ...cookie.value]);
}

// ---- JavaScript ----------------------------------------------------------------------------------

function javascript(request: SampleRequest): string {
  const lines = ['// Uses fetch, built into Node.js 18 and later.'];
  const body = request.body;
  const readsFile = body?.kind === 'file' || (body?.kind === 'multipart' && body.fields.some((field) => field.file));
  if (readsFile) lines.push("import { readFile } from 'node:fs/promises';");
  lines.push('');
  if (request.clientCert) lines.push("// The API asks for a client certificate (mutual TLS), which fetch doesn't send by itself.", '');
  let target = jsString(request.url);
  if (request.queryKeys.length > 0) {
    lines.push(`const url = new URL(${target});`);
    for (const key of request.queryKeys) lines.push(`url.searchParams.set(${jsString(key.name)}, process.env.${key.env});`);
    lines.push('');
    target = 'url';
  }
  if (body?.kind === 'multipart') {
    lines.push('const form = new FormData();');
    for (const field of body.fields) {
      lines.push(
        field.file
          ? `form.append(${jsString(field.name)}, new Blob([await readFile(${jsString(FILE_PATH)})]), 'file');`
          : `form.append(${jsString(field.name)}, ${jsString(field.value)});`,
      );
    }
    lines.push('');
  }

  const init: string[] = [];
  if (request.method !== 'GET') init.push(`method: ${jsString(request.method)},`);
  const headers: [string, string][] = request.headers.map((header) => [header.name, jsParts(header.value)]);
  if (request.basic) headers.unshift(['Authorization', "'Basic ' + btoa(process.env.USERNAME + ':' + process.env.PASSWORD)"]);
  if (request.cookies.length > 0) headers.push(['Cookie', jsParts(cookieParts(request.cookies))]);
  if (headers.length > 0) init.push(`headers: {\n${headers.map(([name, value]) => `  ${jsKey(name)}: ${value},`).join('\n')}\n},`);
  switch (body?.kind) {
    case 'json':
      init.push(`body: JSON.stringify(${jsLiteral(body.value, '')}),`);
      break;
    case 'form': {
      const names = body.fields.map(([name]) => name);
      const fields =
        new Set(names).size === names.length
          ? jsLiteral(Object.fromEntries(body.fields), '')
          : `[\n${body.fields.map(([name, value]) => `  [${jsString(name)}, ${jsString(value)}],`).join('\n')}\n]`;
      init.push(`body: new URLSearchParams(${fields}),`);
      break;
    }
    case 'multipart':
      init.push('body: form,');
      break;
    case 'text':
      init.push(`body: ${jsString(body.text)},`);
      break;
    case 'file':
      init.push(`body: await readFile(${jsString(FILE_PATH)}),`);
      break;
  }
  if (init.length === 0) lines.push(`const response = await fetch(${target});`);
  else lines.push(`const response = await fetch(${target}, {`, ...init.map((line) => `  ${line.replaceAll('\n', '\n  ')}`), '});');
  lines.push('console.log(response.status, await response.text());');
  return lines.join('\n');
}

function jsParts(parts: Part[]): string {
  const pieces = joinText(parts).map((part) => (typeof part === 'string' ? jsString(part) : `process.env.${part.env}`));
  return pieces.length > 0 ? pieces.join(' + ') : "''";
}

/** The parts with neighbouring text joined and empty text left out. */
function joinText(parts: Part[]): Part[] {
  const joined: Part[] = [];
  for (const part of parts) {
    const last = joined.at(-1);
    if (typeof part === 'string' && typeof last === 'string') joined[joined.length - 1] = last + part;
    else if (part !== '') joined.push(part);
  }
  return joined;
}

function jsKey(key: string): string {
  if (key === '__proto__') return "['__proto__']";
  return /^[A-Za-z_$][\w$]*$/.test(key) ? key : jsString(key);
}

/** A JSON value as a JavaScript literal, indented by two spaces a level. */
function jsLiteral(value: unknown, indent: string): string {
  const inner = `${indent}  `;
  if (Array.isArray(value)) {
    if (value.length === 0) return '[]';
    return `[\n${value.map((item) => `${inner}${jsLiteral(item, inner)},`).join('\n')}\n${indent}]`;
  }
  if (isObject(value)) {
    const entries = Object.entries(value);
    if (entries.length === 0) return '{}';
    return `{\n${entries.map(([key, item]) => `${inner}${jsKey(key)}: ${jsLiteral(item, inner)},`).join('\n')}\n${indent}}`;
  }
  if (typeof value === 'string') return jsString(value);
  if (typeof value === 'number' || typeof value === 'boolean') return JSON.stringify(value);
  return 'null';
}

function jsString(text: string): string {
  return quoted(text, "'");
}

// ---- Python --------------------------------------------------------------------------------------

const PYTHON_METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']);

function python(request: SampleRequest): string {
  const usesEnv =
    request.basic || request.queryKeys.length > 0 || [...request.headers, ...request.cookies].some((header) => header.value.some((part) => typeof part !== 'string'));
  const lines = ['# Uses the requests package: pip install requests'];
  if (usesEnv) lines.push('import os', '');
  lines.push('import requests', '');

  const known = PYTHON_METHODS.has(request.method);
  const args: string[] = known ? [] : [pyString(request.method)];
  args.push(pyString(request.url));
  if (request.queryKeys.length > 0) args.push(`params=${pyDict(request.queryKeys.map((key) => [key.name, pyEnv(key.env)]))}`);
  if (request.headers.length > 0) args.push(`headers=${pyDict(request.headers.map((header) => [header.name, pyParts(header.value)]))}`);
  if (request.cookies.length > 0) args.push(`cookies=${pyDict(request.cookies.map((cookie) => [cookie.name, pyParts(cookie.value)]))}`);
  if (request.basic) args.push(`auth=(${pyEnv('USERNAME')}, ${pyEnv('PASSWORD')})`);
  if (request.clientCert) args.push('cert=("client.crt", "client.key")');
  const body = request.body;
  switch (body?.kind) {
    case 'json':
      args.push(`json=${pyLiteral(body.value, '')}`);
      break;
    case 'form':
      args.push(`data=${pyLiteral(grouped(body.fields), '')}`);
      break;
    case 'multipart': {
      const text = body.fields.filter((field) => !field.file).map((field): [string, string] => [field.name, field.value]);
      const uploads = body.fields.filter((field) => field.file);
      if (text.length > 0) args.push(`data=${pyLiteral(grouped(text), '')}`);
      if (uploads.length > 0) args.push(`files=${pyDict(uploads.map((field) => [field.name, `open(${pyString(FILE_PATH)}, "rb")`]))}`);
      break;
    }
    case 'text':
      args.push(`data=${pyString(body.text)}`);
      break;
    case 'file':
      args.push(`data=open(${pyString(FILE_PATH)}, "rb")`);
      break;
  }
  const call = known ? `requests.${request.method.toLowerCase()}` : 'requests.request';
  if (args.length === 1) lines.push(`response = ${call}(${args[0]})`);
  else lines.push(`response = ${call}(`, ...args.map((arg) => `    ${arg.replaceAll('\n', '\n    ')},`), ')');
  lines.push('print(response.status_code, response.text)');
  return lines.join('\n');
}

/** Fields as an object, with a list for a name that comes more than once. */
function grouped(fields: [string, string][]): Record<string, string | string[]> {
  const out = new Map<string, string | string[]>();
  for (const [name, value] of fields) {
    const earlier = out.get(name);
    out.set(name, earlier === undefined ? value : [...(Array.isArray(earlier) ? earlier : [earlier]), value]);
  }
  return Object.fromEntries(out);
}

/** A dict whose values are already Python code. */
function pyDict(entries: [string, string][]): string {
  return `{\n${entries.map(([key, value]) => `    ${pyString(key)}: ${value},`).join('\n')}\n}`;
}

function pyParts(parts: Part[]): string {
  const pieces = joinText(parts).map((part) => (typeof part === 'string' ? pyString(part) : pyEnv(part.env)));
  return pieces.length > 0 ? pieces.join(' + ') : '""';
}

function pyEnv(name: string): string {
  return `os.environ[${pyString(name)}]`;
}

/** A JSON value as a Python literal, indented by four spaces a level. */
function pyLiteral(value: unknown, indent: string): string {
  const inner = `${indent}    `;
  if (Array.isArray(value)) {
    if (value.length === 0) return '[]';
    return `[\n${value.map((item) => `${inner}${pyLiteral(item, inner)},`).join('\n')}\n${indent}]`;
  }
  if (isObject(value)) {
    const entries = Object.entries(value);
    if (entries.length === 0) return '{}';
    return `{\n${entries.map(([key, item]) => `${inner}${pyString(key)}: ${pyLiteral(item, inner)},`).join('\n')}\n${indent}}`;
  }
  if (typeof value === 'string') return pyString(value);
  if (typeof value === 'number') return JSON.stringify(value);
  if (value === true) return 'True';
  if (value === false) return 'False';
  return 'None';
}

function pyString(text: string): string {
  return quoted(text, '"');
}

// ---- Strings for both languages ------------------------------------------------------------------

const ESCAPES: Record<string, string> = { '\n': '\\n', '\r': '\\r', '\t': '\\t' };

/**
 * A string literal that JavaScript and Python both read the same way: backslashes and the quote
 * mark escaped, and control characters, line and paragraph separators and lone surrogates
 * written as `\uXXXX`.
 */
function quoted(text: string, mark: "'" | '"'): string {
  const escaped = text.replace(
    /[\\'"\u0000-\u001f\u007f-\u009f\u2028\u2029]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g,
    (ch) => {
      if (ch === '\\' || ch === mark) return `\\${ch}`;
      if (ch === '"' || ch === "'") return ch;
      return ESCAPES[ch] ?? `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`;
    },
  );
  return `${mark}${escaped}${mark}`;
}
