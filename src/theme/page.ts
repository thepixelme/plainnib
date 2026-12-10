import type { NavLink, SiteConfig, SiteUrls } from '../config.ts';
import { untranslatedNotice } from '../content/i18n.ts';
import { DEFAULT_LANGUAGE, type Page } from '../content/load.ts';
import {
  breadcrumbsOf,
  firstPage,
  tabOf,
  tabsOf,
  type Icon,
  type SiteTree,
  type TreeFolder,
  type TreeNode,
} from '../content/tree.ts';
import type { TocHeading } from '../markdown/render.ts';
import { formatDay, type FileHistory } from '../content/git.ts';
import { esc } from '../util.ts';
import { icons } from './icons.ts';
import { socialTags } from './social.ts';

export interface PageView {
  config: SiteConfig;
  urls: SiteUrls;
  tree: SiteTree;
  /** The page shown; absent on the "not found" page. */
  page?: Page;
  /** Rendered body HTML. */
  html: string;
  toc: TocHeading[];
  prev?: Page;
  next?: Page;
  /** A home page's buttons, with their links already worked out. */
  actions?: NavLink[];
  /** The day the page was last committed, such as `2026-12-08`. */
  lastUpdated?: string;
  /** With `"pageHistory": true`, the history of the page's file. Home pages don't show it. */
  history?: FileHistory;
  /** The page's preview picture, from `previewPictures`. */
  image?: string;
  /** Where "Edit this page on GitHub" goes, with `"edit": true` in `github`. Home pages don't show it. */
  editUrl?: string;
  /** The page has a "Try it" panel, so it loads the panel's styles and script. */
  tryIt?: boolean;
  /** A changelog page's RSS feed, linked from its head. */
  feed?: string;
  /** Adds the live-reload script used by `plainnib dev`. */
  dev?: boolean;
}

export const THEME_KEY = 'plainnib-theme';
export const BANNER_KEY = 'plainnib-banner';

/**
 * Runs before the page draws: applies a saved light/dark choice and hides a banner the reader
 * closed, so the page never flashes.
 */
function headScript(bannerId: string | undefined): string {
  const banner = bannerId
    ? `if(localStorage.getItem(${JSON.stringify(BANNER_KEY)})===${JSON.stringify(bannerId)})d.classList.add("banner-closed");`
    : '';
  return `(()=>{const d=document.documentElement;d.classList.add("js");try{const t=localStorage.getItem(${JSON.stringify(THEME_KEY)});if(t==="light"||t==="dark")d.dataset.theme=t;${banner}}catch{}})()`.replaceAll('<', '\\u003c');
}

/**
 * The address a page's canonical link, preview tags and Markdown copy go by: its own, or for a
 * page shown untranslated, its original's.
 */
function ownPath(page: Page): string {
  return page.untranslated ? page.basePath : page.path;
}

/** The home page of a page's language: the site's, or with translations, `/vi/` for a Vietnamese page. */
function homeOf({ config, urls, page }: PageView): string {
  const language = page?.language;
  return language && config.i18n && language !== config.i18n.defaultLanguage ? urls.pageHref(language) : urls.base;
}

export function renderPage(view: PageView): string {
  const { config, urls, page, tree } = view;
  const title = page ? page.title : 'Page not found';
  const docTitle = page?.path === '' && title === config.title ? title : `${title} | ${config.title}`;
  const description = page ? page.description || config.description : '';
  const home = page?.layout === 'home';
  const logo = config.logo;
  const head = [
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${esc(docTitle)}</title>`,
    description && `<meta name="description" content="${esc(description)}">`,
    config.credit && '<meta name="generator" content="plainnib">',
    page && config.url && `<link rel="canonical" href="${esc(urls.absolutePage(ownPath(page)))}">`,
    ...(page ? socialTags({ config, urls, page, title, description, image: view.image }) : []),
    page && `<link rel="alternate" type="text/markdown" href="${esc(urls.href(urls.markdownPath(ownPath(page))))}">`,
    view.feed && `<link rel="alternate" type="application/rss+xml" title="${esc(docTitle)}" href="${esc(view.feed)}">`,
    logo && logo.light === logo.dark && `<link rel="icon" href="${esc(assetHref(logo.light, urls))}">`,
    logo &&
      logo.light !== logo.dark &&
      `<link rel="icon" href="${esc(assetHref(logo.light, urls))}" media="(prefers-color-scheme: light)">\n` +
        `<link rel="icon" href="${esc(assetHref(logo.dark, urls))}" media="(prefers-color-scheme: dark)">`,
    `<link rel="stylesheet" href="${esc(urls.href('_plainnib/style.css'))}">`,
    view.tryIt && `<link rel="stylesheet" href="${esc(urls.href('_plainnib/try-it.css'))}">`,
    config.accent &&
      `<style>:root{--accent:light-dark(${config.accent.light},${config.accent.dark});--accent-soft:color-mix(in srgb,var(--accent) 14%,var(--bg))}</style>`,
    `<script>${headScript(config.banner?.id)}</script>`,
    `<script type="module" src="${esc(urls.href('_plainnib/app.js'))}"></script>`,
    view.tryIt && `<script type="module" src="${esc(urls.href('_plainnib/try-it.js'))}"></script>`,
  ];

  const tocList = home ? '' : renderToc(view.toc);
  const extras = [
    ...config.links.map((link) => `<li><a href="${esc(urls.link(link.href))}">${esc(link.text)}</a></li>`),
    config.github ? `<li><a href="${esc(config.github.href)}"${starsAttribute(config)}>GitHub</a></li>` : '',
  ].join('');
  const editLink = !home && view.editUrl ? `<a class="edit-link" href="${esc(view.editUrl)}">${icons.edit}<span>Edit this page on GitHub</span></a>` : '';
  const lastUpdated = view.lastUpdated
    ? `<p class="last-updated">Last updated <time datetime="${esc(view.lastUpdated)}">${esc(formatDay(view.lastUpdated))}</time></p>`
    : '';
  const body = [
    '<a class="skip" href="#content">Skip to content</a>',
    renderBanner(view),
    renderHeader(view),
    `<div class="layout${home ? ' home' : ''}">`,
    `<aside class="sidebar" id="sidebar"><nav aria-label="Pages">${renderSidebar(view)}`,
    extras ? `<ul class="sidebar-extra">${extras}</ul>` : '',
    '</nav></aside>',
    '<div class="backdrop" data-menu-close></div>',
    '<main id="content" class="content">',
    '<article>',
    home ? renderHero(view, title) : renderTitle(view, title),
    tocList ? `<details class="toc-inline"><summary>On this page</summary>${tocList}</details>` : '',
    `<div class="prose">${renderUntranslated(view)}${view.html}</div>`,
    home ? '' : renderFeedback(view),
    editLink || lastUpdated ? `<div class="page-meta">${editLink}${lastUpdated}</div>` : '',
    home ? '' : renderHistory(view),
    '</article>',
    home ? '' : renderPager(view),
    renderFooter(config),
    '</main>',
    `<aside class="toc" aria-label="On this page">${tocList ? `<p class="toc-title">On this page</p>${tocList}` : ''}</aside>`,
    '</div>',
    renderSearchDialog(tabsOf(tree), page ? tabOf(tree, page) : undefined),
    view.dev ? `<script>new EventSource(${JSON.stringify(urls.href('_plainnib/live'))}).addEventListener("reload",()=>location.reload())</script>` : '',
  ];

  return [
    '<!doctype html>',
    // `data-search-server` has the browser ask the search endpoint, and tells `serve` to answer it.
    `<html lang="${esc(page?.language ?? config.i18n?.defaultLanguage ?? DEFAULT_LANGUAGE)}" data-base="${esc(urls.base)}"${config.imageZoom ? '' : ' data-image-zoom="off"'}${config.search.server ? ' data-search-server' : ''}>`,
    `<head>\n${head.filter(Boolean).join('\n')}\n</head>`,
    `<body>\n${body.filter(Boolean).join('\n')}\n</body>`,
    '</html>',
    '',
  ].join('\n');
}

/** The notice at the top of a page shown in a language it isn't translated into, styled as a note. */
function renderUntranslated({ config, page }: PageView): string {
  if (!page?.untranslated || !config.i18n) return '';
  const text = untranslatedNotice(config.i18n, page.language);
  return `<div class="callout callout-info untranslated" role="note"><span class="callout-icon">${icons.info}</span><div class="callout-content"><p>${esc(text)}</p></div></div>`;
}

/** The body of the "not found" page. */
export function notFoundHtml(urls: SiteUrls): string {
  return `<p>There is no page at this address. <a href="${esc(urls.base)}">Go to the home page</a>, or search the docs.</p>`;
}

function assetHref(value: string, urls: SiteUrls): string {
  return /^[a-z][a-z\d+.-]*:|^\/\//i.test(value) ? value : urls.href(value);
}

/**
 * Where "Open in" sends a page. Neither app documents these web addresses, so they live here,
 * in one place, to be easy to change. `%s` is the prompt.
 */
export const OPEN_IN = [
  { name: 'ChatGPT', url: 'https://chatgpt.com/?q=%s' },
  { name: 'Claude', url: 'https://claude.ai/new?q=%s' },
] as const;

/** "Copy Markdown", which needs JavaScript and so starts hidden, and links that open the page in an AI app. */
function renderPageActions({ config, urls, page }: PageView): string {
  if (!page || !config.pageActions) return '';
  const markdownPath = urls.markdownPath(ownPath(page));
  const actions = [
    `<button type="button" class="page-action" data-copy-markdown="${esc(urls.href(markdownPath))}" hidden>${icons.copy}<span>Copy Markdown</span></button>`,
  ];
  // An app can only read the page if it is on the web, so the links need the site's address.
  if (config.url) {
    const prompt = encodeURIComponent(`Read ${urls.absolute(markdownPath)} so I can ask you about it.`);
    for (const app of OPEN_IN) {
      actions.push(
        `<a class="page-action" href="${esc(app.url.replace('%s', prompt))}" target="_blank" rel="noopener">${icons.external}<span>Open in ${app.name}</span></a>`,
      );
    }
  }
  return `<div class="page-actions">${actions.join('')}</div>`;
}

function renderTitle(view: PageView, title: string): string {
  const { tree, page, urls } = view;
  const crumbs = page ? breadcrumbsOf(tree, page) : [];
  const trail = crumbs.length
    ? `<nav class="breadcrumbs" aria-label="Breadcrumbs"><ol>${crumbs
        .map((folder) =>
          folder.index
            ? `<li><a href="${esc(urls.pageHref(folder.index.path))}">${esc(folder.title)}</a></li>`
            : `<li><span>${esc(folder.title)}</span></li>`,
        )
        .join('')}</ol></nav>`
    : '';
  return [
    trail,
    `<h1>${esc(title)}</h1>`,
    page?.description ? `<p class="lead">${esc(page.description)}</p>` : '',
    renderPageActions(view),
  ].join('');
}

function renderHero({ page, actions }: PageView, title: string): string {
  const buttons = (actions ?? []).map(
    (action, i) => `<a class="button${i === 0 ? ' primary' : ''}" href="${esc(action.href)}">${esc(action.text)}</a>`,
  );
  return [
    '<header class="hero">',
    `<h1>${esc(title)}</h1>`,
    page?.description ? `<p class="lead">${esc(page.description)}</p>` : '',
    buttons.length ? `<p class="hero-actions">${buttons.join('')}</p>` : '',
    '</header>',
  ].join('');
}

function renderBanner({ config, urls }: PageView): string {
  const banner = config.banner;
  if (!banner) return '';
  const text = banner.href ? `<a href="${esc(urls.link(banner.href))}">${esc(banner.text)}</a>` : esc(banner.text);
  const close = banner.id
    ? `<button type="button" class="icon-btn" data-banner-close aria-label="Close this message">${icons.close}</button>`
    : '';
  return `<div class="banner"${banner.id ? ` data-banner="${esc(banner.id)}"` : ''}><p>${text}</p>${close}</div>`;
}

function renderHeader(view: PageView): string {
  const { config, urls } = view;
  const logo = config.logo;
  const logoHtml = !logo
    ? ''
    : logo.light === logo.dark
      ? `<img src="${esc(assetHref(logo.light, urls))}" alt="">`
      : `<img class="logo-light" src="${esc(assetHref(logo.light, urls))}" alt=""><img class="logo-dark" src="${esc(assetHref(logo.dark, urls))}" alt="">`;
  const themeButton = (choice: 'light' | 'system' | 'dark', label: string, icon: string) =>
    `<button type="button" data-theme-choice="${choice}" aria-pressed="false" aria-label="${label}" title="${label}">${icon}</button>`;
  return [
    '<header class="topbar">',
    `<button class="icon-btn menu-btn" type="button" data-menu aria-controls="sidebar" aria-expanded="false" aria-label="Open the menu">${icons.menu}</button>`,
    `<a class="brand" href="${esc(homeOf(view))}">${logoHtml}<span>${esc(config.title)}</span></a>`,
    '<div class="topbar-end">',
    config.links.length
      ? `<nav class="nav-links" aria-label="Links">${config.links.map((link) => `<a href="${esc(urls.link(link.href))}">${esc(link.text)}</a>`).join('')}</nav>`
      : '',
    `<button class="search-btn" type="button" data-search-open aria-label="Search">${icons.search}<span>Search</span><kbd data-search-key>Ctrl K</kbd></button>`,
    config.github ? `<a class="icon-btn github-link" href="${esc(config.github.href)}"${starsAttribute(config)}>GitHub</a>` : '',
    '<div class="theme-switch" role="group" aria-label="Colour theme">',
    themeButton('light', 'Light', icons.sun),
    themeButton('system', 'Same as the system', icons.monitor),
    themeButton('dark', 'Dark', icons.moon),
    '</div>',
    '</div>',
    '</header>',
  ].join('');
}

/** With `"stars": true` in `github`, the GitHub links name the repository, and the browser script adds its star count to them. */
function starsAttribute(config: SiteConfig): string {
  return config.github?.stars && config.github.repo ? ` data-github-stars="${esc(config.github.repo)}"` : '';
}

/**
 * Inside a tab, the sidebar shows that tab's pages under a switcher. Elsewhere it shows the
 * top-level pages and folders, with one link for each tab.
 */
function renderSidebar(view: PageView): string {
  const { tree, page, urls } = view;
  const tab = page ? tabOf(tree, page) : undefined;
  if (tab) {
    const items = [
      tab.index ? `<li>${pageLink(tab.index, page, urls)}</li>` : '',
      ...tab.children.map((node) => renderItem(node, page, urls)),
    ];
    return `${renderTabSwitcher(view, tab)}<ul>${items.join('')}</ul>`;
  }
  const items = tree.children.map((node) =>
    node.type === 'folder' && node.tab ? `<li>${tabLink(node, urls, 'tab-link')}</li>` : renderItem(node, page, urls),
  );
  return `<ul>${items.join('')}</ul>`;
}

function renderTabSwitcher(view: PageView, current: TreeFolder): string {
  const { tree, urls, config } = view;
  const entries = tabsOf(tree).map((tab) => `<li>${tabLink(tab, urls, 'tab-entry', tab === current)}</li>`);
  entries.push(
    `<li><a class="tab-entry" href="${esc(homeOf(view))}"><span class="tab-text">${esc(config.title)}<small>All other pages</small></span></a></li>`,
  );
  return [
    '<details class="tab-switcher">',
    `<summary aria-label="Switch section: ${esc(current.title)}"><span class="tab-current">${tabLabel(current, urls)}</span></summary>`,
    `<ul>${entries.join('')}</ul>`,
    '</details>',
  ].join('');
}

function tabLink(tab: TreeFolder, urls: SiteUrls, className: string, current = false): string {
  const target = firstPage(tab);
  const href = target ? urls.pageHref(target.path) : urls.base;
  return `<a class="${className}" href="${esc(href)}"${current ? ' aria-current="true"' : ''}>${tabLabel(tab, urls)}</a>`;
}

function tabLabel(tab: TreeFolder, urls: SiteUrls): string {
  const description = tab.description ? `<small>${esc(tab.description)}</small>` : '';
  return `${iconHtml(tab.icon, urls)}<span class="tab-text">${esc(tab.title)}${description}</span>`;
}

function renderItem(node: TreeNode, current: Page | undefined, urls: SiteUrls): string {
  switch (node.type) {
    case 'page':
      return `<li>${pageLink(node.page, current, urls, node.page.title, node.icon)}</li>`;
    case 'separator':
      return node.title
        ? `<li class="sidebar-sep">${esc(node.title)}</li>`
        : '<li class="sidebar-sep" role="separator"></li>';
    case 'link': {
      const href = node.external ? node.href : urls.link(node.href);
      const external = node.external
        ? ' target="_blank" rel="noopener"'
        : '';
      const mark = node.external ? '<span class="ext-mark" aria-hidden="true">↗</span><span class="sr-only"> (opens in a new tab)</span>' : '';
      return `<li><a href="${esc(href)}"${external}>${esc(node.title)}${mark}</a></li>`;
    }
    case 'folder': {
      const open =
        node.defaultOpen ||
        (current !== undefined && (current === node.index || current.baseFile.startsWith(`${node.path}/`)));
      const label = node.index
        ? pageLink(node.index, current, urls, node.title, node.icon)
        : `<span>${iconHtml(node.icon, urls)}${esc(node.title)}</span>`;
      const items = node.children.map((child) => renderItem(child, current, urls));
      return `<li><details${open ? ' open' : ''}><summary>${label}</summary><ul>${items.join('')}</ul></details></li>`;
    }
  }
}

function pageLink(page: Page, current: Page | undefined, urls: SiteUrls, label = page.title, icon?: Icon): string {
  const currentAttr = page === current ? ' aria-current="page"' : '';
  return `<a href="${esc(urls.pageHref(page.path))}"${currentAttr}>${iconHtml(icon, urls)}${esc(label)}</a>`;
}

/** An icon: text as it is, an SVG drawn in the text colour, or any other image as it is. */
export function iconHtml(icon: Icon | undefined, urls: SiteUrls): string {
  if (!icon) return '';
  if (icon.kind === 'text') return `<span class="icon" aria-hidden="true">${esc(icon.text)}</span>`;
  const href = urls.href(icon.path);
  if (icon.mask) return `<span class="icon icon-mask" aria-hidden="true" style="--icon:url(&quot;${esc(href)}&quot;)"></span>`;
  return `<img class="icon" src="${esc(href)}" alt="">`;
}

function renderToc(toc: TocHeading[]): string {
  if (toc.length === 0) return '';
  const items = toc.map(
    (heading) => `<li class="depth-${heading.depth}"><a href="#${esc(heading.id)}">${esc(heading.text)}</a></li>`,
  );
  return `<ul class="toc-list">${items.join('')}</ul>`;
}

/**
 * "History" under the page, closed until opened: the people who changed its file, then its last
 * changes, each linked to its commit on GitHub when `github` names the repository. Names and first
 * lines come from git, so they are shown as text.
 */
function renderHistory({ config, history }: PageView): string {
  if (!history || history.changes.length === 0) return '';
  const repo = config.github?.repo;
  const changes = history.changes.map((change) => {
    // A change whose first line was empty, or only an email address, shows its short hash.
    const text = esc(change.subject || change.hash.slice(0, 7));
    const subject = repo
      ? `<a class="history-subject" href="${esc(`https://github.com/${repo}/commit/${change.hash}`)}">${text}</a>`
      : `<span class="history-subject">${text}</span>`;
    const author = change.author ? ` <span class="history-author">by ${esc(change.author)}</span>` : '';
    return `<li><time datetime="${esc(change.day)}">${esc(formatDay(change.day))}</time> ${subject}${author}</li>`;
  });
  const people = history.people.length ? `<p class="history-people">Changed by ${esc(listOf(history.people))}.</p>` : '';
  return `<details class="page-history"><summary>History</summary>${people}<ol class="history-list">${changes.join('')}</ol></details>`;
}

/** The longest comment the box takes when answers are posted to an address. assets/app.js cuts comments to the same. */
export const FEEDBACK_COMMENT_MAX = 2000;
/** The longest comment the box takes when answers fill in a GitHub issue, whose address must stay short. */
export const FEEDBACK_ISSUE_COMMENT_MAX = 500;

/**
 * "Was this page helpful?" under the page, with the `feedback` setting. Yes or No shows a comment
 * box, then Send posts the answer to the setting's address, or, with `{"github": true}`, a link
 * opens a new issue filled in with it. It needs the browser script, so it starts hidden, and the
 * script reads its settings from the data attributes. Pages with `feedback: false` have none.
 */
function renderFeedback({ config, urls, page }: PageView): string {
  const feedback = config.feedback;
  if (!feedback || !page || page.feedback === false) return '';
  const github = 'repo' in feedback;
  const settings = [
    github ? `data-github="${esc(feedback.repo)}"` : `data-receiver="${esc(feedback.url)}"`,
    `data-title="${esc(page.title)}"`,
    // The page's full address, or its path when the site's address isn't known.
    `data-address="${esc(urls.absolutePage(page.path))}"`,
  ];
  const choice = (value: 'yes' | 'no', label: string) =>
    `<button type="button" class="feedback-choice" data-helpful="${value}" aria-pressed="false">${label}</button>`;
  // On GitHub nothing is sent from the page: the link opens the issue form, which the reader submits.
  const send = github
    ? `<a class="feedback-send" href="${esc(`https://github.com/${feedback.repo}/issues/new`)}" target="_blank" rel="noopener">Open an issue on GitHub<span class="sr-only"> (opens in a new tab)</span></a>`
    : '<button type="submit" class="feedback-send">Send</button>';
  const note = github ? '<p class="feedback-note">Your answer fills in a new issue. Nothing is sent until you submit it on GitHub.</p>' : '';
  return [
    `<form class="feedback" ${settings.join(' ')} hidden>`,
    `<fieldset class="feedback-ask"><legend>Was this page helpful?</legend>${choice('yes', 'Yes')}${choice('no', 'No')}</fieldset>`,
    '<div class="feedback-more" hidden>',
    `<label><span>Anything to add? <span class="feedback-optional">(optional)</span></span><textarea name="comment" rows="3" maxlength="${github ? FEEDBACK_ISSUE_COMMENT_MAX : FEEDBACK_COMMENT_MAX}"></textarea></label>`,
    note,
    send,
    '</div>',
    '<p class="feedback-status" role="status" aria-live="polite"></p>',
    '</form>',
  ].join('');
}

/** `Ann, Bob and Cy`. */
function listOf(names: string[]): string {
  return names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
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

/** The search dialog. With tabs, it has a filter button per tab, starting on the page's own tab. */
function renderSearchDialog(tabs: TreeFolder[], current: TreeFolder | undefined): string {
  const filter = (section: string, label: string, pressed: boolean) =>
    `<button type="button" data-search-section="${esc(section)}" aria-pressed="${pressed}">${esc(label)}</button>`;
  const filters = tabs.length
    ? `<div class="search-filters" role="group" aria-label="Search in">${[
        filter('', 'All', !current),
        ...tabs.map((tab) => filter(tab.path, tab.title, tab === current)),
      ].join('')}</div>`
    : '';
  return [
    '<dialog class="search" aria-label="Search the docs">',
    '<div class="search-field">',
    icons.search,
    '<input type="search" placeholder="Search the docs" aria-label="Search the docs" autocomplete="off" spellcheck="false" role="combobox" aria-expanded="false" aria-controls="search-results" aria-autocomplete="list">',
    '<button type="button" class="icon-btn" data-search-close aria-label="Close search"><kbd>Esc</kbd></button>',
    '</div>',
    filters,
    '<ul class="search-results" id="search-results" role="listbox" aria-label="Results"></ul>',
    '<p class="search-empty" aria-live="polite"></p>',
    '</dialog>',
  ].join('');
}
