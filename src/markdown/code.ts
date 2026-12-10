import type { Page } from '../content/load.ts';
import type { CodeBlock, LineMarks, MdNode, Position, Props } from './nodes.ts';

/*
 * Code blocks: the words after a fence's language (`title="…"`, `lineNumbers`, `tab="…"`,
 * `tab-group="…"`, `ts2js` and `twoslash`), the `[!code …]` marks written in comments, code blocks
 * in a row that become tabs, and `package-install` blocks. The words and the marks follow Fumadocs
 * and Shiki's transformers (both MIT), so pages can move between them; the code is ours. A `ts2js`
 * or `twoslash` block is read here as any other, and noted: once TypeScript has started, a `ts2js`
 * block becomes its tabs (see `src/markdown/ts2js.ts`), and a `twoslash` block gets its hover info
 * (see `src/markdown/hover.ts`).
 *
 * Everything here works on the Markdown tree, before any HTML is made, so the HTML, the Markdown
 * copy and search all see the code as shown.
 */

/** A code block, or a set of code tabs, and where it sits in the page's source. */
export interface CodeRun {
  /** The code node, or the tab set (a `Tabs` element) that took its place. */
  node: MdNode;
  start: number;
  end: number;
  /** Whether its Markdown form differs from its source, so a `.md` page's copy must rewrite it. */
  changed: boolean;
}

/** One code block, read. */
interface ReadBlock {
  /** The code node, or for an install block, its tab set. */
  node: MdNode;
  changed: boolean;
  words: FenceWords;
}

/** The words written after a fence's language. */
interface FenceWords {
  title?: string;
  lineNumbers?: number;
  /** The tab's label; `''` when `tab` has no value. */
  tab?: string;
  tabGroup?: string;
  /** Show the JavaScript TypeScript writes from the block beside it, in tabs. */
  ts2js?: boolean;
  /** Check the block with TypeScript, and show the types of its names. */
  twoslash?: boolean;
}

/** Install blocks become tabs in this group, so the reader's choice holds across the site. */
export const PACKAGE_MANAGER_GROUP = 'package-manager';

/**
 * The languages a `ts2js` block can be written in, and the language of the JavaScript each gives.
 * A `twoslash` block can be written in the same ones.
 */
export const TS2JS_LANGUAGES: Readonly<Record<string, 'js' | 'jsx'>> = { ts: 'js', typescript: 'js', tsx: 'jsx' };

/**
 * Reads every code block in a tree: its words, its marks, and `package-install`. Code blocks in a
 * row with `tab="…"` become one tab set, as do install blocks. Returns each block and tab set with
 * where it was in the source.
 */
export function prepareCode(tree: MdNode, page: Page, warn: (message: string) => void): CodeRun[] {
  const runs: CodeRun[] = [];
  const lineOf = (node: MdNode) => (node.position?.start.line ?? 1) + page.bodyLine - 1;

  /** Reads one code block. An install block comes back as its tab set. */
  const read = (node: MdNode): ReadBlock => {
    // A block a component made, such as a JSON Schema's example, is shown exactly as it is.
    if (node.data?.code) return { node, changed: false, words: {} };
    // The words of an included code file are written on its `<include>` tag, as `meta`.
    const where = node.data?.wordsAt ?? `${page.file}:${lineOf(node)}`;
    const lang = node.lang ?? '';
    const words = readWords(node.meta ?? '', (message) => warn(`${where}: ${message}.`));
    const hadWords = (node.meta ?? '').trim() !== '';
    node.meta = null;
    if (lang === 'package-install') {
      if (hadWords) warn(`${where}: a package-install block takes no words after its name, so they are ignored.`);
      const commands = installCommands(node.value ?? '', (line, message) => warn(`${page.file}:${lineOf(node) + 1 + line}: ${message}`));
      const tabs = INSTALL_TABS.map((manager) => ({
        label: manager,
        node: codeNode({ lang: 'bash', code: commands[manager], lines: [] }, node.position),
      }));
      return { node: tabSet(tabs, PACKAGE_MANAGER_GROUP, node.position), changed: true, words: {} };
    }
    if (words.tabGroup !== undefined && words.tab === undefined) {
      warn(`${where}: "tab-group" works with "tab", such as tab="npm" tab-group="${words.tabGroup}", so it is ignored.`);
    }
    if (words.twoslash && !Object.hasOwn(TS2JS_LANGUAGES, lang.toLowerCase())) {
      warn(`${where}: "twoslash" works with TypeScript code blocks, such as ts or tsx, so it is ignored.`);
      words.twoslash = false;
    }
    // Hover info marks, such as `// ^?`, would be written into the JavaScript too, so one block can't have both.
    if (words.twoslash && words.ts2js) {
      warn(`${where}: "twoslash" and "ts2js" can't be used on one block, so "ts2js" is ignored.`);
      words.ts2js = false;
    }
    if (words.ts2js && !Object.hasOwn(TS2JS_LANGUAGES, lang.toLowerCase())) {
      warn(`${where}: "ts2js" works with TypeScript code blocks, such as ts or tsx, so it is ignored.`);
      words.ts2js = false;
    }
    if (words.ts2js && words.tab !== undefined) {
      warn(`${where}: "ts2js" makes tabs of its own, TypeScript and JavaScript, so ${words.tabGroup === undefined ? '"tab" is' : '"tab" and "tab-group" are'} ignored.`);
      delete words.tab;
      delete words.tabGroup;
    }
    // The code starts on the line after the fence; an indented block has no fence.
    const fenced = /^(?:`{3,}|~{3,})/.test(page.body.slice(node.position?.start.offset ?? 0));
    const firstLine = lineOf(node) + (fenced ? 1 : 0);
    const marks = readMarks(node.value ?? '', (line, message) => warn(`${page.file}:${firstLine + line}: ${message}`));
    const block: CodeBlock = { lang, code: marks.code, lines: marks.lines };
    if (words.title !== undefined) block.title = words.title;
    if (words.lineNumbers !== undefined) block.lineNumbers = words.lineNumbers;
    const changed = hadWords || marks.code !== node.value;
    node.value = marks.code;
    node.data = { ...node.data, code: block };
    if (words.ts2js) node.data.ts2js = { where, file: page.file, firstLine, sourceLines: marks.sourceLines };
    if (words.twoslash) node.data.twoslash = { where, file: page.file, firstLine, sourceLines: marks.sourceLines };
    return { node, changed, words };
  };

  const visit = (parent: MdNode) => {
    const children = parent.children;
    if (!children) return;
    const kept: MdNode[] = [];
    /** Code blocks with `tab` in a row, waiting to become one tab set. */
    let pending: { label: string; node: MdNode }[] = [];
    let group: string | undefined;
    const flush = () => {
      if (pending.length === 0) return;
      const first = pending[0]?.node.position;
      const last = pending.at(-1)?.node.position;
      const position = first && last ? { start: first.start, end: last.end } : undefined;
      const set = tabSet(pending, group, position);
      kept.push(set);
      runs.push({ node: set, start: first?.start.offset ?? 0, end: last?.end.offset ?? 0, changed: true });
      pending = [];
      group = undefined;
    };
    for (const child of children) {
      if (child.type !== 'code') {
        flush();
        visit(child);
        kept.push(child);
        continue;
      }
      const { node, changed, words } = read(child);
      if (words.tab === undefined) {
        flush();
        kept.push(node);
        runs.push({ node, start: child.position?.start.offset ?? 0, end: child.position?.end.offset ?? 0, changed });
        continue;
      }
      // A block naming another group starts a new set.
      if (words.tabGroup !== undefined && group !== undefined && words.tabGroup !== group) flush();
      group ??= words.tabGroup;
      const label = words.tab || words.title || child.lang || `Tab ${pending.length + 1}`;
      pending.push({ label, node });
    }
    flush();
    parent.children = kept;
  };

  visit(tree);
  return runs;
}

/** A code node holding a block that is already read, so it is shown exactly as it is. */
export function codeNode(block: CodeBlock, position?: Position): MdNode {
  return { type: 'code', lang: block.lang, meta: null, value: block.code, position, data: { code: block } };
}

/**
 * A tab set, built as the `Tabs` and `Tab` elements an MDX page would have, so it is drawn, written
 * into the Markdown copy and searched the same way. A group is always remembered between visits.
 * A tab with an `id` gives its panel that id.
 */
export function tabSet(tabs: { label: string; node: MdNode; id?: string }[], group: string | undefined, position?: Position): MdNode {
  const props: Props = group ? { groupId: group, persist: true } : {};
  return {
    type: 'mdxJsxFlowElement',
    name: 'Tabs',
    position,
    data: { props, copyProps: { ...props }, codeTabs: true },
    children: tabs.map(({ label, node, id }) => ({
      type: 'mdxJsxFlowElement',
      name: 'Tab',
      position: node.position,
      data: { props: id === undefined ? { value: label } : ({ value: label, id } as Props), copyProps: { value: label } },
      children: [node],
    })),
  };
}

// ---- The words after the language ------------------------------------------------------------

/** One word: `name`, `name=value`, `name="value"` or `name='value'`. */
const WORD = /\s*([^\s=]+)(?:=(?:"([^"]*)"|'([^']*)'|([^\s"']*)))?/y;

/** Reads the words after a fence's language. Anything else is reported and ignored. */
function readWords(meta: string, problem: (message: string) => void): FenceWords {
  const words: FenceWords = {};
  WORD.lastIndex = 0;
  for (let match = WORD.exec(meta); match; match = WORD.exec(meta)) {
    const name = match[1] ?? '';
    const value = match[2] ?? match[3] ?? match[4];
    switch (name) {
      case 'title':
        if (value) words.title = value;
        else problem('"title" needs a value, such as title="src/app.ts"');
        break;
      case 'lineNumbers':
        if (value === undefined) words.lineNumbers = 1;
        else if (/^\d+$/.test(value)) words.lineNumbers = Number(value);
        else problem(`"lineNumbers" takes the first line's number, such as lineNumbers=4, not ${value}`);
        break;
      case 'tab':
        words.tab = value ?? '';
        break;
      case 'tab-group':
        if (value) words.tabGroup = value;
        else problem('"tab-group" needs a name, such as tab-group="package-manager"');
        break;
      case 'ts2js':
        if (value === undefined) words.ts2js = true;
        else problem(`"ts2js" takes no value, so ts2js=${value} is ignored`);
        break;
      case 'twoslash':
        if (value === undefined) words.twoslash = true;
        else problem(`"twoslash" takes no value, so twoslash=${value} is ignored`);
        break;
      default:
        problem(`"${name}" isn't something plainnib reads after a code block's language, so it is ignored`);
    }
  }
  return words;
}

// ---- Marks: [!code …] ------------------------------------------------------------------------

/**
 * A comment at the end of a line that holds only marks, in any of the usual comment styles:
 * `//`, `#`, `--`, `<!-- -->`, `/* *\/` and MDX's `{/* *\/}`. It is matched against the line
 * without its trailing spaces. A mark's words can't hold `[!code`, and each run of spaces can be
 * read only one way, so a long line takes no longer than its length to check.
 */
const MARK_COMMENT = /(\/\/|#|--|<!--|\{\/\*|\/\*)\s*((?:\[!code\s+[^\]\s](?:[^\][]|\[(?!!code))*\]\s*)+)(-->|\*\/\}|\*\/)?$/;
const CLOSERS: Record<string, string | undefined> = { '<!--': '-->', '/*': '*/', '{/*': '*/}' };

interface Mark {
  kind: 'highlight' | 'add' | 'remove' | 'focus' | 'word';
  /** How many lines it marks, starting with its own. */
  count: number;
  word?: string;
}

const LINE_MARKS: Record<string, Mark['kind']> = { highlight: 'highlight', hl: 'highlight', '++': 'add', '--': 'remove', focus: 'focus' };

/** Reads what is inside `[!code …]`, such as `highlight:3` or `word:config`. */
function readMark(text: string): Mark | undefined {
  const word = /^word:(.+?)(?::(\d+))?$/.exec(text.trim());
  if (word?.[1]) return { kind: 'word', word: word[1], count: word[2] ? Number(word[2]) : Number.POSITIVE_INFINITY };
  const line = /^(\S+?)(?::(\d+))?$/.exec(text.trim());
  const kind = line?.[1] ? LINE_MARKS[line[1]] : undefined;
  return kind ? { kind, count: line?.[2] ? Number(line[2]) : 1 } : undefined;
}

/**
 * Takes the `[!code …]` marks out of a block's code. A mark at the end of a line marks that line;
 * a mark on a line of its own marks the next line, and its line is dropped. A count (`:3`) marks
 * that many lines; a word mark lasts to the end of the block unless it has one. `[\!code …]` is
 * shown as `[!code …]`, for docs that explain the marks. `sourceLines` gives, for each line shown,
 * its line in `source`, counted from 0.
 */
export function readMarks(
  source: string,
  problem: (line: number, message: string) => void = () => {},
): { code: string; lines: LineMarks[]; sourceLines: number[] } {
  const shown: string[] = [];
  const sourceLines: number[] = [];
  const lines: LineMarks[] = [];
  let waiting: Mark[] = [];
  let running: Mark[] = [];
  source.split('\n').forEach((raw, index) => {
    let text = raw;
    let found: Mark[] = [];
    const match = raw.includes('[!code') ? MARK_COMMENT.exec(raw.trimEnd()) : null;
    if (match && CLOSERS[match[1] ?? ''] === match[3]) {
      const written = [...(match[2] ?? '').matchAll(/\[!code\s+([^\]]+)\]/g)].map((mark) => mark[1] ?? '');
      const marks = written.map(readMark);
      if (marks.every((mark) => mark !== undefined)) {
        found = marks;
        text = raw.slice(0, match.index).trimEnd();
      } else {
        const unknown = written.filter((_, i) => !marks[i]).map((mark) => `[!code ${mark}]`);
        problem(index, `${unknown.join(', ')} isn't a mark plainnib knows, so it is shown as written. The marks are highlight, word, ++, -- and focus.`);
      }
    }
    text = text.replaceAll('[\\!code', '[!code');
    if (found.length > 0 && text.trim() === '') {
      waiting.push(...found);
      return;
    }
    running.push(...waiting, ...found);
    waiting = [];
    const marks: LineMarks = {};
    for (const mark of running) {
      if (mark.kind === 'word') marks.words = [...(marks.words ?? []), mark.word ?? ''];
      else marks[mark.kind] = true;
      mark.count -= 1;
    }
    running = running.filter((mark) => mark.count > 0);
    if (Object.keys(marks).length > 0) lines[shown.length] = marks;
    shown.push(text);
    sourceLines.push(index);
  });
  return { code: shown.join('\n'), lines, sourceLines };
}

// ---- package-install --------------------------------------------------------------------------

type Manager = 'npm' | 'pnpm' | 'yarn' | 'bun';
type Commands = Record<Manager, string>;
const INSTALL_TABS: Manager[] = ['npm', 'pnpm', 'yarn', 'bun'];
const OTHERS = ['pnpm', 'yarn', 'bun'] as const;

/** What each npm install flag is for the other package managers. `null`: they need nothing. */
const INSTALL_FLAGS: Record<string, Record<(typeof OTHERS)[number], string> | null> = {
  '-D': { pnpm: '-D', yarn: '-D', bun: '-D' },
  '--save-dev': { pnpm: '-D', yarn: '-D', bun: '-D' },
  '-E': { pnpm: '-E', yarn: '-E', bun: '-E' },
  '--save-exact': { pnpm: '-E', yarn: '-E', bun: '-E' },
  '-O': { pnpm: '-O', yarn: '-O', bun: '--optional' },
  '--save-optional': { pnpm: '-O', yarn: '-O', bun: '--optional' },
  '-S': null,
  '--save': null,
  '-P': null,
  '--save-prod': null,
};

/**
 * Turns a `package-install` block into commands for npm, pnpm, Yarn and Bun. Each line is a
 * package (`my-package`, `-D my-package`) or an npm command: `npm install`, `npm uninstall`,
 * `npx`, `npm exec`, `npm create`, `npm init`, `npm run`, `npm test` or `npm start`.
 */
export function installCommands(source: string, problem: (line: number, message: string) => void = () => {}): Commands {
  const out: Commands = { npm: '', pnpm: '', yarn: '', bun: '' };
  source.split('\n').forEach((line, index) => {
    let commands = convertLine(line.trim());
    if (!commands) {
      problem(
        index,
        `a package-install block can't turn "${line.trim()}" into the other package managers' commands. ` +
          'Write a package name, or an npm command such as npm install, npx or npm create.',
      );
      commands = { npm: line, pnpm: line, yarn: line, bun: line };
    }
    for (const manager of INSTALL_TABS) out[manager] += `${index > 0 ? '\n' : ''}${commands[manager]}`;
  });
  return out;
}

const join = (...parts: (string | string[])[]) => parts.flat().filter(Boolean).join(' ');

function convertLine(line: string): Commands | undefined {
  if (line === '' || line.startsWith('#')) return { npm: line, pnpm: line, yarn: line, bun: line };
  const words = line.split(/\s+/);
  const [first = '', command = '', ...args] = words;
  if (first === 'npx') return run(line, words.slice(1));
  // Another manager's command is already written for one of them.
  if (['pnpm', 'pnpx', 'yarn', 'bun', 'bunx'].includes(first)) return undefined;
  if (first !== 'npm') return install(`npm install ${line}`, words);
  switch (command) {
    case 'install':
    case 'i':
    case 'add':
    case 'in':
      return install(line, args);
    case 'uninstall':
    case 'un':
    case 'remove':
    case 'rm':
    case 'r':
      return uninstall(line, args);
    case 'exec':
    case 'x':
      return run(line, args);
    case 'create':
    case 'init':
      return create(line, command, args);
    case 'run':
    case 'run-script':
      return script(line, args);
    case 'test':
    case 't':
    case 'start':
      return script(line, [command === 't' ? 'test' : command, ...args], true);
    default:
      return undefined;
  }
}

/** `npm install` with packages becomes `add`; without them, `install`. */
function install(npm: string, args: string[]): Commands | undefined {
  const packages = args.filter((arg) => !arg.startsWith('-'));
  const global = args.some((arg) => arg === '-g' || arg === '--global');
  const flags = { pnpm: [] as string[], yarn: [] as string[], bun: [] as string[] };
  for (const arg of args) {
    if (!arg.startsWith('-') || arg === '-g' || arg === '--global') continue;
    const known = INSTALL_FLAGS[arg];
    for (const manager of OTHERS) {
      if (known) flags[manager].push(known[manager]);
      else if (known === undefined) flags[manager].push(arg);
    }
  }
  if (packages.length === 0) {
    if (global) return undefined;
    return { npm, pnpm: join('pnpm install', flags.pnpm), yarn: join('yarn install', flags.yarn), bun: join('bun install', flags.bun) };
  }
  return {
    npm,
    pnpm: join('pnpm add', global ? '-g' : '', flags.pnpm, packages),
    yarn: join(global ? 'yarn global add' : 'yarn add', flags.yarn, packages),
    bun: join('bun add', global ? '-g' : '', flags.bun, packages),
  };
}

function uninstall(npm: string, args: string[]): Commands | undefined {
  const packages = args.filter((arg) => !arg.startsWith('-'));
  if (packages.length === 0) return undefined;
  const global = args.some((arg) => arg === '-g' || arg === '--global');
  const flags = args.filter((arg) => arg.startsWith('-') && arg !== '-g' && arg !== '--global' && !(arg in INSTALL_FLAGS));
  return {
    npm,
    pnpm: join('pnpm remove', global ? '-g' : '', flags, packages),
    yarn: join(global ? 'yarn global remove' : 'yarn remove', flags, packages),
    bun: join('bun remove', global ? '-g' : '', flags, packages),
  };
}

/** `npx` and `npm exec`: run a package's command without installing it. */
function run(npm: string, args: string[]): Commands | undefined {
  // Before the command's name, `--yes` answers npm's own question and `--` ends npm's options;
  // the others need neither. After it, everything belongs to the command.
  let rest = args;
  while (rest[0] === '-y' || rest[0] === '--yes') rest = rest.slice(1);
  if (rest[0] === '--') rest = rest.slice(1);
  if (rest.length === 0) return undefined;
  return { npm, pnpm: join('pnpm dlx', rest), yarn: join('yarn dlx', rest), bun: join('bunx', rest) };
}

/** `npm create x` and `npm init x` start a project from a starter; a bare `npm init` makes a package.json. */
function create(npm: string, command: string, args: string[]): Commands {
  // npm needs `--` before the starter's own options; the others pass them on as they are.
  const rest = withoutFirstDashes(args);
  if (command === 'init' && !rest.some((arg) => !arg.startsWith('-'))) {
    const quiet = rest.filter((arg) => arg !== '-y' && arg !== '--yes');
    return { npm, pnpm: join('pnpm init', quiet), yarn: join('yarn init', rest), bun: join('bun init', rest) };
  }
  return { npm, pnpm: join('pnpm create', rest), yarn: join('yarn create', rest), bun: join('bun create', rest) };
}

/** `npm run x` and the scripts npm runs by name. Bun's own `bun test` is its test runner, so Bun says `run`. */
function script(npm: string, args: string[], named = false): Commands | undefined {
  const rest = withoutFirstDashes(args);
  if (rest.length === 0) return undefined;
  const verb = named ? '' : 'run';
  return { npm, pnpm: join('pnpm', verb, rest), yarn: join('yarn', verb, rest), bun: join('bun run', rest) };
}

function withoutFirstDashes(args: string[]): string[] {
  const at = args.indexOf('--');
  return at === -1 ? args : [...args.slice(0, at), ...args.slice(at + 1)];
}
