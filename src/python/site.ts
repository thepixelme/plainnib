import type { ApiReader, ReaderPage } from '../api/reader.ts';
import type { PythonSetting } from '../config.ts';
import { encodePath } from '../util.ts';
import { loadDump } from './load.ts';
import { planPages } from './plan.ts';
import { leadOf, overviewBlocks, pageBlocks, type View } from './view.ts';

/*
 * The `python` setting's pages, made from griffe's JSON for a Python package: one for each module
 * and one for each class, in folders that follow the package, such as
 * `geometry/shapes/point` for `geometry.shapes.Point` (see plan.ts), and the entry folder's own
 * page, which lists them all. Where they go, and how they join the sidebar, search and the rest,
 * is shared by every API setting (see src/api/pages.ts).
 *
 * The JSON is read, never served: it names the folder on the computer it was made on, so the
 * site leaves it out, and pages name files only by their path inside the package. With the
 * `github` setting naming a repository, each module, class and member links to its lines there,
 * in the folder `source` names, on the branch `github` names, or the repository's default branch.
 */

/** Makes the pages of a `python` entry. */
export const pythonReader: ApiReader<PythonSetting> = {
  pages(setting, apis, site) {
    const dump = loadDump(apis, setting.file);
    const plan = planPages(dump, setting.private);
    const repo = site.github?.repo;
    const source =
      repo === undefined || !dump.full
        ? undefined
        : `https://github.com/${repo}/blob/${encodePath(site.github?.branch ?? 'HEAD')}/${setting.source ? `${encodePath(setting.source)}/` : ''}`;
    const viewOf = (links: View['links'], context: View['context']): View => ({ dump, plan, links, context, ...(source === undefined ? {} : { source }) });

    const pages: ReaderPage[] = plan.pages.map((page) => {
      const lead = leadOf(page.object);
      const kind = page.object.kind;
      return {
        slug: page.slug,
        title: kind === 'module' ? page.path : page.name,
        description: lead ?? '',
        what: `the Python page for the ${kind} ${page.path}`,
        blocks: (context, links) => pageBlocks(page, lead, viewOf(links, context)),
      };
    });

    const [only] = plan.roots;
    const lead = plan.roots.length === 1 && only ? leadOf(only.object) : undefined;
    return {
      from: dump.file,
      hideFile: true,
      pages,
      overview: {
        title: 'Python API',
        description: lead ?? '',
        what: 'the Python overview page',
        blocks: (context, links) => overviewBlocks(viewOf(links, context)),
      },
    };
  },
};
