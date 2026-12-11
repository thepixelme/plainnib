import { plainLine } from '../api/blocks.ts';
import type { ApiReader, ReaderPage } from '../api/reader.ts';
import type { GraphQlSetting } from '../config.ts';
import type { ExpandContext } from '../markdown/expand.ts';
import { createSlugger } from '../util.ts';
import { fileExamples, madeExample, type GqlExample } from './examples.ts';
import { loadSchema } from './load.ts';
import { BUILT_IN_SCALARS, OPERATION_KINDS, type GqlSchema, type OperationKind } from './model.ts';
import { KIND_WORDS, kindName, operationBlocks, overviewBlocks, typeBlocks, usesOf, type Slugs, type View } from './view.ts';

/*
 * The `graphql` setting's pages: one for each query, mutation and subscription, in the folders
 * `queries/`, `mutations/` and `subscriptions/`, one for each named type in `types/` when the
 * entry asks for them, and the folder's own page, which lists them all. Where they go, and how
 * they join the sidebar, search and the rest, is shared by every API setting (see src/api/pages.ts).
 *
 * The scalars every schema has (`String`, `Int`, `Float`, `Boolean`, `ID`) get no page, and nor
 * do the types operations start from, such as `Query`: their fields are the operations' pages.
 */

/** Makes the pages of a `graphql` entry. */
export const graphQlReader: ApiReader<GraphQlSetting> = {
  pages(setting, apis) {
    const loaded = loadSchema(apis, setting.file);
    const { schema } = loaded;
    // The examples file is read now, so a mistake in it stops the build before any page is made.
    const written = setting.examples === undefined ? [] : fileExamples(apis, loaded, setting.examples);
    const slugs = slugsOf(schema, setting.types);
    const viewOf = (links: View['links'], context: ExpandContext): View => ({ schema, slugs, links, context });

    const pages: ReaderPage[] = [];
    for (const kind of OPERATION_KINDS) {
      const root = schema.byName.get(schema.roots[kind] ?? '');
      for (const field of root?.fields ?? []) {
        const slug = slugs.operations.get(kind)?.get(field.name);
        if (slug === undefined) continue;
        const lead = plainLine(field.description);
        const examples = examplesFor(written, kind, field.name);
        pages.push({
          slug,
          title: field.name,
          description: lead ?? '',
          what: `the GraphQL page for the ${KIND_WORDS[kind].one} "${field.name}"`,
          blocks: (context, links) => {
            const shown: GqlExample[] = examples.length > 0 ? examples : [madeExample(schema, kind, field)];
            return operationBlocks({ kind, field, examples: shown, lead: lead !== undefined, ...(setting.tryIt === undefined ? {} : { tryIt: setting.tryIt }) }, viewOf(links, context));
          },
        });
      }
    }

    if (slugs.types.size > 0) {
      const uses = usesOf(schema);
      for (const [name, slug] of slugs.types) {
        const type = schema.byName.get(name);
        if (!type) continue;
        const lead = plainLine(type.description);
        pages.push({
          slug,
          title: name,
          description: lead ?? '',
          what: `the GraphQL page for the ${kindName(type)} "${name}"`,
          blocks: (context, links) => typeBlocks(type, uses.get(name) ?? [], lead !== undefined, viewOf(links, context)),
        });
      }
    }

    const folders: Record<string, string> = {};
    for (const kind of OPERATION_KINDS) if ((slugs.operations.get(kind)?.size ?? 0) > 0) folders[KIND_WORDS[kind].folder] = KIND_WORDS[kind].title;
    if (slugs.types.size > 0) folders.types = 'Types';

    const lead = plainLine(schema.description);
    return {
      from: schema.file,
      pages,
      folders,
      overview: {
        title: 'GraphQL API',
        description: lead ?? '',
        what: 'the GraphQL overview page',
        blocks: (context, links) => overviewBlocks({ lead: lead !== undefined, ...(setting.tryIt === undefined ? {} : { tryIt: setting.tryIt }) }, viewOf(links, context)),
      },
    };
  },
};

/**
 * Each page's slug: an operation's in the folder of its kind, a type's in `types/`, made from
 * their names. Two names that differ only in case, such as `Book` and `BOOK`, get `book` and
 * `book-1`, in the order of the schema's fields and of the types' names. `index` is the folder's
 * own page, so a query named `index`, or a type named `Index`, gets `index-1`.
 */
function slugsOf(schema: GqlSchema, types: boolean): Slugs {
  const slugger = () => {
    const slug = createSlugger();
    slug('index');
    return slug;
  };
  const operations = new Map<OperationKind, Map<string, string>>();
  for (const kind of OPERATION_KINDS) {
    const root = schema.byName.get(schema.roots[kind] ?? '');
    if (!root) continue;
    const slug = slugger();
    operations.set(kind, new Map(root.fields.map((field) => [field.name, `${KIND_WORDS[kind].folder}/${slug(field.name)}`])));
  }
  const typeSlugs = new Map<string, string>();
  if (types) {
    const roots = new Set(Object.values(schema.roots));
    const slug = slugger();
    for (const type of schema.types) {
      if (BUILT_IN_SCALARS.has(type.name) || roots.has(type.name)) continue;
      typeSlugs.set(type.name, `types/${slug(type.name)}`);
    }
  }
  return { operations, types: typeSlugs };
}

/** The examples from the file that show an operation: those of its kind that select its field at their top. */
function examplesFor(examples: GqlExample[], kind: OperationKind, field: string): GqlExample[] {
  return examples.filter((example) => example.kind === kind && example.fields.includes(field));
}
