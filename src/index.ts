/**
 * plainnib as a library: build a site in code, or serve its MCP endpoint and its search
 * endpoint from any host that speaks `Request`/`Response`. Most people use the `plainnib`
 * command instead.
 */
export { buildSite, writeSite } from './build.ts';
export type { BuildOptions, LanguageInfo, OutputFile, PageInfo, PagesFile, SiteBuild } from './build.ts';
export type { SearchService, SiteConfig } from './config.ts';
export { createDocsMcpHandler } from './mcp/http.ts';
export type { DocsMcpHandler, DocsMcpHandlerOptions } from './mcp/http.ts';
export { createDocsMcpServer, docsMcpServerFactory } from './mcp/server.ts';
export { folderSource, openSource, urlSource } from './mcp/source.ts';
export type { DocsSource, LoadedDocs } from './mcp/source.ts';
export { checkSearchAnswer, checkSearchEndpoint, createDocsSearchHandler } from './search/server.ts';
export type { CheckSearchEndpointOptions, DocsSearchHandler, DocsSearchHandlerOptions, SearchAnswer } from './search/server.ts';
export { readSearchRecords } from './search/records.ts';
export type { RecordsPart, SearchRecord, SiteRecords } from './search/records.ts';
export { uploadSearch } from './search/upload.ts';
export type { UploadOptions, UploadResult } from './search/upload.ts';
export type { SearchHit } from './search/index.ts';
