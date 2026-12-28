/**
 * NDLOCR-Lite as the knowledge importer's OCR engine (0.2.11, #49). The same checks as the Reviewer's adapter
 * (sidecars/reviewer/src/marginalia_reviewer/ocr.py): the configuration must be the one MAGINALIA Desktop wrote
 * (D: managed configuration), the manifest must match its SHA-256 and pinned source, and the executable must be
 * the manifest's file with the pinned SHA-256, inside the distribution folder. Only then is it run, without a
 * shell, on a temporary copy of the page image, with a time limit. Any problem answers `unavailable` (not
 * installed / not trusted) or `failed` (ran but unusable); nothing is thrown into the importer.
 *
 * With a `pageReader` (the Reviewer runtime's one-page mode, #181) a page with two or more 段 is read one 段 at a
 * time and its lines come back in reading order. When the page reader is missing or fails, the whole page is given
 * to NDLOCR-Lite as before.
 */
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { OcrEngine, OcrEngineInfo, OcrLine, OcrPageImage, OcrPageResult } from "./ocr-engine";

export const NDLOCR_ENGINE = "NDLOCR-Lite";
export const NDLOCR_VERSION = "1.3.1";
export const NDLOCR_COMMIT = "6feccb29e33c2467ea48894e66502a7788ae2b2d";
export const NDLOCR_REPOSITORY = "https://github.com/ndl-lab/ndlocr-lite";
export const NDLOCR_MANIFEST_EXECUTABLE = "ndlocr-lite/ndlocr-lite.exe";
const MANAGED_BY = "MAGINALIA Desktop";
const SHA256 = /^[0-9a-f]{64}$/iu;
const COMMAND_TAILS = [
  ["--sourceimg", "{input}", "--output", "{outputDir}", "--json-only", "--device", "cpu"],
  ["--sourceimg", "{input}", "--output", "{output}", "--json-only", "--device", "cpu"]
] as const;
const MAX_OUTPUT_BYTES = 32 * 1024 * 1024;
const BOUNDARY_TOLERANCE = 8;
const PAGE_READER_TIMEOUT_FACTOR = 4;

/** How to start the Reviewer runtime; the one-page arguments are appended. */
export interface PageReaderCommand {
  readonly command: string;
  readonly args: readonly string[];
  readonly cwd: string;
}

export interface NdlocrEngineOptions {
  /** `ndlocr.json` written by ensureNdlocrConfiguration (desktop-configuration paths). */
  readonly configPath: string;
  readonly timeoutMs?: number;
  /** Null when the Reviewer runtime is not there. Asked for each page, so a missing runtime never stops start-up. */
  readonly pageReader?: () => PageReaderCommand | null;
  readonly now?: () => Date;
}

interface Verified {
  readonly command: readonly string[];
  readonly cwd: string;
}

const INFO: OcrEngineInfo = Object.freeze({ engine: NDLOCR_ENGINE, version: NDLOCR_VERSION, commit: NDLOCR_COMMIT });

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function sha256File(file: string): Promise<string> {
  return createHash("sha256").update(await readFile(file)).digest("hex");
}

class Unavailable extends Error {}

async function verify(configPath: string): Promise<Verified> {
  let config: unknown;
  try {
    config = JSON.parse(await readFile(configPath, "utf8"));
  } catch {
    throw new Unavailable("このPCには文字認識（OCR）の部品が追加されていないか、設定を読めません。");
  }
  if (!isRecord(config) || config.schemaVersion !== 1 || config.managedBy !== MANAGED_BY
    || config.engine !== NDLOCR_ENGINE || config.version !== NDLOCR_VERSION || config.commit !== NDLOCR_COMMIT) {
    throw new Unavailable("文字認識（OCR）の設定が MAGINALIA の作ったものではないか、版が合いません。");
  }
  const manifestPathValue = config.manifestPath;
  const distributionSha256 = config.distributionSha256;
  const executableSha256 = config.executableSha256;
  const command = config.command;
  if (typeof manifestPathValue !== "string" || !path.isAbsolute(manifestPathValue)
    || typeof distributionSha256 !== "string" || !SHA256.test(distributionSha256)
    || typeof executableSha256 !== "string" || !SHA256.test(executableSha256)
    || !Array.isArray(command) || command.length !== 8 || !command.every((item) => typeof item === "string" && item.length > 0)
    || !COMMAND_TAILS.some((tail) => tail.every((item, index) => command[index + 1] === item))) {
    throw new Unavailable("文字認識（OCR）の起動設定が正しくありません。");
  }
  let manifestPath: string;
  let manifestBytes: Buffer;
  try {
    manifestPath = await realpath(manifestPathValue);
    if ((await stat(manifestPath)).size > 16 * 1024 * 1024) throw new Error("too large");
    manifestBytes = await readFile(manifestPath);
  } catch {
    throw new Unavailable("文字認識（OCR）の部品が見つかりません。");
  }
  if (createHash("sha256").update(manifestBytes).digest("hex") !== distributionSha256.toLowerCase()) {
    throw new Unavailable("文字認識（OCR）の配布情報が一致しません。");
  }
  let manifest: unknown;
  try { manifest = JSON.parse(manifestBytes.toString("utf8")); } catch { throw new Unavailable("文字認識（OCR）の配布情報を読めません。"); }
  const source = isRecord(manifest) ? manifest.source : undefined;
  if (!isRecord(manifest) || manifest.schemaVersion !== 1 || manifest.engine !== NDLOCR_ENGINE || manifest.version !== NDLOCR_VERSION
    || !isRecord(source) || source.repository !== NDLOCR_REPOSITORY || source.tag !== NDLOCR_VERSION || source.commit !== NDLOCR_COMMIT
    || !Array.isArray(manifest.files)) {
    throw new Unavailable("文字認識（OCR）の配布元または版を確かめられません。");
  }
  const executableValue = command[0] as string;
  if (!path.isAbsolute(executableValue)) throw new Unavailable("文字認識（OCR）の起動先が正しくありません。");
  let executable: string;
  try { executable = await realpath(executableValue); } catch { throw new Unavailable("文字認識（OCR）の実行ファイルが見つかりません。"); }
  const relative = path.relative(path.dirname(manifestPath), executable).split(path.sep).join("/");
  if (relative !== NDLOCR_MANIFEST_EXECUTABLE) throw new Unavailable("文字認識（OCR）の起動先が配布フォルダーの外です。");
  const entries = (manifest.files as unknown[]).filter((entry) => isRecord(entry) && entry.path === NDLOCR_MANIFEST_EXECUTABLE) as Record<string, unknown>[];
  const entry = entries.length === 1 ? entries[0]! : undefined;
  if (entry === undefined || typeof entry.sha256 !== "string" || !SHA256.test(entry.sha256)
    || typeof entry.size !== "number" || !Number.isInteger(entry.size) || entry.size < 0
    || entry.sha256.toLowerCase() !== executableSha256.toLowerCase()) {
    throw new Unavailable("文字認識（OCR）の実行ファイルが配布一覧と一致しません。");
  }
  try {
    if ((await stat(executable)).size !== entry.size || await sha256File(executable) !== executableSha256.toLowerCase()) throw new Error("mismatch");
  } catch {
    throw new Unavailable("文字認識（OCR）の実行ファイルが配布情報と一致しません。");
  }
  return { command: [executable, ...(command.slice(1) as string[])], cwd: path.dirname(configPath) };
}

function number(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Error("invalid coordinate");
  return value;
}

/** Same reading of the engine's JSON as the Reviewer: regions with a pixel box and text. Exported for tests. */
export function parseNdlocrOutput(raw: unknown, width: number, height: number): OcrLine[] {
  if (!isRecord(raw)) throw new Error("output is not an object");
  let regions: unknown = raw.regions;
  if (regions === undefined && isRecord(raw.result)) regions = raw.result.regions;
  if (regions === undefined && Array.isArray(raw.contents) && raw.contents.length === 1 && Array.isArray(raw.contents[0])) regions = raw.contents[0];
  if (!Array.isArray(regions) || !regions.every(isRecord)) throw new Error("no regions array");
  const image = isRecord(raw.image) ? raw.image : {};
  const info = isRecord(raw.imginfo) ? raw.imginfo : {};
  const reportedWidth = image.width ?? raw.imageWidth ?? raw.width ?? info.img_width;
  const reportedHeight = image.height ?? raw.imageHeight ?? raw.height ?? info.img_height;
  if (reportedWidth !== width || reportedHeight !== height) throw new Error("image dimensions do not match");
  return (regions as Record<string, unknown>[]).flatMap((region) => {
    const box = region.boundingBox ?? region.bbox;
    let left: number; let top: number; let right: number; let bottom: number;
    if (Array.isArray(box) && box.length === 4 && box.every((point) => Array.isArray(point) && point.length === 2)) {
      const xs = (box as unknown[][]).map((point) => number(point[0]));
      const ys = (box as unknown[][]).map((point) => number(point[1]));
      left = Math.min(...xs); top = Math.min(...ys); right = Math.max(...xs); bottom = Math.max(...ys);
    } else if (Array.isArray(box) && box.length === 4) {
      const [x, y, w, h] = box.map(number) as [number, number, number, number];
      left = x; top = y; right = x + w; bottom = y + h;
    } else if (isRecord(box)) {
      left = number(box.left ?? box.x); top = number(box.top ?? box.y);
      if ("right" in box && "bottom" in box) { right = number(box.right); bottom = number(box.bottom); }
      else { right = left + number(box.width); bottom = top + number(box.height); }
    } else {
      throw new Error("region without a box");
    }
    // NDLOCR-Lite pads a non-square image to a square and may report a box in that padding: nothing of the page.
    const side = Math.max(width, height) + BOUNDARY_TOLERANCE;
    if (left >= -BOUNDARY_TOLERANCE && top >= -BOUNDARY_TOLERANCE && right <= side && bottom <= side
      && ((bottom > height + BOUNDARY_TOLERANCE && top >= height - BOUNDARY_TOLERANCE) || (right > width + BOUNDARY_TOLERANCE && left >= width - BOUNDARY_TOLERANCE))) return [];
    if (left < -BOUNDARY_TOLERANCE || top < -BOUNDARY_TOLERANCE || right > width + BOUNDARY_TOLERANCE || bottom > height + BOUNDARY_TOLERANCE) throw new Error("region outside the image");
    const clamp = (value: number, max: number): number => Math.min(Math.max(value, 0), max);
    left = clamp(left, width); right = clamp(right, width); top = clamp(top, height); bottom = clamp(bottom, height);
    if (right <= left || bottom <= top) throw new Error("degenerate region");
    return [{ text: typeof region.text === "string" ? region.text : "", left: left / width, top: top / height, right: right / width, bottom: bottom / height }];
  });
}

/** The page reader's JSON (sidecars/reviewer page_ocr.py). Exported for tests. */
export function parsePageReaderOutput(raw: unknown, width: number, height: number): OcrLine[] {
  if (!isRecord(raw) || raw.schemaVersion !== 1 || !Array.isArray(raw.lines)) throw new Error("unexpected output");
  if (raw.width !== width || raw.height !== height) throw new Error("image dimensions do not match");
  return raw.lines.map((line: unknown) => {
    if (!isRecord(line) || typeof line.text !== "string") throw new Error("invalid line");
    const left = number(line.left); const top = number(line.top); const right = number(line.right); const bottom = number(line.bottom);
    if (left < 0 || top < 0 || right > 1 || bottom > 1 || right <= left || bottom <= top) throw new Error("line outside the image");
    return { text: line.text, left, top, right, bottom };
  });
}

function run(command: readonly string[], cwd: string, timeoutMs: number): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(command[0]!, command.slice(1), { cwd, timeout: timeoutMs, windowsHide: true, maxBuffer: 4 * 1024 * 1024, shell: false }, (error) => {
      if (error) reject(error); else resolve();
    });
  });
}

export function createNdlocrEngine(options: NdlocrEngineOptions): OcrEngine {
  const timeoutMs = options.timeoutMs ?? 600_000;
  return {
    async recognize(image: OcrPageImage): Promise<OcrPageResult> {
      let verified: Verified;
      try {
        verified = await verify(options.configPath);
      } catch (error) {
        return { kind: "unavailable", message: error instanceof Unavailable ? error.message : "文字認識（OCR）の部品を確かめられません。" };
      }
      const temporary = await mkdtemp(path.join(os.tmpdir(), "maginalia-knowledge-ocr-"));
      try {
        const input = path.join(temporary, image.mediaType === "image/png" ? "page.png" : "page.jpg");
        const outputDir = path.join(temporary, "out");
        const outputFile = path.join(outputDir, "result.json");
        await writeFile(input, image.bytes);
        await mkdir(outputDir);
        const reader = options.pageReader?.() ?? null;
        if (reader !== null) {
          const pageOutput = path.join(temporary, "page-lines.json");
          try {
            // One run of NDLOCR-Lite per 段, each with its own limit in the sidecar; this limit is for the whole page.
            await run([reader.command, ...reader.args, "--ocr-page", input, "--ocr-output", pageOutput, "--ndlocr-config", options.configPath], reader.cwd, timeoutMs * PAGE_READER_TIMEOUT_FACTOR);
            if ((await stat(pageOutput)).size > MAX_OUTPUT_BYTES) throw new Error("too large");
            const lines = parsePageReaderOutput(JSON.parse(await readFile(pageOutput, "utf8")), image.width, image.height);
            return { kind: "ok", lines, info: INFO, executedAt: (options.now?.() ?? new Date()).toISOString() };
          } catch (error) {
            // A page that ran out of time would only run out of time again.
            if (isRecord(error) && error.killed === true) return { kind: "failed", message: "文字認識（OCR）が途中で止まりました（時間切れ）。" };
          }
        }
        const command = verified.command.map((item) => item.replace("{input}", input).replace("{outputDir}", outputDir).replace("{output}", outputFile));
        try {
          await run(command, verified.cwd, timeoutMs);
        } catch {
          return { kind: "failed", message: "文字認識（OCR）が途中で止まりました（時間切れか、部品のエラー）。" };
        }
        const candidates = (await readdir(outputDir)).filter((name) => name.endsWith(".json"));
        const chosen = candidates.includes("result.json") ? "result.json" : candidates.length === 1 ? candidates[0]! : null;
        if (chosen === null) return { kind: "failed", message: "文字認識（OCR）の結果が見つかりませんでした。" };
        const file = path.join(outputDir, chosen);
        if ((await stat(file)).size > MAX_OUTPUT_BYTES) return { kind: "failed", message: "文字認識（OCR）の結果が大きすぎます。" };
        let lines: OcrLine[];
        try {
          lines = parseNdlocrOutput(JSON.parse(await readFile(file, "utf8")), image.width, image.height);
        } catch {
          return { kind: "failed", message: "文字認識（OCR）の結果を読めませんでした。" };
        }
        return { kind: "ok", lines, info: INFO, executedAt: (options.now?.() ?? new Date()).toISOString() };
      } finally {
        // Only this run's own temporary folder (the copy of the page image and the engine output).
        await rm(temporary, { recursive: true, force: true }).catch(() => undefined);
      }
    }
  };
}
