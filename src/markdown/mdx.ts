import remarkGfm from 'remark-gfm';
import remarkMdx from 'remark-mdx';
import remarkParse from 'remark-parse';
import { unified } from 'unified';
import type { Page } from '../content/load.ts';
import { icons } from '../theme/icons.ts';
import { resolveLink, type LinkTargets, type ResolvedLink } from './links.ts';
import type { CalloutType, EsNode, MdNode, MdxAttribute, PropValue, Props } from './nodes.ts';
import { walk } from './nodes.ts';

/*
 * MDX pages are parsed, never run. Each built-in component becomes HTML through the templates
 * below, and plain Markdown for the page's copy. The component names and attributes follow
 * Fumadocs (MIT), so pages can move between the two; the code is ours.
 */

type AttributeKind = 'text' | 'number' | 'boolean' | 'list';

interface ComponentSpec {
  attributes: Record<string, AttributeKind>;
  /** Attributes the component can't do without. */
  required?: string[];
  /** The only components it can hold. */
  holds?: string[];
  /** The component it has to sit in. */
  within?: string;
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
};

const CALLOUT_TYPES: Record<string, CalloutType> = {
  info: 'info',
  idea: 'idea',
  warn: 'warn',
  warning: 'warn',
  error: 'error',
  success: 'success',
};
const CALLOUT_LABELS: Record<CalloutType, string> = {
  info: 'Note',
  idea: 'Tip',
  warn: 'Warning',
  error: 'Error',
  success: 'Success',
};
/** GitHub's alert types, the callout each one becomes, and GitHub's label for it. */
const ALERTS: Record<string, [CalloutType, string]> = {
  NOTE: ['info', 'Note'],
  TIP: ['idea', 'Tip'],
  IMPORTANT: ['info', 'Important'],
  WARNING: ['warn', 'Warning'],
  CAUTION: ['error', 'Caution'],
};

const isElement = (node: MdNode) => node.type === 'mdxJsxFlowElement' || node.type === 'mdxJsxTextElement';
const isHtmlTag = (name: string) => /^[a-z]/.test(name);
const IMAGE_PATH = /^\.{0,2}\/|\.(?:svg|png|jpe?g|gif|webp|avif|ico)$/i;

/** Marks GitHub alerts (`> [!NOTE]` on a line of its own) as callouts, and takes the marker out. */
export function markAlerts(tree: MdNode): void {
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
    node.data = { ...node.data, alert: { type: alert[0], label: alert[1] } };
  });
}

const mdxParser = unified().use(remarkParse).use(remarkMdx).use(remarkGfm);

/** Where a node starts, as `file:line:column`, counted from the top of the file. */
function where(page: Page, node: { position?: MdNode['position'] }): string {
  const start = node.position?.start;
  return start?.line ? `${page.file}:${start.line + page.bodyLine - 1}:${start.column ?? 1}` : page.file;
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
}

/** Parses an MDX page. Syntax errors stop the build, pointing at the line in the file. */
export function parseMdx(page: Page): MdNode {
  try {
    return mdxParser.parse(page.body) as unknown as MdNode;
  } catch (error) {
    const problem = error as { line?: number; column?: number; reason?: string; message: string };
    const at = problem.line ? `:${problem.line + page.bodyLine - 1}:${problem.column ?? 1}` : '';
    throw new Error(`${page.file}${at}: ${problem.reason ?? problem.message}`);
  }
}

/**
 * Checks an MDX tree and gets it ready to render: drops comments, reads attribute values, resolves
 * the links in attributes, and stops on anything plainnib doesn't do. Returns the ids set by hand,
 * so headings can't take them too.
 */
export function prepareMdx(tree: MdNode, check: MdxCheck): Map<string, string> {
  const ids = new Map<string, string>();
  const { page } = check;

  const claimId = (id: PropValue | undefined, node: MdNode) => {
    if (typeof id !== 'string') return;
    const first = ids.get(id);
    if (first) fail(page, node, `the id "${id}" is already used at ${first}. Each id on a page must be different.`);
    ids.set(id, where(page, node));
  };

  const readValue = (attribute: MdxAttribute, element: MdNode): PropValue => {
    const value = attribute.value;
    if (value === null || value === undefined) return true;
    if (typeof value === 'string') return value;
    const expression = value.data?.estree?.body[0]?.expression;
    const literal = expression && readLiteral(expression);
    if (literal === undefined) {
      fail(
        page,
        attribute.position ? attribute : element,
        `the value of "${attribute.name}" is code, and plainnib pages run no code. ` +
          `Use text ("…"), a number ({2}), true or false, or a list of text ({['a', 'b']}).`,
      );
    }
    return literal;
  };

  const linkProp = (value: PropValue | undefined, node: MdNode, label: string) => {
    if (typeof value !== 'string') return undefined;
    const resolved = resolveLink(value, page.file, check.targets);
    // The message reads "page.mdx:6:1: the card links to …".
    check.noteLink(value, resolved && { ...resolved, broken: undefined }, `${where(page, node)}:`);
    if (resolved?.broken) check.warn(`${where(page, node)}: ${label} ${resolved.broken}.`);
    return resolved;
  };

  const prepareElement = (node: MdNode, parentName: string | undefined) => {
    const name = node.name;
    if (!name) fail(page, node, 'fragments (<>…</>) have no use in plainnib pages. Leave out the empty tags.');
    const values: Props = {};
    for (const attribute of node.attributes ?? []) {
      if (attribute.type !== 'mdxJsxAttribute' || !attribute.name) {
        fail(page, node, `<${name}> takes its attributes one by one; {...} can't be used, because pages run no code.`);
      }
      values[attribute.name] = readValue(attribute, node);
    }
    delete node.attributes;
    const props: Props = {};
    const copyProps: Props = {};

    if (isHtmlTag(name)) {
      for (const [key, value] of Object.entries(values)) {
        if (Array.isArray(value)) fail(page, node, `"${key}" on <${name}> must be text, a number, or true or false.`);
        props[key] = value;
        copyProps[key] = value;
        if (key === 'href' || key === 'src') {
          const resolved = linkProp(value, node, `<${name}>`);
          if (resolved?.refused) {
            delete props[key];
            delete copyProps[key];
          } else if (resolved) {
            props[key] = resolved.html;
            copyProps[key] = resolved.markdown;
          }
        }
      }
      claimId(values.id, node);
    } else {
      const spec = COMPONENTS[name];
      if (!spec) {
        fail(
          page,
          node,
          `<${name}> isn't one of plainnib's components. They are: ${Object.keys(COMPONENTS).join(', ')}. ` +
            'Lowercase tags such as <kbd> are kept as HTML.',
        );
      }
      if (node.type === 'mdxJsxTextElement') {
        fail(page, node, `<${name}> has to start on a line of its own, with a blank line before it.`);
      }
      if (spec.within && parentName !== spec.within) {
        fail(page, node, `<${name}> has to be inside <${spec.within}>.`);
      }
      for (const [key, value] of Object.entries(values)) {
        const kind = spec.attributes[key];
        if (!kind) {
          check.warn(`${where(page, node)}: <${name}> has no "${key}" attribute, so it is ignored.`);
          continue;
        }
        props[key] = asKind(value, kind) ?? fail(page, node, `"${key}" on <${name}> must be ${KIND_NAMES[kind]}.`);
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
        const href = linkProp(props.href, node, 'the card');
        if (href?.refused) {
          delete props.href;
          delete copyProps.href;
        } else if (href) {
          props.href = href.html;
          copyProps.href = href.markdown;
        }
        if (typeof props.icon === 'string' && IMAGE_PATH.test(props.icon)) {
          const icon = linkProp(props.icon, node, 'the card icon');
          if (!icon?.refused) {
            props.iconSrc = icon?.html ?? props.icon;
            props.iconMask = /\.svg$/i.test(props.icon) && !/\.color\.svg$/i.test(props.icon);
          }
          delete props.icon;
        }
      }
      claimId(props.id, node);
    }
    node.data = { ...node.data, props, copyProps };
    prepareChildren(node, name);
    const holds = isHtmlTag(name) ? undefined : COMPONENTS[name]?.holds;
    if (holds) {
      for (const child of node.children ?? []) {
        if (!isElement(child) || !holds.includes(child.name ?? '')) {
          fail(page, child, `<${name}> can only hold ${holds.map((h) => `<${h}>`).join(' and ')}.`);
        }
      }
    }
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
          fail(page, node, 'a {…} expression is code, and plainnib pages run no code. Write the text out, or use {/* … */} for a comment.');
        }
        continue; // a comment
      }
      // A line holding only components, such as `<Tab value="npm">Text</Tab>`, is read as those components.
      if (node.type === 'paragraph' && onlyComponents(node)) {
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
      if (isElement(node)) prepareElement(node, parentName);
      else if (node.children) prepareChildren(node, undefined);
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

  prepareChildren(tree, undefined);
  return ids;
}

const KIND_NAMES: Record<AttributeKind, string> = {
  text: 'text',
  number: 'a number, such as {1}',
  boolean: 'true or false',
  list: "a list of text, such as {['npm', 'pnpm']}",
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
  return Array.isArray(value) ? value : undefined;
}

/** The value of an attribute written as `{…}`, when it is plain data: never run, only read. */
function readLiteral(node: EsNode): PropValue | undefined {
  if (node.type === 'Literal') {
    const value = node.value;
    return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' ? value : undefined;
  }
  if (node.type === 'TemplateLiteral' && (node.expressions?.length ?? 0) === 0) {
    return node.quasis?.[0]?.value.cooked ?? undefined;
  }
  if (node.type === 'ArrayExpression') {
    const items = (node.elements ?? []).map((item) => (item ? readLiteral(item) : undefined));
    return items.every((item) => typeof item === 'string') ? (items as string[]) : undefined;
  }
  return undefined;
}

function onlyComponents(paragraph: MdNode): boolean {
  const children = paragraph.children ?? [];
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

/** A node that remark-rehype turns into the HTML element named in `hName`. */
function el(tag: string, properties: Record<string, unknown>, children: MdNode[] = [], from?: MdNode): MdNode {
  return { type: 'lgElement', data: { hName: tag, hProperties: properties }, children, position: from?.position };
}
const text = (value: string): MdNode => ({ type: 'text', value });
const raw = (value: string): MdNode => ({ type: 'html', value });

function calloutHtml(type: CalloutType, title: string | undefined, content: MdNode[], from?: MdNode): MdNode {
  const label = title ?? CALLOUT_LABELS[type];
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

/** Replaces the components and GitHub alerts in a prepared tree with the HTML they stand for. */
export function componentsToHtml(tree: MdNode): void {
  const counts = { tabs: 0, accordions: 0 };
  const all = (nodes: MdNode[] | undefined) => (nodes ?? []).map(convert);

  const convert = (node: MdNode): MdNode => {
    const alert = node.data?.alert;
    if (alert) return calloutHtml(alert.type, alert.label, all(node.children), node);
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
        return calloutHtml(type, props.title as string | undefined, content(), node);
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
        const labels = tabs.map((tab, i) => String(tab.data?.props?.value ?? items[i] ?? `Tab ${i + 1}`));
        const chosen = Math.min(Math.max(Number(props.defaultIndex ?? 0), 0), Math.max(tabs.length - 1, 0));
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
      default:
        return el('div', {}, content(), node);
    }
  };

  tree.children = all(tree.children);
}

// ---- The Markdown copy ------------------------------------------------------------------------

const strong = (value: string): MdNode => ({ type: 'strong', children: [text(value)] });
const paragraph = (children: MdNode[]): MdNode => ({ type: 'paragraph', children });

/**
 * Replaces the components and GitHub alerts in a prepared tree with plain Markdown, for the page's
 * copy, search and AI tools. Links take the copy's form. `renderHtml` turns kept HTML tags into HTML.
 */
export function componentsToMarkdown(tree: MdNode, renderHtml: (node: MdNode) => string): void {
  const all = (nodes: MdNode[] | undefined): MdNode[] => (nodes ?? []).flatMap(convert);

  const convert = (node: MdNode): MdNode[] => {
    const alert = node.data?.alert;
    if (alert) return [{ type: 'blockquote', children: [paragraph([strong(alert.label)]), ...all(node.children)] }];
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
        const label = typeof props.title === 'string' ? props.title : CALLOUT_LABELS[type];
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
          paragraph([strong(String(tab.data?.copyProps?.value ?? items[i] ?? `Tab ${i + 1}`))]),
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
