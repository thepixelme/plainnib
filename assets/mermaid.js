// @ts-check
// plainnib diagrams. Draws each Mermaid diagram on the page with Mermaid, in the reader's
// browser, in the site's light or dark theme, and draws them again when the reader switches between
// the two. It loads only on pages with a diagram; Mermaid's entry file, copied into the site beside
// this script, loads the parts each kind of diagram needs by itself.
//
// Each diagram is written into the page as its code, which shows until the diagram is drawn, and
// shows again, with a note, when Mermaid can't draw it. Without JavaScript the code is all there
// is. Mermaid runs at its strict security level: scripts and event handlers are taken out of a
// diagram's labels, though harmless HTML such as <b> may stay, and a `click` line can't call a
// function, though it may still link to an address.

/**
 * The parts of Mermaid used.
 * @typedef {object} Mermaid
 * @property {(config: Record<string, unknown>) => void} initialize
 * @property {(id: string, text: string) => Promise<{ svg: string }>} render
 * @property {{ defaultConfig?: Record<string, unknown> }} [mermaidAPI]
 */

const root = document.documentElement;
const systemDark = matchMedia('(prefers-color-scheme: dark)');
const diagrams = /** @type {HTMLElement[]} */ ([...document.querySelectorAll('.diagram[data-mermaid]')]);
/** Each diagram's source, as its code block shows it. @type {Map<HTMLElement, string>} */
const sources = new Map(diagrams.map((diagram) => [diagram, diagram.querySelector(':scope > .code-block pre code')?.textContent ?? '']));
/** The Mermaid theme the diagrams were last drawn in. */
let drawnIn = '';
/** Gives each drawing its own id, which Mermaid needs. */
let count = 0;
/** @type {Promise<Mermaid | undefined> | undefined} */
let loading;
/** Drawings wait their turn: Mermaid keeps its settings in one place, so two can't run at once. */
let queue = Promise.resolve();

if (diagrams.length > 0) {
  drawAll();
  // The theme switch sets `data-theme`; without it, the page follows the system.
  new MutationObserver(drawAll).observe(root, { attributes: true, attributeFilter: ['data-theme'] });
  systemDark.addEventListener('change', drawAll);
}

/** Draws every diagram in the theme the page shows, unless they are drawn in it already. */
function drawAll() {
  queue = queue.then(async () => {
    const chosen = root.dataset.theme;
    const theme = chosen === 'dark' || (chosen !== 'light' && systemDark.matches) ? 'dark' : 'default';
    if (theme === drawnIn) return;
    drawnIn = theme;
    const mermaid = await load();
    for (const diagram of diagrams) await draw(mermaid, diagram, theme);
  });
}

/** Loads Mermaid once, or gives nothing when it can't be loaded. */
function load() {
  loading ??= import(new URL('mermaid/mermaid.esm.min.mjs', import.meta.url).href).then(
    (module) => /** @type {Mermaid} */ (module.default),
    (error) => {
      console.warn('plainnib: Mermaid could not be loaded, so diagrams show their source.', error);
      return undefined;
    },
  );
  return loading;
}

/**
 * Mermaid's default layouts, for every diagram and for each kind that has its own, with the ELK
 * layout, which the site leaves out, swapped for dagre, the one Mermaid falls back to. Mermaid 12
 * makes ELK its default, for flowcharts, class and state diagrams among others. Each kind's own
 * default is given again, or the site-wide one would take its place.
 * @param {Mermaid} mermaid
 * @returns {Record<string, unknown>}
 */
function layoutsWithoutElk(mermaid) {
  const defaults = mermaid.mermaidAPI?.defaultConfig ?? {};
  /** @param {unknown} layout */
  const kept = (layout) => (typeof layout !== 'string' || /^elk\b/.test(layout) ? 'dagre' : layout);
  /** @type {Record<string, unknown>} */
  const layouts = { layout: kept(defaults.layout) };
  for (const [kind, settings] of Object.entries(defaults)) {
    if (typeof settings === 'object' && settings !== null && 'layout' in settings) layouts[kind] = { layout: kept(settings.layout) };
  }
  return layouts;
}

/**
 * Draws one diagram in place of its code, or shows the code with a note when it can't.
 * @param {Mermaid | undefined} mermaid
 * @param {HTMLElement} diagram
 * @param {string} theme
 */
async function draw(mermaid, diagram, theme) {
  const code = /** @type {HTMLElement | null} */ (diagram.querySelector(':scope > .code-block'));
  let drawing = diagram.querySelector(':scope > .diagram-drawing');
  let svg;
  try {
    if (!mermaid) throw new Error('Mermaid is not loaded.');
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      // An error throws, instead of drawing Mermaid's own error picture.
      suppressErrorRendering: true,
      theme,
      fontFamily: getComputedStyle(diagram).fontFamily,
      ...layoutsWithoutElk(mermaid),
      // A diagram asking for the ELK layout, which the site leaves out, gets the site's: its
      // frontmatter and `%%{init}%%` lines can't set a layout.
      ...(diagram.hasAttribute('data-default-layout') ? { secure: ['layout'] } : {}),
    });
    ({ svg } = await mermaid.render(`plainnib-diagram-${++count}`, sources.get(diagram) ?? ''));
  } catch (error) {
    if (mermaid) console.warn(`plainnib: Mermaid couldn't draw diagram ${diagrams.indexOf(diagram) + 1} on this page, so its source is shown.`, error);
    drawing?.remove();
    if (code) code.hidden = false;
    if (!diagram.querySelector(':scope > .diagram-note')) {
      const note = document.createElement('p');
      note.className = 'diagram-note';
      note.textContent = diagram.dataset.note ?? '';
      diagram.prepend(note);
    }
    return;
  }
  if (!drawing) {
    drawing = document.createElement('div');
    drawing.className = 'diagram-drawing';
    diagram.append(drawing);
  }
  // Mermaid's picture, cleaned by Mermaid at the strict level: no scripts or event handlers.
  drawing.innerHTML = svg;
  // A title written on the code block stays above the diagram.
  const title = code?.querySelector('.code-title')?.textContent;
  if (title) {
    const caption = document.createElement('p');
    caption.className = 'diagram-title';
    caption.textContent = title;
    drawing.prepend(caption);
  }
  if (code) code.hidden = true;
  diagram.querySelector(':scope > .diagram-note')?.remove();
}
