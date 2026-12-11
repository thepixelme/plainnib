import { MAX_NESTING, TOO_DEEP } from '../limits.ts';
import type { PyExpr } from './model.ts';

/*
 * Expressions from griffe's JSON as Python source: an annotation such as `list[Point] | None`, a
 * base class, a decorator or a default value. griffe writes each as source text or as a tree of
 * objects naming their class in `cls`, such as `ExprSubscript` with its `left` and `slice`, and
 * this writes the tree back as Python would, with brackets only where the order of operations
 * needs them. Names, and dotted names such as `typing.Optional`, come out as parts of their own,
 * so a page can link each to the page that shows it.
 */

/** A piece of an expression: text, or a name (perhaps dotted) that may stand for something in the package. */
export type ExprPart = string | { name: string };

/** The expression classes griffe 2.x writes. */
export const EXPRESSION_CLASSES = new Set([
  'ExprAttribute', 'ExprBinOp', 'ExprBoolOp', 'ExprCall', 'ExprCompare', 'ExprComprehension', 'ExprConstant', 'ExprDict',
  'ExprDictComp', 'ExprExtSlice', 'ExprFormatted', 'ExprGeneratorExp', 'ExprIfExp', 'ExprInterpolation', 'ExprJoinedStr',
  'ExprKeyword', 'ExprVarPositional', 'ExprVarKeyword', 'ExprLambda', 'ExprList', 'ExprListComp', 'ExprName', 'ExprNamedExpr',
  'ExprParameter', 'ExprSet', 'ExprSetComp', 'ExprSlice', 'ExprSubscript', 'ExprTemplateStr', 'ExprTuple', 'ExprUnaryOp',
  'ExprAwait', 'ExprYield', 'ExprYieldFrom',
]);

// How tightly each kind of expression binds, as Python orders its operators: a part binding less
// tightly than where it stands needs brackets, as `(a + b) * c` does.
const NONE = 0;
const LAMBDA = 1;
const IF_ELSE = 2;
const OR = 3;
const AND = 4;
const NOT = 5;
const COMPARE = 6;
const BINARY: Record<string, number> = { '|': 7, '^': 8, '&': 9, '<<': 10, '>>': 10, '+': 11, '-': 11, '*': 12, '/': 12, '//': 12, '%': 12, '@': 12, '**': 14 };
const UNARY = 13;
const AWAIT = 15;
const CALL = 16;
const ATOM = 17;

type Node = Exclude<PyExpr, string>;
const isNode = (value: unknown): value is Node => typeof value === 'object' && value !== null && typeof (value as { cls?: unknown }).cls === 'string';
const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const stringOf = (value: unknown): string => (typeof value === 'string' ? value : '');

/** How tightly an expression binds. */
function precedence(expr: unknown): number {
  if (!isNode(expr)) return ATOM;
  switch (expr.cls) {
    case 'ExprLambda':
      return LAMBDA;
    case 'ExprIfExp':
      return IF_ELSE;
    case 'ExprBoolOp':
      return expr.operator === 'and' ? AND : OR;
    case 'ExprUnaryOp':
      return expr.operator === 'not' ? NOT : UNARY;
    case 'ExprCompare':
      return COMPARE;
    case 'ExprBinOp':
      return BINARY[stringOf(expr.operator)] ?? CALL;
    case 'ExprAwait':
      return AWAIT;
    case 'ExprCall':
    case 'ExprSubscript':
    case 'ExprAttribute':
      return CALL;
    case 'ExprTuple':
      return expr.implicit === true ? NONE : ATOM;
    case 'ExprYield':
    case 'ExprYieldFrom':
    case 'ExprVarPositional':
    case 'ExprVarKeyword':
    case 'ExprKeyword':
    case 'ExprComprehension':
    case 'ExprSlice':
    case 'ExprExtSlice':
      return NONE;
    case 'ExprGeneratorExp':
      return expr.implicit === true ? NONE : ATOM;
    default:
      return ATOM;
  }
}

/**
 * The expression as Python source, in pieces, with each name a piece of its own. `depth` is how
 * deep inside another expression this one is, for one written as a part of another, so that
 * nesting is counted from the top whichever way it is reached.
 */
export function exprParts(expr: PyExpr, depth = 0): ExprPart[] {
  const parts: ExprPart[] = [];
  const add = (piece: string) => {
    const last = parts.at(-1);
    if (typeof last === 'string') parts[parts.length - 1] = last + piece;
    else parts.push(piece);
  };

  /** Writes `expr` where it binds as tightly as `outer`, on the left or right side of an operator. */
  const write = (expr: unknown, depth: number, outer = NONE, left = false): void => {
    if (typeof expr === 'string') return add(expr);
    if (!isNode(expr)) return;
    if (depth >= MAX_NESTING) return add(TOO_DEEP);
    const own = precedence(expr);
    const leftAssociative = (expr.cls === 'ExprBinOp' && expr.operator !== '**') || expr.cls === 'ExprBoolOp';
    const rightAssociative = (expr.cls === 'ExprBinOp' && expr.operator === '**') || expr.cls === 'ExprIfExp';
    const brackets = own < outer || (own === outer && outer !== NONE && ((leftAssociative && !left) || (rightAssociative && left)));
    if (brackets) add('(');
    node(expr, depth + 1);
    if (brackets) add(')');
  };
  const join = (items: unknown[], depth: number, separator = ', ', outer = NONE) => {
    items.forEach((item, i) => {
      if (i > 0) add(separator);
      write(item, depth, outer);
    });
  };
  /** A name, or a dotted chain of names, as one piece. */
  const name = (expr: Node): string | undefined => {
    if (expr.cls === 'ExprName') return stringOf(expr.name);
    if (expr.cls !== 'ExprAttribute') return undefined;
    const names = listOf(expr.values).map((value) => (typeof value === 'string' ? value : isNode(value) && value.cls === 'ExprName' ? stringOf(value.name) : undefined));
    return names.every((part) => part !== undefined && /^[\p{L}\p{N}_]+$/u.test(part)) ? names.join('.') : undefined;
  };

  const node = (expr: Node, depth: number): void => {
    const whole = name(expr);
    if (whole !== undefined) {
      parts.push({ name: whole });
      return;
    }
    switch (expr.cls) {
      case 'ExprAttribute':
        listOf(expr.values).forEach((value, i) => {
          if (i > 0) add('.');
          write(value, depth, CALL, i === 0);
        });
        return;
      case 'ExprBinOp': {
        const operator = stringOf(expr.operator);
        const own = precedence(expr);
        write(expr.left, depth, own, true);
        add(` ${operator} `);
        // A unary operator on the right of `**` binds less tightly, yet needs no brackets: `a ** -b`.
        const unaryRight = operator === '**' && isNode(expr.right) && expr.right.cls === 'ExprUnaryOp';
        write(expr.right, depth, unaryRight ? UNARY : own, false);
        return;
      }
      case 'ExprBoolOp': {
        const own = precedence(expr);
        listOf(expr.values).forEach((value, i) => {
          if (i > 0) add(` ${stringOf(expr.operator)} `);
          write(value, depth, own, i === 0);
        });
        return;
      }
      case 'ExprCall':
        write(expr.function, depth, CALL, true);
        add('(');
        join(listOf(expr.arguments), depth);
        add(')');
        return;
      case 'ExprCompare': {
        write(expr.left, depth, COMPARE, true);
        const operators = listOf(expr.operators);
        listOf(expr.comparators).forEach((comparator, i) => {
          add(` ${stringOf(operators[i])} `);
          write(comparator, depth, COMPARE, false);
        });
        return;
      }
      case 'ExprComprehension':
        add(expr.is_async === true ? 'async for ' : 'for ');
        write(expr.target, depth);
        add(' in ');
        write(expr.iterable, depth, OR, true);
        for (const condition of listOf(expr.conditions)) {
          add(' if ');
          write(condition, depth, OR, true);
        }
        return;
      case 'ExprConstant':
        add(stringOf(expr.value));
        return;
      case 'ExprDict': {
        add('{');
        const values = listOf(expr.values);
        listOf(expr.keys).forEach((key, i) => {
          if (i > 0) add(', ');
          if (key === null) add('**');
          else {
            write(key, depth);
            add(': ');
          }
          write(values[i], depth);
        });
        add('}');
        return;
      }
      case 'ExprDictComp':
        add('{');
        if (expr.value === null || expr.value === undefined) {
          add('**');
          write(expr.key, depth);
        } else {
          write(expr.key, depth);
          add(': ');
          write(expr.value, depth);
        }
        add(' ');
        join(listOf(expr.generators), depth, ' ');
        add('}');
        return;
      case 'ExprExtSlice':
        join(listOf(expr.dims), depth);
        return;
      case 'ExprFormatted':
      case 'ExprInterpolation':
        add('{');
        write(expr.value, depth);
        if (typeof expr.conversion === 'string' && expr.conversion) add(`!${expr.conversion}`);
        if (Array.isArray(expr.format_spec) && expr.format_spec.length > 0) {
          add(':');
          for (const spec of expr.format_spec) write(spec, depth);
        }
        add('}');
        return;
      case 'ExprJoinedStr':
      case 'ExprTemplateStr':
        add(expr.cls === 'ExprJoinedStr' ? 'f"' : 't"');
        for (const value of listOf(expr.values)) {
          if (typeof value === 'string') add(value.replaceAll('\\', '\\\\').replaceAll('"', '\\"').replaceAll('{', '{{').replaceAll('}', '}}'));
          else write(value, depth);
        }
        add('"');
        return;
      case 'ExprGeneratorExp':
      case 'ExprListComp':
      case 'ExprSetComp': {
        const [open, close] = expr.cls === 'ExprListComp' ? ['[', ']'] : expr.cls === 'ExprSetComp' ? ['{', '}'] : expr.implicit === true ? ['', ''] : ['(', ')'];
        add(open);
        write(expr.element, depth);
        add(' ');
        join(listOf(expr.generators), depth, ' ');
        add(close);
        return;
      }
      case 'ExprIfExp':
        write(expr.body, depth, IF_ELSE, true);
        add(' if ');
        write(expr.test, depth, IF_ELSE + 1);
        add(' else ');
        write(expr.orelse, depth, IF_ELSE, false);
        return;
      case 'ExprKeyword':
        add(`${stringOf(expr.name)}=`);
        write(expr.value, depth);
        return;
      case 'ExprVarPositional':
        add('*');
        write(expr.value, depth, CALL);
        return;
      case 'ExprVarKeyword':
        add('**');
        write(expr.value, depth, CALL);
        return;
      case 'ExprLambda': {
        add('lambda');
        const parameters = listOf(expr.parameters).filter(isNode);
        if (parameters.length > 0) add(' ');
        // The defaults are written as parts of this expression, nested as deep as it is.
        const items = parameters.map((parameter) => ({ name: stringOf(parameter.name), kind: stringOf(parameter.kind), default: parameter.default }));
        add(parameterItems(items, depth).join(', '));
        add(': ');
        write(expr.body, depth, LAMBDA);
        return;
      }
      case 'ExprList':
        add('[');
        join(listOf(expr.elements), depth);
        add(']');
        return;
      case 'ExprSet':
        add('{');
        join(listOf(expr.elements), depth);
        add('}');
        return;
      case 'ExprNamedExpr':
        add('(');
        write(expr.target, depth);
        add(' := ');
        write(expr.value, depth);
        add(')');
        return;
      case 'ExprParameter':
        add(stringOf(expr.name));
        return;
      case 'ExprSlice':
        if (expr.lower !== null && expr.lower !== undefined) write(expr.lower, depth);
        add(':');
        if (expr.upper !== null && expr.upper !== undefined) write(expr.upper, depth);
        if (expr.step !== null && expr.step !== undefined) {
          add(':');
          write(expr.step, depth);
        }
        return;
      case 'ExprSubscript':
        write(expr.left, depth, CALL, true);
        add('[');
        write(expr.slice, depth);
        add(']');
        return;
      case 'ExprTuple': {
        const elements = listOf(expr.elements);
        if (elements.length === 0) return add('()');
        if (expr.implicit !== true) add('(');
        join(elements, depth);
        if (elements.length === 1) add(',');
        if (expr.implicit !== true) add(')');
        return;
      }
      case 'ExprUnaryOp': {
        const operator = stringOf(expr.operator);
        add(operator === 'not' ? 'not ' : operator);
        write(expr.value, depth, precedence(expr));
        return;
      }
      case 'ExprAwait':
        add('await ');
        write(expr.value, depth, CALL);
        return;
      case 'ExprYield':
        add('yield');
        if (expr.value !== null && expr.value !== undefined) {
          add(' ');
          write(expr.value, depth);
        }
        return;
      case 'ExprYieldFrom':
        add('yield from ');
        write(expr.value, depth);
        return;
      default:
        // A class griffe 2.x doesn't write: the dump's reader has warned about it.
        add(TOO_DEEP);
    }
  };

  write(expr, depth);
  return parts;
}

/** The expression as Python source. `depth` is as for `exprParts`. */
export function exprText(expr: PyExpr, depth = 0): string {
  return exprParts(expr, depth)
    .map((part) => (typeof part === 'string' ? part : part.name))
    .join('');
}

/**
 * Parameters as a `def` or `lambda` writes them between its brackets, each an item of the list:
 * `x`, `/`, `y=1`, `*args`, `z`, `**kw`, with `/` after the last positional-only one and `*`
 * before the first keyword-only one when no `*args` comes before it. Annotations are given as
 * source text; defaults as source text or expressions. `depth` is how deep the list is inside an
 * expression, such as a `lambda`'s, so its defaults are cut short as deep as the expression's
 * other parts are (see `MAX_NESTING`).
 */
export function parameterItems(parameters: { name: string; kind: string; annotation?: string; default?: unknown }[], depth = 0): string[] {
  const written: string[] = [];
  let starred = false;
  parameters.forEach((parameter, i) => {
    const next = parameters[i + 1];
    let item = parameter.name;
    if (parameter.kind === 'variadic positional') {
      item = `*${item}`;
      starred = true;
    } else if (parameter.kind === 'variadic keyword') {
      item = `**${item}`;
    } else if (parameter.kind === 'keyword-only' && !starred) {
      written.push('*');
      starred = true;
    }
    if (parameter.annotation !== undefined) item += `: ${parameter.annotation}`;
    const variadic = parameter.kind === 'variadic positional' || parameter.kind === 'variadic keyword';
    if (!variadic && parameter.default !== undefined && parameter.default !== null) {
      const shown = typeof parameter.default === 'string' ? parameter.default : exprText(parameter.default as PyExpr, depth);
      item += parameter.annotation === undefined ? `=${shown}` : ` = ${shown}`;
    }
    written.push(item);
    if (parameter.kind === 'positional-only' && next?.kind !== 'positional-only') written.push('/');
  });
  return written;
}
