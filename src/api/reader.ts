import type { ApiEntry, GitHubSetting } from '../config.ts';
import type { ExpandContext } from '../markdown/expand.ts';
import type { MdNode } from '../markdown/nodes.ts';
import type { ApiFiles } from './files.ts';

/*
 * What a reader of one kind of API file gives: the pages an entry of its setting makes, each as
 * its address, title, one-line description and content. Everything else is shared (see
 * `addApiPages` in pages.ts): where the pages go, the sidebar, the folder's own page, versions,
 * languages, and the address checks. A page's content is Markdown blocks, made when the page is
 * rendered, so its HTML, Markdown copy, table of contents, search sections, `llms-full.txt` and
 * MCP answers all come from one place, as for a page written by hand.
 *
 * A reader throws only to stop the build, with a message naming the file, such as a file that
 * isn't its format. Anything a page can be shown without, such as a broken `$ref`, goes to
 * `apis.warn` as `file:line: …`, and the page shows the rest.
 */

/** Reads one kind of API file, such as AsyncAPI, for the entries of its setting. */
export interface ApiReader<Entry extends ApiEntry = ApiEntry> {
  /**
   * Reads an entry's file and says which pages it makes. Read the file through `apis` (see
   * `ApiFiles.once` and `readApiFile`), so it is read once per build however many entries name it.
   */
  pages(entry: Entry, apis: ApiFiles, site: ReaderSite): ReaderPages;
}

/** What a reader may need of the site's own settings. */
export interface ReaderSite {
  /** The `github` setting, for links to the source on GitHub. */
  github?: GitHubSetting;
}

/** The pages an entry makes. */
export interface ReaderPages {
  /** The file they are made from, relative to the content folder, as messages, edit links and history name it. */
  from: string;
  /**
   * Leave that file out of the site, which otherwise serves it like any other file of the content
   * folder: for a file that holds what readers aren't meant to see, such as griffe's JSON, which
   * names the folder on the computer it was made on. It is left out under every name it has in
   * the content folder, however the settings name it (see `ApiFiles.hide`), in every version.
   */
  hideFile?: boolean;
  /** The pages, in the sidebar's order, unless a `_meta.json` in their folder orders them. */
  pages: ReaderPage[];
  /**
   * The folder's own page, at the entry's folder, such as an overview of the file (see
   * overview.ts). Left out when an `index.md` or `index.mdx` is written there.
   */
  overview?: Omit<ReaderPage, 'slug'>;
  /**
   * Titles for the folders that pages' slugs make inside the entry's folder, by their path there,
   * such as `{ "queries": "Queries" }`. A `_meta.json` written in the folder wins, and a folder
   * without either is named from its name.
   */
  folders?: Record<string, string>;
}

/** One page a reader makes. */
export interface ReaderPage {
  /**
   * Its address inside the entry's folder, never empty, made with the slugger (`createSlugger` in
   * src/util.ts): `orders`, or `queries/customer` for a page in a folder of its own. Two pages with the same
   * address stop the build, naming both; a reader that can say better why should check first.
   */
  slug: string;
  /** Its title, in one line. */
  title: string;
  /**
   * One line of plain text, or `''`: the lead under the title, and the page's description in
   * `llms.txt` and `pages.json`. `plainLine` (blocks.ts) gives one from Markdown, when it can; a
   * description it can't give one from belongs in the page's blocks instead.
   */
  description: string;
  /** What it is, for messages, such as `the API page for the tag "Orders"`. */
  what: string;
  /**
   * What its edit link opens, when the site has them (`"edit": true` in `github`): a file by its
   * path from the top of the repository, such as `src/geometry/shapes.py` for a page made from
   * that file's source, or `null` for no edit link. Without it, the link opens the file the
   * pages are made from, as a written page's opens its own file.
   */
  edit?: string | null;
  /**
   * Makes its content when the page is rendered: the blocks of its Markdown tree, as an expanding
   * component makes them (see src/markdown/expand.ts). A heading made with `madeHeading` gets an
   * id, a place in the table of contents and a search section; an element's Markdown copy is set
   * with `withCopy`; descriptions from the file go through `fileMarkdown` (or `descriptionBlocks`),
   * which shows any HTML as text and keeps only safe links.
   */
  blocks(context: ExpandContext, links: ReaderLinks): MdNode[];
}

/** Links between the pages of one entry. */
export interface ReaderLinks {
  /**
   * The link to the entry's page with this slug (`''` for the folder's own page), and to a heading
   * on it by its id, as a written page links to it, so the link check reads it: `/reference/api/orders.md#list-orders`.
   */
  to(slug: string, anchor?: string): string;
}
