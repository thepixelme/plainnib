import type { DataFiles } from '../schema/files.ts';
import type { SchemaSource } from '../schema/resolve.ts';

/*
 * The shape an OpenAPI file is read into (see `load.ts`): the parts the API pages, the code
 * samples and the "Try it" panel need, with every `$ref` followed except those inside schemas.
 * Schemas keep their `$ref`s, together with the file they are in, for the JSON Schema view.
 *
 * Text from the file (titles, descriptions, names) is kept as written. Descriptions are Markdown
 * from an untrusted file: show them with `markdownBlocks(text, { untrusted: true })`.
 */

/** A schema as written, `$ref`s and all, with what is needed to read it. */
export interface ApiSchema {
  schema: unknown;
  /** The file it is in, for `schemaView`'s `source`. */
  source: SchemaSource;
  /** Its JSON pointer in `source.document`, such as `/components/schemas/Order`, for `schemaView`'s `pointer`. */
  pointer?: string;
}

export interface ApiModel {
  /** The OpenAPI file, relative to the content folder. */
  file: string;
  /** The `openapi` field as written, such as `3.1.0`. */
  openapi: string;
  version: '3.0' | '3.1';
  info: ApiInfo;
  /** The file's `servers`. Empty when it has none. */
  servers: ApiServer[];
  /** `components.securitySchemes`, in the file's order. */
  securitySchemes: ApiSecurityScheme[];
  /** The file's own `security`: what every operation needs unless it says otherwise. */
  security: ApiSecurityRequirement[];
  /** The file's top-level `tags`, then any other tag an operation uses, in order of first use. */
  tags: ApiTag[];
  /** Every operation in `paths`, in the file's order, then every webhook (3.1). */
  operations: ApiOperation[];
  /** The whole file, for `schemaView`'s `source`. */
  source: SchemaSource;
  /** Reads the files that `$ref`s point to: pass it to `schemaView` as `files`. */
  files: DataFiles;
}

export interface ApiInfo {
  title: string;
  version: string;
  summary?: string;
  description?: string;
  termsOfService?: string;
  contact?: { name?: string; url?: string; email?: string };
  license?: { name: string; url?: string; identifier?: string };
  externalDocs?: ApiExternalDocs;
}

export interface ApiExternalDocs {
  url: string;
  description?: string;
}

export interface ApiServer {
  /** As written, with `{variables}` left in. May be relative, such as `/v1`. */
  url: string;
  description?: string;
  variables: ApiServerVariable[];
}

export interface ApiServerVariable {
  name: string;
  default: string;
  /** The values it may take, when the file limits them. */
  enum?: string[];
  description?: string;
}

export interface ApiTag {
  name: string;
  description?: string;
  externalDocs?: ApiExternalDocs;
}

export type ApiSecurityScheme =
  | ApiHttpScheme
  | ApiKeyScheme
  | ApiOAuth2Scheme
  | ApiOpenIdConnectScheme
  | ApiMutualTlsScheme;

interface SchemeBase {
  /** Its key in `components.securitySchemes`. */
  name: string;
  description?: string;
}

/** `type: http`: a token (`bearer`), a user name and password (`basic`) or another HTTP scheme. */
export interface ApiHttpScheme extends SchemeBase {
  type: 'http';
  /** In lower case, such as `bearer` or `basic`. */
  scheme: string;
  bearerFormat?: string;
}

/** `type: apiKey`: a key sent in a header, the query or a cookie. */
export interface ApiKeyScheme extends SchemeBase {
  type: 'apiKey';
  in: 'header' | 'query' | 'cookie';
  /** The header, query parameter or cookie that carries the key. */
  parameter: string;
}

export interface ApiOAuth2Scheme extends SchemeBase {
  type: 'oauth2';
  flows: ApiOAuth2Flow[];
}

export interface ApiOAuth2Flow {
  type: 'implicit' | 'password' | 'clientCredentials' | 'authorizationCode';
  authorizationUrl?: string;
  tokenUrl?: string;
  refreshUrl?: string;
  /** Each scope's name and description. */
  scopes: { name: string; description: string }[];
}

export interface ApiOpenIdConnectScheme extends SchemeBase {
  type: 'openIdConnect';
  url: string;
}

export interface ApiMutualTlsScheme extends SchemeBase {
  type: 'mutualTLS';
}

/**
 * One way to sign in: every scheme it lists, together. An operation's `security` is a list of
 * these, any one of which will do. A requirement with no schemes means signing in is optional;
 * an empty list means the operation needs no sign-in at all.
 */
export interface ApiSecurityRequirement {
  schemes: { name: string; scopes: string[] }[];
}

export type ParameterLocation = 'path' | 'query' | 'header' | 'cookie';

export interface ApiParameter {
  name: string;
  in: ParameterLocation;
  /** Always true for path parameters. */
  required: boolean;
  deprecated: boolean;
  description?: string;
  /** The value's schema: the parameter's `schema`, or its `content`'s. */
  schema?: ApiSchema;
  /** When the value is described by `content` rather than `schema`: its media type, such as `application/json`. */
  mediaType?: string;
  /** `style`, or the default for the location: `simple` for path and header, `form` for query and cookie. */
  style: string;
  /** `explode`, or its default: true for `form`, false otherwise. */
  explode: boolean;
  /** True when `style` or `explode` isn't the default for the location, so pages should say which they are. */
  styleNoted: boolean;
  allowReserved: boolean;
  allowEmptyValue: boolean;
  /** `example`, then each of `examples`. */
  examples: ApiExample[];
}

export interface ApiExample {
  /** Its key in `examples`. None for a lone `example`. */
  name?: string;
  summary?: string;
  description?: string;
  /** The example itself. Absent when the example is only an `externalValue`. */
  value?: unknown;
  externalValue?: string;
}

export type MediaKind = 'json' | 'form' | 'multipart' | 'other';

export interface ApiMediaType {
  /** As written, such as `application/json` or `multipart/form-data`. */
  type: string;
  /** `json` for JSON (including `+json` types), `form` for `application/x-www-form-urlencoded`, `multipart` for `multipart/form-data`. */
  kind: MediaKind;
  schema?: ApiSchema;
  /** `example`, then each of `examples`. */
  examples: ApiExample[];
}

export interface ApiRequestBody {
  description?: string;
  required: boolean;
  content: ApiMediaType[];
}

export interface ApiHeader {
  name: string;
  description?: string;
  required: boolean;
  deprecated: boolean;
  schema?: ApiSchema;
  examples: ApiExample[];
}

export interface ApiResponse {
  /** `200`, a range such as `2XX`, or `default`. */
  status: string;
  description?: string;
  headers: ApiHeader[];
  content: ApiMediaType[];
}

export interface ApiParameters {
  path: ApiParameter[];
  query: ApiParameter[];
  header: ApiParameter[];
  cookie: ApiParameter[];
}

export interface ApiOperation {
  /** In capitals, such as `GET`. */
  method: string;
  /** The path, such as `/orders/{id}`, or for a webhook its name. */
  path: string;
  isWebhook: boolean;
  /** `METHOD path`, such as `GET /orders/{id}`: how `<APIOperation operation="…">` names it when it has no `operationId`. */
  key: string;
  operationId?: string;
  summary?: string;
  description?: string;
  deprecated: boolean;
  /** Its tags, in order. Empty when it has none. */
  tags: string[];
  externalDocs?: ApiExternalDocs;
  /** How it signs in: its own `security` when it has one, else the file's. Empty means no sign-in. */
  security: ApiSecurityRequirement[];
  /** Its servers: its own, else its path's, else the file's. */
  servers: ApiServer[];
  /**
   * Its parameters, grouped by where they go: the path's and its own, its own winning when both
   * have one with the same name and place. Headers named `Accept`, `Content-Type` and
   * `Authorization` are left out, as OpenAPI says.
   */
  parameters: ApiParameters;
  requestBody?: ApiRequestBody;
  /** In order: numbered statuses, with ranges such as `2XX` after the numbers they cover, then `default`. */
  responses: ApiResponse[];
  /** Where it is written: its file, and its JSON pointer there, such as `/paths/~1orders/get`. */
  source: SchemaSource;
  pointer: string;
}

/** The order `in` groups go in on a page. */
export const PARAMETER_LOCATIONS: readonly ParameterLocation[] = ['path', 'query', 'header', 'cookie'];
