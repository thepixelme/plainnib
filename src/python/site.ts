import type { ApiReader, ReaderPage } from '../api/reader.ts';
import type { PythonSetting } from '../config.ts';
import type { MdNode } from '../markdown/nodes.ts';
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
 * With edit links on, a module's or class's page opens its source file in GitHub's editor, and
 * a page with no source file to open, such as the overview, has none, rather than one to the JSON.
 */

/** Makes the pages of a `python` entry. */
export const pythonReader: ApiReader<PythonSetting> = {
  pages(setting, apis, site) {
    const dump = loadDump(apis, setting.file);
    const plan = planPages(dump, setting.private);
    const repo = site.github?.repo;
    // Without a repository, or a dump that says which file each object is in, nothing links to the source.
    const linked = repo !== undefined && dump.full;
    const folder = setting.source ? `${setting.source}/` : '';
    const source = linked ? `https://github.com/${repo}/blob/${encodePath(site.github?.branch ?? 'HEAD')}/${encodePath(folder)}` : undefined;
    const viewOf = (links: View['links'], context: View['context']): View => ({ dump, plan, links, context, ...(source === undefined ? {} : { source }) });

    const pages: ReaderPage[] = plan.pages.map((page) => {
      const lead = leadOf(page.object);
      const kind = page.object.kind;
      const what = `the Python page for the ${kind} ${page.path}`;
      const file = page.object.file;
      return {
        slug: page.slug,
        title: kind === 'module' ? page.path : page.name,
        description: lead ?? '',
        what,
        edit: linked && file !== undefined ? `${folder}${file}` : null,
        blocks: (context, links) => builtOrTooDeep(dump.file, what, () => pageBlocks(page, lead, viewOf(links, context))),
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
        edit: null,
        blocks: (context, links) => builtOrTooDeep(dump.file, 'the Python overview page', () => overviewBlocks(viewOf(links, context))),
      },
    };
  },
};

/**
 * Makes a page's blocks. When what it shows is nested more deeply than the build can follow,
 * which no file griffe writes is, the build stops with a message naming the file and saying to
 * make it again, rather than the advice for Markdown that other pages get.
 */
export function builtOrTooDeep(file: string, what: string, make: () => MdNode[]): MdNode[] {
  try {
    return make();
  } catch (error) {
    if (!(error instanceof RangeError && /call stack/i.test(error.message))) throw error;
    throw new Error(
      `${file} is nested too deeply to build ${what}. griffe doesn't write files like it, so it may have been changed since: ` +
        `make it again with griffe, such as "griffe dump mypackage --full -o ${file}".`,
    );
  }
}
