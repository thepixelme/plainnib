import { mdText, walk, type MdNode } from './nodes.ts';

/*
 * Marks written at the end of a heading:
 *
 *   ## Install the CLI [#install]   sets the heading's id
 *   ## Old notes [!toc]             keeps the heading out of the table of contents
 *   ## Contents only [toc]          puts the heading only in the table of contents
 *
 * An id mark and a contents mark can go together, in either order. The marks follow Fumadocs
 * (MIT), so pages can move between the two; the code is ours.
 */

/** What an id set by hand may hold: letters, digits, `-` and `_`. */
const ID = /^[\p{L}\p{M}\p{N}_-]+$/u;

/** A change to a `.md` page's source, for its Markdown copy. */
export interface SourceEdit {
  start: number;
  end: number;
  text: string;
}

export interface MarkContext {
  /** The page's Markdown, which the tree's positions point into. */
  body: string;
  /** Where a node is written, as `file:line`, for messages. */
  placeOf: (node: MdNode) => string;
  warn: (message: string) => void;
  /** The ids set by hand on the page, with where each is set. Ids set on headings join them. */
  idsByHand: Map<string, string>;
}

/**
 * Reads the marks at the end of each heading written in the page and takes them out of its words.
 * The heading keeps what they ask for in its data, as `headingId` and `tocMark`. Returns the edits
 * that take the marks out of a `.md` page's source too; a heading shown only in the table of
 * contents leaves the source altogether. An id set by hand that the page already has stops the build.
 */
export function readHeadingMarks(tree: MdNode, context: MarkContext): SourceEdit[] {
  const edits: SourceEdit[] = [];
  walk(tree, (node) => {
    if (node.type !== 'heading') return;
    // A heading a component made, such as an MCP tool's, takes its words from a file, not the page.
    if (!node.data?.made) readMarks(node, context, edits);
    return false;
  });
  return edits;
}

function readMarks(heading: MdNode, context: MarkContext, edits: SourceEdit[]): void {
  const children = heading.children ?? [];
  const last = children.at(-1);
  if (last?.type !== 'text' || !last.value) return;
  const start = last.position?.start.offset;
  const textEnd = last.position?.end.offset;
  let end = textEnd;
  let value = last.value;
  let id: string | undefined;
  let toc: 'hide' | 'only' | undefined;
  // Read from the end, one mark at a time. Done by hand rather than with a pattern, so a long heading takes no time to read.
  for (;;) {
    const trimmed = value.trimEnd();
    const open = trimmed.lastIndexOf('[');
    if (!trimmed.endsWith(']') || open === -1) break;
    const mark = trimmed.slice(open + 1, -1);
    if (mark !== 'toc' && mark !== '!toc' && !mark.startsWith('#')) break;
    const before = trimmed.slice(0, open).trimEnd();
    const tail = value.slice(before.length);
    // A mark needs words before it, and counts only as written: `\[toc]` stays as text.
    if (!before && children.length === 1) break;
    if (start !== undefined && end !== undefined && !context.body.slice(start, end).endsWith(tail)) break;
    if (mark.startsWith('#')) {
      if (id !== undefined) break;
      const wanted = mark.slice(1);
      if (!ID.test(wanted)) {
        context.warn(
          wanted
            ? `${context.placeOf(heading)}: the heading id "${wanted}" can have only letters, digits, - and _, so [${mark}] is kept as text.`
            : `${context.placeOf(heading)}: [#] needs an id after the #, so it is kept as text.`,
        );
        break;
      }
      id = wanted;
    } else {
      if (toc !== undefined) break;
      toc = mark === 'toc' ? 'only' : 'hide';
    }
    value = before;
    if (end !== undefined) end -= tail.length;
  }
  if (id === undefined && toc === undefined) return;

  last.value = value;
  if (!value) children.pop();
  heading.data = { ...heading.data, ...(id === undefined ? {} : { headingId: id }), ...(toc ? { tocMark: toc } : {}) };
  const where = context.placeOf(heading);
  if (id !== undefined) {
    const taken = context.idsByHand.get(id);
    if (taken) {
      throw new Error(`${where}: the heading "${mdText(heading)}" sets the id "${id}", which is already used at ${taken}. Each id on a page must be different.`);
    }
    context.idsByHand.set(id, where);
  }
  if (toc === 'only' && heading.depth !== 2 && heading.depth !== 3) {
    context.warn(
      `${where}: [toc] puts a heading only in the table of contents, which lists only ## and ### headings, ` +
        `so "${mdText(heading)}" (a ${'#'.repeat(heading.depth ?? 1)} heading) is shown nowhere.`,
    );
  }
  if (toc === 'only') {
    const edit = removal(heading, context.body);
    if (edit) edits.push(edit);
  } else if (end !== undefined && textEnd !== undefined) {
    edits.push({ start: end, end: textEnd, text: '' });
  }
}

/**
 * The edit that takes a heading out of a `.md` page's source. A heading with its line to itself
 * takes the line with it, and the blank line after it when one comes before it, so the paragraphs
 * around it stay apart and no gap is left.
 */
function removal(heading: MdNode, body: string): SourceEdit | undefined {
  let start = heading.position?.start.offset;
  let end = heading.position?.end.offset;
  if (start === undefined || end === undefined) return undefined;
  const lineStart = body.lastIndexOf('\n', start - 1) + 1;
  // Inside a quote or a list, only the heading goes.
  if (!/^[ \t]*$/.test(body.slice(lineStart, start))) return { start, end, text: '' };
  const lineBefore = body.slice(body.lastIndexOf('\n', lineStart - 2) + 1, lineStart);
  if (lineStart === 0 || /^[ \t]*\r?\n$/.test(lineBefore)) {
    start = lineStart;
    const after = /[ \t]*(?:\r?\n|$)(?:[ \t]*(?:\r?\n|$))?/y;
    after.lastIndex = end;
    end += after.exec(body)?.[0].length ?? 0;
  }
  return { start, end, text: '' };
}
