import { COLOUR_MODES, type ColourMode, type ColourModes, type FrameName, type NavLink, type SiteConfig, type SiteUrls } from '../config.ts';
import { languageName } from '../content/i18n.ts';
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
import { MATH_CSS } from '../markdown/math.ts';
import { MERMAID_CSS, MERMAID_SCRIPT } from '../markdown/mermaid.ts';
import { GRAPH_CSS, GRAPH_SCRIPT } from '../graph/view.ts';
import { formatDay, type FileHistory } from '../content/git.ts';
import { esc } from '../util.ts';
import { icons } from './icons.ts';
import { socialTags, type PictureDetails } from './social.ts';
import type { ThemeHead } from './themes.ts';
import { ENGLISH, fill, fillHtml, listOf, SCRIPT_TEXT_ID, scriptText, type Text } from './text.ts';

/** A page's version in one language, for the language menu and the links for search engines. */
export interface LanguageVersion {
  /** The language's code, such as `vi`. */
  code: string;
  /** Where the menu links: the page in that language, or that language's home page when the page isn't in it. */
  path: string;
  /** The page is written in that language: the original or a translation, not a copy shown untranslated. */
  translated: boolean;
}

/** One entry of the version menu. */
export interface VersionLink {
  /** The version's name. */
  name: string;
  /** What the menu calls it, in the page's language. */
  label: string;
  /**
   * Where it links: the address of the page in that version, or of that version's home page when
   * the page isn't there, or for a version hosted elsewhere, its full address.
   */
  href: string;
  /** It goes to the same page in that version, so with JavaScript it keeps the reader's place, the part after `#`. */
  samePage: boolean;
}

/** With the `versions` setting, what a page shows of its version. */
export interface VersionView {
  /** The name of the page's version, for `data-version`. */
  name: string;
  /** What the menu calls it, in the page's language. */
  label: string;
  /** The address of the version's home page in the page's language, which the site's title links to. */
  home: string;
  /** The version menu: every version, newest first. Empty on the "not found" page, which has none. */
  menu: VersionLink[];
  /** The notice at the top of the page, with the default version's label and the address of the page in it, or of its home page. */
  notice?: { kind: 'unreleased' | 'unmaintained'; label: string; href: string };
  /** Ask search engines to leave the page out. */
  noIndex: boolean;
}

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
  /** For a preview picture plainnib draws, its size and alternative text. */
  imageDetails?: PictureDetails;
  /** Where "Edit this page on GitHub" goes, with `"edit": true` in `github`. Home pages don't show it. */
  editUrl?: string;
  /** The page has a "Try it" panel, so it loads the panel's styles and script. */
  tryIt?: boolean;
  /** The page has math, so it loads the math stylesheet. */
  math?: boolean;
  /**
   * With math, a title's HTML with its math drawn, for titles that have some, for the page's
   * heading, the sidebar, the breadcrumbs and the pager. A page showing one loads the math stylesheet.
   */
  titleHtml?: (title: string) => string | undefined;
  /** The page has a Mermaid diagram, so it loads the script that draws it, and its stylesheet. */
  mermaid?: boolean;
  /** The page draws a graph of the pages, so it loads the graph's script and stylesheet. */
  graph?: boolean;
  /** A changelog page's RSS feed, linked from its head. */
  feed?: string;
  /** Adds the live-reload script used by `plainnib dev`. */
  dev?: boolean;
  /** The strings in the page's language. Default: English. */
  text?: Text;
  /** With more than one language, the page in each, the default language first. */
  languages?: LanguageVersion[];
  /** With the `versions` setting, the page's version, the menu and the notice. */
  versions?: VersionView;
  /** The theme's part of the head: its colours and fonts, and its stylesheets. Without it, pages look as style.css alone draws them. */
  theme?: ThemeHead;
  /** Stylesheets of the site's own, as paths in the site, linked after plainnib's own, in this order. */
  styles?: string[];
  /** Scripts of the site's own, as paths in the site, loaded as modules after plainnib's own, in this order. */
  scripts?: string[];
}

export const THEME_KEY = 'plainnib-theme';
export const BANNER_KEY = 'plainnib-banner';

/**
 * Runs before the page draws: applies a saved light/dark choice and hides a banner the reader
 * closed, so the page never flashes.
 */
function headScript(bannerId: string | undefined, modes: ColourModes | undefined): string {
  const banner = bannerId
    ? `if(localStorage.getItem(${JSON.stringify(BANNER_KEY)})===${JSON.stringify(bannerId)})d.classList.add("banner-closed");`
    : '';
  // With `theme.mode` or `theme.switch`, a saved choice counts only if the switch offers it, and
  // the reader otherwise starts where the site says; the browser's bar then follows the page.
  const theme = modes
    ? `const t=localStorage.getItem(${JSON.stringify(THEME_KEY)}),m=${JSON.stringify(modes.offered)}.includes(t)?t:${JSON.stringify(modes.start)};if(m==="system")delete d.dataset.theme;else d.dataset.theme=m;`
    : `const t=localStorage.getItem(${JSON.stringify(THEME_KEY)});if(t==="light"||t==="dark")d.dataset.theme=t;`;
  const bar = modes ? BAR_SCRIPT : '';
  return `(()=>{const d=document.documentElement;d.classList.add("js");try{${theme}${banner}}catch{}${bar}})()`.replaceAll('<', '\\u003c');
}

/** Gives the browser's bar the colour of the mode the page is in, from the theme-color tag's data-light and data-dark. */
const BAR_SCRIPT =
  'const b=document.querySelector(\'meta[name="theme-color"][data-dark]\');if(b){const k=d.dataset.theme||(matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light");b.content=k==="dark"?b.dataset.dark:b.dataset.light}';

/**
 * The address a page's canonical link, preview tags and Markdown copy go by: its own, or for a
 * page shown untranslated, its original's.
 */
function ownPath(page: Page): string {
  return page.untranslated ? page.basePath : page.path;
}

/**
 * The home page of a page's language: the site's, or with translations, `/vi/` for a Vietnamese
 * page. With versions, its version's: `/vi/1.x/`.
 */
function homeOf({ config, urls, page, versions }: PageView): string {
  if (versions) return versions.home;
  const language = page?.language;
  return language && config.i18n && language !== config.i18n.defaultLanguage ? urls.pageHref(language) : urls.base;
}

/** The language the page's frame is in: its own, or the default language on the "not found" page. */
function languageOf({ config, page }: PageView): string {
  return page?.language ?? config.i18n?.defaultLanguage ?? DEFAULT_LANGUAGE;
}

/**
 * For a page shown in a language it isn't translated into, a `lang` attribute for its title and
 * content, which are its original's. Nothing for other pages.
 */
function contentLang({ config, page }: PageView): string {
  return page?.untranslated && config.i18n ? ` lang="${esc(config.i18n.defaultLanguage)}"` : '';
}

export function renderPage(view: PageView): string {
  const { config, urls, page, tree } = view;
  const t = view.text ?? ENGLISH;
  const title = page ? page.title : t['notFound.title'];
  const docTitle = page?.path === '' && title === config.title ? title : `${title} | ${config.title}`;
  const description = page ? page.description || config.description : '';
  const home = page?.layout === 'home';
  const logo = config.logo;
  const strings = scriptText(t);
  // Titles with math drawn are shown in these, and the page then loads the math stylesheet.
  let titleMath = false;
  const show: ShowTitle = (text) => {
    const html = view.titleHtml?.(text);
    if (html === undefined) return esc(text);
    titleMath = true;
    return html;
  };
  const frame = config.frame.name === 'docs' ? undefined : config.frame.name;
  const heading = home ? renderHero(view, title, show) : renderTitle(view, title, show);
  const sidebar = renderSidebar(view, show);
  const pager = home ? '' : renderPager(view, show);
  const head = [
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    // With `webmcp`, the origin trial tokens, so readers on Chrome and Edge get the tools without a flag.
    ...(config.webmcp?.trialTokens ?? []).map((token) => `<meta http-equiv="origin-trial" content="${esc(token)}">`),
    `<title>${esc(docTitle)}</title>`,
    // The colour phones give the browser's bar: the page's.
    ...(view.theme ? themeColour(view.theme, config.modes) : []),
    description && `<meta name="description" content="${esc(description)}">`,
    // With `"noIndex": true` on a version, search engines are asked to leave its pages out.
    view.versions?.noIndex && '<meta name="robots" content="noindex">',
    config.credit && '<meta name="generator" content="plainnib">',
    page && config.url && `<link rel="canonical" href="${esc(urls.absolutePage(ownPath(page)))}">`,
    ...alternateLinks(view),
    ...(page ? socialTags({ config, urls, page, title, description, image: view.image, imageDetails: view.imageDetails }) : []),
    page && `<link rel="alternate" type="text/markdown" href="${esc(urls.href(urls.markdownPath(ownPath(page))))}">`,
    view.feed && `<link rel="alternate" type="application/rss+xml" title="${esc(docTitle)}" href="${esc(view.feed)}">`,
    logo && logo.light === logo.dark && `<link rel="icon" href="${esc(assetHref(logo.light, urls))}">`,
    logo &&
      logo.light !== logo.dark &&
      `<link rel="icon" href="${esc(assetHref(logo.light, urls))}" media="(prefers-color-scheme: light)">\n` +
        `<link rel="icon" href="${esc(assetHref(logo.dark, urls))}" media="(prefers-color-scheme: dark)">`,
    // The text font is wanted as soon as the page draws, so it is asked for with the stylesheet.
    view.theme?.preload && `<link rel="preload" href="${esc(view.theme.preload.href)}" as="font" type="${esc(view.theme.preload.type)}" crossorigin>`,
    `<link rel="stylesheet" href="${esc(urls.href('_plainnib/style.css'))}">`,
    view.tryIt && `<link rel="stylesheet" href="${esc(urls.href('_plainnib/try-it.css'))}">`,
    (view.math || titleMath) && `<link rel="stylesheet" href="${esc(urls.href(MATH_CSS))}">`,
    view.mermaid && `<link rel="stylesheet" href="${esc(urls.href(MERMAID_CSS))}">`,
    view.graph && `<link rel="stylesheet" href="${esc(urls.href(GRAPH_CSS))}">`,
    // The layout's stylesheet comes after plainnib's others, so it can change any of them.
    frame && `<link rel="stylesheet" href="${esc(urls.href(frameStylesheet(frame)))}">`,
    // Then the theme's colours and fonts, then its own stylesheets.
    view.theme?.css && `<style>${view.theme.css}</style>`,
    ...(view.theme?.styles ?? []).map((href) => `<link rel="stylesheet" href="${esc(href)}">`),
    // `theme.accent` comes after the theme. The pill and the text on buttons follow it, as Airy's do.
    config.accent &&
      `<style>:root{--accent:light-dark(${config.accent.light},${config.accent.dark});--accent-soft:light-dark(color-mix(in srgb,var(--accent) 9%,var(--bg)),color-mix(in srgb,var(--accent) 14%,var(--bg)));--on-accent:var(--bg)}</style>`,
    // The site's own stylesheets come after plainnib's and the accent colour, so they can change either.
    ...(view.styles ?? []).map((path) => `<link rel="stylesheet" href="${esc(urls.href(path))}">`),
    `<script>${headScript(config.banner?.id, config.modes)}</script>`,
    // The browser scripts' strings, when the page's language has its own.
    strings && `<script type="application/json" id="${SCRIPT_TEXT_ID}">${strings}</script>`,
    `<script type="module" src="${esc(urls.href('_plainnib/app.js'))}"></script>`,
    view.tryIt && `<script type="module" src="${esc(urls.href('_plainnib/try-it.js'))}"></script>`,
    view.mermaid && `<script type="module" src="${esc(urls.href(MERMAID_SCRIPT))}"></script>`,
    view.graph && `<script type="module" src="${esc(urls.href(GRAPH_SCRIPT))}"></script>`,
    ...(view.scripts ?? []).map((path) => `<script type="module" src="${esc(urls.href(path))}"></script>`),
  ];

  const tocList = home ? '' : renderToc(view.toc);
  const languageMenu = renderLanguageMenu(view);
  const versionMenu = renderVersionMenu(view);
  const headerTabs = renderHeaderTabs(view);
  // In `flux`, the sidebar is a popover, opened by the panel's button without a script.
  const flux = frame === 'flux';
  const extras = [
    ...config.links.map((link) => `<li><a href="${esc(urls.link(link.href))}">${esc(link.text)}</a></li>`),
    config.github ? `<li><a href="${esc(config.github.href)}"${starsAttribute(config)}>GitHub</a></li>` : '',
    // On phones the header's version and language menus move into the menu, as the header's links do.
    versionMenu ? `<li class="sidebar-versions">${versionMenu}</li>` : '',
    languageMenu ? `<li class="sidebar-languages">${languageMenu}</li>` : '',
  ].join('');
  const editLink = !home && view.editUrl ? `<a class="edit-link" href="${esc(view.editUrl)}">${icons.edit}<span>${esc(t['page.edit'])}</span></a>` : '';
  const lastUpdated = view.lastUpdated
    ? `<p class="last-updated">${fillHtml(t['page.lastUpdated'], { date: `<time datetime="${esc(view.lastUpdated)}">${esc(formatDay(view.lastUpdated, languageOf(view)))}</time>` })}</p>`
    : '';
  const body = [
    `<a class="skip" href="#content">${esc(t['header.skip'])}</a>`,
    renderBanner(view),
    renderHeader(view, versionMenu + languageMenu, headerTabs),
    `<div class="layout${home ? ' home' : ''}">`,
    `<aside class="sidebar" id="sidebar"${flux ? ' popover' : ''}><nav aria-label="${esc(t['sidebar.label'])}">${sidebar}`,
    extras ? `<ul class="sidebar-extra">${extras}</ul>` : '',
    '</nav></aside>',
    flux ? '' : '<div class="backdrop" data-menu-close></div>',
    '<main id="content" class="content">',
    '<article>',
    renderVersionNotice(view),
    heading,
    // In `spacious`, this is the only table of contents, a box at the top of the page, open to start with.
    tocList ? `<details class="toc-inline"${frame === 'spacious' ? ' open' : ''}><summary>${esc(t['toc.title'])}</summary>${tocList}</details>` : '',
    `<div class="prose"${contentLang(view)}>${renderUntranslated(view)}${view.html}</div>`,
    home ? '' : renderFeedback(view),
    editLink || lastUpdated ? `<div class="page-meta">${editLink}${lastUpdated}</div>` : '',
    home ? '' : renderHistory(view),
    '</article>',
    pager,
    renderFooter(config, t),
    '</main>',
    `<aside class="toc" aria-label="${esc(t['toc.title'])}">${tocList ? `<p class="toc-title">${esc(t['toc.title'])}</p>${tocList}` : ''}</aside>`,
    '</div>',
    renderSearchDialog(tabsOf(tree), page ? tabOf(tree, page) : undefined, t),
    view.dev ? `<script>new EventSource(${JSON.stringify(urls.href('_plainnib/live'))}).addEventListener("reload",()=>location.reload())</script>` : '',
  ];

  return [
    '<!doctype html>',
    // `data-webmcp` has app.js load the tools for the agent in the browser, where the browser has WebMCP.
    `<html lang="${esc(page?.language ?? config.i18n?.defaultLanguage ?? DEFAULT_LANGUAGE)}" data-base="${esc(urls.base)}"${config.imageZoom ? '' : ' data-image-zoom="off"'}${searchAttributes(config)}${config.webmcp ? ' data-webmcp' : ''}${frameAttributes(frame, tabsInHeader(view))}${view.theme?.id ? ` data-theme-name="${esc(view.theme.id)}"` : ''}${modeAttributes(config.modes)}${view.versions ? ` data-version="${esc(view.versions.name)}"` : ''}>`,
    `<head>\n${head.filter(Boolean).join('\n')}\n</head>`,
    `<body>\n${body.filter(Boolean).join('\n')}\n</body>`,
    '</html>',
    '',
  ].join('\n');
}

/**
 * The attributes that tell the browser where to search. `data-search-server` with no value has it
 * ask the site's own search endpoint, and tells `serve` to answer it; with an address, it asks that
 * address. `data-search-service` holds the `search.service` setting as JSON, for the script that
 * asks the service: where its index is, and the key that can only search it.
 */
function searchAttributes(config: SiteConfig): string {
  const { server, service } = config.search;
  const asked = server === true ? ' data-search-server' : typeof server === 'string' ? ` data-search-server="${esc(server)}"` : '';
  return `${asked}${service ? ` data-search-service="${esc(JSON.stringify(service))}"` : ''}`;
}

/**
 * The colour of the browser's bar on phones, in each mode: the page's background. With
 * `theme.mode` or `theme.switch`, the page's mode isn't always the computer's, so one tag holds
 * both colours, and the head script picks the one the page is in.
 */
function themeColour(theme: ThemeHead, modes: ColourModes | undefined): string[] {
  const { light, dark } = theme.background;
  if (light !== dark && modes) {
    return [`<meta name="theme-color" content="${esc(modes.start === 'dark' ? dark : light)}" data-light="${esc(light)}" data-dark="${esc(dark)}">`];
  }
  return light === dark
    ? [`<meta name="theme-color" content="${esc(light)}">`]
    : [`<meta name="theme-color" content="${esc(light)}" media="(prefers-color-scheme: light)">`, `<meta name="theme-color" content="${esc(dark)}" media="(prefers-color-scheme: dark)">`];
}

/** Where a layout's stylesheet is served: `_plainnib/frames/notebook.css`. The build copies it from assets/frames/. */
export function frameStylesheet(name: Exclude<FrameName, 'docs'>): string {
  return `_plainnib/frames/${name}.css`;
}

/**
 * The attributes the page's `<html>` carries for its layout, for the layout's stylesheet and the
 * site's own: `data-frame="notebook"`, and `data-frame-tabs="header"` when the links to the tabs
 * are in the header. The default layout, `docs`, has no `data-frame`.
 */
function frameAttributes(frame: FrameName | undefined, tabsInHeader: boolean): string {
  const tabs = tabsInHeader ? ' data-frame-tabs="header"' : '';
  return frame ? ` data-frame="${frame}"${tabs}` : tabs;
}

/**
 * The notice at the top of a page shown in a language it isn't translated into, styled as a note.
 * It is in the page's language, while the content after it is in the original's.
 */
function renderUntranslated(view: PageView): string {
  const { config, page } = view;
  if (!page?.untranslated || !config.i18n) return '';
  const words = fill((view.text ?? ENGLISH)['page.untranslated'], {
    language: languageName(config.i18n, page.language),
    original: languageName(config.i18n, config.i18n.defaultLanguage),
  });
  return `<div class="callout callout-info untranslated" role="note" lang="${esc(page.language)}"><span class="callout-icon">${icons.info}</span><div class="callout-content"><p>${esc(words)}</p></div></div>`;
}

/** The body of the "not found" page. */
export function notFoundHtml(urls: SiteUrls, text: Text = ENGLISH): string {
  return `<p>${fillHtml(text['notFound.text'], { home: `<a href="${esc(urls.base)}">${esc(text['notFound.home'])}</a>` })}</p>`;
}

/**
 * Links that tell search engines which pages are translations of this one, with the default
 * language's as `x-default`, when the page is written in more than one language. A copy shown
 * untranslated has none, and isn't one: its canonical link already points at its original.
 */
function alternateLinks({ config, urls, page, languages }: PageView): string[] {
  if (!page || page.untranslated || !languages) return [];
  const written = languages.filter((version) => version.translated);
  if (written.length < 2) return [];
  const link = (code: string, path: string) => `<link rel="alternate" hreflang="${esc(code)}" href="${esc(urls.absolutePage(path))}">`;
  const original = written.find((version) => version.code === config.i18n?.defaultLanguage);
  return [...written.map((version) => link(version.code, version.path)), ...(original ? [link('x-default', original.path)] : [])];
}

/**
 * The language menu, with more than one language: plain links to this page in each language, in a
 * `<details>` that opens without JavaScript. Each language is named in itself, and the current one
 * is marked.
 */
function renderLanguageMenu(view: PageView): string {
  const { config, urls, page, languages } = view;
  if (!page || !languages || languages.length < 2) return '';
  const t = view.text ?? ENGLISH;
  const current = languageName(config.i18n, page.language);
  const links = languages.map((version) => {
    const here = version.code === page.language ? ' aria-current="page"' : '';
    const code = esc(version.code);
    return `<li><a href="${esc(urls.pageHref(version.path))}" hreflang="${code}" lang="${code}"${here}>${esc(languageName(config.i18n, version.code))}</a></li>`;
  });
  return [
    '<details class="language-menu">',
    `<summary aria-label="${esc(fill(t['language.menu'], { language: current }))}"><span>${icons.language}${esc(current)}</span></summary>`,
    `<ul>${links.join('')}</ul>`,
    '</details>',
  ].join('');
}

/**
 * The version menu, with the `versions` setting: plain links to this page in each version, or to
 * that version's home page where the page isn't, in a `<details>` that opens without JavaScript.
 * The current version is marked. A link to the same page is marked too, so the browser script can
 * add the reader's place, the part after `#`.
 */
function renderVersionMenu(view: PageView): string {
  const { page, versions } = view;
  if (!page || !versions || versions.menu.length < 2) return '';
  const t = view.text ?? ENGLISH;
  const links = versions.menu.map((version) => {
    const here = version.name === versions.name ? ' aria-current="page"' : '';
    const same = version.samePage && !here ? ' data-same-page' : '';
    return `<li><a href="${esc(version.href)}"${same}${here}>${esc(version.label)}</a></li>`;
  });
  return [
    '<details class="version-menu">',
    `<summary aria-label="${esc(fill(t['version.menu'], { version: versions.label }))}"><span>${esc(versions.label)}</span></summary>`,
    `<ul>${links.join('')}</ul>`,
    '</details>',
  ].join('');
}

/**
 * The notice at the top of a page in a version other than the default, in the page's language:
 * that it isn't released yet, or no longer maintained, with a link to the default version.
 */
function renderVersionNotice(view: PageView): string {
  const notice = view.versions?.notice;
  if (!view.page || !view.versions || !notice) return '';
  const t = view.text ?? ENGLISH;
  const words = fillHtml(t[notice.kind === 'unreleased' ? 'version.unreleased' : 'version.unmaintained'], {
    version: esc(view.versions.label),
    current: `<a href="${esc(notice.href)}">${esc(notice.label)}</a>`,
  });
  const kind = notice.kind === 'unreleased' ? 'callout-info' : 'callout-warn';
  return `<div class="callout ${kind} version-notice" role="note"><span class="callout-icon">${notice.kind === 'unreleased' ? icons.info : icons.warn}</span><div class="callout-content"><p>${words}</p></div></div>`;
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
function renderPageActions({ config, urls, page, text: t = ENGLISH }: PageView): string {
  if (!page || !config.pageActions) return '';
  const markdownPath = urls.markdownPath(ownPath(page));
  const actions = [
    `<button type="button" class="page-action" data-copy-markdown="${esc(urls.href(markdownPath))}" hidden>${icons.copy}<span>${esc(t['page.copyMarkdown'])}</span></button>`,
  ];
  // An app can only read the page if it is on the web, so the links need the site's address.
  if (config.url) {
    const prompt = encodeURIComponent(`Read ${urls.absolute(markdownPath)} so I can ask you about it.`);
    for (const app of OPEN_IN) {
      actions.push(
        `<a class="page-action" href="${esc(app.url.replace('%s', prompt))}" target="_blank" rel="noopener">${icons.external}<span>${esc(fill(t['page.openIn'], { app: app.name }))}</span></a>`,
      );
    }
  }
  return `<div class="page-actions">${actions.join('')}</div>`;
}

/** Writes a title as HTML: with its math drawn, when it has some, or as text. */
type ShowTitle = (title: string) => string;

function renderTitle(view: PageView, title: string, show: ShowTitle): string {
  const { tree, page, urls } = view;
  const crumbs = page ? breadcrumbsOf(tree, page) : [];
  const lang = contentLang(view);
  const trail = crumbs.length
    ? `<nav class="breadcrumbs" aria-label="${esc((view.text ?? ENGLISH)['breadcrumbs.label'])}"><ol>${crumbs
        .map((folder) =>
          folder.index
            ? `<li><a href="${esc(urls.pageHref(folder.index.path))}">${show(folder.title)}</a></li>`
            : `<li><span>${show(folder.title)}</span></li>`,
        )
        .join('')}</ol></nav>`
    : '';
  return [
    trail,
    `<h1${lang}>${show(title)}</h1>`,
    page?.description ? `<p class="lead"${lang}>${esc(page.description)}</p>` : '',
    renderPageActions(view),
  ].join('');
}

function renderHero(view: PageView, title: string, show: ShowTitle): string {
  const { page, actions } = view;
  const lang = contentLang(view);
  const buttons = (actions ?? []).map(
    (action, i) => `<a class="button${i === 0 ? ' primary' : ''}" href="${esc(action.href)}"${lang}>${esc(action.text)}</a>`,
  );
  return [
    '<header class="hero">',
    `<h1${lang}>${show(title)}</h1>`,
    page?.description ? `<p class="lead"${lang}>${esc(page.description)}</p>` : '',
    buttons.length ? `<p class="hero-actions">${buttons.join('')}</p>` : '',
    '</header>',
  ].join('');
}

function renderBanner({ config, urls, text: t = ENGLISH }: PageView): string {
  const banner = config.banner;
  if (!banner) return '';
  const text = banner.href ? `<a href="${esc(urls.link(banner.href))}">${esc(banner.text)}</a>` : esc(banner.text);
  const close = banner.id
    ? `<button type="button" class="icon-btn" data-banner-close aria-label="${esc(t['banner.close'])}">${icons.close}</button>`
    : '';
  return `<div class="banner"${banner.id ? ` data-banner="${esc(banner.id)}"` : ''}><p>${text}</p>${close}</div>`;
}

function renderHeader(view: PageView, languageMenu: string, headerTabs: string): string {
  const { config, urls } = view;
  const t = view.text ?? ENGLISH;
  const logo = config.logo;
  const logoHtml = !logo
    ? ''
    : logo.light === logo.dark
      ? `<img src="${esc(assetHref(logo.light, urls))}" alt="">`
      : `<img class="logo-light" src="${esc(assetHref(logo.light, urls))}" alt=""><img class="logo-dark" src="${esc(assetHref(logo.dark, urls))}" alt="">`;
  // The menu button opens the drawer on phones, with the browser script; in `flux`, it opens the
  // sidebar at every width, as a popover, which needs no script.
  const menuButton =
    config.frame.name === 'flux'
      ? `<button class="icon-btn sidebar-btn" type="button" popovertarget="sidebar" aria-label="${esc(t['menu.open'])}">${icons.menu}</button>`
      : `<button class="icon-btn menu-btn" type="button" data-menu aria-controls="sidebar" aria-expanded="false" aria-label="${esc(t['menu.open'])}">${icons.menu}</button>`;
  const search = `<button class="search-btn" type="button" data-search-open aria-label="${esc(t['search.button'])}">${icons.search}<span>${esc(t['search.button'])}</span><kbd data-search-key>Ctrl K</kbd></button>`;
  const brand = `<a class="brand" href="${esc(homeOf(view))}">${logoHtml}<span>${esc(config.title)}</span></a>`;
  // With the tabs in the header bar, they sit on the left by the name, above the sidebar they
  // change, and the search box sits between them and the site's own links, on the right.
  const sections = renderNavSections(view);
  return [
    '<header class="topbar">',
    menuButton,
    sections ? `<div class="topbar-start">${brand}${sections}</div>${search}` : brand,
    '<div class="topbar-end">',
    config.links.length
      ? `<nav class="nav-links" aria-label="${esc(t['header.links'])}">${config.links.map((link) => `<a href="${esc(urls.link(link.href))}">${esc(link.text)}</a>`).join('')}</nav>`
      : '',
    sections ? '' : search,
    config.github ? `<a class="icon-btn github-link" href="${esc(config.github.href)}"${starsAttribute(config)}>GitHub</a>` : '',
    languageMenu,
    themeSwitch(config.modes, t),
    '</div>',
    headerTabs,
    '</header>',
  ].join('');
}

/** Whether the links to the tabs are in the header: with `"tabs": "header"`, on a site that has tabs. */
function tabsInHeader(view: PageView): boolean {
  return view.config.frame.tabs === 'header' && tabsOf(view.tree).length > 0;
}

/**
 * In `docs`, where the tabs are in the header by default: a link to each in the header bar, written
 * out, the page's own marked. On wide screens the sidebar then hides its links to tabs; on phones
 * these links are hidden, and the tabs are at the top of the menu.
 */
function renderNavSections(view: PageView): string {
  const { config, tree, page, urls } = view;
  if (config.frame.name !== 'docs' || !tabsInHeader(view)) return '';
  const current = page ? tabOf(tree, page) : undefined;
  const t = view.text ?? ENGLISH;
  const links = tabsOf(tree).map((tab) => {
    const target = firstPage(tab);
    const href = target ? urls.pageHref(target.path) : urls.base;
    return `<a href="${esc(href)}"${tab === current ? ' aria-current="true"' : ''}>${esc(tab.title)}</a>`;
  });
  return `<nav class="nav-sections" aria-label="${esc(t['sections.label'])}">${links.join('')}</nav>`;
}

/**
 * The light and dark switch: the modes `theme.switch` offers, every one by default. With only one,
 * there is nothing to choose, and no switch.
 */
function themeSwitch(modes: ColourModes | undefined, t: Text): string {
  const offered = modes?.offered ?? COLOUR_MODES;
  if (offered.length < 2) return '';
  const buttons = { light: [t['theme.light'], icons.sun], system: [t['theme.system'], icons.monitor], dark: [t['theme.dark'], icons.moon] } as const;
  const button = (choice: ColourMode) => {
    const [label, icon] = buttons[choice];
    return `<button type="button" data-theme-choice="${choice}" aria-pressed="false" aria-label="${esc(label)}" title="${esc(label)}">${icon}</button>`;
  };
  return `<div class="theme-switch" role="group" aria-label="${esc(t['theme.label'])}">${offered.map(button).join('')}</div>`;
}

/**
 * With `theme.mode` other than "system", the page starts in that mode, with JavaScript or without,
 * and `data-theme-start` tells the switch to save a choice of "system", which otherwise would be
 * lost, as no choice at all.
 */
function modeAttributes(modes: ColourModes | undefined): string {
  if (!modes || modes.start === 'system') return '';
  return ` data-theme="${modes.start}" data-theme-start="${modes.start}"`;
}

/**
 * With `{"name": "notebook", "tabs": "header"}`, the sidebar's tabs as a second row of the header:
 * a link to each, the page's own marked. On wide screens the sidebar then hides its links to tabs;
 * on phones the row is hidden, and the tabs are at the top of the menu.
 */
function renderHeaderTabs(view: PageView): string {
  const { config, tree, page, urls } = view;
  if (config.frame.name !== 'notebook' || !tabsInHeader(view)) return '';
  const tabs = tabsOf(tree);
  const current = page ? tabOf(tree, page) : undefined;
  const t = view.text ?? ENGLISH;
  return `<nav class="header-tabs" aria-label="${esc(t['sections.label'])}"><ul>${tabs.map((tab) => `<li>${tabLink(tab, urls, 'header-tab', tab === current)}</li>`).join('')}</ul></nav>`;
}

/** With `"stars": true` in `github`, the GitHub links name the repository, and the browser script adds its star count to them. */
function starsAttribute(config: SiteConfig): string {
  return config.github?.stars && config.github.repo ? ` data-github-stars="${esc(config.github.repo)}"` : '';
}

/**
 * Inside a tab, the sidebar shows that tab's pages: under a switcher, or with the tabs in the header,
 * under a list of them that only phones show, in the menu. Elsewhere it shows the
 * top-level pages and folders, with one link for each tab.
 */
function renderSidebar(view: PageView, show: ShowTitle): string {
  const { tree, page, urls } = view;
  const newTab = (view.text ?? ENGLISH)['link.newTab'];
  const tab = page ? tabOf(tree, page) : undefined;
  if (tab) {
    const items = [
      tab.index ? `<li>${pageLink(tab.index, page, urls, show)}</li>` : '',
      ...tab.children.map((node) => renderItem(node, page, urls, newTab, show)),
    ];
    return `${tabsInHeader(view) ? renderMenuSections(view, tab) : renderTabSwitcher(view, tab)}<ul>${items.join('')}</ul>`;
  }
  const items = tree.children.map((node) =>
    node.type === 'folder' && node.tab ? `<li>${tabLink(node, urls, 'tab-link')}</li>` : renderItem(node, page, urls, newTab, show),
  );
  return `<ul>${items.join('')}</ul>`;
}

function renderTabSwitcher(view: PageView, current: TreeFolder): string {
  const { tree, urls, config } = view;
  const t = view.text ?? ENGLISH;
  const entries = tabsOf(tree).map((tab) => `<li>${tabLink(tab, urls, 'tab-entry', tab === current)}</li>`);
  entries.push(
    `<li><a class="tab-entry" href="${esc(homeOf(view))}"><span class="tab-text">${esc(config.title)}<small>${esc(t['sections.otherPages'])}</small></span></a></li>`,
  );
  return [
    '<details class="tab-switcher">',
    `<summary aria-label="${esc(fill(t['sections.switch'], { section: current.title }))}"><span class="tab-current">${tabLabel(current, urls)}</span></summary>`,
    `<ul>${entries.join('')}</ul>`,
    '</details>',
  ].join('');
}

/**
 * With the tabs in the header, the menu on phones, where the header has no room for them: every
 * tab written out, the current one marked, and when the site has pages outside the tabs, a last
 * entry that leads to them. Wide screens hide it, as the header shows the tabs.
 */
function renderMenuSections(view: PageView, current: TreeFolder): string {
  const { tree, urls, config } = view;
  const t = view.text ?? ENGLISH;
  const entries = tabsOf(tree).map((tab) => `<li>${tabLink(tab, urls, 'tab-entry', tab === current)}</li>`);
  const elsewhere = (node: TreeNode) => !(node.type === 'folder' && node.tab) && !(node.type === 'page' && node.page.path === '');
  if (tree.children.some(elsewhere)) {
    entries.push(
      `<li><a class="tab-entry" href="${esc(homeOf(view))}"><span class="tab-text">${esc(config.title)}<small>${esc(t['sections.otherPages'])}</small></span></a></li>`,
    );
  }
  return `<div class="menu-sections" role="group" aria-label="${esc(t['sections.label'])}"><ul>${entries.join('')}</ul></div>`;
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

/** A sidebar entry. `newTab` is read after a link that opens in a new tab. */
function renderItem(node: TreeNode, current: Page | undefined, urls: SiteUrls, newTab: string, show: ShowTitle): string {
  switch (node.type) {
    case 'page':
      return `<li>${pageLink(node.page, current, urls, show, node.page.title, node.icon)}</li>`;
    case 'separator':
      return node.title
        ? `<li class="sidebar-sep">${esc(node.title)}</li>`
        : '<li class="sidebar-sep" role="separator"></li>';
    case 'link': {
      const href = node.external ? node.href : urls.link(node.href);
      const external = node.external
        ? ' target="_blank" rel="noopener"'
        : '';
      const mark = node.external ? `<span class="ext-mark" aria-hidden="true">↗</span><span class="sr-only"> ${esc(newTab)}</span>` : '';
      return `<li><a href="${esc(href)}"${external}>${esc(node.title)}${mark}</a></li>`;
    }
    case 'folder': {
      const open =
        node.defaultOpen ||
        (current !== undefined && (current === node.index || current.baseFile.startsWith(`${node.path}/`)));
      const label = node.index
        ? pageLink(node.index, current, urls, show, node.title, node.icon)
        : `<span>${iconHtml(node.icon, urls)}${show(node.title)}</span>`;
      const items = node.children.map((child) => renderItem(child, current, urls, newTab, show));
      return `<li><details${open ? ' open' : ''}><summary>${label}</summary><ul>${items.join('')}</ul></details></li>`;
    }
  }
}

function pageLink(page: Page, current: Page | undefined, urls: SiteUrls, show: ShowTitle, label = page.title, icon?: Icon): string {
  const currentAttr = page === current ? ' aria-current="page"' : '';
  return `<a href="${esc(urls.pageHref(page.path))}"${currentAttr}>${iconHtml(icon, urls)}${show(label)}</a>`;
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
    (heading) => `<li class="depth-${heading.depth}"><a href="#${esc(heading.id)}">${heading.html ?? esc(heading.text)}</a></li>`,
  );
  return `<ul class="toc-list">${items.join('')}</ul>`;
}

/**
 * "History" under the page, closed until opened: the people who changed its file, then its last
 * changes, each linked to its commit on GitHub when `github` names the repository. Names and first
 * lines come from git, so they are shown as text.
 */
function renderHistory(view: PageView): string {
  const { config, history } = view;
  if (!history || history.changes.length === 0) return '';
  const t = view.text ?? ENGLISH;
  const language = languageOf(view);
  const repo = config.github?.repo;
  const changes = history.changes.map((change) => {
    // A change whose first line was empty, or only an email address, shows its short hash.
    const text = esc(change.subject || change.hash.slice(0, 7));
    const subject = repo
      ? `<a class="history-subject" href="${esc(`https://github.com/${repo}/commit/${change.hash}`)}">${text}</a>`
      : `<span class="history-subject">${text}</span>`;
    const author = change.author ? ` <span class="history-author">${esc(fill(t['history.by'], { name: change.author }))}</span>` : '';
    return `<li><time datetime="${esc(change.day)}">${esc(formatDay(change.day, language))}</time> ${subject}${author}</li>`;
  });
  const people = history.people.length
    ? `<p class="history-people">${esc(fill(t['history.people'], { names: listOf(history.people, language) }))}</p>`
    : '';
  return `<details class="page-history"><summary>${esc(t['history.title'])}</summary>${people}<ol class="history-list">${changes.join('')}</ol></details>`;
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
function renderFeedback({ config, urls, page, text: t = ENGLISH }: PageView): string {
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
    `<button type="button" class="feedback-choice" data-helpful="${value}" aria-pressed="false">${esc(label)}</button>`;
  // On GitHub nothing is sent from the page: the link opens the issue form, which the reader submits.
  const send = github
    ? `<a class="feedback-send" href="${esc(`https://github.com/${feedback.repo}/issues/new`)}" target="_blank" rel="noopener">${esc(t['feedback.openIssue'])}<span class="sr-only"> ${esc(t['link.newTab'])}</span></a>`
    : `<button type="submit" class="feedback-send">${esc(t['feedback.send'])}</button>`;
  const note = github ? `<p class="feedback-note">${esc(t['feedback.issueNote'])}</p>` : '';
  return [
    `<form class="feedback" ${settings.join(' ')} hidden>`,
    `<fieldset class="feedback-ask"><legend>${esc(t['feedback.question'])}</legend>${choice('yes', t['feedback.yes'])}${choice('no', t['feedback.no'])}</fieldset>`,
    '<div class="feedback-more" hidden>',
    `<label><span>${esc(t['feedback.comment'])} <span class="feedback-optional">${esc(t['feedback.optional'])}</span></span><textarea name="comment" rows="3" maxlength="${github ? FEEDBACK_ISSUE_COMMENT_MAX : FEEDBACK_COMMENT_MAX}"></textarea></label>`,
    note,
    send,
    '</div>',
    '<p class="feedback-status" role="status" aria-live="polite"></p>',
    '</form>',
  ].join('');
}

function renderPager({ prev, next, urls, text: t = ENGLISH }: PageView, show: ShowTitle): string {
  if (!prev && !next) return '';
  const link = (page: Page, rel: 'prev' | 'next', label: string) =>
    `<a class="${rel}" rel="${rel}" href="${esc(urls.pageHref(page.path))}"><small>${esc(label)}</small>${show(page.title)}</a>`;
  const links = `${prev ? link(prev, 'prev', t['pager.previous']) : ''}${next ? link(next, 'next', t['pager.next']) : ''}`;
  return `<nav class="pager" aria-label="${esc(t['pager.label'])}">${links}</nav>`;
}

function renderFooter(config: SiteConfig, t: Text): string {
  if (!config.credit) return '';
  const credit = fillHtml(t['footer.credit'], {
    product: '<a href="https://github.com/thepixelme/plainnib">plainnib</a>',
  });
  return `<footer class="footer">${credit}</footer>`;
}

/** The search dialog. With tabs, it has a filter button per tab, starting on the page's own tab. */
function renderSearchDialog(tabs: TreeFolder[], current: TreeFolder | undefined, t: Text): string {
  const filter = (section: string, label: string, pressed: boolean) =>
    `<button type="button" data-search-section="${esc(section)}" aria-pressed="${pressed}">${esc(label)}</button>`;
  const filters = tabs.length
    ? `<div class="search-filters" role="group" aria-label="${esc(t['search.in'])}">${[
        filter('', t['search.all'], !current),
        ...tabs.map((tab) => filter(tab.path, tab.title, tab === current)),
      ].join('')}</div>`
    : '';
  const label = esc(t['search.label']);
  return [
    `<dialog class="search" aria-label="${label}">`,
    '<div class="search-field">',
    icons.search,
    `<input type="search" placeholder="${label}" aria-label="${label}" autocomplete="off" spellcheck="false" role="combobox" aria-expanded="false" aria-controls="search-results" aria-autocomplete="list">`,
    `<button type="button" class="icon-btn" data-search-close aria-label="${esc(t['search.close'])}"><kbd>Esc</kbd></button>`,
    '</div>',
    filters,
    `<ul class="search-results" id="search-results" role="listbox" aria-label="${esc(t['search.results'])}"></ul>`,
    '<p class="search-empty" aria-live="polite"></p>',
    '</dialog>',
  ].join('');
}
