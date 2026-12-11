/**
 * Main side of the Notion link (Notion / コトバコ). Fail-closed like Shelf capture: only the live main window may
 * call, every payload is re-validated, the secret stays in main (encrypted by the OS), and each Notion row is
 * written through the same Shelf web-quote writer as the Collector and 「選んだ文を Shelf に追加」.
 *
 * Import is add-only. Which Notion pages were imported (and a digest of what was imported) is kept in
 * userData/notion-import-state.json, so running it again adds only new rows. A row edited in Notion after import is
 * reported, not written a second time. Nothing is ever written back to Notion.
 */
import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { ShelfCaptureTargetError, type ShelfCaptureReceipt, type ShelfCaptureTarget, type ShelfCaptureWriteRequest } from "../../shelf-capture/main/shelf-capture-main";
import { captureGetDate } from "../../shelf-capture/shared/capture";
import {
  NOTION_CLEAR_TOKEN_CHANNEL,
  NOTION_IMPORT_CHANNEL,
  NOTION_LIST_SOURCES_CHANNEL,
  NOTION_MAX_TOKEN_CHARS,
  NOTION_PREVIEW_CHANNEL,
  NOTION_SET_TOKEN_CHANNEL,
  NOTION_STATUS_CHANNEL,
  type NotionClearTokenResult,
  type NotionColumnMapping,
  type NotionError,
  type NotionErrorCode,
  type NotionImportResult,
  type NotionListSourcesResult,
  type NotionPreviewResult,
  type NotionPreviewRow,
  type NotionPropertySummary,
  type NotionSetTokenResult,
  type NotionSourceSummary,
  type NotionStatusResult
} from "../shared/ipc-contract";
import { blocksText, guessMapping, itemComment, looksLikeKotobako, pageToItem, parseMapping, summariseProperties, type NotionImportItem } from "../shared/notion-values";
import { isNotionId, NotionClient, NotionClientError, plainTitle, type NotionFetch } from "./notion-client";
import { looksLikeNotionSecret, type NotionTokenStore } from "./notion-token-store";

export const NOTION_IMPORT_PROCESS_LABEL = "desktop-main-notion-import";
export const NOTION_STATE_FILE = "notion-import-state.json";
/** One run writes at most this many new rows; running again continues (already imported rows are skipped). */
export const NOTION_IMPORT_MAX_ROWS = 2_000;
const PREVIEW_ROWS = 5;

const MESSAGES: Readonly<Record<NotionErrorCode, string>> = Object.freeze({
  "no-token": "Notion の合鍵がまだ登録されていません。「Notion の合鍵を設定…」から登録してください。",
  "token-invalid": "Notion の合鍵が使えませんでした。Notion の「インテグレーション」画面で合鍵をコピーし直して、もう一度登録してください。",
  "secure-storage-unavailable": "このパソコンでは合鍵を安全にしまえないため、登録しませんでした。",
  "notion-unreachable": "Notion に接続できませんでした。インターネットの接続を確かめてください。",
  "notion-rate-limited": "Notion が混み合っています。少し待ってから、もう一度実行してください。",
  "notion-not-shared": "このデータベースを MAGINALIA から読めません。Notion でデータベースのページを開き、右上の「…」→「接続」から MAGINALIA 用のインテグレーションを追加してください。",
  "notion-error": "Notion から読み込めませんでした。少し待ってから、もう一度実行してください。",
  "invalid-request": "指定が正しくありません。画面を閉じて、もう一度開いてください。",
  "shelf-unconfigured": "Private Shelf が設定されていません。設定で Shelf の場所を選んでから、もう一度実行してください。",
  "shelf-unavailable": "Private Shelf を確かめられないため、取り込みませんでした。Shelf の場所と接続を確かめてください。",
  "shelf-busy": "ほかの処理が Shelf に書き込み中です。少し待ってから、もう一度実行してください。",
  "untrusted-sender": "この窓からは実行できません。"
});

export function notionFailure(code: NotionErrorCode): NotionError {
  return Object.freeze({ kind: "error", code, message: MESSAGES[code] });
}

function fromClientError(error: unknown): NotionError {
  return notionFailure(error instanceof NotionClientError ? error.code : "notion-error");
}

interface ImportState {
  version: 1;
  sources: Record<string, { imported: Record<string, string>; mapping?: NotionColumnMapping }>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export async function readImportState(file: string): Promise<ImportState> {
  try {
    const json: unknown = JSON.parse(await readFile(file, "utf8"));
    if (isRecord(json) && json.version === 1 && isRecord(json.sources)) {
      const sources: ImportState["sources"] = {};
      for (const [id, value] of Object.entries(json.sources)) {
        if (!isNotionId(id) || !isRecord(value) || !isRecord(value.imported)) continue;
        const imported: Record<string, string> = {};
        for (const [pageId, digest] of Object.entries(value.imported)) if (typeof digest === "string") imported[pageId] = digest;
        sources[id] = { imported, ...(isRecord(value.mapping) ? { mapping: value.mapping as unknown as NotionColumnMapping } : {}) };
      }
      return { version: 1, sources };
    }
  } catch { /* missing or unreadable: start empty */ }
  return { version: 1, sources: {} };
}

async function writeImportState(file: string, state: ImportState): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.tmp`;
  await writeFile(temporary, `${JSON.stringify(state, null, 2)}\n`, "utf8");
  await rename(temporary, file);
}

export function itemDigest(item: NotionImportItem): string {
  return createHash("sha256").update(JSON.stringify([item.quote, item.url, item.title ?? null, item.authors ?? [], item.memo ?? null, item.location ?? null]), "utf8").digest("hex");
}

export function notionRequestId(pageId: string, digest: string): string {
  return `notion-${pageId.replace(/-/gu, "").toLowerCase()}-${digest.slice(0, 16)}`;
}

function createdGetDate(page: unknown, now: Date): string {
  const created = isRecord(page) && typeof page.created_time === "string" ? new Date(page.created_time) : now;
  return captureGetDate(Number.isNaN(created.getTime()) ? now : created);
}

function pageArchived(page: unknown): boolean {
  return isRecord(page) && (page.archived === true || page.in_trash === true);
}

export interface NotionLinkMainOptions {
  readonly tokens: NotionTokenStore;
  readonly fetch: NotionFetch;
  readonly userData: string;
  readonly resolveTarget: () => Promise<ShelfCaptureTarget>;
  readonly writeQuote: (request: ShelfCaptureWriteRequest) => Promise<ShelfCaptureReceipt>;
  readonly isTrustedSender?: (sender: object) => boolean;
  readonly now?: () => Date;
  readonly onAdded?: () => void;
  readonly wait?: (ms: number) => Promise<void>;
}

export interface NotionIpcMainLike {
  handle(channel: string, listener: (event: { readonly sender: object }, ...args: unknown[]) => Promise<unknown>): void;
  removeHandler(channel: string): void;
}

export function createNotionLinkHandlers(options: NotionLinkMainOptions) {
  const stateFile = path.join(options.userData, NOTION_STATE_FILE);
  let busy = false;
  const trusted = (event: { readonly sender: object }): boolean => options.isTrustedSender?.(event.sender) === true;
  const client = async (): Promise<NotionClient | null> => {
    const token = await options.tokens.read();
    return token === null ? null : new NotionClient({ fetch: options.fetch, token, ...(options.wait === undefined ? {} : { wait: options.wait }) });
  };

  const readSource = async (api: NotionClient, sourceId: string): Promise<{ title: string; properties: NotionPropertySummary[] }> => {
    const source = await api.retrieveDataSource(sourceId);
    return { title: plainTitle(source.title) || "（名前のないデータベース）", properties: summariseProperties(source.properties) };
  };

  const bodyFor = async (api: NotionClient, page: unknown): Promise<string> => {
    if (!isRecord(page) || typeof page.id !== "string") return "";
    const blocks: unknown[] = [];
    let cursor: string | undefined;
    for (let round = 0; round < 10; round += 1) {
      const list = await api.blockChildren(page.id, cursor);
      blocks.push(...list.results);
      if (!list.hasMore || list.nextCursor === null) break;
      cursor = list.nextCursor;
    }
    return blocksText(blocks);
  };

  const status = async (event: { readonly sender: object }): Promise<NotionStatusResult | NotionError> => {
    if (!trusted(event)) return notionFailure("untrusted-sender");
    return { kind: "status", hasToken: await options.tokens.has(), secureStorage: options.tokens.secureStorageAvailable() };
  };

  const setToken = async (event: { readonly sender: object }, payload: unknown): Promise<NotionSetTokenResult> => {
    if (!trusted(event)) return notionFailure("untrusted-sender");
    if (typeof payload !== "string" || payload.length > NOTION_MAX_TOKEN_CHARS) return notionFailure("invalid-request");
    const token = payload.trim();
    if (!looksLikeNotionSecret(token)) return notionFailure("token-invalid");
    if (!options.tokens.secureStorageAvailable()) return notionFailure("secure-storage-unavailable");
    let me: { readonly workspaceName?: string };
    try {
      me = await new NotionClient({ fetch: options.fetch, token, ...(options.wait === undefined ? {} : { wait: options.wait }) }).me();
    } catch (error: unknown) {
      return fromClientError(error);
    }
    if (!(await options.tokens.save(token))) return notionFailure("secure-storage-unavailable");
    return { kind: "saved", ...(me.workspaceName === undefined ? {} : { workspaceName: me.workspaceName }) };
  };

  const clearToken = async (event: { readonly sender: object }): Promise<NotionClearTokenResult> => {
    if (!trusted(event)) return notionFailure("untrusted-sender");
    await options.tokens.clear();
    return { kind: "cleared" };
  };

  const listSources = async (event: { readonly sender: object }): Promise<NotionListSourcesResult> => {
    if (!trusted(event)) return notionFailure("untrusted-sender");
    const api = await client();
    if (api === null) return notionFailure("no-token");
    try {
      const sources: NotionSourceSummary[] = [];
      let cursor: string | undefined;
      for (let round = 0; round < 10; round += 1) {
        const list = await api.searchDataSources(cursor);
        for (const item of list.results) {
          if (!isRecord(item) || !isNotionId(item.id) || pageArchived(item)) continue;
          const title = plainTitle(item.title) || "（名前のないデータベース）";
          sources.push({ id: item.id, title, looksLikeKotobako: looksLikeKotobako(title, summariseProperties(item.properties)) });
        }
        if (!list.hasMore || list.nextCursor === null) break;
        cursor = list.nextCursor;
      }
      sources.sort((a, b) => Number(b.looksLikeKotobako) - Number(a.looksLikeKotobako) || a.title.localeCompare(b.title, "ja"));
      return { kind: "sources", sources };
    } catch (error: unknown) {
      return fromClientError(error);
    }
  };

  const preview = async (event: { readonly sender: object }, sourceId: unknown, mappingPayload?: unknown): Promise<NotionPreviewResult> => {
    if (!trusted(event)) return notionFailure("untrusted-sender");
    if (!isNotionId(sourceId)) return notionFailure("invalid-request");
    const api = await client();
    if (api === null) return notionFailure("no-token");
    try {
      const source = await readSource(api, sourceId);
      const state = await readImportState(stateFile);
      const remembered = state.sources[sourceId]?.mapping;
      const mapping = mappingPayload === undefined || mappingPayload === null
        ? (remembered === undefined ? null : parseMapping(remembered, source.properties)) ?? guessMapping(source.properties)
        : parseMapping(mappingPayload, source.properties);
      if (mapping === null) return notionFailure("invalid-request");
      const imported = state.sources[sourceId]?.imported ?? {};
      const list = await api.queryDataSource(sourceId);
      const rows: NotionPreviewRow[] = [];
      for (const page of list.results) {
        if (rows.length >= PREVIEW_ROWS) break;
        if (pageArchived(page)) continue;
        const item = pageToItem(page, mapping, mapping.quote.kind === "page-body" ? await bodyFor(api, page) : undefined);
        if (item === null) continue;
        rows.push({
          quote: item.quote,
          ...(item.title === undefined ? {} : { title: item.title }),
          ...(item.authors === undefined ? {} : { authors: item.authors }),
          ...(item.memo === undefined ? {} : { memo: item.memo }),
          ...(item.location === undefined ? {} : { location: item.location }),
          alreadyImported: imported[item.pageId] !== undefined
        });
      }
      return { kind: "preview", preview: { sourceId, sourceTitle: source.title, properties: source.properties, mapping, rows } };
    } catch (error: unknown) {
      return fromClientError(error);
    }
  };

  const runImport = async (event: { readonly sender: object }, sourceId: unknown, mappingPayload: unknown): Promise<NotionImportResult> => {
    if (!trusted(event)) return notionFailure("untrusted-sender");
    if (!isNotionId(sourceId)) return notionFailure("invalid-request");
    if (busy) return notionFailure("shelf-busy");
    busy = true;
    try {
      const api = await client();
      if (api === null) return notionFailure("no-token");
      let mapping: NotionColumnMapping | null;
      try {
        mapping = parseMapping(mappingPayload, (await readSource(api, sourceId)).properties);
      } catch (error: unknown) {
        return fromClientError(error);
      }
      if (mapping === null) return notionFailure("invalid-request");
      let target: ShelfCaptureTarget;
      try {
        target = await options.resolveTarget();
      } catch (error: unknown) {
        return notionFailure(error instanceof ShelfCaptureTargetError ? error.code : "shelf-unavailable");
      }
      const state = await readImportState(stateFile);
      const entry = state.sources[sourceId] ?? { imported: {} };
      entry.mapping = mapping;
      state.sources[sourceId] = entry;
      const report = { added: 0, alreadyImported: 0, changedSinceImport: 0, skippedEmpty: 0, failed: 0, incomplete: false };
      let cursor: string | undefined;
      let seen = 0;
      let dirty = 0;
      try {
        for (;;) {
          const list = await api.queryDataSource(sourceId, cursor);
          for (const page of list.results) {
            if (pageArchived(page)) continue;
            const item = pageToItem(page, mapping, mapping.quote.kind === "page-body" ? await bodyFor(api, page) : undefined);
            if (item === null) { report.skippedEmpty += 1; continue; }
            const digest = itemDigest(item);
            const previous = entry.imported[item.pageId];
            if (previous !== undefined) {
              if (previous === digest) report.alreadyImported += 1; else report.changedSinceImport += 1;
              continue;
            }
            seen += 1;
            const comment = itemComment(item);
            try {
              const receipt = await options.writeQuote({
                ...target,
                requestId: notionRequestId(item.pageId, digest),
                quote: item.quote,
                url: item.url,
                getDate: createdGetDate(page, options.now?.() ?? new Date()),
                ...(item.title === undefined ? {} : { title: item.title }),
                ...(item.authors === undefined ? {} : { authors: item.authors }),
                ...(comment === undefined ? {} : { comment }),
                processLabel: NOTION_IMPORT_PROCESS_LABEL,
                commentField: "privateMemo"
              });
              if (receipt === null || typeof receipt !== "object" || (receipt.state !== "committed" && receipt.state !== "already-committed")) {
                report.failed += 1;
                continue;
              }
              entry.imported[item.pageId] = digest;
              report.added += 1;
              dirty += 1;
              if (dirty >= 10) { await writeImportState(stateFile, state); dirty = 0; }
            } catch (error: unknown) {
              const code = isRecord(error) && typeof error.code === "string" ? error.code : "";
              if (code === "shelf-write-busy") { await writeImportState(stateFile, state); return notionFailure("shelf-busy"); }
              if (code.startsWith("native-mutex-") || code.startsWith("shelf-write-identity-") || code === "shelf-write-layout-invalid" || code === "shelf-write-shelf-unavailable") {
                await writeImportState(stateFile, state);
                return notionFailure("shelf-unavailable");
              }
              report.failed += 1;
            }
          }
          if (list.incomplete || seen >= NOTION_IMPORT_MAX_ROWS) { report.incomplete = list.hasMore || list.incomplete; break; }
          if (!list.hasMore || list.nextCursor === null) break;
          cursor = list.nextCursor;
        }
      } catch (error: unknown) {
        await writeImportState(stateFile, state);
        return fromClientError(error);
      }
      await writeImportState(stateFile, state);
      if (report.added > 0) { try { options.onAdded?.(); } catch { /* refresh hint only */ } }
      return { kind: "imported", report };
    } finally {
      busy = false;
    }
  };

  return { status, setToken, clearToken, listSources, preview, runImport };
}

export function registerNotionLinkMain(options: NotionLinkMainOptions & { readonly ipcMain: NotionIpcMainLike }): void {
  const handlers = createNotionLinkHandlers(options);
  const table: ReadonlyArray<readonly [string, (event: { readonly sender: object }, ...args: unknown[]) => Promise<unknown>]> = [
    [NOTION_STATUS_CHANNEL, (event) => handlers.status(event)],
    [NOTION_SET_TOKEN_CHANNEL, (event, token) => handlers.setToken(event, token)],
    [NOTION_CLEAR_TOKEN_CHANNEL, (event) => handlers.clearToken(event)],
    [NOTION_LIST_SOURCES_CHANNEL, (event) => handlers.listSources(event)],
    [NOTION_PREVIEW_CHANNEL, (event, sourceId, mapping) => handlers.preview(event, sourceId, mapping)],
    [NOTION_IMPORT_CHANNEL, (event, sourceId, mapping) => handlers.runImport(event, sourceId, mapping)]
  ];
  for (const [channel, handler] of table) {
    options.ipcMain.removeHandler(channel);
    options.ipcMain.handle(channel, handler);
  }
}
