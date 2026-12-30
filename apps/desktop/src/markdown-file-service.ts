import { randomUUID } from "node:crypto";
import { lstat, readFile, realpath } from "node:fs/promises";
import * as path from "node:path";
import { writeFileAtomic } from "./atomic-file";
import {
  MAX_MARKDOWN_BYTES,
  type MarkdownConflict,
  type MarkdownFailure,
  type OpenMarkdownResult,
  type SaveMarkdownRequest,
  type SaveMarkdownResult
} from "./markdown-ipc";

interface MarkdownSession {
  readonly sessionId: string;
  readonly owner: object;
  readonly filePath: string;
  /** Normalized identity of the file (see `sessionKeyForPath`). */
  readonly key: string;
  readonly displayName: string;
  /** Main-process-only Project association used to authorize Project assets during export. */
  projectId?: string;
  savedText: string;
  /** When `savedText` was written: the file's own time when it was opened, then the time of each save. */
  savedAt: number;
}

/**
 * Told what a save is about to replace, before the file is written (document history, #64). It cannot stop a save.
 * Paths are the normalized real paths sessions are keyed by.
 */
export interface MarkdownSaveObserver {
  beforeSave(documentPath: string, previousText: string, previousSavedAt: number, nextText: string): Promise<void>;
  saved(documentPath: string, text: string, savedAt: number): void;
  /** The file no longer holds what the app last read or saved. */
  replacedOutside(documentPath: string, text: string, savedAt: number): Promise<void>;
}

/** Main-process-only identity and path for an owner-bound Markdown session. */
export interface MarkdownSessionInfo {
  readonly sessionId: string;
  readonly displayName: string;
  readonly filePath: string;
  /** Opaque owner-bound Project ID; never returned through renderer IPC. */
  readonly projectId?: string;
}

interface ReadMarkdownSuccess {
  readonly kind: "read";
  readonly text: string;
  readonly modifiedAt: number;
}

type ReadMarkdownResult = ReadMarkdownSuccess | MarkdownFailure;

const INVALID_EXTENSION: MarkdownFailure = {
  kind: "error",
  code: "invalid-extension",
  message: "Choose a Markdown file ending in .md or .markdown."
};

const NOT_REGULAR_FILE: MarkdownFailure = {
  kind: "error",
  code: "not-regular-file",
  message: "The selected Markdown path is not a regular file."
};

const FILE_TOO_LARGE: MarkdownFailure = {
  kind: "error",
  code: "file-too-large",
  message: `The Markdown file must be no larger than ${MAX_MARKDOWN_BYTES.toLocaleString()} bytes.`
};

const MISSING_FILE: MarkdownFailure = {
  kind: "error",
  code: "missing-file",
  message: "The Markdown file is no longer available. Choose it again."
};

const FILE_UNREADABLE: MarkdownFailure = {
  kind: "error",
  code: "file-unreadable",
  message: "The Markdown file could not be read. Check its permissions and try again."
};

const SESSION_NOT_OWNED: MarkdownFailure = {
  kind: "error",
  code: "session-not-owned",
  message: "That Markdown document is not open in this window. Open it again before saving."
};

const CONTENT_TOO_LARGE: MarkdownFailure = {
  kind: "error",
  code: "content-too-large",
  message: `The Markdown content must be no larger than ${MAX_MARKDOWN_BYTES.toLocaleString()} UTF-8 bytes.`
};

const SAVE_FAILED: MarkdownFailure = {
  kind: "error",
  code: "save-failed",
  message: "The Markdown file could not be saved. Check its permissions and try again."
};

const EXTERNAL_CHANGE: MarkdownConflict = {
  kind: "conflict",
  code: "external-change",
  message: "The Markdown file changed outside MAGINALIA. Reload it before saving."
};

function errorCode(error: unknown): string | undefined {
  if (error === null || typeof error !== "object" || !("code" in error)) return undefined;
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" ? code : undefined;
}

function isMarkdownPath(filePath: string): boolean {
  const extension = path.extname(filePath).toLocaleLowerCase();
  return extension === ".md" || extension === ".markdown";
}

async function readMarkdown(filePath: string): Promise<ReadMarkdownResult> {
  let fileStats: Awaited<ReturnType<typeof lstat>>;
  try {
    fileStats = await lstat(filePath);
  } catch (error: unknown) {
    return errorCode(error) === "ENOENT" ? MISSING_FILE : FILE_UNREADABLE;
  }

  if (!fileStats.isFile()) return NOT_REGULAR_FILE;
  if (fileStats.size > MAX_MARKDOWN_BYTES) return FILE_TOO_LARGE;

  let bytes: Buffer;
  try {
    bytes = await readFile(filePath);
  } catch (error: unknown) {
    return errorCode(error) === "ENOENT" ? MISSING_FILE : FILE_UNREADABLE;
  }

  if (bytes.byteLength > MAX_MARKDOWN_BYTES) return FILE_TOO_LARGE;
  return { kind: "read", text: bytes.toString("utf8"), modifiedAt: fileStats.mtimeMs };
}

/**
 * One file may be reached through different spellings: a different letter case
 * or an 8.3 short name on Windows, NFD vs NFC on macOS. Sessions are keyed by
 * the real path, case-folded where the file system is case-insensitive, so the
 * same file never gets two sessions with separate save baselines.
 */
export async function sessionKeyForPath(filePath: string): Promise<string> {
  let resolved: string;
  try {
    resolved = await realpath(filePath);
  } catch {
    resolved = path.resolve(filePath);
  }
  const normalized = resolved.normalize("NFC");
  return process.platform === "win32" || process.platform === "darwin" ? normalized.toLowerCase() : normalized;
}

function isSameOrInside(key: string, targetKey: string): boolean {
  return key === targetKey || key.startsWith(targetKey.endsWith(path.sep) ? targetKey : `${targetKey}${path.sep}`);
}

/** Sessions taken out of service while their file is moved or deleted; see `detachSessionsUnder`. */
export interface DetachedMarkdownSessions {
  readonly owner: object;
  readonly sessions: readonly MarkdownSession[];
}

export class MarkdownFileService {
  private readonly sessions = new Map<string, MarkdownSession>();
  private owners = new Map<object, Map<string, MarkdownSession>>();
  private readonly saveQueues = new Map<string, Promise<unknown>>();

  public constructor(private readonly observer?: MarkdownSaveObserver) {}

  public async openForOwner(owner: object, filePath: string, projectId?: string): Promise<OpenMarkdownResult> {
    if (!isMarkdownPath(filePath)) return INVALID_EXTENSION;

    let readResult = await readMarkdown(filePath);
    if (readResult.kind !== "read") return readResult;

    let ownerSessions = this.owners.get(owner);
    if (ownerSessions === undefined) {
      ownerSessions = new Map<string, MarkdownSession>();
      this.owners.set(owner, ownerSessions);
    }
    // Opening the same path again is activation, not replacement. Keeping a
    // stable host session lets the renderer switch tabs without losing its
    // DocumentSession's unsaved text or creating duplicate save baselines.
    const key = await sessionKeyForPath(filePath);
    const existing = ownerSessions.get(key);
    const pendingSave = existing === undefined ? undefined : this.saveQueues.get(existing.sessionId);
    if (pendingSave !== undefined) {
      // Compare against the baseline only after this session's own save settled.
      await pendingSave.catch(() => undefined);
      readResult = await readMarkdown(filePath);
      if (readResult.kind !== "read") return readResult;
    }
    // If the file on disk no longer matches the session's save baseline (it was
    // edited outside MAGINALIA, or replaced), the old session would return stale
    // text and could never save again. Open a fresh session from the disk text
    // instead. The old session is left as it is, so a tab that still has it
    // keeps reporting the external change and never overwrites the new text.
    if (existing !== undefined && existing.savedText === readResult.text) {
      // A generic file open may precede a Project navigation. Upgrade that
      // main-process session with the Project ID supplied only after
      // ProjectService has resolved the file through the owner's workspace.
      // Never replace an existing association with another Project ID.
      if (existing.projectId === undefined && projectId !== undefined) existing.projectId = projectId;
      return {
        kind: "opened",
        sessionId: existing.sessionId,
        displayName: existing.displayName,
        text: existing.savedText
      };
    }

    if (existing !== undefined) await this.observer?.replacedOutside(key, existing.savedText, existing.savedAt);

    const session: MarkdownSession = {
      sessionId: randomUUID(),
      owner,
      filePath,
      key,
      displayName: path.basename(filePath),
      ...(projectId === undefined ? {} : { projectId }),
      savedText: readResult.text,
      savedAt: readResult.modifiedAt
    };
    ownerSessions.set(key, session);
    this.sessions.set(session.sessionId, session);

    return {
      kind: "opened",
      sessionId: session.sessionId,
      displayName: session.displayName,
      text: readResult.text
    };
  }

  /** Opened documents whose file no longer matches what was last read or saved (or was removed). */
  public async changedOnDiskForOwner(owner: object, underRoot?: string): Promise<readonly string[]> {
    const changed: string[] = [];
    const normalizedRoot = underRoot === undefined
      ? undefined
      : (process.platform === "win32" ? path.resolve(underRoot).toLowerCase() : path.resolve(underRoot));
    for (const session of this.owners.get(owner)?.values() ?? []) {
      if (normalizedRoot !== undefined) {
        const candidate = process.platform === "win32" ? path.resolve(session.filePath).toLowerCase() : path.resolve(session.filePath);
        const rel = path.relative(normalizedRoot, candidate);
        if (rel === "" || rel === ".." || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) continue;
      }
      const current = await readMarkdown(session.filePath);
      if (
        (current.kind === "read" && current.text !== session.savedText)
        || (current.kind === "error" && current.code === "missing-file")
      ) {
        changed.push(session.sessionId);
      }
    }
    return changed;
  }

  /** Read the file of an opened document without moving its save baseline. */
  public async peekForOwner(owner: object, sessionId: string): Promise<string | null> {
    const session = this.sessions.get(sessionId);
    if (!session || session.owner !== owner) return null;
    const current = await readMarkdown(session.filePath);
    return current.kind === "read" ? current.text : null;
  }

  /**
   * Move the save baseline to `text`, which the editor now shows. Serialized
   * with saves and refused when the file holds something else, so a later save
   * never overwrites unseen text.
   */
  public acceptForOwner(owner: object, sessionId: string, text: string): Promise<boolean> {
    const session = this.sessions.get(sessionId);
    if (!session || session.owner !== owner) return Promise.resolve(false);
    const previous = this.saveQueues.get(session.sessionId);
    const operation = (previous ? previous.catch(() => undefined) : Promise.resolve(undefined))
      .then(async () => {
        const live = this.sessions.get(sessionId);
        if (!live || live.owner !== owner) return false;
        const current = await readMarkdown(live.filePath);
        if (current.kind !== "read" || current.text !== text) return false;
        live.savedText = text;
        return true;
      });
    const tracked = operation.finally(() => {
      if (this.saveQueues.get(session.sessionId) === tracked) this.saveQueues.delete(session.sessionId);
    });
    this.saveQueues.set(session.sessionId, tracked);
    return tracked;
  }

  /** Main-process only: where an opened document lives. */
  public pathForOwner(owner: object, sessionId: string): string | null {
    const session = this.sessions.get(sessionId);
    return session && session.owner === owner ? session.filePath : null;
  }

  public saveForOwner(owner: object, request: SaveMarkdownRequest): Promise<SaveMarkdownResult> {
    const session = this.sessions.get(request.sessionId);
    if (!session || session.owner !== owner) return Promise.resolve(SESSION_NOT_OWNED);

    const previous = this.saveQueues.get(session.sessionId);
    const operation = (previous ? previous.catch(() => undefined) : Promise.resolve(undefined))
      .then(() => this.performSave(session, request));
    const tracked = operation.finally(() => {
      if (this.saveQueues.get(session.sessionId) === tracked) this.saveQueues.delete(session.sessionId);
    });
    this.saveQueues.set(session.sessionId, tracked);
    return tracked;
  }

  /**
   * Resolve an opaque renderer session to its main-process-owned file path.
   * This method is intentionally not exposed through preload; it exists only
   * for other main-process services such as resolved Markdown export.
   */
  public getSessionInfoForOwner(owner: object, sessionId: string): MarkdownSessionInfo | null {
    const session = this.sessions.get(sessionId);
    if (session === undefined || session.owner !== owner) return null;
    return Object.freeze({
      sessionId: session.sessionId,
      displayName: session.displayName,
      filePath: session.filePath,
      ...(session.projectId === undefined ? {} : { projectId: session.projectId })
    });
  }

  /** What the document's file holds as far as the app knows, for keeping it before a restore. */
  public getSavedStateForOwner(owner: object, sessionId: string): { readonly documentPath: string; readonly text: string; readonly savedAt: number } | null {
    const session = this.sessions.get(sessionId);
    if (session === undefined || session.owner !== owner) return null;
    return Object.freeze({ documentPath: session.key, text: session.savedText, savedAt: session.savedAt });
  }

  /**
   * Take every session of `owner` whose file is `targetPath` or lies inside it
   * out of service before the file is moved or deleted. Saves already running
   * for those sessions finish first; later saves fail with "not open", so an
   * autosave can never recreate a deleted file or write to a moved one, and a
   * new file at the old path opens with its own content.
   * Call `reattachSessions` if the move or delete then fails.
   */
  public async detachSessionsUnder(owner: object, targetPath: string): Promise<DetachedMarkdownSessions> {
    const targetKey = await sessionKeyForPath(targetPath);
    const ownerSessions = this.owners.get(owner);
    const detached: MarkdownSession[] = [];
    for (const session of this.sessions.values()) {
      if (session.owner !== owner || !isSameOrInside(session.key, targetKey)) continue;
      detached.push(session);
      this.sessions.delete(session.sessionId);
      if (ownerSessions?.get(session.key) === session) ownerSessions.delete(session.key);
    }
    await Promise.all(detached.map((session) => this.saveQueues.get(session.sessionId)?.catch(() => undefined)));
    return { owner, sessions: detached };
  }

  /** Undo `detachSessionsUnder` after the move or delete failed and the files are where they were. */
  public reattachSessions(detached: DetachedMarkdownSessions): void {
    let ownerSessions = this.owners.get(detached.owner);
    if (ownerSessions === undefined) {
      ownerSessions = new Map<string, MarkdownSession>();
      this.owners.set(detached.owner, ownerSessions);
    }
    for (const session of detached.sessions) {
      this.sessions.set(session.sessionId, session);
      if (!ownerSessions.has(session.key)) ownerSessions.set(session.key, session);
    }
  }

  public dispose(): void {
    this.sessions.clear();
    this.owners = new Map<object, Map<string, MarkdownSession>>();
    this.saveQueues.clear();
  }

  private async performSave(session: MarkdownSession, request: SaveMarkdownRequest): Promise<SaveMarkdownResult> {
    if (Buffer.byteLength(request.text, "utf8") > MAX_MARKDOWN_BYTES) return CONTENT_TOO_LARGE;

    await this.observer?.beforeSave(session.key, session.savedText, session.savedAt, request.text);
    const current = await readMarkdown(session.filePath);
    if (current.kind === "error") {
      return current;
    }
    if (current.text !== session.savedText) {
      await this.observer?.replacedOutside(session.key, session.savedText, session.savedAt);
      return EXTERNAL_CHANGE;
    }

    try {
      // Temporary file + fsync + rename: a crash, power loss or full disk during
      // the save leaves the previous manuscript intact instead of a truncated one.
      await writeFileAtomic(session.filePath, Buffer.from(request.text, "utf8"));
    } catch (_error: unknown) {
      return SAVE_FAILED;
    }

    session.savedText = request.text;
    session.savedAt = Date.now();
    this.observer?.saved(session.key, session.savedText, session.savedAt);
    return {
      kind: "saved",
      sessionId: session.sessionId,
      displayName: session.displayName,
      text: request.text
    };
  }
}
