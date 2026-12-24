/**
 * Staging a MOD package for installation (0.2.17): copy a chosen folder or unpack a chosen ZIP into a fresh
 * staging directory, refusing anything that could write outside it. Pure Node; no Electron.
 */
import { lstat, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import * as path from "node:path";
import { Unzip, UnzipInflate, UnzipPassThrough } from "fflate";
import { MAX_MOD_MANIFEST_BYTES, MOD_MANIFEST_NAME, parseModManifest, resolveModEntryPath, type ModManifest } from "../../../mod-host";

export const MAX_PACKAGE_FILES = 2_000;
export const MAX_PACKAGE_BYTES = 64 * 1024 * 1024;
const MAX_DEPTH = 16;
const WINDOWS_RESERVED_NAME = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/iu;
const CONTROL_OR_INVALID_NAME = /[\u0000-\u001f\u007f<>|?*"]/u;

export type StagedPackage =
  | { readonly kind: "staged"; readonly manifest: ModManifest; readonly fileCount: number; readonly byteCount: number }
  | { readonly kind: "invalid"; readonly message: string };

class PackageError extends Error {}

/** A relative POSIX path inside a package: no absolute path, drive, backslash, control chars, reserved Windows device names, empty, "." or ".." part. */
export function safePackagePath(value: string): readonly string[] | null {
  if (value.length === 0 || value.length > 400 || value.includes("\\") || value.includes(":") || /[\u0000-\u001f\u007f]/u.test(value)) return null;
  if (value.startsWith("/")) return null;
  const parts = value.split("/").filter((part, index, all) => !(part === "" && index === all.length - 1));
  if (parts.length === 0 || parts.length > MAX_DEPTH) return null;
  if (parts.some((part) => part.length === 0 || part === "." || part === ".." || CONTROL_OR_INVALID_NAME.test(part) || WINDOWS_RESERVED_NAME.test(part) || /[. ]$/u.test(part))) return null;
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
  const manifestPath = path.join(stagingDirectory, MOD_MANIFEST_NAME);
  let raw: string;
  try {
    const manifestStats = await lstat(manifestPath);
    if (!manifestStats.isFile()) throw new PackageError(`${MOD_MANIFEST_NAME} が通常のファイルではありません。`);
    if (manifestStats.size > MAX_MOD_MANIFEST_BYTES) throw new PackageError(`${MOD_MANIFEST_NAME} が大きすぎます。`);
    raw = await readFile(manifestPath, "utf8");
  } catch (error) {
    if (error instanceof PackageError) throw error;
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

function hasZipEndOfCentralDirectory(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 22) return false;
  const minOffset = Math.max(0, bytes.byteLength - 65_557);
  for (let index = bytes.byteLength - 22; index >= minOffset; index -= 1) {
    if (bytes[index] === 0x50 && bytes[index + 1] === 0x4b && bytes[index + 2] === 0x05 && bytes[index + 3] === 0x06) {
      return true;
    }
  }
  return false;
}

const UNZIP_CHUNK_BYTES = 16 * 1024;

function unzipBounded(zipBytes: Uint8Array): Record<string, Uint8Array> {
  if (!hasZipEndOfCentralDirectory(zipBytes)) {
    throw new PackageError("ZIP を開けませんでした。壊れているか、対応していない形式です。");
  }
  const entries: Record<string, Uint8Array> = Object.create(null) as Record<string, Uint8Array>;
  let total = 0;
  let declaredTotal = 0;
  let count = 0;
  const state: { failure: Error | null } = { failure: null };
  const unzipper = new Unzip((file) => {
    if (state.failure !== null) return;
    if (file.name.endsWith("/") || file.name.startsWith("__MACOSX/")) return;
    count += 1;
    if (count > MAX_PACKAGE_FILES * 2) {
      state.failure = new PackageError(`ファイルが多すぎます（${MAX_PACKAGE_FILES} 個まで）。`);
      file.terminate();
      throw state.failure;
    }
    if (file.originalSize !== undefined) {
      if (
        !Number.isSafeInteger(file.originalSize)
        || file.originalSize < 0
        || file.originalSize > MAX_PACKAGE_BYTES
        || Math.max(declaredTotal, total) + file.originalSize > MAX_PACKAGE_BYTES
      ) {
        state.failure = new PackageError("展開すると大きすぎます（64 MB まで）。");
        file.terminate();
        throw state.failure;
      }
      declaredTotal += file.originalSize;
    }
    const chunks: Uint8Array[] = [];
    let fileBytes = 0;
    file.ondata = (err, data, final) => {
      if (state.failure !== null) return;
      if (err !== null) {
        state.failure = new PackageError("ZIP を開けませんでした。壊れているか、対応していない形式です。");
        throw state.failure;
      }
      total += data.byteLength;
      fileBytes += data.byteLength;
      if (total > MAX_PACKAGE_BYTES) {
        chunks.length = 0;
        state.failure = new PackageError("展開すると大きすぎます（64 MB まで）。");
        file.terminate();
        throw state.failure;
      }
      chunks.push(data);
      if (final) {
        const merged = new Uint8Array(fileBytes);
        let offset = 0;
        for (const chunk of chunks) {
          merged.set(chunk, offset);
          offset += chunk.byteLength;
        }
        entries[file.name] = merged;
      }
    };
    try {
      file.start();
    } catch (error) {
      if (error instanceof PackageError) throw error;
      state.failure = new PackageError("ZIP を開けませんでした。壊れているか、対応していない形式です。");
      throw state.failure;
    }
  });
  unzipper.register(UnzipPassThrough);
  unzipper.register(UnzipInflate);
  try {
    for (let offset = 0; offset < zipBytes.byteLength; offset += UNZIP_CHUNK_BYTES) {
      const end = Math.min(offset + UNZIP_CHUNK_BYTES, zipBytes.byteLength);
      unzipper.push(zipBytes.subarray(offset, end), end === zipBytes.byteLength);
      if (state.failure !== null) throw state.failure;
    }
  } catch (error) {
    if (error instanceof PackageError) throw error;
    throw new PackageError("ZIP を開けませんでした。壊れているか、対応していない形式です。");
  }
  if (state.failure !== null) throw state.failure;
  return entries;
}

/**
 * Unpack a MOD ZIP into `stagingDirectory`. The manifest may sit at the root or inside one top folder
 * (as when a folder is zipped). Every entry path and actual decompressed byte count is checked.
 */
export async function stageZip(zipPath: string, stagingDirectory: string): Promise<StagedPackage> {
  try {
    const stats = await lstat(zipPath);
    if (!stats.isFile()) return { kind: "invalid", message: "ZIP ファイルを選んでください。" };
    if (stats.size > MAX_PACKAGE_BYTES) return { kind: "invalid", message: "ZIP が大きすぎます（64 MB まで）。" };
    const entries = unzipBounded(new Uint8Array(await readFile(zipPath)));
    const files: Array<{ readonly parts: readonly string[]; readonly data: Uint8Array }> = [];
    for (const [name, data] of Object.entries(entries)) {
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
      if (parts.length === 0) throw new PackageError("ZIP に使えないパスがあります。");
      const target = path.join(stagingDirectory, ...parts);
      const relative = path.relative(stagingDirectory, target);
      if (relative.length === 0 || relative.startsWith("..") || path.isAbsolute(relative)) throw new PackageError("ZIP に MOD の外を指すパスがあります。");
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
