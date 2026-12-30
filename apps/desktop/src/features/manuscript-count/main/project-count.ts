/**
 * Counts every Markdown file of a Project (PO 2026-12-18). Only main reads files; paths never leave it.
 * What a file's text comes to is kept in memory by path, mtime and size, so a recount after one save reads one file.
 * Quotations are looked up each time, all in one request holding only their markers. Synced blocks are not expanded:
 * the file they show is counted by itself.
 */
import { readFile, stat } from "node:fs/promises";
import { MAX_MARKDOWN_BYTES } from "../../../markdown-ipc";
import { parseProjectMetadata, type ProjectDocumentType } from "../../../project-metadata";
import { MAX_REFERENCE_RESOLUTION_TEXT_CHARS } from "../../../reference-ipc";
import type { ReviewerResolutionResult } from "../../../reviewer-resolution";
import { addQuotes, countManuscriptText, type ManuscriptTextCount } from "../shared/count";
import { COUNT_PROJECT_MANUSCRIPTS_CHANNEL, type CountProjectManuscriptsResult } from "../shared/ipc-contract";
import { markersOnly, shownQuotes } from "../shared/quote-text";

const OPAQUE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

export interface ProjectCountRecord { readonly manuscriptId: string; readonly displayName: string; readonly canonicalPath: string }
interface FileReader {
  stat(path: string): Promise<{ readonly mtimeMs: number; readonly size: number }>;
  readFile(path: string): Promise<string>;
}
interface CachedCount { readonly mtimeMs: number; readonly size: number; readonly documentType: ProjectDocumentType; readonly count: ManuscriptTextCount }

export interface ProjectCountDependencies {
  readonly listMarkdown: (owner: object, projectId: string) => Promise<readonly ProjectCountRecord[] | { readonly kind: string }>;
  readonly resolve: (owner: object, text: string) => Promise<ReviewerResolutionResult>;
  readonly files?: FileReader;
}

const DISK: FileReader = { stat: (path) => stat(path), readFile: (path) => readFile(path, "utf8") };

export function createProjectCounter(dependencies: ProjectCountDependencies): (owner: object, projectId: string) => Promise<CountProjectManuscriptsResult> {
  const files = dependencies.files ?? DISK;
  let cache = new Map<string, CachedCount>();

  async function read(record: ProjectCountRecord): Promise<CachedCount | "gone" | "too-large"> {
    try {
      const { mtimeMs, size } = await files.stat(record.canonicalPath);
      if (size > MAX_MARKDOWN_BYTES) return "too-large";
      const known = cache.get(record.canonicalPath);
      if (known !== undefined && known.mtimeMs === mtimeMs && known.size === size) return known;
      const text = await files.readFile(record.canonicalPath);
      return { mtimeMs, size, documentType: parseProjectMetadata(text, record.displayName).documentType, count: countManuscriptText(text) };
    } catch {
      return "gone";
    }
  }

  async function answers(owner: object, counts: readonly CachedCount[]): Promise<ReadonlyMap<string, string> | null> {
    const text = markersOnly(counts.flatMap((entry) => entry.count.quoteRefs.map((ref) => ref.marker)));
    if (text === "") return new Map();
    if (text.length > MAX_REFERENCE_RESOLUTION_TEXT_CHARS) return null;
    try {
      const { quoteTextFor } = await import("@maginalia/writing-core");
      return shownQuotes(await dependencies.resolve(owner, text), quoteTextFor);
    } catch {
      return null;
    }
  }

  return async (owner, projectId) => {
    const records = await dependencies.listMarkdown(owner, projectId);
    if ("kind" in records) return { kind: "error", message: "プロジェクトの文字数を数えられませんでした。" };
    const next = new Map<string, CachedCount>();
    const counted: { fileId: string; entry: CachedCount }[] = [];
    let partial = false;
    for (const record of records) {
      const entry = await read(record);
      if (entry === "too-large") partial = true;
      if (typeof entry === "string") continue;
      next.set(record.canonicalPath, entry);
      counted.push({ fileId: record.manuscriptId, entry });
    }
    cache = next;
    const shown = await answers(owner, counted.map(({ entry }) => entry));
    if (shown === null) partial = true;
    return {
      kind: "counted",
      partial,
      files: counted.map(({ fileId, entry }) => {
        const { body, quotes, notes, unresolvedQuotes } = addQuotes(entry.count, (marker) => shown?.get(marker) ?? null);
        return { fileId, documentType: entry.documentType, body, quotes, notes, unresolvedQuotes };
      })
    };
  };
}

export interface ManuscriptCountIpcMain {
  handle(channel: string, listener: (event: { readonly sender: object }, ...args: unknown[]) => unknown): void;
}

export function registerManuscriptCountMain(options: ProjectCountDependencies & {
  readonly ipcMain: ManuscriptCountIpcMain;
  /** Without it, every request is refused. */
  readonly isTrustedSender?: (sender: object) => boolean;
}): void {
  const count = createProjectCounter(options);
  options.ipcMain.handle(COUNT_PROJECT_MANUSCRIPTS_CHANNEL, async (event, request, ...rest): Promise<CountProjectManuscriptsResult> => {
    const projectId = request !== null && typeof request === "object" && Reflect.ownKeys(request).length === 1
      ? (request as { projectId?: unknown }).projectId : undefined;
    if (rest.length > 0 || typeof projectId !== "string" || !OPAQUE_ID.test(projectId) || options.isTrustedSender?.(event.sender) !== true) {
      return { kind: "error", message: "文字数の要求が正しくありません。" };
    }
    try {
      return await count(event.sender, projectId);
    } catch {
      return { kind: "error", message: "プロジェクトの文字数を数えられませんでした。" };
    }
  });
}
