import { CONFIG_FILE, type OpenApiSetting } from '../config.ts';
import { addressKey, pathOfFile, sameFolder, type Content, type Page } from '../content/load.ts';
import type { DataFiles } from '../schema/files.ts';
import { loadOpenApi } from './load.ts';
import type { ApiModel } from './model.ts';
import { planPages, type ApiPage } from './pages.ts';
import { apiIndexBlocks, apiPageBlocks, plainLine } from './view.ts';

/*
 * The `openapi` setting's pages, made in memory at build time, so nothing goes stale when the API
 * file changes: one page per tag (or per operation), and the folder's own page unless the folder
 * has an `index.md` or `index.mdx`. They join the content's pages before the sidebar is built, so
 * they are in the sidebar (where a `_meta.json` in the folder still orders and labels them),
 * search, `llms.txt`, `pages.json`, the MCP server and the link check, like pages written by hand.
 */

/**
 * Reads the OpenAPI files of a build, each once, for the setting's pages and for `<APIOperation>`.
 * Warnings are passed on once each, however many views of a shared schema repeat them.
 */
export class OpenApiFiles {
  readonly files: DataFiles;
  readonly #settings: OpenApiSetting[];
  readonly #models = new Map<string, ApiModel | Error>();
  readonly #heard = new Set<string>();
  readonly #warn: (message: string) => void;

  constructor(files: DataFiles, settings: OpenApiSetting[], warn: (message: string) => void) {
    this.files = files;
    this.#settings = settings;
    this.#warn = warn;
  }

  /** Passes a warning on, unless it already was. */
  readonly warn = (message: string): void => {
    if (this.#heard.has(message)) return;
    this.#heard.add(message);
    this.#warn(message);
  };

  /** The model of an OpenAPI file, written relative to the content folder. Throws an error naming the file when it can't be read. */
  model(file: string): ApiModel {
    const key = this.#key(file);
    let found = this.#models.get(key);
    if (!found) {
      try {
        found = loadOpenApi(file, this.files, this.warn);
      } catch (error) {
        found = error as Error;
      }
      this.#models.set(key, found);
    }
    if (found instanceof Error) throw found;
    return found;
  }

  /** Whether `<APIOperation>` shows the "Try it" panel for this file: yes, unless an `openapi` entry for it says `"tryIt": false`. */
  tryIt(file: string): boolean {
    const key = this.#key(file);
    return !this.#settings.some((setting) => !setting.tryIt && this.#key(setting.file) === key);
  }

  #key(file: string): string {
    const located = this.files.locate(file, CONFIG_FILE);
    return 'problem' in located ? file : located.file;
  }
}

/**
 * Makes the pages of every `openapi` entry and adds them to `content.pages`. Stops the build with
 * an error naming both when a page would get the address of another page, written or made.
 */
export function addApiPages(content: Content, settings: OpenApiSetting[], apis: OpenApiFiles): void {
  /** Which page has each address, compared as a Mac or Windows disk compares folder names. */
  const taken = new Map<string, Page>(content.pages.map((page) => [addressKey(page.path), page]));
  /** Folders whose order plainnib set, because they have no `_meta.json`. */
  const ordered = new Set<string>();
  const claim = (page: Page) => {
    const earlier = taken.get(addressKey(page.path));
    if (earlier) {
      const hint = earlier.generated
        ? 'Give each openapi entry a folder of its own, or rename one of the two.'
        : 'Rename or move the file, or put the API pages in another folder with "folder" in the openapi setting.';
      const where =
        earlier.path === page.path ? `would both be the page at /${page.path}` : `would be the pages at /${earlier.path} and /${page.path}, ${sameFolder}`;
      throw new Error(`${describe(earlier)} and ${describe(page)} ${where}. ${hint}`);
    }
    taken.set(addressKey(page.path), page);
  };

  for (const setting of settings) {
    const model = apis.model(setting.file);
    const plan = planPages(model, { file: setting.file, folder: setting.folder, per: setting.per });
    const pages = new Map<ApiPage, Page>();
    const made: Page[] = [];
    for (const planned of plan.pages) {
      const lead = planned.description === undefined ? undefined : plainLine(planned.description);
      const what = setting.per === 'operation' ? `the API page for ${planned.operations[0]?.operation.key ?? planned.title}` : planned.tag ? `the API page for the tag "${planned.tag.name}"` : 'the API page for operations with no tag';
      const page = generatedPage(`${plan.folder}/${planned.slug}.md`, planned.title, lead ?? '', {
        from: model.file,
        what,
        expand: (context) => apiPageBlocks(model, planned, { lead: lead !== undefined, tryIt: setting.tryIt }, context),
      });
      pages.set(planned, page);
      made.push(page);
    }

    const indexFile = `${plan.folder}/index.md`;
    const indexPath = pathOfFile(indexFile);
    const written = content.pages.find((page) => !page.generated && page.path === indexPath && /(^|\/)index\.mdx?$/i.test(page.file));
    if (!written) {
      const lead = plainLine(model.info.summary);
      made.unshift(
        generatedPage(indexFile, model.info.title.replace(/\s+/g, ' ').trim() || 'API', lead ?? '', {
          from: model.file,
          what: 'the API overview page',
          expand: (context) => apiIndexBlocks(model, plan, (planned) => pages.get(planned) as Page, { lead: lead !== undefined, per: setting.per }, context),
        }),
      );
    }

    for (const page of made) claim(page);
    content.pages.push(...made);
    // In the file's order, unless the folder has a _meta.json of its own; pages written in the folder come after.
    const slugs = plan.pages.map((planned) => planned.slug);
    const meta = content.metas.get(plan.folder);
    if (!meta) {
      content.metas.set(plan.folder, { pages: [...slugs, '...'] });
      ordered.add(plan.folder);
    } else if (ordered.has(plan.folder) && meta.pages) {
      meta.pages.splice(meta.pages.length - 1, 0, ...slugs);
    }
  }
}

function generatedPage(file: string, title: string, description: string, generated: NonNullable<Page['generated']>): Page {
  return { file, path: pathOfFile(file), title, description, layout: 'docs', actions: [], format: 'mdx', body: '', bodyLine: 1, generated };
}

function describe(page: Page): string {
  return page.generated ? `${page.generated.what} (made from ${page.generated.from})` : page.file;
}
