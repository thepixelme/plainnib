import { createSlugger } from '../util.ts';
import type { ApiModel, ApiOperation, ApiTag } from './model.ts';

/*
 * Which pages an `openapi` entry makes, at which addresses, and which operations each shows.
 * Nothing is drawn here: the page step turns each page into Markdown headings and views.
 *
 * An operation with several tags is shown in full on each of their pages, with its own anchor on
 * each. The first of its tags' pages is its home: links to the operation, such as those on the
 * folder's own page, go there, and `primary` marks it, so the page step can choose to show it
 * more briefly elsewhere.
 */

/** One entry of the `openapi` setting. */
export interface OpenApiEntry {
  /** The OpenAPI file, relative to the content folder. */
  file: string;
  /** Where the pages go, such as `reference/api`. */
  folder: string;
  /** One page per tag (the default), or one per operation. */
  per?: 'tag' | 'operation';
}

export interface ApiPagePlan {
  /** The folder, without slashes at either end. */
  folder: string;
  pages: ApiPage[];
  /** Where each operation lives (its home page and anchor), in the file's order. */
  links: ApiOperationLink[];
}

export interface ApiPage {
  /** The last part of its address, such as `orders`. */
  slug: string;
  /** Its URL path relative to the site root, without slashes at either end, such as `reference/api/orders`. */
  path: string;
  title: string;
  /** The tag's description (Markdown from the file), for a tag's page. */
  description?: string;
  /** For a page per tag, its tag; for a page per operation, the operation's first tag. None for the page of operations without a tag. */
  tag?: ApiTag;
  /** In the file's order: its paths, then its webhooks. */
  operations: ApiPageOperation[];
}

export interface ApiPageOperation {
  operation: ApiOperation;
  /** The id of the operation's heading, unique within the page. */
  anchor: string;
  /** True on the operation's home page: its first tag's page. */
  primary: boolean;
}

export interface ApiOperationLink {
  operation: ApiOperation;
  /** The home page's URL path, as `ApiPage.path`. */
  path: string;
  anchor: string;
}

/** The address of the page for operations without a tag, within the folder. */
export const UNTAGGED_SLUG = 'other';

/**
 * Plans the pages of one `openapi` entry. Throws an error naming both when two pages would get
 * the same address, such as a tag named "Other" and the page of operations with no tag.
 */
export function planPages(model: ApiModel, entry: OpenApiEntry): ApiPagePlan {
  const folder = entry.folder.replaceAll('\\', '/').split('/').filter((part) => part !== '' && part !== '.').join('/');
  const owners = new Map<string, { label: string; kind: 'tag' | 'untagged' | 'operation' }>();
  const claim = (slug: string, label: string, kind: 'tag' | 'untagged' | 'operation') => {
    const earlier = owners.get(slug);
    if (earlier) {
      const hint =
        kind === 'operation'
          ? 'Give one of them an operationId of its own.'
          : earlier.kind === 'untagged' || kind === 'untagged'
            ? 'Rename the tag, or give those operations a tag.'
            : 'Rename one of the tags.';
      throw new Error(`${model.file}: ${earlier.label} and ${label} would both get the page ${folder ? `${folder}/` : ''}${slug}/. ${hint}`);
    }
    owners.set(slug, { label, kind });
  };
  const at = (slug: string) => (folder ? `${folder}/${slug}` : slug);
  const pages: ApiPage[] = [];
  const homes = new Map<ApiOperation, ApiOperationLink>();
  const addPage = (page: Omit<ApiPage, 'operations'>, operations: ApiOperation[], isHome: (operation: ApiOperation) => boolean) => {
    const anchor = createSlugger();
    const shown = operations.map((operation) => {
      const placed = { operation, anchor: anchor(operationAnchorText(operation)), primary: isHome(operation) };
      if (placed.primary && !homes.has(operation)) homes.set(operation, { operation, path: page.path, anchor: placed.anchor });
      return placed;
    });
    pages.push({ ...page, operations: shown });
  };

  if (entry.per === 'operation') {
    for (const operation of model.operations) {
      const slug = addressSlug(operationName(operation));
      claim(slug, operation.operationId ? `the operation ${operation.key} (operationId "${operation.operationId}")` : `the operation ${operation.key}`, 'operation');
      const tag = model.tags.find((candidate) => candidate.name === operation.tags[0]);
      const title = operation.summary?.trim() || operation.operationId || operation.key;
      addPage({ slug, path: at(slug), title, ...(tag ? { tag } : {}) }, [operation], () => true);
    }
  } else {
    const untagged = model.operations.filter((operation) => operation.tags.length === 0);
    for (const tag of model.tags) {
      const operations = model.operations.filter((operation) => operation.tags.includes(tag.name));
      if (operations.length === 0) continue;
      const slug = addressSlug(tag.name);
      claim(slug, `the tag "${tag.name}"`, 'tag');
      const page: Omit<ApiPage, 'operations'> = { slug, path: at(slug), title: tag.name, tag };
      if (tag.description !== undefined) page.description = tag.description;
      addPage(page, operations, (operation) => operation.tags[0] === tag.name);
    }
    if (untagged.length > 0) {
      claim(UNTAGGED_SLUG, 'the operations with no tag', 'untagged');
      addPage({ slug: UNTAGGED_SLUG, path: at(UNTAGGED_SLUG), title: 'Other' }, untagged, () => true);
    }
  }

  const links = model.operations.flatMap((operation) => {
    const home = homes.get(operation);
    return home ? [home] : [];
  });
  return { folder, pages, links };
}

/**
 * Finds the operation that `<APIOperation operation="…">` names: by its `operationId`, or as
 * `METHOD path` (the method in any case), such as `GET /orders/{id}`. A path wins over a webhook
 * of the same name.
 */
export function findOperation(model: ApiModel, name: string): ApiOperation | undefined {
  const wanted = name.trim();
  const byId = model.operations.find((operation) => operation.operationId === wanted);
  if (byId) return byId;
  const match = /^([A-Za-z]+)\s+(\S.*)$/.exec(wanted);
  if (!match) return undefined;
  const method = (match[1] ?? '').toUpperCase();
  const path = (match[2] ?? '').trim();
  const found = model.operations.filter((operation) => operation.method === method && operation.path === path);
  return found.find((operation) => !operation.isWebhook) ?? found[0];
}

/**
 * The words an operation's anchor is made from, by the same slugger as headings: its operationId,
 * else its method and path, with each run of punctuation (such as the `/{}` of a path) made one
 * space. Pages and `<APIOperation>` give the operation's heading its id from these.
 */
export function operationAnchorText(operation: ApiOperation): string {
  return slugText(operationName(operation));
}

/** What an operation's address and anchor are made from: its operationId, else its method and path. */
function operationName(operation: ApiOperation): string {
  return operation.operationId ?? `${operation.method} ${operation.path}`;
}

/** The repo's slugger, with each run of punctuation (such as the `/{}` of a path) made one hyphen. */
function slugText(text: string): string {
  return text.replace(/[^\p{L}\p{M}\p{N}_-]+/gu, ' ').trim();
}

/** A page's address: the slugger's id for the text, on its own, so clashes are caught rather than numbered. */
function addressSlug(text: string): string {
  return createSlugger()(slugText(text));
}
