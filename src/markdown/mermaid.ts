import { access, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { findExtra, MERMAID } from '../extras.ts';
import type { Text } from '../theme/text.ts';
import { ASSETS_DIR, esc } from '../util.ts';
import type { MdNode } from './nodes.ts';

/*
 * Mermaid diagrams, drawn in the reader's browser. A `mermaid` code block is shown as a code block,
 * highlighted as any other, inside a wrapper that assets/mermaid.js finds: the script draws the
 * diagram in the code's place, and shows the code again, with a note, when Mermaid can't draw it.
 * Without JavaScript the code is what readers see, and the Markdown copies, search and the MCP
 * server keep the source as written.
 *
 * Mermaid's browser build, its ES module entry and the chunks it loads for each kind of diagram,
 * is copied into the site once, when a page has a diagram. Its ELK layout isn't: that chunk is
 * elkjs, licensed EPL-2.0 or GPL-3.0, while the rest is under permissive licences (MIT, ISC,
 * BSD-3-Clause, Apache-2.0, and DOMPurify's MPL-2.0 or Apache-2.0). A diagram that asks for ELK
 * gets a warning, and is drawn with Mermaid's dagre layout, as every other diagram is: Mermaid 12
 * makes ELK the default for some kinds, which assets/mermaid.js turns back to dagre.
 */

/** Our script and stylesheet, which pages with diagrams load. */
export const MERMAID_SCRIPT = '_plainnib/mermaid.js';
export const MERMAID_CSS = '_plainnib/mermaid.css';
/** Where Mermaid's own files go. assets/mermaid.js loads the entry from here. */
const FOLDER = '_plainnib/mermaid';
/** Mermaid's browser build, in its `dist` folder: the ES module entry, and the folder of chunks it imports. */
const ENTRY = 'mermaid.esm.min.mjs';
const CHUNKS = ['chunks', 'mermaid.esm.min'];
/** Words only the ELK layout's chunk holds: the Java package names elkjs is compiled from. */
const ELK_CODE = 'org.eclipse.elk';
/** Mermaid's licence, and its notice for code it took from another project, copied beside its files. */
const NOTICES = ['LICENSE', 'THIRD_PARTY_NOTICES'];

/** The files a site with diagrams serves. */
export interface MermaidFiles {
  version: string;
  /** Each file: where the site serves it, and the file it is copied from. */
  files: { path: string; source: string }[];
}

/**
 * Finds Mermaid for a site with `"mermaid": true`, from the folder holding its settings, and lists
 * the files to copy: our script and stylesheet, Mermaid's entry, its chunks but the ELK layout's,
 * and its licence. Without Mermaid, or with too old a version, the build stops and says how to
 * install it.
 */
export async function loadMermaid(folder: string): Promise<MermaidFiles> {
  const found = findExtra(MERMAID, { feature: 'Diagrams', setting: '"mermaid": true', folder });
  const dist = join(found.folder, 'dist');
  const chunks = join(dist, ...CHUNKS);
  let names: string[];
  try {
    await access(join(dist, ENTRY));
    names = (await readdir(chunks)).filter((name) => name.endsWith('.mjs')).sort();
  } catch {
    throw new Error(`mermaid ${found.version} in ${found.folder} lacks dist/${ENTRY} or dist/${CHUNKS.join('/')}/, its browser build, which pages with diagrams load. Install it again, or another version.`);
  }
  // The ELK layout's chunk is found by what it holds, so a version that names it otherwise still leaves it out.
  const kept: string[] = [];
  for (const name of names) {
    if (!(await readFile(join(chunks, name), 'latin1')).includes(ELK_CODE)) kept.push(name);
  }
  const files = [
    { path: MERMAID_SCRIPT, source: join(ASSETS_DIR, 'mermaid.js') },
    { path: MERMAID_CSS, source: join(ASSETS_DIR, 'mermaid.css') },
    { path: `${FOLDER}/${ENTRY}`, source: join(dist, ENTRY) },
    ...kept.map((name) => ({ path: `${FOLDER}/${CHUNKS.join('/')}/${name}`, source: join(chunks, name) })),
  ];
  for (const name of NOTICES) {
    const source = join(found.folder, name);
    if (await access(source).then(() => true, () => false)) files.push({ path: `${FOLDER}/${name}`, source });
  }
  return { version: found.version, files };
}

/** What a diagram asks for that the site can't give it. */
export interface Diagram {
  /** How it asks for the ELK layout, such as `layout: elk`, when it does. */
  elk?: string;
}

/**
 * Finds the diagrams among a page's code blocks: those in `mermaid`. A diagram that asks for the
 * ELK layout is named in a warning.
 */
export function findDiagrams(
  code: MdNode[],
  context: { warn: (message: string) => void; placeOf: (node: MdNode) => string },
): Map<MdNode, Diagram> {
  const diagrams = new Map<MdNode, Diagram>();
  for (const node of code) {
    if ((node.data?.code?.lang ?? node.lang)?.toLowerCase() !== 'mermaid') continue;
    const elk = elkRequest(node.data?.code?.code ?? node.value ?? '');
    if (elk) {
      context.warn(
        `${context.placeOf(node)}: the diagram asks for Mermaid's ELK layout (${elk}), which isn't copied into the site, ` +
          `as it is licensed EPL-2.0 or GPL-3.0, unlike the rest of Mermaid. It is drawn with Mermaid's dagre layout instead.`,
      );
    }
    diagrams.set(node, elk ? { elk } : {});
  }
  return diagrams;
}

/**
 * How a diagram asks for the ELK layout, as Mermaid reads it: `layout: elk`, or one of ELK's
 * algorithms such as `elk.stress`, in its frontmatter or an `%%{init: …}%%` line, at any depth,
 * as in `flowchart: {layout: elk}`; or the `flowchart-elk` diagram.
 */
export function elkRequest(code: string): string | undefined {
  const front = /^[ \t]*---[ \t]*\r?\n([^]*?)\r?\n[ \t]*---[ \t]*(?:\r?\n|$)/.exec(code);
  const settings = [front?.[1] ?? '', ...[...code.matchAll(/%%\{([^]*?)\}%%/g)].map((match) => match[1] ?? '')];
  for (const text of settings) {
    const found = /["']?\blayout["']?\s*:\s*["']?(elk(?:\.\w+)?)\b/.exec(text);
    if (found) return `layout: ${found[1]}`;
  }
  // The diagram's kind is the first word after the frontmatter, `%%` lines and blank lines.
  const rest = (front ? code.slice(front[0].length) : code).replace(/%%[^\n]*/g, '');
  return /^\s*flowchart-elk\b/.test(rest) ? 'flowchart-elk' : undefined;
}

/**
 * A diagram's HTML: its code block, which shows until the diagram is drawn, inside the wrapper
 * the browser script finds. The wrapper carries the note shown when the diagram can't be drawn,
 * and, for a diagram asking for ELK, that its own settings can't choose a layout.
 */
export function diagramHtml(codeHtml: string, diagram: Diagram, text: Text): string {
  const layout = diagram.elk ? ' data-default-layout' : '';
  return `<div class="diagram" data-mermaid${layout} data-note="${esc(text['diagram.failed'])}">${codeHtml}</div>`;
}
