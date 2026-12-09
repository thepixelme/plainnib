import type { DataFile, DataFiles } from '../schema/files.ts';
import { isObject, resolveRef, type SchemaSource } from '../schema/resolve.ts';
import type {
  ApiExample,
  ApiExternalDocs,
  ApiHeader,
  ApiInfo,
  ApiMediaType,
  ApiModel,
  ApiOAuth2Flow,
  ApiOperation,
  ApiParameter,
  ApiRequestBody,
  ApiResponse,
  ApiSchema,
  ApiSecurityRequirement,
  ApiSecurityScheme,
  ApiServer,
  ApiTag,
  MediaKind,
  ParameterLocation,
} from './model.ts';
import { PARAMETER_LOCATIONS } from './model.ts';

/*
 * Reads an OpenAPI 3.0 or 3.1 file, in JSON or YAML, from the content folder into the model in
 * `model.ts`. `$ref`s to parameters, request bodies, responses, headers, examples, security
 * schemes and path items are followed, in the same file or another one inside the content folder.
 * `$ref`s inside schemas are left for the JSON Schema view, which follows them itself.
 */

type Obj = Record<string, unknown>;

/** Where something is written: its file, and its JSON pointer there. */
interface Here {
  source: SchemaSource;
  pointer: string;
}

interface Found extends Here {
  value: Obj;
}

const METHODS = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'] as const;
const MAX_HOPS = 32;
/** Headers that OpenAPI says to ignore when they are written as parameters: other fields describe them. */
const IGNORED_HEADERS = /^(?:accept|content-type|authorization)$/i;
const FLOWS = ['implicit', 'password', 'clientCredentials', 'authorizationCode'] as const;

/**
 * Reads an OpenAPI file. `file` is relative to the content folder, and must stay inside it.
 * Throws an error naming the file when it can't be read or isn't OpenAPI 3.0 or 3.1. Broken
 * `$ref`s and security schemes that don't exist are passed to `warn`, as `file:line: …`.
 */
export function loadOpenApi(file: string, files: DataFiles, warn: (message: string) => void): ApiModel {
  const located = files.locate(file, 'plainnib.json');
  if ('problem' in located) throw new Error(`The OpenAPI file "${file}" ${located.problem}.`);
  let data: DataFile;
  try {
    data = files.read(located.file);
  } catch (error) {
    const message = (error as Error).message;
    const prefix = `points to ${located.file}, which `;
    const problem = message.startsWith(prefix) ? message.slice(prefix.length) : `can't be read: ${message}`;
    throw new Error(`The OpenAPI file ${located.file} ${problem}.`);
  }
  const { openapi, version } = checkVersion(located.file, data.data);
  return new Reader(located.file, files, warn).read(data.data as Obj, openapi, version);
}

function checkVersion(file: string, doc: unknown): { openapi: string; version: '3.0' | '3.1' } {
  if (!isObject(doc)) {
    throw new Error(`The OpenAPI file ${file} isn't an OpenAPI document: it should be an object that starts with "openapi": "3.1.0".`);
  }
  if (doc.swagger !== undefined) {
    throw new Error(
      `The OpenAPI file ${file} is Swagger ${String(doc.swagger)} (OpenAPI 2.0). plainnib reads OpenAPI 3.0 and 3.1: convert the file to OpenAPI 3 first.`,
    );
  }
  const openapi = typeof doc.openapi === 'string' || typeof doc.openapi === 'number' ? String(doc.openapi) : '';
  if (openapi === '') throw new Error(`The OpenAPI file ${file} doesn't say its version: it needs "openapi": "3.1.0" or "3.0.3" at the top.`);
  const match = /^3\.([01])(?:\.\d+)?(?:-[\w.]+)?$/.exec(openapi);
  if (!match) throw new Error(`The OpenAPI file ${file} is OpenAPI ${openapi}. plainnib reads OpenAPI 3.0 and 3.1.`);
  return { openapi, version: match[1] === '0' ? '3.0' : '3.1' };
}

class Reader {
  readonly #file: string;
  readonly #files: DataFiles;
  readonly #warn: (message: string) => void;
  readonly #warned = new Set<string>();
  /** Every name in `components.securitySchemes`, even those that couldn't be read. */
  readonly #schemeNames = new Set<string>();

  constructor(file: string, files: DataFiles, warn: (message: string) => void) {
    this.#file = file;
    this.#files = files;
    this.#warn = warn;
  }

  read(doc: Obj, openapi: string, version: '3.0' | '3.1'): ApiModel {
    const source: SchemaSource = { file: this.#file, document: doc };
    const root: Here = { source, pointer: '' };
    const components = isObject(doc.components) ? doc.components : {};
    const securitySchemes: ApiSecurityScheme[] = [];
    if (isObject(components.securitySchemes)) {
      for (const [name, raw] of Object.entries(components.securitySchemes)) {
        this.#schemeNames.add(name);
        const found = this.#deref(raw, child(root, 'components', 'securitySchemes', name));
        const scheme = found && readScheme(name, found.value);
        if (scheme) securitySchemes.push(scheme);
      }
    }
    const servers = readServers(doc.servers) ?? [];
    const security = Array.isArray(doc.security) ? this.#requirements(doc.security, "the file's own security") : [];

    const operations: ApiOperation[] = [];
    const common = { servers, security };
    if (isObject(doc.paths)) {
      for (const [path, item] of Object.entries(doc.paths)) {
        operations.push(...this.#pathItem(path, item, child(root, 'paths', path), false, common));
      }
    }
    if (version === '3.1' && isObject(doc.webhooks)) {
      for (const [name, item] of Object.entries(doc.webhooks)) {
        operations.push(...this.#pathItem(name, item, child(root, 'webhooks', name), true, common));
      }
    }

    const byId = new Map<string, ApiOperation>();
    for (const operation of operations) {
      if (operation.operationId === undefined) continue;
      const earlier = byId.get(operation.operationId);
      if (earlier) {
        this.#warn(`${this.#file}: the operationId "${operation.operationId}" is used by both ${earlier.key} and ${operation.key}. Each operation should have its own.`);
      } else {
        byId.set(operation.operationId, operation);
      }
    }

    return {
      file: this.#file,
      openapi,
      version,
      info: readInfo(doc),
      servers,
      securitySchemes,
      security,
      tags: readTags(doc.tags, operations),
      operations,
      source,
      files: this.#files,
    };
  }

  /** The operations of a path item (or of a webhook). */
  #pathItem(path: string, raw: unknown, here: Here, isWebhook: boolean, common: { servers: ApiServer[]; security: ApiSecurityRequirement[] }): ApiOperation[] {
    const found = this.#deref(raw, here);
    if (!found) return [];
    const item = found.value;
    const shared = listAt(item.parameters, found, 'parameters');
    const servers = readServers(item.servers) ?? common.servers;
    const operations: ApiOperation[] = [];
    for (const method of METHODS) {
      const operation = item[method];
      if (!isObject(operation)) continue;
      const at = child(found, method);
      const key = `${method.toUpperCase()} ${path}`;

      const parameters = new Map<string, ApiParameter>();
      for (const entry of [...shared, ...listAt(operation.parameters, at, 'parameters')]) {
        const parameter = this.#parameter(entry.raw, entry.here, key);
        // The operation's own parameter takes the place of the path's one of the same name and place.
        if (parameter) parameters.set(`${parameter.in}:${parameter.in === 'header' ? parameter.name.toLowerCase() : parameter.name}`, parameter);
      }
      const grouped = { path: [] as ApiParameter[], query: [] as ApiParameter[], header: [] as ApiParameter[], cookie: [] as ApiParameter[] };
      for (const parameter of parameters.values()) grouped[parameter.in].push(parameter);

      const responses: ApiResponse[] = [];
      if (isObject(operation.responses)) {
        for (const [status, response] of Object.entries(operation.responses)) {
          const read = this.#response(status, response, child(at, 'responses', status));
          if (read) responses.push(read);
        }
      }
      responses.sort((a, b) => statusOrder(a.status) - statusOrder(b.status));

      const tags: string[] = [];
      if (Array.isArray(operation.tags)) {
        for (const tag of operation.tags) if (typeof tag === 'string' && !tags.includes(tag)) tags.push(tag);
      }

      operations.push({
        method: method.toUpperCase(),
        path,
        isWebhook,
        key,
        operationId: typeof operation.operationId === 'string' && operation.operationId !== '' ? operation.operationId : undefined,
        summary: words(operation.summary),
        description: words(operation.description),
        deprecated: operation.deprecated === true,
        tags,
        externalDocs: readExternalDocs(operation.externalDocs),
        security: Array.isArray(operation.security) ? this.#requirements(operation.security, key) : common.security,
        servers: readServers(operation.servers) ?? servers,
        parameters: grouped,
        requestBody: operation.requestBody === undefined ? undefined : this.#requestBody(operation.requestBody, child(at, 'requestBody')),
        responses,
        source: at.source,
        pointer: at.pointer,
      });
    }
    return operations;
  }

  #parameter(raw: unknown, here: Here, where: string): ApiParameter | undefined {
    const found = this.#deref(raw, here);
    if (!found) return undefined;
    const value = found.value;
    const location = value.in as ParameterLocation;
    if (typeof value.name !== 'string' || value.name === '' || !PARAMETER_LOCATIONS.includes(location)) {
      this.#warn(`${found.source.file}: a parameter of ${where} has no "name", or no "in" of path, query, header or cookie, so it is left out.`);
      return undefined;
    }
    if (location === 'header' && IGNORED_HEADERS.test(value.name)) return undefined;
    const defaultStyle = location === 'path' || location === 'header' ? 'simple' : 'form';
    const style = typeof value.style === 'string' && value.style !== '' ? value.style : defaultStyle;
    const explode = typeof value.explode === 'boolean' ? value.explode : style === 'form';
    let schema = schemaAt(value, found);
    let mediaType: string | undefined;
    let examples = this.#examples(value, found);
    if (schema === undefined && isObject(value.content)) {
      const [type, media] = Object.entries(value.content)[0] ?? [];
      if (type !== undefined && isObject(media)) {
        const at = child(found, 'content', type);
        mediaType = type;
        schema = schemaAt(media, at);
        examples = [...examples, ...this.#examples(media, at)];
      }
    }
    return {
      name: value.name,
      in: location,
      required: location === 'path' || value.required === true,
      deprecated: value.deprecated === true,
      description: words(value.description),
      schema,
      mediaType,
      style,
      explode,
      styleNoted: style !== defaultStyle || explode !== (defaultStyle === 'form'),
      allowReserved: value.allowReserved === true,
      allowEmptyValue: value.allowEmptyValue === true,
      examples,
    };
  }

  #requestBody(raw: unknown, here: Here): ApiRequestBody | undefined {
    const found = this.#deref(raw, here);
    if (!found) return undefined;
    return {
      description: words(found.value.description),
      required: found.value.required === true,
      content: this.#content(found.value.content, child(found, 'content')),
    };
  }

  #response(status: string, raw: unknown, here: Here): ApiResponse | undefined {
    const found = this.#deref(raw, here);
    if (!found) return undefined;
    const headers: ApiHeader[] = [];
    if (isObject(found.value.headers)) {
      for (const [name, header] of Object.entries(found.value.headers)) {
        // OpenAPI says a response header named Content-Type is ignored: `content` says it.
        if (/^content-type$/i.test(name)) continue;
        const read = this.#header(name, header, child(found, 'headers', name));
        if (read) headers.push(read);
      }
    }
    return { status, description: words(found.value.description), headers, content: this.#content(found.value.content, child(found, 'content')) };
  }

  #header(name: string, raw: unknown, here: Here): ApiHeader | undefined {
    const found = this.#deref(raw, here);
    if (!found) return undefined;
    const value = found.value;
    let schema = schemaAt(value, found);
    let examples = this.#examples(value, found);
    if (schema === undefined && isObject(value.content)) {
      const [type, media] = Object.entries(value.content)[0] ?? [];
      if (type !== undefined && isObject(media)) {
        const at = child(found, 'content', type);
        schema = schemaAt(media, at);
        examples = [...examples, ...this.#examples(media, at)];
      }
    }
    return { name, description: words(value.description), required: value.required === true, deprecated: value.deprecated === true, schema, examples };
  }

  #content(raw: unknown, here: Here): ApiMediaType[] {
    if (!isObject(raw)) return [];
    const content: ApiMediaType[] = [];
    for (const [type, media] of Object.entries(raw)) {
      if (!isObject(media)) continue;
      const at = child(here, type);
      content.push({ type, kind: mediaKind(type), schema: schemaAt(media, at), examples: this.#examples(media, at) });
    }
    return content;
  }

  /** `example`, then each of `examples`, following their `$ref`s. */
  #examples(value: Obj, here: Here): ApiExample[] {
    const examples: ApiExample[] = [];
    if (Object.hasOwn(value, 'example')) examples.push({ value: value.example });
    if (isObject(value.examples)) {
      for (const [name, raw] of Object.entries(value.examples)) {
        const found = this.#deref(raw, child(here, 'examples', name));
        if (!found) continue;
        const example: ApiExample = { name };
        const summary = words(found.value.summary);
        const description = words(found.value.description);
        if (summary !== undefined) example.summary = summary;
        if (description !== undefined) example.description = description;
        if (Object.hasOwn(found.value, 'value')) example.value = found.value.value;
        if (typeof found.value.externalValue === 'string') example.externalValue = found.value.externalValue;
        examples.push(example);
      }
    }
    return examples;
  }

  #requirements(list: unknown[], where: string): ApiSecurityRequirement[] {
    const requirements: ApiSecurityRequirement[] = [];
    for (const entry of list) {
      if (!isObject(entry)) continue;
      const schemes: ApiSecurityRequirement['schemes'] = [];
      for (const [name, scopes] of Object.entries(entry)) {
        if (!this.#schemeNames.has(name) && !this.#warned.has(`scheme:${name}`)) {
          this.#warned.add(`scheme:${name}`);
          this.#warn(`${this.#file}: ${where} signs in with "${name}", which isn't in components.securitySchemes.`);
        }
        schemes.push({ name, scopes: Array.isArray(scopes) ? scopes.filter((scope) => typeof scope === 'string') : [] });
      }
      requirements.push({ schemes });
    }
    return requirements;
  }

  /**
   * Follows `$ref`s to an object. A `summary` or `description` written beside a `$ref` wins over
   * the target's, as OpenAPI 3.1 says. Broken refs are reported and give `undefined`.
   */
  #deref(value: unknown, here: Here): Found | undefined {
    let current = value;
    let { source, pointer } = here;
    const seen = new Set<string>();
    let beside: Obj = {};
    for (let hops = 0; isObject(current) && typeof current.$ref === 'string'; hops++) {
      const ref = current.$ref;
      const target = hops < MAX_HOPS ? resolveRef(ref, source, this.#files) : { problem: 'leads through too many other $refs' };
      if ('problem' in target) {
        this.#report(source, ref, target.problem);
        return undefined;
      }
      if (seen.has(target.key)) {
        this.#report(source, ref, 'leads back to itself');
        return undefined;
      }
      seen.add(target.key);
      const written: Obj = {};
      for (const key of ['summary', 'description']) if (typeof current[key] === 'string') written[key] = current[key];
      beside = { ...written, ...beside };
      current = target.schema;
      source = target.source;
      const fragment = target.key.slice(target.source.file.length + 1);
      pointer = fragment.startsWith('/') ? fragment : '';
    }
    if (!isObject(current)) return undefined;
    return { value: Object.keys(beside).length > 0 ? { ...current, ...beside } : current, source, pointer };
  }

  #report(source: SchemaSource, ref: string, problem: string): void {
    const id = `${source.file}#${ref}`;
    if (this.#warned.has(id)) return;
    this.#warned.add(id);
    const line = refLine(this.#files, source.file, ref);
    this.#warn(`${source.file}${line ? `:${line}` : ''}: the $ref "${ref}" ${problem}.`);
  }
}

// ---- Parts that need no `$ref`s followed -------------------------------------------------------

function readInfo(doc: Obj): ApiInfo {
  const info = isObject(doc.info) ? doc.info : {};
  const read: ApiInfo = {
    title: typeof info.title === 'string' && info.title.trim() !== '' ? info.title : 'API',
    version: scalarText(info.version) ?? '',
  };
  const summary = words(info.summary);
  const description = words(info.description);
  const terms = words(info.termsOfService);
  if (summary !== undefined) read.summary = summary;
  if (description !== undefined) read.description = description;
  if (terms !== undefined) read.termsOfService = terms;
  if (isObject(info.contact)) {
    const contact: NonNullable<ApiInfo['contact']> = {};
    for (const key of ['name', 'url', 'email'] as const) {
      const value = words(info.contact[key]);
      if (value !== undefined) contact[key] = value;
    }
    read.contact = contact;
  }
  if (isObject(info.license) && typeof info.license.name === 'string') {
    read.license = { name: info.license.name };
    const url = words(info.license.url);
    const identifier = words(info.license.identifier);
    if (url !== undefined) read.license.url = url;
    if (identifier !== undefined) read.license.identifier = identifier;
  }
  const docs = readExternalDocs(doc.externalDocs);
  if (docs) read.externalDocs = docs;
  return read;
}

/** The file's top-level tags in order, then each other tag in order of first use. */
function readTags(raw: unknown, operations: ApiOperation[]): ApiTag[] {
  const tags: ApiTag[] = [];
  const names = new Set<string>();
  if (Array.isArray(raw)) {
    for (const entry of raw) {
      if (!isObject(entry) || typeof entry.name !== 'string' || names.has(entry.name)) continue;
      names.add(entry.name);
      const tag: ApiTag = { name: entry.name };
      const description = words(entry.description);
      const docs = readExternalDocs(entry.externalDocs);
      if (description !== undefined) tag.description = description;
      if (docs) tag.externalDocs = docs;
      tags.push(tag);
    }
  }
  for (const operation of operations) {
    for (const name of operation.tags) {
      if (names.has(name)) continue;
      names.add(name);
      tags.push({ name });
    }
  }
  return tags;
}

/** A `servers` list, or `undefined` when there is none, so the one around it applies. */
function readServers(raw: unknown): ApiServer[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const servers: ApiServer[] = [];
  for (const entry of raw) {
    if (!isObject(entry) || typeof entry.url !== 'string') continue;
    const server: ApiServer = { url: entry.url, variables: [] };
    const description = words(entry.description);
    if (description !== undefined) server.description = description;
    if (isObject(entry.variables)) {
      for (const [name, variable] of Object.entries(entry.variables)) {
        if (!isObject(variable)) continue;
        const values = Array.isArray(variable.enum) ? variable.enum.map(scalarText).filter((value) => value !== undefined) : undefined;
        const read: ApiServer['variables'][number] = { name, default: scalarText(variable.default) ?? values?.[0] ?? '' };
        if (values && values.length > 0) read.enum = values;
        const about = words(variable.description);
        if (about !== undefined) read.description = about;
        server.variables.push(read);
      }
    }
    servers.push(server);
  }
  return servers.length > 0 ? servers : undefined;
}

function readScheme(name: string, value: Obj): ApiSecurityScheme | undefined {
  const description = words(value.description);
  const base = description === undefined ? { name } : { name, description };
  switch (value.type) {
    case 'http': {
      const scheme: ApiSecurityScheme = { ...base, type: 'http', scheme: (typeof value.scheme === 'string' ? value.scheme : '').toLowerCase() };
      if (typeof value.bearerFormat === 'string') scheme.bearerFormat = value.bearerFormat;
      return scheme;
    }
    case 'apiKey': {
      const where = value.in;
      if ((where !== 'header' && where !== 'query' && where !== 'cookie') || typeof value.name !== 'string' || value.name === '') return undefined;
      return { ...base, type: 'apiKey', in: where, parameter: value.name };
    }
    case 'oauth2': {
      const flows: ApiOAuth2Flow[] = [];
      const raw = isObject(value.flows) ? value.flows : {};
      for (const type of FLOWS) {
        const flow = raw[type];
        if (!isObject(flow)) continue;
        const read: ApiOAuth2Flow = { type, scopes: [] };
        for (const key of ['authorizationUrl', 'tokenUrl', 'refreshUrl'] as const) {
          if (typeof flow[key] === 'string') read[key] = flow[key];
        }
        if (isObject(flow.scopes)) {
          for (const [scope, about] of Object.entries(flow.scopes)) read.scopes.push({ name: scope, description: typeof about === 'string' ? about : '' });
        }
        flows.push(read);
      }
      return { ...base, type: 'oauth2', flows };
    }
    case 'openIdConnect':
      return { ...base, type: 'openIdConnect', url: typeof value.openIdConnectUrl === 'string' ? value.openIdConnectUrl : '' };
    case 'mutualTLS':
      return { ...base, type: 'mutualTLS' };
    default:
      return undefined;
  }
}

function readExternalDocs(raw: unknown): ApiExternalDocs | undefined {
  if (!isObject(raw) || typeof raw.url !== 'string') return undefined;
  const description = words(raw.description);
  return description === undefined ? { url: raw.url } : { url: raw.url, description };
}

/** What kind of body a media type is, for samples and the "Try it" panel. */
export function mediaKind(type: string): MediaKind {
  const base = type.split(';')[0]?.trim().toLowerCase() ?? '';
  if (base === 'application/json' || base === 'text/json' || /^[\w.-]+\/[\w.-]+\+json$/.test(base)) return 'json';
  if (base === 'application/x-www-form-urlencoded') return 'form';
  if (base === 'multipart/form-data') return 'multipart';
  return 'other';
}

/** Numbered statuses in order, a range such as `2XX` after the numbers it covers, then `default`, then anything else. */
function statusOrder(status: string): number {
  if (/^[1-5]\d\d$/.test(status)) return Number(status) * 2;
  if (/^[1-5]XX$/i.test(status)) return (Number(status[0]) * 100 + 99) * 2 + 1;
  return status === 'default' ? 10_000 : 10_001;
}

function schemaAt(value: Obj, here: Here): ApiSchema | undefined {
  if (value.schema === undefined) return undefined;
  return { schema: value.schema, source: here.source, pointer: `${here.pointer}/schema` };
}

/** Each item of a list, with where it is written. */
function listAt(list: unknown, here: Here, key: string): { raw: unknown; here: Here }[] {
  if (!Array.isArray(list)) return [];
  return list.map((raw, i) => ({ raw, here: child(here, key, String(i)) }));
}

function child(here: Here, ...keys: string[]): Here {
  return { source: here.source, pointer: here.pointer + keys.map((key) => `/${key.replaceAll('~', '~0').replaceAll('/', '~1')}`).join('') };
}

/** Text from the file, or `undefined` when there is none. */
function words(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

function scalarText(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return undefined;
}

/** The line of a file where a `$ref` is written, found by looking for it in the text. */
function refLine(files: DataFiles, file: string, ref: string): number | undefined {
  let text: string;
  try {
    text = files.read(file).text;
  } catch {
    return undefined;
  }
  const quoted = JSON.stringify(ref);
  const at = text.split('\n').findIndex((line) => line.includes('$ref') && (line.includes(quoted) || line.includes(ref)));
  return at === -1 ? undefined : at + 1;
}
