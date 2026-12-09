import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { STARTER_DIR } from '../util.ts';

/** Files a new folder may already hold: an empty git repository, or a Mac's folder settings. */
const ALLOWED = new Set(['.git', '.DS_Store']);

/** npm leaves `.gitignore` files out of packages, so the starter keeps it as `_gitignore`. */
const RENAMED: Record<string, string> = { _gitignore: '.gitignore' };

/** `acme-docs` → `Acme docs`. */
export function titleFromFolder(folder: string): string {
  const words = basename(resolve(folder)).replace(/[-_.]+/g, ' ').trim();
  return words ? words[0]?.toUpperCase() + words.slice(1) : 'Docs';
}

/**
 * Writes a starter site into a new or empty folder: the settings, a home page, a getting-started
 * page, a folder with `_meta.json`, an `.mdx` page with the components, and a `.gitignore`.
 * Returns the files written, relative to the folder.
 */
export async function initSite(folder: string): Promise<string[]> {
  const target = resolve(folder);
  const info = await stat(target).catch(() => undefined);
  if (info && !info.isDirectory()) throw new Error(`${folder} is a file. Pick a folder for the new site.`);
  const existing = info ? (await readdir(target)).filter((name) => !ALLOWED.has(name)) : [];
  if (existing.length > 0) {
    throw new Error(`${folder} isn't empty, so init would mix the starter with what is there. Pick a new or empty folder.`);
  }

  const title = titleFromFolder(target);
  const written: string[] = [];
  const copy = async (from: string, to: string) => {
    await mkdir(join(target, to), { recursive: true });
    for (const entry of await readdir(join(STARTER_DIR, from), { withFileTypes: true })) {
      const source = join(from, entry.name);
      const name = RENAMED[entry.name] ?? entry.name;
      const out = to ? `${to}/${name}` : name;
      if (entry.isDirectory()) {
        await copy(source, out);
        continue;
      }
      let text = await readFile(join(STARTER_DIR, source), 'utf8');
      if (out === 'plainnib.json') {
        text = `${JSON.stringify({ ...JSON.parse(text), title }, null, 2)}\n`;
      } else if (out === 'index.md') {
        // A JSON string is also a valid YAML string, whatever the folder is called.
        text = text.replace(/^title: .*$/m, `title: ${JSON.stringify(title)}`);
      }
      await writeFile(join(target, out), text, { flag: 'wx' });
      written.push(out);
    }
  };
  await copy('', '');
  return written.sort();
}
