import { randomUUID } from 'node:crypto';
import { copyFileSync, cpSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { OutputFile, OutputSink } from '../build.ts';

/** How many files are made at once as they are written, such as preview pictures. Takumi draws on Node's thread pool, of four threads unless set otherwise. */
const MAKE_AT_ONCE = Math.max(2, Math.min(8, availableParallelism()));

const inside = (parent: string, child: string) => {
  const rel = relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !rel.startsWith(sep) && rel !== '..');
};

/**
 * Writes a site into a folder, each file as soon as it is given, so a build needn't hold the
 * whole site in memory. The files go into a new folder beside the output folder, named like
 * `.dist-1a2b3c4d`, which takes the output folder's place once the build is done: a build that
 * fails or is stopped leaves the output folder as it was. The name starts with `.`, so the content
 * folder's reader leaves it out when the output folder is inside the content folder.
 *
 * When nothing can be made beside the output folder, such as `/var/www/html` in a folder only its
 * administrator can write to, the new folder goes inside the output folder instead, and its files
 * replace the others there once the build is done: the output folder is emptied and filled, as one
 * that can't be moved is.
 *
 * To avoid deleting the wrong thing, it only replaces a folder that is empty or holds an earlier
 * plainnib build.
 *
 * Each file is written before `add` returns. Writing them one by one, as the build goes, keeps
 * less in memory than starting many writes at once, and takes no longer: the build has nothing
 * else to do meanwhile.
 */
export class SiteWriter implements OutputSink {
  /** The output folder as it was given, for messages. */
  readonly #shown: string;
  readonly #out: string;
  /** The folder the files go into until the build is done. */
  readonly #temp: string;
  /** Whether that folder is inside the output folder, as it is when nothing can be made beside it. */
  readonly #within: boolean;
  /** The folders made so far. */
  #dirs = new Set<string>();
  /** The files made as they are written, such as preview pictures, written once every other file is. */
  #later = new Map<string, () => Promise<Uint8Array>>();
  /** The earlier build, once moved aside for the new one, until it is removed. */
  #aside: string | undefined;
  #finished = false;

  constructor(shown: string, out: string, temp: string, within = false) {
    this.#shown = shown;
    this.#out = out;
    this.#temp = temp;
    this.#within = within;
  }

  /**
   * Checks the output folder and makes the folder the files go into until the build is done.
   * `note` hears when that folder has to go inside the output folder; by default it is printed.
   */
  static async open(outDir: string, root: string, note: (message: string) => void = (message) => console.log(`note: ${message}`)): Promise<SiteWriter> {
    const out = resolve(outDir);
    if (inside(out, resolve(root))) {
      throw new Error(`The output folder ${outDir} holds the content folder. Pick another output folder.`);
    }
    const found = await outputFolder(out, outDir);
    await mkdir(dirname(out), { recursive: true });
    const name = `.${basename(out)}-${randomUUID().slice(0, 8)}`;
    const temp = join(dirname(out), name);
    try {
      await mkdir(temp);
      return new SiteWriter(outDir, out, temp);
    } catch (error) {
      if (!cantWrite(error)) throw error;
      const parent = dirname(outDir) === '.' ? dirname(out) : dirname(outDir);
      if (found === 'none') throw new Error(`The output folder ${outDir} can't be made, since ${parent} can't be written to. Make it first, or pick another output folder.`);
      // Nothing can be made beside the output folder, so the files are gathered inside it.
      const within = join(out, name);
      try {
        await mkdir(within);
      } catch (inner) {
        if (!cantWrite(inner)) throw inner;
        throw new Error(`The site can't be written to ${outDir}: neither it nor ${parent} can be written to. Pick another output folder.`);
      }
      note(
        `${parent} can't be written to, so the site is built in a hidden folder inside ${outDir}, then moved into its place. ` +
          `A build that fails leaves ${outDir} as it was, but one stopped while the files are moved leaves it partly written.`,
      );
      return new SiteWriter(outDir, out, within, true);
    }
  }

  /** Writes a file, or keeps it to make at the end. A file given again replaces the earlier one. */
  add(path: string, file: OutputFile): void {
    if (this.#finished) throw new Error(`The files for ${this.#shown} are already written or removed, so no more can be added.`);
    const target = join(this.#temp, ...path.split('/'));
    const rel = relative(this.#temp, target);
    if (rel === '' || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
      throw new Error(`The build would write "${path}" outside the output folder ${this.#shown}, so nothing was written.`);
    }
    try {
      const dir = dirname(target);
      if (!this.#dirs.has(dir)) {
        mkdirSync(dir, { recursive: true });
        this.#dirs.add(dir);
      }
      if (file.make) {
        this.#later.set(target, file.make);
        return;
      }
      this.#later.delete(target);
      if (file.source) copyFileSync(file.source, target);
      else writeFileSync(target, file.data ?? '');
    } catch (error) {
      throw this.#clash(path, error) ?? error;
    }
  }

  /**
   * For a file that can't be written because a folder of the site is where it goes, or a file is
   * where one of its folders goes, a message that names both. Nothing for any other failure.
   */
  #clash(path: string, error: unknown): Error | undefined {
    const code = (error as NodeJS.ErrnoException | undefined)?.code;
    /** The path that would be both a file and a folder, and the file the folder would hold. */
    let both: string | undefined;
    let held: string | undefined;
    if (code === 'EISDIR') {
      const folder = join(this.#temp, ...path.split('/'));
      if (!statSync(folder, { throwIfNoEntry: false })?.isDirectory()) return undefined;
      both = path;
      held = firstFileIn(folder, path);
    } else if (code === 'ENOTDIR' || code === 'EEXIST') {
      const parts = path.split('/');
      for (let i = 1; i < parts.length && both === undefined; i++) {
        const above = parts.slice(0, i);
        if (statSync(join(this.#temp, ...above), { throwIfNoEntry: false })?.isFile()) both = above.join('/');
      }
      held = path;
    }
    if (both === undefined) return undefined;
    return new Error(
      `The site would have both a file ${both} and a folder ${both}/${held ? `, which holds ${held}` : ''}, so it can't be written to ${this.#shown}. ` +
        'Rename what makes one of them: a page, a file of the content folder, or a version.',
    );
  }

  /** Writes the files made at the end, such as preview pictures, then puts the new folder in the output folder's place. */
  async commit(): Promise<void> {
    // A few at a time: each is written as soon as it is made. After a failure, the others stop, so nothing is written once the folder is removed.
    const later = [...this.#later];
    let next = 0;
    let failure: { error: unknown } | undefined;
    const worker = async () => {
      while (next < later.length && !failure) {
        const [target, make] = later[next++] as [string, () => Promise<Uint8Array>];
        try {
          await writeFile(target, await make());
        } catch (error) {
          failure ??= { error: this.#clash(relative(this.#temp, target).split(sep).join('/'), error) ?? error };
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(later.length, MAKE_AT_ONCE) }, worker));
    if (failure) throw failure.error;
    // Checked again, in case files were put there while the site was built.
    const found = await outputFolder(this.#out, this.#shown, this.#within ? basename(this.#temp) : undefined);
    // A Ctrl+C that came while the pages were made is handled now, before the new folder takes the output folder's place.
    await new Promise((done) => setImmediate(done));
    // From here on nothing waits, so Ctrl+C can't stop the build halfway through putting the new folder in place.
    if (this.#within) {
      // The new folder is inside the output folder, which is emptied around it and filled from it.
      for (const entry of readdirSync(this.#out)) if (entry !== basename(this.#temp)) rmSync(join(this.#out, entry), { recursive: true, force: true });
      this.#fill();
    } else if (found === 'none') {
      renameSync(this.#temp, this.#out);
    } else if (found === 'empty') {
      // An empty folder is kept, such as one made beforehand with its own permissions, and filled.
      this.#fill();
    } else {
      const aside = `${this.#temp}-old`;
      let moved = true;
      try {
        renameSync(this.#out, aside);
      } catch {
        moved = false;
      }
      if (!moved) {
        // A folder that can't be moved, such as a mounted drive, is emptied and filled instead.
        for (const entry of readdirSync(this.#out)) rmSync(join(this.#out, entry), { recursive: true, force: true });
        this.#fill();
      } else {
        try {
          renameSync(this.#temp, this.#out);
        } catch (error) {
          try {
            renameSync(aside, this.#out);
          } catch {
            // The earlier build stays beside the output folder, under the name above.
          }
          throw error;
        }
        // The earlier build is removed once the new one is in its place.
        this.#aside = aside;
        this.#finished = true;
        await rm(aside, { recursive: true, force: true });
        this.#aside = undefined;
      }
    }
    this.#finished = true;
  }

  /** Moves the files into the output folder, or copies those that can't be moved, such as onto another drive. */
  #fill(): void {
    for (const entry of readdirSync(this.#temp)) {
      const from = join(this.#temp, entry);
      const to = join(this.#out, entry);
      try {
        renameSync(from, to);
      } catch {
        cpSync(from, to, { recursive: true });
      }
    }
    rmSync(this.#temp, { recursive: true, force: true });
  }

  /** Removes what was written, leaving the output folder as it was. */
  async discard(): Promise<void> {
    if (this.#finished) return;
    this.#finished = true;
    await rm(this.#temp, { recursive: true, force: true });
  }

  /**
   * The same, at once, for a process that is about to exit, such as on Ctrl+C. Once the new folder
   * is in place, the earlier build it replaced is what's removed.
   */
  discardNow(): void {
    const leftover = this.#finished ? this.#aside : this.#temp;
    this.#finished = true;
    this.#aside = undefined;
    try {
      if (leftover) rmSync(leftover, { recursive: true, force: true });
    } catch {
      // A picture still being written can keep a folder from being removed, and it stays where it is.
    }
  }
}

/**
 * What is at the output folder: nothing, an empty folder, or an earlier build. A folder that holds
 * files plainnib didn't make is refused. `own` names the folder the writer makes inside it, if any.
 */
async function outputFolder(out: string, shown: string, own?: string): Promise<'none' | 'empty' | 'earlier'> {
  const entries = (await readdir(out).catch(() => undefined))?.filter((entry) => entry !== own);
  if (entries === undefined) return 'none';
  if (entries.length === 0) return 'empty';
  if (!(await stat(join(out, '_plainnib', 'pages.json')).catch(() => undefined))) {
    throw new Error(`${shown} already has files that plainnib didn't make. Empty it or pick another output folder.`);
  }
  return 'earlier';
}

/** Whether a folder can't be made somewhere because it can't be written to, such as for its permissions or a read-only disk. */
function cantWrite(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  return code === 'EACCES' || code === 'EPERM' || code === 'EROFS';
}

/** The first file inside a folder, looking deeper in order of names, given by its path in the site. */
function firstFileIn(folder: string, path: string): string | undefined {
  const entries = readdirSync(folder, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1));
  for (const entry of entries) {
    if (entry.isFile()) return `${path}/${entry.name}`;
  }
  for (const entry of entries) {
    const found = entry.isDirectory() ? firstFileIn(join(folder, entry.name), `${path}/${entry.name}`) : undefined;
    if (found) return found;
  }
  return undefined;
}
