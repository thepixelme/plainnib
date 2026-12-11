// The browser's own search functions, taken out of assets/app.js as written, so tests can run them
// beside the Node copies in src/search/index.ts. Not a test file itself: tests import it.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import MiniSearch from 'minisearch';
import type { SearchFile } from '../src/search/index.ts';

export const APP_JS = new URL('../assets/app.js', import.meta.url);

/** The functions app.js and src/search/index.ts both have, which must be written the same. */
export const SHARED_FUNCTIONS = ['findResults', 'startsWords', 'queryWords', 'foldText', 'searchTerms', 'termSpans', 'makeSnippet'] as const;
/** The constants those functions use, which must have the same values. */
export const SHARED_CONSTANTS = ['MAX_TERMS', 'SPACE_OR_PUNCTUATION', 'ASCII', 'ACCENTS', 'LETTERS', 'SPECIAL', 'UNSPACED', 'LETTER'] as const;
/** Functions only the browser has, which tests run too. */
const BROWSER_ONLY = ['searchHere', 'isHitList', 'isSiteLink', 'searchLanguage'] as const;

export interface Shown {
  title: string;
  heading: string;
  url: string;
  snippet: string;
  terms: string[];
}

export interface Browser {
  /** Searches the downloaded index, as the browser does without the endpoint. */
  searchHere(index: unknown, query: string, section: string, limit: number): Shown[];
  /** Whether the browser takes the endpoint's or a service's answer, rather than falling back to the index; `home` is the site's base on the page's origin. */
  isHitList(value: unknown, home: URL): boolean;
  /** Whether a result's address leads to a page of the site whose home is `home`. */
  isSiteLink(url: unknown, home: URL): boolean;
  /** The language a page searches: `''` for the default one. */
  searchLanguage(lang: string, path: string): string;
  foldText(text: string): string;
  searchTerms(text: string): string[];
  termSpans(text: string, terms: string[]): [number, number][];
  makeSnippet(text: string, terms: string[], length?: number): string;
  queryWords(query: string): string[][];
  /** The values of the shared constants, by name. */
  constants: Record<string, unknown>;
}

/** A top-level function of a file, as written: from `function name(` to the first line that is only "}". */
export function functionText(source: string, name: string): string {
  const start = source.indexOf(`\nfunction ${name}(`);
  assert.notEqual(start, -1, `app.js has a function ${name}`);
  return source.slice(start + 1, source.indexOf('\n}\n', start) + 2);
}

/** A top-level constant of a file, written on one line, without `export` or its type. */
export function constantText(source: string, name: string): string {
  const line = new RegExp(`^(?:export )?const ${name}(?:: [^=]+)? = (.*);$`, 'm').exec(source);
  assert.ok(line, `the file has a constant ${name} on one line`);
  return `const ${name} = ${line[1]};`;
}

/** Code without its comments and spaces, so a function with types and one with JSDoc compare equal. */
export function bare(code: string): string {
  return code.replace(/\/\*[^]*?\*\/|\/\/[^\n]*/g, '').replace(/\s+/g, '');
}

/** The browser's search, from assets/app.js. */
export function browser(): Browser {
  const source = readFileSync(APP_JS, 'utf8');
  const constants = SHARED_CONSTANTS.map((name) => constantText(source, name));
  const functions = [...SHARED_FUNCTIONS, ...BROWSER_ONLY].map((name) => functionText(source, name));
  const names = [...SHARED_FUNCTIONS, ...BROWSER_ONLY].join(', ');
  return new Function(`${constants.join('\n')}\n${functions.join('\n')}\nreturn { ${names}, constants: { ${SHARED_CONSTANTS.join(', ')} } };`)();
}

/** Loads an index file as the browser does, with the browser's own way of making terms. */
export function browserIndex(file: SearchFile, search: Browser = browser()): unknown {
  return MiniSearch.loadJS(file.index, { ...file.options, tokenize: search.searchTerms, searchOptions: file.searchOptions });
}
