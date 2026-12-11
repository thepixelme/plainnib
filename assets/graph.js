// @ts-check
// plainnib graph of the pages. Each `<GraphView>` is drawn when the site is built, as SVG, so it
// shows without this script: a dot for each page, linking to it, and a line between two pages when
// one links to the other. This script, loaded only on pages with a graph, lets the reader drag to
// move the drawing, zoom with the wheel or two fingers, and lights up a page and its neighbours
// when the pointer is on its dot or the dot has the keyboard's focus. It shows that page's title
// and description in a box over the drawing's corner, for the keyboard too, which a tip isn't.
// The lines don't say which pages they join, so each page's neighbours are read from the list of
// pages and their links under the drawing, and the lines lit up are drawn over the others.
//
// Labels keep their size as the drawing zooms, and a label that would cover another page's dot, or
// the label of a page with more links, is hidden until its page is lit up, so a zoomed-out graph
// isn't a blur of words.
// The build chooses the same way for the drawing at its whole size (see src/graph/view.ts).

/** How far the drawing zooms out and in, from its whole size. */
const FARTHEST = 1;
const NEAREST = 12;
/** How far a pointer moves, in pixels, before a press becomes a drag rather than a click. */
const DRAG = 4;
/** The width the drawing is made for; how wide a label's letter is, about, and how high its line is, for its size. As in src/graph/view.ts. */
const WIDTH = 720;
const LETTER_WIDTH = 0.56;
const LINE_HEIGHT = 1.3;

for (const graph of document.querySelectorAll('.graph[data-graph]')) {
  if (graph instanceof HTMLElement) setUp(graph);
}

/** @param {HTMLElement} graph */
function setUp(graph) {
  const svg = graph.querySelector('svg.graph-drawing');
  const view = svg?.querySelector('.graph-view');
  if (!(svg instanceof SVGSVGElement) || !(view instanceof SVGGElement)) return;
  const dots = /** @type {SVGAElement[]} */ ([...svg.querySelectorAll('.graph-dots > a')]);
  const place = new Map(dots.map((dot, i) => [dot, i]));
  /** Each dot's place, by the address it links to. */
  const placeOf = new Map(dots.map((dot, i) => [dot.getAttribute('href'), i]));
  /** Each dot's neighbours: the pages it links to and those that link to it, as the list has them. @type {Set<number>[]} */
  const neighbours = dots.map(() => new Set());
  for (const item of graph.querySelectorAll('.graph-list > ul > li')) {
    const a = placeOf.get(item.querySelector(':scope > a')?.getAttribute('href') ?? null);
    for (const link of item.querySelectorAll(':scope > ul > li > a')) {
      const b = placeOf.get(link.getAttribute('href'));
      if (a === undefined || b === undefined || a === b) continue;
      neighbours[a]?.add(b);
      neighbours[b]?.add(a);
    }
  }
  /** Each dot's middle, where its lines end. */
  const middles = dots.map((dot) => {
    const circle = dot.querySelector('circle');
    return circle ? `${circle.cx.baseVal.value} ${circle.cy.baseVal.value}` : '0 0';
  });
  /** The lines of the page lit up, drawn over the rest. */
  const litLines = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  litLines.classList.add('is-lit');
  svg.querySelector('.graph-lines')?.append(litLines);
  // Labels are placed the page showing the graph's first, then those of the most linked pages.
  const here = (/** @type {number} */ i) => dots[i]?.getAttribute('aria-current') === 'page';
  const ranked = dots.map((_, i) => i).sort((a, b) => Number(here(b)) - Number(here(a)) || (neighbours[b]?.size ?? 0) - (neighbours[a]?.size ?? 0) || a - b);
  const labels = ranked.flatMap((i) => {
    const dot = dots[i];
    const text = dot?.querySelector('text');
    const circle = dot?.querySelector('circle');
    return dot && text && circle ? [{ dot, letters: [...(text.textContent ?? '')].length, x: circle.cx.baseVal.value, y: circle.cy.baseVal.value, r: circle.r.baseVal.value }] : [];
  });
  /** The size of a label's letters, in the drawing's units, when it is whole. */
  const labelSize = Number.parseFloat(svg.style.getPropertyValue('--graph-label')) || 11;
  /** Every dot, as a box `[left, top, right, bottom]` in the drawing's units, which no label may cover. */
  const circles = dots.flatMap((dot) => {
    const circle = dot.querySelector('circle');
    if (!circle) return [];
    const [x, y, r] = [circle.cx.baseVal.value, circle.cy.baseVal.value, circle.r.baseVal.value];
    return [{ dot, box: [x - r, y - r, x + r, y + r] }];
  });
  const box = svg.viewBox.baseVal;
  /** How much smaller labels were drawn, in the drawing's units, when they were last chosen. */
  let chosenFor = 0;
  const info = document.createElement('p');
  info.className = 'graph-info';
  info.setAttribute('aria-hidden', 'true');
  info.hidden = true;
  svg.after(info);

  let zoom = 1;
  let panX = 0;
  let panY = 0;

  /** Where a point on the screen is in the drawing's own units, before panning and zooming. */
  const pointAt = (/** @type {number} */ clientX, /** @type {number} */ clientY) => {
    const matrix = svg.getScreenCTM();
    if (!matrix) return { x: 0, y: 0 };
    const point = new DOMPoint(clientX, clientY).matrixTransform(matrix.inverse());
    return { x: point.x, y: point.y };
  };

  /** Draws the drawing at the zoom and place chosen, kept so that its middle stays on the drawing. */
  const show = () => {
    const midX = box.x + box.width / 2;
    const midY = box.y + box.height / 2;
    panX = Math.min(Math.max(panX, midX - zoom * (box.x + box.width)), midX - zoom * box.x);
    panY = Math.min(Math.max(panY, midY - zoom * (box.y + box.height)), midY - zoom * box.y);
    view.setAttribute('transform', `translate(${panX} ${panY}) scale(${zoom})`);
    // How much bigger the drawing is than it was made to be: labels are drawn that much smaller, so they keep their size.
    const width = svg.clientWidth || WIDTH;
    const height = svg.clientHeight || box.height;
    const scale = Math.min(width / box.width, height / box.height) * (box.width / WIDTH);
    svg.style.setProperty('--graph-zoom', String(zoom * scale));
    if (zoom * scale !== chosenFor) choose(zoom * scale);
  };

  /**
   * Hides each label that would cover another dot or a label placed before it, with labels drawn
   * `smaller` times their size in the drawing's units, so they keep their size on the screen, while
   * dots grow with the zoom. Moving the drawing changes none.
   */
  const choose = (/** @type {number} */ smaller) => {
    chosenFor = smaller;
    const size = labelSize / smaller;
    /** @type {number[][]} */
    const shown = [];
    for (const { dot, letters, x, y, r } of labels) {
      const half = letters * size * LETTER_WIDTH * 0.5;
      const label = [x - half, y + r, x + half, y + r + size * LINE_HEIGHT];
      // The page showing the graph always keeps its label.
      const covers = dot.getAttribute('aria-current') !== 'page' && (shown.some((other) => overlap(label, other)) || circles.some((other) => other.dot !== dot && overlap(label, other.box)));
      dot.classList.toggle('graph-quiet', covers);
      if (!covers) shown.push(label);
    }
  };

  /** Zooms by `factor` about a point in the drawing's units. Says whether the zoom changed. */
  const zoomBy = (/** @type {number} */ factor, /** @type {{ x: number, y: number }} */ about) => {
    const next = Math.min(Math.max(zoom * factor, FARTHEST), NEAREST);
    if (next === zoom) return false;
    panX = about.x - ((about.x - panX) * next) / zoom;
    panY = about.y - ((about.y - panY) * next) / zoom;
    zoom = next;
    show();
    return true;
  };

  // The wheel zooms. At the farthest or nearest zoom, it scrolls the page as usual.
  svg.addEventListener(
    'wheel',
    (event) => {
      const lines = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? 400 : 1;
      if (zoomBy(Math.exp(-event.deltaY * lines * 0.002), pointAt(event.clientX, event.clientY))) event.preventDefault();
    },
    { passive: false },
  );

  // One pointer drags the drawing; two pinch it. A press that doesn't move is a click on a dot.
  /** @type {Map<number, { x: number, y: number }>} */
  const pointers = new Map();
  let start = { x: 0, y: 0 };
  let dragging = false;
  let dragged = false;
  svg.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    start = { x: event.clientX, y: event.clientY };
    dragged = false;
    if (pointers.size > 1) begin(event.pointerId);
  });
  /** Takes the pointer for the drag, so it keeps moving the drawing outside it, and dims nothing while it moves. */
  const begin = (/** @type {number} */ id) => {
    if (!dragging) {
      dragging = true;
      dragged = true;
      unlight();
      graph.classList.add('graph-moving');
    }
    if (!svg.hasPointerCapture(id)) svg.setPointerCapture(id);
  };
  svg.addEventListener('pointermove', (event) => {
    const before = pointers.get(event.pointerId);
    if (!before) return;
    const now = { x: event.clientX, y: event.clientY };
    if (!dragging && Math.hypot(now.x - start.x, now.y - start.y) < DRAG) return;
    begin(event.pointerId);
    if (pointers.size === 1) {
      const from = pointAt(before.x, before.y);
      const to = pointAt(now.x, now.y);
      panX += to.x - from.x;
      panY += to.y - from.y;
      show();
    } else {
      // Two fingers: the drawing zooms by how much farther apart they are, about the point between them.
      const other = [...pointers.entries()].find(([id]) => id !== event.pointerId)?.[1];
      if (other) {
        const apart = Math.hypot(before.x - other.x, before.y - other.y);
        const nowApart = Math.hypot(now.x - other.x, now.y - other.y);
        if (apart > 0) zoomBy(nowApart / apart, pointAt((now.x + other.x) / 2, (now.y + other.y) / 2));
      }
    }
    pointers.set(event.pointerId, now);
  });
  const end = (/** @type {PointerEvent} */ event) => {
    pointers.delete(event.pointerId);
    if (pointers.size === 0) {
      dragging = false;
      graph.classList.remove('graph-moving');
    }
  };
  svg.addEventListener('pointerup', end);
  svg.addEventListener('pointercancel', end);
  // A drag that ends on a dot doesn't open its page.
  svg.addEventListener(
    'click',
    (event) => {
      if (!dragged) return;
      dragged = false;
      event.preventDefault();
      event.stopPropagation();
    },
    true,
  );
  svg.addEventListener('dragstart', (event) => event.preventDefault());
  // A double click on the drawing, away from the dots, shows it whole again.
  svg.addEventListener('dblclick', (event) => {
    if (event.target instanceof Element && event.target.closest('.graph-dots > a')) return;
    zoom = 1;
    panX = 0;
    panY = 0;
    show();
  });

  /** @type {Element[]} */
  let lit = [];
  /** Lights up a dot, its neighbours and the lines between them, and shows its title and description. */
  const light = (/** @type {number} */ i) => {
    unlight();
    const dot = dots[i];
    if (!dot || dragging) return;
    const around = [...(neighbours[i] ?? [])];
    lit = [dot, ...around.flatMap((j) => (dots[j] ? [dots[j]] : []))];
    for (const element of lit) element.classList.add('is-lit');
    if (around.length > 0) litLines.setAttribute('d', around.map((j) => `M${middles[i]}L${middles[j]}`).join(''));
    graph.classList.add('graph-lit');
    const [title = '', ...rest] = (dot.querySelector('title')?.textContent ?? '').split('\n');
    const name = document.createElement('strong');
    name.textContent = title;
    info.replaceChildren(name, ...(rest.length > 0 ? [document.createTextNode(` ${rest.join(' ')}`)] : []));
    info.hidden = false;
  };
  const unlight = () => {
    for (const element of lit) element.classList.remove('is-lit');
    lit = [];
    litLines.removeAttribute('d');
    graph.classList.remove('graph-lit');
    info.hidden = true;
  };
  /** The place of the dot an event is on, if it is on one. */
  const dotOf = (/** @type {EventTarget | null} */ target) => {
    const dot = target instanceof Element ? target.closest('.graph-dots > a') : null;
    return dot instanceof SVGAElement ? place.get(dot) : undefined;
  };
  svg.addEventListener('pointerover', (event) => {
    const i = dotOf(event.target);
    if (i !== undefined && !dragging) light(i);
  });
  svg.addEventListener('pointerout', (event) => {
    if (dotOf(event.target) !== undefined && dotOf(event.relatedTarget) === undefined && !svg.contains(document.activeElement)) unlight();
  });
  svg.addEventListener('focusin', (event) => {
    const i = dotOf(event.target);
    if (i === undefined) return;
    light(i);
    // A dot reached by the keyboard is brought into view.
    const circle = dots[i]?.querySelector('circle');
    if (!circle) return;
    const x = panX + zoom * circle.cx.baseVal.value;
    const y = panY + zoom * circle.cy.baseVal.value;
    if (x < box.x || x > box.x + box.width || y < box.y || y > box.y + box.height) {
      panX += box.x + box.width / 2 - x;
      panY += box.y + box.height / 2 - y;
      show();
    }
  });
  svg.addEventListener('focusout', (event) => {
    if (dotOf(event.relatedTarget) === undefined) unlight();
  });

  show();
  new ResizeObserver(show).observe(svg);
}

/** Whether two boxes, each `[left, top, right, bottom]`, overlap. */
function overlap(/** @type {number[]} */ a, /** @type {number[]} */ b) {
  return (a[0] ?? 0) < (b[2] ?? 0) && (b[0] ?? 0) < (a[2] ?? 0) && (a[1] ?? 0) < (b[3] ?? 0) && (b[1] ?? 0) < (a[3] ?? 0);
}
