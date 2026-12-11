import { asyncApiReader } from '../asyncapi/site.ts';
import type { ApiSettings } from '../config.ts';
import { graphQlReader } from '../graphql/site.ts';
import { openApiReader } from '../openapi/site.ts';
import { pythonReader } from '../python/site.ts';
import type { ApiReader } from './reader.ts';

/**
 * The reader of each API setting in `API_SETTINGS` (src/config.ts). A setting without one isn't
 * built yet: the settings file may name it, and its entries are checked, but one of them stops the
 * build. A new reader joins by being added here.
 */
export const API_READERS: { [Name in keyof ApiSettings]?: ApiReader<ApiSettings[Name][number]> } = {
  openapi: openApiReader,
  asyncapi: asyncApiReader,
  graphql: graphQlReader,
  python: pythonReader,
};
