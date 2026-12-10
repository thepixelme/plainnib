import { ENGLISH, type Text } from '../theme/text.ts';
import { el, inlineCode, mdText, text, walk, type DataValue, type MdNode, type Position, type Props, type TypeField } from './nodes.ts';
import { dedent, markdownBlocks } from './snippet.ts';

/*
 * `<TypeTable>`: a table of an object's fields, each with its type, default and description.
 * The component's name and its fields' names follow Fumadocs (MIT), so pages can move between
 * the two; the code is ours.
 */

const FIELD_KEYS = new Set(['type', 'description', 'default', 'required', 'deprecated']);

export interface TypeTableCheck {
  /** Where a value, or one of its keys, is written in the page, as `file:line:column`. */
  at: (value: object, key?: string) => string;
  /** The same place as a position, for the description's nodes. */
  position: (value: object, key?: string) => Position | undefined;
  warn: (message: string) => void;
}

const isRecord = (value: DataValue | undefined): value is { [key: string]: DataValue } =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Reads `type={{ … }}` into one node per field, holding the field's description as Markdown
 * blocks. Throws, pointing at the line, on a field that isn't the right shape.
 */
export function readTypeTable(type: { [key: string]: DataValue }, check: TypeTableCheck): MdNode[] {
  const entries = Object.entries(type);
  if (entries.length === 0) {
    throw new Error(`${check.at(type)}: <TypeTable> needs at least one field, such as type={{ url: { type: 'string' } }}.`);
  }
  return entries.map(([name, value]): MdNode => {
    if (!isRecord(value)) {
      throw new Error(`${check.at(type, name)}: the field "${name}" in <TypeTable> must be an object, such as { type: 'string' }.`);
    }
    for (const key of Object.keys(value)) {
      if (!FIELD_KEYS.has(key)) check.warn(`${check.at(value, key)}: the field "${name}" in <TypeTable> has no "${key}", so it is ignored.`);
    }
    const words = (key: string) => {
      const found = value[key];
      if (found !== undefined && typeof found !== 'string') {
        throw new Error(`${check.at(value, key)}: "${key}" of the field "${name}" in <TypeTable> must be text.`);
      }
      return found;
    };
    const flag = (key: string) => {
      const found = value[key];
      if (found !== undefined && typeof found !== 'boolean') {
        throw new Error(`${check.at(value, key)}: "${key}" of the field "${name}" in <TypeTable> must be true or false.`);
      }
      return found === true;
    };
    const kind = words('type');
    if (kind === undefined) {
      throw new Error(`${check.at(type, name)}: the field "${name}" in <TypeTable> needs a "type", such as { type: 'string' }.`);
    }
    const field: TypeField = { name, type: kind, required: flag('required'), deprecated: flag('deprecated') };
    // A default written as text is shown as it is; anything else as the JSON it is.
    if (value.default !== undefined) field.default = typeof value.default === 'string' ? value.default : JSON.stringify(value.default);
    const description = words('description');
    const children = description ? markdownBlocks(dedent(description), { position: check.position(value, 'description') }) : [];
    return { type: 'typeField', data: { typeField: field }, children, position: check.position(type, name) };
  });
}

/**
 * A type table made in code rather than written in a page, such as an API operation's parameters.
 * `nameLabel` heads the first column in place of "Field".
 */
export function typeTableNode(
  fields: { field: TypeField; description: MdNode[] }[],
  options: { nameLabel?: string; position?: Position } = {},
): MdNode {
  const props: Props = options.nameLabel === undefined ? {} : { nameLabel: options.nameLabel };
  return {
    type: 'mdxJsxFlowElement',
    name: 'TypeTable',
    position: options.position,
    data: { props, copyProps: { ...props } },
    children: fields.map(({ field, description }) => ({ type: 'typeField', data: { typeField: field }, children: description, position: options.position })),
  };
}

/** The first column's heading: "Field", unless the table was made with another. */
function nameLabel(node: MdNode, copy: boolean, strings: Text): string {
  const label = (copy ? node.data?.copyProps : node.data?.props)?.nameLabel;
  return typeof label === 'string' ? label : strings['typeTable.field'];
}

/**
 * The table for the page: name, type and default in a row, and the description in a row of its
 * own underneath, so the table fits a phone. Each field is a `<tbody>` of its own. The headings
 * and tags are in the page's language, from `strings`.
 */
export function typeTableHtml(node: MdNode, convert: (nodes: MdNode[]) => MdNode[], strings: Text = ENGLISH): MdNode {
  const labels = [nameLabel(node, false, strings), strings['typeTable.type'], strings['typeTable.default']];
  const head = el('thead', {}, [el('tr', {}, labels.map((label) => el('th', { scope: 'col' }, [text(label)])))]);
  const fields = (node.children ?? []).map((item) => {
    const field = item.data?.typeField ?? { name: '', type: '', required: false, deprecated: false };
    const name = el('code', { className: ['type-name'] }, [text(field.name)]);
    const cell = [field.deprecated ? el('s', {}, [name]) : name];
    if (field.required) cell.push(text(' '), el('span', { className: ['type-tag', 'type-tag-required'] }, [text(strings['typeTable.required'])]));
    if (field.deprecated) cell.push(text(' '), el('span', { className: ['type-tag', 'type-tag-deprecated'] }, [text(strings['typeTable.deprecated'])]));
    const description = convert(item.children ?? []);
    return el('tbody', { className: ['type-field'] }, [
      el('tr', {}, [
        el('th', { scope: 'row' }, cell),
        el('td', {}, [el('code', {}, [text(field.type)])]),
        el('td', {}, field.default === undefined ? [el('span', { className: ['type-none'], ariaHidden: 'true' }, [text('—')])] : [el('code', {}, [text(field.default)])]),
      ]),
      ...(description.length > 0 ? [el('tr', { className: ['type-description'] }, [el('td', { colSpan: 3 }, description)])] : []),
    ], item);
  });
  return el('div', { className: ['table-wrap', 'type-table'] }, [el('table', {}, [head, ...fields])], node);
}

/** The table for the Markdown copy: Field, Type, Default and Description, one line per field. */
export function typeTableMarkdown(node: MdNode, convert: (nodes: MdNode[]) => MdNode[], strings: Text = ENGLISH): MdNode[] {
  const row = (cells: MdNode[][]): MdNode => ({ type: 'tableRow', children: cells.map((children) => ({ type: 'tableCell', children })) });
  const headings = [nameLabel(node, true, strings), strings['typeTable.type'], strings['typeTable.default'], strings['typeTable.description']];
  const rows = [row(headings.map((heading) => [text(heading)]))];
  for (const item of node.children ?? []) {
    const field = item.data?.typeField;
    if (!field) continue;
    const notes = [field.required ? strings['typeTable.required'] : '', field.deprecated ? strings['typeTable.deprecated'] : ''].filter(Boolean);
    rows.push(
      row([
        [inlineCode(field.name), ...(notes.length > 0 ? [text(` (${notes.join(', ')})`)] : [])],
        [inlineCode(oneLine(field.type))],
        field.default === undefined ? [] : [inlineCode(oneLine(field.default))],
        inline(convert(item.children ?? [])),
      ]),
    );
  }
  return [{ type: 'table', children: rows }];
}

/** Each run of spaces with a line break in it becomes one space. Runs are found whole, so a long one is quick. */
const oneLine = (value: string) => value.replace(/\s+/g, (run) => (run.includes('\n') ? ' ' : run));

/** Blocks as one line of inline nodes for a table cell, with `<br>` between blocks and list items. */
function inline(blocks: MdNode[]): MdNode[] {
  const lines = blocks.flatMap(lineOf);
  for (const node of lines.flat()) {
    walk(node, (child) => {
      if (child.type === 'break') Object.assign(child, text(' '));
      else if ((child.type === 'text' || child.type === 'inlineCode') && child.value) child.value = oneLine(child.value);
    });
  }
  return lines.flatMap((line, i) => (i > 0 ? [{ type: 'html', value: '<br>' }, ...line] : line));
}

/** The lines a block makes in a table cell: a paragraph is one, a list one per item, marked as in Markdown. */
function lineOf(block: MdNode): MdNode[][] {
  if (block.type === 'paragraph') return [block.children ?? []];
  if (block.type === 'code') return [[inlineCode(oneLine(block.value ?? ''))]];
  if (block.type === 'list') {
    return (block.children ?? []).flatMap((item, i) => {
      const [first = [], ...rest] = (item.children ?? []).flatMap(lineOf);
      return [[text(block.ordered ? `${i + 1}. ` : '- '), ...first], ...rest];
    });
  }
  if (block.type === 'blockquote' || block.type === 'lgElement') return (block.children ?? []).flatMap(lineOf);
  if (block.type === 'html') return [[block]];
  const words = mdText(block);
  return words ? [[text(words)]] : [];
}
