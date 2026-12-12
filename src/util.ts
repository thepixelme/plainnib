import { readFileSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Folder of the CSS and browser script. Same depth from `src/` and `lib/`. */
export const ASSETS_DIR = fileURLToPath(new URL('../assets/', import.meta.url));
/** The file at the top of every theme. A folder holding one is a theme, which the content walk leaves out. */
export const THEME_FILE = 'theme.json';
/** The site `plainnib init` copies. */
export const STARTER_DIR = fileURLToPath(new URL('../starter/', import.meta.url));

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };

export const VERSION: string = pkg.version;
export const GENERATOR = `plainnib ${VERSION}`;

const HTML_ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/** Escapes text for use in HTML content and attribute values. */
export function esc(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => HTML_ESCAPES[ch] ?? ch);
}

/**
 * Returns a function that turns heading text into a unique id, the way GitHub does:
 * lower case, punctuation removed, spaces turned into hyphens, `-1`, `-2` added to repeats.
 */
export function createSlugger(): (text: string) => string {
  const used = new Map<string, number>();
  return (text) => {
    const base =
      text
        .toLowerCase()
        .trim()
        .replace(/[^\p{L}\p{M}\p{N}\s_-]/gu, '')
        .replace(/\s/g, '-') || 'section';
    if (!used.has(base)) {
      used.set(base, 0);
      return base;
    }
    let count = used.get(base) ?? 0;
    let candidate: string;
    do {
      count += 1;
      candidate = `${base}-${count}`;
    } while (used.has(candidate));
    used.set(base, count);
    used.set(candidate, 0);
    return candidate;
  };
}

/** `getting-started` → `Getting started` */
export function humanize(name: string): string {
  const words = name.replace(/[-_]+/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Percent-encodes each segment of a `/`-separated path. */
export function encodePath(path: string): string {
  return path
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

export function compareTitles(a: string, b: string): number {
  return a.localeCompare(b, 'en', { sensitivity: 'base', numeric: true });
}

/**
 * Whether following this address would run code: a `javascript:` address in any case. Browsers
 * ignore spaces and control characters before it, and tabs and line breaks inside it, so this does too.
 * Pass the address as the browser sees it, with any HTML character references already decoded.
 */
export function isScriptUrl(url: string): boolean {
  const seen = url.replace(/[\t\n\r]/g, '').replace(/^[\u0000- ]+/, '');
  return /^javascript:/i.test(seen);
}

/**
 * Text with control characters taken out, except tabs and line breaks: what a file or a server
 * wrote can then be shown in a terminal or a shell command without moving the cursor, changing
 * colours or the window's title.
 */
export function withoutControls(text: string): string {
  return text.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, '');
}

/** The names a package's licence file has: LICENSE or LICENCE, in any case, alone or with .md or .txt. */
const LICENCE_FILE = /^licen[cs]e(?:\.(?:md|txt))?$/i;

/** A package's licence, from the file beside its package.json. */
export interface Licence {
  /** The file's name, such as `LICENSE.txt`. */
  file: string;
  text: string;
}

/**
 * A package's licence: the text of its licence file, in the package's folder, beside its
 * package.json. Nothing when it has none, or an empty one, or only a link by that name, so a
 * site never copies text from elsewhere on the computer.
 */
export async function readLicence(folder: string): Promise<Licence | undefined> {
  const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
  const file = entries.filter((entry) => entry.isFile() && LICENCE_FILE.test(entry.name)).map((entry) => entry.name).sort()[0];
  if (file === undefined) return undefined;
  const text = await readFile(join(folder, file), 'utf8').then((read) => read.trim(), () => '');
  return text ? { file, text } : undefined;
}

/**
 * A comment for the top of a JavaScript or CSS file, holding this text, such as another project's
 * licence. Each `*\/` in the text gets a space, `* /`, so the text can't end the comment early.
 */
export function licenceComment(text: string): string {
  return `/*!\n${text.replaceAll('*/', '* /')}\n*/\n`;
}
