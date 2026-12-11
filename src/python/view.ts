import { descriptionBlocks, list, oneLine, plainLine } from '../api/blocks.ts';
import type { ReaderLinks } from '../api/reader.ts';
import { cutShort, MAX_PRINTED } from '../limits.ts';
import { codeNode } from '../markdown/code.ts';
import { fileMarkdown, madeHeading, withCopy, type ExpandContext } from '../markdown/expand.ts';
import { el, inlineCode, paragraph, strong, text, type MdNode } from '../markdown/nodes.ts';
import { icons } from '../theme/icons.ts';
import { encodePath } from '../util.ts';
import { exprParts, exprText, parameterItems } from './expr.ts';
import type { PyClass, PyDocItem, PyDump, PyExpr, PyFunction, PyModule, PyObject, PySection, PyTypeParameter } from './model.ts';
import type { Home, PageNode, Plan, Shown } from './plan.ts';

/*
 * What Python pages show. A module's page: what it is, a link to its source, its docstring, then
 * its submodules and classes, each linked to its page, and its type aliases, attributes and
 * functions in full. A class's page: its bases, its docstring, then its attributes and methods
 * in full, and the classes inside it. A function, attribute or type alias is shown under a heading
 * whose id is its dotted path: its signature, its labels (such as `property`), a link to its source
 * and its docstring.
 *
 * Docstrings are untrusted Markdown, shown by `fileMarkdown`: any HTML as text, and only web,
 * relative and `#` links kept. A docstring griffe parsed (with `--docstyle`) is shown in its
 * sections, such as Parameters and Returns, each a label and a list; otherwise it is shown whole.
 * Names in annotations, bases and docstrings' types link to where the package shows them.
 */

/** What drawing a page needs. */
export interface View {
  dump: PyDump;
  plan: Plan;
  links: ReaderLinks;
  context: ExpandContext;
  /** Where links to the source start, such as `https://github.com/owner/repo/blob/main/src/`; none without them. */
  source?: string;
}

/** The longest signature shown on one line, as Python's style guide has it; a longer one has a line for each parameter. */
const LINE_LENGTH = 88;

/** What each kind of docstring section is called on a page. */
const SECTION_TITLES: Record<string, string> = {
  parameters: 'Parameters',
  'other parameters': 'Other parameters',
  'type parameters': 'Type parameters',
  raises: 'Raises',
  warns: 'Warns',
  returns: 'Returns',
  yields: 'Yields',
  receives: 'Receives',
  attributes: 'Attributes',
  functions: 'Functions',
  classes: 'Classes',
  'type aliases': 'Type aliases',
  modules: 'Modules',
  examples: 'Examples',
  deprecated: 'Deprecated',
};

/** The sections whose items are members, whose names link to where they are shown. */
const MEMBER_SECTIONS = new Set(['attributes', 'functions', 'classes', 'type aliases', 'modules']);
/** The sections whose items have defaults. */
const PARAMETER_SECTIONS = new Set(['parameters', 'other parameters', 'type parameters']);

// ---- Small parts ---------------------------------------------------------------------------------

const linkTo = (url: string, children: MdNode[], view: View): MdNode => ({ type: 'link', url, position: view.context.position, children });

/** Where an object is shown, as a link's address. */
function homeUrl(home: Home, view: View): string {
  return view.links.to(home.page.slug, home.anchor);
}

/** The address of what a name stands for where `scope` is, when the package shows it. */
function nameUrl(name: string, scope: PyObject, view: View, inside = false): string | undefined {
  const target = view.plan.resolve(name, scope, inside);
  const home = target && view.plan.homes.get(target);
  return home && homeUrl(home, view);
}

/** An expression in one line, cut short when it is very long. */
function exprLine(expr: PyExpr): string {
  return cutShort(exprText(expr).replace(/\s*\n\s*/g, ' '));
}

/** An expression as running text inside code, with each name the package shows linked to it. */
function exprInCode(expr: PyExpr, scope: PyObject, view: View, inside = false): MdNode[] {
  const parts = exprParts(expr);
  if (exprText(expr).length > MAX_PRINTED) return [text(exprLine(expr))];
  return parts.map((part) => {
    if (typeof part === 'string') return text(part.replace(/\s*\n\s*/g, ' '));
    const url = nameUrl(part.name, scope, view, inside);
    return url === undefined ? text(part.name) : linkTo(url, [text(part.name)], view);
  });
}

/** An expression as code, such as an annotation, with each name the package shows linked to it. */
function exprCode(expr: PyExpr, scope: PyObject, view: View, inside = false): MdNode {
  const parts = exprInCode(expr, scope, view, inside);
  const whole = exprLine(expr);
  if (!parts.some((part) => part.type === 'link')) return inlineCode(whole);
  const [only] = parts;
  // A name alone is a link around its code, as a type's name is on other API pages.
  if (parts.length === 1 && only) return linkTo(only.url as string, [inlineCode(whole)], view);
  return withCopy(el('code', {}, parts), [inlineCode(whole)]);
}

/** A bold label over a part of an entry, such as "Parameters". */
function groupLabel(words: string): MdNode {
  return { type: 'paragraph', children: [strong(words)], data: { hProperties: { className: ['api-group'] } } };
}

/** A list whose items are blocks: tight when each item is one paragraph, else with each block its own paragraph. */
function itemList(items: MdNode[][]): MdNode {
  const made = list(items);
  if (items.some((item) => item.length > 1)) {
    made.spread = true;
    for (const item of made.children ?? []) item.spread = true;
  }
  return made;
}

/** Small tags after a name, such as `property`; the Markdown copy has them in brackets. */
function tags(labels: string[]): MdNode[] {
  return labels.flatMap((label, i) => [
    ...(i > 0 ? [text(' ')] : []),
    withCopy(el('span', { className: ['type-tag'] }, [text(label)]), [text(`(${label})`)]),
  ]);
}

/** The first paragraph of a docstring, when it can be a page's lead: one plain line. */
export function leadOf(object: PyObject): string | undefined {
  const first = object.docstring?.text.trim().split(/\n[ \t]*\n/)[0];
  const lead = plainLine(first);
  return lead === undefined ? undefined : oneLine(lead);
}

/** Markdown without its first paragraph when that paragraph is `lead`, which the page already shows under its title. */
function withoutLead(markdown: string, lead: string | undefined): string {
  if (lead === undefined) return markdown;
  const [first = '', ...rest] = markdown.trim().split(/\n[ \t]*\n/);
  return oneLine(first) === lead ? rest.join('\n\n') : markdown;
}

/** A callout saying an object is deprecated, with why when the code says. */
function deprecatedNotice(object: PyObject, view: View): MdNode[] {
  if (object.deprecated === undefined) return [];
  const words = `This ${object.kind === 'type alias' ? 'type alias' : object.kind} is deprecated: it may be removed in a later version.`;
  const why = typeof object.deprecated === 'string' ? fileMarkdown(object.deprecated, view.context, view.dump.file) : [];
  const notice = el('div', { className: ['callout', 'callout-warn', 'api-deprecated'], role: 'note' }, [
    { type: 'html', value: `<span class="callout-icon">${icons.warn}</span>` },
    el('div', { className: ['callout-content'] }, [el('p', { className: ['callout-title'] }, [text('Deprecated')]), paragraph([text(words)]), ...why]),
  ]);
  return [withCopy(notice, [{ type: 'blockquote', children: [paragraph([strong('Deprecated')]), paragraph([text(words)]), ...structuredClone(why)] }])];
}

/** "Source: `geometry/shapes.py`, lines 86–116", linked to those lines on GitHub, when the site links to its source. */
function sourceLine(object: PyObject, view: View): MdNode[] {
  if (view.source === undefined || object.file === undefined) return [];
  const { lineno: first, endlineno: last } = object;
  const lines = object.kind === 'module' || first === undefined ? undefined : last === undefined || last === first ? [first] : [first, last];
  const anchor = lines === undefined ? '' : `#${lines.map((line) => `L${line}`).join('-')}`;
  const url = view.source + encodePath(object.file) + anchor;
  const words = lines === undefined ? '' : lines.length === 1 ? `, line ${first}` : `, lines ${first}–${last}`;
  return [paragraph([text('Source: '), linkTo(url, [inlineCode(object.file)], view), text(`${words}.`)])];
}

/** The line at the top of a module's or class's page: `module geometry.shapes`, or `class geometry.shapes.Circle(Shape)` with its bases linked. */
function kindLine(page: PageNode, view: View): MdNode {
  const { object } = page;
  const parts: MdNode[] = [text(page.path)];
  let copy = page.path;
  if (object.kind === 'class') {
    const params = typeParametersText(object.typeParameters);
    if (params) parts.push(text(params));
    copy += params;
    if (object.bases.length > 0) {
      parts.push(text('('));
      object.bases.forEach((base, i) => {
        if (i > 0) parts.push(text(', '));
        parts.push(...exprInCode(base, object, view));
      });
      parts.push(text(')'));
      copy += `(${object.bases.map(exprLine).join(', ')})`;
    }
  }
  const line = el('p', { className: ['api-endpoint'] }, [
    el('span', { className: ['api-method'] }, [text(object.kind)]),
    text(' '),
    el('code', { className: ['api-path'] }, parts),
  ]);
  return withCopy(line, [paragraph([inlineCode(`${object.kind} ${copy}`)])]);
}

/** Type parameters as written after a name: `[T, *Ts, **P]`, or `''` when there are none. */
function typeParametersText(params: PyTypeParameter[]): string {
  if (params.length === 0) return '';
  const written = params.map((param) => {
    const star = param.kind === 'type-var-tuple' ? '*' : param.kind === 'param-spec' ? '**' : '';
    let item = `${star}${param.name}`;
    if (param.annotation !== undefined) item += `: ${exprLine(param.annotation)}`;
    if (param.default !== undefined) item += ` = ${exprLine(param.default)}`;
    return item;
  });
  return `[${written.join(', ')}]`;
}

/** A function's decorators' names, such as `classmethod` for `@classmethod`. */
function decoratorNames(decorators: PyExpr[]): Set<string> {
  return new Set(decorators.map((decorator) => exprLine(decorator).split('(')[0]?.split('.').pop() ?? ''));
}

/** Whether a function is a method that is passed its instance or class first, as `self` or `cls`. */
function takesSelf(fn: PyFunction): boolean {
  return fn.parent?.kind === 'class' && !fn.labels.includes('staticmethod') && /^(self|cls)$/.test(fn.parameters[0]?.name ?? '');
}

/** A function's signature as Python writes it, after its decorators, without `def`, `self` and `cls`. */
function functionCode(fn: PyFunction): string {
  const params = takesSelf(fn) ? fn.parameters.slice(1) : fn.parameters;
  const items = parameterItems(params.map((param) => ({ name: param.name, kind: param.kind, ...(param.annotation === undefined ? {} : { annotation: exprLine(param.annotation) }), default: param.default })));
  const start = `${fn.labels.includes('async') ? 'async ' : ''}${fn.name}${typeParametersText(fn.typeParameters)}(`;
  const end = `)${fn.returns === undefined ? '' : ` -> ${exprLine(fn.returns)}`}`;
  let line = `${start}${items.join(', ')}${end}`;
  if (line.length > LINE_LENGTH && items.length > 0) line = `${start}\n${items.map((item) => `    ${item},`).join('\n')}\n${end}`;
  return [...fn.decorators.map((decorator) => `@${exprLine(decorator)}`), line].join('\n');
}

/** What a member is, as Python writes it: a function's signature, `name: type = value`, or `type Name = value`. */
function memberCode(object: PyObject): string | undefined {
  switch (object.kind) {
    case 'function':
      return functionCode(object);
    case 'attribute': {
      let code = object.name;
      if (object.annotation !== undefined) code += `: ${exprLine(object.annotation)}`;
      // What `self.x = x` sets isn't a value of the class's own.
      if (object.value !== undefined && !object.labels.includes('instance-attribute')) code += ` = ${exprLine(object.value)}`;
      return code;
    }
    case 'type alias':
      return `type ${object.name}${typeParametersText(object.typeParameters)}${object.value === undefined ? '' : ` = ${exprLine(object.value)}`}`;
    default:
      return undefined;
  }
}

/** What a member's tags say: its labels, but for those its code shows already, such as a decorator's, and the obvious. */
function shownLabels(object: PyObject): string[] {
  const decorated = object.kind === 'function' || object.kind === 'class' ? decoratorNames(object.decorators) : new Set<string>();
  return object.labels.filter((label) => label !== 'module-attribute' && label !== 'async' && !decorated.has(label));
}

// ---- Docstrings ----------------------------------------------------------------------------------

/** A line that starts an example typed at Python's prompt, as docstrings show them, outside an indented code block. */
const PROMPT = /^ {0,3}>>>( |$)/;
/** A line that starts or ends a fenced code block. */
const FENCE = /^ {0,3}(`{3,}|~{3,})/;

/**
 * Markdown from a docstring, with each run of lines typed at Python's prompt (`>>> …`, until a
 * blank line) made a Python code block, as Python's own tools show them, rather than the quotes
 * Markdown would make of `>`.
 */
export function withDoctests(markdown: string): string {
  if (!markdown.includes('>>>')) return markdown;
  const lines = markdown.split('\n');
  const out: string[] = [];
  let fence: string | undefined;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] as string;
    const marks = FENCE.exec(line)?.[1];
    if (fence !== undefined) {
      if (marks !== undefined && marks[0] === fence[0] && marks.length >= fence.length) fence = undefined;
      out.push(line);
    } else if (marks !== undefined) {
      fence = marks;
      out.push(line);
    } else if (PROMPT.test(line)) {
      // The block's lines, up to a blank one, without the spaces the first one starts with.
      const indent = spacesBefore(line);
      const block: string[] = [];
      for (; i < lines.length && (lines[i] as string).trim() !== ''; i++) {
        const each = lines[i] as string;
        block.push(each.slice(Math.min(indent, spacesBefore(each))));
      }
      i--;
      // A fence longer than any run of backticks in the example, so none of them ends it.
      let longest = 2;
      for (const text of block) for (const run of text.match(/`+/g) ?? []) longest = Math.max(longest, run.length);
      const ticks = '`'.repeat(longest + 1);
      out.push(`${ticks}python`, ...block, ticks);
    } else {
      out.push(line);
    }
  }
  return out.join('\n');
}

/** How many spaces a line starts with. */
function spacesBefore(line: string): number {
  return line.length - line.trimStart().length;
}

/** Markdown from a docstring as blocks: untrusted, with examples typed at Python's prompt made code. */
function docMarkdown(markdown: string, view: View): MdNode[] {
  return descriptionBlocks(withDoctests(markdown), view.context, view.dump.file);
}

/** An object's docstring: in sections when griffe parsed it, else whole. `lead`, when the page shows it already, is left out. */
function docstringBlocks(object: PyObject, view: View, lead?: string): MdNode[] {
  const { docstring } = object;
  if (!docstring) return [];
  if (!docstring.sections || docstring.sections.length === 0) return docMarkdown(withoutLead(docstring.text, lead), view);
  return docstring.sections.flatMap((section, i) => sectionBlocks(section, object, view, i === 0 ? lead : undefined));
}

/** One section of a parsed docstring. */
function sectionBlocks(section: PySection, object: PyObject, view: View, lead: string | undefined): MdNode[] {
  const { context } = view;
  if (section.text !== undefined) return docMarkdown(withoutLead(section.text, lead), view);
  const title = section.title ?? SECTION_TITLES[section.kind] ?? section.kind.charAt(0).toUpperCase() + section.kind.slice(1);
  if (section.items) {
    if (section.items.length === 0) return [];
    return [groupLabel(title), itemList(section.items.map((item) => docItem(item, section, object, view)))];
  }
  if (section.examples) {
    const blocks: MdNode[] = [];
    for (const part of section.examples) {
      if (part.code) blocks.push(codeNode({ lang: 'python', code: cutShort(part.text), lines: [] }, context.position));
      else blocks.push(...docMarkdown(part.text, view));
    }
    return blocks.length > 0 ? [groupLabel(title), ...blocks] : [];
  }
  if (section.note) {
    const { note } = section;
    // A deprecation's version, or an admonition's kind, such as "note", which its title says already.
    const since = section.kind === 'deprecated' && note.annotation !== undefined ? [paragraph([text('Since version '), inlineCode(exprLine(note.annotation)), text('.')])] : [];
    return [groupLabel(title), ...since, ...docMarkdown(note.description, view)];
  }
  return [];
}

/** One item of a docstring section: its name, type and default, then its description. */
function docItem(item: PyDocItem, section: PySection, object: PyObject, view: View): MdNode[] {
  const inside = object.kind === 'class' || object.kind === 'module';
  const words: MdNode[] = [];
  if (item.name !== undefined) {
    const url = MEMBER_SECTIONS.has(section.kind) ? nameUrl(item.name, object, view, true) : undefined;
    const name = inlineCode(item.name);
    words.push(url === undefined ? name : linkTo(url, [name], view));
  }
  if (item.annotation !== undefined) {
    if (words.length > 0) words.push(text(': '));
    words.push(exprCode(item.annotation, object, view, inside));
  }
  // What `*args` and `**kwargs` start as, `()` and `{}`, goes without saying.
  if (item.value !== undefined && PARAMETER_SECTIONS.has(section.kind) && !item.name?.startsWith('*')) {
    words.push(text(' (default '), inlineCode(exprLine(item.value)), text(')'));
  }
  const description = docMarkdown(item.description, view);
  const blocks: MdNode[] = [];
  if (words.length > 0) {
    // A short description follows its name on the same line, as Python's docs write them.
    const [first] = description;
    if (description.length === 1 && first?.type === 'paragraph') {
      words.push(text(' – '), ...(first.children ?? []));
      description.length = 0;
    }
    blocks.push(paragraph(words));
  }
  blocks.push(...description);
  return blocks;
}

// ---- Members -------------------------------------------------------------------------------------

/** A member shown on `page`: its heading, then itself in full, or where it is shown when it is shown elsewhere. */
function memberBlocks(shown: Shown, page: PageNode, view: View): MdNode[] {
  const { context } = view;
  const object = shown.object as PyObject;
  const path = `${page.path}.${shown.name}`;
  const heading = madeHeading(3, [inlineCode(shown.name)], context);
  // Its id is its dotted path, which no other heading's id can be: those have no dots.
  heading.data = { ...heading.data, headingId: path };
  const blocks: MdNode[] = [heading];
  const home = view.plan.homes.get(object);
  if (home && home.anchor !== path) {
    blocks.push(paragraph([text('Imported from '), linkTo(homeUrl(home, view), [inlineCode(home.path)], view), text('.')]));
    const lead = leadOf(object);
    if (lead !== undefined) blocks.push(paragraph([text(lead)]));
    return blocks;
  }
  const labels = shownLabels(object);
  if (labels.length > 0) blocks.push(paragraph(tags(labels)));
  const code = memberCode(object);
  if (code !== undefined) blocks.push(codeNode({ lang: 'python', code: cutShort(code), lines: [] }, context.position));
  blocks.push(...sourceLine(object, view), ...deprecatedNotice(object, view), ...docstringBlocks(object, view));
  return blocks;
}

/** A link to a module's or class's page, with the first line of its docstring. */
function pageItem(name: string, object: PyObject, view: View, from?: string): MdNode[] {
  const home = view.plan.homes.get(object);
  const words: MdNode[] = [home ? linkTo(homeUrl(home, view), [inlineCode(name)], view) : inlineCode(name)];
  if (from !== undefined) words.push(text(' (imported from '), inlineCode(from), text(')'));
  const lead = leadOf(object);
  if (lead !== undefined) words.push(text(` – ${lead}`));
  return [paragraph(words)];
}

/** The sections of a module's or class's page that show what is in it. */
function memberSections(page: PageNode, view: View): MdNode[] {
  const { context } = view;
  const isClass = page.object.kind === 'class';
  const modules: MdNode[][] = page.modules.map((module) => pageItem(module.path, module.object, view));
  const classes: MdNode[][] = [];
  const entries: Record<'type alias' | 'attribute' | 'function', MdNode[]> = { 'type alias': [], attribute: [], function: [] };
  const others: MdNode[][] = [];
  for (const shown of page.members) {
    const object = shown.object;
    if (!object) {
      // Imported from outside the package.
      others.push([paragraph([inlineCode(shown.name), text(' (imported from '), inlineCode(shown.alias?.target ?? ''), text(')')])]);
      continue;
    }
    const home = view.plan.homes.get(object);
    const from = home && home.page !== shown.page ? home.path : undefined;
    if (object.kind === 'module') modules.push(pageItem(shown.name, object, view, from ?? object.path));
    else if (object.kind === 'class') classes.push(pageItem(shown.name, object, view, shown.page ? undefined : (home?.path ?? object.path)));
    else entries[object.kind].push(...memberBlocks(shown, page, view));
  }
  const heading = (words: string) => madeHeading(2, [text(words)], context);
  const blocks: MdNode[] = [];
  const add = (title: string, made: MdNode[]) => {
    if (made.length > 0) blocks.push(heading(title), ...made);
  };
  if (isClass) {
    add('Attributes', entries.attribute);
    add('Methods', entries.function);
    add('Type aliases', entries['type alias']);
    if (classes.length > 0) add('Classes', [itemList(classes)]);
  } else {
    if (modules.length > 0) add('Modules', [itemList(modules)]);
    if (classes.length > 0) add('Classes', [itemList(classes)]);
    add('Type aliases', entries['type alias']);
    add('Attributes', entries.attribute);
    add('Functions', entries.function);
  }
  if (others.length > 0) add('Other names', [itemList(others)]);
  return blocks;
}

// ---- Pages ---------------------------------------------------------------------------------------

/** The blocks of a module's or class's page. `lead` is its docstring's first line when the page shows it under its title. */
export function pageBlocks(page: PageNode, lead: string | undefined, view: View): MdNode[] {
  const { object } = page;
  const blocks: MdNode[] = [kindLine(page, view)];
  if (object.kind === 'class' && object.decorators.length > 0) {
    blocks.push(paragraph([text('Decorated with '), ...object.decorators.flatMap((decorator, i) => [...(i > 0 ? [text(', ')] : []), exprCode(decorator, object, view)]), text('.')]));
  }
  const labels = shownLabels(object);
  if (labels.length > 0) blocks.push(paragraph(tags(labels)));
  blocks.push(...sourceLine(object, view), ...deprecatedNotice(object, view), ...docstringBlocks(object, view, lead));
  blocks.push(...memberSections(page, view));
  return blocks;
}

/** The entry folder's own page: every module and class, each linked to its page with the first line of its docstring. */
export function overviewBlocks(view: View): MdNode[] {
  const { context, plan } = view;
  const modules = plan.pages.filter((page) => page.object.kind === 'module');
  const classes = plan.pages.filter((page) => page.object.kind === 'class');
  const blocks: MdNode[] = [];
  if (modules.length > 0) blocks.push(madeHeading(2, [text('Modules')], context), itemList(modules.map((page) => pageItem(page.path, page.object as PyModule, view))));
  if (classes.length > 0) blocks.push(madeHeading(2, [text('Classes')], context), itemList(classes.map((page) => pageItem(page.path, page.object as PyClass, view))));
  return blocks;
}
