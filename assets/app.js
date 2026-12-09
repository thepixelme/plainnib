// @ts-check
// plainnib browser script: the theme switch, the menu drawer, the table of contents
// that follows the reader, and search. Every part is optional: without it, pages still read fine.

const root = document.documentElement;
const base = root.dataset.base || '/';
const THEME_KEY = 'plainnib-theme';
const BANNER_KEY = 'plainnib-banner';

setupTheme();
setupBanner();
setupDrawer();
setupToc();
setupSearch();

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
        if (fixed) localStorage.setItem(THEME_KEY, choice);
        else localStorage.removeItem(THEME_KEY);
      } catch {
        // Storage can be blocked; the choice then lasts for this page only.
      }
      show();
    });
  }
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
  /** @param {boolean} open */
  const set = (open) => {
    // The drawer starts below the header, wherever the header is (a banner can push it down).
    if (open) root.style.setProperty('--drawer-top', `${document.querySelector('.topbar')?.getBoundingClientRect().bottom ?? 0}px`);
    root.classList.toggle('drawer-open', open);
    button.setAttribute('aria-expanded', String(open));
    button.setAttribute('aria-label', open ? 'Close the menu' : 'Open the menu');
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
 * @typedef {{ title: string, heading: string, url: string, text: string, terms: string[] }} Result
 * @typedef {{ search(query: string, options?: object): Result[] }} Index
 */

function setupSearch() {
  const dialog = document.querySelector('dialog.search');
  if (!(dialog instanceof HTMLDialogElement)) return;
  const input = /** @type {HTMLInputElement} */ (dialog.querySelector('input'));
  const list = /** @type {HTMLElement} */ (dialog.querySelector('.search-results'));
  const status = /** @type {HTMLElement} */ (dialog.querySelector('.search-empty'));
  const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
  for (const key of document.querySelectorAll('[data-search-key]')) key.textContent = isMac ? '⌘ K' : 'Ctrl K';

  /** @type {Promise<Index> | undefined} */
  let loading;
  const load = () => {
    loading ??= Promise.all([
      import(`${base}_plainnib/minisearch.js`),
      fetch(`${base}_plainnib/search.json`).then((response) => {
        if (!response.ok) throw new Error(`search.json: ${response.status}`);
        return response.json();
      }),
    ]).then(([module, file]) => module.default.loadJS(file.index, { ...file.options, searchOptions: file.searchOptions }));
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

  const search = async () => {
    const query = input.value.trim();
    const mine = ++run;
    if (!query) {
      list.replaceChildren();
      status.textContent = '';
      input.setAttribute('aria-expanded', 'false');
      return;
    }
    let results;
    try {
      const index = await load();
      results = index.search(query, { combineWith: 'AND' });
      if (results.length === 0) results = index.search(query);
    } catch {
      if (mine === run) status.textContent = 'Search is not available right now.';
      return;
    }
    if (mine !== run) return;
    list.replaceChildren(...results.slice(0, 10).map(resultItem));
    status.textContent = results.length === 0 ? `No results for “${query}”` : '';
    input.setAttribute('aria-expanded', String(results.length > 0));
    select(0);
  };

  const open = () => {
    if (dialog.open) return;
    dialog.showModal();
    input.select();
    load().catch(() => {});
  };

  input.addEventListener('input', search);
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

/**
 * @param {Result} result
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
  snippet.append(...highlight(makeSnippet(result.text, result.terms), result.terms));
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
  const lower = text.toLowerCase();
  let at = -1;
  for (const term of terms) {
    const found = lower.indexOf(term.toLowerCase());
    if (found !== -1 && (at === -1 || found < at)) at = found;
  }
  if (text.length <= length) return text;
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
 * Splits text into plain parts and <mark> parts for the matched terms.
 * @param {string} text
 * @param {string[]} terms
 * @returns {(string | HTMLElement)[]}
 */
function highlight(text, terms) {
  const words = terms.filter(Boolean).map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (words.length === 0) return [text];
  const pattern = new RegExp(`(${words.join('|')})`, 'gi');
  return text.split(pattern).map((part, i) => {
    if (i % 2 === 0) return part;
    const mark = document.createElement('mark');
    mark.textContent = part;
    return mark;
  });
}
