import { lookup, type LookupAddress } from 'node:dns';
import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { BlockList, isIP } from 'node:net';
import type { ExternalLink } from '../markdown/render.ts';
import { VERSION } from '../util.ts';

export type LinkStatus = 'ok' | 'broken' | 'unchecked' | 'skipped';

export interface LinkResult {
  url: string;
  status: LinkStatus;
  /** What happened, such as `404` or `timed out after 10 s`. */
  detail: string;
  /** Every place the link is written. */
  where: string[];
}

export interface CheckOptions {
  /** Links checked at the same time. Default 8. */
  concurrency?: number;
  /** Links to the same site checked at the same time. Default 2. */
  perHost?: number;
  /** Time allowed for each request, in milliseconds. Default 10 000. */
  timeout?: number;
  /** Redirects followed before giving up. Default 5. */
  maxRedirects?: number;
  /** Check links to this computer and private networks too. For tests. */
  allowPrivate?: boolean;
  /** Hears of each result as it comes. */
  onResult?: (result: LinkResult) => void;
}

const USER_AGENT = `plainnib/${VERSION} (link check; https://github.com/thepixelme/plainnib)`;

/** This computer, private networks, and other addresses that are not on the public internet. */
const PRIVATE = new BlockList();
for (const [network, bits] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) {
  PRIVATE.addSubnet(network, bits, 'ipv4');
}
for (const [network, bits] of [
  ['::', 128],
  ['::1', 128],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
  ['2001:db8::', 32],
] as const) {
  PRIVATE.addSubnet(network, bits, 'ipv6');
}

/** Whether an IP address is on this computer or a private network, rather than the public internet. */
export function isPrivateAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 0) return true;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  if (mapped?.[1]) return PRIVATE.check(mapped[1], 'ipv4');
  return PRIVATE.check(address, family === 6 ? 'ipv6' : 'ipv4');
}

class PrivateAddressError extends Error {}

/**
 * Looks up a site's addresses and refuses private ones, at the moment of connecting, so neither a
 * redirect nor a name that points to a private address can reach this computer or its network.
 */
function guardedLookup(allowPrivate: boolean) {
  return (
    hostname: string,
    options: { all?: boolean; family?: number },
    callback: (error: Error | null, address: string | LookupAddress[], family?: number) => void,
  ) => {
    lookup(hostname, { family: options.family ?? 0, all: true }, (error, addresses) => {
      if (error) return callback(error, '');
      if (!allowPrivate && addresses.some((entry) => isPrivateAddress(entry.address))) {
        return callback(new PrivateAddressError(`${hostname} points to a private address`), '');
      }
      if (options.all) return callback(null, addresses);
      const first = addresses[0];
      if (!first) return callback(new Error(`${hostname} has no address`), '');
      callback(null, first.address, first.family);
    });
  };
}

interface Answer {
  status: number;
  location?: string;
}

/** Sends one request and stops reading as soon as the headers arrive. */
function ask(url: URL, method: 'HEAD' | 'GET', options: Required<Pick<CheckOptions, 'timeout' | 'allowPrivate'>>): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const send = url.protocol === 'https:' ? httpsRequest : httpRequest;
    const request = send(
      url,
      {
        method,
        lookup: guardedLookup(options.allowPrivate) as never,
        headers: { 'user-agent': USER_AGENT, accept: '*/*' },
      },
      (response: IncomingMessage) => {
        clearTimeout(timer);
        resolve({ status: response.statusCode ?? 0, location: response.headers.location });
        response.destroy();
      },
    );
    const timer = setTimeout(() => request.destroy(new Error(`timed out after ${options.timeout / 1000} s`)), options.timeout);
    request.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    request.end();
  });
}

const isLocalName = (host: string) => host === 'localhost' || host.endsWith('.localhost');

async function checkOne(link: string, options: Required<Omit<CheckOptions, 'onResult'>>): Promise<Omit<LinkResult, 'where'>> {
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return { url: link, status: 'broken', detail: 'not a valid address' };
  }
  url.hash = '';
  for (let hop = 0; hop <= options.maxRedirects; hop++) {
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      return { url: link, status: 'unchecked', detail: `redirects to a ${url.protocol} address` };
    }
    const host = url.hostname.replace(/^\[|\]$/g, '');
    if (!options.allowPrivate && (isLocalName(host) || (isIP(host) !== 0 && isPrivateAddress(host)))) {
      return { url: link, status: 'skipped', detail: hop === 0 ? 'a private address' : 'redirects to a private address' };
    }
    let answer: Answer;
    try {
      answer = await ask(url, 'HEAD', options);
      // Some sites refuse HEAD or answer it wrongly, so anything but success or a redirect is asked again.
      if (answer.status < 200 || answer.status >= 400) answer = await ask(url, 'GET', options);
    } catch (error) {
      if (error instanceof PrivateAddressError) {
        return { url: link, status: 'skipped', detail: hop === 0 ? 'a private address' : 'redirects to a private address' };
      }
      return { url: link, status: 'unchecked', detail: (error as Error).message };
    }
    if (answer.status >= 300 && answer.status < 400 && answer.location) {
      url = new URL(answer.location, url);
      continue;
    }
    if (answer.status >= 200 && answer.status < 300) return { url: link, status: 'ok', detail: String(answer.status) };
    if (answer.status === 404 || answer.status === 410) return { url: link, status: 'broken', detail: String(answer.status) };
    return { url: link, status: 'unchecked', detail: String(answer.status) };
  }
  return { url: link, status: 'unchecked', detail: `more than ${options.maxRedirects} redirects` };
}

/**
 * Checks links to other sites. Only 404 and 410 count as broken; anything else that goes wrong,
 * such as 403, 429 or a timeout, is "couldn't check". Links to private addresses are skipped.
 */
export async function checkLinks(links: ExternalLink[], options: CheckOptions = {}): Promise<LinkResult[]> {
  const settings = {
    concurrency: options.concurrency ?? 8,
    perHost: options.perHost ?? 2,
    timeout: options.timeout ?? 10_000,
    maxRedirects: options.maxRedirects ?? 5,
    allowPrivate: options.allowPrivate ?? false,
  };
  const places = new Map<string, string[]>();
  for (const link of links) {
    if (!/^https?:\/\//i.test(link.url)) continue;
    const key = link.url.replace(/#.*$/, '');
    places.set(key, [...(places.get(key) ?? []), link.where]);
  }
  const hostOf = (url: string) => {
    try {
      return new URL(url).host;
    } catch {
      return url;
    }
  };

  const waiting = [...places.keys()];
  const results: LinkResult[] = [];
  const busy = new Map<string, number>();
  let running = 0;
  await new Promise<void>((done) => {
    const next = () => {
      if (waiting.length === 0 && running === 0) return done();
      for (let i = 0; i < waiting.length && running < settings.concurrency; ) {
        const url = waiting[i] as string;
        const host = hostOf(url);
        if ((busy.get(host) ?? 0) >= settings.perHost) {
          i++;
          continue;
        }
        waiting.splice(i, 1);
        running++;
        busy.set(host, (busy.get(host) ?? 0) + 1);
        void checkOne(url, settings).then((result) => {
          const full = { ...result, where: places.get(url) ?? [] };
          results.push(full);
          options.onResult?.(full);
          running--;
          busy.set(host, (busy.get(host) ?? 1) - 1);
          next();
        });
      }
    };
    next();
  });
  return results.sort((a, b) => a.url.localeCompare(b.url));
}
