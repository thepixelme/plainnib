import type { ExpandContext } from '../markdown/expand.ts';
import type { MdNode } from '../markdown/nodes.ts';
import type { DataFiles } from '../schema/files.ts';
import type { SchemaSource } from '../schema/resolve.ts';
import { schemaView, type SchemaContext, type SchemaViewOptions } from '../schema/view.ts';

/*
 * Schemas in API files, shown with the JSON Schema view (src/schema/view.ts), which follows their
 * `$ref`s itself: into the same file, or another one inside the content folder.
 */

/** A schema as written, `$ref`s and all, with what is needed to read it. */
export interface ApiSchema {
  schema: unknown;
  /** The file it is in, for `schemaView`'s `source`. */
  source: SchemaSource;
  /** Its JSON pointer in `source.document`, such as `/components/schemas/Order`, for `schemaView`'s `pointer`. */
  pointer?: string;
}

/** What the schema view needs to read a schema of an API file shown on a page. */
export function schemaContextOf(schema: ApiSchema, files: DataFiles, context: ExpandContext): SchemaContext {
  return { source: schema.source, files, warn: context.apis?.warn ?? context.warn, shownAt: context.at, position: context.position };
}

/**
 * A schema's pointer when it names the schema, such as `/components/schemas/Order`, so the view
 * calls it by that name and links back to it. A pointer such as `…/content/application~1json/schema`
 * names nothing, and the view names the schema from its `$ref` instead.
 */
export function namedPointer(schema: ApiSchema): string | undefined {
  return schema.pointer && /^\/(?:components\/schemas|\$defs|definitions)\/[^/]+$/.test(schema.pointer) ? schema.pointer : undefined;
}

/** The JSON Schema view of a schema from an API file, as a block of a page. */
export function apiSchemaView(schema: ApiSchema, files: DataFiles, context: ExpandContext, options: Omit<SchemaViewOptions, 'pointer'> = {}): MdNode {
  return schemaView(schema.schema, schemaContextOf(schema, files, context), { ...options, pointer: namedPointer(schema) });
}
