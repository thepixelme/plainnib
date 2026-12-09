import type { SiteConfig, SiteUrls } from '../config.ts';

export interface LlmsPage {
  title: string;
  description: string;
  /** Title of the top-level folder, `''` for pages at the top level. */
  section: string;
  /** Full URL of the HTML page (a path when the site URL is unknown). */
  url: string;
  /** Full URL of the Markdown copy (a path when the site URL is unknown). */
  markdownUrl: string;
  /** The Markdown copy, starting with `# Title`. */
  markdown: string;
}

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();

/** `/llms.txt` as described on llmstxt.org: title, summary, then a list of pages per section. */
export function buildLlmsTxt(config: SiteConfig, pages: LlmsPage[]): string {
  const lines = [`# ${oneLine(config.title)}`, ''];
  if (config.description) lines.push(`> ${oneLine(config.description)}`, '');
  const sections = new Map<string, LlmsPage[]>();
  for (const page of pages) {
    const list = sections.get(page.section) ?? [];
    list.push(page);
    sections.set(page.section, list);
  }
  // Top-level pages come first, under "Docs".
  const order = [...sections.keys()].sort((a, b) => Number(a !== '') - Number(b !== ''));
  for (const name of order) {
    lines.push(`## ${name || 'Docs'}`, '');
    for (const page of sections.get(name) ?? []) {
      const description = page.description ? `: ${oneLine(page.description)}` : '';
      lines.push(`- [${oneLine(page.title)}](${page.markdownUrl})${description}`);
    }
    lines.push('');
  }
  return lines.join('\n');
}

/** `/llms-full.txt`: every page's Markdown in one file, in sidebar order. */
export function buildLlmsFull(config: SiteConfig, urls: SiteUrls, pages: LlmsPage[]): string {
  const intro = [`# ${oneLine(config.title)}`, ''];
  if (config.description) intro.push(`> ${oneLine(config.description)}`, '');
  intro.push(`Every page of ${urls.absolutePage('')}, one after another.`, '');
  const parts = pages.map((page) => {
    const newline = page.markdown.indexOf('\n');
    const heading = newline === -1 ? page.markdown : page.markdown.slice(0, newline);
    const rest = newline === -1 ? '' : page.markdown.slice(newline + 1);
    return `${heading}\n\nURL: ${page.url}\n${rest.trimEnd()}\n`;
  });
  return `${intro.join('\n')}\n${parts.join('\n---\n\n')}`;
}
