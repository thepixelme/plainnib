import { execFile } from 'node:child_process';
import { withoutControls } from '../util.ts';

export interface GitDates {
  /** The day each file was last committed (`2026-12-08`, in UTC), by its path in the content folder. */
  dates: Map<string, string>;
  /** Why the dates may be missing or wrong. */
  warning?: string;
}

/** How many of a file's changes its page lists. */
export const HISTORY_LENGTH = 10;

/** One change to a file, for its page's history. */
export interface Change {
  /** The commit's full hash. */
  hash: string;
  /** The day it was committed (`2026-12-08`, in UTC), as "last updated" counts it. */
  day: string;
  /** The first line of its message, without anything shaped like an email address. */
  subject: string;
  /** Who wrote it, by name, as the repository's `.mailmap` gives it. `''` when nothing is left of the name. */
  author: string;
}

/** A file's history, following it back through its old names. */
export interface FileHistory {
  /** Everyone who changed it, by name, the most recent first. */
  people: string[];
  /** Its newest changes, newest first: at most `HISTORY_LENGTH`. */
  changes: Change[];
}

export interface GitHistory extends GitDates {
  /** Each file's history, by its path in the content folder today. */
  history: Map<string, FileHistory>;
}

function git(cwd: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile('git', args, { cwd, maxBuffer: 256 * 1024 * 1024 }, (error, stdout) => {
      if (error) reject(error);
      else resolve(stdout);
    });
  });
}

/** The settings that read git, so messages name the ones that are on. */
interface GitUse {
  lastUpdated: boolean;
  pageHistory: boolean;
}

function noRepositoryWarning(use: GitUse): string {
  if (!use.pageHistory) return '"lastUpdated" needs the content folder to be in a git repository, with git installed, so no dates are shown.';
  if (!use.lastUpdated) return '"pageHistory" needs the content folder to be in a git repository, with git installed, so pages have no history.';
  return '"lastUpdated" and "pageHistory" need the content folder to be in a git repository, with git installed, so pages have no dates or history.';
}

function shallowWarning(use: GitUse): string {
  const wrong = !use.pageHistory
    ? '"Last updated" dates can be wrong'
    : !use.lastUpdated
      ? 'page history can be cut short'
      : '"Last updated" dates can be wrong and page history cut short';
  return `this is a shallow clone, with only part of the git history, so ${wrong}. In GitHub Actions, set fetch-depth: 0 on actions/checkout.`;
}

/** Whether the repository holding `root` is a shallow clone. Throws without git, or outside a repository. */
async function isShallow(root: string): Promise<boolean> {
  return (await git(root, ['rev-parse', '--is-shallow-repository'])).trim() === 'true';
}

/** Whether the repository has a commit yet. `git log` fails in one that has none. */
async function hasCommits(root: string): Promise<boolean> {
  return git(root, ['rev-parse', '--verify', '--quiet', 'HEAD']).then(
    () => true,
    () => false,
  );
}

/**
 * Reads when each file in the content folder was last committed, with one `git log`. Files not
 * committed yet get no date. Without git, or outside a repository, it returns no dates and says why.
 */
export async function gitDates(root: string): Promise<GitDates> {
  const use = { lastUpdated: true, pageHistory: false };
  const dates = new Map<string, string>();
  let shallow: boolean;
  try {
    shallow = await isShallow(root);
  } catch {
    return { dates, warning: noRepositoryWarning(use) };
  }
  // A repository with no commits yet has no dates to give: every file is uncommitted.
  if (!(await hasCommits(root))) return { dates };
  // `--relative` gives paths from the content folder; each commit starts with a NUL and its time.
  const log = await git(root, [
    '-c',
    'core.quotePath=false',
    'log',
    '--relative',
    '--name-only',
    '--no-renames',
    '--format=format:%x00%ct',
    '--',
    '.',
  ]);
  for (const commit of log.split('\0')) {
    const [time, ...files] = commit.split('\n');
    const seconds = Number(time);
    if (!time || !Number.isFinite(seconds)) continue;
    const day = new Date(seconds * 1000).toISOString().slice(0, 10);
    for (const file of files) {
      if (file && !dates.has(file)) dates.set(file, day);
    }
  }
  return shallow ? { dates, warning: shallowWarning(use) } : { dates };
}

/** Separates the parts of a commit's line in the log. */
const PART = '\x1f';

/**
 * Reads each file's history in the content folder for `"pageHistory"`, with one `git log` that
 * follows renames, and the day each file was last committed, the same days `gitDates` gives: a
 * rename still counts as a change. Of each commit it keeps only the hash, the time, the author's
 * name and the first line of the message: never an email address or the rest of the message,
 * where `Co-authored-by:` lines sit, even straight under the first line. Git's own subject (`%s`)
 * joins those lines to the first, so the whole message is read and all but its first line dropped
 * here. Without git, or outside a repository, it returns nothing and says why.
 */
export async function gitHistory(root: string, lastUpdated: boolean): Promise<GitHistory> {
  const use = { lastUpdated, pageHistory: true };
  const dates = new Map<string, string>();
  const history = new Map<string, FileHistory>();
  let shallow: boolean;
  try {
    shallow = await isShallow(root);
  } catch {
    return { dates, history, warning: noRepositoryWarning(use) };
  }
  if (!(await hasCommits(root))) return { dates, history };
  // `-z` keeps file names as they are, and ends each name, status and commit with a NUL. A commit
  // starts with its parts, the message last, ended by a NUL of its own: git refuses a message that
  // holds one. Then come a line break and its first file's status; a commit with no files, such as
  // a merge, has neither.
  const log = await git(root, [
    'log',
    '-z',
    '--no-show-signature',
    '--relative',
    '-M',
    '--name-status',
    `--format=format:%H${PART}%ct${PART}%aN${PART}%B%x00`,
    '--',
    '.',
  ]);
  // Walking from the newest commit back, `owners` maps a path, as older commits name it, to the
  // file's path today, or to null when the file that had it then is gone.
  const owners = new Map<string, string | null>();
  const ownerOf = (path: string) => (owners.has(path) ? (owners.get(path) ?? null) : path);
  const tokens = log.split('\0');
  let i = 0;
  while (i < tokens.length) {
    const token = tokens[i++] ?? '';
    if (token === '') continue;
    const [hash = '', time = '', name = '', ...message] = token.split(PART);
    const seconds = Number(time);
    if (!hash || !time || !Number.isFinite(seconds)) continue;
    const day = new Date(seconds * 1000).toISOString().slice(0, 10);
    const change: Change = { hash, day, subject: cleanText(firstLine(message.join(PART))), author: cleanText(name) };
    const files: { status: string; from?: string; to: string }[] = [];
    let status = tokens[i]?.startsWith('\n') ? (tokens[i++] ?? '').slice(1) : '';
    while (status) {
      // A rename (R) or a copy (C) names the old path, then the new one.
      const from = /^[RC]/.test(status) ? tokens[i++] : undefined;
      const to = tokens[i++];
      if (to) files.push({ status, from, to });
      // An empty token ends the commit's files.
      status = tokens[i++] ?? '';
    }
    const changed = new Set<string>();
    for (const file of files) {
      // Every path the commit names gets the day, as `gitDates` does, where a rename is a deletion
      // and an addition. A copy leaves its old path as it was.
      for (const path of file.status.startsWith('C') || !file.from ? [file.to] : [file.from, file.to]) {
        if (!dates.has(path)) dates.set(path, day);
      }
      const owner = ownerOf(file.to);
      if (owner === null || changed.has(owner)) continue;
      changed.add(owner);
      let entry = history.get(owner);
      if (!entry) history.set(owner, (entry = { people: [], changes: [] }));
      if (entry.changes.length < HISTORY_LENGTH) entry.changes.push(change);
      if (change.author && !entry.people.includes(change.author)) entry.people.push(change.author);
    }
    // Older commits name a renamed file by its old path. Its new path belonged to another file
    // then, if any. Both steps look at `owners` as it was before this commit, so names swapped or
    // passed along in one commit land on the right files.
    const renames = files.filter((file) => file.status.startsWith('R') && file.from !== undefined);
    const renamedTo = renames.map((file) => ownerOf(file.to));
    for (const file of renames) owners.set(file.to, null);
    renames.forEach((file, n) => owners.set(file.from as string, renamedTo[n] ?? null));
  }
  return shallow ? { dates, history, warning: shallowWarning(use) } : { dates, history };
}

/**
 * A commit message's first line, after any blank lines, as git's own subject starts. What follows
 * it is dropped here, never kept.
 */
function firstLine(message: string): string {
  const text = message.trimStart();
  const end = text.indexOf('\n');
  return end === -1 ? text : text.slice(0, end);
}

/**
 * A name or a commit's first line as it can be shown: control characters and anything that may be
 * an email address taken out, and spaces tidied. That is any word with an `@` after its first
 * character, such as `<ann@example.com>`, `ops@intranet` or `root@10.0.0.1`, unless it names a
 * package's version, such as `pkg@1.2.0` or `@scope/pkg@1.2.0`. `@name` stays, in brackets or
 * quotes too. Each word is checked on its own, so the time taken grows only with the length of the text.
 */
export function cleanText(text: string): string {
  return withoutControls(text)
    .split(/\s+/)
    .filter((word) => word !== '' && !looksLikeEmail(word))
    .join(' ');
}

/**
 * A package and its version: `pkg@1.2.0`, `@scope/pkg@^1.2.0-beta.1`. A version has at most three
 * numbers, so an address such as `root@10.0.0.1` isn't one.
 */
const PACKAGE_VERSION = /^(?:@[\w.-]+\/)?[\w.-]+@[v^~]?\d+(?:\.\d+){1,2}(?:[-+][\w.+-]*)?$/;
/** Marks that can stand around a word in a sentence: `(pkg@1.2.0),` or `` `pkg@1.2.0` ``. */
const AROUND = new Set(['(', ')', '[', ']', '"', "'", '`', '.', ',', ':', ';', '!', '?']);

function looksLikeEmail(word: string): boolean {
  let start = 0;
  let end = word.length;
  while (start < end && AROUND.has(word[start] ?? '')) start++;
  while (end > start && AROUND.has(word[end - 1] ?? '')) end--;
  const core = word.slice(start, end);
  return core.lastIndexOf('@') > 0 && !PACKAGE_VERSION.test(core);
}

/**
 * The branch checked out where `dir` is, or `main` when git can't tell: without git, outside a
 * repository, before the first commit, or with no branch checked out (a "detached HEAD").
 */
export async function gitBranch(dir: string): Promise<string> {
  try {
    const branch = (await git(dir, ['rev-parse', '--abbrev-ref', 'HEAD'])).replace(/\r?\n$/, '');
    return branch && branch !== 'HEAD' ? branch : 'main';
  } catch {
    return 'main';
  }
}

/**
 * Where `dir` is in its git repository, such as `site` or `docs/content`, without slashes at
 * either end; `''` at the repository's top. Nothing without git or outside a repository.
 */
export async function gitFolder(dir: string): Promise<string | undefined> {
  try {
    return (await git(dir, ['rev-parse', '--show-prefix'])).replace(/\r?\n$/, '').replace(/\/+$/, '');
  } catch {
    return undefined;
  }
}

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const dayFormats = new Map<string, Intl.DateTimeFormat>();

/**
 * A day, such as `2026-12-08`, as a language writes it: `8 December 2026` in English (`en`),
 * `8 tháng 12, 2026` in Vietnamese, `2026年12月8日` in Japanese. Other languages are written by
 * `Intl.DateTimeFormat`, still by the UTC day; one it doesn't know is written in English.
 */
export function formatDay(day: string, language = 'en'): string {
  const [year = 1970, month = 1, date = 1] = day.split('-').map(Number);
  if (language !== 'en' && Intl.DateTimeFormat.supportedLocalesOf(language).length > 0) {
    let format = dayFormats.get(language);
    if (!format) {
      format = new Intl.DateTimeFormat(language, { dateStyle: 'long', timeZone: 'UTC' });
      dayFormats.set(language, format);
    }
    return format.format(Date.UTC(year, month - 1, date));
  }
  return `${date} ${MONTHS[month - 1]} ${year}`;
}
