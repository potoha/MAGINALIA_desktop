/**
 * Main-process side of the knowledge importer (0.2.4, #48). Resolves the Project root from the projectId, opens
 * the file chooser itself (the renderer never sends or receives a path) and serves list / search / get. Every
 * channel checks the sender; without `isTrustedSender` every request is refused (fail-closed).
 */
import {
  KNOWLEDGE_GET_CHANNEL,
  KNOWLEDGE_IMPORT_CHANNEL,
  KNOWLEDGE_LIST_CHANNEL,
  KNOWLEDGE_OCR_CHANNEL,
  KNOWLEDGE_SEARCH_CHANNEL,
  type KnowledgeGetResult,
  type KnowledgeImportOutcome,
  type KnowledgeImportResult,
  type KnowledgeListResult,
  type KnowledgeOcrResult,
  type KnowledgeSearchResult
} from "../shared/ipc-contract";
import { SOURCE_EXTENSIONS } from "../shared/normalized-document";
import { createKnowledgeStore, type KnowledgeStore, type KnowledgeStoreOptions } from "./knowledge-store";

export interface KnowledgeInvokeEvent {
  readonly sender: object;
}

export interface KnowledgeIpcMainLike {
  handle(channel: string, listener: (event: KnowledgeInvokeEvent, ...args: unknown[]) => unknown): void;
  removeHandler(channel: string): void;
}

export type ResolveKnowledgeProjectRoot = (
  owner: object,
  projectId: string
) => Promise<{ readonly kind: "resolved"; readonly canonicalRoot: string } | { readonly kind: string }>;

/** Shows the OS file chooser for the window that sent `event`; returns absolute paths (main only). */
export type PickKnowledgeFiles = (event: KnowledgeInvokeEvent) => Promise<{ readonly canceled: boolean; readonly filePaths: readonly string[] }>;

export interface KnowledgeElectronHost {
  readonly dialog: {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    showOpenDialog(...args: any[]): Promise<{ canceled: boolean; filePaths: string[] }>;
  };
  readonly BrowserWindow: {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    fromWebContents(webContents: any): unknown;
  };
}

export interface KnowledgeMainOptions {
  readonly resolveProjectRoot: ResolveKnowledgeProjectRoot;
  readonly isTrustedSender?: (sender: object) => boolean;
  readonly pickFiles?: PickKnowledgeFiles;
  readonly storeOptions?: KnowledgeStoreOptions;
}

const MAX_FILES_PER_IMPORT = 50;
const REFUSED = { kind: "error", message: "資料の取り込みの要求が正しくありません。" } as const;

function field(request: unknown, name: string, max = 512): string | null {
  if (typeof request !== "object" || request === null) return null;
  const value = (request as Record<string, unknown>)[name];
  return typeof value === "string" && value.length > 0 && value.length <= max ? value : null;
}

export function electronKnowledgePicker(host: KnowledgeElectronHost): PickKnowledgeFiles {
  return (event) => {
    const options = {
      title: "資料を取り込む",
      properties: ["openFile", "multiSelections"],
      filters: [
        { name: "Markdown・DOCX・PDF・画像（PNG・JPEG）", extensions: Object.values(SOURCE_EXTENSIONS).flat().map((extension) => extension.slice(1)) }
      ]
    };
    const owner = host.BrowserWindow.fromWebContents(event.sender);
    return owner === null || owner === undefined ? host.dialog.showOpenDialog(options) : host.dialog.showOpenDialog(owner, options);
  };
}

export function createKnowledgeHandlers(options: KnowledgeMainOptions) {
  const stores = new Map<string, KnowledgeStore>();
  const storeFor = (root: string): KnowledgeStore => {
    let store = stores.get(root);
    if (store === undefined) {
      store = createKnowledgeStore(root, options.storeOptions);
      stores.set(root, store);
    }
    return store;
  };
  const trusted = (event: KnowledgeInvokeEvent): boolean => {
    try {
      return options.isTrustedSender?.(event.sender) === true;
    } catch {
      return false;
    }
  };
  async function rootFor(event: KnowledgeInvokeEvent, request: unknown): Promise<string | null | "invalid"> {
    const projectId = field(request, "projectId");
    if (projectId === null) return "invalid";
    try {
      const resolved = await options.resolveProjectRoot(event.sender, projectId);
      if (resolved.kind === "resolved" && typeof (resolved as { canonicalRoot?: unknown }).canonicalRoot === "string") {
        return (resolved as { canonicalRoot: string }).canonicalRoot;
      }
    } catch { /* unavailable */ }
    return null;
  }
  return {
    async importFiles(event: KnowledgeInvokeEvent, request: unknown): Promise<KnowledgeImportResult> {
      if (!trusted(event)) return REFUSED;
      const root = await rootFor(event, request);
      if (root === "invalid") return REFUSED;
      if (root === null) return { kind: "no-project" };
      if (options.pickFiles === undefined) return { kind: "error", message: "ファイルを選ぶ画面を開けませんでした。" };
      const picked = await options.pickFiles(event);
      if (picked.canceled || picked.filePaths.length === 0) return { kind: "cancelled" };
      if (picked.filePaths.length > MAX_FILES_PER_IMPORT) return { kind: "error", message: `一度に取り込めるのは ${MAX_FILES_PER_IMPORT} ファイルまでです。` };
      const store = storeFor(root);
      const outcomes: KnowledgeImportOutcome[] = [];
      for (const filePath of picked.filePaths) outcomes.push(await store.importFile(filePath));
      return { kind: "done", outcomes };
    },
    async list(event: KnowledgeInvokeEvent, request: unknown): Promise<KnowledgeListResult> {
      if (!trusted(event)) return REFUSED;
      const root = await rootFor(event, request);
      if (root === "invalid") return REFUSED;
      if (root === null) return { kind: "no-project" };
      return storeFor(root).list();
    },
    async search(event: KnowledgeInvokeEvent, request: unknown): Promise<KnowledgeSearchResult> {
      if (!trusted(event)) return REFUSED;
      const root = await rootFor(event, request);
      if (root === "invalid") return REFUSED;
      if (root === null) return { kind: "no-project" };
      const query = typeof request === "object" && request !== null ? (request as { query?: unknown }).query : undefined;
      if (typeof query !== "string" || query.length > 200) return REFUSED;
      const { hits, total } = await storeFor(root).search(query);
      return { kind: "ok", hits, total };
    },
    async runOcr(event: KnowledgeInvokeEvent, request: unknown): Promise<KnowledgeOcrResult> {
      if (!trusted(event)) return REFUSED;
      const root = await rootFor(event, request);
      if (root === "invalid") return REFUSED;
      if (root === null) return { kind: "no-project" };
      const documentId = typeof request === "object" && request !== null ? (request as { documentId?: unknown }).documentId : undefined;
      if (documentId !== undefined && (typeof documentId !== "string" || !/^doc-[0-9a-f]{16}$/u.test(documentId))) return REFUSED;
      return { kind: "done", outcomes: await storeFor(root).runOcr(documentId as string | undefined) };
    },
    async get(event: KnowledgeInvokeEvent, request: unknown): Promise<KnowledgeGetResult> {
      if (!trusted(event)) return REFUSED;
      const root = await rootFor(event, request);
      if (root === "invalid") return REFUSED;
      if (root === null) return { kind: "no-project" };
      const id = field(request, "documentId", 40);
      if (id === null) return REFUSED;
      const document = await storeFor(root).get(id);
      return document === null ? { kind: "missing" } : { kind: "ok", document };
    }
  };
}

/** The single call `main.ts` makes. */
export function registerKnowledgeMain(options: Omit<KnowledgeMainOptions, "pickFiles"> & {
  readonly ipcMain: KnowledgeIpcMainLike;
  readonly electron?: KnowledgeElectronHost;
  readonly pickFiles?: PickKnowledgeFiles;
}): void {
  const handlers = createKnowledgeHandlers({
    ...options,
    ...(options.pickFiles !== undefined ? { pickFiles: options.pickFiles } : options.electron !== undefined ? { pickFiles: electronKnowledgePicker(options.electron) } : {})
  });
  const routes: Array<[string, (event: KnowledgeInvokeEvent, request: unknown) => Promise<unknown>]> = [
    [KNOWLEDGE_IMPORT_CHANNEL, handlers.importFiles],
    [KNOWLEDGE_LIST_CHANNEL, handlers.list],
    [KNOWLEDGE_SEARCH_CHANNEL, handlers.search],
    [KNOWLEDGE_GET_CHANNEL, handlers.get],
    [KNOWLEDGE_OCR_CHANNEL, handlers.runOcr]
  ];
  for (const [channel, handler] of routes) {
    options.ipcMain.removeHandler(channel);
    options.ipcMain.handle(channel, (event, request) => handler(event, request));
  }
}
