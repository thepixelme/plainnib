import type { SiteConfig, SiteUrls } from '../config.ts';
import type { Page } from '../content/load.ts';
import type { TreeFolder, TreeNode } from '../content/tree.ts';
import type { TocHeading } from '../markdown/render.ts';
import { esc } from '../util.ts';
import { icons } from './icons.ts';

export interface PageView {
  config: SiteConfig;
  urls: SiteUrls;
  tree: TreeFolder;
  /** The page shown; absent on the "not found" page. */
  page?: Page;
  /** Rendered body HTML. */
  html: string;
  toc: TocHeading[];
  prev?: Page;
  next?: Page;
  /** Adds the live-reload script used by `plainnib dev`. */
  dev?: boolean;
}

export const THEME_KEY = 'plainnib-theme';

/** Runs before the page draws: applies a saved light/dark choice, so the page never flashes. */
const THEME_SCRIPT = `(()=>{const d=document.documentElement;d.classList.add("js");try{const t=localStorage.getItem(${JSON.stringify(THEME_KEY)});if(t==="light"||t==="dark")d.dataset.theme=t}catch{}})()`;

export function renderPage(view: PageView): string {
  const { config, urls, page } = view;
  const title = page ? page.title : 'Page not found';
  const docTitle = page?.path === '' && title === config.title ? title : `${title} | ${config.title}`;
  const description = page ? page.description || config.description : '';
  const head = [
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${esc(docTitle)}</title>`,
    description && `<meta name="description" content="${esc(description)}">`,
    config.credit && '<meta name="generator" content="plainnib">',
    page && config.url && `<link rel="canonical" href="${esc(urls.absolutePage(page.path))}">`,
    page && `<link rel="alternate" type="text/markdown" href="${esc(urls.href(urls.markdownPath(page.path)))}">`,
    config.logo && `<link rel="icon" href="${esc(assetHref(config.logo, urls))}">`,
    `<link rel="stylesheet" href="${esc(urls.href('_plainnib/style.css'))}">`,
    `<script>${THEME_SCRIPT}</script>`,
    `<script type="module" src="${esc(urls.href('_plainnib/app.js'))}"></script>`,
  ];

  const tocList = renderToc(view.toc);
  const body = [
    '<a class="skip" href="#content">Skip to content</a>',
    renderHeader(view),
    '<div class="layout">',
    `<aside class="sidebar" id="sidebar"><nav aria-label="Pages">${renderFolder(view.tree, page, urls)}`,
    config.github ? `<a class="sidebar-extra" href="${esc(config.github)}">GitHub</a>` : '',
    '</nav></aside>',
    '<div class="backdrop" data-menu-close></div>',
    '<main id="content" class="content">',
    '<article>',
    `<h1>${esc(title)}</h1>`,
    page?.description ? `<p class="lead">${esc(page.description)}</p>` : '',
    tocList ? `<details class="toc-inline"><summary>On this page</summary>${tocList}</details>` : '',
    `<div class="prose">${view.html}</div>`,
    '</article>',
    renderPager(view),
    renderFooter(config),
    '</main>',
    `<aside class="toc" aria-label="On this page">${tocList ? `<p class="toc-title">On this page</p>${tocList}` : ''}</aside>`,
    '</div>',
    renderSearchDialog(),
    view.dev ? `<script>new EventSource(${JSON.stringify(urls.href('_plainnib/live'))}).addEventListener("reload",()=>location.reload())</script>` : '',
  ];

  return [
    '<!doctype html>',
    `<html lang="en" data-base="${esc(urls.base)}">`,
    `<head>\n${head.filter(Boolean).join('\n')}\n</head>`,
    `<body>\n${body.filter(Boolean).join('\n')}\n</body>`,
    '</html>',
    '',
  ].join('\n');
}

/** The body of the "not found" page. */
export function notFoundHtml(urls: SiteUrls): string {
  return `<p>There is no page at this address. <a href="${esc(urls.base)}">Go to the home page</a>, or search the docs.</p>`;
}

function assetHref(value: string, urls: SiteUrls): string {
  return /^[a-z][a-z\d+.-]*:|^\/\//i.test(value) ? value : urls.href(value);
}

function renderHeader({ config, urls }: PageView): string {
  const logo = config.logo ? `<img src="${esc(assetHref(config.logo, urls))}" alt="">` : '';
  const themeButton = (choice: 'light' | 'system' | 'dark', label: string, icon: string) =>
    `<button type="button" data-theme-choice="${choice}" aria-pressed="false" aria-label="${label}" title="${label}">${icon}</button>`;
  return [
    '<header class="topbar">',
    `<button class="icon-btn menu-btn" type="button" data-menu aria-controls="sidebar" aria-expanded="false" aria-label="Open the menu">${icons.menu}</button>`,
    `<a class="brand" href="${esc(urls.base)}">${logo}<span>${esc(config.title)}</span></a>`,
    '<div class="topbar-end">',
    `<button class="search-btn" type="button" data-search-open aria-label="Search">${icons.search}<span>Search</span><kbd data-search-key>Ctrl K</kbd></button>`,
    config.github ? `<a class="icon-btn github-link" href="${esc(config.github)}">GitHub</a>` : '',
    '<div class="theme-switch" role="group" aria-label="Colour theme">',
    themeButton('light', 'Light', icons.sun),
    themeButton('system', 'Same as the system', icons.monitor),
    themeButton('dark', 'Dark', icons.moon),
    '</div>',
    '</div>',
    '</header>',
  ].join('');
}

function renderFolder(folder: TreeFolder, current: Page | undefined, urls: SiteUrls): string {
  const items = folder.children.map((node) => `<li>${renderNode(node, current, urls)}</li>`);
  return `<ul>${items.join('')}</ul>`;
}

function renderNode(node: TreeNode, current: Page | undefined, urls: SiteUrls): string {
  if (node.type === 'page') return pageLink(node.page, current, urls);
  const open = current !== undefined && (current === node.index || current.file.startsWith(`${node.path}/`));
  const label = node.index
    ? pageLink(node.index, current, urls, node.title)
    : `<span>${esc(node.title)}</span>`;
  return `<details${open ? ' open' : ''}><summary>${label}</summary>${renderFolder(node, current, urls)}</details>`;
}

function pageLink(page: Page, current: Page | undefined, urls: SiteUrls, label = page.title): string {
  const currentAttr = page === current ? ' aria-current="page"' : '';
  return `<a href="${esc(urls.pageHref(page.path))}"${currentAttr}>${esc(label)}</a>`;
}

function renderToc(toc: TocHeading[]): string {
  if (toc.length === 0) return '';
  const items = toc.map(
    (heading) => `<li class="depth-${heading.depth}"><a href="#${esc(heading.id)}">${esc(heading.text)}</a></li>`,
  );
  return `<ul class="toc-list">${items.join('')}</ul>`;
}

function renderPager({ prev, next, urls }: PageView): string {
  if (!prev && !next) return '';
  const link = (page: Page, rel: 'prev' | 'next', label: string) =>
    `<a class="${rel}" rel="${rel}" href="${esc(urls.pageHref(page.path))}"><small>${label}</small>${esc(page.title)}</a>`;
  return `<nav class="pager" aria-label="Previous and next pages">${prev ? link(prev, 'prev', 'Previous') : ''}${next ? link(next, 'next', 'Next') : ''}</nav>`;
}

function renderFooter(config: SiteConfig): string {
  if (!config.credit) return '';
  return '<footer class="footer">Built with <a href="https://github.com/thepixelme/plainnib">plainnib</a></footer>';
}

function renderSearchDialog(): string {
  return [
    '<dialog class="search" aria-label="Search the docs">',
    '<div class="search-field">',
    icons.search,
    '<input type="search" placeholder="Search the docs" aria-label="Search the docs" autocomplete="off" spellcheck="false" role="combobox" aria-expanded="false" aria-controls="search-results" aria-autocomplete="list">',
    '<button type="button" class="icon-btn" data-search-close aria-label="Close search"><kbd>Esc</kbd></button>',
    '</div>',
    '<ul class="search-results" id="search-results" role="listbox" aria-label="Results"></ul>',
    '<p class="search-empty" aria-live="polite"></p>',
    '</dialog>',
  ].join('');
}
