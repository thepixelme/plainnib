// @ts-check
// plainnib browser script: the theme switch, the banner, the menu drawer, the language menu,
// tabs, the table of contents that follows the reader, "Copy Markdown", the code blocks' copy
// buttons, search, image zoom, the GitHub star count, "Was this page helpful?", and with the
// `webmcp` setting, loading the tools for the agent in the reader's browser. Every part is
// optional: without it, pages still read fine. Its words follow the page's language.

const root = document.documentElement;
const base = root.dataset.base || '/';
const THEME_KEY = 'plainnib-theme';
const BANNER_KEY = 'plainnib-banner';
const TABS_KEY = 'plainnib-tabs:';
const STARS_KEY = 'plainnib-stars:';
const SEARCH_SERVER_KEY = 'plainnib-search-server:';
const SEARCH_SERVICE_KEY = 'plainnib-search-service:';
/** The search services a site can use, each through its script in `_plainnib/search/`. */
const SERVICES = ['algolia', 'meilisearch', 'typesense'];
/** How many results search shows; it is also the search endpoint's default `limit`. */
const SHOWN = 10;
/** The longest query the search endpoint takes, in characters. */
const MAX_QUERY = 200;
/** How long to wait for a search service or the search endpoint before searching without it. */
const ASK_TIMEOUT = 3000;
const DAY = 24 * 60 * 60 * 1000;
/** The longest comment posted to the feedback address, as the comment box allows in src/theme/page.ts. */
const MAX_COMMENT = 2000;
/** The longest comment put in a GitHub issue's address, which must stay short enough to open. */
const MAX_ISSUE_COMMENT = 500;
/** How long to wait for the feedback address to answer, in milliseconds. */
const FEEDBACK_TIMEOUT = 10_000;
/** Shows a tab panel; set up by setupTabs. @type {(panel: HTMLElement) => void} */
let revealTab = () => {};

/**
 * The words this script shows, in English. A page in another language carries its own in
 * `<script type="application/json" id="plainnib-text">`, written by src/theme/page.ts from the table
 * in src/theme/text.ts; these are for pages that carry none. Keep them the same as there.
 */
const ENGLISH = {
  'menu.close': 'Close the menu',
  'copy.done': 'Copied',
  'copy.failed': "Couldn't copy",
  'search.unavailable': 'Search is not available right now.',
  'search.noResults': 'No results for “{query}”',
  'search.noResultsIn': 'No results for “{query}” in {section}',
  'zoom.close': 'Close',
  'zoom.image': 'Image',
  'github.stars': 'stars',
  'feedback.sending': 'Sending…',
  'feedback.thanks': 'Thank you for your feedback.',
  'feedback.failed': "Your feedback wasn't sent. Please try again in a moment.",
  'feedback.issueOpened': 'The issue form opened on GitHub in a new tab. Submit it there to send your feedback.',
};
/** The page's own strings, read once. @type {Record<string, unknown>} */
const pageText = readPageText();
/** The page's language, for numbers: one the browser knows, or else English. */
const locale = Intl.NumberFormat.supportedLocalesOf(root.lang || 'en')[0] ?? 'en';

setupTheme();
setupBanner();
setupDrawer();
setupLanguageMenu();
setupTabs();
setupReveal();
setupToc();
setupCopyMarkdown();
setupCodeCopy();
setupHoverInfo();
setupSearch();
setupZoom();
setupStars();
setupFeedback();
setupWebMcp();

/**
 * The strings the page carries for this script, or nothing when it carries none or they can't be read.
 * @returns {Record<string, unknown>}
 */
function readPageText() {
  try {
    const strings = JSON.parse(document.getElementById('plainnib-text')?.textContent ?? '{}');
    return typeof strings === 'object' && strings !== null ? strings : {};
  } catch {
    return {};
  }
}

/**
 * A string in the page's language, or else in English, with its `{name}` places filled in.
 * @param {keyof typeof ENGLISH} key
 * @param {Record<string, string>} [values]
 */
function t(key, values = {}) {
  const own = pageText[key];
  const template = typeof own === 'string' ? own : ENGLISH[key];
  return template.replace(/\{([A-Za-z]+)\}/g, (whole, name) => values[name] ?? whole);
}

/**
 * The language and version menus are each a `<details>`, which works without this script. With it,
 * a menu also closes on a click elsewhere, and on Escape, which gives the focus back to the menu.
 * The version menu's links to the same page keep the reader's place on it, the part after `#`.
 */
function setupLanguageMenu() {
  const menus = /** @type {HTMLDetailsElement[]} */ ([...document.querySelectorAll('details.language-menu, details.version-menu')]);
  if (menus.length === 0) return;
  const samePage = /** @type {HTMLAnchorElement[]} */ ([...document.querySelectorAll('details.version-menu a[data-same-page]')]);
  const keepPlace = () => {
    for (const link of samePage) {
      const path = (link.getAttribute('href') ?? '').replace(/#.*$/, '');
      link.setAttribute('href', path + location.hash);
    }
  };
  if (samePage.length > 0) {
    keepPlace();
    addEventListener('hashchange', keepPlace);
  }
  document.addEventListener('click', (event) => {
    for (const menu of menus) {
      if (menu.open && !(event.target instanceof Node && menu.contains(event.target))) menu.open = false;
    }
  });
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    for (const menu of menus) {
      if (!menu.open) continue;
      menu.open = false;
      menu.querySelector('summary')?.focus();
    }
  });
}

/**
 * On a site with `theme.mode` or `theme.switch`, one theme-color tag holds both modes' colours, as
 * `data-light` and `data-dark`: this gives the browser's bar the one the page is in. The head
 * script does the same as the page loads.
 */
function paintBar() {
  const bar = /** @type {HTMLMetaElement | null} */ (document.querySelector('meta[name="theme-color"][data-dark]'));
  if (!bar) return;
  const dark = root.dataset.theme ? root.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
  bar.content = (dark ? bar.dataset.dark : bar.dataset.light) ?? bar.content;
}

function setupTheme() {
  const buttons = document.querySelectorAll('[data-theme-choice]');
  const show = () => {
    const current = root.dataset.theme || 'system';
    for (const button of buttons) {
      button.setAttribute('aria-pressed', String(button.getAttribute('data-theme-choice') === current));
    }
  };
  for (const button of buttons) {
    button.addEventListener('click', () => {
      const choice = button.getAttribute('data-theme-choice');
      const fixed = choice === 'light' || choice === 'dark';
      if (fixed) root.dataset.theme = choice;
      else delete root.dataset.theme;
      try {
        // On a site that starts in light or dark mode (`data-theme-start`), "system" is saved too,
        // or the next page would start in the site's mode again.
        if (fixed) localStorage.setItem(THEME_KEY, choice);
        else if (root.dataset.themeStart) localStorage.setItem(THEME_KEY, 'system');
        else localStorage.removeItem(THEME_KEY);
      } catch {
        // Storage can be blocked; the choice then lasts for this page only.
      }
      show();
      paintBar();
    });
  }
  // Only sites with `theme.mode` or `theme.switch` have a bar colour for the page to keep in step.
  if (document.querySelector('meta[name="theme-color"][data-dark]')) matchMedia('(prefers-color-scheme: dark)').addEventListener('change', paintBar);
  show();
}

function setupBanner() {
  const banner = document.querySelector('[data-banner]');
  const button = banner?.querySelector('[data-banner-close]');
  if (!(banner instanceof HTMLElement) || !button) return;
  button.addEventListener('click', () => {
    root.classList.add('banner-closed');
    try {
      localStorage.setItem(BANNER_KEY, banner.dataset.banner || '');
    } catch {
      // Storage can be blocked; the banner then comes back on the next page.
    }
  });
}

function setupDrawer() {
  const button = document.querySelector('[data-menu]');
  const sidebar = document.querySelector('.sidebar');
  if (!(button instanceof HTMLElement) || !sidebar) return;
  // The page labels the button in its language.
  const openLabel = button.getAttribute('aria-label') || 'Open the menu';
  /** @param {boolean} open */
  const set = (open) => {
    // The drawer starts below the header, wherever the header is (a banner can push it down).
    if (open) root.style.setProperty('--drawer-top', `${document.querySelector('.topbar')?.getBoundingClientRect().bottom ?? 0}px`);
    root.classList.toggle('drawer-open', open);
    button.setAttribute('aria-expanded', String(open));
    button.setAttribute('aria-label', open ? t('menu.close') : openLabel);
  };
  button.addEventListener('click', () => set(!root.classList.contains('drawer-open')));
  document.querySelector('[data-menu-close]')?.addEventListener('click', () => set(false));
  sidebar.addEventListener('click', (event) => {
    if (event.target instanceof Element && event.target.closest('a')) set(false);
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && root.classList.contains('drawer-open')) {
      set(false);
      button.focus();
    }
  });
  matchMedia('(min-width: 768px)').addEventListener('change', (event) => {
    if (event.matches) set(false);
  });
}

/**
 * Tab groups: arrow keys move between tabs, as the accessibility pattern for tabs expects. Groups
 * with the same `groupId` switch together, and `persist` remembers the choice. Code tabs with a
 * `tab-group` are built with `persist`, so their choice is always remembered.
 */
function setupTabs() {
  const groups = /** @type {HTMLElement[]} */ ([...document.querySelectorAll('.tabs')]);
  /** @param {HTMLElement} group */
  const partsOf = (group) => ({
    buttons: /** @type {HTMLButtonElement[]} */ ([...group.querySelectorAll(':scope > .tab-list > button')]),
    panels: /** @type {HTMLElement[]} */ ([...group.querySelectorAll(':scope > .tab-panel')]),
  });
  /**
   * @param {HTMLElement} group
   * @param {number} index
   */
  const show = (group, index) => {
    const { buttons, panels } = partsOf(group);
    buttons.forEach((button, i) => {
      button.setAttribute('aria-selected', String(i === index));
      button.tabIndex = i === index ? 0 : -1;
    });
    panels.forEach((panel, i) => {
      panel.hidden = i !== index;
      panel.toggleAttribute('data-selected', i === index);
    });
  };
  /**
   * Shows the tab with this label in every group of the same id.
   * @param {string} id
   * @param {string} value
   */
  const showEverywhere = (id, value) => {
    for (const other of groups) {
      if (other.dataset.groupId !== id) continue;
      const at = partsOf(other).panels.findIndex((panel) => panel.dataset.value === value);
      if (at !== -1) show(other, at);
    }
  };

  for (const group of groups) {
    const { buttons, panels } = partsOf(group);
    group.querySelector(':scope > .tab-list')?.setAttribute('role', 'tablist');
    panels.forEach((panel, i) => {
      panel.setAttribute('role', 'tabpanel');
      panel.tabIndex = 0;
      const button = buttons[i];
      if (button) panel.setAttribute('aria-labelledby', button.id);
    });
    buttons.forEach((button, i) => {
      button.setAttribute('role', 'tab');
      button.addEventListener('click', () => {
        const id = group.dataset.groupId;
        const value = panels[i]?.dataset.value ?? '';
        if (!id) return show(group, i);
        showEverywhere(id, value);
        if (group.hasAttribute('data-persist')) {
          try {
            localStorage.setItem(TABS_KEY + id, value);
          } catch {
            // Storage can be blocked; the choice then lasts for this page only.
          }
        }
      });
      button.addEventListener('keydown', (event) => {
        const last = buttons.length - 1;
        const next = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: last }[event.key];
        if (next === undefined) return;
        event.preventDefault();
        const target = buttons[(next + buttons.length) % buttons.length];
        target?.focus();
        target?.click();
      });
    });
    show(group, Math.max(0, panels.findIndex((panel) => panel.hasAttribute('data-selected'))));
  }
  for (const id of new Set(groups.filter((g) => g.hasAttribute('data-persist')).map((g) => g.dataset.groupId))) {
    if (!id) continue;
    let saved = null;
    try {
      saved = localStorage.getItem(TABS_KEY + id);
    } catch {
      // Nothing saved can be read; keep the page's choice.
    }
    if (saved !== null) showEverywhere(id, saved);
  }
  revealTab = (panel) => {
    const group = panel.parentElement;
    if (!(group instanceof HTMLElement)) return;
    const at = partsOf(group).panels.indexOf(panel);
    if (at === -1) return;
    const id = group.dataset.groupId;
    if (id) showEverywhere(id, panel.dataset.value ?? '');
    else show(group, at);
  };
}

/** When the address points inside a closed tab or accordion, opens it first. */
function setupReveal() {
  const reveal = () => {
    let id = '';
    try {
      id = decodeURIComponent(location.hash.slice(1));
    } catch {
      return;
    }
    const target = id && document.getElementById(id);
    if (!target) return;
    let opened = false;
    for (let node = /** @type {HTMLElement | null} */ (target); node; node = node.parentElement) {
      if (node instanceof HTMLDetailsElement && !node.open && node.closest('.content')) {
        node.open = true;
        opened = true;
      } else if (node.classList.contains('tab-panel') && node.hidden) {
        revealTab(node);
        opened = true;
      }
    }
    if (opened) target.scrollIntoView();
  };
  addEventListener('hashchange', reveal);
  // A click on a link to the address already shown changes nothing, so no hashchange comes.
  document.addEventListener('click', (event) => {
    const link = event.target instanceof Element ? event.target.closest('a[href^="#"]') : null;
    if (link instanceof HTMLAnchorElement && link.hash === location.hash) reveal();
  });
  reveal();
}

function setupToc() {
  const links = /** @type {HTMLAnchorElement[]} */ ([...document.querySelectorAll('.toc-list a')]);
  if (links.length === 0) return;
  const ids = [...new Set(links.map((link) => decodeURIComponent(link.hash.slice(1))))];
  const headings = /** @type {HTMLElement[]} */ (ids.map((id) => document.getElementById(id)).filter(Boolean));
  let scheduled = false;
  const update = () => {
    scheduled = false;
    const top = (document.querySelector('.topbar')?.getBoundingClientRect().height ?? 0) + 24;
    let active = headings[0];
    for (const heading of headings) {
      if (heading.getClientRects().length === 0) continue; // inside a closed tab or accordion
      if (heading.getBoundingClientRect().top <= top) active = heading;
      else break;
    }
    // At the very bottom, the last heading may never reach the top.
    if (innerHeight + scrollY >= document.documentElement.scrollHeight - 2) active = headings[headings.length - 1];
    for (const link of links) link.classList.toggle('active', !!active && link.hash === `#${encodeURIComponent(active.id)}`);
  };
  const schedule = () => {
    if (!scheduled) {
      scheduled = true;
      requestAnimationFrame(update);
    }
  };
  addEventListener('scroll', schedule, { passive: true });
  addEventListener('resize', schedule);
  update();
}

/**
 * A result from the downloaded index, and the index itself.
 * @typedef {{ title: string, heading: string, url: string, section?: string, text: string, terms: string[] }} Result
 * @typedef {{ search(query: string | object, options?: object): Result[] }} Index
 * A result as search shows it, from the index, a search service or the search endpoint.
 * @typedef {{ title: string, heading: string, url: string, snippet: string, terms: string[] }} Hit
 * A search service's settings, as `<html data-search-service>` holds them, and its script.
 * @typedef {{ name: string } & Record<string, unknown>} Service
 * @typedef {{ lang: string, version: string, section: string, limit: number, signal: AbortSignal }} ServiceOptions
 * @typedef {{ search(service: Service, query: string, options: ServiceOptions): Promise<unknown> }} ServiceScript
 * Where search asks for results before searching the index: a search service, or the search
 * endpoint. `on` until it fails; `off` is the name under which the visit remembers that it did.
 * @typedef {{ on: boolean, off: string, ask(query: string, signal: AbortSignal): Promise<unknown> }} Source
 */

/** "Copy Markdown" copies the page's Markdown copy. It is hidden until this script shows it. */
function setupCopyMarkdown() {
  for (const button of document.querySelectorAll('[data-copy-markdown]')) {
    if (!(button instanceof HTMLButtonElement) || !navigator.clipboard) continue;
    const label = /** @type {HTMLElement} */ (button.querySelector('span'));
    // The page labels the button in its language.
    const original = label.textContent;
    const url = button.dataset.copyMarkdown || '';
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let timer;
    button.hidden = false;
    button.addEventListener('click', async () => {
      const text = fetch(url).then((response) => {
        if (!response.ok) throw new Error(`${url}: ${response.status}`);
        return response.text();
      });
      let message = t('copy.done');
      try {
        // Safari only lets a click copy if the copy starts during the click, so the text is passed as a promise.
        if (typeof ClipboardItem !== 'undefined' && ClipboardItem.supports?.('text/plain')) {
          const blob = text.then((value) => new Blob([value], { type: 'text/plain' }));
          await navigator.clipboard.write([new ClipboardItem({ 'text/plain': blob })]);
        } else {
          await navigator.clipboard.writeText(await text);
        }
      } catch {
        message = t('copy.failed');
      }
      label.textContent = message;
      clearTimeout(timer);
      timer = setTimeout(() => {
        label.textContent = original;
      }, 2000);
    });
  }
}

/** Each code block's button copies its code as shown. It is hidden until this script shows it. */
function setupCodeCopy() {
  if (!navigator.clipboard) return;
  for (const button of document.querySelectorAll('[data-code-copy]')) {
    const code = button.parentElement?.querySelector('pre code');
    const label = button.querySelector('span');
    if (!(button instanceof HTMLButtonElement) || !code || !label) continue;
    // The page labels the button in its language.
    const original = label.textContent;
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let timer;
    button.hidden = false;
    button.addEventListener('click', async () => {
      let copied = true;
      try {
        // Line numbers are drawn by CSS, so the text holds only the code, once hover info's popups and boxes are left out.
        await navigator.clipboard.writeText(codeText(code));
      } catch {
        copied = false;
      }
      label.textContent = copied ? t('copy.done') : t('copy.failed');
      button.toggleAttribute('data-copied', copied);
      clearTimeout(timer);
      timer = setTimeout(() => {
        label.textContent = original;
        button.removeAttribute('data-copied');
      }, 2000);
    });
  }
}

/**
 * A code block's code as text, without what hover info adds to it: popups, and the boxes under lines.
 * @param {Element} code
 */
function codeText(code) {
  if (!code.querySelector('[data-no-copy]')) return code.textContent ?? '';
  const copy = /** @type {Element} */ (code.cloneNode(true));
  for (const added of copy.querySelectorAll('[data-no-copy]')) added.remove();
  return copy.textContent ?? '';
}

/**
 * Hover info's popups open on hover and on focus with CSS alone. With this script, Escape also
 * closes the one open, until the pointer or the focus leaves its name, so it never stands in the way.
 * So does copying a selection that runs from the code into an open popup, which would otherwise copy
 * the popup's text along with the code. Text selected inside a popup is copied as it is.
 */
function setupHoverInfo() {
  /** @param {Element} hover */
  const dismiss = (hover) => {
    hover.setAttribute('data-dismissed', '');
    const reopen = () => {
      hover.removeAttribute('data-dismissed');
      hover.removeEventListener('pointerleave', reopen);
      hover.removeEventListener('focusout', reopen);
    };
    hover.addEventListener('pointerleave', reopen);
    hover.addEventListener('focusout', reopen);
  };
  const open = () => document.querySelectorAll('.twoslash-hover:hover, .twoslash-hover:focus-within');
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') for (const hover of open()) dismiss(hover);
  });
  document.addEventListener('copy', (event) => {
    const selection = getSelection();
    if (!selection || selection.isCollapsed || !event.clipboardData) return;
    let closed = false;
    for (const hover of open()) {
      const popup = hover.querySelector('.twoslash-popup');
      if (!popup || !selection.containsNode(popup, true)) continue;
      if (popup.contains(selection.anchorNode) && popup.contains(selection.focusNode)) continue;
      dismiss(hover);
      closed = true;
    }
    if (!closed) return;
    // The selection's text, read again now that the popup is closed and so left out.
    event.clipboardData.setData('text/plain', selection.toString());
    event.preventDefault();
  });
}

function setupSearch() {
  const dialog = document.querySelector('dialog.search');
  if (!(dialog instanceof HTMLDialogElement)) return;
  const input = /** @type {HTMLInputElement} */ (dialog.querySelector('input'));
  const list = /** @type {HTMLElement} */ (dialog.querySelector('.search-results'));
  const status = /** @type {HTMLElement} */ (dialog.querySelector('.search-empty'));
  const filters = /** @type {HTMLButtonElement[]} */ ([...dialog.querySelectorAll('[data-search-section]')]);
  /** The tab searched, `''` for all of them. It starts on the page's own tab. */
  let section = filters.find((button) => button.getAttribute('aria-pressed') === 'true')?.dataset.searchSection ?? '';
  const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
  for (const key of document.querySelectorAll('[data-search-key]')) key.textContent = isMac ? '⌘ K' : 'Ctrl K';

  // Search looks in the page's language. The default language's index is `search.json`; each
  // other language has its own, `search.vi.json`, which the endpoint is asked for with `lang`.
  const path = location.pathname.startsWith(base) ? location.pathname.slice(base.length) : '';
  const language = searchLanguage(root.lang, path);
  // With versions, search looks in the page's version too. The default version's indexes are those
  // above; each other version has its own, `versions/1.x/search.json`. The endpoint is asked for
  // the page's version with `version`.
  const pageVersion = root.dataset.version ?? '';
  const version = searchVersion(pageVersion, language ? path.slice(language.length + 1) : path);

  // With a search service, `<html data-search-service>` holds its settings, and each search asks the
  // service through its script, `_plainnib/search/<name>.js`, loaded the first time it is needed,
  // for results in the page's language and version, and in its tab when the search is. With
  // `"search": {"server": true}`, each search asks the site's search endpoint instead, and with an
  // address there, that address, in the same way. Either way the index isn't downloaded. If one
  // fails once, or doesn't answer within 3 seconds, the rest of the visit, in that language, searches
  // as if the site didn't have it: past a service, the endpoint if there is one, and then the index.
  // Results lead only to pages under the site's base, on the page's origin.
  const home = new URL(base, location.href);
  const service = searchService(root.dataset.searchService);
  const server = root.getAttribute('data-search-server');
  const endpoint = server === null ? undefined : searchEndpoint(server);
  const visit = base + (language && `:${language}`);
  /** The service's script, loaded the first time it is needed. @type {Promise<ServiceScript> | undefined} */
  let serviceScript;
  const loadService = () => (serviceScript ??= import(`${base}_plainnib/search/${service?.name}.js`));
  /** @type {Source | undefined} */
  const fromService = service && {
    on: true,
    off: SEARCH_SERVICE_KEY + visit,
    ask: async (query, signal) =>
      (await loadService()).search(service, query, { lang: root.lang, version: pageVersion, section, limit: SHOWN, signal }),
  };
  /** @type {Source | undefined} */
  const fromEndpoint = endpoint && {
    on: true,
    off: SEARCH_SERVER_KEY + visit,
    ask: async (query, signal) => {
      // An address keeps any query of its own, and gets the endpoint's.
      const url = new URL(endpoint);
      for (const [name, value] of Object.entries({ q: query, limit: String(SHOWN), lang: language, version: pageVersion, section })) {
        if (value) url.searchParams.set(name, value);
      }
      // An address is sent no cookies, even one on the docs' own origin. The site's own endpoint
      // gets them, as the page's other requests do.
      const response = await fetch(url, { signal, headers: { accept: 'application/json' }, credentials: server ? 'omit' : 'same-origin' });
      if (response.status !== 200) throw new Error(`search: ${response.status}`);
      return (await response.json())?.results;
    },
  };
  const sources = [fromService, fromEndpoint].filter((source) => source !== undefined);
  for (const source of sources) {
    try {
      if (sessionStorage.getItem(source.off)) source.on = false;
    } catch {
      // Storage can be blocked; then each page tries it again.
    }
  }
  /** @param {Source} source */
  const stopAsking = (source) => {
    source.on = false;
    try {
      sessionStorage.setItem(source.off, 'failed');
    } catch {
      // Only this page stops asking, then.
    }
  };

  /** @type {Promise<Index> | undefined} */
  let loading;
  const indexFile = `${version && `versions/${version}/`}search${language && `.${language}`}.json`;
  // A site in one language, which may have a folder named like a language, has only `search.json`;
  // likewise, a folder of the default version may be named like the version.
  const fallbacks = [...new Set([indexFile, `search${language && `.${language}`}.json`, 'search.json'])];
  const load = () => {
    loading ??= Promise.all([
      import(`${base}_plainnib/minisearch.js`),
      (async () => {
        let response;
        for (const file of fallbacks) {
          response = await fetch(`${base}_plainnib/${file}`);
          if (response.status !== 404) break;
        }
        if (!response?.ok) throw new Error(`${indexFile}: ${response?.status}`);
        return response.json();
      })(),
    ]).then(([module, file]) => module.default.loadJS(file.index, { ...file.options, tokenize: searchTerms, searchOptions: file.searchOptions }));
    loading.catch(() => {
      loading = undefined;
    });
    return loading;
  };

  let selected = -1;
  let run = 0;
  const items = () => /** @type {HTMLElement[]} */ ([...list.children]);
  /** @param {number} index */
  const select = (index) => {
    const all = items();
    selected = all.length === 0 ? -1 : (index + all.length) % all.length;
    all.forEach((item, i) => item.setAttribute('aria-selected', String(i === selected)));
    const current = all[selected];
    if (current) {
      input.setAttribute('aria-activedescendant', current.id);
      current.scrollIntoView({ block: 'nearest' });
    } else input.removeAttribute('aria-activedescendant');
  };

  /** The request to a search service or the search endpoint still waiting for its answer. @type {AbortController | undefined} */
  let asked;
  /**
   * Asks a search service or the search endpoint. Gives nothing when a newer search took its place,
   * and nothing when it fails (no answer in time, an error, or an answer that isn't a list of
   * results), which also stops asking it for the rest of the visit.
   * @param {Source} source
   * @param {string} query
   * @returns {Promise<Hit[] | undefined>}
   */
  const ask = async (source, query) => {
    asked?.abort();
    const controller = new AbortController();
    asked = controller;
    let late = false;
    const timer = setTimeout(() => {
      late = true;
      controller.abort();
    }, ASK_TIMEOUT);
    // Once stopped, the answer isn't waited for, even from a script that doesn't stop when told to.
    const stopped = new Promise((_, reject) => controller.signal.addEventListener('abort', () => reject(new Error('search: stopped'))));
    try {
      // A longer query is searched by its start, as the endpoint takes no more.
      const results = await Promise.race([source.ask(query.slice(0, MAX_QUERY), controller.signal), stopped]);
      if (!isHitList(results, home)) throw new Error('search: not a list of results');
      return results;
    } catch {
      if (late || !controller.signal.aborted) stopAsking(source);
      return undefined;
    } finally {
      clearTimeout(timer);
      if (asked === controller) asked = undefined;
    }
  };

  const search = async () => {
    const query = input.value.trim();
    const mine = ++run;
    if (!query) {
      asked?.abort();
      list.replaceChildren();
      status.textContent = '';
      input.setAttribute('aria-expanded', 'false');
      return;
    }
    /** @type {Hit[] | undefined} */
    let results;
    try {
      for (const source of sources) {
        if (!source.on) continue;
        results = await ask(source, query);
        // The latest query wins.
        if (mine !== run) return;
        if (results) break;
      }
      results ??= searchHere(await load(), query, section, SHOWN);
    } catch {
      if (mine === run) status.textContent = t('search.unavailable');
      return;
    }
    if (mine !== run) return;
    list.replaceChildren(...results.map(resultItem));
    const where = section ? filters.find((button) => button.dataset.searchSection === section)?.textContent : '';
    const none = where ? t('search.noResultsIn', { query, section: where }) : t('search.noResults', { query });
    status.textContent = results.length === 0 ? none : '';
    input.setAttribute('aria-expanded', String(results.length > 0));
    select(0);
  };

  const open = () => {
    if (dialog.open) return;
    dialog.showModal();
    input.select();
    // Without a service or an endpoint to ask, the index starts downloading as the dialog opens;
    // with a service, its script does.
    if (fromService?.on) loadService().catch(() => {});
    else if (!fromEndpoint?.on) load().catch(() => {});
  };

  input.addEventListener('input', search);
  for (const button of filters) {
    button.addEventListener('click', () => {
      section = button.dataset.searchSection ?? '';
      for (const other of filters) other.setAttribute('aria-pressed', String(other === button));
      search();
      input.focus();
    });
  }
  input.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      select(selected + (event.key === 'ArrowDown' ? 1 : -1));
    } else if (event.key === 'Enter' && !event.isComposing) {
      const link = items()[selected]?.querySelector('a');
      if (link) {
        event.preventDefault();
        dialog.close();
        location.href = link.href;
      }
    }
  });
  list.addEventListener('click', (event) => {
    if (event.target instanceof Element && event.target.closest('a')) dialog.close();
  });
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close();
  });
  dialog.querySelector('[data-search-close]')?.addEventListener('click', () => dialog.close());
  for (const button of document.querySelectorAll('[data-search-open]')) button.addEventListener('click', open);
  document.addEventListener('keydown', (event) => {
    const typing = event.target instanceof HTMLElement && (event.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(event.target.tagName));
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      open();
    } else if (event.key === '/' && !typing && !event.metaKey && !event.ctrlKey && !event.altKey) {
      event.preventDefault();
      open();
    }
  });
}

/*
 * The search rules, from here to `makeSnippet`: the same functions and constants as in
 * src/search/index.ts, written the same way, so the browser finds what the search endpoint and the
 * MCP server find. A test compares them. Keep the two the same.
 */

/**
 * Every word must match, and if nothing does, any word may. A word written without spaces is a
 * phrase: all its pairs of characters must match. Only the first `MAX_TERMS` terms count. With a
 * section, only results in it count. A word also matches the start of longer words, except a
 * one-letter word before the last.
 * @param {Index} index
 * @param {string} query
 * @param {string} section `''` searches every section
 * @param {(text: string) => string[]} terms how the index splits words
 * @returns {Result[]}
 */
function findResults(index, query, section, terms = searchTerms) {
  const filter = section ? (/** @type {Result} */ result) => result.section === section : undefined;
  const words = queryWords(query, terms);
  // Each word is a query of its own, whose terms must all match.
  const queries = words.map((word, i) => ({ queries: word, combineWith: 'AND', prefix: (/** @type {string} */ term) => startsWords(term, i, words) }));
  const results = index.search({ queries, combineWith: 'AND' }, { filter });
  return results.length > 0 ? results : index.search({ queries, combineWith: 'OR' }, { filter });
}

/**
 * Whether a term of a query's word also matches the terms of the index it starts: a one-letter
 * term starts so many that it does only in the last word, the one still being typed.
 * @param {string} term
 * @param {number} index
 * @param {unknown[]} words
 */
function startsWords(term, index, words) {
  return term.length > 1 || index === words.length - 1;
}

/** The most terms a search looks for, words and pairs of characters: long queries of short terms are slow. */
const MAX_TERMS = 20;

/** Spaces and punctuation, which split text into words, as MiniSearch splits it. */
const SPACE_OR_PUNCTUATION = /[\n\r\p{Z}\p{P}]+/u;

/**
 * A query's words, each as the terms `terms` splits it into, up to `MAX_TERMS` terms in all.
 * @param {string} query
 * @param {(text: string) => string[]} terms
 * @returns {string[][]}
 */
function queryWords(query, terms = searchTerms) {
  /** @type {string[][]} */
  const words = [];
  let count = 0;
  for (const word of query.split(SPACE_OR_PUNCTUATION)) {
    const kept = terms(word).filter(Boolean).slice(0, MAX_TERMS - count);
    if (kept.length > 0) words.push(kept);
    count += kept.length;
  }
  return words;
}

/** Text with nothing but ASCII, which needs no more than small letters. */
const ASCII = /^[\0-\x7f]*$/;

/** The accents search ignores: the marks of the Combining Diacritical Marks blocks. Marks in other scripts are part of their letter. */
const ACCENTS = /[\u0300-\u036f\u1ab0-\u1aff\u1dc0-\u1dff\u20d0-\u20ff\ufe20-\ufe2f]/g;

/** Letters that aren't accented forms of another, and the letters typed for them. @type {Record<string, string>} */
const LETTERS = { đ: 'd', ð: 'd', ø: 'o', ł: 'l', æ: 'ae', œ: 'oe', ß: 'ss', þ: 'th', ı: 'i' };
const SPECIAL = /[đðøłæœßþı]/g;

/**
 * Text as search compares it: in small letters, without accents, and with the forms Unicode
 * counts as the same letter made one.
 * @param {string} text
 * @returns {string}
 */
function foldText(text) {
  if (ASCII.test(text)) return text.toLowerCase();
  return text
    .normalize('NFKD')
    .replace(ACCENTS, '')
    .normalize('NFC')
    .toLowerCase()
    .replace(SPECIAL, (letter) => LETTERS[letter] ?? letter);
}

/** Runs of the scripts written without spaces between words: Chinese, Japanese, Thai, Lao, Khmer and Burmese. */
const UNSPACED = /[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}\p{scx=Thai}\p{scx=Lao}\p{scx=Khmer}\p{scx=Myanmar}]+/gu;

/** One character as a reader sees it: a letter with the marks written on it. */
const LETTER = /\P{M}\p{M}*|\p{M}+/gu;

/**
 * The terms of a text, for the index and for queries alike: its words, folded by `foldText`, and
 * for a run of a script written without spaces, its overlapping pairs of characters.
 * @param {string} text
 * @returns {string[]}
 */
function searchTerms(text) {
  const folded = foldText(text);
  const words = folded.split(SPACE_OR_PUNCTUATION).filter(Boolean);
  // Most text has no script written without spaces, and its words are its terms.
  if (folded.search(UNSPACED) === -1) return words;
  /** @type {string[]} */
  const terms = [];
  for (const word of words) {
    let at = 0;
    for (const run of word.matchAll(UNSPACED)) {
      if (run.index > at) terms.push(word.slice(at, run.index));
      const letters = run[0].match(LETTER) ?? [];
      if (letters.length === 1) terms.push(run[0]);
      for (let i = 1; i < letters.length; i++) terms.push(`${letters[i - 1]}${letters[i]}`);
      at = run.index + run[0].length;
    }
    if (word.length > at) terms.push(word.slice(at));
  }
  return terms;
}

/**
 * Where a result's terms are in a text, found as search finds them, without accents or capitals.
 * Each place is [start, end], in order, with places that touch or overlap joined.
 * @param {string} text
 * @param {string[]} terms
 * @returns {[number, number][]}
 */
function termSpans(text, terms) {
  // The text as search compares it, and, unless that is only ASCII in small letters, where in the
  // text each of its characters comes from.
  const ascii = ASCII.test(text);
  let folded = ascii ? text.toLowerCase() : '';
  /** @type {number[]} */
  const starts = [];
  /** @type {number[]} */
  const ends = [];
  if (!ascii) {
    // Text repeats its letters, so each is folded once.
    /** @type {Map<string, string>} */
    const folds = new Map();
    for (const letter of text.matchAll(LETTER)) {
      let part = folds.get(letter[0]);
      if (part === undefined) {
        part = foldText(letter[0]);
        folds.set(letter[0], part);
      }
      folded += part;
      for (let i = 0; i < part.length; i++) {
        starts.push(letter.index);
        ends.push(letter.index + letter[0].length);
      }
    }
  }
  /** @type {[number, number][]} */
  const spans = [];
  for (const term of new Set(terms.map(foldText))) {
    if (!term) continue;
    for (let at = folded.indexOf(term); at !== -1; at = folded.indexOf(term, at + 1)) {
      const end = at + term.length;
      spans.push(ascii ? [at, end] : [starts[at] ?? 0, ends[end - 1] ?? 0]);
    }
  }
  spans.sort((a, b) => a[0] - b[0]);
  /** @type {[number, number][]} */
  const joined = [];
  for (const span of spans) {
    const last = joined.at(-1);
    if (last && span[0] <= last[1]) last[1] = Math.max(last[1], span[1]);
    else joined.push(span);
  }
  return joined;
}

/**
 * The language search looks in: the page's own, or `''` for the site's default language, whose
 * index is `search.json`. With translations, the other languages' addresses start with their code,
 * `vi/guides/install/`, and the default language's never do.
 * @param {string} lang the page's language, from `<html lang>`
 * @param {string} path the page's address after the site's base
 */
function searchLanguage(lang, path) {
  const first = path.split('/')[0] ?? '';
  return lang && first.toLowerCase() === lang.toLowerCase() ? lang : '';
}

/**
 * The version search looks in: the page's own, or `''` for the default version, whose indexes are
 * `search.json` and the others above. With versions, the other versions' addresses start with
 * their name, after the language's code, `1.x/guides/install/`, and the default version's never do.
 * @param {string} version the page's version, from `<html data-version>`
 * @param {string} path the page's address after the site's base and the language's code
 */
function searchVersion(version, path) {
  const first = path.split('/')[0] ?? '';
  return version && first.toLowerCase() === version.toLowerCase() ? version : '';
}

/**
 * The search service a page names in `<html data-search-service>`: its settings, as JSON, with
 * the name of one of `SERVICES`. Anything else names none.
 * @param {string | undefined} text
 * @returns {Service | undefined}
 */
function searchService(text) {
  if (!text) return undefined;
  try {
    const service = JSON.parse(text);
    return typeof service === 'object' && service !== null && SERVICES.includes(service.name) ? service : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Where search asks for results, from `<html data-search-server>`: the site's own search
 * endpoint, `_plainnib/search`, when it holds nothing, or else the address it holds, if that is
 * one on the web. Anything else is none.
 * @param {string} server
 * @returns {URL | undefined}
 */
function searchEndpoint(server) {
  if (!server) return new URL(`${base}_plainnib/search`, location.href);
  try {
    const url = new URL(server);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Searches the downloaded index, giving what the search endpoint would: the best results, each
 * with its snippet.
 * @param {Index} index
 * @param {string} query
 * @param {string} section
 * @param {number} limit
 * @returns {Hit[]}
 */
function searchHere(index, query, section, limit) {
  return findResults(index, query, section)
    .slice(0, limit)
    .map((result) => ({
      title: result.title,
      heading: result.heading,
      url: result.url,
      snippet: makeSnippet(result.text, result.terms),
      terms: result.terms,
    }));
}

/**
 * Whether the answer of a search service or the search endpoint is a list of results this script
 * can show, each linking to a page of this site.
 * @param {unknown} value
 * @param {URL} home the site's home: its base, on the page's origin
 * @returns {value is Hit[]}
 */
function isHitList(value, home) {
  /** @param {unknown} item */
  const isText = (item) => typeof item === 'string';
  return (
    Array.isArray(value) &&
    value.every(
      (hit) =>
        typeof hit === 'object' &&
        hit !== null &&
        isText(hit.title) &&
        isText(hit.heading) &&
        isText(hit.snippet) &&
        isSiteLink(hit.url, home) &&
        Array.isArray(hit.terms) &&
        hit.terms.every(isText),
    )
  );
}

/**
 * Whether a result's address leads to a page of this site: a path, one slash and then not
 * another, without control characters or backslashes, which browsers drop or read as slashes, so
 * that `/<tab>/evil.example` leads to `//evil.example`; and, read as the browser reads a link,
 * on the site's origin and under its base.
 * @param {unknown} url
 * @param {URL} home the site's home: its base, on the page's origin
 */
function isSiteLink(url, home) {
  if (typeof url !== 'string' || !/^\/(?!\/)/.test(url) || /[\u0000-\u001f\u007f-\u009f\\]/.test(url)) return false;
  try {
    const target = new URL(url, home);
    return target.origin === home.origin && target.pathname.startsWith(home.pathname);
  } catch {
    return false;
  }
}

/**
 * @param {Hit} result
 * @param {number} i
 */
function resultItem(result, i) {
  const item = document.createElement('li');
  item.id = `search-result-${i}`;
  item.setAttribute('role', 'option');
  const link = document.createElement('a');
  link.href = result.url;
  const title = document.createElement('div');
  title.className = 'r-title';
  title.textContent = result.title;
  if (result.heading && result.heading !== result.title) {
    const heading = document.createElement('span');
    heading.className = 'r-heading';
    heading.textContent = ` › ${result.heading}`;
    title.append(heading);
  }
  const snippet = document.createElement('div');
  snippet.className = 'r-snippet';
  snippet.append(...highlight(result.snippet, result.terms));
  link.append(title, snippet);
  item.append(link);
  return item;
}

/**
 * About `length` characters of `text` around the first matched term.
 * @param {string} text
 * @param {string[]} terms
 */
function makeSnippet(text, terms, length = 160) {
  if (text.length <= length) return text;
  const at = termSpans(text, terms)[0]?.[0] ?? -1;
  let start = Math.max(0, at - Math.floor(length / 3));
  if (start > 0) {
    const space = text.indexOf(' ', start);
    if (space !== -1 && space < at) start = space + 1;
  }
  let end = Math.min(text.length, start + length);
  if (end < text.length) {
    const space = text.lastIndexOf(' ', end);
    if (space > start) end = space;
  }
  return `${start > 0 ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`;
}

/**
 * Splits text into plain parts and <mark> parts for the matched terms, found as search finds them:
 * `duong` marks `đường`.
 * @param {string} text
 * @param {string[]} terms
 * @returns {(string | HTMLElement)[]}
 */
function highlight(text, terms) {
  /** @type {(string | HTMLElement)[]} */
  const parts = [];
  let at = 0;
  for (const [start, end] of termSpans(text, terms)) {
    const mark = document.createElement('mark');
    mark.textContent = text.slice(start, end);
    parts.push(text.slice(at, start), mark);
    at = end;
  }
  parts.push(text.slice(at));
  return parts;
}

/**
 * An image in the page shown smaller than its real size can be clicked, or reached with Tab and
 * opened with Enter or Space, to see it full size in a dialog, with its title as the caption.
 * Escape, the close button or a click anywhere but the caption closes it. Images inside links keep
 * their links. `"imageZoom": false` in the settings marks the page with `data-image-zoom="off"`.
 */
function setupZoom() {
  if (root.dataset.imageZoom === 'off') return;
  const images = /** @type {HTMLImageElement[]} */ ([...document.querySelectorAll('.prose img')]).filter(
    (image) => !image.closest('a, button') && !image.classList.contains('card-icon'),
  );
  if (images.length === 0) return;
  /** @type {HTMLDialogElement | undefined} */
  let dialog;

  /** The dialog, made the first time an image opens. */
  const dialogFor = () => {
    if (dialog) return dialog;
    const made = document.createElement('dialog');
    made.className = 'zoom';
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'zoom-close';
    close.setAttribute('aria-label', t('zoom.close'));
    // The close icon, drawn like the page's others.
    close.innerHTML =
      '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>';
    const figure = document.createElement('figure');
    figure.append(document.createElement('img'), document.createElement('figcaption'));
    made.append(close, figure);
    // A click anywhere closes it, the image and the close button included, but not the caption, so its words can be selected.
    made.addEventListener('click', (event) => {
      if (!(event.target instanceof Element && event.target.closest('figcaption'))) made.close();
    });
    made.addEventListener('close', () => made.querySelector('img')?.removeAttribute('src'));
    document.body.append(made);
    dialog = made;
    return made;
  };

  /** @param {HTMLImageElement} image */
  const open = (image) => {
    const shown = dialogFor();
    const full = /** @type {HTMLImageElement} */ (shown.querySelector('img'));
    const caption = /** @type {HTMLElement} */ (shown.querySelector('figcaption'));
    full.src = image.currentSrc || image.src;
    full.alt = image.alt;
    caption.textContent = image.title;
    caption.hidden = !image.title;
    shown.setAttribute('aria-label', image.alt || image.title || t('zoom.image'));
    shown.showModal();
  };

  /**
   * Zoomable while its file is larger than it is shown, which changes as the page's width does.
   * @param {HTMLImageElement} image
   */
  const update = (image) => {
    const { width, height } = image.getBoundingClientRect();
    const zoomable = image.complete && width > 0 && (image.naturalWidth > width + 1 || image.naturalHeight > height + 1);
    if (zoomable === image.hasAttribute('data-zoomable')) return;
    image.toggleAttribute('data-zoomable', zoomable);
    if (zoomable) {
      image.tabIndex = 0;
      image.setAttribute('role', 'button');
      image.setAttribute('aria-haspopup', 'dialog');
    } else {
      image.removeAttribute('tabindex');
      image.removeAttribute('role');
      image.removeAttribute('aria-haspopup');
    }
  };

  const resized = new ResizeObserver((entries) => {
    for (const entry of entries) update(/** @type {HTMLImageElement} */ (entry.target));
  });
  for (const image of images) {
    resized.observe(image);
    image.addEventListener('load', () => update(image));
    image.addEventListener('click', () => {
      if (image.hasAttribute('data-zoomable')) open(image);
    });
    // As on a button, Enter opens it as the key goes down, and Space as the key comes up. Opened
    // while Space is still down, the dialog's close button, which has the focus by then, would get
    // the key coming up and close it at once, as Firefox does.
    let spaceDown = false;
    image.addEventListener('keydown', (event) => {
      if (!image.hasAttribute('data-zoomable') || (event.key !== 'Enter' && event.key !== ' ')) return;
      // Space would scroll the page.
      event.preventDefault();
      if (event.key === ' ') spaceDown = true;
      else open(image);
    });
    image.addEventListener('keyup', (event) => {
      if (event.key !== ' ' || !spaceDown) return;
      spaceDown = false;
      if (!image.hasAttribute('data-zoomable')) return;
      event.preventDefault();
      open(image);
    });
    image.addEventListener('blur', () => {
      spaceDown = false;
    });
  }
}

/**
 * With `"stars": true`, the GitHub links name the repository, and this asks GitHub's public API
 * for its star count, then shows it by each link. The count is remembered for a day, so a reader
 * asks GitHub at most once a day. If anything fails, nothing is shown.
 */
function setupStars() {
  const links = /** @type {HTMLElement[]} */ ([...document.querySelectorAll('[data-github-stars]')]);
  const repo = links[0]?.dataset.githubStars ?? '';
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) return;
  const key = STARS_KEY + repo;
  /** @param {number} count */
  const show = (count) => {
    for (const link of links) {
      const stars = document.createElement('span');
      stars.className = 'github-stars';
      stars.title = `${count.toLocaleString(locale)} ${t('github.stars')}`;
      const words = document.createElement('span');
      words.className = 'sr-only';
      words.textContent = ` ${t('github.stars')}`;
      stars.append(shortCount(count), words);
      link.append(stars);
    }
  };
  /** @param {unknown} count */
  const isCount = (count) => Number.isSafeInteger(count) && /** @type {number} */ (count) >= 0;
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? 'null');
    const age = Date.now() - Number(saved?.time);
    if (isCount(saved?.count) && age >= 0 && age < DAY) return show(saved.count);
  } catch {
    // Nothing saved can be read; ask GitHub.
  }
  fetch(`https://api.github.com/repos/${repo}`, { referrerPolicy: 'no-referrer' })
    .then((response) => {
      if (!response.ok) throw new Error(`GitHub: ${response.status}`);
      return response.json();
    })
    .then((data) => {
      const count = data?.stargazers_count;
      if (!isCount(count)) return;
      try {
        localStorage.setItem(key, JSON.stringify({ count, time: Date.now() }));
      } catch {
        // Storage can be blocked; GitHub is then asked again on the next page.
      }
      show(count);
    })
    .catch(() => {});
}

/**
 * A count in short form, in the page's language: `999`, `1.2k`, `12.3k`, `1.5m` in English.
 * @param {number} count
 */
function shortCount(count) {
  const short = new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 }).format(count);
  return /^en\b/.test(locale) ? short.toLowerCase() : short;
}

/**
 * A reader's answer to "Was this page helpful?": the page's title, its address, Yes or No, and
 * the comment as written.
 * @typedef {{ page: string, url: string, helpful: boolean, comment: string }} Feedback
 */

/**
 * "Was this page helpful?" under the page, with the `feedback` setting. It is hidden until this
 * script shows it. Yes or No shows the comment box. Then Send posts the answer to the setting's
 * address, or, with `{"github": true}`, the link opens a new issue filled in with it, in a new tab.
 * Nothing is stored in the browser.
 */
function setupFeedback() {
  const form = document.querySelector('form.feedback');
  if (!(form instanceof HTMLFormElement)) return;
  const receiver = form.dataset.receiver ?? '';
  const repo = form.dataset.github ?? '';
  const choices = /** @type {HTMLButtonElement[]} */ ([...form.querySelectorAll('[data-helpful]')]);
  const ask = form.querySelector('.feedback-ask');
  const more = form.querySelector('.feedback-more');
  const comment = form.querySelector('textarea');
  const send = form.querySelector('.feedback-send');
  const status = form.querySelector('.feedback-status');
  if (!(ask instanceof HTMLElement && more instanceof HTMLElement && send instanceof HTMLElement && status instanceof HTMLElement) || !comment) return;
  if (!receiver && !/^[\w.-]+\/[\w.-]+$/.test(repo)) return;
  /** Yes or No, once the reader picks one. @type {boolean | undefined} */
  let helpful;
  /** @returns {Feedback} */
  const answer = () => ({ page: form.dataset.title ?? '', url: form.dataset.address ?? '', helpful: helpful === true, comment: comment.value });
  // The GitHub link always holds the answer as it stands, so it opens the issue form as any link does.
  const fillLink = () => {
    if (repo && send instanceof HTMLAnchorElement) send.href = issueAddress(repo, answer());
  };

  for (const button of choices) {
    button.addEventListener('click', () => {
      helpful = button.dataset.helpful === 'yes';
      for (const other of choices) other.setAttribute('aria-pressed', String(other === button));
      // The comment box comes next, so Tab reaches it; the focus stays on the button.
      more.hidden = false;
      status.textContent = '';
      fillLink();
    });
  }
  comment.addEventListener('input', fillLink);
  if (repo) {
    send.addEventListener('click', () => {
      status.textContent = t('feedback.issueOpened');
    });
  }

  let sending = false;
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!receiver || helpful === undefined || sending) return;
    sending = true;
    // Not `disabled`, which would take the focus away from the button.
    send.setAttribute('aria-disabled', 'true');
    status.textContent = t('feedback.sending');
    const sent = await postFeedback(fetch, receiver, answer());
    sending = false;
    send.removeAttribute('aria-disabled');
    if (sent) {
      ask.hidden = true;
      more.hidden = true;
      status.textContent = t('feedback.thanks');
      // The button that had the focus is gone, so the focus moves to the thank-you.
      status.tabIndex = -1;
      status.focus();
    } else {
      status.textContent = t('feedback.failed');
    }
  });
  form.hidden = false;
}

/**
 * A comment as it is sent: without spaces at either end, and at most `max` characters long, as
 * the comment box counts them. A character written with two of them, such as an emoji, isn't cut
 * in half.
 * @param {string} text
 * @param {number} max
 */
function cutComment(text, max) {
  const comment = text.toWellFormed().trim();
  if (comment.length <= max) return comment;
  const cut = comment.slice(0, max);
  return (/[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut).trimEnd();
}

/**
 * Posts a reader's answer to the feedback address as JSON, `{ page, url, helpful, comment }`,
 * without cookies, and says whether the address answered with a 2xx status in time. The address
 * must allow requests from the docs site (CORS), or the browser stops the request.
 * @param {typeof fetch} send `fetch`, or a stand-in for it
 * @param {string} receiver
 * @param {Feedback} feedback
 * @param {number} [timeout] in milliseconds
 * @returns {Promise<boolean>}
 */
async function postFeedback(send, receiver, feedback, timeout = FEEDBACK_TIMEOUT) {
  const body = JSON.stringify({
    page: feedback.page,
    url: feedback.url,
    helpful: feedback.helpful,
    comment: cutComment(feedback.comment, MAX_COMMENT),
  });
  try {
    const response = await send(receiver, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
      mode: 'cors',
      credentials: 'omit',
      referrerPolicy: 'strict-origin-when-cross-origin',
      cache: 'no-store',
      signal: AbortSignal.timeout(timeout),
    });
    return response.ok;
  } catch {
    return false;
  }
}

/**
 * The address of a new issue in a GitHub repository, filled in with a reader's answer: the page's
 * title and address, Yes or No, and the comment, cut to `MAX_ISSUE_COMMENT` characters so the
 * address stays short enough to open. The reader can add more on GitHub.
 * @param {string} repo `owner/name`
 * @param {Feedback} feedback
 */
function issueAddress(repo, feedback) {
  const comment = cutComment(feedback.comment, MAX_ISSUE_COMMENT);
  const title = `Feedback on "${feedback.page}": ${feedback.helpful ? 'helpful' : 'not helpful'}`;
  const body = [
    `Page: ${feedback.page}`,
    `Address: ${feedback.url}`,
    `Was this page helpful? ${feedback.helpful ? 'Yes' : 'No'}`,
    ...(comment ? ['', comment] : []),
  ].join('\n');
  return `https://github.com/${repo}/issues/new?title=${encodeURIComponent(title)}&body=${encodeURIComponent(body)}`;
}

/**
 * With the `webmcp` setting, the page's `<html>` carries `data-webmcp`, and in a browser that has
 * WebMCP, this loads the script that offers the agent in the browser the site's tools (see
 * webmcp.js, which sits beside this script). Other browsers, and sites without the setting,
 * download nothing more.
 * @param {() => Promise<unknown>} load
 */
function setupWebMcp(load = () => import('./webmcp.js')) {
  if (!root.hasAttribute('data-webmcp') || !('modelContext' in document) || !document.modelContext) return;
  load().catch((error) => console.error('plainnib: the tools for the agent in the browser (WebMCP) could not be loaded.', error));
}

// The search rules, for webmcp.js, which searches as this script does. It imports them from this
// same file, so this script runs once.
export { findResults, makeSnippet, searchTerms };
