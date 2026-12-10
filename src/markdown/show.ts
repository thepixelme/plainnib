import type { EsNode } from './nodes.ts';

/*
 * The condition of `<show when={…}>`, read from its parsed expression and never run. It may use
 * only `props.name`, text in quotes, `===`, `!==`, `&&`, `||`, `!` and brackets. `<show when>` and
 * `props` are borrowed from Fumadocs' Remark Show (MIT), whose `when` runs as code; this strict
 * reader is ours.
 */

/** What `when` may use, for messages. */
export const WHEN_PARTS = 'props.name, text in quotes, ===, !==, &&, ||, ! and brackets';

/** `{props.name}` in a page's title or description, written exactly so, which takes the page's value. */
export const PROP_IN_TEXT = /\{props\.([A-Za-z_$][\w$]*)\}/g;

/** Names in quotes, joined as words: `"a"`, `"a" and "b"`, `"a", "b" and "c"`. */
export function listed(names: string[]): string {
  const quoted = names.map((name) => `"${name}"`);
  return quoted.length > 1 ? `${quoted.slice(0, -1).join(', ')} and ${quoted.at(-1)}` : (quoted[0] ?? '');
}

/**
 * Says that a page asks for a value it doesn't have. `subject` is what asks, such as
 * `{props.framework}`, and `names` are the values the page has, from the `[name]` folders it sits in.
 */
export function missingValue(subject: string, name: string, names: string[]): string {
  if (names.length === 0) {
    return (
      `${subject} asks for the value "${name}", but this page isn't inside a [name] folder, so it has no values. ` +
      `Values come from the folders a page sits in, such as [${name}]/.`
    );
  }
  return (
    `${subject} asks for the value "${name}", but this page has only ${listed(names)}. ` +
    `Each is named after its folder, without the brackets: [${names[0]}]/ gives props.${names[0]}.`
  );
}

/** A part of `when` that isn't allowed, and why. */
export class NotAllowed extends Error {
  readonly node: EsNode;
  constructor(node: EsNode, message: string) {
    super(message);
    this.node = node;
  }
}

/** The name in an expression that is exactly `props.name`. */
export function propName(node: EsNode | undefined): string | undefined {
  if (node?.type !== 'MemberExpression' || node.computed) return undefined;
  if (node.object?.type !== 'Identifier' || node.object.name !== 'props') return undefined;
  return node.property?.type === 'Identifier' ? node.property.name : undefined;
}

type Value = string | boolean;
const isTrue = (value: Value) => value !== '' && value !== false;
const isText = (node: EsNode | undefined) => node?.type === 'Literal' && typeof node.value === 'string';

/** A node without the brackets around it, which the parser keeps as nodes of their own. */
function unwrap(node: EsNode): EsNode {
  let inner = node;
  while (inner.type === 'ParenthesizedExpression' && inner.expression) inner = inner.expression;
  return inner;
}

/** `!`, `&&`, `||`, `===` or `!==`: allowed in `when`, but not as a side of a comparison. */
const isCondition = (node: EsNode) =>
  (node.type === 'UnaryExpression' && node.operator === '!') ||
  (node.type === 'LogicalExpression' && (node.operator === '&&' || node.operator === '||')) ||
  (node.type === 'BinaryExpression' && (node.operator === '===' || node.operator === '!=='));

/**
 * Whether a `<show>`'s condition holds. `valueOf` gives the page's value for a name, and throws when
 * the page has none. Both sides of `&&` and `||` are read, so a mistake on either side stops every
 * variant's build, not only some. A part that isn't allowed throws `NotAllowed`; `source` is the
 * text the expression's offsets point into, for quoting it.
 */
export function readWhen(expression: EsNode, source: string, valueOf: (name: string, node: EsNode) => string): boolean {
  const read = (written: EsNode): Value => {
    const node = unwrap(written);
    switch (node.type) {
      case 'Literal':
        if (typeof node.value === 'string') return node.value;
        break;
      case 'MemberExpression': {
        const name = propName(node);
        if (name !== undefined) return valueOf(name, node);
        break;
      }
      case 'UnaryExpression':
        if (node.operator === '!' && node.argument) return !isTrue(read(node.argument));
        break;
      case 'LogicalExpression':
        if ((node.operator === '&&' || node.operator === '||') && node.left && node.right) {
          const left = isTrue(read(node.left));
          const right = isTrue(read(node.right));
          return node.operator === '&&' ? left && right : left || right;
        }
        break;
      case 'BinaryExpression':
        if ((node.operator === '===' || node.operator === '!==') && node.left && node.right) return compare(node, unwrap(node.left), unwrap(node.right));
        break;
    }
    throw new NotAllowed(node, notAllowed(node, source));
  };

  const compare = (node: EsNode, left: EsNode, right: EsNode): boolean => {
    // A side `when` can't use anywhere is named; one it can use elsewhere, such as `!props.a`, can't be compared.
    for (const side of [left, right]) {
      if (propName(side) === undefined && !isText(side) && !isCondition(side)) throw new NotAllowed(side, notAllowed(side, source));
    }
    const name = propName(left) ?? propName(right);
    const text = isText(left) ? left : isText(right) ? right : undefined;
    if (name === undefined || !text) {
      throw new NotAllowed(node, `can't use ${quote(node, source)}: === and !== compare one props.name with one text in quotes, such as props.framework === 'astro'`);
    }
    const same = valueOf(name, propName(left) === undefined ? right : left) === text.value;
    return node.operator === '===' ? same : !same;
  };

  return isTrue(read(expression));
}

/** Says which part of `when` isn't allowed, as "can't use …". */
function notAllowed(node: EsNode, source: string): string {
  const part = quote(node, source);
  switch (node.type) {
    case 'Literal':
      if (typeof node.value === 'number') return `can't use the number ${part}; write text in quotes, such as '${part}'`;
      if (node.regex !== undefined) return `can't use the regular expression ${part}`;
      return `can't use ${part}, which isn't text in quotes`;
    case 'TemplateLiteral':
      return `can't use the template ${part}; write text in 'quotes' or "quotes"`;
    case 'Identifier':
      return node.name === 'props' ? "can't use props on its own; name one value, such as props.framework" : `can't use the variable ${part}`;
    case 'MemberExpression': {
      const name = node.property?.type === 'Literal' && typeof node.property.value === 'string' ? node.property.value : undefined;
      if (node.computed && node.object?.type === 'Identifier' && node.object.name === 'props' && name !== undefined && /^[A-Za-z_$][\w$]*$/.test(name)) {
        return `can't use ${part}; write props.${name}`;
      }
      return `can't use ${part}; only props.name can be read, such as props.framework`;
    }
    case 'CallExpression':
    case 'NewExpression':
    case 'TaggedTemplateExpression':
      return `can't use ${part}, which calls a function`;
    case 'ArrowFunctionExpression':
    case 'FunctionExpression':
      return `can't use ${part}, which is a function`;
    case 'BinaryExpression':
    case 'LogicalExpression':
    case 'UnaryExpression':
    case 'AssignmentExpression':
    case 'UpdateExpression':
      if (node.operator === '==' || node.operator === '!=') return `can't use ${node.operator} in ${part}; write ${node.operator}= instead`;
      return `can't use ${node.operator ?? 'the operator'} in ${part}`;
    default:
      return `can't use ${part}`;
  }
}

/** The part as written, on one line and cut short when long. */
function quote(node: EsNode, source: string): string {
  const written = node.start !== undefined && node.end !== undefined ? source.slice(node.start, node.end) : '';
  const line = written.replace(/\s+/g, ' ').trim() || node.type;
  return line.length > 60 ? `${line.slice(0, 57)}...` : line;
}
