import { randomUUID } from "node:crypto";
import { link, mkdir, open, rename, unlink } from "node:fs/promises";
import path from "node:path";

const RENAME_RETRY_CODES = new Set(["EPERM", "EBUSY", "EACCES"]);
const RENAME_RETRY_DELAYS_MS = [20, 60, 150, 300];
const EXCLUSIVE_LINK_FALLBACK_CODES = new Set(["EPERM", "ENOTSUP", "ENOSYS", "EXDEV"]);

function errorCode(error: unknown): string | undefined {
  if (error === null || typeof error !== "object" || !("code" in error)) return undefined;
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" ? code : undefined;
}

async function renameWithRetry(from: string, to: string): Promise<void> {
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

/**
 * Replaces `filePath` with `text` atomically: the content is written and
 * flushed to a sibling temporary file, then renamed over the target, so a
 * reader (or a crash) sees either the old file or the new one, never a mix.
 */
export async function writeFileAtomic(filePath: string, text: string): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true });
  const temporary = `${filePath}.${randomUUID()}.tmp`;
  try {
    const handle = await open(temporary, "wx");
    try {
      await handle.writeFile(text, "utf8");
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
 * without hard links, falls back to an exclusive `wx` write with fsync.
 */
export async function writeFileExclusive(filePath: string, text: string): Promise<"created" | "exists"> {
  const directory = path.dirname(filePath);
  await mkdir(directory, { recursive: true });
  const temporary = path.join(directory, `.${path.basename(filePath)}.${randomUUID()}.tmp`);
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    handle = await open(temporary, "wx", 0o644);
    await handle.writeFile(text, "utf8");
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
        await handle.writeFile(text, "utf8");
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
