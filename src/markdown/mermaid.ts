import { lstat, readdir, readFile, realpath, stat } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { findExtra, MERMAID, type FoundExtra } from '../extras.ts';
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
 * Finds Mermaid for a site with `"mermaid": true`, from the site's project (see src/extras.ts), and
 * lists the files to copy: our script and stylesheet, Mermaid's entry, its chunks but the ELK
 * layout's, and its licence. Without Mermaid, or with a version plainnib doesn't work with, the
 * build stops and says how to install it.
 */
export async function loadMermaid(folder: string): Promise<MermaidFiles> {
  const found = findExtra(MERMAID, { feature: 'Diagrams', setting: '"mermaid": true', folder });
  const dist = join(found.folder, 'dist');
  const chunks = join(dist, ...CHUNKS);
  let names: string[];
  try {
    await lstat(join(dist, ENTRY));
    names = (await readdir(chunks)).filter((name) => name.endsWith('.mjs')).sort();
  } catch {
    throw new Error(`mermaid ${found.version} in ${found.folder} lacks dist/${ENTRY} or dist/${CHUNKS.join('/')}/, its browser build, which pages with diagrams load. Install it again, or another version.`);
  }
  // npm and pnpm may install the package as a link to its folder, so its files are kept inside that folder's real path.
  const home = await realpath(found.folder);
  const inside = (file: string) => packageFile(found, home, file);
  // The ELK layout's chunk is found by what it holds, so a version that names it otherwise still leaves it out.
  const kept: { name: string; source: string }[] = [];
  for (const name of names) {
    const source = await inside(join(chunks, name));
    if (!(await readFile(source, 'latin1')).includes(ELK_CODE)) kept.push({ name, source });
  }
  const files = [
    { path: MERMAID_SCRIPT, source: join(ASSETS_DIR, 'mermaid.js') },
    { path: MERMAID_CSS, source: join(ASSETS_DIR, 'mermaid.css') },
    { path: `${FOLDER}/${ENTRY}`, source: await inside(join(dist, ENTRY)) },
    ...kept.map(({ name, source }) => ({ path: `${FOLDER}/${CHUNKS.join('/')}/${name}`, source })),
  ];
  for (const name of NOTICES) {
    const source = join(found.folder, name);
    if (await lstat(source).then(() => true, () => false)) files.push({ path: `${FOLDER}/${name}`, source: await inside(source) });
  }
  return { version: found.version, files };
}

/**
 * The real path of one of Mermaid's files, to copy into the site: a file inside the package's own
 * folder, `home`, once links are followed. A link that leads out of it, or nowhere, and anything
 * that isn't a file, stop the build, so the site can't serve a file from elsewhere on the computer.
 */
async function packageFile(found: FoundExtra, home: string, file: string): Promise<string> {
  const name = relative(found.folder, file).split(sep).join('/');
  const where = `mermaid ${found.version} in ${found.folder}`;
  let real: string;
  try {
    real = await realpath(file);
  } catch {
    throw new Error(`${where}: ${name} is a link to a file that isn't there, so it can't be copied into the site. Install mermaid again.`);
  }
  if (real !== home && !real.startsWith(home + sep)) {
    throw new Error(`${where}: ${name} is a link to ${real}, outside the package's folder, so it isn't copied into the site. Install mermaid again.`);
  }
  if (!(await stat(real)).isFile()) {
    throw new Error(`${where}: ${name} isn't a file, so it can't be copied into the site. Install mermaid again.`);
  }
  return real;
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
  const settings = [front?.[1] ?? '', ...directives(code)];
  for (const text of settings) {
    const found = /["']?\blayout["']?\s*:\s*["']?(elk(?:\.\w+)?)\b/.exec(text);
    if (found) return `layout: ${found[1]}`;
  }
  // The diagram's kind is the first word after the frontmatter, `%%` lines and blank lines.
  const rest = (front ? code.slice(front[0].length) : code).replace(/%%[^\n]*/g, '');
  return /^\s*flowchart-elk\b/.test(rest) ? 'flowchart-elk' : undefined;
}

/**
 * What each `%%{…}%%` holds, which may span lines, read in one pass: each search starts where the
 * last ended, and once no `}%%` follows, no later `%%{` can be closed either. A search from every
 * unclosed `%%{` to the end would take time growing with the square of the diagram's size.
 */
function directives(code: string): string[] {
  const found: string[] = [];
  for (let start = code.indexOf('%%{'); start !== -1; ) {
    const end = code.indexOf('}%%', start + 3);
    if (end === -1) break;
    found.push(code.slice(start + 3, end));
    start = code.indexOf('%%{', end + 3);
  }
  return found;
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
