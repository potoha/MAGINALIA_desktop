/** Preload exposure: `window.maginalia.notion`. Forwards only the contract's fields; the secret goes one way. */
import {
  NOTION_CLEAR_TOKEN_CHANNEL,
  NOTION_IMPORT_CHANNEL,
  NOTION_LIST_SOURCES_CHANNEL,
  NOTION_PREVIEW_CHANNEL,
  NOTION_SET_TOKEN_CHANNEL,
  NOTION_STATUS_CHANNEL,
  type NotionClearTokenResult,
  type NotionColumnMapping,
  type NotionError,
  type NotionImportResult,
  type NotionListSourcesResult,
  type NotionPreviewResult,
  type NotionSetTokenResult,
  type NotionStatusResult
} from "./ipc-contract";

export interface NotionPreloadApi {
  status(): Promise<NotionStatusResult | NotionError>;
  setToken(token: string): Promise<NotionSetTokenResult>;
  clearToken(): Promise<NotionClearTokenResult>;
  listSources(): Promise<NotionListSourcesResult>;
  preview(sourceId: string, mapping?: NotionColumnMapping): Promise<NotionPreviewResult>;
  importRows(sourceId: string, mapping: NotionColumnMapping): Promise<NotionImportResult>;
}

export type NotionInvoke = (channel: string, ...args: readonly unknown[]) => Promise<unknown>;

function plainMapping(mapping: NotionColumnMapping): object {
  return JSON.parse(JSON.stringify(mapping)) as object;
}

export function createNotionPreloadApi(invoke: NotionInvoke): NotionPreloadApi {
  return {
    status: () => invoke(NOTION_STATUS_CHANNEL) as Promise<NotionStatusResult | NotionError>,
    setToken: (token) => invoke(NOTION_SET_TOKEN_CHANNEL, String(token)) as Promise<NotionSetTokenResult>,
    clearToken: () => invoke(NOTION_CLEAR_TOKEN_CHANNEL) as Promise<NotionClearTokenResult>,
    listSources: () => invoke(NOTION_LIST_SOURCES_CHANNEL) as Promise<NotionListSourcesResult>,
    preview: (sourceId, mapping) => invoke(NOTION_PREVIEW_CHANNEL, String(sourceId), mapping === undefined ? null : plainMapping(mapping)) as Promise<NotionPreviewResult>,
    importRows: (sourceId, mapping) => invoke(NOTION_IMPORT_CHANNEL, String(sourceId), plainMapping(mapping)) as Promise<NotionImportResult>
  };
}
