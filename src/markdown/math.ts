import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { findExtra, importExtra, TEMML } from '../extras.ts';
import { ASSETS_DIR } from '../util.ts';
import { inlineCode, type MdNode } from './nodes.ts';

/*
 * Math drawn at build time as MathML by Temml, which every current browser draws without scripts.
 * The syntax is read in `src/markdown/math-syntax.ts`; here each formula becomes MathML, and one
 * Temml can't read is shown as code, with a warning.
 */

/** The parts of Temml used, described here so plainnib builds without it. */
interface Temml {
  renderToString(tex: string, options: { displayMode: boolean; throwOnError: boolean }): string;
}

/** Draws formulas, and the files pages with math load. */
export interface MathDrawer {
  /** MathML for a formula, or why Temml can't read it. */
  draw(tex: string, display: boolean): { html: string } | { problem: string };
  /** The stylesheet for pages with math: Temml's, then ours. */
  css: string;
}

/** Where a page with math finds the stylesheet. */
export const MATH_CSS = '_plainnib/math/math.css';

/**
 * Finds Temml for a site with `"math": true`, from the folder holding its settings, and loads it.
 * Without it, or with too old a version, the build stops and says how to install it.
 */
export async function loadMath(folder: string): Promise<MathDrawer> {
  const found = findExtra(TEMML, { feature: 'Math', setting: '"math": true', folder });
  const module = (await importExtra(found)) as { default?: Temml } & Partial<Temml>;
  const temml = module.default ?? (module as Temml);
  if (typeof temml.renderToString !== 'function') {
    throw new Error(`temml ${found.version} in ${found.folder} has no renderToString, which plainnib uses to draw math.`);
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
  const css = `/* Temml ${found.version}, MIT licence, Copyright (c) 2020 Ron Kok: its stylesheet Temml-Local.css. */\n${theirs.trim()}\n\n${ours}`;
  return {
    css,
    draw(tex, display) {
      try {
        return { html: temml.renderToString(tex, { displayMode: display, throwOnError: true }) };
      } catch (error) {
        // Temml's message ends with where it stopped, then the formula again with a line under
        // that place: only the first part is kept, as the warning names the formula itself.
        const message = error instanceof Error ? error.message : String(error);
        const first = (message.trim().split('\n')[0] ?? '').replace(/̲/g, '');
        const reason = /^(.*? at (?:end of input|position \d+))(?::|$)/.exec(first)?.[1] ?? first.replace(/:\s*$/, '');
        return { problem: reason.trim() || 'it gave no reason' };
      }
    },
  };
}

/**
 * Draws the math in a page's tree: `lgMath` and `lgInlineMath` nodes, and `math` code blocks,
 * each becomes its MathML. One Temml can't read is shown as code and named in a warning; a code
 * block stays where it is, among `code`, to be shown as code. Returns whether the page has math
 * drawn, and the code blocks left.
 */
export function drawMath(
  tree: MdNode,
  code: MdNode[],
  drawer: MathDrawer,
  context: { warn: (message: string) => void; placeOf: (node: MdNode) => string },
): { used: boolean; code: MdNode[] } {
  let used = false;
  const draw = (node: MdNode, tex: string, display: boolean): string | undefined => {
    const drawn = drawer.draw(tex, display);
    if ('html' in drawn) {
      used = true;
      return display && node.type !== 'lgInlineMath' ? `<div class="math-display">${drawn.html}</div>` : drawn.html;
    }
    // Named as written, between its dollar signs or in its code block, on one line.
    const shown = tex.replace(/\s+/g, ' ').trim();
    const [before, after] =
      node.type === 'code' ? ['```math ', ' ```'] : node.type === 'lgInlineMath' ? ['$'.repeat(node.data?.math?.dollars || 1)] : ['$$'];
    const formula = `${before}${shown.length > 60 ? `${shown.slice(0, 57)}…` : shown}${after ?? before}`;
    context.warn(`${context.placeOf(node)}: Temml can't read the formula ${formula}: ${drawn.problem}. It is shown as code.`);
    return undefined;
  };
  const visit = (parent: MdNode) => {
    const children = parent.children;
    if (!children) return;
    for (let i = 0; i < children.length; i++) {
      const node = children[i] as MdNode;
      if (node.type === 'lgMath' || node.type === 'lgInlineMath') {
        const math = node.data?.math;
        if (math?.unclosed) {
          context.warn(`${context.placeOf(node)}: a line of ${'$'.repeat(math.dollars)} opens a math block that no line of ${'$'.repeat(math.dollars)} closes, so it runs to the end of what holds it.`);
        }
        const html = draw(node, node.value ?? '', math?.display ?? false);
        if (html !== undefined) children[i] = { type: 'html', value: html, position: node.position };
        else if (node.type === 'lgInlineMath') children[i] = { ...inlineCode(node.value ?? ''), position: node.position };
        else {
          // A block shown as code joins the code blocks, marked as tried so it isn't drawn again below.
          const block: MdNode = { type: 'code', lang: 'math', value: node.value ?? '', position: node.position };
          block.data = { code: { lang: 'math', code: node.value ?? '', lines: [] }, ...(math ? { math } : {}) };
          children[i] = block;
          code.push(block);
        }
        continue;
      }
      visit(node);
    }
  };
  visit(tree);
  // `math` code blocks; a block above that Temml couldn't read has `math` facts, and was named already.
  const left = code.filter((node) => {
    if ((node.data?.code?.lang ?? node.lang) !== 'math' || node.type !== 'code' || node.data?.math) return true;
    const html = draw(node, node.data?.code?.code ?? node.value ?? '', true);
    if (html === undefined) return true;
    node.type = 'html';
    node.value = html;
    return false;
  });
  return { used, code: left };
}
