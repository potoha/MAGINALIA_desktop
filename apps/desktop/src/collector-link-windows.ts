/**
 * Windows side effects for the Collector link (Collector shrink K1). Read-only registry access through
 * the system `reg.exe` (no native addon), and browser start through ShellExecute (`cmd /c start`), which
 * resolves `chrome.exe` / `msedge.exe` / `vivaldi.exe` through "App Paths" the same way the Run box does.
 */
import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { lstat, open, readFile, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { parseRegExportDefault } from "./collector-link.js";

function systemTool(name: string): string {
  const root = process.env.SystemRoot ?? process.env.windir ?? "C:\\Windows";
  return path.win32.join(root, "System32", name);
}

function run(file: string, args: readonly string[]): Promise<number> {
  return new Promise((resolve) => {
    execFile(file, args, { windowsHide: true, timeout: 10_000 }, (error) => {
      if (error === null) return resolve(0);
      const code = (error as { code?: unknown }).code;
      resolve(typeof code === "number" ? code : -1);
    });
  });
}

/** `reg export` writes UTF-16LE with a BOM; exit code 1 means the key does not exist (or cannot be read). */
export async function readRegistryDefault(key: string): Promise<string | null | undefined> {
  const file = path.join(tmpdir(), `maginalia-reg-${process.pid}-${randomUUID()}.reg`);
  try {
    const exit = await run(systemTool("reg.exe"), ["export", key, file, "/y"]);
    if (exit === 1) {
      // Tell "missing" from "cannot read": `reg query` also exits 1 for a missing key.
      const query = await run(systemTool("reg.exe"), ["query", key]);
      return query === 1 ? null : undefined;
    }
    if (exit !== 0) return undefined;
    const bytes = await readFile(file);
    const text = bytes[0] === 0xff && bytes[1] === 0xfe ? bytes.subarray(2).toString("utf16le") : bytes.toString("utf8");
    return parseRegExportDefault(text, key);
  } catch {
    return undefined;
  } finally {
    await unlink(file).catch(() => {});
  }
}

export async function browserRegistered(executable: string): Promise<boolean> {
  for (const hive of ["HKEY_CURRENT_USER", "HKEY_LOCAL_MACHINE"]) {
    if (await run(systemTool("reg.exe"), ["query", `${hive}\\Software\\Microsoft\\Windows\\CurrentVersion\\App Paths\\${executable}`]) === 0) return true;
  }
  return false;
}

export function launchBrowser(executable: string, url: string): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      // Verbatim: the command line is exactly `cmd.exe /d /c start "" chrome.exe chrome://extensions/` (fixed tokens only).
      const child = spawn(systemTool("cmd.exe"), ["/d", "/c", "start", "\"\"", executable, url], { windowsHide: true, detached: true, stdio: "ignore", windowsVerbatimArguments: true });
      child.once("error", () => resolve(false));
      child.once("spawn", () => {
        child.unref();
        resolve(true);
      });
    } catch {
      resolve(false);
    }
  });
}

export async function readSmallFile(target: string, maxBytes: number): Promise<Uint8Array | null> {
  try {
    const info = await lstat(target);
    if (!info.isFile() || info.isSymbolicLink() || info.size > maxBytes) return null;
    const handle = await open(target, "r");
    try {
      const buffer = Buffer.alloc(maxBytes + 1);
      let offset = 0;
      while (offset < buffer.length) {
        const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, offset);
        if (bytesRead === 0) break;
        offset += bytesRead;
      }
      return offset > maxBytes ? null : buffer.subarray(0, offset);
    } finally {
      await handle.close();
    }
  } catch {
    return null;
  }
}

export async function directoryExists(target: string): Promise<boolean> {
  try {
    return (await lstat(target)).isDirectory();
  } catch {
    return false;
  }
}
