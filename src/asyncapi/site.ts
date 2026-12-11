import { descriptionBlocks, oneLine, plainLine } from '../api/blocks.ts';
import type { ApiFiles } from '../api/files.ts';
import type { OverviewGroup, OverviewItem } from '../api/overview.ts';
import type { ApiReader, ReaderPage } from '../api/reader.ts';
import type { AsyncApiSetting } from '../config.ts';
import type { MdNode } from '../markdown/nodes.ts';
import { createSlugger } from '../util.ts';
import { loadAsyncApi } from './load.ts';
import type { AsyncModel, AsyncOperation, AsyncTag } from './model.ts';
import { operationBlocks, operationTitle, overviewPageBlocks, type OverviewOperation } from './view.ts';

/*
 * The `asyncapi` setting's pages: one page per operation (the default), or one per tag with
 * `"per": "tag"`, and the folder's own page, an overview of the file. Where they go, and how they
 * join the sidebar, search and the rest, is shared by every API setting (see src/api/pages.ts).
 *
 * On tag pages, an operation with several tags is shown in full on each of their pages, with its
 * own anchor on each; the first of its tags' pages is its home, where the overview links.
 * Operations without a tag go on a page called "Other".
 */

/** The address of the page for operations without a tag, within the folder. */
const UNTAGGED_SLUG = 'other';

/** The model of an AsyncAPI file, read once per build. Throws an error naming the file when it can't be read. */
export function asyncApiModel(apis: ApiFiles, file: string): AsyncModel {
  return apis.once('asyncapi', file, () => loadAsyncApi(file, apis.files, apis.warn));
}

/** A page an entry makes: an operation's, or a tag's with each of its operations. */
interface PlannedPage {
  slug: string;
  title: string;
  /** One plain line under the title, or `undefined`. */
  lead?: string;
  /** On an operation's page, which of its texts the lead is, so the page doesn't show it twice. */
  leadFrom?: 'summary' | 'description';
  what: string;
  /** The operation of an operation's page. */
  operation?: AsyncOperation;
  /** The tag of a tag's page; none for the page of operations without one. */
  tag?: AsyncTag;
  /** On a tag's page: each operation, with the id of its heading there. */
  operations: { operation: AsyncOperation; anchor: string }[];
}

/** Makes the pages of an `asyncapi` entry. */
export const asyncApiReader: ApiReader<AsyncApiSetting> = {
  pages(setting, apis) {
    const model = asyncApiModel(apis, setting.file);
    const planned = setting.per === 'tag' ? tagPages(model, setting.folder) : operationPages(model, setting.folder);

    // Where the overview links to each operation: its own page, or its first tag's page.
    const homes: OverviewOperation[] = [];
    for (const operation of model.operations) {
      const page = planned.find((candidate) => candidate.operation === operation || candidate.operations.some((placed) => placed.operation === operation));
      const placed = page?.operations.find((candidate) => candidate.operation === operation);
      if (page) homes.push({ operation, slug: page.slug, ...(placed ? { anchor: placed.anchor } : {}) });
    }
    const item = (home: OverviewOperation): OverviewItem => {
      const channel = home.operation.channel;
      const where = channel ? (channel.address ?? channel.id) : undefined;
      return { title: operationTitle(home.operation), slug: home.slug, ...(home.anchor ? { anchor: home.anchor } : {}), code: where === undefined ? home.operation.action : `${home.operation.action} ${where}` };
    };
    const groups: OverviewGroup[] = [];
    if (setting.per === 'tag') {
      for (const page of planned) {
        groups.push({ title: page.title, slug: page.slug, items: page.operations.map(({ operation, anchor }) => item({ operation, slug: page.slug, anchor })) });
      }
    } else if (model.operations.some((operation) => operation.tags.length > 0)) {
      // One page per operation: grouped by each operation's first tag, in the file's order.
      const byTag = new Map<string, OverviewItem[]>();
      for (const home of homes) {
        const name = home.operation.tags[0]?.name ?? 'Other';
        byTag.set(name, [...(byTag.get(name) ?? []), item(home)]);
      }
      for (const [name, items] of byTag) groups.push({ title: name, items });
    } else {
      groups.push({ items: homes.map(item) });
    }

    const pages = planned.map(
      (page): ReaderPage => ({
        slug: page.slug,
        title: page.title,
        description: page.lead ?? '',
        what: page.what,
        blocks: (context) => {
          const operation = page.operation;
          if (operation) {
            // The summary is the title when there is no title, and is shown only once either way.
            const summary = !!operation.title?.trim() && page.leadFrom !== 'summary';
            return operationBlocks(model, operation, { summary, description: page.leadFrom !== 'description' }, context);
          }
          const blocks: MdNode[] = page.lead === undefined ? descriptionBlocks(page.tag?.description, context, model.file) : [];
          for (const placed of page.operations) {
            blocks.push(...operationBlocks(model, placed.operation, { anchor: placed.anchor, summary: !!placed.operation.title?.trim(), description: true }, context));
          }
          return blocks;
        },
      }),
    );
    const lead = plainLine(model.info.description);
    return {
      from: model.file,
      pages,
      overview: {
        title: oneLine(model.info.title) || 'API',
        description: lead ?? '',
        what: 'the AsyncAPI overview page',
        blocks: (context, links) => overviewPageBlocks(model, homes, groups, { lead: lead !== undefined }, links, context),
      },
    };
  },
};

/**
 * One page per operation, at its name in the file, made an address by the slugger:
 * `sendUserSignedUp`'s page is `sendusersignedup`, and `index`'s is `index-1`. Its lead is its
 * summary when it has a title (and the summary isn't the title), else its description, when
 * either is one plain line.
 */
function operationPages(model: AsyncModel, folder: string): PlannedPage[] {
  const claim = claimer(model, folder);
  return model.operations.map((operation) => {
    const slug = addressSlug(operation.id);
    claim(slug, `the operation "${operation.id}"`, 'Rename one of them.');
    const summary = operation.title?.trim() ? plainLine(operation.summary) : undefined;
    const description = summary === undefined ? plainLine(operation.description) : undefined;
    const lead = summary ?? description;
    return {
      slug,
      title: operationTitle(operation),
      ...(lead === undefined ? {} : { lead, leadFrom: summary === undefined ? 'description' : 'summary' }),
      what: `the AsyncAPI page for the operation "${operation.id}"`,
      operation,
      operations: [],
    };
  });
}

/** One page per tag, in the order of `info.tags` and then of first use, and a page called "Other" for operations without one. */
function tagPages(model: AsyncModel, folder: string): PlannedPage[] {
  const claim = claimer(model, folder);
  const pages: PlannedPage[] = [];
  const add = (page: Omit<PlannedPage, 'operations'>, operations: AsyncOperation[]) => {
    const anchor = createSlugger();
    pages.push({ ...page, operations: operations.map((operation) => ({ operation, anchor: anchor(slugText(operation.id)) })) });
  };
  for (const tag of model.tags) {
    const operations = model.operations.filter((operation) => operation.tags.some((candidate) => candidate.name === tag.name));
    if (operations.length === 0) continue;
    const slug = addressSlug(tag.name);
    claim(slug, `the tag "${tag.name}"`, 'Rename one of the tags.');
    const lead = plainLine(tag.description);
    add({ slug, title: oneLine(tag.name) || slug, ...(lead === undefined ? {} : { lead }), what: `the AsyncAPI page for the tag "${tag.name}"`, tag }, operations);
  }
  const untagged = model.operations.filter((operation) => operation.tags.length === 0);
  if (untagged.length > 0) {
    claim(UNTAGGED_SLUG, 'the operations with no tag', 'Rename the tag, or give those operations a tag.');
    add({ slug: UNTAGGED_SLUG, title: 'Other', what: 'the AsyncAPI page for operations with no tag' }, untagged);
  }
  return pages;
}

/** Takes each page's address, and stops with an error naming both when two would have the same. */
function claimer(model: AsyncModel, folder: string): (slug: string, label: string, hint: string) => void {
  const owners = new Map<string, string>();
  return (slug, label, hint) => {
    const earlier = owners.get(slug);
    if (earlier !== undefined) throw new Error(`${model.file}: ${earlier} and ${label} would both get the page ${folder}/${slug}/. ${hint}`);
    owners.set(slug, label);
  };
}

/** Text for the slugger, with each run of punctuation, such as the `.` and `/` of a name, made one space. */
function slugText(text: string): string {
  return text.replace(/[^\p{L}\p{M}\p{N}_-]+/gu, ' ').trim();
}

/**
 * A page's address: the slugger's id for the text, on its own, so clashes are caught rather than
 * numbered. `index` is the folder's own page, so an operation or tag called that gets `index-1`.
 */
function addressSlug(text: string): string {
  const slug = createSlugger()(slugText(text));
  return slug === 'index' ? 'index-1' : slug;
}
