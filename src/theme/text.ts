import { CONFIG_FILE, type FrameSetting, type I18nSetting, type SiteConfig } from '../config.ts';
import type { DataFiles } from '../schema/files.ts';
import { esc } from '../util.ts';

/*
 * The words plainnib writes into pages by itself: labels, buttons, messages and the like. English
 * is built in. The `text` part of the `i18n` setting gives them in other languages, as an object or
 * the path of a JSON or YAML file: {"vi": {"toc.title": "Trên trang này"}}. `{name}` marks where a
 * value goes, such as the date in "Last updated {date}". A string a language lacks is shown in English.
 */

/** Every string, in English. */
export const ENGLISH = {
  // The header, the menus and the sidebar.
  'header.skip': 'Skip to content',
  'header.links': 'Links',
  'menu.open': 'Open the menu',
  'menu.close': 'Close the menu',
  'sidebar.label': 'Pages',
  'sections.switch': 'Switch section: {section}',
  'sections.otherPages': 'All other pages',
  'sections.label': 'Sections',
  'breadcrumbs.label': 'Breadcrumbs',
  'banner.close': 'Close this message',
  'theme.label': 'Colour theme',
  'theme.light': 'Light',
  'theme.system': 'Same as the system',
  'theme.dark': 'Dark',
  'language.menu': 'Language: {language}',
  'version.menu': 'Version: {version}',
  'link.newTab': '(opens in a new tab)',
  'github.stars': 'stars',
  // Search.
  'search.button': 'Search',
  'search.label': 'Search the docs',
  'search.close': 'Close search',
  'search.in': 'Search in',
  'search.all': 'All',
  'search.results': 'Results',
  'search.noResults': 'No results for “{query}”',
  'search.noResultsIn': 'No results for “{query}” in {section}',
  'search.unavailable': 'Search is not available right now.',
  // Around the page.
  'toc.title': 'On this page',
  'page.copyMarkdown': 'Copy Markdown',
  'page.openIn': 'Open in {app}',
  'page.edit': 'Edit this page on GitHub',
  'page.lastUpdated': 'Last updated {date}',
  'page.untranslated': "This page hasn't been translated into {language} yet, so it shows the {original} version.",
  'version.unreleased': "This page is for {version}, which isn't released yet. The current version is {current}.",
  'version.unmaintained': 'This page is for {version}, which is no longer maintained. The current version is {current}.',
  'pager.label': 'Previous and next pages',
  'pager.previous': 'Previous',
  'pager.next': 'Next',
  'history.title': 'History',
  'history.people': 'Changed by {names}.',
  'history.by': 'by {name}',
  'footer.credit': 'Built with {product}',
  // "Was this page helpful?"
  'feedback.question': 'Was this page helpful?',
  'feedback.yes': 'Yes',
  'feedback.no': 'No',
  'feedback.comment': 'Anything to add?',
  'feedback.optional': '(optional)',
  'feedback.send': 'Send',
  'feedback.openIssue': 'Open an issue on GitHub',
  'feedback.issueNote': 'Your answer fills in a new issue. Nothing is sent until you submit it on GitHub.',
  'feedback.issueOpened': 'The issue form opened on GitHub in a new tab. Submit it there to send your feedback.',
  'feedback.sending': 'Sending…',
  'feedback.thanks': 'Thank you for your feedback.',
  'feedback.failed': "Your feedback wasn't sent. Please try again in a moment.",
  // In the page's content.
  'heading.link': 'Link to this section',
  'code.copy': 'Copy code',
  'code.typescript': 'TypeScript',
  'code.javascript': 'JavaScript',
  'code.type': 'Type',
  'code.error': 'Error',
  'diagram.failed': "This diagram couldn't be drawn, so its source is shown.",
  'copy.done': 'Copied',
  'copy.failed': "Couldn't copy",
  'zoom.close': 'Close',
  'zoom.image': 'Image',
  'callout.note': 'Note',
  'callout.tip': 'Tip',
  'callout.important': 'Important',
  'callout.warning': 'Warning',
  'callout.caution': 'Caution',
  'callout.error': 'Error',
  'callout.success': 'Success',
  'typeTable.field': 'Field',
  'typeTable.type': 'Type',
  'typeTable.default': 'Default',
  'typeTable.description': 'Description',
  'typeTable.required': 'required',
  'typeTable.deprecated': 'deprecated',
  'graph.label': 'A graph of the pages and the links between them',
  'graph.list': 'Pages and their links',
  'graph.tooLarge': 'There are too many pages here to draw a graph of them.',
  'graph.skip': 'Skip the graph',
  // The "not found" page.
  'notFound.title': 'Page not found',
  'notFound.text': 'There is no page at this address. {home}, or search the docs.',
  'notFound.home': 'Go to the home page',
} satisfies Record<string, string>;

export type TextKey = keyof typeof ENGLISH;
/** The strings of one language. */
export type Text = Readonly<Record<TextKey, string>>;

/**
 * The strings only an optional feature shows, by the setting that turns it on, or for a feature no
 * setting turns on, by the word a page uses it with: `ts2js` code blocks' tab labels, the words
 * screen readers hear before the boxes under a `twoslash` block's lines, and a `<GraphView>`'s
 * words. `headerTabs` is the row of tabs in the header, which `"tabs": "header"` in `frame` shows.
 * A language that lacks one is warned about only when its feature is on, or once a page uses it, so a
 * translated site that doesn't use a feature needn't translate its strings, and a feature added
 * later doesn't stop such a site's `--strict` build.
 */
export const FEATURE_TEXT = {
  mermaid: ['diagram.failed'],
  ts2js: ['code.typescript', 'code.javascript'],
  twoslash: ['code.type', 'code.error'],
  graph: ['graph.label', 'graph.list', 'graph.tooLarge', 'graph.skip'],
  headerTabs: ['sections.label'],
  versions: ['version.menu', 'version.unreleased', 'version.unmaintained'],
} as const satisfies { [Feature in keyof SiteConfig | 'ts2js' | 'twoslash' | 'graph' | 'headerTabs']?: readonly TextKey[] };

/** An optional feature with strings of its own. */
export type TextFeature = keyof typeof FEATURE_TEXT;

/** Which of the optional features with strings of their own are on, as the settings say. */
export type TextFeatures = { readonly [Feature in TextFeature]?: boolean };

/**
 * The settings that turn features on: the features by name, `frame`, whose `"tabs": "header"` with
 * `notebook` is `headerTabs`, and `versions`, on when it lists versions. In `docs`, where tabs are
 * in the header by default, the build turns `headerTabs` on once the site has tabs.
 */
export type TextSettings = Omit<TextFeatures, 'versions'> & {
  readonly frame?: Pick<FrameSetting, 'name' | 'tabs'>;
  readonly versions?: boolean | readonly unknown[];
};

/** Which features the settings turn on. */
function featuresOf(settings: TextSettings): TextFeatures {
  const versions = Array.isArray(settings.versions) ? settings.versions.length > 0 : settings.versions === true;
  return { ...settings, headerTabs: settings.headerTabs === true || (settings.frame?.name === 'notebook' && settings.frame.tabs === 'header'), versions };
}

/** The strings of a site's languages. */
export interface SiteText {
  /** A language's strings, by its code. A language the site doesn't have gets English. */
  (language: string): Text;
  /**
   * Says that a page uses a feature no setting turns on, such as `ts2js` code blocks or a graph. The first
   * time, each language that lacks the feature's strings is warned about, as for a feature a setting
   * turns on.
   */
  use(feature: TextFeature): void;
}

/** The strings a language is warned about lacking: every one but those of features that are off. */
export function wantedKeys(features: TextFeatures): TextKey[] {
  const off = new Set<TextKey>();
  for (const [setting, keys] of Object.entries(FEATURE_TEXT) as [keyof typeof FEATURE_TEXT, readonly TextKey[]][]) {
    if (!features[setting]) for (const key of keys) off.add(key);
  }
  return (Object.keys(ENGLISH) as TextKey[]).filter((key) => !off.has(key));
}

/**
 * The strings the browser scripts show, which a page carries for them when its language's differ
 * from English. assets/app.js holds the same keys, in English, for pages that carry none.
 */
export const SCRIPT_KEYS = [
  'menu.close',
  'copy.done',
  'copy.failed',
  'search.unavailable',
  'search.noResults',
  'search.noResultsIn',
  'zoom.close',
  'zoom.image',
  'github.stars',
  'feedback.sending',
  'feedback.thanks',
  'feedback.failed',
  'feedback.issueOpened',
] as const satisfies readonly TextKey[];

/** The id of the `<script type="application/json">` holding a page's strings for the browser scripts. */
export const SCRIPT_TEXT_ID = 'plainnib-text';

const PLACEHOLDER = /\{([A-Za-z]+)\}/g;

/** A string with its `{name}` places filled in. A place without a value stays as written. */
export function fill(template: string, values: Record<string, string>): string {
  return template.replace(PLACEHOLDER, (whole, name: string) => values[name] ?? whole);
}

/** Like `fill`, for HTML: the string's own words are escaped, and the values are HTML already. */
export function fillHtml(template: string, values: Record<string, string>): string {
  let html = '';
  let at = 0;
  for (const match of template.matchAll(PLACEHOLDER)) {
    const value = values[match[1] ?? ''];
    if (value === undefined) continue;
    html += esc(template.slice(at, match.index)) + value;
    at = match.index + match[0].length;
  }
  return html + esc(template.slice(at));
}

/** Whether a language is English, whose strings are built in: `en`, `en-GB`, `en-US`. */
export function isEnglish(code: string): boolean {
  return code === 'en' || code.startsWith('en-');
}

/**
 * The JSON a page carries for the browser scripts: their strings in the page's language. Nothing
 * when they are all as in English, so the scripts use their own.
 */
export function scriptText(text: Text): string | undefined {
  if (SCRIPT_KEYS.every((key) => text[key] === ENGLISH[key])) return undefined;
  const strings = Object.fromEntries(SCRIPT_KEYS.map((key) => [key, text[key]]));
  // `<` is written as an escape, so the strings can't end the script element.
  return JSON.stringify(strings).replaceAll('<', '\\u003c');
}

/** Names as a list, as the language writes one: `Ann, Bob and Cy`, `Ann, Bob và Cy`, `Ann、Bob、Cy`. */
export function listOf(names: string[], language: string): string {
  if (language !== 'en' && Intl.ListFormat.supportedLocalesOf(language).length > 0) {
    return new Intl.ListFormat(language, { type: 'conjunction' }).format(names);
  }
  return names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

/** What the `text` setting says, by language: only the strings it gives. */
type Given = Record<string, Record<string, string>>;

/**
 * Reads the `text` part of the `i18n` setting, from the settings or the file it names, and returns
 * each language's strings. Warns once for each language that lacks strings, naming them, and for
 * each key or `{name}` that plainnib doesn't know, as those are likely typos. The strings of an
 * optional feature that `settings` don't turn on aren't asked for, until `use` says a page uses
 * it. A setting or file of the wrong shape stops the build.
 */
export function readSiteText(
  i18n: I18nSetting | undefined,
  files: DataFiles,
  warn: (message: string) => void,
  settings: TextSettings = {},
): SiteText {
  if (!i18n) return Object.assign(() => ENGLISH, { use() {} });
  const features = featuresOf(settings);
  const { given, where, at } = readGiven(i18n.text, files);
  const known = new Set(Object.keys(ENGLISH));
  const wanted = wantedKeys(features);
  const quoted = (names: string[]) => names.map((name) => `"${name}"`).join(', ');
  for (const code of Object.keys(given)) {
    if (!i18n.languages.includes(code)) {
      warn(`${where} has strings for "${code}", which isn't one of the codes in "i18n.languages", so they are ignored.`);
    }
  }
  const tables = new Map<string, Text>();
  /** The languages warned about as having no strings at all, which needn't be told about a feature's. */
  const told = new Set<string>();
  for (const code of i18n.languages) {
    const own = given[code] ?? {};
    const unknown = Object.keys(own).filter((key) => !known.has(key));
    if (unknown.length > 0) {
      const one = unknown.length === 1;
      warn(`${at(code)} has ${quoted(unknown)}, which ${one ? "isn't a string" : "aren't strings"} plainnib shows, so ${one ? 'it is' : 'they are'} ignored. Check ${one ? 'its' : 'their'} spelling.`);
    }
    for (const [key, value] of Object.entries(own)) {
      if (!known.has(key)) continue;
      const wanted = new Set(placeholders(ENGLISH[key as TextKey]));
      const stray = placeholders(value).filter((name) => !wanted.has(name));
      if (stray.length > 0) {
        const can = wanted.size > 0 ? `It can use ${[...wanted].map((name) => `{${name}}`).join(', ')}.` : 'It takes none.';
        warn(`${at(code, key)} has ${stray.map((name) => `{${name}}`).join(', ')}, which nothing fills in. ${can}`);
      }
    }
    const missing = wanted.filter((key) => own[key] === undefined);
    if (!isEnglish(code) && missing.length > 0) {
      if (i18n.text === undefined) {
        told.add(code);
        warn(`${CONFIG_FILE}: "i18n" has no "text", so the pages in "${code}" show their buttons, labels and messages in English. Add "text" with the strings in each language, such as ${TEXT_EXAMPLE}, or the path of a file that holds them.`);
      } else if (missing.length === wanted.length) {
        told.add(code);
        warn(`${where} has no strings for "${code}", so its pages show their buttons, labels and messages in English. Add them, such as {"${code}": {"toc.title": "…"}}.`);
      } else {
        const one = missing.length === 1;
        warn(`${at(code)} has no string for ${quoted(missing)}, so ${one ? 'it is' : 'they are'} shown in English.`);
      }
    }
    const table = { ...ENGLISH };
    for (const key of Object.keys(ENGLISH) as TextKey[]) if (own[key] !== undefined) table[key] = own[key];
    tables.set(code, table);
  }
  const used = new Set<TextFeature>();
  const use = (feature: TextFeature) => {
    if (features[feature] || used.has(feature)) return;
    used.add(feature);
    for (const code of i18n.languages) {
      if (isEnglish(code) || told.has(code)) continue;
      const own = given[code] ?? {};
      const missing = FEATURE_TEXT[feature].filter((key) => own[key] === undefined);
      const one = missing.length === 1;
      if (missing.length > 0) warn(`${at(code)} has no string for ${quoted(missing)}, so ${one ? 'it is' : 'they are'} shown in English.`);
    }
  };
  return Object.assign((language: string) => tables.get(language) ?? ENGLISH, { use });
}

/** The `{name}` places in a string. */
function placeholders(value: string): string[] {
  return [...value.matchAll(PLACEHOLDER)].map((match) => match[1] ?? '');
}

const TEXT_EXAMPLE = '{"vi": {"toc.title": "Trên trang này"}}';

/**
 * Reads the setting's strings, from the setting itself or from the file it names, checking their
 * shape. Also gives how messages name the strings: all of them, and one language's or one string.
 */
function readGiven(setting: I18nSetting['text'], files: DataFiles): { given: Given; where: string; at: (code: string, key?: string) => string } {
  let data: unknown = setting ?? {};
  let where = `${CONFIG_FILE}: "i18n.text"`;
  let inFile = '';
  if (typeof setting === 'string') {
    const located = files.locate(setting, CONFIG_FILE);
    if ('problem' in located) throw new Error(`${CONFIG_FILE}: "i18n.text" ${located.problem}.`);
    try {
      data = files.read(located.file).data;
    } catch (error) {
      throw new Error(`${CONFIG_FILE}: "i18n.text" ${(error as Error).message}. It names the file of the strings in each language, such as ${TEXT_EXAMPLE}.`);
    }
    where = located.file;
    inFile = located.file;
  }
  const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
  if (!isObject(data)) {
    throw new Error(`${inFile ? `${inFile} must hold` : `${CONFIG_FILE}: "i18n.text" must be`} an object of languages, each with its strings, such as ${TEXT_EXAMPLE}${inFile ? '' : ', or the path of a file that holds one'}.`);
  }
  const at = (code: string, key?: string) => (inFile ? `${inFile}: "${code}"` : `${CONFIG_FILE}: "i18n.text"."${code}"`) + (key === undefined ? '' : `."${key}"`);
  const given: Given = {};
  for (const [code, strings] of Object.entries(data)) {
    if (!isObject(strings)) throw new Error(`${at(code)} must be an object of strings, such as {"toc.title": "…"}.`);
    for (const [key, value] of Object.entries(strings)) {
      if (typeof value !== 'string') throw new Error(`${at(code, key)} must be text, not ${value === null ? 'null' : Array.isArray(value) ? 'a list' : typeof value}.`);
    }
    given[code] = strings as Record<string, string>;
  }
  return { given, where, at };
}
