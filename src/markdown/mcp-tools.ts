import { isObject } from '../schema/resolve.ts';
import { schemaPlaceholder, schemaView } from '../schema/view.ts';
import type { DataFile } from '../schema/files.ts';
import { fileMarkdown, lineIn, madeHeading, placeholder, readDataFile, withCopy, type ExpandContext } from './expand.ts';
import { el, inlineCode, paragraph, strong, text, type MdNode, type Props } from './nodes.ts';

/*
 * `<McpTools src="./tools.json" />`: reference docs for an MCP server's tools, read from what the
 * server answers to `tools/list` (`plainnib tools` saves it). Each tool gets a heading of its
 * own, its title and description, what its hints say in words, and its input and output in the
 * JSON Schema view. Fumadocs has nothing like it; this one is ours.
 *
 * Everything from the file is shown as text: names and titles as text nodes, descriptions as
 * Markdown with any HTML shown as text and only safe links kept.
 */

/** One hint in words, and the class that colours it. The words carry the meaning; colour only helps. */
interface Hint {
  words: string;
  kind: string;
}

/** Expands `<McpTools>` into a heading and its content for each tool. */
export function expandMcpTools(props: Props, context: ExpandContext): MdNode[] {
  const src = String(props.src);
  const depth = props.depth ?? 2;
  if (depth !== 2 && depth !== 3) context.fail(`"depth" on <McpTools> must be 2 or 3, not ${depth}.`);
  const found = readDataFile(src, context, './tools.json');
  if ('problem' in found) {
    context.warn(`${context.at}: <McpTools src="${src}"> ${found.problem}.`);
    return [placeholder(`Couldn't read ${src}.`, context)];
  }
  const tools = isObject(found.data) ? found.data.tools : undefined;
  if (!Array.isArray(tools)) {
    context.warn(
      `${context.at}: <McpTools src="${src}"> points to ${found.file}, which isn't a list of tools. ` +
        'It should hold { "tools": [ … ] }, as `plainnib tools` saves it.',
    );
    return [placeholder(`Couldn't read ${src}.`, context)];
  }
  if (tools.length === 0) return [placeholder('This server lists no tools.', context)];
  return tools.flatMap((tool, i) => toolBlocks(tool, i, found, depth, context));
}

function toolBlocks(tool: unknown, index: number, file: DataFile, depth: number, context: ExpandContext): MdNode[] {
  const name = isObject(tool) && typeof tool.name === 'string' ? oneLine(tool.name) : '';
  if (!isObject(tool) || name === '') {
    const line = lineIn(file, ['tools', index]);
    context.warn(`${file.file}${line ? `:${line}` : ''}: tool ${index + 1} has no name, so it is left out (shown at ${context.at}).`);
    return [placeholder(`Tool ${index + 1} in ${file.file} has no name, so it isn't shown.`, context)];
  }
  const blocks: MdNode[] = [madeHeading(depth, [inlineCode(name)], context)];
  const title = titleOf(tool);
  if (title && title !== name) {
    blocks.push({ type: 'paragraph', children: [strong(title)], position: context.position, data: { hProperties: { className: ['mcp-tool-title'] } } });
  }
  if (typeof tool.description === 'string' && tool.description.trim() !== '') blocks.push(...fileMarkdown(tool.description, context, file.file));
  const hints = hintsOf(tool.annotations);
  if (hints.length > 0) {
    const list = el(
      'ul',
      { className: ['mcp-hints'], ariaLabel: 'Hints' },
      hints.map((hint) => el('li', { className: ['mcp-hint', `mcp-hint-${hint.kind}`] }, [text(capitalise(hint.words))])),
    );
    blocks.push(withCopy(list, [paragraph([text(`Hints: ${hints.map((hint) => hint.words).join(', ')}.`)])]));
  }
  const view = (schema: unknown, label: string) =>
    schemaView(
      schema,
      // A tool's schema is a document of its own: `#/$defs/…` points inside it, not into the file.
      { source: { file: file.file, document: schema, name: label }, files: context.files, warn: context.warn, shownAt: context.at, position: context.position },
      { label, pointer: '' },
    );
  if (takesNothing(tool.inputSchema)) blocks.push(schemaPlaceholder('Takes no input.', { label: 'Input', position: context.position }));
  else if (tool.inputSchema !== undefined) blocks.push(view(tool.inputSchema, 'Input'));
  if (tool.outputSchema !== undefined) blocks.push(view(tool.outputSchema, 'Output'));
  return blocks;
}

/** The name people read, as the MCP spec has it: `title`, then `annotations.title`. */
function titleOf(tool: Record<string, unknown>): string {
  if (typeof tool.title === 'string' && tool.title.trim() !== '') return oneLine(tool.title);
  const annotations = tool.annotations;
  if (isObject(annotations) && typeof annotations.title === 'string') return oneLine(annotations.title);
  return '';
}

/**
 * What the tool's hints say, in words. Only hints the server set are shown, since the spec's
 * defaults (destructive, reaches outside systems) would make every tool look alarming. As the
 * spec says, destructive and safe to repeat only mean something for a tool that isn't read-only.
 */
function hintsOf(annotations: unknown): Hint[] {
  if (!isObject(annotations)) return [];
  const flag = (key: string) => (typeof annotations[key] === 'boolean' ? (annotations[key] as boolean) : undefined);
  const hints: Hint[] = [];
  const add = (value: boolean | undefined, yes: Hint, no: Hint) => {
    if (value !== undefined) hints.push(value ? yes : no);
  };
  const readOnly = flag('readOnlyHint');
  add(readOnly, { words: 'read-only', kind: 'read-only' }, { words: 'makes changes', kind: 'changes' });
  if (readOnly !== true) {
    add(flag('destructiveHint'), { words: 'destructive', kind: 'destructive' }, { words: 'not destructive', kind: 'plain' });
    add(flag('idempotentHint'), { words: 'safe to repeat', kind: 'plain' }, { words: 'not safe to repeat', kind: 'plain' });
  }
  add(flag('openWorldHint'), { words: 'reaches outside systems', kind: 'plain' }, { words: "doesn't reach outside systems", kind: 'plain' });
  return hints;
}

/** An input schema with nothing in it: an object with no properties, as tools without arguments have. */
function takesNothing(schema: unknown): boolean {
  if (!isObject(schema)) return false;
  const empty = (value: unknown) => (isObject(value) && Object.keys(value).length === 0) || (Array.isArray(value) && value.length === 0);
  return Object.entries(schema).every(
    ([key, value]) =>
      (key === 'type' && value === 'object') ||
      key === '$schema' ||
      (key === 'additionalProperties' && value === false) ||
      (['properties', 'required', '$defs', 'definitions'].includes(key) && empty(value)),
  );
}

const oneLine = (value: string) => value.replace(/\s+/g, ' ').trim();
const capitalise = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);
