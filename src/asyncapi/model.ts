import type { ApiSchema } from '../api/schema.ts';
import type { DataFiles } from '../schema/files.ts';

/*
 * The shape an AsyncAPI 3 file is read into (see `load.ts`): its servers, channels and operations,
 * with every `$ref` followed except those inside schemas, and each operation's and message's
 * traits already applied. Schemas keep their `$ref`s, together with the file they are in, for the
 * JSON Schema view.
 *
 * Text from the file (titles, names, descriptions) is kept as written. Descriptions are Markdown
 * from an untrusted file: show them with `descriptionBlocks` (src/api/blocks.ts).
 */

export interface AsyncModel {
  /** The AsyncAPI file, relative to the content folder. */
  file: string;
  /** The `asyncapi` field as written, such as `3.0.0`. */
  asyncapi: string;
  info: AsyncInfo;
  /** The file's `defaultContentType`: the content type of a message that doesn't give its own. */
  defaultContentType?: string;
  /** The file's `servers`, in its order. */
  servers: AsyncServer[];
  /** The file's `channels`, in its order, then any other channel an operation uses. */
  channels: AsyncChannel[];
  /** The file's `operations`, in its order. */
  operations: AsyncOperation[];
  /** The tags of `info.tags`, then any other tag an operation uses, in order of first use. */
  tags: AsyncTag[];
  /** Reads the files that `$ref`s point to: pass it to `schemaView` as `files`. */
  files: DataFiles;
}

export interface AsyncInfo {
  title: string;
  version: string;
  description?: string;
}

export interface AsyncExternalDocs {
  url: string;
  description?: string;
}

export interface AsyncTag {
  name: string;
  description?: string;
  externalDocs?: AsyncExternalDocs;
}

/** Bindings as written: a protocol's name, such as `mqtt`, and what it says. Shown as JSON. */
export type AsyncBindings = Record<string, unknown>;

export interface AsyncServer {
  /** Its name in the file's `servers`, such as `production`. */
  id: string;
  /** Such as `broker.example.com:8883`, with `{variables}` left in. */
  host: string;
  /** Such as `mqtt`, `kafka` or `ws`. */
  protocol: string;
  protocolVersion?: string;
  /** Such as `/v1`, with `{variables}` left in. */
  pathname?: string;
  title?: string;
  summary?: string;
  description?: string;
  variables: AsyncServerVariable[];
  /** The ways to connect, any one of which will do. */
  security: AsyncSecurityScheme[];
  externalDocs?: AsyncExternalDocs;
  bindings?: AsyncBindings;
}

export interface AsyncServerVariable {
  name: string;
  default?: string;
  enum?: string[];
  examples?: string[];
  description?: string;
}

export interface AsyncChannel {
  /** Its name in the file, such as `userSignedUp`. */
  id: string;
  /** Such as `user/{userId}/signedup`. None when the file says it is only known when the messages are sent. */
  address?: string;
  title?: string;
  summary?: string;
  description?: string;
  /** Its messages, by their names in the channel. */
  messages: AsyncChannelMessage[];
  /** The servers it is on: those it names, or else all of the file's. */
  servers: AsyncServer[];
  parameters: AsyncParameter[];
  externalDocs?: AsyncExternalDocs;
  bindings?: AsyncBindings;
}

export interface AsyncChannelMessage {
  /** Its name in the channel's `messages`. */
  id: string;
  message: AsyncMessage;
}

export interface AsyncParameter {
  name: string;
  description?: string;
  default?: string;
  enum?: string[];
  examples?: string[];
  /** A runtime expression saying where in a message the value is, such as `$message.payload#/user/id`. */
  location?: string;
}

export type AsyncAction = 'send' | 'receive';

export interface AsyncOperation {
  /** Its name in the file's `operations`, such as `sendUserSignedUp`. */
  id: string;
  /** What the application the file describes does: it sends messages to the channel, or receives them from it. */
  action: AsyncAction;
  channel?: AsyncChannel;
  title?: string;
  summary?: string;
  description?: string;
  /** The ways to authorize the operation, any one of which will do. */
  security: AsyncSecurityScheme[];
  tags: AsyncTag[];
  externalDocs?: AsyncExternalDocs;
  bindings?: AsyncBindings;
  /** The messages it sends or receives: those it names, or else all of its channel's. */
  messages: AsyncChannelMessage[];
  reply?: AsyncReply;
}

export interface AsyncReply {
  /** Where the reply goes when the channel's address is only known at run time. */
  address?: { location: string; description?: string };
  channel?: AsyncChannel;
  /** The messages it may be: those it names, or else all of its channel's. */
  messages: AsyncChannelMessage[];
}

export interface AsyncMessage {
  name?: string;
  title?: string;
  summary?: string;
  description?: string;
  /** Its own content type, or else the file's `defaultContentType`. */
  contentType?: string;
  headers?: AsyncPayload;
  payload?: AsyncPayload;
  correlationId?: { location: string; description?: string };
  examples: AsyncExample[];
  tags: AsyncTag[];
  externalDocs?: AsyncExternalDocs;
  bindings?: AsyncBindings;
}

/**
 * A message's payload or headers: a schema the JSON Schema view can show, with the format it is
 * written in when the file names one; or a schema in another format, such as Avro, as its text.
 */
export type AsyncPayload =
  | { kind: 'schema'; schema: ApiSchema; format?: string }
  | { kind: 'text'; format: string; text: string; lang: string };

export interface AsyncExample {
  name?: string;
  summary?: string;
  /** Whether it has headers, and whether it has a payload: either may be anything, `null` included. */
  hasHeaders: boolean;
  headers?: unknown;
  hasPayload: boolean;
  payload?: unknown;
}

/** A security scheme: how a server is connected to, or an operation authorized. */
export interface AsyncSecurityScheme {
  /** Its name in `components.securitySchemes`, when it is written there. */
  name?: string;
  /** Such as `userPassword`, `httpApiKey` or `oauth2`, as written. */
  type: string;
  description?: string;
  /** Where an API key goes: `user` or `password` for `apiKey`; `query`, `header` or `cookie` for `httpApiKey`. */
  in?: string;
  /** The name of the header, query parameter or cookie of an `httpApiKey`. */
  parameter?: string;
  /** The HTTP scheme of `http`, such as `bearer`, in lower case. */
  scheme?: string;
  bearerFormat?: string;
  flows: AsyncOAuthFlow[];
  openIdConnectUrl?: string;
  /** The scopes needed, for `oauth2` and `openIdConnect`. */
  scopes: string[];
}

export interface AsyncOAuthFlow {
  type: 'implicit' | 'password' | 'clientCredentials' | 'authorizationCode';
  authorizationUrl?: string;
  tokenUrl?: string;
  refreshUrl?: string;
  scopes: { name: string; description: string }[];
}
