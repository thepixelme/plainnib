import { toMarkdown } from 'mdast-util-to-markdown';
import type { MdNode } from '../markdown/nodes.ts';
import { icons } from '../theme/icons.ts';
import { ENGLISH, type Text } from '../theme/text.ts';
import { esc } from '../util.ts';
import { layoutGraph } from './layout.ts';

/*
 * `<GraphView />`: a graph of the pages, drawn at build time as SVG, with a dot for each page and a
 * line between two pages when one links to the other. It shows without JavaScript and prints;
 * assets/graph.js adds panning, zooming and lighting up a page's neighbours. Under the drawing, a
 * closed "Pages and their links" lists the same, for screen readers and the Markdown copy.
 */

/** Where the build serves the graph's script and stylesheet, which only pages with a graph load. */
export const GRAPH_SCRIPT = '_plainnib/graph.js';
export const GRAPH_CSS = '_plainnib/graph.css';

/** A graph of more pages than this isn't drawn: the page shows a note, and the build warns. */
export const MOST_PAGES = 2000;
/** A graph of more pages than this labels only this many, those with the most links. */
const MOST_LABELS = 300;
/** The drawing's height in pixels, unless `height` says otherwise. */
const GRAPH_HEIGHT = 400;
/** The heights `height` may set, in pixels. */
export const LOWEST = 160;
export const HIGHEST = 1600;

/** A page as a graph draws it. The build makes these from the pages in one language (and, later, version). */
export interface GraphPage {
  /** The page's address in the site, such as `guides/setup`, which names it in `links`. */
  path: string;
  title: string;
  description: string;
  /** Where its dot and its entry in the list link. */
  href: string;
  /** Where its entry in the Markdown copy's list links. */
  markdownHref: string;
  /** The addresses of the pages it links to. Those outside the graph are left out. */
  links: Iterable<string>;
}

/** A `<GraphView>` in a page, as the renderer leaves it: a marker in its place, and what its tag says. */
export interface GraphRequest {
  /** What stands in the page's HTML and Markdown copy for the graph, until the build puts it in. */
  marker: string;
  /** A top-level section's folder name, to draw only its pages. */
  section?: string;
  height?: number;
  /** Where the tag is written, as `file:line`, for messages. */
  at: string;
}

/** A graph laid out, ready to draw on any page that shows it. */
export interface Graph {
  pages: GraphPage[];
  /** The lines, each as two places in `pages`, the lower first. */
  lines: [number, number][];
  /** For each page, the places in `pages` of the pages it links to, in the order it first links to them. */
  links: number[][];
  /** Where each dot is, rounded to tenths. */
  x: number[];
  y: number[];
  /** How many lines each dot has. */
  degree: number[];
  /** Whether each page's dot has its title written under it. */
  labelled: boolean[];
}

/** The width the drawing is made for, about the width of a page's text, in pixels. */
const WIDTH = 720;
/** How big a label's letters are, in pixels, when the drawing is that wide. */
const LABEL_SIZE = 11;
/** The most letters a label shows; the whole title is in the dot's tip. */
const LABEL_LETTERS = 24;
/** How wide a label's letter is, about, and how high its line is, for its size. assets/graph.js uses the same. */
const LETTER_WIDTH = 0.56;
const LINE_HEIGHT = 1.3;
/** The most pixels one unit of the layout is drawn as, so a graph of a few pages isn't spread over the whole width. */
const MOST_SCALE = 2;
/** How far assets/graph.js zooms in, from the drawing's whole size. As there. */
const NEAREST = 12;

/** Lays out a graph of `pages`, with a line between two pages when either links to the other. */
export function graphOf(pages: GraphPage[]): Graph {
  const place = new Map(pages.map((page, i) => [page.path, i]));
  const links = pages.map((page, i) => {
    const to = new Set<number>();
    for (const path of page.links) {
      const j = place.get(path);
      if (j !== undefined && j !== i) to.add(j);
    }
    return [...to];
  });
  const seen = new Set<number>();
  const lines: [number, number][] = [];
  const degree = pages.map(() => 0);
  links.forEach((to, i) => {
    for (const j of to) {
      const [a, b] = i < j ? [i, j] : [j, i];
      const key = a * pages.length + b;
      if (seen.has(key)) continue;
      seen.add(key);
      lines.push([a, b]);
      degree[a] = (degree[a] ?? 0) + 1;
      degree[b] = (degree[b] ?? 0) + 1;
    }
  });
  const laid = layoutGraph(pages.map((page) => page.path), lines);
  const x = [...laid.x].map(tenth);
  const y = [...laid.y].map(tenth);
  // In a large graph only the most linked pages are labelled, the first of equals first.
  let labelled = pages.map(() => true);
  if (pages.length > MOST_LABELS) {
    const busiest = pages.map((_, i) => i).sort((a, b) => (degree[b] ?? 0) - (degree[a] ?? 0) || a - b).slice(0, MOST_LABELS);
    const chosen = new Set(busiest);
    labelled = pages.map((_, i) => chosen.has(i));
  }
  return { pages, lines, links, x, y, degree, labelled };
}

const tenth = (value: number) => Math.round(value * 10) / 10;

/** A title as a label: cut short, with an ellipsis, when it is long. */
function label(title: string): string {
  const letters = [...title];
  return letters.length > LABEL_LETTERS ? `${letters.slice(0, LABEL_LETTERS - 1).join('').trimEnd()}…` : title;
}

/**
 * The part of the layout a drawing `height` pixels high shows, as `[x, y, width, height]`: the
 * dots, and their labels, given how many of the layout's units make a pixel, with room around them,
 * as wide as the drawing is made for, for its height.
 */
function frame(graph: Graph, height: number, unit: number, radius: number[], labelled: (i: number) => boolean): [number, number, number, number] {
  let left = Infinity;
  let right = -Infinity;
  let top = Infinity;
  let bottom = -Infinity;
  graph.pages.forEach((page, i) => {
    const r = radius[i] as number;
    // A label sits under its dot, centred; its width is guessed from its letters.
    const half = labelled(i) ? Math.max(r, [...label(page.title)].length * LABEL_SIZE * unit * LETTER_WIDTH * 0.5) : r;
    const below = labelled(i) ? r + LABEL_SIZE * unit * LINE_HEIGHT : r;
    left = Math.min(left, (graph.x[i] as number) - half);
    right = Math.max(right, (graph.x[i] as number) + half);
    top = Math.min(top, (graph.y[i] as number) - r);
    bottom = Math.max(bottom, (graph.y[i] as number) + below);
  });
  if (left > right) [left, right, top, bottom] = [0, 0, 0, 0];
  const margin = 16 * unit;
  let wide = right - left + margin * 2;
  let high = bottom - top + margin * 2;
  const shape = WIDTH / height;
  if (wide / high < shape) wide = high * shape;
  else high = wide / shape;
  if (wide < WIDTH / MOST_SCALE) {
    high *= WIDTH / MOST_SCALE / wide;
    wide = WIDTH / MOST_SCALE;
  }
  return [Math.round((left + right - wide) / 2), Math.round((top + bottom - high) / 2), Math.round(wide), Math.round(high)];
}

/**
 * The graph as HTML: a link past the drawing, the drawing, then the closed list. The page showing
 * it, `here`, is marked, and labelled even in a large graph. Dots and labels are sized in pixels of
 * the drawing at the width it is made for, whatever the size of the layout, and dots are smaller
 * when many share it. `number` says which of the page's graphs it is, from 1, so each has an id of
 * its own.
 *
 * A graph of 2,000 pages can have tens of thousands of lines, so the drawing is written small: each
 * line is a short path that says nothing of the pages it joins, the dots' links have no class, and
 * places are written no finer than the drawing needs. assets/graph.js finds each page's neighbours
 * in the list. The lines aren't one path, as the see-through lines of one path don't darken where
 * they cross, and so look fainter than separate lines.
 */
export function graphHtml(laid: Graph, options: { here?: string; height?: number; text?: Text; number?: number } = {}): string {
  const t = options.text ?? ENGLISH;
  const height = options.height ?? GRAPH_HEIGHT;
  const wide = { ...laid, x: widened(laid, WIDTH / height) };
  const { pages } = wide;
  const here = pages.findIndex((page) => page.path === options.here);
  const labelled = (i: number) => wide.labelled[i] === true || i === here;
  // More links, a bigger dot, in pixels; and the more dots share the drawing, the smaller they all are.
  const room = Math.sqrt((WIDTH * height) / Math.max(pages.length, 1));
  const shrink = Math.min(1, Math.max(room / 80, 0.25));
  const size = wide.degree.map((count) => Math.min(5 + 1.8 * Math.sqrt(count), 16) * shrink);
  // How many of the layout's units make a pixel: first for the dots alone, then with their labels.
  let unit = frame(wide, height, 0, size.map(() => 0), () => false)[2] / WIDTH;
  unit = frame(wide, height, unit, size.map((px) => px * unit), labelled)[2] / WIDTH;
  // Places are written to tenths of the layout's units, or to whole units where half of one is at
  // most a pixel at the nearest zoom. Rounding moves a dot with its lines and its label, so they
  // still meet, by less than can be seen.
  const round = unit >= NEAREST / 2 ? Math.round : tenth;
  const graph = { ...wide, x: wide.x.map(round), y: wide.y.map(round) };
  const { x, y } = graph;
  const radius = size.map((px) => round(px * unit));
  const viewBox = frame(graph, height, unit, radius, labelled);
  const quiet = crowded(graph, here, LABEL_SIZE * unit, radius, labelled);
  // Each line as a move to one end and a step to the other, with no space before a minus sign.
  const pair = (a: number, b: number) => `${a}${b < 0 ? '' : ' '}${b}`;
  const lines = graph.lines
    .map(([a, b]) => `<path d="M${pair(x[a] as number, y[a] as number)}l${pair(round((x[b] as number) - (x[a] as number)), round((y[b] as number) - (y[a] as number)))}"/>`)
    .join('');
  const dots = pages.map((page, i) => {
    const tip = page.description ? `${page.title}\n${page.description}` : page.title;
    const words = labelled(i) ? `<text x="${x[i]}" y="${round((y[i] as number) + (radius[i] as number))}" dy="1.1em">${esc(label(page.title))}</text>` : '';
    return (
      `<a${quiet.has(i) ? ' class="graph-quiet"' : ''} href="${esc(page.href)}" aria-label="${esc(page.title)}"${i === here ? ' aria-current="page"' : ''}>` +
      `<title>${esc(tip)}</title><circle cx="${x[i]}" cy="${y[i]}" r="${radius[i]}"/>${words}</a>`
    );
  });
  const list = `plainnib-graph-${options.number ?? 1}`;
  return [
    '<div class="graph" data-graph>',
    // A graph of many pages is as many stops for the keyboard: this link goes past them, to the list.
    `<a class="graph-skip" href="#${list}">${esc(t['graph.skip'])}</a>`,
    `<svg class="graph-drawing" viewBox="${viewBox.join(' ')}" width="100%" height="${height}" role="group" aria-label="${esc(t['graph.label'])}" style="--graph-label:${tenth(LABEL_SIZE * unit)}px">`,
    '<g class="graph-view">',
    `<g class="graph-lines" aria-hidden="true">${lines}</g>`,
    `<g class="graph-dots">${dots.join('')}</g>`,
    '</g></svg>',
    listHtml(graph, t, list),
    '</div>',
  ].join('');
}

/**
 * The labels that would cover another page's dot, or the label of a page with more links or of the
 * page showing the graph, which always has its label, when the drawing is as wide as it is made
 * for: they are hidden until their page is lit up. assets/graph.js chooses again, the same way, as
 * the drawing zooms. `size` is the labels' size in the layout's units.
 */
function crowded(graph: Graph, here: number, size: number, radius: number[], labelled: (i: number) => boolean): Set<number> {
  const { x, y } = graph;
  const order = graph.pages.map((_, i) => i).filter(labelled);
  order.sort((a, b) => Number(b === here) - Number(a === here) || (graph.degree[b] ?? 0) - (graph.degree[a] ?? 0) || a - b);
  const dots = graph.pages.map((_, i) => {
    const r = radius[i] as number;
    return [(x[i] as number) - r, (y[i] as number) - r, (x[i] as number) + r, (y[i] as number) + r];
  });
  const shown: number[][] = [];
  const quiet = new Set<number>();
  for (const i of order) {
    // A label sits under its dot, centred, about half as wide as high for each letter.
    const half = [...label(graph.pages[i]?.title ?? '')].length * size * LETTER_WIDTH * 0.5;
    const top = (y[i] as number) + (radius[i] as number);
    const box = [(x[i] as number) - half, top, (x[i] as number) + half, top + size * LINE_HEIGHT];
    // The page showing the graph always keeps its label.
    if (i !== here && (shown.some((other) => overlap(box, other)) || dots.some((dot, j) => j !== i && overlap(box, dot)))) quiet.add(i);
    else shown.push(box);
  }
  return quiet;
}

/** Whether two boxes, each `[left, top, right, bottom]`, overlap. */
const overlap = (a: number[], b: number[]) => (a[0] as number) < (b[2] as number) && (b[0] as number) < (a[2] as number) && (a[1] as number) < (b[3] as number) && (b[1] as number) < (a[3] as number);

/**
 * Where the dots go across: a layout narrower than the drawing's `shape`, its width for its height,
 * spread out sideways, up to half as wide again, to fill more of it.
 */
function widened(graph: Graph, shape: number): number[] {
  if (graph.x.length < 2) return graph.x;
  const [left, right] = [Math.min(...graph.x), Math.max(...graph.x)];
  const [top, bottom] = [Math.min(...graph.y), Math.max(...graph.y)];
  const stretch = Math.min(1.5, Math.max(1, (shape * (bottom - top)) / Math.max(right - left, 1)));
  const middle = (left + right) / 2;
  return graph.x.map((at) => tenth(middle + (at - middle) * stretch));
}

/** "Pages and their links": each page, with a list of the pages it links to. Closed until opened. */
function listHtml(graph: Graph, t: Text, id: string): string {
  const link = (page: GraphPage) => `<a href="${esc(page.href)}">${esc(page.title)}</a>`;
  const items = graph.pages.map((page, i) => {
    const to = graph.links[i] ?? [];
    const under = to.length > 0 ? `<ul>${to.map((j) => `<li>${link(graph.pages[j] as GraphPage)}</li>`).join('')}</ul>` : '';
    return `<li>${link(page)}${under}</li>`;
  });
  return `<details class="graph-list" id="${id}"><summary>${esc(t['graph.list'])}</summary><ul>${items.join('')}</ul></details>`;
}

/** Text on one line, as a node: titles are written as text, with any markup in them escaped. */
const words = (value: string): MdNode => ({ type: 'text', value: value.replace(/\s+/g, ' ').trim() });

/** Writes Markdown as the page's copy writes it. */
const writeMarkdown = (node: MdNode): string => toMarkdown(node as never, { bullet: '-', listItemIndent: 'one' }).trim();

/** The graph in the Markdown copy: the list of pages and their links, under its label in bold. */
export function graphMarkdown(graph: Graph, text: Text = ENGLISH): string {
  const link = (page: GraphPage): MdNode => ({ type: 'paragraph', children: [{ type: 'link', url: page.markdownHref, children: [words(page.title)] }] });
  const list = (children: MdNode[]): MdNode => ({ type: 'list', ordered: false, spread: false, children });
  const items = graph.pages.map((page, i): MdNode => {
    const to = (graph.links[i] ?? []).map((j): MdNode => ({ type: 'listItem', spread: false, children: [link(graph.pages[j] as GraphPage)] }));
    return { type: 'listItem', spread: false, children: [link(page), ...(to.length > 0 ? [list(to)] : [])] };
  });
  const heading: MdNode = { type: 'paragraph', children: [{ type: 'strong', children: [words(text['graph.list'])] }] };
  return writeMarkdown({ type: 'root', children: items.length > 0 ? [heading, list(items)] : [heading] });
}

/** In place of a graph of too many pages: a note, styled as a callout. */
export function tooLargeHtml(text: Text = ENGLISH): string {
  return `<div class="callout callout-info graph-too-large" role="note"><span class="callout-icon">${icons.info}</span><div class="callout-content"><p>${esc(text['graph.tooLarge'])}</p></div></div>`;
}

/** The same note in the Markdown copy, as a quote. */
export function tooLargeMarkdown(text: Text = ENGLISH): string {
  return writeMarkdown({ type: 'blockquote', children: [{ type: 'paragraph', children: [words(text['graph.tooLarge'])] }] });
}
