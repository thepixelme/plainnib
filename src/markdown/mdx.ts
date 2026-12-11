import { posix } from 'node:path';
import remarkGfm from 'remark-gfm';
import remarkMdx from 'remark-mdx';
import remarkParse from 'remark-parse';
import { unified } from 'unified';
import { sourceOf, type Page } from '../content/load.ts';
import type { OpenApiFiles } from '../openapi/site.ts';
import { expandApiOperation } from '../openapi/view.ts';
import type { DataFiles } from '../schema/files.ts';
import { readSchemaFile, schemaPlaceholder, schemaView, schemaViewHtml, schemaViewMarkdown } from '../schema/view.ts';
import { icons } from '../theme/icons.ts';
import { ENGLISH, type Text, type TextKey } from '../theme/text.ts';
import type { ExpandContext, Expander } from './expand.ts';
import { decodeReferences, isAddressAttribute, resolveLink, type LinkTargets, type ResolvedLink } from './links.ts';
import { mathSyntax } from './math-syntax.ts';
import { expandMcpTools } from './mcp-tools.ts';
import { HIGHEST, LOWEST } from '../graph/view.ts';
import type { CalloutType, DataValue, EsNode, MdNode, MdxAttribute, Position, PropValue, Props, TocHeading } from './nodes.ts';
import { el, mdText, paragraph, strong, text, walk } from './nodes.ts';
import type { ComponentUse, ComponentValues, LanguageComponents, OwnComponent } from './own-components.ts';
import { listed, missingValue, NotAllowed, propName, readWhen, WHEN_PARTS } from './show.ts';
import { readTypeTable, typeTableHtml, typeTableMarkdown } from './type-table.ts';
import { isScriptUrl } from '../util.ts';

/*
 * MDX pages are parsed, never run. Each built-in component becomes HTML through the templates
 * below, and plain Markdown for the page's copy. The component names and attributes follow
 * Fumadocs (MIT), so pages can move between the two; the code is ours.
 */

export type AttributeKind = 'text' | 'number' | 'boolean' | 'list' | 'object';

interface ComponentSpec {
  attributes: Record<string, AttributeKind>;
  /** Attributes the component can't do without. */
  required?: string[];
  /** The only components it can hold. */
  holds?: string[];
  /** The component it has to sit in. */
  within?: string;
  /** It holds nothing, and is written `<Name … />`. */
  empty?: boolean;
  /** It becomes ordinary Markdown, headings included, in its own place (see `src/markdown/expand.ts`). */
  expand?: Expander;
  /**
   * Attributes taken and left unread, whatever they hold, such as `items` on `<InlineTOC>`, which
   * Fumadocs pages fill from code. The one exception to attributes holding only plain data.
   */
  ignored?: string[];
}

export const COMPONENTS: Record<string, ComponentSpec> = {
  Callout: { attributes: { type: 'text', title: 'text' } },
  Cards: { attributes: {}, holds: ['Card'] },
  Card: { attributes: { title: 'text', href: 'text', icon: 'text' }, required: ['title'] },
  Steps: { attributes: {}, holds: ['Step'] },
  Step: { attributes: {} },
  Tabs: { attributes: { items: 'list', defaultIndex: 'number', groupId: 'text', persist: 'boolean' }, holds: ['Tab'] },
  Tab: { attributes: { value: 'text', id: 'text' }, within: 'Tabs' },
  Accordions: { attributes: { type: 'text' }, holds: ['Accordion'] },
  Accordion: { attributes: { title: 'text', id: 'text' }, required: ['title'], within: 'Accordions' },
  Files: { attributes: {}, holds: ['Folder', 'File'] },
  Folder: { attributes: { name: 'text', defaultOpen: 'boolean' }, required: ['name'], holds: ['Folder', 'File'] },
  File: { attributes: { name: 'text' }, required: ['name'] },
  // The page's own table of contents, inside the page. Its text is its label.
  InlineTOC: { attributes: {}, ignored: ['items'] },
  TypeTable: { attributes: { type: 'object' }, required: ['type'], empty: true },
  // A type table whose fields TypeScript reads from a file (see `src/markdown/auto-type-table.ts`).
  AutoTypeTable: { attributes: { path: 'text', name: 'text' }, required: ['path', 'name'], empty: true },
  Schema: { attributes: { src: 'text', title: 'text' }, required: ['src'], empty: true },
  McpTools: { attributes: { src: 'text', depth: 'number' }, required: ['src'], empty: true, expand: expandMcpTools },
  // A graph of the site's pages, or one section's, drawn once every page's links are known (see `src/graph/view.ts`).
  GraphView: { attributes: { section: 'text', height: 'number' }, empty: true },
  APIOperation: {
    attributes: { file: 'text', operation: 'text', depth: 'number', tryIt: 'boolean' },
    required: ['file', 'operation'],
    empty: true,
    expand: expandApiOperation,
  },
};

const CALLOUT_TYPES: Record<string, CalloutType> = {
  info: 'info',
  idea: 'idea',
  warn: 'warn',
  warning: 'warn',
  error: 'error',
  success: 'success',
};
/** The string that labels each kind of callout without a title. */
const CALLOUT_LABELS: Record<CalloutType, TextKey> = {
  info: 'callout.note',
  idea: 'callout.tip',
  warn: 'callout.warning',
  error: 'callout.error',
  success: 'callout.success',
};
/** GitHub's alert types, the callout each one becomes, and the string for GitHub's label for it. */
const ALERTS: Record<string, [CalloutType, TextKey]> = {
  NOTE: ['info', 'callout.note'],
  TIP: ['idea', 'callout.tip'],
  IMPORTANT: ['info', 'callout.important'],
  WARNING: ['warn', 'callout.warning'],
  CAUTION: ['error', 'callout.caution'],
};

const isElement = (node: MdNode) => node.type === 'mdxJsxFlowElement' || node.type === 'mdxJsxTextElement';
const isHtmlTag = (name: string) => /^[a-z]/.test(name);
const IMAGE_PATH = /^\.{0,2}\/|\.(?:svg|png|jpe?g|gif|webp|avif|ico)$/i;

/**
 * Marks GitHub alerts (`> [!NOTE]` on a line of its own) as callouts, and takes the marker out.
 * Each is labelled in the page's language, from `strings`.
 */
export function markAlerts(tree: MdNode, strings: Text = ENGLISH): void {
  walk(tree, (node) => {
    if (node.type !== 'blockquote') return;
    const first = node.children?.[0];
    const text = first?.type === 'paragraph' ? first.children?.[0] : undefined;
    if (!first?.children || text?.type !== 'text' || !text.value) return;
    const match = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*(?:\r?\n|$)/i.exec(text.value);
    const alert = match?.[1] ? ALERTS[match[1].toUpperCase()] : undefined;
    if (!match || !alert) return;
    text.value = text.value.slice(match[0].length);
    if (!text.value) first.children.shift();
    if (first.children.length === 0) node.children?.shift();
    node.data = { ...node.data, alert: { type: alert[0], label: strings[alert[1]] } };
  });
}

const mdxParser = unified().use(remarkParse).use(remarkMdx).use(remarkGfm);
const mdxMathParser = unified().use(remarkParse).use(remarkMdx).use(remarkGfm).use(mathSyntax);

/** Where a node starts, as `file:line:column`, counted from the top of the file. */
function spot(page: Page, node: { position?: MdNode['position'] }): string {
  const start = node.position?.start;
  return start?.line ? `${page.file}:${start.line + page.bodyLine - 1}:${start.column ?? 1}` : page.file;
}

/** Where a node starts, as `spot` says, and in one of the site's own components, where that is used. */
function where(page: Page, node: { position?: MdNode['position'] }): string {
  const at = spot(page, node);
  return page.component ? `${at} (${page.component.trail})` : at;
}

function fail(page: Page, node: { position?: MdNode['position'] }, message: string): never {
  throw new Error(`${where(page, node)}: ${message}`);
}

export interface MdxCheck {
  page: Page;
  targets: LinkTargets;
  warn: (message: string) => void;
  /** Hears of each link in an attribute, with where it is, so it can be checked. */
  noteLink: (url: string, resolved: ResolvedLink | undefined, where: string) => void;
  /** Reads the files that components show, such as JSON Schemas. */
  files?: DataFiles;
  /** Reads OpenAPI files, for `<APIOperation>` and the pages made from the `openapi` setting. */
  apis?: OpenApiFiles;
  /**
   * The ids set by hand so far, with where each is set, shared with the files the page includes.
   * A new map when missing.
   */
  ids?: Map<string, string>;
  /** The site's own components, in the language of the page's words, by name. */
  components?: LanguageComponents;
}

/**
 * Parses an MDX page, with math when `math` is set (see `src/markdown/math-syntax.ts`). Syntax
 * errors stop the build, pointing at the line in the file.
 */
export function parseMdx(page: Page, options: { math?: boolean } = {}): MdNode {
  try {
    return (options.math ? mdxMathParser : mdxParser).parse(page.body) as unknown as MdNode;
  } catch (error) {
    const problem = error as { line?: number; column?: number; reason?: string; message: string };
    const at = problem.line ? `:${problem.line + page.bodyLine - 1}:${problem.column ?? 1}` : '';
    const trail = page.component ? ` (${page.component.trail})` : '';
    throw new Error(`${page.file}${at}${trail}: ${problem.reason ?? problem.message}`);
  }
}

/**
 * Checks an MDX tree and gets it ready to render: puts in the page's values and takes out hidden
 * content (see `applyProps`), drops comments, reads attribute values, resolves the links in
 * attributes, and stops on anything plainnib doesn't do. Each `<include>` is left
 * in its place as a node of type `lgInclude`, for `src/markdown/include.ts` to read. Returns the ids
 * set by hand, so headings can't take them too.
 */
export function prepareMdx(tree: MdNode, check: MdxCheck): Map<string, string> {
  const ids = check.ids ?? new Map<string, string>();
  const { page } = check;
  /** One of the site's own components, by its tag's name. */
  const ownComponent = (name: string | null | undefined) => (name && !isHtmlTag(name) && !COMPONENTS[name] ? check.components?.get(name) : undefined);
  const inlineOwn = (name: string) => ownComponent(name)?.inline === true;

  const claimId = (id: PropValue | undefined, node: MdNode) => {
    if (typeof id !== 'string') return;
    const first = ids.get(id);
    if (first) fail(page, node, `the id "${id}" is already used at ${first}. Each id on a page must be different.`);
    ids.set(id, where(page, node));
  };

  /** What an expanding component, or a page made in memory, gets besides its attributes. */
  const expandContext = (node: MdNode, at: string): ExpandContext => ({
    page,
    at,
    position: node.position,
    files: check.files,
    apis: check.apis,
    warn: check.warn,
    fail: (message) => {
      throw new Error(`${at}: ${message}`);
    },
    claimId: (base) => {
      let id = base;
      for (let n = 1; ids.has(id); n++) id = `${base}-${n}`;
      ids.set(id, at);
      return id;
    },
  });

  // A page made in memory, such as an API page, is its blocks: nothing in it is written by hand.
  if (page.generated) {
    tree.children = page.generated.expand(expandContext(tree, sourceOf(page)));
    return ids;
  }

  const readValue = (attribute: MdxAttribute, element: MdNode): PropValue => {
    // A value a component's tag gave, placed by `{props.name}` (see `applyProps`).
    const given = givenValues.get(attribute);
    if (given !== undefined) return given;
    const value = attribute.value;
    if (value === null || value === undefined) return true;
    if (typeof value === 'string') return value;
    const expression = value.data?.estree?.body[0]?.expression;
    const whole = attribute.position ? attribute : element;
    try {
      if (!expression) throw new NotData(undefined, 'it is empty');
      return readData(expression);
    } catch (error) {
      if (!(error instanceof NotData)) throw error;
      // A problem deep inside an object points at its own line; one with the whole value, at the attribute.
      const position = error.node && error.node !== expression ? esPosition(error.node) : undefined;
      const at = position ? { position } : whole;
      if (error.twice) fail(page, at, `the value of "${attribute.name}" has "${error.twice}" twice. Each key can be there once.`);
      fail(
        page,
        at,
        `the value of "${attribute.name}" is code, and plainnib pages run no code: ${error.message}. ` +
          `Use plain data: text ("…"), numbers ({2}), true, false, null, lists ({['a', 'b']}) and objects ({{ a: 1 }}).${propsHint(value.value, page)}`,
      );
    }
  };

  /** Resolves an address in an attribute, read from the file it is written in: `from`, when a component's tag gave it. */
  const linkProp = (value: PropValue | undefined, node: MdNode, label: string, from = page.file) => {
    if (typeof value !== 'string') return undefined;
    const resolved = resolveLink(value, from, check.targets);
    // The message reads "page.mdx:6:1: the card links to …".
    check.noteLink(value, resolved && { ...resolved, broken: undefined }, `${where(page, node)}:`);
    if (resolved?.broken) check.warn(`${where(page, node)}: ${label} ${resolved.broken}.`);
    return resolved;
  };

  /**
   * An `<include>`'s place: its attributes read, and its path taken from the source as written, so
   * a name such as `_setup_.md` isn't read as emphasis.
   */
  const includeSlot = (node: MdNode): MdNode => {
    const props: Props = {};
    for (const attribute of node.attributes ?? []) {
      if (attribute.type !== 'mdxJsxAttribute' || !attribute.name) {
        fail(page, node, "<include> takes its attributes one by one; {...} can't be used, because pages run no code.");
      }
      props[attribute.name] = readValue(attribute, node);
    }
    const children = node.children ?? [];
    const from = children[0]?.position?.start.offset;
    const to = children.at(-1)?.position?.end.offset;
    const path = from !== undefined && to !== undefined ? page.body.slice(from, to).trim() : mdText(node);
    return { type: 'lgInclude', position: node.position, data: { include: { path, props, at: where(page, node) } } };
  };

  /** Whether a tag may sit inside a sentence: an HTML tag, or one of the site's own components with "inline: true". */
  const wordTag = (node: MdNode | undefined) => node?.type === 'mdxJsxFlowElement' && node.name !== 'include' && (isHtmlTag(node.name ?? '') || inlineOwn(node.name ?? ''));
  /**
   * The tags on one line, from `node` on and the next in `queue`, when one of them is one of the
   * site's own components that sits inside a sentence: MDX reads them as blocks, one after another.
   */
  const wordRun = (node: MdNode, queue: MdNode[]): MdNode[] | undefined => {
    if (!wordTag(node)) return undefined;
    const run = [node];
    for (const next of queue) {
      if (!wordTag(next) || next.position?.start.line !== run.at(-1)?.position?.end.line) break;
      run.push(next);
    }
    return run.some((element) => inlineOwn(element.name ?? '')) ? run : undefined;
  };

  /**
   * A tag of one of the site's own components: its attributes checked as a built-in component's
   * are, and what it holds read here, in the file it is written in. Its place is kept, for
   * `src/markdown/include.ts` to put the component's content in, as it does an included file's.
   */
  const ownSlot = (node: MdNode, component: OwnComponent, values: Props, origins: Record<string, string>): MdNode => {
    const name = component.name;
    if (node.type === 'mdxJsxTextElement' && !component.inline) {
      fail(page, node, `<${name}> has to start on a line of its own, with a blank line before it. To use it inside a sentence, set "inline: true" in ${component.file}.`);
    }
    const props: Props = {};
    const from: Record<string, string> = {};
    for (const [key, value] of Object.entries(values)) {
      const kind = component.attributes[key];
      if (!kind) {
        check.warn(`${where(page, node)}: <${name}> has no "${key}" attribute, so it is ignored. ${component.file} lists its attributes.`);
        continue;
      }
      props[key] = asKind(value, kind) ?? fail(page, node, `"${key}" on <${name}> must be ${KIND_NAMES[kind]}.`);
      from[key] = origins[key] ?? page.file;
    }
    for (const key of component.required) {
      if (props[key] === undefined) fail(page, node, `<${name}> needs a "${key}".`);
    }
    if (component.empty && (node.children ?? []).length > 0) fail(page, node, `<${name}> holds nothing. Write it as <${name} … />.`);
    prepareChildren(node, name);
    const slot: MdNode = { type: 'lgComponent', position: node.position, children: node.children ?? [] };
    componentUses.set(slot, { component, values: props, origins: from, spot: spot(page, node), at: where(page, node), ...(page.component ? { trail: page.component.trail } : {}) });
    return slot;
  };

  /** Checks an element and reads its attributes. Returns the blocks that take its place, for a component that expands. */
  const prepareElement = (node: MdNode, parentName: string | undefined): MdNode[] | undefined => {
    const name = node.name;
    if (!name) fail(page, node, 'fragments (<>…</>) have no use in plainnib pages. Leave out the empty tags.');
    if (name === 'include') {
      // One on a line of its own is taken before this; this one is among other words.
      fail(page, node, '<include> has to be on a line of its own, with a blank line before and after it.');
    }
    const values: Props = {};
    /** The file each value is written in: this one, or for a value a component's tag gave, the file that wrote it. */
    const origins: Record<string, string> = {};
    for (const attribute of node.attributes ?? []) {
      if (attribute.type !== 'mdxJsxAttribute' || !attribute.name) {
        fail(page, node, `<${name}> takes its attributes one by one; {...} can't be used, because pages run no code.`);
      }
      if (!isHtmlTag(name) && COMPONENTS[name]?.ignored?.includes(attribute.name)) continue;
      values[attribute.name] = readValue(attribute, node);
      origins[attribute.name] = valueOrigins.get(attribute) ?? page.file;
    }
    delete node.attributes;
    const own = ownComponent(name);
    if (own) return [ownSlot(node, own, values, origins)];
    const props: Props = {};
    const copyProps: Props = {};
    /** The file an `<img>` shows, whose size is read (see `src/markdown/images.ts`). */
    let asset: string | undefined;

    if (isHtmlTag(name)) {
      for (const [key, value] of Object.entries(values)) {
        if (typeof value === 'object') fail(page, node, `"${key}" on <${name}> must be text, a number, or true or false.`);
        props[key] = value;
        copyProps[key] = value;
        if (key === 'href' || key === 'src') {
          const resolved = linkProp(value, node, `<${name}>`, origins[key]);
          if (resolved?.refused) {
            delete props[key];
            delete copyProps[key];
          } else if (resolved) {
            props[key] = resolved.html;
            copyProps[key] = resolved.markdown;
            if (key === 'src') asset = resolved.file;
          }
        } else if (typeof value === 'string' && isAddressAttribute(key) && isScriptUrl(decodeReferences(value))) {
          check.warn(`${where(page, node)}: <${name}> has a javascript: address in "${key}", which would run code, so it is left out.`);
          delete props[key];
          delete copyProps[key];
        }
      }
      claimId(values.id, node);
    } else {
      const spec = COMPONENTS[name];
      if (!spec) {
        const names = [...(check.components?.keys() ?? [])];
        // Such as `_components/badge.mdx`, left for pages to include, which isn't `<Badge>`, or a link, which isn't followed.
        const why = check.components?.whyNot(name);
        const own = names.length > 0 ? `This site's own are: ${names.join(', ')}.` : `A site's own components are .mdx files in ${COMPONENTS_FOLDER}/, named after them.`;
        fail(
          page,
          node,
          `<${name}> isn't one of plainnib's components. They are: ${Object.keys(COMPONENTS).join(', ')}. ` +
            'Lowercase tags such as <kbd> are kept as HTML. ' +
            (why ? `${why}${names.length > 0 ? ` ${own}` : ''}` : own),
        );
      }
      if (node.type === 'mdxJsxTextElement') {
        fail(page, node, `<${name}> has to start on a line of its own, with a blank line before it.`);
      }
      if (spec.within && parentName !== spec.within) {
        fail(page, node, `<${name}> has to be inside <${spec.within}>.`);
      }
      // Fumadocs' `type` writes a type in the page, which would be shown in place of the file's: not ignored, as an unknown attribute is.
      if (name === 'AutoTypeTable' && values.type !== undefined) {
        fail(
          page,
          node,
          `<AutoTypeTable> reads a type from a TypeScript file, so it takes no "type". ${AUTO_TYPE_TABLE_EXAMPLE} Or write the table out with <TypeTable>.`,
        );
      }
      for (const [key, value] of Object.entries(values)) {
        const kind = spec.attributes[key];
        if (!kind) {
          check.warn(`${where(page, node)}: <${name}> has no "${key}" attribute, so it is ignored.`);
          continue;
        }
        props[key] = asKind(value, kind) ?? fail(page, node, `"${key}" on <${name}> must be ${KIND_NAMES[kind]}.`);
        // A file a component's tag names is read from the file that names it, as an address is.
        if (FILE_ATTRIBUTES[name] === key && typeof props[key] === 'string') props[key] = rebase(props[key], origins[key] ?? page.file, page.file);
      }
      for (const key of spec.required ?? []) {
        if (props[key] === undefined) fail(page, node, `<${name}> needs a "${key}".`);
      }
      if (name === 'Callout' && props.type !== undefined && !CALLOUT_TYPES[String(props.type)]) {
        fail(page, node, `"type" on <Callout> must be info, idea, warn, error or success, not ${props.type}.`);
      }
      if (name === 'Accordions' && props.type !== undefined && props.type !== 'single' && props.type !== 'multiple') {
        fail(page, node, `"type" on <Accordions> must be single or multiple, not ${props.type}.`);
      }
      Object.assign(copyProps, props);
      if (name === 'Card') {
        const href = linkProp(props.href, node, 'the card', origins.href);
        if (href?.refused) {
          delete props.href;
          delete copyProps.href;
        } else if (href) {
          props.href = href.html;
          copyProps.href = href.markdown;
        }
        if (typeof props.icon === 'string' && IMAGE_PATH.test(props.icon)) {
          const icon = linkProp(props.icon, node, 'the card icon', origins.icon);
          if (!icon?.refused) {
            props.iconSrc = icon?.html ?? props.icon;
            props.iconMask = /\.svg$/i.test(props.icon) && !/\.color\.svg$/i.test(props.icon);
          }
          delete props.icon;
        }
      }
      claimId(props.id, node);
    }
    node.data = { ...node.data, props, copyProps, ...(asset ? { asset } : {}) };
    if (!isHtmlTag(name) && COMPONENTS[name]?.empty) {
      if ((node.children ?? []).length > 0) fail(page, node, `<${name}> holds nothing. Write it as <${name} … />.`);
      const expand = COMPONENTS[name]?.expand;
      if (expand) return expand(props, expandContext(node, where(page, node)));
      if (name === 'GraphView') {
        const height = props.height;
        if (height !== undefined && (typeof height !== 'number' || height < LOWEST || height > HIGHEST)) {
          fail(page, node, `"height" on <GraphView> is a number of pixels from ${LOWEST} to ${HIGHEST}, such as height={480}, not ${height}.`);
        }
        // The renderer leaves a marker in its place, which the build replaces once every page is rendered.
        node.children = [];
        return undefined;
      }
      if (name === 'AutoTypeTable') {
        // Read once TypeScript has started, after the page is ready (see `src/markdown/auto-type-table.ts`).
        for (const key of ['path', 'name']) {
          if (String(props[key]).trim() === '') fail(page, node, `"${key}" on <AutoTypeTable> is empty. ${AUTO_TYPE_TABLE_EXAMPLE}`);
        }
        node.children = [];
        const request = { path: String(props.path).trim(), name: String(props.name).trim(), from: page.file, at: where(page, node) };
        node.data = { ...node.data, autoTypeTable: request };
        return undefined;
      }
      node.children = name === 'TypeTable' ? typeTable(node, props) : [schema(node, props)];
      return undefined;
    }
    prepareChildren(node, name);
    if (name === 'InlineTOC') {
      const block = node.children?.find((child) => child.type !== 'paragraph');
      if (block) fail(page, block, '<InlineTOC> holds only its label, as text, such as <InlineTOC>Contents</InlineTOC>.');
    }
    const holds = isHtmlTag(name) ? undefined : COMPONENTS[name]?.holds;
    if (holds) {
      for (const child of node.children ?? []) {
        // What one of the site's own components holds is checked when it is put in (see `src/markdown/include.ts`).
        if (child.type === 'lgChildren') continue;
        if (!isElement(child) || !holds.includes(child.name ?? '')) {
          fail(page, child, `<${name}> can only hold ${holds.map((h) => `<${h}>`).join(' and ')}.`);
        }
      }
    }
    return undefined;
  };

  /** Where a value inside an attribute is written, as `file:line:column`, or the element's place. */
  const dataWhere = (node: MdNode, value: object, key?: string) => {
    const position = dataPosition(value, key);
    return position ? where(page, { position }) : where(page, node);
  };

  const typeTable = (node: MdNode, props: Props): MdNode[] => {
    const type = props.type as { [key: string]: DataValue };
    delete props.type;
    return readTypeTable(type, {
      at: (value, key) => dataWhere(node, value, key),
      position: (value, key) => dataPosition(value, key) ?? node.position,
      warn: check.warn,
    });
  };

  const schema = (node: MdNode, props: Props): MdNode => {
    const src = String(props.src);
    const label = typeof props.title === 'string' ? props.title : undefined;
    const found = check.files ? readSchemaFile(src, page.file, check.files) : { problem: "can't be read here, because there is no content folder" };
    if ('problem' in found) {
      check.warn(`${where(page, node)}: <Schema src="${src}"> ${found.problem}.`);
      return schemaPlaceholder(`Couldn't read ${src}.`, { label, position: node.position });
    }
    return schemaView(
      found.schema,
      { source: found.source, files: check.files, warn: check.warn, shownAt: where(page, node), position: node.position },
      { label, pointer: found.key.slice(found.key.indexOf('#') + 1) },
    );
  };

  const prepareChildren = (parent: MdNode, parentName: string | undefined) => {
    const queue = [...(parent.children ?? [])];
    const kept: MdNode[] = [];
    while (queue.length > 0) {
      const node = queue.shift() as MdNode;
      if (node.type === 'mdxjsEsm') {
        fail(page, node, 'import and export can\'t be used, because plainnib pages run no code. The built-in components need no import.');
      }
      if (node.type === 'mdxFlowExpression' || node.type === 'mdxTextExpression') {
        if ((node.data?.estree?.body.length ?? 0) > 0) {
          fail(
            page,
            node,
            `a {…} expression is code, and plainnib pages run no code. Write the text out, or use {/* … */} for a comment.${propsHint(node.value, page)}`,
          );
        }
        continue; // a comment
      }
      // `<include>` on a line of its own, or around lines of its own, keeps its place for the file it names.
      const include = node.type === 'mdxJsxFlowElement' && node.name === 'include' ? node : node.type === 'paragraph' ? onlyInclude(node) : undefined;
      if (include) {
        kept.push(includeSlot(include));
        continue;
      }
      // A component that sits inside a sentence, on a line of its own, is a line of words, with the tags beside it on the same line.
      const run = wordRun(node, queue);
      if (run) {
        queue.splice(0, run.length - 1);
        const words = run.flatMap((element, i) => {
          const why = `<${element.name}> sits inside a sentence ("inline: true"), so it holds only words`;
          const inline: MdNode = { ...element, type: 'mdxJsxTextElement', children: toInline(element.children ?? [], page, inlineOwn, why) };
          return i > 0 ? [text(' '), inline] : [inline];
        });
        const end = run.at(-1)?.position?.end;
        queue.unshift({ type: 'paragraph', children: words, ...(node.position && end ? { position: { start: node.position.start, end } } : {}) });
        continue;
      }
      // A line holding only components, such as `<Tab value="npm">Text</Tab>`, is read as those components.
      if (node.type === 'paragraph' && onlyComponents(node, inlineOwn)) {
        const elements = (node.children ?? []).filter(isElement).map((element) => {
          const inline = element.children ?? [];
          return {
            ...element,
            type: 'mdxJsxFlowElement',
            children: inline.length > 0 ? [{ type: 'paragraph', children: inline, position: element.position }] : [],
          };
        });
        queue.unshift(...elements);
        continue;
      }
      if (isElement(node)) {
        const blocks = prepareElement(node, parentName);
        if (blocks) {
          kept.push(...blocks);
          continue;
        }
      } else if (node.children) prepareChildren(node, undefined);
      // A dropped comment can leave a space at either end of a paragraph, or leave it empty.
      if (node.type === 'paragraph' && node.children) {
        const first = node.children[0];
        const last = node.children.at(-1);
        if (first?.type === 'text' && first.value) first.value = first.value.trimStart();
        if (last?.type === 'text' && last.value) last.value = last.value.trimEnd();
        node.children = node.children.filter((child) => child.type !== 'text' || child.value);
        if (node.children.length === 0) continue;
      }
      kept.push(node);
    }
    parent.children = kept;
  };

  // The page's values go in, and hidden content goes, before anything else reads the page.
  applyProps(tree, page);
  prepareChildren(tree, undefined);
  return ids;
}

/** Where the site's own components are: `.mdx` files in this folder, at the top of the content folder. */
export const COMPONENTS_FOLDER = '_components';

/** A tag of one of the site's own components, read by `prepareMdx`, by the node that keeps its place. */
export const componentUses = new WeakMap<MdNode, ComponentUse>();
/** Values that a component's tag gave, placed in an attribute by `{props.name}` (see `applyProps`). */
const givenValues = new WeakMap<MdxAttribute, PropValue>();
/** The file each placed value is written in, so an address in it is read from there. */
const valueOrigins = new WeakMap<MdxAttribute, string>();

/**
 * The attribute of each built-in component that names a file read from the file the tag is
 * written in. A path that a component's tag gives is rewritten to be read from the component's
 * file, so it points where it did in the file that gave it. Not `file` on `<APIOperation>`, which
 * is read from the top of the content folder wherever it is written, as the `openapi` setting's
 * files are, so it is kept as written.
 */
const FILE_ATTRIBUTES: Record<string, string> = { Schema: 'src', McpTools: 'src', AutoTypeTable: 'path' };

/**
 * A relative path written in `from`, rewritten to be read from `to` instead, such as a schema's
 * path that a page gives one of its components. Anything else is left as it is.
 */
function rebase(path: string, from: string, to: string): string {
  if (from === to || path === '' || path.startsWith('/') || path.startsWith('#') || /^[a-z][a-z\d+.-]*:/i.test(path)) return path;
  const target = posix.join(posix.dirname(from), path);
  const rebased = posix.relative(posix.dirname(to), target);
  return rebased.startsWith('.') ? rebased : `./${rebased}`;
}

/** Nodes that are words already, such as those `{props.name}` gives inside a tag. */
const PHRASING = new Set(['text', 'emphasis', 'strong', 'delete', 'inlineCode', 'link', 'linkReference', 'image', 'imageReference', 'break', 'mdxTextExpression', 'mdxJsxTextElement', 'inlineMath', 'footnoteReference']);

/** What each kind of block is called, for messages about content that must be words. */
const BLOCK_NAMES: Record<string, string> = {
  heading: 'a heading',
  list: 'a list',
  code: 'a code block',
  blockquote: 'a quote',
  thematicBreak: 'a line across',
  table: 'a table',
  lgMath: 'a block of math',
  paragraph: 'a second paragraph',
};

/**
 * Turns the blocks of a component that sits inside a sentence into words: its body, or what a tag
 * of it on a line of its own holds. A paragraph becomes its words; tags and `{…}` on lines of their
 * own become the same inside the sentence, with a space between them. Anything else, such as a
 * heading, a list, a blank line or one of the built-in components, stops the build, with `why`.
 */
export function toInline(nodes: MdNode[], page: Page, inlineOwn: (name: string) => boolean, why: string): MdNode[] {
  const words: MdNode[] = [];
  let paragraphs = 0;
  for (const node of nodes) {
    // A comment.
    if (node.type === 'mdxFlowExpression' && (node.data?.estree?.body.length ?? 0) === 0) continue;
    let inline: MdNode;
    if (node.type === 'paragraph' && ++paragraphs === 1) {
      if (words.length > 0) words.push(text(' '));
      words.push(...(node.children ?? []));
      continue;
    }
    const name = node.name ?? '';
    if (PHRASING.has(node.type)) inline = node;
    else if (node.type === 'mdxFlowExpression') inline = { ...node, type: 'mdxTextExpression' };
    else if (node.type === 'mdxJsxFlowElement' && name !== 'include' && (isHtmlTag(name) || inlineOwn(name))) {
      inline = { ...node, type: 'mdxJsxTextElement', children: toInline(node.children ?? [], page, inlineOwn, why) };
    } else {
      const what = node.type === 'mdxJsxFlowElement' ? `<${name}>, which has to start on a line of its own` : (BLOCK_NAMES[node.type] ?? 'a block');
      fail(page, node, `${why}: one paragraph, with no blank lines, lists or headings in it, but this is ${what}.`);
    }
    // Words already in a line, such as those `{props.name}` gives inside a tag, stay as they are; blocks get a space between them.
    if (words.length > 0 && inline !== node) words.push(text(' '));
    words.push(inline);
  }
  return words;
}

const SHOW_EXAMPLE = "<show when={props.framework === 'astro'}>";
const AUTO_TYPE_TABLE_EXAMPLE = 'Name a TypeScript file, written relative to this page, and the type it exports: <AutoTypeTable path="./types.ts" name="Options" />.';

/** Added to the "is code" messages when the code reads `props`. */
const propsHint = (source: string | undefined, page: Page) => {
  if (!/\bprops\b/.test(source ?? '')) return '';
  const own = page.component?.component;
  return own
    ? ` Only props.name on its own is read, as one of <${own.name}>'s attributes, or \`…\${props.name}…\` in an attribute.`
    : ' Only props.name on its own is read, as the value of the [name] folder the page sits in.';
};

/** The one expression in `{…}`, when there is exactly one. */
const onlyExpression = (estree: { body: EsNode[] } | undefined) => (estree?.body.length === 1 ? estree.body[0]?.expression : undefined);

/** The trees `applyProps` has read, so `prepareMdx` doesn't read one twice. */
const propsApplied = new WeakSet<MdNode>();

/**
 * Reads what an `.mdx` page does with its values (`page.props`, from the variant folders it sits
 * in): `{props.name}` in text, and as an attribute's whole value, becomes the value as plain text,
 * and each `<show when={…}>` is unwrapped, or taken out with all it holds when its condition is
 * false. Names and conditions in hidden content are checked too, so a mistake stops every
 * variant's build, not only the one that shows it. Anything else in `{…}` is left for the usual checks.
 *
 * In one of the site's own components (`page.component`), `props` is its tag's attributes instead
 * (see `componentValues`).
 *
 * `prepareMdx` does this first. It is done earlier, by itself, when part of a file is looked for
 * in what the page shows, such as an included section (see `src/markdown/include.ts`). A tree is
 * read once: reading it again would number its tabs again, without the hidden ones.
 */
export function applyProps(tree: MdNode, page: Page): void {
  if (propsApplied.has(tree)) return;
  propsApplied.add(tree);
  if (page.component) {
    componentValues(tree, page);
    return;
  }
  const valueOf = (name: string, subject: string, at: { position?: Position }): string => {
    const props = page.props ?? {};
    if (Object.hasOwn(props, name)) return props[name] ?? '';
    fail(page, at, missingValue(subject, name, Object.keys(props)));
  };

  /** Reads a node's children. Hidden content is only checked, and left for its `<show>` to take out. */
  const visit = (parent: MdNode, hidden: boolean) => {
    if (!parent.children) return;
    const kept: MdNode[] = [];
    for (const node of parent.children) {
      if (isElement(node) && node.name === 'show') {
        const shown = condition(node, page, (name, at) => valueOf(name, '"when" on <show>', at));
        visit(node, hidden || !shown);
        if (shown) kept.push(...(node.children ?? []));
        continue;
      }
      if (node.type === 'mdxFlowExpression' || node.type === 'mdxTextExpression') {
        const name = propName(onlyExpression(node.data?.estree));
        if (name !== undefined) {
          const words: MdNode = { type: 'text', value: valueOf(name, `{props.${name}}`, node), position: node.position };
          kept.push(node.type === 'mdxFlowExpression' ? { type: 'paragraph', children: [words], position: node.position } : words);
          continue;
        }
      }
      if (isElement(node)) {
        for (const attribute of node.attributes ?? []) {
          const value = attribute.type === 'mdxJsxAttribute' && typeof attribute.value === 'object' ? attribute.value : undefined;
          const name = propName(onlyExpression(value?.data?.estree));
          if (name === undefined) continue;
          const words = valueOf(name, `"${attribute.name}" on <${node.name}>`, attribute.position ? attribute : node);
          if (!hidden) attribute.value = words;
        }
      }
      const tabs = numberTabs(node);
      visit(node, hidden);
      // A tab group whose tabs are all hidden is left out, rather than shown as an empty row of buttons.
      if (tabs > 0 && tabsOf(node).length === 0) continue;
      kept.push(node);
    }
    if (!hidden) parent.children = kept;
  };

  visit(tree, false);
}

/** Whether a `<show>`'s condition holds, reading each `props.name` with `valueOf`. */
function condition(node: MdNode, page: Page, valueOf: (name: string, at: { position?: Position }) => string): boolean {
  let when: MdxAttribute | undefined;
  for (const attribute of node.attributes ?? []) {
    const at = attribute.position ? attribute : node;
    if (attribute.type !== 'mdxJsxAttribute' || !attribute.name) {
      fail(page, node, "<show> takes its attributes one by one; {...} can't be used, because pages run no code.");
    }
    if (attribute.name !== 'when') fail(page, at, `<show> takes only "when", not "${attribute.name}", such as ${SHOW_EXAMPLE}.`);
    if (when) fail(page, at, '<show> has "when" twice. Join the conditions with && or || in one "when".');
    when = attribute;
  }
  if (!when) fail(page, node, `<show> needs a "when", such as ${SHOW_EXAMPLE}.`);
  const value = when.value;
  const expression = typeof value === 'object' && value !== null ? onlyExpression(value.data?.estree) : undefined;
  if (!expression) fail(page, when.position ? when : node, `"when" on <show> needs a condition in braces, such as ${SHOW_EXAMPLE}.`);
  try {
    return readWhen(expression, page.body, (name, part) => valueOf(name, { position: esPosition(part) ?? node.position }));
  } catch (error) {
    if (!(error instanceof NotAllowed)) throw error;
    fail(
      page,
      { position: esPosition(error.node) ?? node.position },
      `"when" on <show> ${error.message}. It may use only ${WHEN_PARTS}, because pages run no code.`,
    );
  }
}

/**
 * Numbers a tab group's tabs as written, so `items` and `defaultIndex` keep pointing at the same
 * tabs when some are hidden, and says how many there are: none for anything but a tab group.
 */
function numberTabs(node: MdNode): number {
  const tabs = isElement(node) && node.name === 'Tabs' ? tabsOf(node) : [];
  tabs.forEach((tab, i) => {
    tab.data = { ...tab.data, tabIndex: i };
  });
  return tabs.length;
}

/**
 * Reads what one of the site's own components does with the values its tag gives
 * (`page.component`): `{props.name}` in text becomes the value as text (`{props.name}` on a line of
 * its own, outside any tag, a paragraph); as an attribute's whole value, the value itself, of any
 * kind, with the file it is written in, so an address is read from there, or no attribute when the
 * tag doesn't give it; and `${props.name}` inside backticks, as text. `{props.children}` keeps the
 * place of what the tag holds, as an `lgChildren` node. `<show when>` works as in pages, where a
 * missing value and `false` count as false. A name the component doesn't list stops the build.
 */
function componentValues(tree: MdNode, page: Page): void {
  const own = page.component as ComponentValues;
  const { component } = own;
  const tag = `<${component.name}>`;
  /** `{props.children}` placed outside hidden content, which can be once. */
  let placed = 0;

  const valueOf = (name: string, subject: string, at: { position?: Position }): PropValue | undefined => {
    if (name === 'children') fail(page, at, `${subject} can't use {props.children}, which places what ${tag} holds. Write it on a line of its own.`);
    if (!Object.hasOwn(component.attributes, name)) {
      const names = Object.keys(component.attributes);
      const has = names.length > 0 ? `it has ${listed(names)}` : 'it has none';
      fail(page, at, `${subject} asks for "${name}", but ${tag} has no such attribute: ${has}. List it in "attributes" in the frontmatter, such as attributes: { ${name}: text }.`);
    }
    return own.values[name];
  };
  /** A value as text: nothing when the tag doesn't give it. A list or an object can't be text. */
  const textOf = (name: string, subject: string, at: { position?: Position }): string => {
    const value = valueOf(name, subject, at);
    if (value === undefined || value === null) return '';
    if (typeof value === 'object') {
      fail(page, at, `${subject} writes "${name}" as text, but it is ${Array.isArray(value) ? 'a list' : 'an object'}. Give it whole to an attribute, such as items={props.${name}}.`);
    }
    return String(value);
  };
  /** A value as `<show when>` reads it: a missing value and `false` are empty, so they count as false. */
  const whenOf = (name: string, at: { position?: Position }): string => {
    const value = valueOf(name, '"when" on <show>', at);
    if (value === undefined || value === false) return '';
    return textOf(name, '"when" on <show>', at);
  };

  const attributes = (node: MdNode, hidden: boolean) => {
    const dropped = new Set<MdxAttribute>();
    for (const attribute of node.attributes ?? []) {
      const value = attribute.type === 'mdxJsxAttribute' && typeof attribute.value === 'object' && attribute.value !== null ? attribute.value : undefined;
      const expression = onlyExpression(value?.data?.estree);
      const at = attribute.position ? attribute : node;
      const subject = `"${attribute.name}" on <${node.name}>`;
      const name = propName(expression);
      if (name !== undefined) {
        const given = valueOf(name, subject, at);
        if (hidden) continue;
        if (given === undefined) {
          dropped.add(attribute);
          continue;
        }
        givenValues.set(attribute, given);
        valueOrigins.set(attribute, own.origins[name] ?? component.file);
        if (typeof given === 'string') attribute.value = given;
        continue;
      }
      // `${props.name}` inside backticks, such as class={`badge badge-${props.tone}`}.
      const parts = expression?.type === 'TemplateLiteral' ? (expression.expressions ?? []) : [];
      const quasis = expression?.quasis ?? [];
      if (parts.length === 0 || quasis.some((quasi) => typeof quasi.value.cooked !== 'string')) continue;
      let words = quasis[0]?.value.cooked ?? '';
      parts.forEach((part, i) => {
        const inner = propName(part);
        if (inner === undefined) {
          fail(page, { position: esPosition(part) ?? attribute.position ?? node.position }, `${subject}: inside backticks, only \${props.name} is read, because components run no code.`);
        }
        words += textOf(inner, subject, at) + (quasis[i + 1]?.value.cooked ?? '');
      });
      if (hidden) continue;
      // An address that starts with a value is read from the file the value is written in.
      const first = quasis[0]?.value.cooked === '' ? propName(parts[0]) : undefined;
      attribute.value = words;
      valueOrigins.set(attribute, (first !== undefined ? own.origins[first] : undefined) ?? component.file);
    }
    if (dropped.size > 0) node.attributes = node.attributes?.filter((attribute) => !dropped.has(attribute));
  };

  /** Reads a node's children. `inTag` is set inside a tag, where `{props.name}` on a line of its own is text. */
  const visit = (parent: MdNode, hidden: boolean, inTag: boolean) => {
    if (!parent.children) return;
    const kept: MdNode[] = [];
    for (const node of parent.children) {
      if (isElement(node) && node.name === 'show') {
        const shown = condition(node, page, whenOf);
        visit(node, hidden || !shown, inTag);
        if (shown) kept.push(...(node.children ?? []));
        continue;
      }
      if (node.type === 'mdxFlowExpression' || node.type === 'mdxTextExpression') {
        const name = propName(onlyExpression(node.data?.estree));
        if (name === 'children') {
          if (!own.children) fail(page, node, `{props.children} places what ${tag} holds, and works only in ${component.file} itself, not in a file it includes.`);
          if (component.empty) fail(page, node, `{props.children} places what ${tag} holds, but it holds nothing ("empty: true" in its frontmatter). Take out one of the two.`);
          if (node.type === 'mdxTextExpression' && !component.inline) {
            fail(page, node, `{props.children} has to be on a line of its own, since what ${tag} holds is blocks, such as paragraphs and lists.`);
          }
          if (!hidden && ++placed > 1) fail(page, node, `{props.children} is here a second time. What ${tag} holds can be placed once.`);
          kept.push({ type: 'lgChildren', position: node.position });
          continue;
        }
        if (name !== undefined) {
          const words: MdNode = { type: 'text', value: textOf(name, `{props.${name}}`, node), position: node.position };
          kept.push(node.type === 'mdxFlowExpression' && !inTag ? { type: 'paragraph', children: [words], position: node.position } : words);
          continue;
        }
      }
      if (isElement(node)) attributes(node, hidden);
      const tabs = numberTabs(node);
      visit(node, hidden, inTag || isElement(node));
      if (tabs > 0 && tabsOf(node).length === 0) continue;
      kept.push(node);
    }
    if (!hidden) parent.children = kept;
  };

  visit(tree, false, false);
}

/** A tab group's tabs in the order written, with those on a line of their own and those inside `<show>`. */
function tabsOf(group: MdNode): MdNode[] {
  const tabs: MdNode[] = [];
  const visit = (parent: MdNode) => {
    for (const child of parent.children ?? []) {
      if (isElement(child) && child.name === 'Tab') tabs.push(child);
      else if (child.type === 'paragraph' || (isElement(child) && child.name === 'show')) visit(child);
    }
  };
  visit(group);
  return tabs;
}

const KIND_NAMES: Record<AttributeKind, string> = {
  text: 'text',
  number: 'a number, such as {1}',
  boolean: 'true or false',
  list: "a list of text, such as {['npm', 'pnpm']}",
  object: "an object, such as {{ url: { type: 'string' } }}",
};

function asKind(value: PropValue, kind: AttributeKind): PropValue | undefined {
  if (kind === 'text') return typeof value === 'string' || typeof value === 'number' ? String(value) : undefined;
  if (kind === 'number') {
    const number = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
    return typeof number === 'number' && Number.isFinite(number) ? number : undefined;
  }
  if (kind === 'boolean') {
    if (value === 'true' || value === 'false') return value === 'true';
    return typeof value === 'boolean' ? value : undefined;
  }
  if (kind === 'list') return Array.isArray(value) && value.every((item) => typeof item === 'string') ? value : undefined;
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value : undefined;
}

/** Why the value in `{…}` isn't plain data, and the part of it that isn't. */
class NotData extends Error {
  readonly node: EsNode | undefined;
  /** Set when a key is written twice, which is no code, but would lose one of the two. */
  readonly twice: string | undefined;
  constructor(node: EsNode | undefined, message: string, twice?: string) {
    super(message);
    this.node = node;
    this.twice = twice;
  }
}

/** Where each object, list and key read from an attribute is written, for messages about them. */
const PLACES = new WeakMap<object, { at?: Position; keys: Map<string, Position> }>();

function esPosition(node: EsNode): Position | undefined {
  const start = node.loc?.start;
  return start ? { start: { line: start.line, column: start.column + 1 }, end: { line: start.line, column: start.column + 1 } } : undefined;
}

/** Where a value read from an attribute is written, or one of its keys. */
function dataPosition(value: object, key?: string): Position | undefined {
  const place = PLACES.get(value);
  return (key === undefined ? undefined : place?.keys.get(key)) ?? place?.at;
}

/**
 * The value of an attribute written as `{…}`, when it is plain data: text, numbers (including
 * negative ones), true, false, null, lists and objects. It is never run, only read; anything
 * else throws `NotData`.
 */
function readData(node: EsNode): DataValue {
  switch (node.type) {
    case 'Literal': {
      const value = node.value;
      if (node.regex !== undefined) throw new NotData(node, 'a regular expression');
      if (node.bigint !== undefined) throw new NotData(node, 'a BigInt');
      if (value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value;
      throw new NotData(node, 'a value that isn\'t plain data');
    }
    case 'TemplateLiteral': {
      if ((node.expressions?.length ?? 0) > 0) throw new NotData(node, 'a template with ${…} in it');
      const cooked = node.quasis?.[0]?.value.cooked;
      if (typeof cooked !== 'string') throw new NotData(node, 'a template with a broken escape in it');
      return cooked;
    }
    case 'UnaryExpression':
      if (node.operator === '-' && node.argument?.type === 'Literal' && typeof node.argument.value === 'number') return -node.argument.value;
      throw new NotData(node, 'a calculation');
    case 'ArrayExpression': {
      const items = (node.elements ?? []).map((item) => {
        if (!item) throw new NotData(node, 'a list with an empty place in it, such as [1, , 2]');
        if (item.type === 'SpreadElement') throw new NotData(item, '...spread copies from a variable');
        return readData(item);
      });
      const at = esPosition(node);
      PLACES.set(items, { ...(at ? { at } : {}), keys: new Map() });
      return items;
    }
    case 'ObjectExpression': {
      const entries: [string, DataValue][] = [];
      const keys = new Map<string, Position>();
      for (const property of node.properties ?? []) {
        if (property.type === 'SpreadElement') throw new NotData(property, '...spread copies from a variable');
        const key = property.key;
        const name = key?.type === 'Identifier' ? key.name : key?.type === 'Literal' && (typeof key.value === 'string' || typeof key.value === 'number') ? String(key.value) : undefined;
        if (property.shorthand) throw new NotData(property, `{ ${name} } is short for { ${name}: ${name} }, which reads a variable`);
        if (property.computed) throw new NotData(property, 'a key in [brackets] is worked out by code');
        if (property.method || property.kind !== 'init') throw new NotData(property, 'a method, getter or setter');
        if (name === undefined) throw new NotData(property, 'a key that isn\'t a name or text');
        if (keys.has(name)) throw new NotData(property, '', name);
        const at = esPosition(property);
        if (at) keys.set(name, at);
        entries.push([name, readData(property.value as EsNode)]);
      }
      // fromEntries makes a key named __proto__ a plain key, as JSON would.
      const object = Object.fromEntries(entries) as { [key: string]: DataValue };
      const at = esPosition(node);
      PLACES.set(object, { ...(at ? { at } : {}), keys });
      return object;
    }
    case 'Identifier':
      if (node.name === 'undefined') throw new NotData(node, 'undefined isn\'t data; use null, or leave the key out');
      throw new NotData(node, `${node.name} is a variable`);
    case 'MemberExpression':
      throw new NotData(node, 'it reads a variable');
    case 'CallExpression':
    case 'NewExpression':
    case 'TaggedTemplateExpression':
      throw new NotData(node, 'it calls a function');
    case 'ArrowFunctionExpression':
    case 'FunctionExpression':
      throw new NotData(node, 'it is a function');
    case 'BinaryExpression':
    case 'LogicalExpression':
    case 'ConditionalExpression':
      throw new NotData(node, 'a calculation');
    default:
      throw new NotData(node, 'it is more than plain data');
  }
}

/** The `<include>` element of a paragraph that holds nothing else. */
function onlyInclude(paragraph: MdNode): MdNode | undefined {
  const children = paragraph.children ?? [];
  const elements = children.filter(isElement);
  const element = elements[0];
  if (elements.length !== 1 || element?.name !== 'include') return undefined;
  return children.every((child) => child === element || (child.type === 'text' && !child.value?.trim())) ? element : undefined;
}

/**
 * Whether a paragraph holds only components, which are then read as blocks. One of the site's own
 * components that sits inside a sentence (`inlineOwn`) keeps its paragraph.
 */
function onlyComponents(paragraph: MdNode, inlineOwn: (name: string) => boolean): boolean {
  const children = paragraph.children ?? [];
  if (children.some((child) => isElement(child) && inlineOwn(child.name ?? ''))) return false;
  return (
    children.some((child) => isElement(child) && !isHtmlTag(child.name ?? '')) &&
    children.every(
      (child) =>
        (isElement(child) && child.name && !isHtmlTag(child.name)) ||
        (child.type === 'text' && !child.value?.trim()),
    )
  );
}

// ---- HTML -------------------------------------------------------------------------------------

const raw = (value: string): MdNode => ({ type: 'html', value });

function calloutHtml(type: CalloutType, title: string | undefined, content: MdNode[], strings: Text, from?: MdNode): MdNode {
  const label = title ?? strings[CALLOUT_LABELS[type]];
  return el('div', { className: ['callout', `callout-${type}`], role: 'note', ariaLabel: title ? undefined : label }, [
    raw(`<span class="callout-icon">${icons[type]}</span>`),
    el('div', { className: ['callout-content'] }, [
      ...(title ? [el('p', { className: ['callout-title'] }, [text(title)])] : []),
      ...content,
    ]),
  ], from);
}

function cardIcon(props: Props): MdNode[] {
  if (typeof props.iconSrc === 'string') {
    return props.iconMask
      ? [el('span', { className: ['card-icon', 'icon-mask'], ariaHidden: 'true', style: `--icon:url("${props.iconSrc}")` })]
      : [el('img', { className: ['card-icon'], src: props.iconSrc, alt: '' })];
  }
  return typeof props.icon === 'string' ? [el('span', { className: ['card-icon'], ariaHidden: 'true' }, [text(props.icon)])] : [];
}

/**
 * Replaces the components and GitHub alerts in a prepared tree with the HTML they stand for. Their
 * own words, such as a callout's label, are in the page's language, from `strings`.
 */
export function componentsToHtml(tree: MdNode, strings: Text = ENGLISH): void {
  const counts = { tabs: 0, accordions: 0, schemas: 0 };
  // One of the site's own components is its content, in its place.
  const all = (nodes: MdNode[] | undefined): MdNode[] => (nodes ?? []).flatMap((node) => (node.type === 'lgOwn' ? all(node.children) : [convert(node)]));

  const convert = (node: MdNode): MdNode => {
    const alert = node.data?.alert;
    if (alert) return calloutHtml(alert.type, alert.label, all(node.children), strings, node);
    if (node.type === 'schemaView') return schemaViewHtml(node, `lg-schema-${++counts.schemas}`, all);
    if (!isElement(node)) {
      if (node.children) node.children = all(node.children);
      return node;
    }
    const name = node.name ?? '';
    const props = node.data?.props ?? {};
    const content = () => all(node.children);
    if (isHtmlTag(name)) return el(name, props, content(), node);
    switch (name) {
      case 'Callout': {
        const type = CALLOUT_TYPES[String(props.type ?? 'info')] ?? 'info';
        return calloutHtml(type, props.title as string | undefined, content(), strings, node);
      }
      case 'Cards':
        return el('div', { className: ['cards'] }, content(), node);
      case 'Card': {
        const body = content();
        const parts = [
          ...cardIcon(props),
          el('p', { className: ['card-title'] }, [text(String(props.title))]),
          ...(body.length > 0 ? [el('div', { className: ['card-body'] }, body)] : []),
        ];
        return typeof props.href === 'string'
          ? el('a', { className: ['card'], href: props.href }, parts, node)
          : el('div', { className: ['card'] }, parts, node);
      }
      case 'Steps':
        return el('div', { className: ['steps'] }, content(), node);
      case 'Step':
        return el('div', { className: ['step'] }, content(), node);
      case 'Tabs': {
        const base = `lg-tabs-${++counts.tabs}`;
        const tabs = node.children ?? [];
        const items = Array.isArray(props.items) ? props.items : [];
        const labels = tabs.map((tab, i) => String(tab.data?.props?.value ?? items[tab.data?.tabIndex ?? i] ?? `Tab ${i + 1}`));
        // `defaultIndex` counts the tabs as written: when that tab is hidden, the next one shown opens.
        const wanted = Number(props.defaultIndex ?? 0);
        const chosen = Math.min(tabs.filter((tab, i) => (tab.data?.tabIndex ?? i) < wanted).length, Math.max(tabs.length - 1, 0));
        const panelIds = tabs.map((tab, i) => String(tab.data?.props?.id ?? `${base}-${i}`));
        const buttons = labels.map((label, i) =>
          el('button', { type: 'button', id: `${base}-tab-${i}`, ariaControls: panelIds[i] }, [text(label)]),
        );
        const panels = tabs.map((tab, i) =>
          el(
            'div',
            { className: ['tab-panel'], id: panelIds[i], dataValue: labels[i], dataSelected: i === chosen ? '' : undefined },
            [el('p', { className: ['tab-label'] }, [text(labels[i] ?? '')]), ...all(tab.children)],
            tab,
          ),
        );
        return el(
          'div',
          {
            className: node.data?.codeTabs ? ['tabs', 'code-tabs'] : ['tabs'],
            dataGroupId: props.groupId,
            dataPersist: props.persist === true ? '' : undefined,
          },
          [el('div', { className: ['tab-list'] }, buttons), ...panels],
          node,
        );
      }
      case 'Accordions': {
        const group = props.type === 'multiple' ? undefined : `lg-accordions-${++counts.accordions}`;
        return el(
          'div',
          { className: ['accordions'] },
          (node.children ?? []).map((item) => {
            const itemProps = item.data?.props ?? {};
            return el('details', { className: ['accordion'], id: itemProps.id, name: group }, [
              el('summary', {}, [text(String(itemProps.title))]),
              el('div', { className: ['accordion-body'] }, all(item.children)),
            ], item);
          }),
          node,
        );
      }
      case 'Files':
        return el('div', { className: ['files'] }, content(), node);
      case 'Folder':
        return el('details', { className: ['files-folder'], open: props.defaultOpen === true ? true : undefined }, [
          el('summary', {}, [raw(icons.folder), text(String(props.name))]),
          el('div', { className: ['files-children'] }, content()),
        ], node);
      case 'File':
        return el('div', { className: ['files-file'] }, [raw(icons.file), text(String(props.name))], node);
      case 'InlineTOC': {
        const items = nestToc(node.data?.tocEntries ?? []);
        if (items.length === 0) return raw('');
        // A heading's drawn math is drawn here too.
        const words = (entry: TocHeading): MdNode => (entry.html === undefined ? text(entry.text) : { type: 'html', value: entry.html });
        const item = (entry: TocHeading, under: MdNode[] = []) => el('li', {}, [el('a', { href: `#${entry.id}` }, [words(entry)]), ...under]);
        // A <details> list, open to start with, that works without JavaScript.
        return el('details', { className: ['inline-toc'], open: true }, [
          el('summary', {}, [text(mdText(node) || strings['toc.title'])]),
          el('ul', {}, items.map(({ entry, under }) => item(entry, under.length > 0 ? [el('ul', {}, under.map((sub) => item(sub)))] : []))),
        ], node);
      }
      case 'TypeTable':
        return typeTableHtml(node, all, strings);
      case 'GraphView':
        return raw(String(props.marker ?? ''));
      case 'Schema':
        return content()[0] ?? el('div', {}, [], node);
      default:
        return el('div', {}, content(), node);
    }
  };

  tree.children = all(tree.children);
}

// ---- The Markdown copy ------------------------------------------------------------------------

/**
 * Replaces the components and GitHub alerts in a prepared tree with plain Markdown, for the page's
 * copy, search and AI tools. Links take the copy's form. `renderHtml` turns kept HTML tags into HTML.
 * Their own words are in the page's language, from `strings`, as in the HTML.
 */
export function componentsToMarkdown(tree: MdNode, renderHtml: (node: MdNode) => string, strings: Text = ENGLISH): void {
  const all = (nodes: MdNode[] | undefined): MdNode[] => (nodes ?? []).flatMap(convert);

  const convert = (node: MdNode): MdNode[] => {
    const alert = node.data?.alert;
    if (alert) return [{ type: 'blockquote', children: [paragraph([strong(alert.label)]), ...all(node.children)] }];
    if (node.type === 'schemaView') return schemaViewMarkdown(node, all);
    // An element a component made shows its copy, or else what it holds. So does one of the site's own components, whose copy is its Markdown form.
    if (node.type === 'lgElement' || node.type === 'lgOwn') return node.data?.copy ? all(node.data.copy) : all(node.children);
    // A code block's title goes on a line of its own above it, like a tab's label.
    const title = node.type === 'code' ? node.data?.code?.title : undefined;
    if (title) return [paragraph([strong(title)]), node];
    // A link that would run code keeps its words and loses its address.
    if (node.data?.refused) {
      if (node.type === 'link') return all(node.children);
      if (node.type === 'image') return node.alt ? [text(node.alt)] : [];
      node.url = '';
      return [node];
    }
    if (!isElement(node)) {
      if (node.data?.copyUrl !== undefined) node.url = node.data.copyUrl;
      if (node.data?.copyValue !== undefined) node.value = node.data.copyValue;
      if (node.children) node.children = all(node.children);
      return [node];
    }
    const name = node.name ?? '';
    const props = node.data?.copyProps ?? {};
    if (isHtmlTag(name)) {
      return [{ type: 'html', value: renderHtml(el(name, props, all(node.children))) }];
    }
    switch (name) {
      case 'Callout': {
        const type = CALLOUT_TYPES[String(props.type ?? 'info')] ?? 'info';
        const label = typeof props.title === 'string' ? props.title : strings[CALLOUT_LABELS[type]];
        return [{ type: 'blockquote', children: [paragraph([strong(label)]), ...all(node.children)] }];
      }
      case 'Cards':
        return [{ type: 'list', ordered: false, spread: false, children: (node.children ?? []).map(cardItem) }];
      case 'Card':
        return [{ type: 'list', ordered: false, spread: false, children: [cardItem(node)] }];
      case 'Steps':
        return [
          {
            type: 'list',
            ordered: true,
            spread: true,
            children: (node.children ?? []).map((step) => ({ type: 'listItem', spread: true, children: all(step.children) })),
          },
        ];
      case 'Step':
        return all(node.children);
      case 'Tabs': {
        const items = Array.isArray(props.items) ? props.items : [];
        return (node.children ?? []).flatMap((tab, i) => [
          paragraph([strong(String(tab.data?.copyProps?.value ?? items[tab.data?.tabIndex ?? i] ?? `Tab ${i + 1}`))]),
          ...all(tab.children),
        ]);
      }
      case 'Accordions':
        return (node.children ?? []).flatMap((item) => [
          paragraph([strong(String(item.data?.copyProps?.title))]),
          ...all(item.children),
        ]);
      case 'Files':
      case 'Folder':
      case 'File': {
        const entries = name === 'Files' ? (node.children ?? []) : [node];
        return [{ type: 'code', lang: null, value: fileTree(entries).join('\n') }];
      }
      case 'InlineTOC': {
        // A list of links to the headings; search leaves it out, since the headings are searched where they are.
        const items = nestToc(node.data?.tocEntries ?? []);
        if (items.length === 0) return [];
        const list = (children: MdNode[]): MdNode => ({ type: 'list', ordered: false, spread: false, children });
        const item = (entry: TocHeading, under: MdNode[] = []): MdNode => ({
          type: 'listItem',
          spread: false,
          children: [paragraph([{ type: 'link', url: `#${entry.id}`, children: [text(entry.text)] }]), ...under],
        });
        const top = list(items.map(({ entry, under }) => item(entry, under.length > 0 ? [list(under.map((sub) => item(sub)))] : [])));
        return [{ ...top, data: { notSearched: true } }];
      }
      case 'TypeTable':
        return typeTableMarkdown(node, all, strings);
      case 'GraphView':
        // The build puts the list of pages and their links here; search leaves it out.
        return [{ type: 'html', value: String(props.marker ?? ''), data: { notSearched: true } }];
      default:
        return all(node.children);
    }
  };

  const cardItem = (card: MdNode): MdNode => {
    const props = card.data?.copyProps ?? {};
    const title = String(props.title ?? '');
    const label = typeof props.href === 'string' ? { type: 'link', url: props.href, children: [text(title)] } : strong(title);
    const body = all(card.children);
    const first = body[0]?.type === 'paragraph' ? body.shift() : undefined;
    return {
      type: 'listItem',
      spread: false,
      children: [paragraph([label, ...(first ? [text(': '), ...(first.children ?? [])] : [])]), ...body],
    };
  };

  tree.children = all(tree.children);
}

interface TocItem {
  entry: TocHeading;
  under: TocHeading[];
}

/** An inline table of contents' entries, each `###` heading under the `##` before it. */
function nestToc(entries: TocHeading[]): TocItem[] {
  const items: TocItem[] = [];
  let parent: TocItem | undefined;
  for (const entry of entries) {
    if (entry.depth > 2 && parent) {
      parent.under.push(entry);
      continue;
    }
    const item: TocItem = { entry, under: [] };
    items.push(item);
    // A `###` before any `##` stands on its own.
    parent = entry.depth === 2 ? item : undefined;
  }
  return items;
}

/** A folder tree drawn with lines, such as `├── index.ts`. Top-level entries have no lines. */
function fileTree(entries: MdNode[], prefix = '', top = true): string[] {
  return entries.flatMap((entry, i) => {
    const last = i === entries.length - 1;
    const props = entry.data?.copyProps ?? {};
    const isFolder = entry.name === 'Folder';
    const name = `${String(props.name)}${isFolder ? '/' : ''}`;
    const line = top ? name : `${prefix}${last ? '└── ' : '├── '}${name}`;
    const inner = top ? '' : `${prefix}${last ? '    ' : '│   '}`;
    return isFolder ? [line, ...fileTree(entry.children ?? [], inner, false)] : [line];
  });
}
