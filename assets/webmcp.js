// @ts-check
// The tools a page offers the agent in the reader's browser through WebMCP, with the `webmcp`
// setting. list_pages, read_page and search_docs are plainnib's MCP server's own tools (see
// src/mcp/server.ts, src/mcp/languages.ts and src/mcp/versions.ts), with the same names, inputs and answers, read from
// the site's own files: `_plainnib/pages.json`, the search index or the search endpoint, and the
// Markdown copies. open_page shows one of the site's pages in this tab. app.js loads this script
// only where the browser has `document.modelContext`. Nothing is asked of any site but this one.
//
// The tools' names, descriptions and inputs are the server's, as the build lists them for the site
// in `_plainnib/webmcp.json` (see src/mcp/webmcp.ts). That small file is all a page reads to offer
// them: the page list, the index and the Markdown copies are read once a tool is called.

import { findResults, makeSnippet, searchTerms } from './app.js';

/**
 * The parts of WebMCP this script uses, from the draft of 10 December 2026. A tool's `execute`
 * answers with text: the MCP server's answer, or when it fails, the server's message, as the
 * browser gives an agent nothing of a tool's own error.
 * @typedef {{ readOnlyHint?: boolean, untrustedContentHint?: boolean }} ToolAnnotations
 * @typedef {(input: unknown, options?: { signal?: AbortSignal }) => Promise<string>} Execute
 * @typedef {{ name: string, title: string, description: string, inputSchema: Schema, annotations?: ToolAnnotations, execute: Execute }} Tool
 * @typedef {{ registerTool(tool: Tool, options?: { signal?: AbortSignal }): Promise<unknown> | undefined }} ModelContext
 *
 * A tool's input, as JSON Schema: the same as the MCP server lists.
 * @typedef {{ type: 'string' | 'integer', description?: string, minLength?: number, maxLength?: number, minimum?: number, maximum?: number, default?: unknown }} Property
 * @typedef {{ type: 'object', properties: Record<string, Property>, required?: string[] }} Schema
 *
 * What `_plainnib/webmcp.json` holds, as src/mcp/webmcp.ts writes it: a tool, but for `execute`.
 * @typedef {Omit<Tool, 'execute'>} Definition
 * @typedef {{ version: number, tools: Definition[] }} ToolsFile
 *
 * What `_plainnib/pages.json` holds, as src/build.ts writes it.
 * @typedef {{ code: string, name: string, default?: true }} Language
 * @typedef {{ name: string, label: string, default?: true, url?: string }} Version
 * @typedef {{ path: string, language?: string, version?: string, title: string, description: string, section: string, sectionName?: string, url: string, markdown: string, fields?: Record<string, unknown>, props?: Record<string, unknown> }} Page
 * @typedef {{ version: number, title: string, url: string | null, searchServer?: true, languages?: Language[], versions?: Version[], pages: Page[] }} Site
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
 * Reads the tools' definitions, then registers the four tools. A tool that can't be registered,
 * such as one whose name the page already uses, is reported here and doesn't stop the others.
 * @param {ModelContext} context
 */
async function offerTools(context) {
  if (typeof context.registerTool !== 'function') throw new Error("This browser's WebMCP has no registerTool.");
  const definitions = await loadTools();
  for (const tool of toolsOf(definitions)) {
    try {
      await context.registerTool(tool);
    } catch (error) {
      console.error(`plainnib: the WebMCP tool ${tool.name} could not be registered.`, error);
    }
  }
}

/** The tools' definitions, from `_plainnib/webmcp.json`. */
async function loadTools() {
  const file = /** @type {ToolsFile} */ (await (await get('_plainnib/webmcp.json')).json());
  if (file?.version !== 1 || !Array.isArray(file.tools)) throw new Error('_plainnib/webmcp.json is not a list of plainnib tools, or was made by a different version.');
  return file.tools;
}

/** The site's page list, read the first time a tool needs it. @type {Promise<Site> | undefined} */
let siteRead;

/** The site's `_plainnib/pages.json`, read once, or again after it couldn't be. */
function loadSite() {
  if (!siteRead) {
    siteRead = get('_plainnib/pages.json')
      .then((response) => response.json())
      .then((/** @type {Site} */ site) => {
        if (site?.version !== 1 || !Array.isArray(site.pages)) throw new Error('_plainnib/pages.json is not a plainnib page list, or was made by a different version.');
        return site;
      });
    siteRead.catch(() => {
      siteRead = undefined;
    });
  }
  return siteRead;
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
 * What each of the MCP server's tools does, by its name.
 * @type {Record<string, (input: Record<string, unknown>, signal: AbortSignal | undefined) => Promise<string>>}
 */
const ANSWERS = {
  list_pages: async (input) =>
    listPages(await loadSite(), /** @type {string | undefined} */ (input.language), /** @type {string | undefined} */ (input.version)),
  read_page: async (input, signal) =>
    readPage(
      await loadSite(),
      /** @type {string} */ (input.url),
      /** @type {string | undefined} */ (input.language),
      /** @type {string | undefined} */ (input.version),
      signal,
    ),
  search_docs: async (input, signal) =>
    searchDocs(
      await loadSite(),
      /** @type {string} */ (input.query),
      /** @type {number} */ (input.limit),
      /** @type {string | undefined} */ (input.section),
      /** @type {string | undefined} */ (input.language),
      /** @type {string | undefined} */ (input.version),
      signal,
    ),
};

/**
 * The four tools: the MCP server's three, as webmcp.json defines them for this site, and
 * open_page, which takes a page as read_page does, with `language` only when the site has
 * languages, and `version` only when it has versions.
 * @param {Definition[]} definitions
 * @returns {Tool[]}
 */
function toolsOf(definitions) {
  /** @type {Tool[]} */
  const tools = [];
  for (const definition of definitions) {
    const answer = ANSWERS[definition.name];
    if (answer) tools.push(tool(definition, answer));
  }
  const reading = definitions.find((definition) => definition.name === 'read_page');
  if (reading) {
    const translated = 'language' in reading.inputSchema.properties;
    const versioned = 'version' in reading.inputSchema.properties;
    const opening = {
      name: 'open_page',
      title: 'Open a page',
      description:
        "Shows one page of the docs in the reader's browser tab, so the reader sees what you found. Pass its URL or path, " +
        'as list_pages or search_docs give it. Only pages of these docs can be opened.' +
        (translated ? " With language, opens that language's version of the page." : '') +
        (versioned ? ' With version, opens the page in that version of the docs.' : ''),
      inputSchema: reading.inputSchema,
    };
    tools.push(
      tool(opening, async (input) =>
        openPage(
          await loadSite(),
          /** @type {string} */ (input.url),
          /** @type {string | undefined} */ (input.language),
          /** @type {string | undefined} */ (input.version),
        ),
      ),
    );
  }
  return tools;
}

/**
 * A tool whose `execute` checks its input as the MCP server does, then answers with `answer`'s text.
 * When it fails, it answers with the message the MCP server gives with `isError`, and says so in the
 * console: the browser would give the agent only that the tool failed. A call the agent stops is
 * left to fail.
 * @param {Definition} definition
 * @param {(input: Record<string, unknown>, signal: AbortSignal | undefined) => Promise<string>} answer
 * @returns {Tool}
 */
function tool({ name, title, description, inputSchema, annotations }, answer) {
  return {
    name,
    title,
    description,
    inputSchema,
    ...(annotations ? { annotations } : {}),
    execute: async (input, options) => {
      const signal = options?.signal;
      try {
        return await answer(checkInput(name, inputSchema, input), signal);
      } catch (error) {
        if (signal?.aborted) throw error;
        const message = error instanceof Error ? error.message : String(error);
        console.warn(`plainnib: the WebMCP tool ${name} failed: ${message}`);
        return message;
      }
    },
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
 * list_pages: every page in a language, and with versions in a version, in the sidebar's order, by section.
 * @param {Site} site
 * @param {string | undefined} code
 * @param {string | undefined} name
 */
async function listPages(site, code, name) {
  const chosen = pickLanguage(site, code);
  if ('error' in chosen) throw new Error(chosen.error);
  const version = pickVersion(site, name);
  if (version && 'error' in version) throw new Error(version.error);
  const translated = isTranslated(site);
  const shown = version ? versionSite(site, version) : site;
  const pages = translated ? pagesIn(shown, chosen) : shown.pages;
  const count = `${pages.length} page${pages.length === 1 ? '' : 's'}`;
  const lines = [`${site.title}: ${count}.`];
  if (translated || version) {
    const missing = translated && !chosen.default ? ' Pages not yet translated are listed in the default language only.' : '';
    lines[0] = `${site.title}: ${count}${whereIn(translated ? languageLabel(chosen) : undefined, version)}.${missing}`;
    if (translated) lines.push(`${languagesLine(site)} Pass language to list another.`);
    if (version) lines.push(`${versionsLine(site)} Pass version to list another.`);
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
 * read_page: a page's Markdown copy, with its URL, and its values, languages and versions, under its title.
 * @param {Site} site
 * @param {string} url
 * @param {string | undefined} code
 * @param {string | undefined} name
 * @param {AbortSignal} [signal]
 */
async function readPage(site, url, code, name, signal) {
  const { page, untranslated, version, shown } = await locate(site, url, code, name);
  const markdown = await (await get(page.markdown, signal)).text();
  const newline = markdown.indexOf('\n');
  const values = variantLine(page);
  let about = (values ? `\n${values}` : '') + (isTranslated(site) ? `\n${languageNote(shown, page, untranslated)}` : '');
  if (version) {
    // The same page in the other versions: at the same address in its language.
    const others = versionsWith(site, version, (pages) => pageIn(pages, pageLanguage(shown, page), basePathOf(shown, page)) !== undefined);
    about += `\n${versionNote(version, others)}`;
  }
  return newline === -1 ? markdown : `${markdown.slice(0, newline)}\n\nURL: ${page.url}${about}\n${markdown.slice(newline + 1)}`;
}

/**
 * search_docs: the best-matching parts of pages in a language, and with versions in a version, numbered.
 * @param {Site} site
 * @param {string} query
 * @param {number} limit
 * @param {string | undefined} section
 * @param {string | undefined} code
 * @param {string | undefined} name
 * @param {AbortSignal} [signal]
 */
async function searchDocs(site, query, limit, section, code, name, signal) {
  const chosen = pickLanguage(site, code);
  if ('error' in chosen) throw new Error(chosen.error);
  const version = pickVersion(site, name);
  if (version && 'error' in version) throw new Error(version.error);
  if (section !== undefined) {
    // With versions, the sections of the version searched.
    const sections = sectionsOf(version ? versionSite(site, version) : site);
    if (!sections.some((known) => known.name === section)) {
      const valid = sections.length ? `The sections are: ${sections.map(sectionLabel).join(', ')}.` : 'These docs have no sections; search without one.';
      throw new Error(`There is no section ${JSON.stringify(section)}${version ? ` in version ${versionLabel(version, true)}` : ''}. ${valid}`);
    }
  }
  const byPath = new Map(site.pages.map((page) => [page.path, page]));
  // With translations, only the pages in one language are searched: the default one unless another is asked for.
  // With versions, only the pages in one version, likewise.
  const translated = isTranslated(site);
  const hits = await searchIn(site, translated ? chosen : defaultLanguage(site), query, limit, section, signal, version);
  /** @type {string[]} */
  const notes = [];
  if (translated) {
    const missing = chosen.default ? '' : ' Pages not yet translated are searched in the default language only.';
    notes.push(`${languagesLine(site)} Pass language to search another.${missing}`);
  }
  if (version) notes.push(`${versionsLine(site)} Pass version to search another.`);
  const languages = notes.length > 0 ? `\n\n${notes.join('\n')}` : '';
  const where = whereIn(translated ? languageLabel(chosen) : undefined, version);
  if (hits.length === 0) {
    return `No results for ${JSON.stringify(query)}${where}${section ? ` in the ${JSON.stringify(section)} section` : ''}.${languages}`;
  }
  const lines = hits.map((hit, i) => {
    const page = byPath.get(hit.path);
    const url = (page?.url ?? hit.url) + (hit.anchor ? `#${hit.anchor}` : '');
    const heading = hit.heading && hit.heading !== hit.title ? ` › ${oneLine(hit.heading)}` : '';
    return `${i + 1}. ${oneLine(hit.title)}${heading}\n   ${url}\n   ${oneLine(hit.snippet)}`;
  });
  const intro = where ? `Results${where}:\n\n` : '';
  return `${intro}${lines.join('\n\n')}${languages}`;
}

/**
 * open_page: shows a page in this tab. Only a page of pages.json, found as read_page finds it, and
 * only at this site's own address: an address on another site, or one that isn't a web address,
 * is refused.
 * @param {Site} site
 * @param {string} url
 * @param {string | undefined} code
 * @param {string | undefined} name
 */
async function openPage(site, url, code, name) {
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
  const found = (await locate(site, written, code, name)).page;
  // In a version, the page as the page list has it, at its address with the version's name.
  const page = site.pages.find((each) => each.markdown === found.markdown) ?? found;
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
 * `language`, in that language, and with versions, in the version asked for, or else the one its
 * address names, or else the default one. Fails with read_page's message, with close matches, when
 * there is none. `shown` is the pages of the page's version, as a site of their own (see `versionSite`).
 * @param {Site} site
 * @param {string} url
 * @param {string | undefined} code
 * @param {string | undefined} name
 * @returns {Promise<{ page: Page, untranslated?: Language, version?: Version, shown: Site }>}
 */
async function locate(site, url, code, name) {
  const picked = code === undefined ? undefined : pickLanguage(site, code);
  if (picked && 'error' in picked) throw new Error(picked.error);
  const asked = name === undefined ? undefined : pickVersion(site, name);
  if (asked && 'error' in asked) throw new Error(asked.error);
  const translated = isTranslated(site);
  // Without translations, the one language there is changes nothing.
  const chosen = translated ? picked : undefined;
  let path = toPath(site, url);
  /** @type {Version | undefined} */
  let version;
  let shown = site;
  if (isVersioned(site)) {
    const split = path === undefined ? undefined : splitVersion(site, path);
    version = asked ?? split?.version ?? defaultVersion(site);
    if (version) shown = versionSite(site, version);
    if (split) path = split.path;
  }
  const found = pageAt(shown, path);
  let page = found;
  /** Set when the page isn't translated into the language asked for, so its original is given. @type {Language | undefined} */
  let untranslated;
  if (translated && (chosen || !found)) {
    // The address without its language, so any language's address, or none, finds the version asked for.
    // An address in a language that isn't in the list, such as `vi/guides/setup`, is a page not yet translated into it.
    const rest = found ? undefined : path;
    const prefixed = rest === undefined ? undefined : splitAddress(shown, rest);
    const basePath = found ? basePathOf(shown, found) : (prefixed?.basePath ?? rest);
    const wanted = chosen ?? prefixed?.language;
    if (wanted && basePath !== undefined) {
      page = pageIn(shown, wanted, basePath);
      if (!page) {
        page = pageIn(shown, defaultLanguage(shown), basePath);
        if (page) untranslated = wanted;
      }
      const elsewhere = page ? [] : languagesOf(shown).filter((language) => pageIn(shown, language, basePath));
      if (elsewhere.length > 0) {
        const where = listed(elsewhere.map((language) => languageLabel(language)));
        throw new Error(`The page at ${JSON.stringify(url)} isn't${whereIn(languageLabel(wanted), version)}. It is in ${where}.`);
      }
    }
  }
  if (!page && version && path !== undefined) {
    // An address in a version on a site of its own is read there.
    const away = asked ? undefined : hostedAt(site, path);
    if (away) throw new Error(away.error);
    // A page another version has, in any language.
    const at = path;
    const others = versionsWith(site, version, (pages) => anyLanguage(pages, at));
    if (others.length > 0) {
      const where = listed(others.map((other) => versionLabel(other, true)));
      throw new Error(`The page at ${JSON.stringify(url)} isn't in version ${versionLabel(version, true)}. It is in ${where}: pass version to read it there.`);
    }
  }
  if (!page) {
    const close = await suggest(site, shown, path, url, chosen, version);
    const where = whereIn(chosen && languageLabel(chosen), version);
    const hint = close.length > 0 ? ` Close matches:\n${close.map((p) => `- ${p.title}: ${p.url}`).join('\n')}` : '';
    throw new Error(`There is no page at ${JSON.stringify(url)}${where}.${hint}`);
  }
  return { page, ...(untranslated ? { untranslated } : {}), ...(version ? { version } : {}), shown };
}

/**
 * The page at an address, as `toPath` gives it from what an agent passes, matched as written, then
 * without regard to capitals. Only looks the address up in the page list.
 * @param {Site} site
 * @param {string | undefined} path
 */
function pageAt(site, path) {
  if (path === undefined) return undefined;
  return site.pages.find((page) => page.path === path) ?? site.pages.find((page) => page.path.toLowerCase() === path.toLowerCase());
}

/**
 * Whether there is a page at an address in some language: in its own, or at the address it has in each.
 * @param {Site} site
 * @param {string} path
 */
function anyLanguage(site, path) {
  if (pageAt(site, path)) return true;
  if (!isTranslated(site)) return false;
  const basePath = splitAddress(site, path)?.basePath ?? path;
  return languagesOf(site).some((language) => pageIn(site, language, basePath));
}

/**
 * The address of the page an agent passes: a full URL, a path, with or without slashes, `.md`,
 * `index.html`, a `#fragment` or a query.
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
 * language asked for and the default one, and with versions in the version looked in, as
 * read_page suggests them. `shown` is the pages looked in, and `asked` the address asked for in them.
 * @param {Site} site
 * @param {Site} shown
 * @param {string | undefined} asked
 * @param {string} input
 * @param {Language} [language]
 * @param {Version} [version]
 */
async function suggest(site, shown, asked, input, language, version) {
  /** @type {Page[]} */
  const found = [];
  const main = defaultLanguage(shown);
  const pages = language ? shown.pages.filter((page) => [language.code, main.code].includes(pageLanguage(shown, page).code)) : shown.pages;
  const path = (asked ?? '').toLowerCase();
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
    const hits = await searchIn(site, language ?? main, words, 20, undefined, undefined, version).catch(() => []);
    for (const hit of hits) {
      // A version's index gives its pages' own addresses, which name the version.
      const page = byPath.get(version ? splitVersion(site, hit.path, version).path : hit.path);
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

// ---- Versions, as src/mcp/versions.ts names them ----------------------------------------------------

/**
 * Whether the site has the `versions` setting, so the tools take a version and name the versions.
 * @param {Site} site
 */
const isVersioned = (site) => (site.versions?.length ?? 0) > 0;

/**
 * The site's versions, newest first; none without the setting.
 * @param {Site} site
 * @returns {Version[]}
 */
const versionsOf = (site) => site.versions ?? [];

/**
 * The versions built with the site: all but those hosted elsewhere.
 * @param {Site} site
 */
const localVersions = (site) => versionsOf(site).filter((version) => version.url === undefined);

/**
 * The default version, whose pages' addresses have no prefix.
 * @param {Site} site
 * @returns {Version | undefined}
 */
function defaultVersion(site) {
  return versionsOf(site).find((version) => version.default) ?? localVersions(site)[0];
}

/**
 * How a version is named in answers. With `full`, the default version says so, and a version
 * hosted elsewhere gives its address.
 * @param {Version} version
 * @param {boolean} [full]
 */
function versionLabel(version, full = false) {
  const label = oneLine(version.label);
  const notes = full ? [...(version.default ? ['the default'] : []), ...(version.url !== undefined ? [`on its own site, ${version.url}`] : [])] : [];
  if (label && label !== version.name) return `${label} (${[`\`${version.name}\``, ...notes].join(', ')})`;
  return `\`${version.name}\`${notes.length > 0 ? ` (${notes.join(', ')})` : ''}`;
}

/**
 * Every version of a site, for answers.
 * @param {Site} site
 */
function versionsLine(site) {
  return `Versions: ${versionsOf(site).map((version) => versionLabel(version, true)).join(', ')}.`;
}

/**
 * The version a tool was asked for, matched without regard to capitals, or the default one when
 * none was asked for; nothing for docs without versions, when none was.
 * @param {Site} site
 * @param {string | undefined} name
 * @returns {Version | { error: string } | undefined}
 */
function pickVersion(site, name) {
  if (!isVersioned(site)) return name === undefined ? undefined : { error: 'These docs have no versions, so leave out version.' };
  if (name === undefined) return defaultVersion(site);
  const found = versionsOf(site).find((version) => version.name.toLowerCase() === name.trim().toLowerCase());
  if (!found) return { error: `There is no version ${JSON.stringify(name)}. ${versionsLine(site)}` };
  if (found.url !== undefined) {
    return { error: `The version ${versionLabel(found)} isn't part of these docs: it is on a site of its own, at ${found.url}. ${versionsLine(site)}` };
  }
  return found;
}

/**
 * For an address that starts with the name of a version on a site of its own, the message that says where it is.
 * @param {Site} site
 * @param {string} path
 * @returns {{ error: string } | undefined}
 */
function hostedAt(site, path) {
  const code = languageAt(site, path);
  const first = ((code === undefined ? path : path.slice(code.length + 1)).split('/')[0] ?? '').toLowerCase();
  const away = versionsOf(site).find((version) => version.url !== undefined && version.name.toLowerCase() === first);
  const picked = away && pickVersion(site, away.name);
  return picked && 'error' in picked ? picked : undefined;
}

/**
 * The code of a language other than the default that a path starts with, as it is written there.
 * @param {Site} site
 * @param {string} path
 */
function languageAt(site, path) {
  const first = path.split('/')[0] ?? '';
  const main = defaultLanguage(site).code;
  const found = languagesOf(site).find((language) => language.code !== main && language.code.toLowerCase() === first.toLowerCase());
  return found && first;
}

/**
 * An address without the name of a version other than the default that starts it, after the
 * language's code. `version` says which version's name to take out; without it, any version built
 * with the site, and the answer names the version, or the default one when the address names none.
 * @param {Site} site
 * @param {string} path
 * @param {Version} [version]
 * @returns {{ version: Version | undefined, path: string }}
 */
function splitVersion(site, path, version) {
  const code = languageAt(site, path);
  const rest = code === undefined ? path : path.slice(code.length + 1);
  const first = (rest.split('/')[0] ?? '').toLowerCase();
  const main = defaultVersion(site);
  const named = (version ? [version] : localVersions(site)).find((each) => each !== main && each.name.toLowerCase() === first && each.url === undefined);
  if (!named) return { version: version ?? main, path };
  const after = rest.slice(first.length + 1);
  return { version: named, path: code === undefined ? after : after ? `${code}/${after}` : code };
}

/**
 * A version's pages as a site of their own, each at its address without the version's name.
 * @param {Site} site
 * @param {Version} version
 * @returns {Site}
 */
function versionSite(site, version) {
  const pages = site.pages.filter((page) => page.version === version.name).map((page) => ({ ...page, path: splitVersion(site, page.path, version).path }));
  return { ...site, pages };
}

/**
 * The other versions built with the site whose pages `has` says have the page, in the site's order.
 * @param {Site} site
 * @param {Version} version
 * @param {(pages: Site) => boolean} has
 */
function versionsWith(site, version, has) {
  return localVersions(site).filter((other) => other !== version && has(versionSite(site, other)));
}

/**
 * The line under a page's URL that names its version and the other versions it is in.
 * @param {Version} version
 * @param {Version[]} others
 */
function versionNote(version, others) {
  const also = others.length > 0 ? ` Also in ${listed(others.map((other) => versionLabel(other, true)))}: pass version to read one.` : ' Only in this version.';
  return `Version: ${versionLabel(version, true)}.${also}`;
}

/**
 * Where an answer's pages are, after "in": the language, the version, or both.
 * @param {string | undefined} language
 * @param {Version | undefined} version
 */
function whereIn(language, version) {
  const parts = [...(language ? [language] : []), ...(version ? [`version ${versionLabel(version, true)}`] : [])];
  return parts.length > 0 ? ` in ${parts.join(', ')}` : '';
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
 * With `version`, other than the default one, that version's, which has its own in its folder:
 * `versions/1.x/search.json`.
 * @param {Site} site
 * @param {Language} language
 * @param {string} query
 * @param {number} limit
 * @param {string} [section]
 * @param {AbortSignal} [signal]
 * @param {Version} [version]
 * @returns {Promise<Hit[]>}
 */
async function searchIn(site, language, query, limit, section, signal, version) {
  const own = isTranslated(site) && !language.default;
  const other = version && !version.default ? version.name : '';
  if (site.searchServer && asking && query.trim()) {
    const hits = await ask(own ? language.code : '', other, query, limit, section, signal);
    if (hits) return hits;
  }
  const file = `${other && `versions/${other}/`}${own ? `search.${language.code}.json` : 'search.json'}`;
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
 * @param {string} version `''` for the default version
 * @param {string} query
 * @param {number} limit
 * @param {string | undefined} section
 * @param {AbortSignal | undefined} signal
 * @returns {Promise<Hit[] | undefined>}
 */
async function ask(lang, version, query, limit, section, signal) {
  const url = new URL('_plainnib/search', home);
  url.search = new URLSearchParams({ q: query, limit: String(limit), ...(lang ? { lang } : {}), ...(version ? { version } : {}), ...(section ? { section } : {}) }).toString();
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
