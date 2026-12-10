import { isNode, parseDocument, type Document } from 'yaml';
import type { Page } from '../content/load.ts';
import type { OpenApiFiles } from '../openapi/site.ts';
import type { DataFile, DataFiles } from '../schema/files.ts';
import { text, type MdNode, type Position, type Props } from './nodes.ts';
import { markdownBlocks } from './snippet.ts';

/*
 * Components that expand into the page's own Markdown, such as `<McpTools>`: their headings,
 * paragraphs and views take the component's place before the page is read for its headings. So
 * each heading they make gets an id, a heading link, a place in the table of contents and a search
 * section, like a heading written by hand, and the Markdown copy holds them as plain Markdown.
 *
 * A component expands when its entry in `COMPONENTS` (src/markdown/mdx.ts) has `empty: true` and
 * an `expand` function. Its attributes are checked first, as any component's are.
 */

/** What an expanding component gets besides its attributes. */
export interface ExpandContext {
  page: Page;
  /** Where the component is written, as `file:line:column`, for messages. */
  at: string;
  /** Its place in the page's body. Every node made with the helpers below gets it, so warnings about their links point there. */
  position?: Position;
  /** Reads JSON and YAML files from the content folder. Missing when there is no content folder. */
  files?: DataFiles;
  /** Reads OpenAPI files, each once per build. Missing when there is no content folder. */
  apis?: OpenApiFiles;
  warn: (message: string) => void;
  /** Stops the build with a message about the component, at its place. */
  fail: (message: string) => never;
  /**
   * Takes an id for an element the component makes, such as a code tab's panel: `base`, or
   * `base-1`, `base-2` when the page already has it. Headings never take it afterwards.
   */
  claimId: (base: string) => string;
}

/**
 * Turns a component's checked attributes into the blocks that take its place: headings made with
 * `madeHeading`, Markdown blocks, schema views (`schemaView`), and elements (`el`) whose Markdown
 * form is their children or what `withCopy` sets.
 */
export type Expander = (props: Props, context: ExpandContext) => MdNode[];

/**
 * A heading a component made. Its id comes from its text, as any heading's does, or from
 * `idText` when given: a repeat gets `-1`, `-2`, and an id already set by hand on the page is
 * passed over the same way.
 */
export function madeHeading(depth: number, children: MdNode[], context: ExpandContext, idText?: string): MdNode {
  return { type: 'heading', depth, children, position: context.position, data: idText === undefined ? { made: true } : { made: true, idText } };
}

/**
 * Markdown read from a data file, such as a tool's description: any HTML is shown as text, only
 * web, relative and `#` links are kept, and headings become bold paragraphs, out of the table of
 * contents. Text nested too deeply is shown as plain text, with a warning naming `file`.
 */
export function fileMarkdown(source: string, context: ExpandContext, file: string): MdNode[] {
  const tooDeep = () =>
    (context.apis?.warn ?? context.warn)(`${file}: a description is nested too deeply to show as Markdown, so it is shown as text (shown at ${context.at}).`);
  return markdownBlocks(source, { untrusted: true, position: context.position, tooDeep });
}

/** Sets what the Markdown copy shows in place of an element. `[]` keeps it out of the copy. */
export function withCopy(element: MdNode, copy: MdNode[]): MdNode {
  element.data = { ...element.data, copy };
  return element;
}

/** A short note in place of what couldn't be shown, such as a file that couldn't be read. */
export function placeholder(message: string, context: ExpandContext): MdNode {
  return { type: 'paragraph', children: [text(message)], position: context.position, data: { hProperties: { className: ['placeholder'] } } };
}

/**
 * Reads the JSON or YAML file a component's attribute names, written relative to the page. It
 * must be inside the content folder. Returns why it can't, worded to follow `src="…"`.
 */
export function readDataFile(src: string, context: ExpandContext, example: string): DataFile | { problem: string } {
  if (!context.files) return { problem: "can't be read here, because there is no content folder" };
  if (src === '' || src.startsWith('#')) return { problem: `needs a file, such as ${example}` };
  const located = context.files.locate(src, context.page.file);
  if ('problem' in located) return located;
  try {
    return context.files.read(located.file);
  } catch (error) {
    return { problem: (error as Error).message };
  }
}

const documents = new WeakMap<DataFile, Document>();

/**
 * The line of a data file where the value at `path` starts, such as `['tools', 2]` for the third
 * tool, for messages. JSON is read as YAML, which keeps where each value is.
 */
export function lineIn(file: DataFile, path: (string | number)[]): number | undefined {
  let document = documents.get(file);
  if (!document) {
    document = parseDocument(file.text, { uniqueKeys: false });
    documents.set(file, document);
  }
  const node = document.getIn(path, true);
  const offset = isNode(node) ? node.range?.[0] : undefined;
  return offset === undefined ? undefined : file.text.slice(0, offset).split('\n').length;
}
