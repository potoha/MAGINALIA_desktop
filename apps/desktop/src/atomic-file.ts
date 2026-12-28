/**
 * The one way the main process saves a file (Markdown manuscripts, workspace
 * and Workdesk state, MOD storage and state, Shelf location, themes, export
 * presets, bibliography, first-run journal, exports). New code must use these
 * helpers instead of writing its own temporary-file-and-rename code (S1 of the
 * 2026-12-09 refactor plan). The settings-panel module keeps its own copy only
 * because its boundary test forbids imports from outside the module.
 */
import { randomUUID } from "node:crypto";
import { link, mkdir, open, rename, unlink } from "node:fs/promises";
import path from "node:path";

/**
 * `writeFileAtomic`: the bytes are
 * written and fsync'ed to a uniquely named sibling temporary file and then
 * renamed over the target. A crash, power loss or full disk therefore leaves
 * either the old file or the new one, never a truncated mix. The temporary
 * name is unique per call, so concurrent writers never share a temporary file.
 */

const RENAME_RETRY_CODES = new Set(["EPERM", "EBUSY", "EACCES"]);
const RENAME_RETRY_DELAYS_MS = [20, 60, 150, 300];

function errorCode(error: unknown): string | undefined {
  if (error === null || typeof error !== "object" || !("code" in error)) return undefined;
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" ? code : undefined;
}

/**
 * On Windows a virus scanner, the search indexer or a sync client can hold the
 * target open for a moment, which makes `rename` fail with EPERM/EBUSY/EACCES.
 * Those are retried a few times; the original file is never removed first.
 */
const EXCLUSIVE_LINK_FALLBACK_CODES = new Set(["EPERM", "ENOTSUP", "ENOSYS", "EXDEV"]);

export async function renameWithRetry(from: string, to: string): Promise<void> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      await rename(from, to);
      return;
    } catch (error: unknown) {
      const code = errorCode(error);
      if (code === undefined || !RENAME_RETRY_CODES.has(code) || attempt >= RENAME_RETRY_DELAYS_MS.length) throw error;
      await new Promise((resolve) => setTimeout(resolve, RENAME_RETRY_DELAYS_MS[attempt]));
    }
  }
}

/** Normalize a filesystem path key so Windows casing differences serialize together. */
export function fileQueueKey(filePath: string): string {
  const resolved = path.resolve(filePath);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

/**
 * Replaces `filePath` with `content` atomically: the content is written and
 * flushed to a sibling temporary file, then renamed over the target, so a
 * reader (or a crash) sees either the old file or the new one, never a mix.
 * A string is written as UTF-8.
 */
export async function writeFileAtomic(
  filePath: string,
  content: string | Uint8Array,
  options: { readonly createDirectory?: boolean } = {}
): Promise<void> {
  // A missing folder is created unless the caller (for example an export to a folder chosen in a
  // save dialog) wants a vanished folder to be reported instead.
  if (options.createDirectory !== false) await mkdir(path.dirname(filePath), { recursive: true });
  const temporary = path.join(path.dirname(filePath), `.${path.basename(filePath)}.${randomUUID()}.tmp`);
  try {
    const handle = await open(temporary, "wx");
    try {
      if (typeof content === "string") await handle.writeFile(content, "utf8");
      else await handle.writeFile(content);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await renameWithRetry(temporary, filePath);
  } finally {
    await unlink(temporary).catch(() => undefined);
  }
}

/**
 * Creates `filePath` only if it does not exist. The content is written and
 * flushed to a sibling temporary file and then published with `link`, which
 * fails with EEXIST instead of replacing, so the target either does not exist
 * or is complete; an interruption never leaves a partial file. On filesystems
 * without hard links (e.g. FAT32/exFAT/some SMB shares), falls back to an
 * exclusive `wx` write with fsync. An existing file is never modified.
 */
export async function writeFileExclusive(filePath: string, content: string | Uint8Array): Promise<"created" | "exists"> {
  const directory = path.dirname(filePath);
  await mkdir(directory, { recursive: true });
  const temporary = path.join(directory, `.${path.basename(filePath)}.${randomUUID()}.tmp`);
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    handle = await open(temporary, "wx", 0o644);
    if (typeof content === "string") await handle.writeFile(content, "utf8");
    else await handle.writeFile(content);
    await handle.sync();
    await handle.close();
    handle = undefined;
    try {
      await link(temporary, filePath);
      return "created";
    } catch (error: unknown) {
      const code = errorCode(error);
      if (code === "EEXIST") return "exists";
      if (code === undefined || !EXCLUSIVE_LINK_FALLBACK_CODES.has(code)) throw error;
      try {
        handle = await open(filePath, "wx", 0o644);
        if (typeof content === "string") await handle.writeFile(content, "utf8");
        else await handle.writeFile(content);
        await handle.sync();
        await handle.close();
        handle = undefined;
        return "created";
      } catch (fallbackError: unknown) {
        if (errorCode(fallbackError) === "EEXIST") return "exists";
        throw fallbackError;
      }
    }
  } finally {
    await handle?.close().catch(() => undefined);
    await unlink(temporary).catch(() => undefined);
  }
}

/**
 * Runs async tasks one at a time per key (for example per file or per MOD), so
 * read-modify-write sequences on the same file never interleave. A failed task
 * does not block the next one.
 */
export class KeyedSerialQueue {
  private readonly tails = new Map<string, Promise<unknown>>();

  public run<T>(key: string, task: () => Promise<T>): Promise<T> {
    const previous = this.tails.get(key) ?? Promise.resolve();
    const result = previous.catch(() => undefined).then(task);
    const tail = result.catch(() => undefined);
    this.tails.set(key, tail);
    void tail.then(() => {
      if (this.tails.get(key) === tail) this.tails.delete(key);
    });
    return result;
  }
}
