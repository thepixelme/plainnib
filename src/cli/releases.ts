/**
 * `plainnib releases`: saves a GitHub repository's releases as a changelog page. It reads
 * GitHub's REST API when someone runs it, by hand or in a scheduled job; builds never contact GitHub.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import { unified } from 'unified';
import { withoutFrontmatter } from '../content/load.ts';
import { text, walk, type MdNode } from '../markdown/nodes.ts';
import { words, writeMarkdown } from '../markdown/render.ts';
import { withoutControls } from '../util.ts';

const API = 'https://api.github.com';
const PER_PAGE = 100;
/** The most releases saved: ten pages. A repository with more gets its newest 1,000. */
export const MOST_RELEASES = 1000;
const TIMEOUT = 30_000;
/** A GitHub owner (letters, digits and single hyphens), then a repository name, as `github.repo` in the settings takes it. */
const REPO = /^[a-z\d][a-z\d-]{0,38}\/(?!\.\.?$)[\w.-]{1,100}$/i;
/** How the comment `releases` puts after the frontmatter starts. A file without it was written by someone else. */
export const MARKER = '<!-- Written by plainnib releases';

/** The fields of a release in GitHub's API that a changelog uses. */
export interface GitHubRelease {
  name?: string | null;
  tag_name?: string;
  body?: string | null;
  draft?: boolean;
  prerelease?: boolean;
  published_at?: string | null;
  created_at?: string;
}

export interface ReleasesOptions {
  /** The file to write, which must end in `.md`. Without it, nothing is written. */
  out?: string;
  /** The name of the environment variable that holds a GitHub token, from `--token-env`. */
  tokenEnv?: string;
  env?: NodeJS.ProcessEnv;
  /** Fetches from GitHub. Tests pass their own, so they never use the network. */
  fetch?: typeof fetch;
}

export interface SavedReleases {
  /** The repository as `owner/name`. */
  repo: string;
  /** The changelog page. */
  markdown: string;
  /** Releases on the page. */
  count: number;
  /** Drafts left out, which GitHub only shows to people who can push to the repository. */
  drafts: number;
  /** Things worth knowing, such as a token variable that isn't set. */
  notes: string[];
}

/**
 * What `plainnib releases` does, apart from printing: checks what it was given, reads every page
 * of the repository's releases and writes them as a changelog page, to `out` when given. Everything
 * that can be checked is checked before GitHub is asked.
 */
export async function saveReleases(written: string, options: ReleasesOptions = {}): Promise<SavedReleases> {
  const repo = repoOf(written);
  if (options.out !== undefined) await checkOut(options.out);
  const notes: string[] = [];
  const token = tokenFrom(options.tokenEnv, options.env ?? process.env);
  if (options.tokenEnv !== undefined && token === undefined) {
    notes.push(`${options.tokenEnv} is not set, so GitHub is asked without a token.`);
  }
  const { releases, more } = await fetchReleases(repo, { token, fetch: options.fetch });
  if (more) notes.push(`${repo} has more than ${MOST_RELEASES.toLocaleString('en')} releases; the newest ${MOST_RELEASES.toLocaleString('en')} are saved.`);
  const shown = releases.filter((release) => !release.draft);
  const markdown = changelogPage(repo, shown);
  if (options.out !== undefined) {
    const file = resolve(options.out);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, markdown);
  }
  return { repo, markdown, count: shown.length, drafts: releases.length - shown.length, notes };
}

/** A repository as `owner/name`, from that or from its address on github.com. */
export function repoOf(written: string): string {
  const repo = written.trim().replace(/^https:\/\/github\.com\//i, '').replace(/\/$/, '').replace(/\.git$/i, '');
  if (!REPO.test(repo)) {
    throw new Error(`"${shown(written, 120)}" isn't a GitHub repository. Give its owner and name, as in plainnib releases thepixelme/plainnib`);
  }
  return repo;
}

/** Refuses a file that isn't `.md`, or that exists and wasn't written by `releases`. */
async function checkOut(out: string): Promise<void> {
  if (!/\.md$/i.test(out)) {
    throw new Error('-o must name a .md file, such as changelog.md: release notes are Markdown, and an .mdx page would read their < and { as code.');
  }
  let existing: string;
  try {
    existing = await readFile(out, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw new Error(`Couldn't read ${out} to check who wrote it: ${(error as Error).message}`);
  }
  if (!withoutFrontmatter(existing).body.trimStart().startsWith(MARKER)) {
    throw new Error(`${out} wasn't written by plainnib releases, so it is left as it is. Name another file, or move this one away first.`);
  }
}

/**
 * The token in the environment variable `name`. Nothing when there is no name or the variable isn't
 * set, so the request goes without one. Messages never show the value.
 */
export function tokenFrom(name: string | undefined, env: NodeJS.ProcessEnv): string | undefined {
  if (name === undefined) return undefined;
  // Not echoed: a token typed here by mistake would end up on the screen and in logs.
  if (/^(?:gh[pousr]_|github_pat_)/.test(name) || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
    throw new Error('--token-env takes the name of an environment variable, such as GITHUB_TOKEN, not the token itself.');
  }
  const value = env[name]?.trim();
  if (!value) return undefined;
  if (/[^\x21-\x7e]/.test(value)) throw new Error(`The value of ${name} has a space, a line break or another character a token can't hold.`);
  return value;
}

/**
 * Reads a repository's releases, newest first as GitHub lists them, following its pages up to
 * `MOST_RELEASES`. Each page is asked for by its number, so the token only goes to GitHub's API.
 */
export async function fetchReleases(repo: string, options: { token?: string; fetch?: typeof fetch } = {}): Promise<{ releases: GitHubRelease[]; more: boolean }> {
  const get = options.fetch ?? fetch;
  const headers: Record<string, string> = { 'user-agent': 'plainnib', accept: 'application/vnd.github+json' };
  if (options.token) headers.authorization = `Bearer ${options.token}`;
  const [owner = '', name = ''] = repo.split('/');
  const releases: GitHubRelease[] = [];
  for (let page = 1; ; page++) {
    const url = `${API}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/releases?per_page=${PER_PAGE}&page=${page}`;
    let response: Response;
    try {
      response = await get(url, { headers, signal: AbortSignal.timeout(TIMEOUT) });
    } catch (error) {
      if ((error as Error).name === 'TimeoutError') throw new Error(`GitHub didn't answer within ${TIMEOUT / 1000} s.`);
      const cause = (error as Error & { cause?: Error }).cause?.message ?? (error as Error).message;
      throw new Error(`Couldn't reach GitHub: ${shown(cause)}`);
    }
    if (!response.ok) throw new Error(await refusal(response, repo, options.token !== undefined));
    let list: unknown;
    try {
      list = await response.json();
    } catch {
      throw new Error(`GitHub's answer for ${repo}'s releases isn't JSON.`);
    }
    if (!Array.isArray(list)) throw new Error(`GitHub's answer for ${repo}'s releases isn't a list.`);
    releases.push(...(list.filter((item) => typeof item === 'object' && item !== null) as GitHubRelease[]));
    const next = list.length > 0 && /\brel="next"/.test(response.headers.get('link') ?? '');
    if (!next || releases.length >= MOST_RELEASES) {
      return { releases: releases.slice(0, MOST_RELEASES), more: next || releases.length > MOST_RELEASES };
    }
  }
}

/** Why GitHub said no, in plain words. */
async function refusal(response: Response, repo: string, withToken: boolean): Promise<string> {
  const { status, headers } = response;
  let detail = '';
  try {
    const body = (await response.json()) as { message?: unknown };
    if (typeof body?.message === 'string') detail = shown(body.message).replace(/(?<!\.)\.+$/, '');
  } catch {
    // No message to show.
  }
  const limited = headers.get('x-ratelimit-remaining') === '0' || headers.has('retry-after');
  if ((status === 403 || status === 429) && limited) {
    const reset = Number(headers.get('x-ratelimit-reset'));
    const wait = Number(headers.get('retry-after'));
    const when =
      reset > 0 ? ` Try again after ${new Date(reset * 1000).toISOString().slice(11, 16)} UTC.` : wait > 0 ? ` Try again in ${Math.ceil(wait / 60)} min.` : '';
    const token = withToken ? '' : ' A token raises the limit from 60 requests an hour to 5,000: pass one with --token-env GITHUB_TOKEN.';
    return `GitHub's rate limit is used up.${when}${token}`;
  }
  if (status === 404) {
    return withToken
      ? `GitHub has no repository ${repo} that this token can see.`
      : `GitHub has no repository ${repo}, or it is private. For a private repository, pass a token with --token-env GITHUB_TOKEN.`;
  }
  if (status === 401) return `GitHub didn't accept the token (HTTP 401). Check that it is right and hasn't expired.`;
  return `GitHub answered with HTTP ${status}${detail ? `: ${detail}` : ''}.`;
}

/**
 * The changelog page: frontmatter, the comment that says `releases` wrote it, then one `##` entry
 * for each release, newest first, with its name (or tag) and the day it was published.
 */
export function changelogPage(repo: string, releases: GitHubRelease[]): string {
  const dated = releases.map((release) => ({ release, when: release.published_at ?? release.created_at ?? '' }));
  dated.sort((a, b) => (a.when < b.when ? 1 : a.when > b.when ? -1 : 0));
  const entries = dated.map(({ release, when }) => {
    const name = release.name?.trim() || release.tag_name?.trim() || 'Release';
    const day = /^\d{4}-\d{2}-\d{2}/.exec(when)?.[0];
    const parts = [writeMarkdown({ type: 'heading', depth: 2, children: [words(day ? `${name} (${day})` : name)] })];
    if (release.prerelease) parts.push('**Pre-release**');
    const notes = releaseNotes(release.body ?? '');
    if (notes) parts.push(notes);
    return parts.join('\n\n');
  });
  const marker = `${MARKER} from github.com/${repo}. Running it again replaces this file, so change the releases on GitHub instead. -->`;
  return ['---\ntitle: Changelog\nlayout: changelog\n---', marker, ...entries].join('\n\n') + '\n';
}

const parser = unified().use(remarkParse).use(remarkGfm);
/** Nodes that hold blocks, where HTML stands as a block of its own. */
const BLOCK_PARENTS = new Set(['root', 'blockquote', 'listItem', 'footnoteDefinition']);

/**
 * A release's notes, made safe to sit inside a changelog entry: headings move down two levels
 * (to `####` at most `######`), so GitHub's "What's Changed" stays inside its release; HTML comments
 * go; other HTML becomes text, so it shows as written instead of running on the docs site; and
 * reference links become plain links, since every release's notes share one page.
 */
export function releaseNotes(body: string): string {
  const tree = parser.parse(body.replace(/\r\n?/g, '\n')) as unknown as MdNode;
  // The parser gives each definition and reference its label as Markdown matches them; the first definition of a label counts.
  const definitions = new Map<string, MdNode>();
  walk(tree, (node) => {
    if (node.type === 'definition' && !definitions.has(identifier(node))) definitions.set(identifier(node), node);
  });
  walk(tree, (node) => {
    if (node.type === 'heading') node.depth = Math.min((node.depth ?? 1) + 2, 6);
    if (!node.children) return;
    const block = BLOCK_PARENTS.has(node.type);
    node.children = node.children.flatMap((child): MdNode[] => {
      if (child.type === 'html') return htmlAsText(child.value ?? '', block);
      if (child.type === 'definition') return [];
      if (child.type === 'linkReference' || child.type === 'imageReference') {
        const definition = definitions.get(identifier(child));
        if (!definition) return child.type === 'linkReference' ? (child.children ?? []) : [text(child.alt ?? '')];
        const target = { url: definition.url ?? '', title: definition.title ?? null };
        return [child.type === 'linkReference' ? { type: 'link', ...target, children: child.children ?? [] } : { type: 'image', ...target, alt: child.alt ?? '' }];
      }
      return [child];
    });
    // A comment taken from the end of a line leaves the space before it, which would be written as `&#x20;`.
    if (node.type === 'paragraph' || node.type === 'heading' || node.type === 'tableCell') trimEnds(node);
  });
  return writeMarkdown(tree);
}

/** Takes the spaces off the start and end of a paragraph's or heading's words. */
function trimEnds(node: MdNode): void {
  const children = node.children ?? [];
  const first = children[0];
  const last = children.at(-1);
  if (first?.type === 'text') first.value = (first.value ?? '').trimStart();
  if (last?.type === 'text') last.value = (last.value ?? '').trimEnd();
  node.children = children.filter((child) => child.type !== 'text' || child.value !== '');
}

const identifier = (node: MdNode) => (node as { identifier?: string }).identifier ?? '';

/** HTML from release notes as text: without its comments, and a block keeping its lines. */
function htmlAsText(html: string, block: boolean): MdNode[] {
  const value = html.replace(/<!--[^]*?(?:-->|$)/g, '');
  if (!block) return value ? [text(value)] : [];
  const lines = value.split('\n').filter((line) => line.trim() !== '');
  if (lines.length === 0) return [];
  return [{ type: 'paragraph', children: lines.flatMap((line, i) => (i === 0 ? [text(line.trim())] : [{ type: 'break' }, text(line.trim())])) }];
}

/** Words GitHub chose, made safe to print: on one line, without control characters, and cut short. */
function shown(value: string, max = 200): string {
  const line = withoutControls(value).replace(/\s+/g, ' ').trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}
