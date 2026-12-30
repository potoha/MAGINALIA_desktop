/**
 * Staging a MOD package for installation (0.2.17): copy a chosen folder or unpack a chosen ZIP into a fresh
 * staging directory, refusing anything that could write outside it. Pure Node; no Electron.
 */
import { lstat, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import * as path from "node:path";
import { unzipSync } from "fflate";
import { MOD_MANIFEST_NAME, parseModManifest, resolveModEntryPath, type ModManifest } from "../../../mod-host";

export const MAX_PACKAGE_FILES = 2_000;
export const MAX_PACKAGE_BYTES = 64 * 1024 * 1024;
const MAX_DEPTH = 16;

export type StagedPackage =
  | { readonly kind: "staged"; readonly manifest: ModManifest; readonly fileCount: number; readonly byteCount: number }
  | { readonly kind: "invalid"; readonly message: string };

class PackageError extends Error {}

/** A relative POSIX path inside a package: no absolute path, drive, backslash, NUL, empty, "." or ".." part. */
export function safePackagePath(value: string): readonly string[] | null {
  if (value.length === 0 || value.length > 400 || value.includes("\\") || value.includes("\u0000") || value.includes(":")) return null;
  if (value.startsWith("/")) return null;
  const parts = value.split("/").filter((part, index, all) => !(part === "" && index === all.length - 1));
  if (parts.length === 0 || parts.length > MAX_DEPTH) return null;
  if (parts.some((part) => part.length === 0 || part === "." || part === ".." || /[<>|?*"]/u.test(part) || /[. ]$/u.test(part))) return null;
  return parts;
}

async function copyTree(source: string, target: string, budget: { files: number; bytes: number }, depth: number): Promise<void> {
  if (depth > MAX_DEPTH) throw new PackageError("フォルダの階層が深すぎます。");
  await mkdir(target, { recursive: true });
  const entries = await readdir(source, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name === ".git") continue; // a developer's working copy: history is not part of the MOD
    if (safePackagePath(entry.name) === null) throw new PackageError(`使えない名前のファイルがあります: ${entry.name}`);
    const from = path.join(source, entry.name);
    const to = path.join(target, entry.name);
    const stats = await lstat(from);
    if (stats.isSymbolicLink()) throw new PackageError(`リンク（ショートカット）は導入できません: ${entry.name}`);
    if (stats.isDirectory()) {
      await copyTree(from, to, budget, depth + 1);
    } else if (stats.isFile()) {
      budget.files += 1;
      budget.bytes += stats.size;
      if (budget.files > MAX_PACKAGE_FILES) throw new PackageError(`ファイルが多すぎます（${MAX_PACKAGE_FILES} 個まで）。`);
      if (budget.bytes > MAX_PACKAGE_BYTES) throw new PackageError("MOD が大きすぎます（64 MB まで）。");
      await writeFile(to, await readFile(from), { flag: "wx" });
    } else {
      throw new PackageError(`普通のファイルではないものがあります: ${entry.name}`);
    }
  }
}

async function readStagedManifest(stagingDirectory: string): Promise<ModManifest> {
  let raw: string;
  try {
    raw = await readFile(path.join(stagingDirectory, MOD_MANIFEST_NAME), "utf8");
  } catch {
    throw new PackageError(`${MOD_MANIFEST_NAME} が見つかりません。MOD のフォルダ（または ZIP）を選んでください。`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    throw new PackageError(`${MOD_MANIFEST_NAME} が JSON として読めません。`);
  }
  const result = parseModManifest(parsed);
  if (result.kind === "invalid") throw new PackageError(`${MOD_MANIFEST_NAME} が正しくありません: ${result.message}`);
  const entry = resolveModEntryPath(stagingDirectory, result.manifest);
  if (entry === undefined) throw new PackageError("main が MOD のフォルダの外を指しています。");
  try {
    const stats = await lstat(entry);
    if (!stats.isFile()) throw new Error("not a file");
  } catch {
    throw new PackageError(`main に書かれたファイル（${result.manifest.main}）がありません。`);
  }
  return result.manifest;
}

/** Copy a MOD folder into `stagingDirectory` (which must not exist yet) and validate its manifest. */
export async function stageFolder(sourceDirectory: string, stagingDirectory: string): Promise<StagedPackage> {
  try {
    const rootStats = await lstat(sourceDirectory);
    if (!rootStats.isDirectory()) return { kind: "invalid", message: "フォルダを選んでください。" };
    const budget = { files: 0, bytes: 0 };
    await copyTree(sourceDirectory, stagingDirectory, budget, 0);
    const manifest = await readStagedManifest(stagingDirectory);
    return { kind: "staged", manifest, fileCount: budget.files, byteCount: budget.bytes };
  } catch (error) {
    return { kind: "invalid", message: error instanceof PackageError ? error.message : "MOD のフォルダを読めませんでした。" };
  }
}

/**
 * Unpack a MOD ZIP into `stagingDirectory`. The manifest may sit at the root or inside one top folder
 * (as when a folder is zipped). Every entry path is checked before anything is written.
 */
export async function stageZip(zipPath: string, stagingDirectory: string): Promise<StagedPackage> {
  try {
    const stats = await lstat(zipPath);
    if (!stats.isFile()) return { kind: "invalid", message: "ZIP ファイルを選んでください。" };
    if (stats.size > MAX_PACKAGE_BYTES) return { kind: "invalid", message: "ZIP が大きすぎます（64 MB まで）。" };
    let entries: Record<string, Uint8Array>;
    let total = 0;
    let count = 0;
    try {
      entries = unzipSync(new Uint8Array(await readFile(zipPath)), {
        filter: (file) => {
          count += 1;
          total += file.originalSize;
          if (count > MAX_PACKAGE_FILES * 2) throw new PackageError(`ファイルが多すぎます（${MAX_PACKAGE_FILES} 個まで）。`);
          if (total > MAX_PACKAGE_BYTES) throw new PackageError("展開すると大きすぎます（64 MB まで）。");
          return true;
        }
      });
    } catch (error) {
      if (error instanceof PackageError) throw error;
      throw new PackageError("ZIP を開けませんでした。壊れているか、対応していない形式です。");
    }
    const files: Array<{ readonly parts: readonly string[]; readonly data: Uint8Array }> = [];
    for (const [name, data] of Object.entries(entries)) {
      if (name.endsWith("/")) continue; // directory entry
      if (name.startsWith("__MACOSX/")) continue;
      const parts = safePackagePath(name);
      if (parts === null) throw new PackageError(`ZIP に使えないパスがあります: ${name}`);
      files.push({ parts, data });
    }
    if (files.length === 0) throw new PackageError("ZIP の中身が空です。");
    if (files.length > MAX_PACKAGE_FILES) throw new PackageError(`ファイルが多すぎます（${MAX_PACKAGE_FILES} 個まで）。`);
    const atRoot = files.some((file) => file.parts.length === 1 && file.parts[0] === MOD_MANIFEST_NAME);
    let strip = 0;
    if (!atRoot) {
      const tops = new Set(files.map((file) => file.parts[0]));
      const top = [...tops][0];
      if (tops.size !== 1 || !files.some((file) => file.parts.length === 2 && file.parts[0] === top && file.parts[1] === MOD_MANIFEST_NAME)) {
        throw new PackageError(`ZIP の直下（または 1 つのフォルダの中）に ${MOD_MANIFEST_NAME} がありません。`);
      }
      strip = 1;
    }
    await mkdir(stagingDirectory, { recursive: false });
    let bytes = 0;
    for (const file of files) {
      const parts = file.parts.slice(strip);
      const target = path.join(stagingDirectory, ...parts);
      const relative = path.relative(stagingDirectory, target);
      if (relative.startsWith("..") || path.isAbsolute(relative)) throw new PackageError("ZIP に MOD の外を指すパスがあります。");
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, file.data, { flag: "wx" });
      bytes += file.data.byteLength;
    }
    const manifest = await readStagedManifest(stagingDirectory);
    return { kind: "staged", manifest, fileCount: files.length, byteCount: bytes };
  } catch (error) {
    return { kind: "invalid", message: error instanceof PackageError ? error.message : "ZIP を展開できませんでした。" };
  }
}
