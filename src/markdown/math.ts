import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import { unified } from 'unified';
import { findExtra, TEMML } from '../extras.ts';
import { MATH_MEMORY_MB, MAX_MATH_EXPANSIONS, MAX_MATH_HTML, MAX_MATH_TEX, MAX_PAGE_MATH_HTML } from '../limits.ts';
import { ASSETS_DIR, esc, licenceComment, readLicence } from '../util.ts';
import { mathSyntax } from './math-syntax.ts';
import type { Drawing, Formula, FromMathThread, MathSetup } from './math-worker.ts';
import { inlineCode, walk, type MdNode } from './nodes.ts';

export type { Formula } from './math-worker.ts';

/*
 * Math drawn at build time as MathML by Temml, which every current browser draws without scripts.
 * The syntax is read in `src/markdown/math-syntax.ts`; here each formula becomes MathML, and one
 * that can't be drawn is shown as code, with a warning.
 *
 * Temml runs in a thread of its own, `src/markdown/math-worker.ts`, whose memory is limited: a few
 * lines of TeX whose macros copy themselves can grow to gigabytes, and only the thread stops.
 * What is drawn is limited too, for each formula and for each page (see `src/limits.ts`).
 */

/** What became of a formula: its MathML, or why it is shown as code, said of the formula as written. */
export type Drawn = { html: string } | { problem: (formula: string) => string };

/** Draws formulas, and the files pages with math load. */
export interface MathDrawer {
  /** Draws formulas, in the order given. */
  draw(formulas: Formula[]): Promise<Drawn[]>;
  /** The stylesheet for pages with math: Temml's, then ours. */
  css: string;
}

/** Where a page with math finds the stylesheet. */
export const MATH_CSS = '_plainnib/math/math.css';

/** The thread's script, beside this file: TypeScript when run from the source, JavaScript once built. */
const THREAD = new URL(`./math-worker.${import.meta.url.endsWith('.ts') ? 'ts' : 'js'}`, import.meta.url);
/** How long the thread waits for more formulas before it stops, in milliseconds. A build drawing math sends them more often. */
const IDLE_MS = 2000;

/**
 * Finds Temml for a site with `"math": true`, from the folder holding its settings, and loads it.
 * Without it, or with too old a version, the build stops and says how to install it.
 */
export async function loadMath(folder: string): Promise<MathDrawer> {
  const found = findExtra(TEMML, { feature: 'Math', setting: '"math": true', folder });
  const thread = new MathThread({ url: pathToFileURL(found.entry).href, maxExpand: MAX_MATH_EXPANSIONS, maxHtml: MAX_MATH_HTML });
  try {
    await thread.start();
  } catch (error) {
    const missing = (error as { missing?: string }).missing;
    if (missing) throw new Error(`temml ${found.version} in ${found.folder} has no ${missing}, which plainnib uses to draw math.`);
    throw error;
  }
  // Temml's stylesheet for the computer's own math font. Its small font file for script letters
  // (`\mathscr`) isn't copied: the font says it may not be used for commercial purposes, so a site
  // serves only files under permissive licences, and those letters are drawn in another font.
  const stylesheet = join(found.folder, 'dist', 'Temml-Local.css');
  let theirs: string;
  try {
    theirs = await readFile(stylesheet, 'utf8');
  } catch {
    throw new Error(`temml ${found.version} in ${found.folder} lacks dist/Temml-Local.css, which pages with math load. Install it again, or another version.`);
  }
  theirs = theirs.replace(/@font-face\s*\{[^}]*\}\s*/g, '');
  const ours = await readFile(join(ASSETS_DIR, 'math.css'), 'utf8');
  // Temml's licence, as MIT asks of every copy: the text of its licence file, or without one, a line that names it.
  const licence = await readLicence(found.folder);
  const credit = licence
    ? licenceComment(`Temml ${found.version}: its stylesheet Temml-Local.css, under this licence, from its file ${licence.file}:\n\n${licence.text}`)
    : `/* Temml ${found.version}, MIT licence, Copyright (c) 2020 Ron Kok: its stylesheet Temml-Local.css. */\n`;
  const css = `${credit}${theirs.trim()}\n\n${ours}`;
  return {
    css,
    async draw(formulas) {
      // A formula too long isn't sent to Temml.
      const sent = formulas.filter((formula) => formula.tex.length <= MAX_MATH_TEX);
      const drawings = sent.length ? await thread.draw(sent) : [];
      let next = 0;
      return formulas.map((formula) => {
        if (formula.tex.length > MAX_MATH_TEX) {
          return { problem: (shown) => `the formula ${shown} is ${count(formula.tex.length)} characters long, more than the ${count(MAX_MATH_TEX)} a formula can have.` };
        }
        return drawn(drawings[next++] ?? { error: 'it gave no answer' });
      });
    },
  };
}

/** What a drawing from the thread means for the page. */
function drawn(drawing: Drawing | 'memory'): Drawn {
  if (drawing === 'memory') {
    return { problem: (shown) => `the formula ${shown} needs more than ${MATH_MEMORY_MB} MB of memory to draw, the most a formula can use.` };
  }
  if ('size' in drawing) {
    return { problem: (shown) => `the formula ${shown} draws ${count(drawing.size)} characters of MathML, more than the ${count(MAX_MATH_HTML)} a formula can draw.` };
  }
  if ('deep' in drawing) return { problem: (shown) => `Temml can't draw the formula ${shown}: it is nested too deeply, or its macros grow too large.` };
  if ('error' in drawing) {
    // Temml's message ends with where it stopped, then the formula again with a line under
    // that place: only the first part is kept, as the warning names the formula itself.
    const first = (drawing.error.trim().split('\n')[0] ?? '').replace(/̲/g, '');
    const reason = (/^(.*? at (?:end of input|position \d+))(?::|$)/.exec(first)?.[1] ?? first.replace(/:\s*$/, '')).trim() || 'it gave no reason';
    return { problem: (shown) => `Temml can't read the formula ${shown}: ${reason}.` };
  }
  // `\ref` and `\eqref` become empty links, which Temml fills only with a script that runs in the browser.
  if (/<a\s[^>]*\bclass="tml-ref/.test(drawing.html)) {
    return { problem: (shown) => `the formula ${shown} uses \\ref or \\eqref, which plainnib doesn't support: Temml fills those in only with a script that pages don't load.` };
  }
  return { html: drawing.html };
}

/** A number with its thousands marked, as `10,000`. */
const count = (value: number) => value.toLocaleString('en-US');

/** MathML without its ids, for a copy of a formula shown in more than one place, such as the table of contents. */
const withoutIds = (html: string) => html.replace(/\sid="[^"]*"/g, '');

/**
 * Temml in a thread whose memory is limited. It draws one list of formulas at a time, answering
 * for each formula in turn; when it runs out of memory, the formula it was drawing is the one, and
 * a new thread draws the rest. It stops when it has had nothing to draw for a while, so it never
 * keeps the process running, and starts again when needed.
 */
class MathThread {
  readonly #setup: MathSetup;
  #running: Running | undefined;
  /** Lists of formulas wait for the one before. */
  #queue: Promise<unknown> = Promise.resolve();
  #idle: NodeJS.Timeout | undefined;

  constructor(setup: MathSetup) {
    this.#setup = setup;
  }

  /** Starts the thread, and waits until Temml is loaded in it. */
  async start(): Promise<void> {
    await (this.#running ?? this.#spawn()).ready;
    this.#rest();
  }

  draw(formulas: Formula[]): Promise<(Drawing | 'memory')[]> {
    const run = this.#queue.then(() => this.#drawNow(formulas));
    this.#queue = run.catch(() => undefined);
    return run;
  }

  async #drawNow(formulas: Formula[]): Promise<(Drawing | 'memory')[]> {
    clearTimeout(this.#idle);
    const drawings: (Drawing | 'memory')[] = [];
    try {
      while (drawings.length < formulas.length) {
        const running = this.#running ?? this.#spawn();
        await running.ready;
        running.worker.ref();
        const rest = formulas.slice(drawings.length);
        const job: Job = { expected: rest.length, drawings: [], done: () => undefined };
        const finished = await new Promise<boolean>((resolve) => {
          job.done = resolve;
          running.job = job;
          running.worker.postMessage(rest);
        });
        drawings.push(...job.drawings);
        // The thread stopped while drawing the next formula: one that needs more memory than it has.
        if (!finished) drawings.push(running.error?.code === 'ERR_WORKER_OUT_OF_MEMORY' ? 'memory' : { error: `the thread drawing it stopped: ${running.error?.message ?? 'no reason given'}` });
      }
    } finally {
      this.#rest();
    }
    return drawings;
  }

  #spawn(): Running {
    const worker = new Worker(THREAD, {
      workerData: this.#setup,
      resourceLimits: { maxOldGenerationSizeMb: MATH_MEMORY_MB, maxYoungGenerationSizeMb: 8 },
    });
    const running = { worker } as Running;
    running.ready = new Promise<void>((resolve, reject) => {
      worker.on('message', (message: FromMathThread) => {
        if ('ready' in message) resolve();
        else if ('failed' in message) {
          reject(Object.assign(new Error(message.failed), message.missing ? { missing: message.failed } : {}));
          void worker.terminate();
        } else if (running.job) {
          const job = running.job;
          job.drawings.push(message.drawn);
          if (job.drawings.length === job.expected) {
            running.job = undefined;
            job.done(true);
          }
        }
      });
      // Without a listener, an error in the thread, such as running out of memory, would stop the build.
      worker.on('error', (error: Error & { code?: string }) => {
        running.error = error;
      });
      worker.on('exit', () => {
        if (this.#running === running) this.#running = undefined;
        reject(running.error ?? new Error('The thread that draws math stopped before Temml was loaded.'));
        running.job?.done(false);
        running.job = undefined;
      });
    });
    // Stopping before it is ready is said by whoever waits for it.
    running.ready.catch(() => undefined);
    this.#running = running;
    return running;
  }

  /** Lets the process end without waiting for the thread, which stops after a while with nothing to draw. */
  #rest(): void {
    const running = this.#running;
    if (!running) return;
    running.worker.unref();
    clearTimeout(this.#idle);
    this.#idle = setTimeout(() => void running.worker.terminate(), IDLE_MS);
    this.#idle.unref();
  }
}

interface Running {
  worker: Worker;
  /** Settles once Temml is loaded in the thread, or it can't be. */
  ready: Promise<void>;
  /** The formulas the thread is drawing, if any. */
  job?: Job;
  /** Why the thread stopped, when it did. */
  error?: Error & { code?: string };
}

interface Job {
  expected: number;
  drawings: Drawing[];
  /** Called with `true` once every formula is drawn, or `false` when the thread stops first. */
  done: (finished: boolean) => void;
}

/** A formula as its warning names it: as written, between its dollar signs or in its code block, on one line. */
function written(node: MdNode, tex: string): string {
  const shown = tex.replace(/\s+/g, ' ').trim();
  const [before, after] =
    node.type === 'code' ? ['```math ', ' ```'] : node.type === 'lgInlineMath' ? ['$'.repeat(node.data?.math?.dollars || 1)] : ['$$'];
  return `${before}${shown.length > 60 ? `${shown.slice(0, 57)}…` : shown}${after ?? before}`;
}

/**
 * Draws the math in a page's tree: `lgMath` and `lgInlineMath` nodes, and `math` code blocks,
 * each becomes its MathML. One that can't be drawn is shown as code and named in a warning; a code
 * block stays where it is, among `code`, to be shown as code. Ids that `\label` gives move past
 * `ids`, the ids the page already has, as a heading's do, and join them. Returns whether the page
 * has math drawn, and the code blocks left.
 */
export async function drawMath(
  tree: MdNode,
  code: MdNode[],
  drawer: MathDrawer,
  context: { warn: (message: string) => void; placeOf: (node: MdNode) => string; ids: Set<string> },
): Promise<{ used: boolean; code: MdNode[] }> {
  interface Found {
    node: MdNode;
    /** Where the node sits, for one in the tree; a code block stays where it is. */
    siblings?: MdNode[];
    index?: number;
    formula: Formula;
  }
  const found: Found[] = [];
  const visit = (parent: MdNode) => {
    parent.children?.forEach((node, index, siblings) => {
      if (node.type === 'lgMath' || node.type === 'lgInlineMath') {
        found.push({ node, siblings, index, formula: { tex: node.value ?? '', display: node.data?.math?.display ?? false } });
      } else visit(node);
    });
  };
  visit(tree);
  // `math` code blocks. A block above that can't be drawn joins them, with its `math` facts, once named.
  for (const node of code) {
    if (node.type === 'code' && (node.data?.code?.lang ?? node.lang) === 'math' && !node.data?.math) {
      found.push({ node, formula: { tex: node.data?.code?.code ?? node.value ?? '', display: true } });
    }
  }
  const drawings = await drawer.draw(found.map((each) => each.formula));

  let used = false;
  let total = 0;
  let full = false;
  const drawnBlocks = new Set<MdNode>();
  /** A unique id for one a formula's `\label` gives. */
  const claim = (id: string) => {
    let unique = id;
    for (let n = 1; context.ids.has(unique); n++) unique = `${id}-${n}`;
    context.ids.add(unique);
    return unique;
  };
  found.forEach(({ node, siblings, index, formula }, i) => {
    const math = node.data?.math;
    if (math?.unclosed) {
      context.warn(`${context.placeOf(node)}: a line of ${'$'.repeat(math.dollars)} opens a math block that no line of ${'$'.repeat(math.dollars)} closes, so it runs to the end of what holds it.`);
    }
    let html: string | undefined;
    const drawing = drawings[i] ?? { problem: (shown: string) => `the formula ${shown} wasn't drawn.` };
    if ('problem' in drawing) {
      context.warn(`${context.placeOf(node)}: ${drawing.problem(written(node, formula.tex))} It is shown as code.`);
    } else if (full || total + drawing.html.length > MAX_PAGE_MATH_HTML) {
      if (!full) {
        context.warn(
          `${context.placeOf(node)}: the formulas on this page draw more than ${count(MAX_PAGE_MATH_HTML)} characters of MathML, the most a page can hold, so this one and those after it are shown as code.`,
        );
      }
      full = true;
    } else {
      total += drawing.html.length;
      html = drawing.html.replace(/\sid="([^"]*)"/g, (_, id: string) => ` id="${claim(id)}"`);
    }

    if (html !== undefined) {
      used = true;
      if (siblings && index !== undefined) {
        const value = formula.display && node.type !== 'lgInlineMath' ? `<div class="math-display">${html}</div>` : html;
        siblings[index] = { type: 'html', value, position: node.position, data: { math: math ?? { display: formula.display, dollars: 0 } } };
      } else {
        node.type = 'html';
        node.value = `<div class="math-display">${html}</div>`;
        drawnBlocks.add(node);
      }
    } else if (siblings && index !== undefined) {
      if (node.type === 'lgInlineMath') siblings[index] = { ...inlineCode(formula.tex), position: node.position };
      else {
        // A block shown as code joins the code blocks, marked by its `math` facts so it isn't drawn again.
        const block: MdNode = { type: 'code', lang: 'math', value: formula.tex, position: node.position };
        block.data = { code: { lang: 'math', code: formula.tex, lines: [] }, ...(math ? { math } : {}) };
        siblings[index] = block;
        code.push(block);
      }
    }
  });
  return { used, code: code.filter((node) => !drawnBlocks.has(node)) };
}

/**
 * A heading's words for the table of contents, as HTML with its math drawn, or `undefined` when
 * it has no math drawn, and its words are text. Read once `drawMath` has drawn the page.
 */
export function headingHtml(heading: MdNode): string | undefined {
  const parts: string[] = [];
  let text = '';
  let math = false;
  // As `mdText` reads a heading, with each formula drawn.
  const visit = (node: MdNode) => {
    if (node.type === 'html' && node.data?.math) {
      parts.push(esc(text), withoutIds(node.value ?? ''));
      text = '';
      math = true;
    } else if (node.type === 'text' || node.type === 'inlineCode') text += node.value ?? '';
    else if (node.type === 'image') text += node.alt ?? '';
    else if (node.type === 'break') text += ' ';
    else if (node.type !== 'html') node.children?.forEach(visit);
  };
  heading.children?.forEach(visit);
  if (!math) return undefined;
  parts.push(esc(text));
  // Spaces as `mdText` has them: each run one space, none at either end.
  return parts
    .map((part, i) => (i % 2 ? part : part.replace(/\s+/g, ' ')))
    .join('')
    .replace(/^ | $/g, '');
}

const titleReader = unified().use(remarkParse).use(remarkGfm).use(mathSyntax);

/**
 * Draws the math in page titles, read as in a page: HTML for each title that has math, by its
 * text, for the page's heading, the sidebar, the pager and the breadcrumbs. The rest of a title
 * stays text, as titles are. Elsewhere, such as in the browser's tab, search and llms.txt, a title
 * is text, with its TeX as written. A formula that can't be drawn is shown as code, with a warning
 * naming `where` the title is written.
 */
export async function drawTitles(
  titles: { title: string; where: string }[],
  drawer: MathDrawer,
  warn: (message: string) => void,
): Promise<Map<string, string>> {
  interface Title {
    places: string[];
    /** The title in pieces: text, and each formula with where it is. */
    formulas: { start: number; end: number; node: MdNode }[];
  }
  const read = new Map<string, Title>();
  for (const { title, where } of titles) {
    const known = read.get(title);
    if (known) {
      known.places.push(where);
      continue;
    }
    const formulas: Title['formulas'] = [];
    if (title.includes('$')) {
      walk(titleReader.parse(title) as unknown as MdNode, (node) => {
        const start = node.position?.start.offset;
        const end = node.position?.end.offset;
        if ((node.type === 'lgInlineMath' || node.type === 'lgMath') && start !== undefined && end !== undefined) formulas.push({ start, end, node });
      });
    }
    read.set(title, { places: [where], formulas });
  }
  const withMath = [...read].filter(([, title]) => title.formulas.length > 0);
  const all = withMath.flatMap(([, title]) => title.formulas);
  // A title is a line, so even `$$…$$` is drawn in the line.
  const drawings = await drawer.draw(all.map(({ node }) => ({ tex: node.value ?? '', display: false })));
  const shown = new Map<string, string>();
  let next = 0;
  for (const [text, title] of withMath) {
    let html = '';
    let at = 0;
    for (const { start, end, node } of title.formulas) {
      const drawing = drawings[next++];
      html += esc(text.slice(at, start));
      if (drawing && 'html' in drawing) html += withoutIds(drawing.html);
      else {
        html += `<code>${esc(node.value ?? '')}</code>`;
        const problem = drawing?.problem(written({ ...node, type: 'lgInlineMath' }, node.value ?? '')) ?? "the formula wasn't drawn.";
        for (const where of title.places) warn(`${where}, in the title: ${problem} It is shown as code.`);
      }
      at = end;
    }
    shown.set(text, html + esc(text.slice(at)));
  }
  return shown;
}
