/** Preload exposure: `window.maginalia.knowledge`. Forwards only the contract's fields. */
import {
  KNOWLEDGE_GET_CHANNEL,
  KNOWLEDGE_IMPORT_CHANNEL,
  KNOWLEDGE_LIST_CHANNEL,
  KNOWLEDGE_OCR_CHANNEL,
  KNOWLEDGE_SEARCH_CHANNEL,
  type KnowledgeGetResult,
  type KnowledgeImportResult,
  type KnowledgeListResult,
  type KnowledgeOcrResult,
  type KnowledgeSearchResult
} from "./ipc-contract";

export interface KnowledgePreloadApi {
  /** Opens the file chooser in main and imports the chosen files into the Project. */
  importFiles(projectId: string): Promise<KnowledgeImportResult>;
  list(projectId: string): Promise<KnowledgeListResult>;
  search(projectId: string, query: string): Promise<KnowledgeSearchResult>;
  get(projectId: string, documentId: string): Promise<KnowledgeGetResult>;
  /** 0.2.11 (#49): OCR again for documents waiting for it (all, or one). */
  runOcr(projectId: string, documentId?: string): Promise<KnowledgeOcrResult>;
}

export type KnowledgeInvoke = (channel: string, ...args: readonly unknown[]) => Promise<unknown>;

export function createKnowledgePreloadApi(invoke: KnowledgeInvoke): KnowledgePreloadApi {
  return {
    importFiles: (projectId) => invoke(KNOWLEDGE_IMPORT_CHANNEL, { projectId }) as Promise<KnowledgeImportResult>,
    list: (projectId) => invoke(KNOWLEDGE_LIST_CHANNEL, { projectId }) as Promise<KnowledgeListResult>,
    search: (projectId, query) => invoke(KNOWLEDGE_SEARCH_CHANNEL, { projectId, query }) as Promise<KnowledgeSearchResult>,
    get: (projectId, documentId) => invoke(KNOWLEDGE_GET_CHANNEL, { projectId, documentId }) as Promise<KnowledgeGetResult>,
    runOcr: (projectId, documentId) => invoke(KNOWLEDGE_OCR_CHANNEL, documentId === undefined ? { projectId } : { projectId, documentId }) as Promise<KnowledgeOcrResult>
  };
}
