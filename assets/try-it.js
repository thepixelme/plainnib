// @ts-check
// plainnib "Try it" panels. Each API operation carries what its panel needs as JSON; this
// script turns it into a form that sends the request from the reader's browser straight to the
// API and shows the answer. An OpenAPI operation's panel fills in its parameters, sign-in and
// body; a GraphQL operation's sends a query and its variables as JSON in a POST. It loads only on
// pages that have a panel.
//
// Safety:
// - Sign-in values live only in this page's memory. They are never stored, never put in the
//   page's address, never logged, and sent only to the chosen server.
// - The panel never reads the page's address to fill itself in.
// - It sends only to full https:// addresses, or to http:// on this computer for testing, and
//   without the reader's cookies.
// - Everything from the API file and from the answer goes into the page as text.
//
// The functions that build a request touch no page, so tests can import this file in Node.

/**
 * What the page writes for an operation: the same shape as `TryItOperation` in src/openapi/try-it.ts.
 * @typedef {{ method: string, path: string, servers: TryItServer[], parameters: TryItParameter[], body?: TryItBody, security: TryItScheme[][] }} TryItOperation
 * @typedef {{ url: string, description?: string, variables: { name: string, default: string, enum?: string[] }[] }} TryItServer
 * @typedef {'path' | 'query' | 'header' | 'cookie'} ParameterIn
 * @typedef {{ name: string, in: ParameterIn, required: boolean, deprecated: boolean, style: string, explode: boolean, allowReserved: boolean, type: string, itemType?: string, format?: string, enum?: unknown[], mediaType?: string, example?: unknown }} TryItParameter
 * @typedef {{ required: boolean, content: TryItMedia[] }} TryItBody
 * @typedef {{ type: string, kind: 'json' | 'form' | 'multipart' | 'other', example: string, fields?: TryItField[] }} TryItMedia
 * @typedef {{ name: string, type: string, required: boolean, file: boolean, example?: string }} TryItField
 * @typedef {{ type: string, authorizationUrl?: string, tokenUrl?: string, refreshUrl?: string }} TryItFlow
 * @typedef {{ name: string, scopes: string[] } & (
 *   | { type: 'http', scheme: string, bearerFormat?: string }
 *   | { type: 'apiKey', in: 'header' | 'query' | 'cookie', parameter: string }
 *   | { type: 'oauth2', flows: TryItFlow[] }
 *   | { type: 'openIdConnect', url: string }
 *   | { type: 'mutualTLS' }
 * )} TryItScheme
 */

/**
 * What the page writes for a GraphQL operation: the same shape as `GraphQlTryIt` in src/graphql/view.ts.
 * `variables` is JSON text, `''` when the query has none.
 * @typedef {{ kind: 'graphql', url: string, query: string, variables: string }} TryItGraphQl
 */

/**
 * What the reader filled in.
 * @typedef {object} TryItValues
 * @property {number} [server] Which of the operation's servers, by its index. -1, or no servers, means `address`.
 * @property {string} [address] An address typed in instead of one of the servers.
 * @property {Record<string, string>} [variables] The chosen server's variables, by name.
 * @property {Partial<Record<ParameterIn, Record<string, unknown>>>} [parameters] Each parameter's value, by where it goes and its name: text as typed, or a list or object.
 * @property {number} [signIn] Which way to sign in, by its index in `security`.
 * @property {Record<string, Credentials>} [credentials] Sign-in values, by scheme name.
 * @property {BodyValue} [body]
 * @property {string} [query] A GraphQL query, as typed.
 * @property {string} [queryVariables] Its variables, as JSON text.
 * @property {{ name: string, value: string }[]} [headers] Headers sent with a GraphQL query, as typed.
 *
 * @typedef {{ token?: string, key?: string, username?: string, password?: string }} Credentials
 * @typedef {{ name: string, value: string | Blob | (string | Blob)[] }} BodyField
 * @typedef {{ type: string, text?: string, file?: Blob | null, fields?: BodyField[] }} BodyValue
 */

/**
 * A request ready for `fetch(url, init)`. `display` is the address with sign-in values hidden, to show.
 * @typedef {{ url: string, display: string, init: RequestInit & { method: string, headers: Headers } }} BuiltRequest
 * Why the panel won't send. `useCurl`: the curl sample can do what the browser can't.
 * @typedef {{ problem: string, useCurl?: boolean }} Problem
 */

/** How long to wait for an answer. */
const TIMEOUT_MS = 30_000;
/** The most of a response body that is read and shown. */
const MAX_BODY_BYTES = 512 * 1024;
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
/** @type {readonly ParameterIn[]} */
const PLACES = ['path', 'query', 'header', 'cookie'];
/** Stands for a sign-in value in an address that is shown. */
const HIDDEN = '•••';
/** Reason phrases for answers that come without one, as HTTP/2 and HTTP/3 answers do. */
/** @type {Record<number, string>} */
const REASONS = {
  200: 'OK', 201: 'Created', 202: 'Accepted', 204: 'No Content', 301: 'Moved Permanently', 302: 'Found', 304: 'Not Modified',
  400: 'Bad Request', 401: 'Unauthorized', 403: 'Forbidden', 404: 'Not Found', 405: 'Method Not Allowed', 409: 'Conflict',
  410: 'Gone', 413: 'Content Too Large', 415: 'Unsupported Media Type', 422: 'Unprocessable Content', 429: 'Too Many Requests',
  500: 'Internal Server Error', 501: 'Not Implemented', 502: 'Bad Gateway', 503: 'Service Unavailable', 504: 'Gateway Timeout',
};

// ---- Building the request ------------------------------------------------------------------------

/**
 * Whether the panel may send to an address: a full `https://` one, or `http://` to this computer
 * (`localhost`, `127.0.0.1` or `[::1]`, on any port) for testing. A relative address, one with a
 * user name or password in it, and every other kind (`javascript:`, `data:`, `ftp:`…) are refused.
 * @param {string} address
 * @returns {{ url: string } | Problem}
 */
export function checkServer(address) {
  const text = address.trim();
  if (text === '') return { problem: 'Choose a server, or type a full https:// address.' };
  // `localhost:8080` has no scheme: what comes after its colon is a port.
  const scheme = /^([a-z][a-z\d+.-]*):(?!\d)/i.exec(text)?.[1]?.toLowerCase();
  if (!scheme) {
    return { problem: `“${shorten(text)}” isn't a full address, so the panel won't send to it. It sends only to full https:// addresses, so sign-in values can't reach this site by mistake.` };
  }
  if (scheme !== 'https' && scheme !== 'http') return { problem: `The panel sends only to https:// addresses, not “${shorten(scheme)}:” ones.` };
  /** @type {URL} */
  let url;
  try {
    url = new URL(text);
  } catch {
    return { problem: `“${shorten(text)}” isn't a valid address.` };
  }
  if (url.username || url.password) return { problem: "The server address has a user name or password in it, so the panel won't send to it." };
  if (url.protocol === 'http:' && !LOCAL_HOSTS.has(url.hostname)) {
    return { problem: `“${shorten(text)}” isn't https://, so the panel won't send to it. Only https:// addresses are allowed, and http://localhost for testing.` };
  }
  return { url: url.href };
}

/**
 * A server's address with its variables filled in: each `{name}` takes the value given for it,
 * else the variable's default. A `{name}` that isn't one of its variables is left as it is.
 * @param {TryItServer} server
 * @param {Record<string, string>} [values]
 */
export function fillServer(server, values = {}) {
  return server.url.replace(/\{([^{}]*)\}/g, (whole, /** @type {string} */ name) => {
    const variable = server.variables.find((candidate) => candidate.name === name);
    if (!variable) return whole;
    return own(values, name) ?? variable.default;
  });
}

/**
 * The way to sign in that the panel starts with: the first one a browser can do.
 * @param {TryItOperation} op
 */
export function defaultSignIn(op) {
  const at = op.security.findIndex((option) => option.every((scheme) => !blockedSignIn(scheme)));
  return at === -1 ? 0 : at;
}

/**
 * Why a browser can't sign in this way, or `undefined` when it can.
 * @param {TryItScheme} scheme
 * @returns {string | undefined}
 */
export function blockedSignIn(scheme) {
  if (scheme.type === 'apiKey' && scheme.in === 'cookie') {
    return `“${scheme.name}” sends its API key as a cookie, and a web page can't set cookies for another site.`;
  }
  if (scheme.type === 'mutualTLS') return `“${scheme.name}” signs in with a client certificate, which a web page can't send.`;
  return undefined;
}

/**
 * The text a field starts with for an example value: a list of plain values as `a,b`, an object
 * or a list of objects as JSON.
 * @param {unknown} example
 * @param {string} type
 * @param {boolean} [json] Whether the value is written as JSON, as a parameter with a media type is.
 */
export function startText(example, type, json = false) {
  if (example === undefined) return '';
  if (json) return JSON.stringify(example);
  if (type === 'array' && Array.isArray(example)) {
    const items = example.map(scalar);
    if (example.every((item) => item === null || typeof item !== 'object') && !items.some((item) => item.includes(','))) return items.join(',');
  }
  return scalar(example);
}

/**
 * Builds the request the panel sends from the operation and what the reader filled in, or says
 * why it can't be sent. Sign-in values go only into the request's headers or its address.
 * @param {TryItOperation} op
 * @param {TryItValues} [values]
 * @returns {BuiltRequest | Problem}
 */
export function buildRequest(op, values = {}) {
  const method = op.method.toUpperCase();
  if (/^(CONNECT|TRACE|TRACK)$/.test(method)) return { problem: `A browser can't send ${method} requests.`, useCurl: true };

  // The server.
  const server = (values.server ?? 0) >= 0 ? op.servers[values.server ?? 0] : undefined;
  let address = values.address ?? '';
  if (server) {
    address = fillServer(server, values.variables);
    const left = /\{([^{}]*)\}/.exec(address);
    if (left) return { problem: `The server address has {${left[1]}} in it, and nothing fills it in.` };
  }
  const checked = checkServer(address);
  if ('problem' in checked) return checked;
  const base = new URL(checked.url);

  // The parameters. A web page can't set cookies for another site, so cookie parameters are left to the curl sample.
  const given = values.parameters ?? {};
  /** @type {string[]} */
  const missing = [];
  /** @type {Map<string, string>} */
  const pathValues = new Map();
  /** @type {string[]} */
  const query = [];
  /** @type {string[]} */
  const shownQuery = [];
  const headers = new Headers();
  for (const parameter of op.parameters) {
    if (parameter.in === 'cookie') continue;
    const read = readParameter(parameter, own(given[parameter.in], parameter.name));
    if ('problem' in read) return read;
    if (read.value === undefined) {
      if (parameter.required) missing.push(parameter.name);
      continue;
    }
    if (parameter.in === 'path') {
      pathValues.set(parameter.name, pathValue(parameter, read.value, read.asText));
    } else if (parameter.in === 'query') {
      const parts = queryParts(parameter, read.value, read.asText);
      query.push(...parts);
      shownQuery.push(...parts);
    } else {
      const problem = addHeader(headers, parameter.name, headerValue(parameter, read.value, read.asText), `The value for “${parameter.name}”`);
      if (problem) return problem;
    }
  }
  if (missing.length > 0) return { problem: fillIn(missing) };
  let path = op.path.replace(/\{([^{}]*)\}/g, (whole, /** @type {string} */ name) => pathValues.get(name) ?? encode(whole));
  if (!path.startsWith('/')) path = `/${path}`;

  // Sign-in.
  if (op.security.length > 0) {
    const chosen = op.security[values.signIn ?? defaultSignIn(op)];
    if (!chosen) return { problem: 'Choose a way to sign in.' };
    for (const scheme of chosen) {
      const problem = addSignIn(scheme, own(values.credentials, scheme.name) ?? {}, headers, query, shownQuery);
      if (problem) return problem;
    }
  }

  // The body.
  /** @type {BodyInit | undefined} */
  let body;
  if (op.body) {
    const read = requestBody(op.body, values.body, headers);
    if ('problem' in read) return read;
    body = read.body;
    if (body !== undefined && (method === 'GET' || method === 'HEAD')) return { problem: `A browser can't send a body with a ${method} request.`, useCurl: true };
  }

  // The address: the server's, then the path, then the query.
  // The look-behind keeps this quick on a long run of slashes that isn't at the end.
  const basePath = base.pathname.replace(/(?<!\/)\/+$/, '');
  const ownQuery = base.search.slice(1);
  const search = [ownQuery, ...query].filter(Boolean).join('&');
  /** @type {URL} */
  let target;
  try {
    target = new URL(`${base.origin}${basePath}${path}${search ? `?${search}` : ''}`);
  } catch {
    return { problem: "The request's address isn't valid." };
  }
  // The path can't take the request to another host, as an `@` in it could.
  if (target.origin !== base.origin || target.username || target.password) {
    return { problem: "The operation's path would send the request to another address, so the panel won't send it." };
  }
  const shownSearch = [ownQuery, ...shownQuery].filter(Boolean).join('&');
  const display = `${target.origin}${target.pathname}${shownSearch ? `?${shownSearch}` : ''}`;

  /** @type {BuiltRequest['init']} */
  // A redirect isn't followed: the sign-in values would go on to wherever it points.
  const init = { method, headers, mode: 'cors', credentials: 'omit', redirect: 'manual', cache: 'no-store' };
  if (body !== undefined) init.body = body;
  return { url: target.href, display, init };
}

/**
 * Builds the POST a GraphQL panel sends, or says why it can't be sent: the query and its variables
 * as JSON, to the operation's address or one typed in, with the headers filled in. A header with
 * no value isn't sent. Header values go only into the request's headers.
 * @param {TryItGraphQl} op
 * @param {TryItValues} [values]
 * @returns {BuiltRequest | Problem}
 */
export function buildGraphQlRequest(op, values = {}) {
  const checked = checkServer((values.server ?? 0) >= 0 ? op.url : (values.address ?? ''));
  if ('problem' in checked) return checked;
  const query = values.query ?? op.query;
  if (query.trim() === '') return { problem: 'Write a query to send.' };
  const typed = (values.queryVariables ?? op.variables).trim();
  /** @type {Record<string, unknown> | undefined} */
  let variables;
  if (typed !== '') {
    /** @type {unknown} */
    let read;
    try {
      read = JSON.parse(typed);
    } catch (error) {
      return { problem: `The variables aren't valid JSON: ${error instanceof Error ? error.message : 'they could not be read'}.` };
    }
    if (!isRecord(read)) return { problem: 'Write the variables as a JSON object, such as {"id": "1"}.' };
    variables = read;
  }
  const headers = new Headers();
  for (const header of values.headers ?? []) {
    const key = header.name.trim();
    if (key === '' || header.value.trim() === '') continue;
    const problem = addHeader(headers, key, header.value.trim(), `The value for “${key}”`);
    if (problem) return problem;
  }
  headers.set('Content-Type', 'application/json');
  if (!headers.has('Accept')) headers.set('Accept', 'application/graphql-response+json, application/json');
  const body = JSON.stringify(variables === undefined ? { query } : { query, variables });
  const url = new URL(checked.url);
  /** @type {BuiltRequest['init']} */
  // A redirect isn't followed: the headers would go on to wherever it points.
  const init = { method: 'POST', headers, body, mode: 'cors', credentials: 'omit', redirect: 'manual', cache: 'no-store' };
  return { url: url.href, display: `${url.origin}${url.pathname}${url.search}`, init };
}

/**
 * A parameter's value as filled in, read for its type: a list from values separated by commas (or
 * a JSON list), an object from JSON. Empty means it isn't sent.
 * @param {TryItParameter} parameter
 * @param {unknown} raw
 * @returns {{ value?: unknown, asText?: boolean } | Problem}
 */
function readParameter(parameter, raw) {
  if (raw === undefined || raw === null || raw === '') return {};
  if (parameter.mediaType) return { value: typeof raw === 'string' ? raw : JSON.stringify(raw), asText: true };
  if (parameter.type === 'array') {
    if (Array.isArray(raw)) return raw.length > 0 ? { value: raw } : {};
    const text = String(raw).trim();
    if (text.startsWith('[')) {
      const list = jsonList(text);
      if (!list) return { problem: `Write “${parameter.name}” as values separated by commas, or as a JSON list.` };
      return list.length > 0 ? { value: list } : {};
    }
    const items = text.split(',').map((item) => item.trim()).filter((item) => item !== '');
    return items.length > 0 ? { value: items } : {};
  }
  if (parameter.type === 'object') {
    if (isRecord(raw)) return { value: raw };
    const text = String(raw).trim();
    if (text === '') return {};
    /** @type {unknown} */
    let value;
    try {
      value = JSON.parse(text);
    } catch {
      // Answered below.
    }
    return isRecord(value) ? { value } : { problem: `Write “${parameter.name}” as a JSON object, such as {"name": "value"}.` };
  }
  return { value: typeof raw === 'string' ? raw : scalar(raw) };
}

/**
 * A path parameter's value in its style (`simple`, `label` or `matrix`), percent-encoded.
 * @param {TryItParameter} parameter
 * @param {unknown} value
 * @param {boolean} [asText]
 */
function pathValue(parameter, value, asText) {
  if (asText) return encode(String(value));
  const name = encode(parameter.name);
  const { explode } = parameter;
  const items = Array.isArray(value) ? value.map((item) => encode(scalar(item))) : undefined;
  const pairs = isRecord(value) ? Object.entries(value).map(([key, inner]) => [encode(key), encode(scalar(inner))]) : undefined;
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
 * A query parameter as percent-encoded `name=value` parts, in its style: `form`, `spaceDelimited`,
 * `pipeDelimited` or `deepObject`, exploded or not.
 * @param {TryItParameter} parameter
 * @param {unknown} value
 * @param {boolean} [asText]
 * @returns {string[]}
 */
function queryParts(parameter, value, asText) {
  const name = encode(parameter.name);
  /** @param {unknown} inner */
  const valueOf = (inner) => encodeValue(scalar(inner), parameter.allowReserved);
  if (asText) return [`${name}=${valueOf(value)}`];
  const separator = parameter.style === 'spaceDelimited' ? '%20' : parameter.style === 'pipeDelimited' ? '%7C' : ',';
  if (Array.isArray(value)) {
    if (value.length === 0) return [];
    if (parameter.explode) return value.map((item) => `${name}=${valueOf(item)}`);
    return [`${name}=${value.map(valueOf).join(separator)}`];
  }
  if (isRecord(value)) {
    if (parameter.style === 'deepObject') return deepParts(name, value, valueOf);
    const pairs = Object.entries(value).map(([key, inner]) => [encode(key), valueOf(inner)]);
    if (parameter.explode) return pairs.map(([key, inner]) => `${key}=${inner}`);
    return [`${name}=${pairs.flat().join(separator)}`];
  }
  return [`${name}=${valueOf(value)}`];
}

/**
 * An object as `name[key]=value` parts, objects inside it as `name[key][inner]=value`.
 * @param {string} prefix
 * @param {Record<string, unknown>} value
 * @param {(inner: unknown) => string} valueOf
 * @param {string[]} [parts]
 */
function deepParts(prefix, value, valueOf, parts = []) {
  for (const [key, inner] of Object.entries(value)) {
    const name = `${prefix}%5B${encode(key)}%5D`;
    if (isRecord(inner)) deepParts(name, inner, valueOf, parts);
    else if (Array.isArray(inner)) for (const item of inner) parts.push(`${name}=${valueOf(item)}`);
    else parts.push(`${name}=${valueOf(inner)}`);
  }
  return parts;
}

/**
 * A header's value, in the `simple` style.
 * @param {TryItParameter} parameter
 * @param {unknown} value
 * @param {boolean} [asText]
 */
function headerValue(parameter, value, asText) {
  if (asText) return String(value);
  if (Array.isArray(value)) return value.map(scalar).join(',');
  if (isRecord(value)) return Object.entries(value).map(([key, inner]) => `${key}${parameter.explode ? '=' : ','}${scalar(inner)}`).join(',');
  return scalar(value);
}

/**
 * Adds a header, or says why it can't be sent. The message never holds the value.
 * @param {Headers} headers
 * @param {string} name
 * @param {string} value
 * @param {string} what What the value is, for the message, such as `The token for “bearer”`.
 * @returns {Problem | undefined}
 */
function addHeader(headers, name, value, what) {
  if (!HEADER_NAME.test(name)) return { problem: `“${name}” isn't a header name a browser can send.`, useCurl: true };
  try {
    headers.append(name, value);
  } catch {
    return { problem: `${what} can't go in a header: it must be one line of plain text.` };
  }
  return undefined;
}

/**
 * Adds one sign-in scheme's values to the request.
 * @param {TryItScheme} scheme
 * @param {Credentials} given
 * @param {Headers} headers
 * @param {string[]} query
 * @param {string[]} shownQuery
 * @returns {Problem | undefined}
 */
function addSignIn(scheme, given, headers, query, shownQuery) {
  const blocked = blockedSignIn(scheme);
  if (blocked) return { problem: blocked, useCurl: true };
  const name = `“${scheme.name}”`;
  /** @param {string} value */
  const authorization = (value) => (headers.has('Authorization') ? undefined : addHeader(headers, 'Authorization', value, `The sign-in for ${name}`));
  const token = (given.token ?? '').trim();
  switch (scheme.type) {
    case 'http': {
      const kind = scheme.scheme.toLowerCase();
      if (kind === 'basic') {
        const user = (given.username ?? '').trim();
        if (!user) return { problem: `Fill in the user name for ${name}.` };
        return authorization(`Basic ${base64(`${user}:${given.password ?? ''}`)}`);
      }
      if (!token) return { problem: `Fill in the token for ${name}.` };
      const word = kind === '' || kind === 'bearer' || !HEADER_NAME.test(kind) ? 'Bearer' : `${kind.charAt(0).toUpperCase()}${kind.slice(1)}`;
      return authorization(`${word} ${token}`);
    }
    case 'oauth2':
    case 'openIdConnect':
      if (!token) return { problem: `Fill in the token for ${name}.` };
      return authorization(`Bearer ${token}`);
    case 'apiKey': {
      const key = (given.key ?? '').trim();
      if (!key) return { problem: `Fill in the API key for ${name}.` };
      if (scheme.in === 'query') {
        query.push(`${encode(scheme.parameter)}=${encode(key)}`);
        shownQuery.push(`${encode(scheme.parameter)}=${HIDDEN}`);
        return undefined;
      }
      return addHeader(headers, scheme.parameter, key, `The API key for ${name}`);
    }
  }
  return undefined;
}

/**
 * The request body for the chosen media type.
 * @param {TryItBody} spec
 * @param {BodyValue | undefined} value
 * @param {Headers} headers
 * @returns {{ body?: BodyInit } | Problem}
 */
function requestBody(spec, value, headers) {
  const media = (value && spec.content.find((candidate) => candidate.type === value.type)) ?? spec.content[0];
  /** @type {{ body?: BodyInit } | Problem} */
  const empty = spec.required ? { problem: "Fill in the body: it's required." } : {};
  if (!media || !value) return empty;
  // A type such as `image/*` says what is allowed, not what is sent.
  const type = media.type.includes('*') ? '' : media.type;
  /** @param {string} contentType */
  const setType = (contentType) => {
    if (!contentType) return undefined;
    try {
      headers.set('Content-Type', contentType);
    } catch {
      return { problem: `“${contentType}” can't be sent as a media type.` };
    }
    return undefined;
  };
  switch (media.kind) {
    case 'form': {
      const form = new URLSearchParams();
      let count = 0;
      const problem = eachField(media, value.fields ?? [], (name, item) => {
        if (typeof item !== 'string') return;
        form.append(name, item);
        count++;
      });
      if (problem) return problem;
      return count > 0 ? { body: form } : empty;
    }
    case 'multipart': {
      const form = new FormData();
      let count = 0;
      const problem = eachField(media, value.fields ?? [], (name, item) => {
        form.append(name, item);
        count++;
      });
      if (problem) return problem;
      return count > 0 ? { body: form } : empty;
    }
    default: {
      if (value.file) {
        const problem = setType(type || value.file.type);
        return problem ?? { body: value.file };
      }
      const text = value.text ?? '';
      if (text.trim() === '') return empty;
      if (media.kind === 'json') {
        try {
          JSON.parse(text);
        } catch (error) {
          return { problem: `The body isn't valid JSON: ${error instanceof Error ? error.message : 'it could not be read'}.` };
        }
      }
      const problem = setType(type);
      return problem ?? { body: text };
    }
  }
}

/**
 * Adds each filled-in field of a form or multipart body, a list once per item, and says which
 * required fields are empty.
 * @param {TryItMedia} media
 * @param {BodyField[]} fields
 * @param {(name: string, value: string | Blob) => void} add
 * @returns {Problem | undefined}
 */
function eachField(media, fields, add) {
  /** @type {Set<string>} */
  const filled = new Set();
  for (const { name, value } of fields) {
    if (name === '') continue;
    const spec = media.fields?.find((field) => field.name === name);
    for (const item of Array.isArray(value) ? value : [value]) {
      if (typeof item !== 'string') {
        add(name, item);
        filled.add(name);
        continue;
      }
      if (item === '') continue;
      const list = spec?.type === 'array' && item.trim().startsWith('[') ? jsonList(item) : undefined;
      for (const part of list ?? [item]) add(name, scalar(part));
      filled.add(name);
    }
  }
  const missing = (media.fields ?? []).filter((field) => field.required && !filled.has(field.name)).map((field) => field.name);
  return missing.length > 0 ? { problem: fillIn(missing) } : undefined;
}

// ---- Showing the answer --------------------------------------------------------------------------

/**
 * How to show a response body: its text (JSON pretty-printed), or a note saying what it is.
 * @param {string} contentType The answer's Content-Type, `''` when it has none.
 * @param {Uint8Array} bytes The body, or its start when `truncated`.
 * @param {boolean} [truncated] Whether the body is longer than `bytes`.
 * @returns {{ text?: string, note?: string }}
 */
export function formatBody(contentType, bytes, truncated = false) {
  const type = mediaType(contentType);
  if (bytes.length === 0 && !truncated) return { note: 'No body.' };
  const size = `${formatSize(bytes.length)}${truncated ? ' or more' : ''}`;
  const text = isTextType(type) ? decode(bytes, contentType, false, truncated) : isBinaryType(type) ? undefined : decode(bytes, contentType, true, truncated);
  if (text === undefined) return { note: `A binary body (${type || 'no type given'}, ${size}), not shown.` };
  if (truncated) return { text, note: `Showing the first ${formatSize(bytes.length)}: the body is longer.` };
  if (/[/+]json$/.test(type)) {
    try {
      return { text: JSON.stringify(JSON.parse(text), null, 2) };
    } catch {
      return { text, note: "It isn't valid JSON, so it's shown as it came." };
    }
  }
  return { text };
}

/**
 * Whether a media type is text.
 * @param {string} type
 */
export function isTextType(type) {
  const t = mediaType(type);
  return (
    t.startsWith('text/') ||
    /[/+]json$/.test(t) ||
    /[/+]xml$/.test(t) ||
    /^application\/(javascript|ecmascript|x-www-form-urlencoded|ya?ml|x-ya?ml|graphql|x-ndjson|jsonl|csv|sql)$/.test(t)
  );
}

/** @param {string} type */
function isBinaryType(type) {
  return /^(image|audio|video|font|model)\//.test(type) || /^application\/(octet-stream|pdf|zip|gzip|x-gzip|x-tar|x-7z-compressed|wasm|x-protobuf|protobuf|vnd\.ms-excel|msword)$/.test(type);
}

/** @param {string} contentType */
function mediaType(contentType) {
  return (contentType.split(';')[0] ?? '').trim().toLowerCase();
}

/**
 * Text from bytes in the answer's charset. `strict`: `undefined` unless they are clearly text.
 * @param {Uint8Array} bytes
 * @param {string} contentType
 * @param {boolean} strict
 * @param {boolean} truncated
 * @returns {string | undefined}
 */
function decode(bytes, contentType, strict, truncated) {
  const charset = /;\s*charset="?([^";\s]+)/i.exec(contentType)?.[1] ?? 'utf-8';
  /** @type {TextDecoder} */
  let decoder;
  try {
    decoder = new TextDecoder(charset, { fatal: strict });
  } catch {
    decoder = new TextDecoder('utf-8', { fatal: strict });
  }
  try {
    // A cut-off body may end part way through a character: `stream` leaves that part out.
    const text = decoder.decode(bytes, { stream: truncated });
    if (strict && /[\u0000-\u0008\u000e-\u001f]/.test(text)) return undefined;
    return text;
  } catch {
    return undefined;
  }
}

/** @param {number} bytes */
function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${Number((bytes / 1024).toFixed(1))} KB`;
  return `${Number((bytes / 1024 / 1024).toFixed(1))} MB`;
}

/** @param {number} ms */
function formatTime(ms) {
  return ms < 1000 ? `${Math.round(ms)} ms` : `${Number((ms / 1000).toFixed(2))} s`;
}

// ---- Small helpers -------------------------------------------------------------------------------

/**
 * A value of a record's own, so names such as `constructor` don't find what every object has.
 * @template T
 * @param {Record<string, T> | undefined} record
 * @param {string} key
 * @returns {T | undefined}
 */
function own(record, key) {
  return record && Object.hasOwn(record, key) ? record[key] : undefined;
}

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * A JSON list read from text, or `undefined` when the text isn't one.
 * @param {string} text
 * @returns {unknown[] | undefined}
 */
function jsonList(text) {
  try {
    const value = JSON.parse(text);
    return Array.isArray(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

/**
 * A value as text: strings as they are, lists and objects as JSON.
 * @param {unknown} value
 */
function scalar(value) {
  if (typeof value === 'string') return value;
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

/** @param {string} text */
function encode(text) {
  return encodeURIComponent(text.toWellFormed());
}

/**
 * A query value, percent-encoded. `allowReserved` leaves the reserved characters that can't
 * break the query (`:/?[]@$,;`) as they are.
 * @param {string} text
 * @param {boolean} allowReserved
 */
function encodeValue(text, allowReserved) {
  const encoded = encode(text);
  return allowReserved ? encoded.replace(/%(3A|2F|3F|5B|5D|40|24|2C|3B)/gi, (ch) => decodeURIComponent(ch)) : encoded;
}

/**
 * Text as base64, from its UTF-8 bytes.
 * @param {string} text
 */
function base64(text) {
  let binary = '';
  for (const byte of new TextEncoder().encode(text.toWellFormed())) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/** @param {string[]} names */
function fillIn(names) {
  const quoted = names.map((name) => `“${name}”`);
  const list = quoted.length === 1 ? quoted[0] : `${quoted.slice(0, -1).join(', ')} and ${quoted.at(-1)}`;
  return `Fill in ${list}: ${names.length === 1 ? "it's" : "they're"} required.`;
}

/**
 * An address short enough for a message, without any user name or password in it.
 * @param {string} text
 */
function shorten(text) {
  const safe = text.replace(/\/\/[^/?#]*@/, '//…@');
  return safe.length > 80 ? `${safe.slice(0, 79)}…` : safe;
}

// ---- The panel -----------------------------------------------------------------------------------

/**
 * Makes an element. Attribute names and values here are this script's own: text from the API
 * file or the answer only goes in as text children, or through `value` and `textContent`.
 * @template {keyof HTMLElementTagNameMap} K
 * @param {K} tag
 * @param {Record<string, string | boolean>} [attributes]
 * @param {...(Node | string)} children
 * @returns {HTMLElementTagNameMap[K]}
 */
function h(tag, attributes = {}, ...children) {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    if (value !== false) element.setAttribute(name, value === true ? '' : value);
  }
  element.append(...children);
  return element;
}

/**
 * @param {string} value
 * @param {string} label
 */
function option(value, label) {
  const element = document.createElement('option');
  element.value = value;
  element.textContent = label;
  return element;
}

/**
 * A field: its label, its control and a hint under it.
 * @param {(Node | string)[]} label
 * @param {HTMLElement} control
 * @param {(Node | string)[]} [hint]
 * @param {boolean} [wide] Whether it takes the whole row.
 */
function field(label, control, hint = [], wide = false) {
  const row = h('div', { class: wide ? 'try-it-field try-it-wide' : 'try-it-field' }, h('label', { for: control.id }, ...label), control);
  if (hint.length > 0) {
    const id = `${control.id}-hint`;
    control.setAttribute('aria-describedby', id);
    row.append(h('p', { id, class: 'try-it-hint' }, ...hint));
  }
  return row;
}

/**
 * A field's label: its name, its type, and whether it's required or deprecated.
 * @param {string} name
 * @param {string} [type]
 * @param {{ required?: boolean, deprecated?: boolean }} [tags]
 */
function labelFor(name, type = '', tags = {}) {
  /** @type {(Node | string)[]} */
  const parts = [h('span', { class: 'try-it-name' }, name)];
  if (type) parts.push(h('span', { class: 'try-it-type' }, type));
  if (tags.required) parts.push(h('span', { class: 'type-tag type-tag-required' }, 'required'));
  if (tags.deprecated) parts.push(h('span', { class: 'type-tag type-tag-deprecated' }, 'deprecated'));
  return parts;
}

/** @param {TryItParameter | TryItField} item */
function typeText(item) {
  if (item.type === 'array') return `${('itemType' in item && item.itemType) || 'value'}[]`;
  const format = 'format' in item ? item.format : undefined;
  return format ? `${item.type || 'value'} (${format})` : item.type;
}

/**
 * Text pointing to the operation's curl sample, which can do what a browser can't.
 * @param {string} curl The curl sample's element id, `''` when there is none.
 * @returns {(Node | string)[]}
 */
function curlHint(curl) {
  if (!curl) return ['Try it with curl instead.'];
  return ['Try the ', h('a', { href: `#${encodeURIComponent(curl)}` }, 'curl sample'), ' instead.'];
}

/** Turns each "Try it" section on the page into a panel. */
function setupTryIt() {
  let count = 0;
  for (const section of document.querySelectorAll('section.try-it')) {
    if (!(section instanceof HTMLElement) || section.dataset.ready !== undefined) continue;
    section.dataset.ready = '';
    /** @type {unknown} */
    let data;
    try {
      data = JSON.parse(section.querySelector('script.try-it-data')?.textContent ?? '');
    } catch {
      continue; // Without its data the panel stays hidden.
    }
    const id = `try-it-${count + 1}`;
    if (isGraphQl(data)) {
      const op = data;
      mountPanel(section, 'Send this query from your browser', () => buildGraphQlForm(op, id));
    } else if (isOperation(data)) {
      const op = data;
      const curlId = section.dataset.curl ?? '';
      const curl = curlId && document.getElementById(curlId) ? curlId : '';
      mountPanel(section, 'Send this request from your browser', () => buildForm(op, id, curl));
    } else {
      continue;
    }
    count++;
  }
}

/**
 * Whether data has the shape of a `TryItGraphQl`.
 * @param {unknown} data
 * @returns {data is TryItGraphQl}
 */
function isGraphQl(data) {
  return isRecord(data) && data.kind === 'graphql' && typeof data.url === 'string' && typeof data.query === 'string' && typeof data.variables === 'string';
}

/**
 * Whether data has the shape of a `TryItOperation`, as far as the panel relies on it.
 * @param {unknown} data
 * @returns {data is TryItOperation}
 */
function isOperation(data) {
  if (!isRecord(data) || typeof data.method !== 'string' || typeof data.path !== 'string') return false;
  if (!Array.isArray(data.servers) || !Array.isArray(data.parameters) || !Array.isArray(data.security)) return false;
  const servers = data.servers.every((server) => isRecord(server) && typeof server.url === 'string' && Array.isArray(server.variables));
  const parameters = data.parameters.every((parameter) => isRecord(parameter) && typeof parameter.name === 'string' && PLACES.includes(/** @type {ParameterIn} */ (parameter.in)));
  const security = data.security.every((option) => Array.isArray(option) && option.every((scheme) => isRecord(scheme) && typeof scheme.name === 'string' && typeof scheme.type === 'string'));
  const body = data.body === undefined || (isRecord(data.body) && Array.isArray(data.body.content) && data.body.content.every((media) => isRecord(media) && typeof media.type === 'string'));
  return servers && parameters && security && body;
}

/**
 * Puts the "Try it" toggle in a section and shows it. The form is built when it is first opened.
 * @param {HTMLElement} section
 * @param {string} sub The words beside "Try it".
 * @param {() => HTMLFormElement} makeForm
 */
function mountPanel(section, sub, makeForm) {
  const details = h(
    'details',
    { class: 'try-it-panel' },
    h('summary', {}, h('span', { class: 'try-it-toggle' }, 'Try it'), h('span', { class: 'try-it-sub' }, sub)),
  );
  details.addEventListener('toggle', () => {
    if (!details.open || details.querySelector('.try-it-form, .try-it-broken')) return;
    try {
      details.append(makeForm());
    } catch {
      details.append(h('p', { class: 'try-it-note try-it-broken' }, "This panel couldn't be made from the API file."));
    }
  });
  section.append(details);
  section.hidden = false;
}

/**
 * Makes ids for a panel's fields: `try-it-1-1`, `try-it-1-2`…
 * @param {string} id
 * @returns {() => string}
 */
function idsFrom(id) {
  let n = 0;
  return () => `${id}-${++n}`;
}

/**
 * An OpenAPI operation's form.
 * @param {TryItOperation} op
 * @param {string} id
 * @param {string} curl
 */
function buildForm(op, id, curl) {
  const next = idsFrom(id);
  const parts = [serverPart(op, next), signInPart(op, next, curl), ...parameterParts(op, next, curl), bodyPart(op, next)];
  return requestForm(parts, (values) => buildRequest(op, values), op.method.toUpperCase(), curl);
}

/**
 * A GraphQL operation's form: the address, the query and its variables, and headers.
 * @param {TryItGraphQl} op
 * @param {string} id
 */
function buildGraphQlForm(op, id) {
  const next = idsFrom(id);
  const parts = [serverPart({ servers: [{ url: op.url, variables: [] }] }, next), queryPart(op, next), headerPart(next)];
  return requestForm(parts, (values) => buildGraphQlRequest(op, values), 'POST', '');
}

/**
 * The panel's form: its parts, then where the request will go, the Send button and the answer.
 * @param {(Part | undefined)[]} parts
 * @param {(values: TryItValues) => BuiltRequest | Problem} build
 * @param {string} method Shown before the address while the request can't be sent yet.
 * @param {string} curl The curl sample's element id, `''` when there is none.
 */
function requestForm(parts, build, method, curl) {
  /** Each part of the form adds what it holds to the values. @type {((values: TryItValues) => void)[]} */
  const readers = [];
  const read = () => {
    /** @type {TryItValues} */
    const values = {};
    for (const reader of readers) reader(values);
    return values;
  };

  // No field has a `name`, and a "dialog" form outside a dialog goes nowhere, so the form can never
  // send its fields as part of this page's address.
  const form = h('form', { class: 'try-it-form', method: 'dialog', novalidate: true });
  for (const part of parts) {
    if (!part) continue;
    form.append(part.element);
    readers.push(part.read);
  }

  const preview = h('p', { class: 'try-it-preview' });
  const send = h('button', { type: 'submit', class: 'try-it-button try-it-send' }, 'Send');
  const cancel = h('button', { type: 'button', class: 'try-it-button', hidden: true }, 'Cancel');
  const status = h('p', { class: 'try-it-status', role: 'status' });
  const answer = h('div', { class: 'try-it-answer', hidden: true });
  form.append(preview, h('div', { class: 'try-it-actions' }, send, cancel), h('div', { class: 'try-it-result' }, status, answer));

  // The address it will go to, as the reader fills the form in.
  let scheduled = false;
  const update = () => {
    scheduled = false;
    const built = build(read());
    // A problem the status line already shows after a send isn't repeated here.
    preview.hidden = 'problem' in built && status.dataset.kind === 'problem' && (status.textContent ?? '').startsWith(built.problem);
    if ('problem' in built) {
      preview.replaceChildren(h('span', { class: 'try-it-method' }, method), ' ', h('span', { class: 'try-it-wait' }, built.problem));
    } else {
      preview.replaceChildren(h('span', { class: 'try-it-method' }, built.init.method), ' ', h('span', { class: 'try-it-url' }, built.display));
    }
  };
  const schedule = () => {
    if (scheduled) return;
    scheduled = true;
    queueMicrotask(update);
  };
  form.addEventListener('input', schedule);
  form.addEventListener('change', schedule);

  /** @type {AbortController | undefined} */
  let controller;
  cancel.addEventListener('click', () => controller?.abort('cancel'));

  /**
   * Shows a message in the status line.
   * @param {(Node | string)[]} message
   * @param {string} kind
   */
  const say = (message, kind) => {
    status.dataset.kind = kind;
    status.replaceChildren(...message);
    update();
  };
  update();

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (controller) return;
    const built = build(read());
    answer.hidden = true;
    answer.replaceChildren();
    if ('problem' in built) {
      say(built.useCurl ? [built.problem, ' ', ...curlHint(curl)] : [built.problem], 'problem');
      return;
    }
    const mine = new AbortController();
    controller = mine;
    const timer = setTimeout(() => mine.abort('timeout'), TIMEOUT_MS);
    send.setAttribute('aria-disabled', 'true');
    cancel.hidden = false;
    say(['Sending…'], 'busy');
    const started = performance.now();
    /** @type {Response | undefined} */
    let response;
    try {
      response = await fetch(built.url, { ...built.init, signal: mine.signal });
      if (response.type === 'opaqueredirect') {
        say(["The API answered with a redirect to another address. The panel doesn't follow redirects, so sign-in values only ever go to the server chosen. ", ...curlHint(curl)], 'problem');
        return;
      }
      const body = await readSome(response, MAX_BODY_BYTES);
      showAnswer(response, body.bytes, body.truncated, performance.now() - started);
    } catch {
      const why = mine.signal.aborted ? mine.signal.reason : '';
      if (why === 'cancel') say(['Cancelled.'], 'problem');
      else if (why === 'timeout') say([`No answer within ${TIMEOUT_MS / 1000} seconds, so the request was stopped. `, ...curlHint(curl)], 'problem');
      else if (response) showAnswer(response, new Uint8Array(0), false, performance.now() - started, 'The answer stopped before its body was complete.');
      else {
        say(['No answer came back. The API may not allow requests from this site (CORS), or it may be offline or unreachable. ', ...curlHint(curl)], 'problem');
      }
    } finally {
      clearTimeout(timer);
      controller = undefined;
      send.removeAttribute('aria-disabled');
      if (document.activeElement === cancel) send.focus();
      cancel.hidden = true;
    }
  });

  /**
   * @param {Response} response
   * @param {Uint8Array} bytes
   * @param {boolean} truncated
   * @param {number} ms
   * @param {string} [broken]
   */
  const showAnswer = (response, bytes, truncated, ms, broken) => {
    const reason = response.statusText || REASONS[response.status] || '';
    const code = h('span', { class: 'try-it-code', 'data-range': String(Math.floor(response.status / 100)) }, `${response.status}${reason ? ` ${reason}` : ''}`);
    say([code, h('span', { class: 'try-it-time' }, ` · ${formatTime(ms)}`)], 'answer');

    const lines = [...response.headers].map(([name, value]) => `${name}: ${value}`);
    const headers = h(
      'details',
      { class: 'try-it-headers' },
      h('summary', {}, `Headers (${lines.length})`),
      h('p', { class: 'try-it-hint' }, 'Only the headers the API lets this page read (through CORS) show here.'),
    );
    if (lines.length > 0) headers.append(codeBlock(lines.join('\n'), 'Response headers'));

    const shown = broken ? { note: broken } : formatBody(response.headers.get('Content-Type') ?? '', bytes, truncated);
    const body = h('div', { class: 'try-it-body' }, h('p', { class: 'try-it-label' }, 'Body'));
    if (shown.note) body.append(h('p', { class: 'try-it-hint' }, shown.note));
    if (shown.text !== undefined) body.append(codeBlock(shown.text, 'Response body'));
    answer.replaceChildren(headers, body);
    answer.hidden = false;
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    status.scrollIntoView({ block: 'nearest', behavior: still ? 'auto' : 'smooth' });
  };

  return form;
}

/**
 * A scrollable block of text, which the keyboard can reach to scroll it.
 * @param {string} text
 * @param {string} label
 */
function codeBlock(text, label) {
  const code = document.createElement('code');
  code.textContent = text;
  return h('pre', { class: 'try-it-code-block', tabindex: '0', 'aria-label': label }, code);
}

/**
 * Reads at most `limit` bytes of a body.
 * @param {Response} response
 * @param {number} limit
 */
async function readSome(response, limit) {
  const reader = response.body?.getReader();
  if (!reader) return { bytes: new Uint8Array(0), truncated: false };
  /** @type {Uint8Array[]} */
  const chunks = [];
  let size = 0;
  let truncated = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.length;
    if (size > limit) {
      truncated = true;
      reader.cancel().catch(() => {});
      break;
    }
  }
  const bytes = new Uint8Array(Math.min(size, limit));
  let at = 0;
  for (const chunk of chunks) {
    const part = chunk.subarray(0, bytes.length - at);
    bytes.set(part, at);
    at += part.length;
    if (at >= bytes.length) break;
  }
  return { bytes, truncated };
}

/**
 * @typedef {{ element: HTMLElement, read: (values: TryItValues) => void }} Part
 */

/**
 * The server: a choice of the operation's servers, their variables, and another address.
 * @param {{ servers: TryItServer[] }} op
 * @param {() => string} next
 * @returns {Part}
 */
function serverPart(op, next) {
  const fieldset = h('fieldset', { class: 'try-it-group' }, h('legend', {}, 'Server'));
  const address = h('input', { id: next(), type: 'url', class: 'try-it-input', autocomplete: 'off', spellcheck: 'false' });
  address.placeholder = 'https://api.example.com';
  const addressRow = field(['Address'], address, ['A full https:// address, or http://localhost for testing.'], true);
  const variables = h('div', { class: 'try-it-fields' });
  /** @type {[string, HTMLInputElement | HTMLSelectElement][]} */
  let variableInputs = [];
  /** @type {HTMLSelectElement | undefined} */
  let chooser;

  const showVariables = () => {
    const server = chooser && chooser.value !== 'other' ? op.servers[Number(chooser.value)] : undefined;
    variableInputs = [];
    for (const variable of server?.variables ?? []) {
      /** @type {HTMLInputElement | HTMLSelectElement} */
      let control;
      if (variable.enum && variable.enum.length > 0) {
        control = h('select', { id: next(), class: 'try-it-input' });
        for (const value of variable.enum) control.append(option(value, value));
        control.value = variable.enum.includes(variable.default) ? variable.default : (variable.enum[0] ?? '');
      } else {
        control = h('input', { id: next(), type: 'text', class: 'try-it-input', autocomplete: 'off', spellcheck: 'false' });
        control.value = variable.default;
      }
      variableInputs.push([variable.name, control]);
    }
    variables.replaceChildren(...variableInputs.map(([name, control]) => field(labelFor(name), control)));
    variables.hidden = variableInputs.length === 0;
    addressRow.hidden = Boolean(chooser && chooser.value !== 'other');
  };

  if (op.servers.length > 0) {
    chooser = h('select', { id: next(), class: 'try-it-input' });
    op.servers.forEach((server, i) => chooser?.append(option(String(i), server.description ? `${server.url} (${server.description})` : server.url)));
    chooser.append(option('other', 'Another address'));
    chooser.addEventListener('change', showVariables);
    fieldset.append(h('div', { class: 'try-it-fields' }, field(['Send to'], chooser, [], true)));
  }
  fieldset.append(variables, addressRow);
  showVariables();

  return {
    element: fieldset,
    read(values) {
      values.server = chooser && chooser.value !== 'other' ? Number(chooser.value) : -1;
      values.address = address.value;
      values.variables = Object.fromEntries(variableInputs.map(([name, control]) => [name, control.value]));
    },
  };
}

/**
 * Sign-in: a choice of the ways to sign in, and fields for the one chosen.
 * @param {TryItOperation} op
 * @param {() => string} next
 * @param {string} curl
 * @returns {Part | undefined}
 */
function signInPart(op, next, curl) {
  if (op.security.length === 0) return undefined;
  const fieldset = h('fieldset', { class: 'try-it-group' }, h('legend', {}, 'Sign-in'));
  /** @type {HTMLSelectElement | undefined} */
  let chooser;
  if (op.security.length > 1) {
    chooser = h('select', { id: next(), class: 'try-it-input' });
    op.security.forEach((schemes, i) => chooser?.append(option(String(i), schemes.length === 0 ? 'No sign-in' : schemes.map(schemeLabel).join(' and '))));
    chooser.value = String(defaultSignIn(op));
    fieldset.append(h('div', { class: 'try-it-fields' }, field(['Sign in with'], chooser, [], true)));
  }

  // One set of fields for each scheme, kept when the choice changes, so what was typed stays.
  /** @type {Map<string, { element: HTMLElement, read: () => Credentials }>} */
  const schemes = new Map();
  for (const choice of op.security) {
    for (const scheme of choice) if (!schemes.has(scheme.name)) schemes.set(scheme.name, schemeFields(scheme, next, curl));
  }
  const fields = h('div', { class: 'try-it-fields' }, ...[...schemes.values()].map((scheme) => scheme.element));
  const none = h('p', { class: 'try-it-hint' }, 'The request is sent without signing in.');
  fieldset.append(fields, none, h('p', { class: 'try-it-hint' }, "Sign-in values stay on this page. They aren't saved, and they're gone when you leave it."));

  const show = () => {
    const chosen = op.security[chooser ? Number(chooser.value) : 0] ?? [];
    for (const [name, scheme] of schemes) scheme.element.hidden = !chosen.some((candidate) => candidate.name === name);
    none.hidden = chosen.length > 0;
  };
  chooser?.addEventListener('change', show);
  show();

  return {
    element: fieldset,
    read(values) {
      values.signIn = chooser ? Number(chooser.value) : 0;
      values.credentials = Object.fromEntries([...schemes].map(([name, scheme]) => [name, scheme.read()]));
    },
  };
}

/** @param {TryItScheme} scheme */
function schemeLabel(scheme) {
  switch (scheme.type) {
    case 'http':
      return `${scheme.name} (${scheme.scheme.toLowerCase() === 'basic' ? 'user name and password' : `${scheme.scheme || 'bearer'} token`})`;
    case 'apiKey':
      return `${scheme.name} (API key in the ${scheme.in})`;
    case 'oauth2':
      return `${scheme.name} (OAuth 2 token)`;
    case 'openIdConnect':
      return `${scheme.name} (OpenID Connect token)`;
    case 'mutualTLS':
      return `${scheme.name} (client certificate)`;
  }
  return /** @type {{ name: string }} */ (scheme).name;
}

/**
 * The fields one sign-in scheme needs. Every one is `autocomplete="off"`, and secrets are
 * password fields, so the browser neither shows nor keeps them.
 * @param {TryItScheme} scheme
 * @param {() => string} next
 * @param {string} curl
 * @returns {{ element: HTMLElement, read: () => Credentials }}
 */
function schemeFields(scheme, next, curl) {
  const element = h('div', { class: 'try-it-scheme try-it-wide' });
  /** @param {'text' | 'password'} type */
  const input = (type) => h('input', { id: next(), type, class: 'try-it-input', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' });
  const blocked = blockedSignIn(scheme);
  if (blocked) {
    element.append(h('p', { class: 'try-it-note' }, blocked, ' ', ...curlHint(curl)));
    return { element, read: () => ({}) };
  }
  const named = h('span', { class: 'try-it-type' }, scheme.name);
  /** @type {(Node | string)[]} */
  const scopes = scheme.scopes.length > 0 ? [` It needs ${scheme.scopes.length === 1 ? 'the scope' : 'the scopes'} ${scheme.scopes.join(', ')}.`] : [];
  switch (scheme.type) {
    case 'http': {
      if (scheme.scheme.toLowerCase() === 'basic') {
        const user = input('text');
        const password = input('password');
        element.append(h('div', { class: 'try-it-fields' }, field(['User name ', named], user), field(['Password ', named.cloneNode(true)], password)));
        return { element, read: () => ({ username: user.value, password: password.value }) };
      }
      const token = input('password');
      const word = /^(|bearer)$/i.test(scheme.scheme) ? 'Bearer' : scheme.scheme;
      const format = scheme.bearerFormat ? `A ${scheme.bearerFormat} token, sent` : 'Sent';
      element.append(field(['Token ', named], token, [`${format} as “Authorization: ${word} …”.`, ...scopes], true));
      return { element, read: () => ({ token: token.value }) };
    }
    case 'oauth2':
    case 'openIdConnect': {
      const token = input('password');
      /** @type {string[]} */
      const where = [];
      if (scheme.type === 'oauth2') {
        const flow = scheme.flows.find((candidate) => candidate.tokenUrl || candidate.authorizationUrl);
        const from = flow?.tokenUrl ?? flow?.authorizationUrl;
        if (from) where.push(` Get one from ${from}.`);
      } else {
        where.push(` Its provider is described at ${scheme.url}.`);
      }
      element.append(field(['Access token ', named], token, ['Paste a token; it is sent as “Authorization: Bearer …”.', ...where, ...scopes], true));
      return { element, read: () => ({ token: token.value }) };
    }
    case 'apiKey': {
      const key = input('password');
      const where = scheme.in === 'query' ? `Sent in the query as “${scheme.parameter}”.` : `Sent in the “${scheme.parameter}” header.`;
      element.append(field(['API key ', named], key, [where, ...scopes], true));
      return { element, read: () => ({ key: key.value }) };
    }
  }
  return { element, read: () => ({}) };
}

/**
 * The parameters, a group for each place they go.
 * @param {TryItOperation} op
 * @param {() => string} next
 * @param {string} curl
 * @returns {Part[]}
 */
function parameterParts(op, next, curl) {
  const legends = { path: 'Path parameters', query: 'Query parameters', header: 'Headers', cookie: 'Cookies' };
  /** @type {Part[]} */
  const parts = [];
  for (const place of PLACES) {
    const parameters = op.parameters.filter((parameter) => parameter.in === place);
    if (parameters.length === 0) continue;
    const controls = parameters.map((parameter) => ({ parameter, control: parameterControl(parameter, next) }));
    const fieldset = h('fieldset', { class: 'try-it-group' }, h('legend', {}, legends[place]));
    if (place === 'cookie') {
      fieldset.append(h('p', { class: 'try-it-note' }, "A web page can't set cookies for another site, so these aren't sent. ", ...curlHint(curl)));
    }
    fieldset.append(
      h(
        'div',
        { class: 'try-it-fields' },
        ...controls.map(({ parameter, control }) => field(labelFor(parameter.name, typeText(parameter), parameter), control, parameterHint(parameter), parameter.type === 'object' || Boolean(parameter.mediaType))),
      ),
    );
    parts.push({
      element: fieldset,
      read(values) {
        values.parameters ??= {};
        values.parameters[place] = Object.fromEntries(controls.map(({ parameter, control }) => [parameter.name, control.value]));
      },
    });
  }
  return parts;
}

/**
 * A parameter's control: a choice for a list of values or true and false, else a text field. A
 * required parameter starts with its example; one that isn't shows it as a placeholder.
 * @param {TryItParameter} parameter
 * @param {() => string} next
 * @returns {HTMLInputElement | HTMLSelectElement}
 */
function parameterControl(parameter, next) {
  const start = startText(parameter.example, parameter.type, Boolean(parameter.mediaType));
  const disabled = parameter.in === 'cookie';
  const choices = parameter.mediaType || parameter.type === 'array' ? undefined : parameter.type === 'boolean' ? ['true', 'false'] : parameter.enum?.map(scalar);
  if (choices && choices.length > 0) {
    const select = h('select', { id: next(), class: 'try-it-input', disabled });
    if (!parameter.required) select.append(option('', 'Not sent'));
    for (const choice of new Set(choices)) select.append(option(choice, choice));
    select.value = parameter.required && choices.includes(start) ? start : parameter.required ? (choices[0] ?? '') : '';
    if (parameter.required) select.required = true;
    return select;
  }
  const input = h('input', { id: next(), type: 'text', class: 'try-it-input', autocomplete: 'off', spellcheck: 'false', disabled });
  if (parameter.type === 'integer') input.inputMode = 'numeric';
  else if (parameter.type === 'number') input.inputMode = 'decimal';
  if (parameter.required && !disabled) input.value = start;
  else input.placeholder = start;
  if (parameter.required) input.required = true;
  return input;
}

/** @param {TryItParameter} parameter */
function parameterHint(parameter) {
  if (parameter.mediaType) return [`JSON, sent as ${parameter.mediaType}.`];
  if (parameter.type === 'array') return ['Separate values with commas.'];
  if (parameter.type === 'object') return ['A JSON object.'];
  return [];
}

/**
 * A GraphQL query and its variables, each in a text box, starting with the page's example.
 * @param {TryItGraphQl} op
 * @param {() => string} next
 * @returns {Part}
 */
function queryPart(op, next) {
  /**
   * @param {string} start
   * @param {number} least The fewest rows it shows.
   */
  const box = (start, least) => {
    const text = h('textarea', { id: next(), class: 'try-it-input try-it-text', autocomplete: 'off', spellcheck: 'false', autocapitalize: 'off' });
    text.value = start;
    text.rows = Math.min(16, Math.max(least, start.split('\n').length + 1));
    return text;
  };
  const query = box(op.query, 6);
  const variables = box(op.variables, 3);
  const fieldset = h(
    'fieldset',
    { class: 'try-it-group' },
    h('legend', {}, 'Query'),
    h(
      'div',
      { class: 'try-it-fields' },
      field(['Query ', h('span', { class: 'try-it-type' }, 'GraphQL')], query, [], true),
      field(['Variables ', h('span', { class: 'try-it-type' }, 'JSON')], variables, ['A JSON object, or nothing when the query has no variables.'], true),
    ),
  );
  return {
    element: fieldset,
    read(values) {
      values.query = query.value;
      values.queryVariables = variables.value;
    },
  };
}

/**
 * Headers to send with a GraphQL query, such as one to sign in: a row for each, added and removed
 * by the reader. Values are password fields, so the browser neither shows nor keeps them.
 * @param {() => string} next
 * @returns {Part}
 */
function headerPart(next) {
  const fieldset = h('fieldset', { class: 'try-it-group' }, h('legend', {}, 'Headers'));
  /** @type {{ name: HTMLInputElement, value: HTMLInputElement }[]} */
  const rows = [];
  const list = h('div', { class: 'try-it-extras' });
  const add = h('button', { type: 'button', class: 'try-it-button try-it-small' }, 'Add a header');
  /** @param {string} start */
  const addRow = (start) => {
    const name = h('input', { id: next(), type: 'text', class: 'try-it-input', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' });
    name.value = start;
    const value = h('input', { id: next(), type: 'password', class: 'try-it-input', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' });
    const remove = h('button', { type: 'button', class: 'try-it-button try-it-small' }, 'Remove');
    remove.setAttribute('aria-label', 'Remove this header');
    const row = { name, value };
    const element = h('div', { class: 'try-it-extra' }, field(['Header'], name), field(['Value'], value), remove);
    remove.addEventListener('click', () => {
      rows.splice(rows.indexOf(row), 1);
      element.remove();
      add.focus();
      add.dispatchEvent(new Event('input', { bubbles: true }));
    });
    rows.push(row);
    list.append(element);
    return row;
  };
  add.addEventListener('click', () => addRow('').name.focus());
  // Most GraphQL APIs sign in with this header; with no value, it isn't sent.
  addRow('Authorization');
  fieldset.append(
    list,
    h('div', {}, add),
    h('p', { class: 'try-it-hint' }, "A header with no value isn't sent. Header values stay on this page. They aren't saved, and they're gone when you leave it."),
  );
  return {
    element: fieldset,
    read(values) {
      values.headers = rows.map((row) => ({ name: row.name.value, value: row.value.value }));
    },
  };
}

/**
 * The body: a choice of media type, then a text box, a file, or form fields.
 * @param {TryItOperation} op
 * @param {() => string} next
 * @returns {Part | undefined}
 */
function bodyPart(op, next) {
  const spec = op.body;
  if (!spec || spec.content.length === 0) return undefined;
  const legend = h('legend', {}, 'Body');
  if (spec.required) legend.append(' ', h('span', { class: 'type-tag type-tag-required' }, 'required'));
  const fieldset = h('fieldset', { class: 'try-it-group' }, legend);
  const medias = spec.content.map((media) => mediaFields(media, next));
  /** @type {HTMLSelectElement | undefined} */
  let chooser;
  if (spec.content.length > 1) {
    chooser = h('select', { id: next(), class: 'try-it-input' });
    spec.content.forEach((media, i) => chooser?.append(option(String(i), media.type)));
    fieldset.append(h('div', { class: 'try-it-fields' }, field(['Media type'], chooser, [], true)));
  }
  fieldset.append(...medias.map((media) => media.element));
  const show = () => medias.forEach((media, i) => (media.element.hidden = i !== (chooser ? Number(chooser.value) : 0)));
  chooser?.addEventListener('change', show);
  show();
  return {
    element: fieldset,
    read(values) {
      values.body = medias[chooser ? Number(chooser.value) : 0]?.read();
    },
  };
}

/**
 * The fields for one media type.
 * @param {TryItMedia} media
 * @param {() => string} next
 * @returns {{ element: HTMLElement, read: () => BodyValue }}
 */
function mediaFields(media, next) {
  const element = h('div', { class: 'try-it-media' });
  if (media.kind === 'form' || media.kind === 'multipart') {
    const multipart = media.kind === 'multipart';
    const known = (media.fields ?? []).map((spec) => {
      const control = h('input', { id: next(), type: spec.file ? 'file' : 'text', class: 'try-it-input', autocomplete: 'off', spellcheck: 'false' });
      if (spec.file && spec.type === 'array') control.multiple = true;
      if (!spec.file) control.value = spec.example ?? '';
      if (spec.required) control.required = true;
      const hint = spec.type === 'array' && !spec.file ? ['A JSON list, such as ["a", "b"], sends the field once per item.'] : spec.type === 'object' ? ['A JSON object.'] : [];
      return { spec, control, row: field(labelFor(spec.name, spec.file ? 'file' : typeText(spec), spec), control, hint) };
    });
    const grid = h('div', { class: 'try-it-fields' }, ...known.map(({ row }) => row));
    /** @type {{ name: HTMLInputElement, value: HTMLInputElement }[]} */
    const extras = [];
    const extraList = h('div', { class: 'try-it-extras' });
    const add = h('button', { type: 'button', class: 'try-it-button try-it-small' }, 'Add a field');
    add.addEventListener('click', () => {
      const name = h('input', { id: next(), type: 'text', class: 'try-it-input', autocomplete: 'off', spellcheck: 'false' });
      const value = h('input', { id: next(), type: 'text', class: 'try-it-input', autocomplete: 'off', spellcheck: 'false' });
      const remove = h('button', { type: 'button', class: 'try-it-button try-it-small' }, 'Remove');
      remove.setAttribute('aria-label', 'Remove this field');
      const extra = { name, value };
      const row = h('div', { class: 'try-it-extra' }, field(['Field name'], name), field(['Value'], value), remove);
      remove.addEventListener('click', () => {
        extras.splice(extras.indexOf(extra), 1);
        row.remove();
        add.focus();
        add.dispatchEvent(new Event('input', { bubbles: true }));
      });
      extras.push(extra);
      extraList.append(row);
      name.focus();
    });
    element.append(grid, extraList, h('div', {}, add));
    return {
      element,
      read: () => ({
        type: media.type,
        fields: [
          ...known.map(({ spec, control }) => ({ name: spec.name, value: control.type === 'file' ? (multipart ? [...(control.files ?? [])] : []) : control.value })),
          ...extras.map(({ name, value }) => ({ name: name.value, value: value.value })),
        ],
      }),
    };
  }

  if (media.kind === 'other' && !isTextType(media.type) && media.example === '') {
    const file = h('input', { id: next(), type: 'file', class: 'try-it-input' });
    element.append(field(['File ', h('span', { class: 'try-it-type' }, media.type)], file, [], true));
    return { element, read: () => ({ type: media.type, file: file.files?.[0] ?? null }) };
  }

  const text = h('textarea', { id: next(), class: 'try-it-input try-it-text', autocomplete: 'off', spellcheck: 'false', autocapitalize: 'off' });
  text.value = media.example;
  text.rows = Math.min(16, Math.max(4, media.example.split('\n').length + 1));
  element.append(field(['Content ', h('span', { class: 'try-it-type' }, media.type)], text, [], true));
  return { element, read: () => ({ type: media.type, text: text.value }) };
}

if (typeof document !== 'undefined') setupTryIt();
