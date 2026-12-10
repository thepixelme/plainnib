import { parentPort, workerData } from 'node:worker_threads';

/*
 * The thread that draws math with Temml, started by `src/markdown/math.ts` with its memory
 * limited, so that a formula whose macros grow it too large stops this thread rather than the
 * build. It loads Temml and says it is ready, or why it can't be. Then, for each list of formulas
 * it is sent, it answers for each formula in turn, so that when it stops, the formula it was
 * drawing is known.
 */

/** What the thread is started with. */
export interface MathSetup {
  /** The file Temml is loaded from, as a `file:` URL. */
  url: string;
  /** Temml's `maxExpand`. */
  maxExpand: number;
  /** The most MathML one formula can draw; more isn't sent back. */
  maxHtml: number;
}

export interface Formula {
  tex: string;
  display: boolean;
}

/** How a formula went: its MathML, Temml's message, the size of MathML too large, or nested too deeply to draw. */
export type Drawing = { html: string } | { error: string } | { size: number } | { deep: true };

/** What the thread says: that it is ready, why it can't be (`missing` names a part of Temml it lacks), or how a formula went. */
export type FromMathThread = { ready: true } | { failed: string; missing?: true } | { drawn: Drawing };

/** The parts of Temml used, described here so plainnib builds without it. */
interface Temml {
  renderToString(tex: string, options: { displayMode: boolean; throwOnError: boolean; maxExpand: number }): string;
}

if (parentPort) {
  const port = parentPort;
  const setup = workerData as MathSetup;
  let temml: Temml | undefined;
  let failed: FromMathThread | undefined;
  try {
    const module = (await import(setup.url)) as { default?: Temml } & Partial<Temml>;
    temml = module.default ?? (module as Temml);
    if (typeof temml.renderToString !== 'function') failed = { failed: 'renderToString', missing: true };
  } catch (error) {
    failed = { failed: error instanceof Error ? error.message : String(error) };
  }
  if (failed || !temml) {
    port.postMessage(failed);
  } else {
    const render = temml.renderToString.bind(temml);
    const draw = (formula: Formula): Drawing => {
      try {
        const html = render(formula.tex, { displayMode: formula.display, throwOnError: true, maxExpand: setup.maxExpand });
        return html.length > setup.maxHtml ? { size: html.length } : { html };
      } catch (error) {
        // Nesting too deep for the stack, or an expansion too long for it, which Temml doesn't catch.
        if (error instanceof RangeError) return { deep: true };
        return { error: error instanceof Error ? error.message : String(error) };
      }
    };
    port.on('message', (formulas: Formula[]) => {
      for (const formula of formulas) port.postMessage({ drawn: draw(formula) } satisfies FromMathThread);
    });
    port.postMessage({ ready: true } satisfies FromMathThread);
  }
}
