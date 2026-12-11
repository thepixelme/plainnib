// @ts-check
// The tools a page offers the agent in the reader's browser through WebMCP, with the `webmcp`
// setting. list_pages, read_page and search_docs are plainnib's MCP server's own tools (see
// src/mcp/server.ts and src/mcp/languages.ts), with the same names, inputs and answers, read from
// the site's own files: `_plainnib/pages.json`, the search index or the search endpoint, and the
// Markdown copies. open_page shows one of the site's pages in this tab. app.js loads this script
// only where the browser has `document.modelContext`. Nothing is asked of any site but this one.

import { findResults, makeSnippet, searchTerms } from './app.js';

/**
 * The parts of WebMCP this script uses, from the draft of 10 December 2026. A tool's `execute`
 * answers with text, or fails with a message, as the MCP server's tools do.
 * @typedef {{ readOnlyHint?: boolean, untrustedContentHint?: boolean }} ToolAnnotations
 * @typedef {(input: unknown, options?: { signal?: AbortSignal }) => Promise<string>} Execute
 * @typedef {{ name: string, title: string, description: string, inputSchema: Schema, annotations?: ToolAnnotations, execute: Execute }} Tool
 * @typedef {{ registerTool(tool: Tool, options?: { signal?: AbortSignal }): Promise<unknown> | undefined }} ModelContext
 *
 * A tool's input, as JSON Schema: the same as the MCP server lists.
 * @typedef {{ type: 'string' | 'integer', description?: string, minLength?: number, maxLength?: number, minimum?: number, maximum?: number, default?: unknown }} Property
 * @typedef {{ type: 'object', properties: Record<string, Property>, required?: string[] }} Schema
 *
 * What `_plainnib/pages.json` holds, as src/build.ts writes it.
 * @typedef {{ code: string, name: string, default?: true }} Language
 * @typedef {{ path: string, language?: string, title: string, description: string, section: string, sectionName?: string, url: string, markdown: string, fields?: Record<string, unknown>, props?: Record<string, unknown> }} Page
 * @typedef {{ version: number, title: string, url: string | null, searchServer?: true, languages?: Language[], pages: Page[] }} Site
 * @typedef {{ name: string, title: string }} Section
 *
 * A search result, as the MCP server's search and the search endpoint give it.
 * @typedef {{ path: string, anchor: string, title: string, heading: string, url: string, snippet: string }} Hit
 */

const root = document.documentElement;
/** The site's own address: this page's origin and the site's base path. Every file is read from under it. */
const home = new URL(root.dataset.base || '/', location.href);
/** MiniSearch, beside this script, as app.js loads it. Named here so it is looked for only when this runs. */
const MINISEARCH = './minisearch.js';
/** The longest query, as the MCP server takes it. */
const MAX_QUERY = 200;
/** How long to wait for the search endpoint before searching the index instead, as app.js waits. */
const ASK_TIMEOUT = 3000;
/** The language of pages that don't name one, in files made before pages had a language. */
const FIRST_LANGUAGE = 'en';

/**
 * Reads the site's page list, then registers the four tools. A tool that can't be registered,
 * such as one whose name the page already uses, is reported here and doesn't stop the others.
 * @param {ModelContext} context
 */
async function offerTools(context) {
  if (typeof context.registerTool !== 'function') throw new Error("This browser's WebMCP has no registerTool.");
  const site = await loadSite();
  for (const tool of toolsOf(site)) {
    try {
      await context.registerTool(tool);
    } catch (error) {
      console.error(`plainnib: the WebMCP tool ${tool.name} could not be registered.`, error);
    }
  }
}

/** The site's `_plainnib/pages.json`. */
async function loadSite() {
  const site = /** @type {Site} */ (await (await get('_plainnib/pages.json')).json());
  if (site?.version !== 1 || !Array.isArray(site.pages)) throw new Error('_plainnib/pages.json is not a plainnib page list, or was made by a different version.');
  return site;
}

/**
 * One of the site's files, by its path in the site. Only ever this site's, whatever pages.json says.
 * @param {string} path
 * @param {AbortSignal} [signal]
 */
async function get(path, signal) {
  const url = new URL(encodePath(path), home);
  if (url.origin !== home.origin || !url.pathname.startsWith(home.pathname)) throw new Error(`${path} is not part of ${home.href}.`);
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`${url.href} answered ${response.status}.`);
  return response;
}

/** @param {string} path */
const encodePath = (path) => path.split('/').map((segment) => encodeURIComponent(segment)).join('/');

/** @param {string} value */
const oneLine = (value) => value.replace(/\s+/g, ' ').trim();

// ---- The tools -----------------------------------------------------------------------------------

/**
 * The four tools, named, described and with inputs as the MCP server's are for this site: with
 * `language` only when the site has languages, and the site's sections named in search_docs'.
 * @param {Site} site
 * @returns {Tool[]}
 */
function toolsOf(site) {
  const translated = isTranslated(site);
  const sections = sectionsOf(site);
  const named = sections.length ? ` To search one part of the docs, pass section, one of: ${sections.map(sectionLabel).join(', ')}.` : '';
  /** @type {Record<string, Property>} */
  const language = translated ? { language: { description: languageHelp(languagesOf(site)), type: 'string', minLength: 1, maxLength: 50 } } : {};
  const address = { url: { type: /** @type {const} */ ('string'), minLength: 1, maxLength: 500, description: 'The page URL or path, e.g. "/guides/setup"' } };
  const reading = { readOnlyHint: true, untrustedContentHint: true };
  /** @type {Schema} */
  const pageSchema = { type: 'object', properties: { ...address, ...language }, required: ['url'] };
  return [
    tool(
      'list_pages',
      'List pages',
      "Lists every page of the docs, in the sidebar's order, with its URL, a short description " +
        'and any fields the site gives its pages (such as an audience or a product), as JSON.' +
        (translated ? ' Docs in several languages are listed one language at a time.' : ''),
      { type: 'object', properties: { ...language } },
      { readOnlyHint: true },
      async (input) => listPages(site, /** @type {string | undefined} */ (input.language)),
    ),
    tool(
      'read_page',
      'Read a page',
      'Returns one page of the docs as Markdown. Pass its URL or path, as list_pages or search_docs give it.' +
        (translated ? " With language, gives that language's version of the page, and the path may leave out the language." : ''),
      pageSchema,
      reading,
      async (input, signal) => readPage(site, /** @type {string} */ (input.url), /** @type {string | undefined} */ (input.language), signal),
    ),
    tool(
      'search_docs',
      'Search the docs',
      'Searches the docs and returns the best-matching parts of pages: page title, heading, URL and a snippet. ' +
        `Read a whole page with read_page.${named}`,
      {
        type: 'object',
        properties: {
          query: { type: 'string', minLength: 1, maxLength: MAX_QUERY, description: 'Words to search for' },
          limit: { default: 8, description: 'How many results to return, 1 to 20', type: 'integer', minimum: 1, maximum: 20 },
          section: {
            description: 'Only search this top-level folder of the docs, by its folder name, as list_pages shows it',
            type: 'string',
            minLength: 1,
            maxLength: 200,
          },
          ...language,
        },
        required: ['query'],
      },
      reading,
      async (input, signal) =>
        searchDocs(
          site,
          /** @type {string} */ (input.query),
          /** @type {number} */ (input.limit),
          /** @type {string | undefined} */ (input.section),
          /** @type {string | undefined} */ (input.language),
          signal,
        ),
    ),
    tool(
      'open_page',
      'Open a page',
      "Shows one page of the docs in the reader's browser tab, so the reader sees what you found. Pass its URL or path, " +
        'as list_pages or search_docs give it. Only pages of these docs can be opened.' +
        (translated ? " With language, opens that language's version of the page." : ''),
      pageSchema,
      undefined,
      async (input) => openPage(site, /** @type {string} */ (input.url), /** @type {string | undefined} */ (input.language)),
    ),
  ];
}

/**
 * A tool whose `execute` checks its input as the MCP server does, then answers with `answer`'s text.
 * @param {string} name
 * @param {string} title
 * @param {string} description
 * @param {Schema} inputSchema
 * @param {ToolAnnotations | undefined} annotations
 * @param {(input: Record<string, unknown>, signal: AbortSignal | undefined) => Promise<string>} answer
 * @returns {Tool}
 */
function tool(name, title, description, inputSchema, annotations, answer) {
  return {
    name,
    title,
    description,
    inputSchema,
    ...(annotations ? { annotations } : {}),
    execute: async (input, options) => answer(checkInput(name, inputSchema, input), options?.signal),
  };
}

/**
 * A tool's input as the MCP server takes it: checked against the tool's schema, failing with the
 * server's message, with defaults filled in and keys the schema doesn't name left out.
 * @param {string} name
 * @param {Schema} schema
 * @param {unknown} input
 * @returns {Record<string, unknown>}
 */
function checkInput(name, schema, input) {
  const given = /** @type {Record<string, unknown>} */ (typeof input === 'object' && input !== null ? input : {});
  /** @type {Record<string, unknown>} */
  const checked = {};
  /** @type {string[]} */
  const problems = [];
  for (const [key, rule] of Object.entries(schema.properties)) {
    const value = given[key] === undefined ? rule.default : given[key];
    if (value === undefined) {
      if (schema.required?.includes(key)) problems.push(`${key}: Invalid input: expected ${rule.type === 'string' ? 'string' : 'number'}, received undefined`);
      continue;
    }
    const problem = checkValue(rule, value);
    if (problem) problems.push(`${key}: ${problem}`);
    else checked[key] = value;
  }
  if (problems.length > 0) throw new Error(`Input validation error: Invalid arguments for tool ${name}: ${problems.join(', ')}`);
  return checked;
}

/**
 * What is wrong with a value, in the MCP server's words, or nothing.
 * @param {Property} rule
 * @param {unknown} value
 */
function checkValue(rule, value) {
  const received = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
  if (rule.type === 'string') {
    if (typeof value !== 'string') return `Invalid input: expected string, received ${received}`;
    if (rule.minLength !== undefined && value.length < rule.minLength) return `Too small: expected string to have >=${rule.minLength} characters`;
    if (rule.maxLength !== undefined && value.length > rule.maxLength) return `Too big: expected string to have <=${rule.maxLength} characters`;
    return undefined;
  }
  if (typeof value !== 'number') return `Invalid input: expected number, received ${received}`;
  if (!Number.isInteger(value)) return 'Invalid input: expected int, received number';
  if (rule.minimum !== undefined && value < rule.minimum) return `Too small: expected number to be >=${rule.minimum}`;
  if (rule.maximum !== undefined && value > rule.maximum) return `Too big: expected number to be <=${rule.maximum}`;
  return undefined;
}

/**
 * list_pages: every page in a language, in the sidebar's order, by section.
 * @param {Site} site
 * @param {string | undefined} code
 */
async function listPages(site, code) {
  const chosen = pickLanguage(site, code);
  if ('error' in chosen) throw new Error(chosen.error);
  const translated = isTranslated(site);
  const pages = translated ? pagesIn(site, chosen) : site.pages;
  const count = `${pages.length} page${pages.length === 1 ? '' : 's'}`;
  const lines = [`${site.title}: ${count}.`];
  if (translated) {
    const missing = chosen.default ? '' : ' Pages not yet translated are listed in the default language only.';
    lines[0] = `${site.title}: ${count} in ${languageLabel(chosen)}.${missing}`;
    lines.push(`${languagesLine(site)} Pass language to list another.`);
  }
  /** @type {string | undefined} */
  let section;
  for (const page of pages) {
    if (page.section !== section) {
      section = page.section;
      const name = page.sectionName;
      lines.push('', `## ${section && name ? sectionLabel({ name, title: section }) : section || 'Docs'}`);
    }
    lines.push(`- ${oneLine(page.title)}: ${page.url}${page.description ? `\n  ${oneLine(page.description)}` : ''}`);
    const values = variantLine(page);
    if (values) lines.push(`  ${values}`);
    if (page.fields && Object.keys(page.fields).length > 0) lines.push(`  Fields: ${JSON.stringify(page.fields)}`);
  }
  return lines.join('\n');
}

/**
 * read_page: a page's Markdown copy, with its URL, and its values and languages, under its title.
 * @param {Site} site
 * @param {string} url
 * @param {string | undefined} code
 * @param {AbortSignal} [signal]
 */
async function readPage(site, url, code, signal) {
  const { page, untranslated } = await locate(site, url, code);
  const markdown = await (await get(page.markdown, signal)).text();
  const newline = markdown.indexOf('\n');
  const values = variantLine(page);
  const about = (values ? `\n${values}` : '') + (isTranslated(site) ? `\n${languageNote(site, page, untranslated)}` : '');
  return newline === -1 ? markdown : `${markdown.slice(0, newline)}\n\nURL: ${page.url}${about}\n${markdown.slice(newline + 1)}`;
}

/**
 * search_docs: the best-matching parts of pages in a language, numbered.
 * @param {Site} site
 * @param {string} query
 * @param {number} limit
 * @param {string | undefined} section
 * @param {string | undefined} code
 * @param {AbortSignal} [signal]
 */
async function searchDocs(site, query, limit, section, code, signal) {
  const chosen = pickLanguage(site, code);
  if ('error' in chosen) throw new Error(chosen.error);
  if (section !== undefined) {
    const sections = sectionsOf(site);
    if (!sections.some((known) => known.name === section)) {
      const valid = sections.length ? `The sections are: ${sections.map(sectionLabel).join(', ')}.` : 'These docs have no sections; search without one.';
      throw new Error(`There is no section ${JSON.stringify(section)}. ${valid}`);
    }
  }
  const byPath = new Map(site.pages.map((page) => [page.path, page]));
  // With translations, only the pages in one language are searched: the default one unless another is asked for.
  const translated = isTranslated(site);
  const hits = await searchIn(site, translated ? chosen : defaultLanguage(site), query, limit, section, signal);
  let languages = '';
  if (translated) {
    const missing = chosen.default ? '' : ' Pages not yet translated are searched in the default language only.';
    languages = `\n\n${languagesLine(site)} Pass language to search another.${missing}`;
  }
  if (hits.length === 0) {
    const where = translated ? ` in ${languageLabel(chosen)}` : '';
    return `No results for ${JSON.stringify(query)}${where}${section ? ` in the ${JSON.stringify(section)} section` : ''}.${languages}`;
  }
  const lines = hits.map((hit, i) => {
    const page = byPath.get(hit.path);
    const url = (page?.url ?? hit.url) + (hit.anchor ? `#${hit.anchor}` : '');
    const heading = hit.heading && hit.heading !== hit.title ? ` › ${oneLine(hit.heading)}` : '';
    return `${i + 1}. ${oneLine(hit.title)}${heading}\n   ${url}\n   ${oneLine(hit.snippet)}`;
  });
  const intro = translated ? `Results in ${languageLabel(chosen)}:\n\n` : '';
  return `${intro}${lines.join('\n\n')}${languages}`;
}

/**
 * open_page: shows a page in this tab. Only a page of pages.json, found as read_page finds it, and
 * only at this site's own address: an address on another site, or one that isn't a web address,
 * is refused.
 * @param {Site} site
 * @param {string} url
 * @param {string | undefined} code
 */
async function openPage(site, url, code) {
  const written = url.trim();
  if (/^[a-z][a-z\d+.-]*:|^[/\\]{2}/i.test(written)) {
    const own = 'open_page opens the pages of these docs only: pass a URL or path as list_pages or search_docs give it.';
    let target;
    try {
      target = new URL(written, location.href);
    } catch {
      // Said below.
    }
    if (!target || (target.protocol !== 'https:' && target.protocol !== 'http:')) throw new Error(`${JSON.stringify(url)} isn't the address of a page. ${own}`);
    const origins = [home.origin];
    if (site.url && URL.canParse(site.url)) origins.push(new URL(site.url).origin);
    if (!origins.includes(target.origin)) throw new Error(`${JSON.stringify(url)} is on another site. ${own}`);
  }
  const { page } = await locate(site, written, code);
  const target = new URL(page.path === '' ? '' : `${encodePath(page.path)}/`, home);
  // A heading on the page, as search_docs gives it, is kept.
  const fragment = /#(.+)$/.exec(written)?.[1];
  if (fragment) target.hash = fragment;
  if (target.href === location.href) return `${oneLine(page.title)} is already open in this tab: ${target.href}`;
  location.assign(target.href);
  return `Opened ${oneLine(page.title)} in this tab: ${target.href}`;
}

// ---- Finding pages, as src/mcp/server.ts finds them -----------------------------------------------

/**
 * The page an agent asks for, as read_page finds it: by its address in any form, and with
 * `language`, in that language. Fails with read_page's message, with close matches, when there is none.
 * @param {Site} site
 * @param {string} url
 * @param {string | undefined} code
 * @returns {Promise<{ page: Page, untranslated?: Language }>}
 */
async function locate(site, url, code) {
  const picked = code === undefined ? undefined : pickLanguage(site, code);
  if (picked && 'error' in picked) throw new Error(picked.error);
  const translated = isTranslated(site);
  // Without translations, the one language there is changes nothing.
  const chosen = translated ? picked : undefined;
  const found = findPage(site, url);
  let page = found;
  /** Set when the page isn't translated into the language asked for, so its original is given. @type {Language | undefined} */
  let untranslated;
  if (translated && (chosen || !found)) {
    // The address without its language, so any language's address, or none, finds the version asked for.
    // An address in a language that isn't in the list, such as `vi/guides/setup`, is a page not yet translated into it.
    const path = found ? undefined : toPath(site, url);
    const prefixed = path === undefined ? undefined : splitAddress(site, path);
    const basePath = found ? basePathOf(site, found) : (prefixed?.basePath ?? path);
    const wanted = chosen ?? prefixed?.language;
    if (wanted && basePath !== undefined) {
      page = pageIn(site, wanted, basePath);
      if (!page) {
        page = pageIn(site, defaultLanguage(site), basePath);
        if (page) untranslated = wanted;
      }
      const elsewhere = page ? [] : languagesOf(site).filter((language) => pageIn(site, language, basePath));
      if (elsewhere.length > 0) {
        const where = listed(elsewhere.map((language) => languageLabel(language)));
        throw new Error(`The page at ${JSON.stringify(url)} isn't in ${languageLabel(wanted)}. It is in ${where}.`);
      }
    }
  }
  if (!page) {
    const close = await suggest(site, url, chosen);
    const where = chosen ? ` in ${languageLabel(chosen)}` : '';
    const hint = close.length > 0 ? ` Close matches:\n${close.map((p) => `- ${p.title}: ${p.url}`).join('\n')}` : '';
    throw new Error(`There is no page at ${JSON.stringify(url)}${where}.${hint}`);
  }
  return untranslated ? { page, untranslated } : { page };
}

/**
 * A page from what an agent passes: a full URL, a path, with or without slashes, `.md`,
 * `index.html`, a `#fragment` or a query. Only looks the result up in the page list.
 * @param {Site} site
 * @param {string} input
 */
function findPage(site, input) {
  const path = toPath(site, input);
  if (path === undefined) return undefined;
  return site.pages.find((page) => page.path === path) ?? site.pages.find((page) => page.path.toLowerCase() === path.toLowerCase());
}

/**
 * @param {Site} site
 * @param {string} input
 * @returns {string | undefined}
 */
function toPath(site, input) {
  let value = input.trim();
  let basePath = '/';
  if (site.url) {
    try {
      basePath = new URL(site.url).pathname;
    } catch {
      // Keep the root.
    }
  }
  try {
    if (/^[a-z][a-z\d+.-]*:\/\//i.test(value)) value = new URL(value).pathname;
  } catch {
    return undefined;
  }
  value = value.replace(/[?#].*$/, '');
  try {
    value = decodeURIComponent(value);
  } catch {
    // Use it as written.
  }
  if (!value.startsWith('/')) value = `/${value}`;
  if (basePath !== '/' && (value === basePath.slice(0, -1) || value.startsWith(basePath))) {
    value = `/${value.slice(basePath.length)}`;
  }
  const path = value
    .replace(/\/index\.(html|md)$/i, '')
    .replace(/\.(html|md)$/i, '')
    .replace(/^\/+|\/+$/g, '');
  return path === 'index' ? '' : path;
}

/**
 * Up to three pages close to what was asked: similar paths first, then search hits, in the
 * language asked for and the default one, as read_page suggests them.
 * @param {Site} site
 * @param {string} input
 * @param {Language} [language]
 */
async function suggest(site, input, language) {
  /** @type {Page[]} */
  const found = [];
  const main = defaultLanguage(site);
  const pages = language ? site.pages.filter((page) => [language.code, main.code].includes(pageLanguage(site, page).code)) : site.pages;
  const path = (toPath(site, input) ?? '').toLowerCase();
  if (path) {
    const near = pages
      .map((page) => ({ page, distance: editDistance(path, page.path.toLowerCase()) }))
      .filter(({ distance }) => distance <= Math.max(2, Math.floor(path.length * 0.3)))
      .sort((a, b) => a.distance - b.distance);
    for (const { page } of near.slice(0, 3)) found.push(page);
  }
  const words = input
    .replace(/^[a-z][a-z\d+.-]*:\/\/[^/]+/i, '')
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word.length > 1 && !['md', 'html', 'index', 'docs'].includes(word.toLowerCase()))
    .join(' ')
    .slice(0, MAX_QUERY);
  if (words && found.length < 3) {
    const byPath = new Map(pages.map((page) => [page.path, page]));
    // Close matches only help: an index that can't be read leaves them to the paths, and the answer stays "no page".
    const hits = await searchIn(site, language ?? main, words, 20).catch(() => []);
    for (const hit of hits) {
      const page = byPath.get(hit.path);
      if (page && !found.includes(page)) found.push(page);
      if (found.length === 3) break;
    }
  }
  return found;
}

/**
 * How many single-character edits turn `a` into `b`.
 * @param {string} a
 * @param {string} b
 */
function editDistance(a, b) {
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      current[j] = Math.min((previous[j] ?? 0) + 1, (current[j - 1] ?? 0) + 1, (previous[j - 1] ?? 0) + cost);
    }
    previous = current;
  }
  return previous[b.length] ?? 0;
}

/**
 * For a page made once for each value of the `[name]` folders it is in, the line that names its values.
 * @param {Page} page
 */
function variantLine(page) {
  const props = page.props;
  if (!props || typeof props !== 'object' || Object.keys(props).length === 0) return undefined;
  return `Variant: ${Object.entries(props).map(([name, value]) => `${oneLine(name)} = ${oneLine(String(value))}`).join(', ')}.`;
}

/**
 * The line under a page's URL that names its language and the other languages it is in.
 * @param {Site} site
 * @param {Page} page
 * @param {Language} [untranslated]
 */
function languageNote(site, page, untranslated) {
  const own = `Language: ${languageLabel(pageLanguage(site, page))}`;
  const others = translationsOf(site, page).map((language) => languageLabel(language));
  const also = others.length > 0 ? ` Also in ${listed(others)}: pass language to read one.` : '';
  if (untranslated) return `${own}, as this page isn't translated into ${languageLabel(untranslated)} yet.${also}`;
  return `${own}.${also || ' Only in this language.'}`;
}

// ---- Sections and languages, as src/mcp/server.ts and src/mcp/languages.ts name them ---------------

/**
 * The site's sections, in page order.
 * @param {Site} site
 * @returns {Section[]}
 */
function sectionsOf(site) {
  /** @type {Map<string, Section>} */
  const sections = new Map();
  for (const page of site.pages) {
    const name = page.sectionName ?? '';
    if (name && !sections.has(name)) sections.set(name, { name, title: page.section });
  }
  return [...sections.values()];
}

/** @param {Section} section */
const sectionLabel = (section) => `${oneLine(section.title)} (\`${section.name}\`)`;

/**
 * What the tools' `language` says: the site's languages.
 * @param {Language[]} languages
 */
function languageHelp(languages) {
  /** @param {Language} language */
  const named = (language) => {
    const about = [...(language.name !== language.code ? [oneLine(language.name)] : []), ...(language.default ? ['the default'] : [])];
    return about.length > 0 ? `${language.code} (${about.join(', ')})` : language.code;
  };
  return `The language of the docs to use. One of: ${languages.map(named).join(', ')}. Without it, the default language`;
}

/** @param {Page} page */
const languageOf = (page) => page.language ?? FIRST_LANGUAGE;

/**
 * Whether the site has the `i18n` setting, so the tools filter by language and name the languages.
 * @param {Site} site
 */
const isTranslated = (site) => (site.languages?.length ?? 0) > 0;

/**
 * The site's languages, the default first. A site without translations has one: its pages'.
 * @param {Site} site
 * @returns {Language[]}
 */
function languagesOf(site) {
  if (site.languages && site.languages.length > 0) return site.languages;
  const code = site.pages[0] ? languageOf(site.pages[0]) : FIRST_LANGUAGE;
  return [{ code, name: code, default: true }];
}

/**
 * @param {Site} site
 * @returns {Language}
 */
function defaultLanguage(site) {
  const languages = languagesOf(site);
  return languages.find((language) => language.default) ?? /** @type {Language} */ (languages[0]);
}

/**
 * How a language is named in answers: `Tiếng Việt (`vi`)`, or `` `ja` `` for a language without a
 * name. With `withDefault`, the default language says so.
 * @param {Language} language
 * @param {boolean} [withDefault]
 */
function languageLabel(language, withDefault = false) {
  const name = language.name.replace(/\s+/g, ' ').trim();
  const mark = withDefault && language.default ? ', the default' : '';
  if (name && name !== language.code) return `${name} (\`${language.code}\`${mark})`;
  return `\`${language.code}\`${mark ? ' (the default)' : ''}`;
}

/**
 * `a`, `a and b`, `a, b and c`.
 * @param {string[]} items
 */
function listed(items) {
  return items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items.at(-1)}` : (items[0] ?? '');
}

/**
 * Every language of a site, for answers.
 * @param {Site} site
 */
function languagesLine(site) {
  return `Languages: ${languagesOf(site).map((language) => languageLabel(language, true)).join(', ')}.`;
}

/**
 * The language a tool was asked for, matched without regard to capitals, or the default one when
 * none was asked for. An unknown code is an error that lists the codes.
 * @param {Site} site
 * @param {string | undefined} code
 * @returns {Language | { error: string }}
 */
function pickLanguage(site, code) {
  if (code === undefined) return defaultLanguage(site);
  const found = languagesOf(site).find((language) => language.code.toLowerCase() === code.trim().toLowerCase());
  if (found) return found;
  const valid = isTranslated(site) ? languagesLine(site) : 'These docs are in one language, so leave out language.';
  return { error: `There is no language ${JSON.stringify(code)}. ${valid}` };
}

/**
 * A page's language, as the site lists it.
 * @param {Site} site
 * @param {Page} page
 * @returns {Language}
 */
function pageLanguage(site, page) {
  const code = languageOf(page);
  return languagesOf(site).find((language) => language.code === code) ?? { code, name: code };
}

/**
 * The pages in a language, in pages.json's order: its sidebar's.
 * @param {Site} site
 * @param {Language} language
 */
function pagesIn(site, language) {
  return site.pages.filter((page) => languageOf(page) === language.code);
}

/**
 * A page's address in its language, without the prefix: the same for a page and its translations.
 * @param {Site} site
 * @param {Page} page
 */
function basePathOf(site, page) {
  const language = languageOf(page);
  if (language === defaultLanguage(site).code) return page.path;
  if (page.path === language) return '';
  return page.path.startsWith(`${language}/`) ? page.path.slice(language.length + 1) : page.path;
}

/**
 * Splits an address that starts with a language other than the default into that language and the rest.
 * @param {Site} site
 * @param {string} path
 * @returns {{ language: Language, basePath: string } | undefined}
 */
function splitAddress(site, path) {
  const first = (path.split('/')[0] ?? '').toLowerCase();
  const main = defaultLanguage(site);
  const language = languagesOf(site).find((each) => each.code !== main.code && each.code.toLowerCase() === first);
  return language && { language, basePath: path.slice(first.length + 1) };
}

/**
 * The page at an address in a language, matched as written, then without regard to capitals.
 * @param {Site} site
 * @param {Language} language
 * @param {string} basePath
 */
function pageIn(site, language, basePath) {
  const path = language.code === defaultLanguage(site).code ? basePath : basePath ? `${language.code}/${basePath}` : language.code;
  const pages = pagesIn(site, language);
  return pages.find((page) => page.path === path) ?? pages.find((page) => page.path.toLowerCase() === path.toLowerCase());
}

/**
 * The languages a page is translated into, besides its own, in the site's order.
 * @param {Site} site
 * @param {Page} page
 */
function translationsOf(site, page) {
  const basePath = basePathOf(site, page);
  return languagesOf(site).filter((language) => language.code !== languageOf(page) && pageIn(site, language, basePath));
}

// ---- Search, as the MCP server and the search endpoint search ---------------------------------

/** Each language's index, by its file, read the first time it is searched. @type {Map<string, Promise<import('./app.js').Index>>} */
const indexes = new Map();
/** Whether to ask the search endpoint: with `"search": {"server": true}`, until it fails once. */
let asking = true;

/**
 * The best matches in one language's pages, as the MCP server finds them: from the search
 * endpoint when the site has one, or else from the language's own index, downloaded once. The
 * default language's index is `search.json`; each other language has its own, `search.vi.json`.
 * @param {Site} site
 * @param {Language} language
 * @param {string} query
 * @param {number} limit
 * @param {string} [section]
 * @param {AbortSignal} [signal]
 * @returns {Promise<Hit[]>}
 */
async function searchIn(site, language, query, limit, section, signal) {
  const own = isTranslated(site) && !language.default;
  if (site.searchServer && asking && query.trim()) {
    const hits = await ask(own ? language.code : '', query, limit, section, signal);
    if (hits) return hits;
  }
  const file = own ? `search.${language.code}.json` : 'search.json';
  let index = indexes.get(file);
  if (!index) {
    index = Promise.all([import(MINISEARCH), get(`_plainnib/${file}`).then((response) => response.json())]).then(([module, data]) =>
      module.default.loadJS(data.index, { ...data.options, tokenize: searchTerms, searchOptions: data.searchOptions }),
    );
    indexes.set(file, index);
    // A file that couldn't be read is read again next time.
    index.catch(() => indexes.delete(file));
  }
  const results = findResults(await index, query, section ?? '');
  return results.slice(0, limit).map((found) => {
    const result = /** @type {import('./app.js').Result & { path: string, anchor: string }} */ (found);
    return {
      path: String(result.path),
      anchor: String(result.anchor),
      title: String(result.title),
      heading: String(result.heading),
      url: String(result.url),
      snippet: makeSnippet(String(result.text), result.terms),
    };
  });
}

/**
 * Asks the site's search endpoint, `_plainnib/search`, which answers from the same index. Gives
 * nothing when it fails (no answer in time, a status other than 200, or an answer that isn't a
 * list of results), and then stops asking for the rest of the visit.
 * @param {string} lang `''` for the default language
 * @param {string} query
 * @param {number} limit
 * @param {string | undefined} section
 * @param {AbortSignal | undefined} signal
 * @returns {Promise<Hit[] | undefined>}
 */
async function ask(lang, query, limit, section, signal) {
  const url = new URL('_plainnib/search', home);
  url.search = new URLSearchParams({ q: query, limit: String(limit), ...(lang ? { lang } : {}), ...(section ? { section } : {}) }).toString();
  try {
    const timeout = AbortSignal.timeout(ASK_TIMEOUT);
    const response = await fetch(url, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout, headers: { accept: 'application/json' } });
    if (response.status !== 200) throw new Error(`search: ${response.status}`);
    const results = (await response.json())?.results;
    if (!isHitList(results)) throw new Error('search: not a list of results');
    return results;
  } catch (error) {
    if (signal?.aborted) throw error;
    asking = false;
    return undefined;
  }
}

/**
 * Whether the search endpoint's answer is a list of results.
 * @param {unknown} value
 * @returns {value is Hit[]}
 */
function isHitList(value) {
  return (
    Array.isArray(value) &&
    value.every(
      (hit) =>
        typeof hit === 'object' &&
        hit !== null &&
        ['path', 'anchor', 'title', 'heading', 'url', 'snippet'].every((key) => typeof hit[key] === 'string'),
    )
  );
}

// Last, once everything above is defined.
const context = 'modelContext' in document ? /** @type {ModelContext | undefined} */ (document.modelContext) : undefined;
if (context) {
  offerTools(context).catch((error) => console.error('plainnib: the tools for the agent in the browser (WebMCP) could not be offered.', error));
}
