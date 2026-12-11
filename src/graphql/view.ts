import { descriptionBlocks, list, oneLine } from '../api/blocks.ts';
import { pageListBlocks, type OverviewItem } from '../api/overview.ts';
import type { ReaderLinks } from '../api/reader.ts';
import { cutNote, cutShort, MAX_NESTING, MAX_PRINTED, printed, type Cut } from '../limits.ts';
import { codeNode } from '../markdown/code.ts';
import { fileMarkdown, madeHeading, withCopy, type ExpandContext } from '../markdown/expand.ts';
import { el, inlineCode, paragraph, strong, text, type MdNode } from '../markdown/nodes.ts';
import { isSafeUrl } from '../markdown/snippet.ts';
import { tryItJson } from '../openapi/try-it.ts';
import { icons } from '../theme/icons.ts';
import type { GqlExample } from './examples.ts';
import {
  BUILT_IN_SCALARS,
  isRequired,
  namedType,
  OPERATION_KINDS,
  typeText,
  type GqlEnumValue,
  type GqlField,
  type GqlInputValue,
  type GqlKind,
  type GqlSchema,
  type GqlType,
  type GqlTypeRef,
  type OperationKind,
} from './model.ts';

/*
 * What GraphQL pages show. An operation's page: its signature, such as
 * `book(id: ID!): Book`, a notice when it is deprecated, its description, its arguments, the type
 * it returns with that type's fields, its examples, and the "Try it" panel. A type's page: what
 * kind of type it is, its fields or values or members, what it implements, and where it is used.
 * The folder's own page lists them all.
 *
 * Text from the file is shown as text: names in text and code nodes, descriptions as Markdown
 * with any HTML shown as text and only safe links kept, examples as code. A type's name links to
 * its page when types have pages, in the page and in its Markdown copy.
 */

/** What drawing a page needs. */
export interface View {
  schema: GqlSchema;
  /** The pages' slugs: each operation's by its kind and field name, each type's by its name (only when types have pages). */
  slugs: Slugs;
  links: ReaderLinks;
  context: ExpandContext;
}

/** The slugs of an entry's pages. */
export interface Slugs {
  operations: Map<OperationKind, Map<string, string>>;
  types: Map<string, string>;
}

/** The words for each kind of operation. */
export const KIND_WORDS: Record<OperationKind, { one: string; many: string; title: string; folder: string }> = {
  query: { one: 'query', many: 'queries', title: 'Queries', folder: 'queries' },
  mutation: { one: 'mutation', many: 'mutations', title: 'Mutations', folder: 'mutations' },
  subscription: { one: 'subscription', many: 'subscriptions', title: 'Subscriptions', folder: 'subscriptions' },
};

/** The keyword GraphQL writes before each kind of type, and what to call it in a sentence, alone and after "a" or "an". */
const TYPE_WORDS: Record<GqlKind, { keyword: string; name: string; a: string }> = {
  OBJECT: { keyword: 'type', name: 'object type', a: 'an object type' },
  INTERFACE: { keyword: 'interface', name: 'interface', a: 'an interface' },
  UNION: { keyword: 'union', name: 'union', a: 'a union' },
  ENUM: { keyword: 'enum', name: 'enum', a: 'an enum' },
  INPUT_OBJECT: { keyword: 'input', name: 'input type', a: 'an input type' },
  SCALAR: { keyword: 'scalar', name: 'scalar', a: 'a scalar' },
};

// ---- Small parts ---------------------------------------------------------------------------------

/** A type as GraphQL writes it, such as `[Book!]!`, as code, linked to the type's page when it has one. */
function typeRef(ref: GqlTypeRef, view: View): MdNode {
  const slug = view.slugs.types.get(namedType(ref));
  const code = inlineCode(typeText(ref));
  return slug === undefined ? code : { type: 'link', url: view.links.to(slug), position: view.context.position, children: [code] };
}

/** A type's name in running text inside code, such as a signature, linked to its page when it has one. */
function typeInCode(ref: GqlTypeRef, view: View): MdNode {
  const slug = view.slugs.types.get(namedType(ref));
  const words = text(typeText(ref));
  return slug === undefined ? words : { type: 'link', url: view.links.to(slug), position: view.context.position, children: [words] };
}

/** A small tag after a name, such as "required"; the Markdown copy has it in brackets. */
function tag(kind: 'required' | 'deprecated'): MdNode[] {
  return [text(' '), withCopy(el('span', { className: ['type-tag', `type-tag-${kind}`] }, [text(kind)]), [text(`(${kind})`)])];
}

/** Why something is deprecated, starting "Deprecated:". */
function deprecationBlocks(reason: string | undefined, view: View): MdNode[] {
  const blocks = fileMarkdown(reason ?? 'No longer supported', view.context, view.schema.file);
  const [first] = blocks;
  if (first?.type !== 'paragraph') return [paragraph([strong('Deprecated:')]), ...blocks];
  first.children = [strong('Deprecated:'), text(' '), ...(first.children ?? [])];
  return blocks;
}

/** A list whose items are blocks: tight when each item is one line, else with each block its own paragraph. */
function itemList(items: MdNode[][]): MdNode {
  const made = list(items);
  if (items.some((item) => item.length > 1)) {
    made.spread = true;
    for (const item of made.children ?? []) item.spread = true;
  }
  return made;
}

/** A callout at the top of a page whose operation or field is deprecated. */
function deprecatedNotice(what: string, reason: string | undefined, view: View): MdNode {
  const words = `This ${what} is deprecated: it may be removed in a later version of the API.`;
  const why = reason !== undefined && reason !== 'No longer supported' ? fileMarkdown(reason, view.context, view.schema.file) : [];
  const notice = el('div', { className: ['callout', 'callout-warn', 'api-deprecated'], role: 'note' }, [
    { type: 'html', value: `<span class="callout-icon">${icons.warn}</span>` },
    el('div', { className: ['callout-content'] }, [el('p', { className: ['callout-title'] }, [text('Deprecated')]), paragraph([text(words)]), ...why]),
  ]);
  return withCopy(notice, [{ type: 'blockquote', children: [paragraph([strong('Deprecated')]), paragraph([text(words)]), ...structuredClone(why)] }]);
}

/** An argument or input field as GraphQL writes it in a signature: `first: Int = 20`. */
function inputText(value: GqlInputValue): string {
  return `${value.name}: ${typeText(value.type)}${value.defaultValue === undefined ? '' : ` = ${oneLine(value.defaultValue)}`}`;
}

/** An operation's signature as text: `books(genre: Genre, first: Int = 20): [Book!]!`. */
export function signatureText(field: GqlField): string {
  const args = field.args.map(inputText).join(', ');
  return `${field.name}${args ? `(${args})` : ''}: ${typeText(field.type)}`;
}

/** The line at the top of an operation's page: its kind, then its signature, with types linked. */
function signature(kind: OperationKind, field: GqlField, view: View): MdNode {
  const parts: MdNode[] = [text(field.name)];
  if (field.args.length > 0) {
    parts.push(text('('));
    field.args.forEach((arg, i) => {
      if (i > 0) parts.push(text(', '));
      parts.push(text(`${arg.name}: `), typeInCode(arg.type, view));
      if (arg.defaultValue !== undefined) parts.push(text(` = ${oneLine(arg.defaultValue)}`));
    });
    parts.push(text(')'));
  }
  parts.push(text(': '), typeInCode(field.type, view));
  const line = el('p', { className: ['api-endpoint'] }, [
    el('span', { className: ['api-method'] }, [text(kind)]),
    text(' '),
    el('code', { className: ['api-path'] }, parts),
  ]);
  return withCopy(line, [paragraph([text(`${kind.charAt(0).toUpperCase()}${kind.slice(1)}: `), inlineCode(signatureText(field))])]);
}

/** One argument or input field, as an item of a list: its name, type, tags, description, default and deprecation. */
function inputItem(value: GqlInputValue, view: View): MdNode[] {
  const words: MdNode[] = [inlineCode(value.name), text(': '), typeRef(value.type, view)];
  if (isRequired(value)) words.push(...tag('required'));
  if (value.deprecated) words.push(...tag('deprecated'));
  const blocks: MdNode[] = [paragraph(words)];
  blocks.push(...descriptionBlocks(value.description, view.context, view.schema.file));
  if (value.defaultValue !== undefined) blocks.push(paragraph([text('Default: '), inlineCode(oneLine(value.defaultValue))]));
  if (value.deprecated) blocks.push(...deprecationBlocks(value.deprecationReason, view));
  return blocks;
}

/** One field of an object or interface, as an item of a list, with its arguments under it. */
function fieldItem(field: GqlField, view: View): MdNode[] {
  const words: MdNode[] = [inlineCode(field.name), text(': '), typeRef(field.type, view)];
  if (field.deprecated) words.push(...tag('deprecated'));
  const blocks: MdNode[] = [paragraph(words)];
  blocks.push(...descriptionBlocks(field.description, view.context, view.schema.file));
  if (field.args.length > 0) blocks.push(paragraph([text('Arguments:')]), itemList(field.args.map((arg) => inputItem(arg, view))));
  if (field.deprecated) blocks.push(...deprecationBlocks(field.deprecationReason, view));
  return blocks;
}

function enumItem(value: GqlEnumValue, view: View): MdNode[] {
  const words: MdNode[] = [inlineCode(value.name)];
  if (value.deprecated) words.push(...tag('deprecated'));
  const blocks: MdNode[] = [paragraph(words)];
  blocks.push(...descriptionBlocks(value.description, view.context, view.schema.file));
  if (value.deprecated) blocks.push(...deprecationBlocks(value.deprecationReason, view));
  return blocks;
}

/** A list of types by name, each linked to its page when it has one. */
function typeList(names: string[], view: View): MdNode {
  return list(names.map((name) => [paragraph([typeRef({ kind: 'NAMED', name }, view)])]));
}

/** What a type holds: its fields, input fields, values or members. Headings are `depth` deep. */
function typeContent(type: GqlType, depth: number, view: View): MdNode[] {
  const heading = (words: string) => madeHeading(depth, [text(words)], view.context);
  switch (type.kind) {
    case 'OBJECT':
    case 'INTERFACE':
      return type.fields.length > 0 ? [heading('Fields'), itemList(type.fields.map((field) => fieldItem(field, view)))] : [];
    case 'INPUT_OBJECT': {
      if (type.inputFields.length === 0) return [];
      const blocks: MdNode[] = [heading('Fields')];
      if (type.oneOf) blocks.push(paragraph([text('Give exactly one of these fields.')]));
      blocks.push(itemList(type.inputFields.map((field) => inputItem(field, view))));
      return blocks;
    }
    case 'ENUM':
      return type.enumValues.length > 0 ? [heading('Values'), itemList(type.enumValues.map((value) => enumItem(value, view)))] : [];
    case 'UNION':
      return type.possibleTypes.length > 0 ? [heading('Members'), paragraph([text('One of these types:')]), typeList(type.possibleTypes, view)] : [];
    case 'SCALAR':
      return [];
  }
}

// ---- Operation pages -----------------------------------------------------------------------------

/**
 * What the "Try it" panel of an operation needs, written into the page as JSON for
 * assets/try-it.js: where to send, and the example to start with.
 */
export interface GraphQlTryIt {
  kind: 'graphql';
  url: string;
  query: string;
  /** The query's variables as JSON text, `''` when it has none. */
  variables: string;
}

/** What an operation's page shows, besides its title. */
export interface OperationPage {
  kind: OperationKind;
  field: GqlField;
  examples: GqlExample[];
  /** Whether the description is the page's lead, so it isn't shown again. */
  lead: boolean;
  /** The address the "Try it" panel sends to, when it is shown. */
  tryIt?: string;
}

/** The blocks of an operation's page. */
export function operationBlocks(page: OperationPage, view: View): MdNode[] {
  const { kind, field } = page;
  const words = KIND_WORDS[kind];
  const blocks: MdNode[] = [signature(kind, field, view)];
  if (field.deprecated) blocks.push(deprecatedNotice(words.one, field.deprecationReason, view));
  if (!page.lead) blocks.push(...descriptionBlocks(field.description, view.context, view.schema.file));

  if (field.args.length > 0) {
    blocks.push(madeHeading(2, [text('Arguments')], view.context), itemList(field.args.map((arg) => inputItem(arg, view))));
  }

  blocks.push(madeHeading(2, [text(kind === 'subscription' ? 'Each event' : 'Returns')], view.context));
  const returned = view.schema.byName.get(namedType(field.type));
  const about: MdNode[] = [typeRef(field.type, view)];
  if (returned) about.push(text(`, ${TYPE_WORDS[returned.kind].a}`));
  about.push(text('.'));
  blocks.push(paragraph(about));
  if (returned) {
    // What GraphQL says of its own scalars, such as "The `Int` scalar type represents…", isn't news on each page.
    if (!BUILT_IN_SCALARS.has(returned.name)) blocks.push(...descriptionBlocks(returned.description, view.context, view.schema.file));
    blocks.push(...typeContent(returned, 3, view));
  }

  blocks.push(madeHeading(2, [text(page.examples.length > 1 ? 'Examples' : 'Example')], view.context));
  for (const example of page.examples) blocks.push(...exampleBlocks(example, page.examples.length > 1, view));

  const first = page.examples[0];
  if (page.tryIt !== undefined && kind !== 'subscription' && first) {
    // A query or variables cut short to show them wouldn't run, so the panel starts with them empty instead.
    const cut: Cut = {};
    const variables = first.variables === undefined ? '' : printed(first.variables, cut);
    const data: GraphQlTryIt = {
      kind: 'graphql',
      url: page.tryIt,
      query: first.text.length <= MAX_PRINTED ? first.text : '',
      variables: cut.long || cut.deep ? '' : variables,
    };
    // Hidden until the panel's script fills it; text inside <script> is written as it is, and the JSON escapes every `<`.
    const script = el('script', { type: 'application/json', className: ['try-it-data'] }, [text(tryItJson(data))]);
    const panel = el('section', { className: ['try-it'], hidden: true, ariaLabel: 'Try it' }, [script]);
    panel.data = { ...panel.data, tryIt: true };
    blocks.push(withCopy(panel, []));
  }
  return blocks;
}

/** One example: its name when there are several, its description, the request, its variables and a sample answer. */
function exampleBlocks(example: GqlExample, named: boolean, view: View): MdNode[] {
  const { context } = view;
  const blocks: MdNode[] = [];
  if (named) blocks.push(madeHeading(3, [text(example.name)], context));
  blocks.push(...descriptionBlocks(example.description, context, view.schema.file));
  const cut: Cut = {};
  blocks.push(codeNode({ lang: 'graphql', code: cutShort(example.text, cut), lines: [], title: 'Request' }, context.position));
  if (example.variables !== undefined) blocks.push(codeNode({ lang: 'json', code: printed(example.variables, cut), lines: [], title: 'Variables' }, context.position));
  const title = example.kind === 'subscription' ? 'Sample event' : 'Sample response';
  blocks.push(codeNode({ lang: 'json', code: printed(example.response, cut), lines: [], title }, context.position));
  if (cut.deep) {
    (context.apis?.warn ?? context.warn)(`${view.schema.file}: the example ${example.name} is nested more than ${MAX_NESTING} levels deep, so it is cut short there (shown at ${context.at}).`);
  }
  const note = cutNote(cut);
  if (note) blocks.push(paragraph([text(note)]));
  return blocks;
}

// ---- Type pages ----------------------------------------------------------------------------------

/** Where a type is used: by a field, an argument, an input field or a union. */
export interface Use {
  /** The type it is used in, such as `Query`. */
  owner: string;
  /** The field, when it is used by one. */
  field?: string;
  /** The argument of that field, when it is used by one. */
  argument?: string;
  how: 'field' | 'argument' | 'input field' | 'union member';
}

/** Where each type is used, by its name, in the schema's order of types and fields. */
export function usesOf(schema: GqlSchema): Map<string, Use[]> {
  const uses = new Map<string, Use[]>();
  const add = (name: string, use: Use) => {
    const found = uses.get(name);
    if (found) found.push(use);
    else uses.set(name, [use]);
  };
  for (const type of schema.types) {
    for (const field of type.fields) {
      add(namedType(field.type), { owner: type.name, field: field.name, how: 'field' });
      for (const arg of field.args) add(namedType(arg.type), { owner: type.name, field: field.name, argument: arg.name, how: 'argument' });
    }
    for (const field of type.inputFields) add(namedType(field.type), { owner: type.name, field: field.name, how: 'input field' });
    for (const member of type.possibleTypes) if (type.kind === 'UNION') add(member, { owner: type.name, how: 'union member' });
  }
  return uses;
}

/** The blocks of a type's page. */
export function typeBlocks(type: GqlType, uses: Use[], lead: boolean, view: View): MdNode[] {
  const { context } = view;
  const keyword = TYPE_WORDS[type.kind].keyword;
  let head = type.name;
  if (type.interfaces.length > 0) head += ` implements ${type.interfaces.join(' & ')}`;
  if (type.kind === 'UNION' && type.possibleTypes.length > 0) head += ` = ${type.possibleTypes.join(' | ')}`;
  if (type.oneOf) head += ' @oneOf';
  const line = el('p', { className: ['api-endpoint'] }, [el('span', { className: ['api-method'] }, [text(keyword)]), text(' '), el('code', { className: ['api-path'] }, [text(head)])]);
  const blocks: MdNode[] = [withCopy(line, [paragraph([inlineCode(`${keyword} ${head}`)])])];
  if (!lead) blocks.push(...descriptionBlocks(type.description, context, view.schema.file));
  if (type.specifiedBy !== undefined && /^https?:/i.test(type.specifiedBy) && isSafeUrl(type.specifiedBy)) {
    blocks.push(paragraph([text('Specified by '), { type: 'link', url: type.specifiedBy, position: context.position, children: [text(type.specifiedBy)] }, text('.')]));
  }
  blocks.push(...typeContent(type, 2, view));
  if (type.interfaces.length > 0) blocks.push(madeHeading(2, [text('Implements')], context), typeList(type.interfaces, view));
  if (type.kind === 'INTERFACE' && type.possibleTypes.length > 0) {
    blocks.push(madeHeading(2, [text('Implemented by')], context), typeList(type.possibleTypes, view));
  }
  if (uses.length > 0) blocks.push(madeHeading(2, [text('Used by')], context), list(uses.map((use) => [paragraph(useWords(use, view))])));
  return blocks;
}

/** A place a type is used, as its schema coordinate, such as `Query.book(id:)`, linked to the page that shows it. */
function useWords(use: Use, view: View): MdNode[] {
  const coordinate = `${use.owner}${use.field === undefined ? '' : `.${use.field}`}${use.argument === undefined ? '' : `(${use.argument}:)`}`;
  const kind = OPERATION_KINDS.find((candidate) => view.schema.roots[candidate] === use.owner);
  const slug = kind !== undefined && use.field !== undefined ? view.slugs.operations.get(kind)?.get(use.field) : view.slugs.types.get(use.owner);
  const code = inlineCode(coordinate);
  const linked = slug === undefined ? code : { type: 'link', url: view.links.to(slug), position: view.context.position, children: [code] };
  return [linked, text(` (${kind !== undefined && use.how === 'field' ? KIND_WORDS[kind].one : use.how})`)];
}

// ---- The folder's own page -----------------------------------------------------------------------

/** The folder's own page: the schema's description, where queries are sent, and a link to every page. */
export function overviewBlocks(options: { lead: boolean; tryIt?: string }, view: View): MdNode[] {
  const { schema, context } = view;
  const blocks: MdNode[] = [];
  if (!options.lead) blocks.push(...descriptionBlocks(schema.description, context, schema.file));
  if (options.tryIt !== undefined) blocks.push(paragraph([text('Endpoint: '), inlineCode(options.tryIt), text('.')]));
  for (const kind of OPERATION_KINDS) {
    const slugs = view.slugs.operations.get(kind);
    const root = schema.byName.get(schema.roots[kind] ?? '');
    if (!root || !slugs || slugs.size === 0) continue;
    const items: OverviewItem[] = root.fields.flatMap((field) => {
      const slug = slugs.get(field.name);
      return slug === undefined ? [] : [{ title: field.name, slug, code: typeText(field.type), marks: field.deprecated ? ['deprecated'] : [] }];
    });
    blocks.push(...pageListBlocks(KIND_WORDS[kind].title, [{ items }], view.links, context));
  }
  if (view.slugs.types.size > 0) {
    const items: OverviewItem[] = [];
    for (const [name, slug] of view.slugs.types) {
      const type = schema.byName.get(name);
      if (type) items.push({ title: name, slug, marks: [TYPE_WORDS[type.kind].name] });
    }
    blocks.push(...pageListBlocks('Types', [{ items }], view.links, context));
  }
  return blocks;
}

/** What to call a type's kind in a sentence, such as "input type". */
export function kindName(type: GqlType): string {
  return TYPE_WORDS[type.kind].name;
}
