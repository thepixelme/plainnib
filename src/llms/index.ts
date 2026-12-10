import type { SiteConfig, SiteUrls } from '../config.ts';
import { text as plain, type MdNode } from '../markdown/nodes.ts';
import { words, writeMarkdown } from '../markdown/render.ts';

export interface LlmsPage {
  /** The page's language: a code from the `i18n` setting, or `en` without one. */
  language: string;
  title: string;
  description: string;
  /** Title of the top-level folder, `''` for pages at the top level. */
  section: string;
  /** Name of the top-level folder, `''` for pages at the top level. */
  sectionName: string;
  /** Full URL of the HTML page (a path when the site URL is unknown). */
  url: string;
  /** Full URL of the Markdown copy (a path when the site URL is unknown). */
  markdownUrl: string;
  /** The Markdown copy, starting with `# Title`. */
  markdown: string;
}

/** A top-level folder, with its own `llms-full.txt`. */
export interface LlmsSection {
  name: string;
  title: string;
  /** Path of its `llms-full.txt`, relative to the site root. */
  file: string;
}

/*
 * Titles and descriptions are written as Markdown text, with any markup in them escaped, as the
 * pages' Markdown copies write them: a title can't make a link, a heading or HTML of its own.
 */
const heading = (depth: number, text: string) => writeMarkdown({ type: 'heading', depth, children: [words(text)] });
const quote = (text: string) => writeMarkdown({ type: 'blockquote', children: [{ type: 'paragraph', children: [words(text)] }] });
const line = (...children: MdNode[]) => writeMarkdown({ type: 'paragraph', children });
const link = (url: string, text: string): MdNode => ({ type: 'link', url, children: [words(text)] });

/** One of a site's languages, which has llms files of its own. */
export interface LlmsLanguage {
  /** Its code, such as `vi`. */
  code: string;
  /** Its name, such as "Tiếng Việt", or else its code. */
  name: string;
  /** Its home page's path, where its files go: `''` for the default language, `vi` for the others. */
  home: string;
}

/** Where a language's files go: `''` at the top, or `vi/`. */
const prefixOf = (language?: LlmsLanguage) => (language?.home ? `${language.home}/` : '');

/**
 * Every llms file of a site, by path. With translations, each language has its own files, holding
 * only its pages: the default language's at the top, as without translations, and the others'
 * under their prefix, such as `vi/llms.txt`. Each `llms.txt` names the other languages' own.
 */
export function llmsFiles(config: SiteConfig, urls: SiteUrls, pages: LlmsPage[], languages?: LlmsLanguage[]): Map<string, string> {
  const files = new Map<string, string>();
  for (const language of languages ?? [undefined]) {
    const own = language ? pages.filter((page) => page.language === language.code) : pages;
    const prefix = prefixOf(language);
    files.set(`${prefix}llms.txt`, buildLlmsTxt(config, urls, own, language && { language, languages: languages ?? [] }));
    files.set(`${prefix}llms-full.txt`, buildLlmsFull(config, urls, own, undefined, language));
    for (const section of llmsSections(own, language)) files.set(section.file, buildLlmsFull(config, urls, own, section, language));
  }
  return files;
}

/** The sections of a site, in the order their pages come, each with the path of its own `llms-full.txt`. */
export function llmsSections(pages: LlmsPage[], language?: LlmsLanguage): LlmsSection[] {
  const sections = new Map<string, LlmsSection>();
  for (const page of pages) {
    if (page.sectionName && !sections.has(page.sectionName)) {
      sections.set(page.sectionName, { name: page.sectionName, title: page.section, file: `${prefixOf(language)}${page.sectionName}/llms-full.txt` });
    }
  }
  return [...sections.values()];
}

/**
 * `/llms.txt` as described on llmstxt.org: title, summary, then a list of pages per section.
 * Each section starts with a link to its own `llms-full.txt`. With translations, a line after the
 * summary names the pages' language and links to the other languages' own `llms.txt`.
 */
export function buildLlmsTxt(
  config: SiteConfig,
  urls: SiteUrls,
  pages: LlmsPage[],
  i18n?: { language: LlmsLanguage; languages: LlmsLanguage[] },
): string {
  const lines = [heading(1, config.title), ''];
  if (config.description) lines.push(quote(config.description), '');
  if (i18n) {
    const others = i18n.languages.filter((other) => other.code !== i18n.language.code);
    const parts: MdNode[] = [plain(`These are the pages in ${i18n.language.name.replace(/\s+/g, ' ')}.`)];
    if (others.length > 0) {
      parts.push(plain(' Other languages have their own list: '));
      others.forEach((other, i) => parts.push(...(i > 0 ? [plain(', ')] : []), link(urls.absolute(`${prefixOf(other)}llms.txt`), other.name)));
      parts.push(plain('.'));
    }
    lines.push(line(...parts), '');
  }
  const groups = new Map<string, LlmsPage[]>();
  for (const page of pages) groups.set(page.sectionName, [...(groups.get(page.sectionName) ?? []), page]);
  const files = new Map(llmsSections(pages, i18n?.language).map((section) => [section.name, section]));
  // Top-level pages come first, under "Docs".
  const order = [...groups.keys()].sort((a, b) => Number(a !== '') - Number(b !== ''));
  for (const name of order) {
    const list = groups.get(name) ?? [];
    const section = files.get(name);
    lines.push(heading(2, section?.title.trim() || 'Docs'), '');
    if (section) {
      lines.push(`- ${line(link(urls.absolute(section.file), `${section.title}, every page in one file`), words(': the whole section as Markdown'))}`);
    }
    for (const page of list) {
      lines.push(`- ${line(link(page.markdownUrl, page.title), ...(page.description ? [words(`: ${page.description}`)] : []))}`);
    }
    lines.push('');
  }
  return lines.join('\n');
}

/**
 * `/llms-full.txt`: every page's Markdown in one file, in sidebar order. With `section`, only that
 * section's pages. With `language`, the pages are that language's, under its home page.
 */
export function buildLlmsFull(config: SiteConfig, urls: SiteUrls, pages: LlmsPage[], section?: LlmsSection, language?: LlmsLanguage): string {
  const chosen = section ? pages.filter((page) => page.sectionName === section.name) : pages;
  const intro = [heading(1, section ? `${config.title}: ${section.title}` : config.title), ''];
  if (config.description) intro.push(quote(config.description), '');
  const home = urls.absolutePage(language?.home ?? '');
  intro.push(
    section
      ? `Every page of the "${line(words(section.title))}" section of ${home}, one after another.`
      : `Every page of ${home}, one after another.`,
    '',
  );
  const parts = chosen.map((page) => {
    const newline = page.markdown.indexOf('\n');
    const heading = newline === -1 ? page.markdown : page.markdown.slice(0, newline);
    const rest = newline === -1 ? '' : page.markdown.slice(newline + 1);
    return `${heading}\n\nURL: ${page.url}\n${rest.trimEnd()}\n`;
  });
  return `${intro.join('\n')}\n${parts.join('\n---\n\n')}`;
}
