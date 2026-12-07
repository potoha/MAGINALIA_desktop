import { randomUUID } from "node:crypto";
import { link, mkdir, open, rename, unlink } from "node:fs/promises";
import path from "node:path";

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
    await rename(temporary, filePath);
  } finally {
    await unlink(temporary).catch(() => undefined);
  }
}

/**
 * Creates `filePath` only if it does not exist. The content is written and
 * flushed to a sibling temporary file and then published with `link`, which
 * fails with EEXIST instead of replacing, so the target either does not exist
 * or is complete; an interruption never leaves a partial file. An existing
 * file is never modified; the caller is told instead.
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
      if (error !== null && typeof error === "object" && "code" in error && error.code === "EEXIST") return "exists";
      throw error;
    }
  } finally {
    await handle?.close().catch(() => undefined);
    await unlink(temporary).catch(() => undefined);
  }
}
