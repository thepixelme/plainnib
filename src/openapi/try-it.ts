import { exampleValue, objectFields, schemaFacts } from '../api/values.ts';
import { MAX_PRINTED, plain } from '../limits.ts';
import { isObject } from '../schema/resolve.ts';
import type { ApiModel, ApiOperation, MediaKind, ParameterLocation } from './model.ts';
import { PARAMETER_LOCATIONS } from './model.ts';

/*
 * What the "Try it" panel needs to know about an operation, as plain data the page writes into
 * itself as JSON (with `tryItJson`). It holds no secrets: sign-in is described by its kind and
 * where it goes, never by a value. Text from the file is kept as written; the panel shows it as text.
 */

export interface TryItOperation {
  method: string;
  /** The path with its `{parameters}` left in, such as `/orders/{id}`. */
  path: string;
  /** The servers to choose from, as written: the panel refuses any that isn't a full https address. */
  servers: TryItServer[];
  /** In order: path, query, header, then cookie parameters. */
  parameters: TryItParameter[];
  body?: TryItBody;
  /** The ways to sign in, any one of which will do; each lists the schemes it needs together. Empty: no sign-in. */
  security: TryItScheme[][];
}

export interface TryItServer {
  url: string;
  description?: string;
  variables: { name: string; default: string; enum?: string[] }[];
}

export interface TryItParameter {
  name: string;
  in: ParameterLocation;
  required: boolean;
  deprecated: boolean;
  style: string;
  explode: boolean;
  allowReserved: boolean;
  /** `string`, `integer`, `array` and so on; `''` when the schema doesn't say. */
  type: string;
  /** For a list, its items' type. */
  itemType?: string;
  format?: string;
  /** The values it may take. */
  enum?: unknown[];
  /** When the value is sent as this media type (the parameter has `content`), such as `application/json`. */
  mediaType?: string;
  /** A value to start from: the first example, else one made from the schema. Any JSON value. */
  example?: unknown;
}

export interface TryItBody {
  required: boolean;
  /** Each media type it can be sent as, JSON first. */
  content: TryItMedia[];
}

export interface TryItMedia {
  type: string;
  kind: MediaKind;
  /** The body to start from, as text: pretty JSON for JSON, the example for other text, else `''`, as it is when the example is too long. */
  example: string;
  /** For form and multipart bodies, their fields. */
  fields?: TryItField[];
}

export interface TryItField {
  name: string;
  type: string;
  required: boolean;
  /** A file to upload rather than text. */
  file: boolean;
  example?: string;
}

/** A sign-in scheme, by its kind and where it goes, with the scopes the operation asks for. */
export type TryItScheme = { name: string; scopes: string[] } & (
  | { type: 'http'; scheme: string; bearerFormat?: string }
  | { type: 'apiKey'; in: 'header' | 'query' | 'cookie'; parameter: string }
  | { type: 'oauth2'; flows: { type: string; authorizationUrl?: string; tokenUrl?: string; refreshUrl?: string }[] }
  | { type: 'openIdConnect'; url: string }
  | { type: 'mutualTLS' }
);

/** What the panel needs for an operation. `undefined` for a webhook, which has no panel. */
export function tryItData(operation: ApiOperation, model: ApiModel): TryItOperation | undefined {
  if (operation.isWebhook) return undefined;
  const files = model.files;
  const data: TryItOperation = {
    method: operation.method,
    path: operation.path,
    servers: operation.servers.map((server) => {
      const read: TryItServer = { url: server.url, variables: server.variables.map(({ name, default: value, enum: values }) => (values ? { name, default: value, enum: [...values] } : { name, default: value })) };
      if (server.description !== undefined) read.description = server.description;
      return read;
    }),
    parameters: [],
    security: [],
  };

  for (const location of PARAMETER_LOCATIONS) {
    for (const parameter of operation.parameters[location]) {
      const facts = schemaFacts(parameter.schema, files);
      const read: TryItParameter = {
        name: parameter.name,
        in: parameter.in,
        required: parameter.required,
        deprecated: parameter.deprecated,
        style: parameter.style,
        explode: parameter.explode,
        allowReserved: parameter.allowReserved,
        type: facts.type,
      };
      if (facts.itemType) read.itemType = facts.itemType;
      if (facts.format) read.format = facts.format;
      if (facts.enum) read.enum = facts.enum;
      if (parameter.mediaType) read.mediaType = parameter.mediaType;
      // An example too long to fill a field with is left out, and the field starts empty.
      const example = exampleValue(parameter.examples, parameter.schema, files);
      if (example !== undefined && fits(JSON.stringify(example) ?? '')) read.example = example;
      data.parameters.push(read);
    }
  }

  const body = operation.requestBody;
  if (body && body.content.length > 0) {
    const ordered = [...body.content.filter((media) => media.kind === 'json'), ...body.content.filter((media) => media.kind !== 'json')];
    data.body = {
      required: body.required,
      content: ordered.map((media) => {
        const value = exampleValue(media.examples, media.schema, files);
        if (media.kind === 'form' || media.kind === 'multipart') {
          const given = isObject(value) ? value : {};
          const fields = objectFields(media.schema, files).flatMap((field): TryItField[] => {
            const facts = schemaFacts(field.schema, files);
            if (facts.readOnly) return [];
            const read: TryItField = { name: field.name, type: facts.type, required: field.required, file: facts.file && media.kind === 'multipart' };
            if (!read.file && Object.hasOwn(given, field.name) && fits(text(given[field.name]))) read.example = text(given[field.name]);
            return [read];
          });
          return { type: media.type, kind: media.kind, example: '', fields };
        }
        const example = media.kind === 'json' ? JSON.stringify(value ?? {}, null, 2) : typeof value === 'string' ? value : '';
        return { type: media.type, kind: media.kind, example: fits(example) ? example : '' };
      }),
    };
  }

  for (const requirement of operation.security) {
    const schemes: TryItScheme[] = [];
    for (const { name, scopes } of requirement.schemes) {
      const scheme = model.securitySchemes.find((candidate) => candidate.name === name);
      if (!scheme) continue;
      const base = { name, scopes: [...scopes] };
      switch (scheme.type) {
        case 'http':
          schemes.push(scheme.bearerFormat === undefined ? { ...base, type: 'http', scheme: scheme.scheme } : { ...base, type: 'http', scheme: scheme.scheme, bearerFormat: scheme.bearerFormat });
          break;
        case 'apiKey':
          schemes.push({ ...base, type: 'apiKey', in: scheme.in, parameter: scheme.parameter });
          break;
        case 'oauth2':
          schemes.push({
            ...base,
            type: 'oauth2',
            flows: scheme.flows.map(({ type, authorizationUrl, tokenUrl, refreshUrl }) => ({
              type,
              ...(authorizationUrl === undefined ? {} : { authorizationUrl }),
              ...(tokenUrl === undefined ? {} : { tokenUrl }),
              ...(refreshUrl === undefined ? {} : { refreshUrl }),
            })),
          });
          break;
        case 'openIdConnect':
          schemes.push({ ...base, type: 'openIdConnect', url: scheme.url });
          break;
        case 'mutualTLS':
          schemes.push({ ...base, type: 'mutualTLS' });
          break;
      }
    }
    data.security.push(schemes);
  }
  return data;
}

/**
 * The panel's data as JSON to put inside a `<script type="application/json">`: every `<` is
 * written as a `\u` escape, so no text from the file can end the script early. Line and
 * paragraph separators are escaped too.
 */
export function tryItJson(data: TryItOperation): string {
  return JSON.stringify(plain(data)).replace(/[<\u2028\u2029]/g, (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

/** Whether an example is short enough to start a field with. */
const fits = (example: string) => example.length <= MAX_PRINTED;

function text(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value === null || value === undefined) return '';
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
}
