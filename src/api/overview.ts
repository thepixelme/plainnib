import { madeHeading, type ExpandContext } from '../markdown/expand.ts';
import { inlineCode, paragraph, strong, text, type MdNode } from '../markdown/nodes.ts';
import { descriptionBlocks, joined, list, oneLine } from './blocks.ts';
import type { ReaderLinks } from './reader.ts';

/*
 * An overview page for an API file, the folder's own page: its version and format, its
 * description, its servers, the reader's own sections (such as AsyncAPI's channels), and a link to
 * each of its other pages, in groups. `overviewBlocks` makes the whole page; OpenAPI's own folder
 * page uses its parts (`versionLine`, `serverBlocks`, `pageListBlocks`) in its own order.
 */

/** A server of an API, as an overview lists it. */
export interface OverviewServer {
  /** Its name in the file, such as `production`, when the file names its servers. */
  name?: string;
  /** Its address as written, with `{variables}` left in, such as `https://{region}.example.com/v1`. */
  url: string;
  /** Its protocol, such as `mqtt`, when the address doesn't say it. */
  protocol?: string;
  /** Markdown from the file. */
  description?: string;
  variables: OverviewVariable[];
}

/** A variable of a server's address. */
export interface OverviewVariable {
  name: string;
  default: string;
  /** The values it may take, when the file limits them. */
  enum?: string[];
  /** Markdown from the file. */
  description?: string;
}

/** A group of links to an entry's pages, under a heading of its own. */
export interface OverviewGroup {
  /** The group's heading; a group without one is a list alone. */
  title?: string;
  /** The page the heading links to, by its slug, such as a tag's page. */
  slug?: string;
  items: OverviewItem[];
}

/** A link to one of an entry's pages, or to a heading on it. */
export interface OverviewItem {
  /** The link's words. */
  title: string;
  slug: string;
  /** The heading's id on that page. */
  anchor?: string;
  /** Shown as code after the link, such as `GET /orders`. */
  code?: string;
  /** Shown in brackets after it, such as `deprecated`. */
  marks?: string[];
}

/** What an overview page shows, besides its title. */
export interface ApiOverview {
  /** The file, relative to the content folder, for warnings about its descriptions. */
  file: string;
  /** The API's own version, such as `1.2.0`. */
  version?: string;
  /** The file's format and its version, such as `AsyncAPI 3.0.0`. */
  format?: string;
  /**
   * Markdown from the file: the API's description. When its first line is the page's description,
   * leave that out here, so the lead isn't shown twice.
   */
  description?: string;
  servers: OverviewServer[];
  /** Sections of the reader's own, after the servers, such as AsyncAPI's channels. Their headings should be depth 2. */
  sections?: MdNode[];
  /** The heading over the links to the other pages, such as "Operations". Default: "Pages". */
  pagesTitle?: string;
  /** The links to the other pages, in groups. */
  groups: OverviewGroup[];
}

/** The blocks of an overview page: what `ApiOverview` lists, in that order. */
export function overviewBlocks(overview: ApiOverview, links: ReaderLinks, context: ExpandContext): MdNode[] {
  const blocks: MdNode[] = [];
  const line = versionLine(overview.version, overview.format);
  if (line) blocks.push(line);
  blocks.push(...descriptionBlocks(overview.description, context, overview.file));
  blocks.push(...serverBlocks(overview.servers, overview.file, context));
  blocks.push(...(overview.sections ?? []));
  if (overview.groups.some((group) => group.items.length > 0)) blocks.push(...pageListBlocks(overview.pagesTitle ?? 'Pages', overview.groups, links, context));
  return blocks;
}

/** "Version `1.2.0` · AsyncAPI 3.0.0", or the part there is. */
export function versionLine(version: string | undefined, format: string | undefined): MdNode | undefined {
  const words: MdNode[] = [];
  if (version !== undefined) words.push(text('Version '), inlineCode(oneLine(version)));
  if (format !== undefined) words.push(text(words.length > 0 ? ` · ${oneLine(format)}` : oneLine(format)));
  return words.length > 0 ? paragraph(words) : undefined;
}

/** A "Servers" section: each server's address, its description, and its address's variables. None when there are no servers. */
export function serverBlocks(servers: OverviewServer[], file: string, context: ExpandContext): MdNode[] {
  if (servers.length === 0) return [];
  return [
    madeHeading(2, [text('Servers')], context),
    list(
      servers.map((server) => {
        const words: MdNode[] = [];
        if (server.name !== undefined) words.push(strong(oneLine(server.name)), text(': '));
        words.push(inlineCode(server.url));
        if (server.protocol !== undefined) words.push(text(` (${oneLine(server.protocol)})`));
        const item: MdNode[] = [paragraph(words)];
        item.push(...descriptionBlocks(server.description, context, file));
        if (server.variables.length > 0) {
          item.push(
            list(
              server.variables.map((variable) => {
                const words: MdNode[] = [inlineCode(variable.name), text(': '), text('default '), inlineCode(variable.default)];
                if (variable.enum && variable.enum.length > 0) words.push(text(', one of '), ...joined(variable.enum.map((value) => inlineCode(value)), ', '));
                words.push(text('.'));
                return [paragraph(words), ...descriptionBlocks(variable.description, context, file)];
              }),
            ),
          );
        }
        return item;
      }),
    ),
  ];
}

/** A section of links to an entry's pages, under `title`, in groups with headings of their own. */
export function pageListBlocks(title: string, groups: OverviewGroup[], links: ReaderLinks, context: ExpandContext): MdNode[] {
  const blocks: MdNode[] = [madeHeading(2, [text(title)], context)];
  const link = (slug: string, anchor: string | undefined, words: MdNode[]): MdNode => ({ type: 'link', url: links.to(slug, anchor), position: context.position, children: words });
  for (const group of groups) {
    if (group.title !== undefined) {
      const words = [text(group.title)];
      blocks.push(madeHeading(3, group.slug === undefined ? words : [link(group.slug, undefined, words)], context));
    }
    blocks.push(
      list(
        group.items.map((item) => {
          const words: MdNode[] = [link(item.slug, item.anchor, [text(item.title)])];
          if (item.code !== undefined) words.push(text(' '), inlineCode(item.code));
          if (item.marks && item.marks.length > 0) words.push(text(` (${item.marks.join(', ')})`));
          return [paragraph(words)];
        }),
      ),
    );
  }
  return blocks;
}
