import { plainLine } from '../api/blocks.ts';
import { ApiFiles } from '../api/files.ts';
import type { ApiReader, ReaderPage } from '../api/reader.ts';
import { CONFIG_FILE, type OpenApiSetting } from '../config.ts';
import type { DataFiles } from '../schema/files.ts';
import { loadOpenApi } from './load.ts';
import type { ApiModel } from './model.ts';
import { planPages } from './pages.ts';
import { apiIndexBlocks, apiOverviewBlocks, apiPageBlocks } from './view.ts';

/*
 * The `openapi` setting's pages: one page per tag (or per operation), the folder's own page,
 * which lists every operation, and with `"overview": true`, an overview page at the top of the
 * folder. Where they go, and how they join the sidebar, search and the rest, is shared by every
 * API setting (see src/api/pages.ts).
 */

/**
 * Reads the API files of a build, each once, for the pages of every API setting and for
 * `<APIOperation>`, which shows one operation of an OpenAPI file in any `.mdx` page.
 */
export class OpenApiFiles extends ApiFiles {
  readonly #settings: OpenApiSetting[];

  constructor(files: DataFiles, settings: OpenApiSetting[], warn: (message: string) => void) {
    super(files, warn);
    this.#settings = settings;
  }

  /** The model of an OpenAPI file, written relative to the content folder. Throws an error naming the file when it can't be read. */
  model(file: string): ApiModel {
    return openApiModel(this, file);
  }

  /** Whether `<APIOperation>` shows the "Try it" panel for this file: yes, unless an `openapi` entry for it says `"tryIt": false`. */
  tryIt(file: string): boolean {
    const key = this.located(file);
    return !this.#settings.some((setting) => !setting.tryIt && this.located(setting.file) === key);
  }
}

/** The model of an OpenAPI file, read once per build. Throws an error naming the file when it can't be read. */
export function openApiModel(apis: ApiFiles, file: string): ApiModel {
  return apis.once('openapi', file, () => loadOpenApi(file, apis.files, apis.warn));
}

/** The address of the page `"overview": true` adds, inside the entry's folder. */
const OVERVIEW_SLUG = 'overview';

/** Makes the pages of an `openapi` entry. */
export const openApiReader: ApiReader<OpenApiSetting> = {
  pages(setting, apis) {
    const model = openApiModel(apis, setting.file);
    const plan = planPages(model, { file: setting.file, folder: setting.folder, per: setting.per });
    const pages = plan.pages.map((planned): ReaderPage => {
      const lead = planned.description === undefined ? undefined : plainLine(planned.description);
      const what =
        setting.per === 'operation'
          ? `the API page for ${planned.operations[0]?.operation.key ?? planned.title}`
          : planned.tag
            ? `the API page for the tag "${planned.tag.name}"`
            : 'the API page for operations with no tag';
      return {
        slug: planned.slug,
        title: planned.title,
        description: lead ?? '',
        what,
        blocks: (context) => apiPageBlocks(model, planned, { lead: lead !== undefined, tryIt: setting.tryIt }, context),
      };
    });
    const lead = plainLine(model.info.summary);
    if (setting.overview) {
      const taken = pages.find((page) => page.slug === OVERVIEW_SLUG);
      if (taken) {
        throw new Error(
          `${model.file}: ${taken.what} would be at ${plan.folder ? `${plan.folder}/` : ''}${OVERVIEW_SLUG}/, where "overview": true puts the overview page. ` +
            `${setting.per === 'operation' ? 'Give the operation another operationId' : 'Rename the tag'}, or take "overview" out of the openapi entry in ${CONFIG_FILE}.`,
        );
      }
      // First in the folder, so the sidebar shows it at the top, unless a `_meta.json` there orders the pages.
      pages.unshift({
        slug: OVERVIEW_SLUG,
        title: 'Overview',
        description: lead ?? '',
        what: 'the API\'s Overview page',
        blocks: (context, links) => apiOverviewBlocks(model, plan, links, { lead: lead !== undefined, per: setting.per }, context),
      });
    }
    return {
      from: model.file,
      pages,
      overview: {
        title: model.info.title.replace(/\s+/g, ' ').trim() || 'API',
        description: lead ?? '',
        what: 'the API overview page',
        blocks: (context, links) => apiIndexBlocks(model, plan, links, { lead: lead !== undefined, per: setting.per }, context),
      },
    };
  },
};
