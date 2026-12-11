import { randomUUID } from 'node:crypto';
import { copyFileSync, cpSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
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
  /** The folders made so far. */
  #dirs = new Set<string>();
  /** The files made as they are written, such as preview pictures, written once every other file is. */
  #later = new Map<string, () => Promise<Uint8Array>>();
  /** The earlier build, once moved aside for the new one, until it is removed. */
  #aside: string | undefined;
  #finished = false;

  constructor(shown: string, out: string, temp: string) {
    this.#shown = shown;
    this.#out = out;
    this.#temp = temp;
  }

  /** Checks the output folder and makes the folder the files go into until the build is done. */
  static async open(outDir: string, root: string): Promise<SiteWriter> {
    const out = resolve(outDir);
    if (inside(out, resolve(root))) {
      throw new Error(`The output folder ${outDir} holds the content folder. Pick another output folder.`);
    }
    await outputFolder(out, outDir);
    await mkdir(dirname(out), { recursive: true });
    const temp = join(dirname(out), `.${basename(out)}-${randomUUID().slice(0, 8)}`);
    await mkdir(temp);
    return new SiteWriter(outDir, out, temp);
  }

  /** Writes a file, or keeps it to make at the end. A file given again replaces the earlier one. */
  add(path: string, file: OutputFile): void {
    if (this.#finished) throw new Error(`The files for ${this.#shown} are already written or removed, so no more can be added.`);
    const target = join(this.#temp, ...path.split('/'));
    const rel = relative(this.#temp, target);
    if (rel === '' || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
      throw new Error(`The build would write "${path}" outside the output folder ${this.#shown}, so nothing was written.`);
    }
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
          failure ??= { error };
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(later.length, MAKE_AT_ONCE) }, worker));
    if (failure) throw failure.error;
    // Checked again, in case files were put there while the site was built.
    const found = await outputFolder(this.#out, this.#shown);
    // A Ctrl+C that came while the pages were made is handled now, before the new folder takes the output folder's place.
    await new Promise((done) => setImmediate(done));
    // From here on nothing waits, so Ctrl+C can't stop the build halfway through putting the new folder in place.
    if (found === 'none') {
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
      // A picture still being written can keep a folder from being removed, and it stays beside the output folder.
    }
  }
}

/**
 * What is at the output folder: nothing, an empty folder, or an earlier build. A folder that holds
 * files plainnib didn't make is refused.
 */
async function outputFolder(out: string, shown: string): Promise<'none' | 'empty' | 'earlier'> {
  const entries = await readdir(out).catch(() => undefined);
  if (entries === undefined) return 'none';
  if (entries.length === 0) return 'empty';
  if (!(await stat(join(out, '_plainnib', 'pages.json')).catch(() => undefined))) {
    throw new Error(`${shown} already has files that plainnib didn't make. Empty it or pick another output folder.`);
  }
  return 'earlier';
}
