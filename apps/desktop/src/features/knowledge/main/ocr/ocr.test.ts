import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { buildScanPdf, pngHeader } from "../../fixtures.test-helper";
import { KNOWLEDGE_RELATIVE_ROOT, validateNormalizedDocument } from "../../shared/normalized-document";
import { adaptImage } from "../adapters/image-adapter";
import { adaptPdf } from "../adapters/pdf-adapter";
import { createKnowledgeStore } from "../knowledge-store";
import { createNdlocrEngine, NDLOCR_COMMIT, NDLOCR_ENGINE, NDLOCR_REPOSITORY, NDLOCR_VERSION, parseNdlocrOutput, parsePageReaderOutput } from "./ndlocr-engine";
import { imageInfo, ocrLinesToParagraphs, type OcrEngine, type OcrLine } from "./ocr-engine";

const temporary: string[] = [];
async function tempDir(prefix = "maginalia-ocr-test-"): Promise<string> {
  const directory = await mkdtemp(path.join(os.tmpdir(), prefix));
  temporary.push(directory);
  return directory;
}
afterEach(async () => {
  for (const directory of temporary.splice(0)) await rm(directory, { recursive: true, force: true });
});

const line = (text: string): OcrLine => ({ text, left: 0, top: 0, right: 1, bottom: 0.1 });
const fixedEngine = (texts: readonly string[]): OcrEngine => ({
  recognize: async () => ({ kind: "ok", lines: texts.map(line), info: { engine: "fake", version: "1", commit: "unknown" }, executedAt: "2026-12-07T02:00:00.000Z" })
});
const failingEngine: OcrEngine = { recognize: async () => ({ kind: "failed", message: "壊れた。" }) };
const throwingEngine: OcrEngine = { recognize: async () => { throw new Error("boom"); } };

// OCR-01
describe("imageInfo (OCR-02)", () => {
  it("reads PNG and JPEG sizes and refuses other bytes", () => {
    expect(imageInfo(pngHeader(300, 400))).toEqual({ mediaType: "image/png", width: 300, height: 400 });
    const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x01, 0x2c, 0x00, 0xc8, 0x01, 0x01, 0x11, 0x00]);
    expect(imageInfo(jpeg)).toEqual({ mediaType: "image/jpeg", width: 200, height: 300 });
    expect(imageInfo(new TextEncoder().encode("not an image"))).toBeNull();
    expect(imageInfo(pngHeader(0, 10))).toBeNull();
  });
});

describe("ocrLinesToParagraphs (OCR-04)", () => {
  it("closes a paragraph at a short line ending with a full stop and joins the rest", () => {
    const paragraphs = ocrLinesToParagraphs([
      line("明治の新聞は発行部数を急速に伸ばし、地方紙も"), line("次々に創刊された。"),
      line("一方で政府は新聞紙条例によって言論を取り締ま"), line("った。"), line("   ")
    ]);
    expect(paragraphs).toEqual(["明治の新聞は発行部数を急速に伸ばし、地方紙も次々に創刊された。", "一方で政府は新聞紙条例によって言論を取り締まった。"]);
  });
  it("puts a space between ASCII words and removes a hyphen at a line end", () => {
    expect(ocrLinesToParagraphs([line("The press of the Meiji era grew"), line("quickly and its circu-"), line("lation rose.")]))
      .toEqual(["The press of the Meiji era grew quickly and its circulation rose."]);
  });
});

// OCR-03
describe("parseNdlocrOutput (OCR-03)", () => {
  it("reads regions in the formats the Reviewer accepts and normalises the boxes", () => {
    const lines = parseNdlocrOutput({ imginfo: { img_width: 100, img_height: 200 }, contents: [[{ boundingBox: [[10, 20], [90, 20], [90, 40], [10, 40]], text: "本文" }]] }, 100, 200);
    expect(lines).toEqual([{ text: "本文", left: 0.1, top: 0.1, right: 0.9, bottom: 0.2 }]);
    expect(parseNdlocrOutput({ width: 100, height: 100, regions: [{ bbox: [0, 0, 50, 10], text: "a" }, { bbox: { x: 0, y: 50, width: 100, height: 10 }, text: "b" }] }, 100, 100).map((item) => item.text)).toEqual(["a", "b"]);
  });
  it("leaves out a box that lies in the square padding of a wide or tall image, and still refuses a real overshoot", () => {
    const page = (box: number[][]): unknown => ({ imginfo: { img_width: 1031, img_height: 461 }, contents: [[{ boundingBox: [[10, 10], [40, 10], [40, 400], [10, 400]], text: "本文" }, { boundingBox: box, text: "0.00" }]] });
    // The numbers NDLOCR-Lite 1.3.1 gave for the image of one 段.
    expect(parseNdlocrOutput(page([[0, 459], [1025, 459], [1025, 1030], [0, 1030]]), 1031, 461).map((item) => item.text)).toEqual(["本文"]);
    expect(() => parseNdlocrOutput(page([[0, 300], [1025, 300], [1025, 1030], [0, 1030]]), 1031, 461)).toThrow();
    expect(() => parseNdlocrOutput(page([[0, 459], [1025, 459], [1025, 1400], [0, 1400]]), 1031, 461)).toThrow();
  });
  it("refuses a size mismatch, a box outside the image and a missing regions array", () => {
    expect(() => parseNdlocrOutput({ width: 99, height: 100, regions: [] }, 100, 100)).toThrow();
    expect(() => parseNdlocrOutput({ width: 100, height: 100, regions: [{ bbox: [0, 0, 200, 10], text: "a" }] }, 100, 100)).toThrow();
    expect(() => parseNdlocrOutput({ width: 100, height: 100 }, 100, 100)).toThrow();
  });
});

describe("parsePageReaderOutput (OCR-09)", () => {
  it("refuses another version, another image size and a line outside the page", () => {
    const good = { schemaVersion: 1, width: 10, height: 20, lines: [{ text: "a", left: 0, top: 0, right: 1, bottom: 0.5 }] };
    expect(parsePageReaderOutput(good, 10, 20)).toEqual(good.lines);
    expect(() => parsePageReaderOutput({ ...good, schemaVersion: 2 }, 10, 20)).toThrow();
    expect(() => parsePageReaderOutput(good, 20, 10)).toThrow();
    expect(() => parsePageReaderOutput({ ...good, lines: [{ ...good.lines[0], right: 1.2 }] }, 10, 20)).toThrow();
  });
});

// OCR-01, OCR-02, OCR-04, OCR-05
describe("image and scanned-PDF adapters (OCR-01, OCR-02, OCR-05)", () => {
  it("keeps the image as a figure and asset, and adds OCR paragraphs with their provenance", async () => {
    const output = await adaptImage(pngHeader(400, 600), { ocr: fixedEngine(["見出し。", "本文の一行目で", "終わる。"]) });
    expect(output.assets.map((asset) => asset.name)).toEqual(["page-1.png"]);
    expect(output.figures).toHaveLength(1);
    expect(output.segments.filter((segment) => segment.origin === "ocr").map((segment) => segment.text)).toEqual(["見出し。", "本文の一行目で終わる。"]);
    expect(output.ocr).toMatchObject({ engine: "fake", executedAt: "2026-12-07T02:00:00.000Z" });
    expect(output.issues).toEqual([]);
  });
  it("without an engine, or when it fails or throws, keeps the image and leaves an OCR issue", async () => {
    for (const [engine, code] of [[undefined, "ocr-unavailable"], [failingEngine, "ocr-failed"], [throwingEngine, "ocr-failed"]] as const) {
      const output = await adaptImage(pngHeader(400, 600), engine === undefined ? {} : { ocr: engine });
      expect(output.figures).toHaveLength(1);
      expect(output.issues.map((issue) => issue.code)).toEqual([code]);
      expect(output.ocr).toBeUndefined();
    }
  });
  it("refuses bytes that are not PNG or JPEG", async () => {
    await expect(adaptImage(new TextEncoder().encode("hello"))).rejects.toThrow();
  });
  it("sends a page without a text layer that paints a scan to OCR", async () => {
    const output = await adaptPdf(buildScanPdf(), { ocr: fixedEngine(["スキャンした頁の本文。"]) });
    expect(output.assets).toHaveLength(1);
    expect(output.assets[0]!.mediaType).toBe("image/png");
    expect(output.segments.filter((segment) => segment.origin === "ocr").map((segment) => [segment.text, segment.locator.page])).toEqual([["スキャンした頁の本文。", 1]]);
    expect(output.issues.map((issue) => issue.code)).not.toContain("no-text-layer");
  });
});

// OCR-06, OCR-07
describe("knowledge store with OCR (OCR-06, OCR-07)", () => {
  async function setup(): Promise<{ root: string; file: string }> {
    const base = await tempDir("maginalia-knowledge-ocr-store-");
    const root = path.join(base, "project");
    await mkdir(root);
    const file = path.join(base, "scan.png");
    await writeFile(file, pngHeader(400, 600));
    return { root, file };
  }

  it("imports an image as a partial document and recognises it later without importing it again", async () => {
    const { root, file } = await setup();
    const first = await createKnowledgeStore(root).importFile(file);
    expect(first).toMatchObject({ kind: "imported", status: "partial" });
    const id = (first as { id: string }).id;
    // Engine still absent: the stored document is kept as it is.
    expect(await createKnowledgeStore(root).runOcr()).toMatchObject([{ id, kind: "unchanged" }]);
    const store = createKnowledgeStore(root, { ocr: fixedEngine(["後から読めた本文。"]) });
    expect(await store.runOcr(id)).toMatchObject([{ id, kind: "recognised", status: "complete", remaining: 0 }]);
    const document = await store.get(id);
    expect(document?.segments.map((segment) => segment.text)).toContain("後から読めた本文。");
    expect(document?.provenance.ocr).toMatchObject({ engine: "fake" });
    expect(validateNormalizedDocument(document).ok).toBe(true);
    expect((await store.search("読めた")).total).toBe(1);
    // A second run has nothing left to do, and no set-aside folder is left behind.
    expect(await store.runOcr(id)).toMatchObject([{ kind: "unchanged" }]);
    const entries = await readdir(path.join(root, ...KNOWLEDGE_RELATIVE_ROOT.split("/")));
    expect(entries.filter((name) => name.startsWith(".") || name.includes(".previous-"))).toEqual([]);
  });

  it("does not run OCR when the stored original was changed, and keeps the old document", async () => {
    const { root, file } = await setup();
    const first = await createKnowledgeStore(root).importFile(file) as { id: string };
    const document = await createKnowledgeStore(root).get(first.id);
    await writeFile(path.join(root, ...KNOWLEDGE_RELATIVE_ROOT.split("/"), first.id, document!.source.original), pngHeader(401, 600));
    const store = createKnowledgeStore(root, { ocr: fixedEngine(["本文。"]) });
    expect(await store.runOcr(first.id)).toMatchObject([{ kind: "failed" }]);
    expect((await store.get(first.id))?.segments.some((segment) => segment.origin === "ocr")).toBe(false);
  });

  it("refuses ids that are not document ids", async () => {
    const { root } = await setup();
    expect(await createKnowledgeStore(root, { ocr: fixedEngine(["x"]) }).runOcr("../x")).toEqual([]);
  });
});

/**
 * Windows cannot start a script as `.exe` without a shell, so there the fake runtime is a real executable, compiled
 * once with the C# compiler that ships with Windows (.NET Framework 4). It behaves like the script used elsewhere.
 */
const WINDOWS_FAKE_SOURCE = String.raw`using System;
using System.IO;
class FakeNdlocr {
  static int Main(string[] args) {
    string input = args[Array.IndexOf(args, "--sourceimg") + 1];
    string output = args[Array.IndexOf(args, "--output") + 1];
    string mode = File.ReadAllText(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "mode.txt")).Trim();
    if (mode == "crash") return 3;
    byte[] b = File.ReadAllBytes(input);
    int w = (b[16] << 24) | (b[17] << 16) | (b[18] << 8) | b[19];
    int h = (b[20] << 24) | (b[21] << 16) | (b[22] << 8) | b[23];
    string result = mode == "garbage" ? "not json" : String.Format(
      "{{\"imginfo\":{{\"img_width\":{0},\"img_height\":{1}}},\"contents\":[[{{\"boundingBox\":[[0,0],[{0},0],[{0},10],[0,10]],\"text\":\"\u507d\u306e\u8a8d\u8b58\u7d50\u679c\u3002\"}}]]}}", w, h);
    File.WriteAllText(Path.Combine(output, "result.json"), result);
    return 0;
  }
}
`;

let windowsFake: Buffer | undefined;
async function compileWindowsFake(): Promise<Buffer> {
  const base = await mkdtemp(path.join(os.tmpdir(), "maginalia-ocr-test-"));
  try {
    const source = path.join(base, "fake.cs");
    const executable = path.join(base, "fake.exe");
    await writeFile(source, WINDOWS_FAKE_SOURCE);
    const framework = path.join(process.env.SystemRoot ?? "C:\\Windows", "Microsoft.NET", process.arch === "ia32" ? "Framework" : "Framework64", "v4.0.30319");
    await promisify(execFile)(path.join(framework, "csc.exe"), ["/nologo", `/out:${executable}`, source], { windowsHide: true });
    return await readFile(executable);
  } finally {
    await rm(base, { recursive: true, force: true });
  }
}

// OCR-03, OCR-09
describe("NDLOCR-Lite engine with a fake runtime (OCR-03)", () => {
  beforeAll(async () => {
    if (process.platform === "win32") windowsFake = await compileWindowsFake();
  }, 60_000);

  const FAKE = `#!/usr/bin/env node
const fs = require("node:fs"); const path = require("node:path");
const args = process.argv.slice(2); const input = args[args.indexOf("--sourceimg") + 1]; const out = args[args.indexOf("--output") + 1];
const mode = fs.readFileSync(path.join(__dirname, "mode.txt"), "utf8").trim();
if (mode === "crash") process.exit(3);
const b = fs.readFileSync(input); const w = b.readUInt32BE(16); const h = b.readUInt32BE(20);
const result = mode === "garbage" ? "not json" : JSON.stringify({ imginfo: { img_width: w, img_height: h }, contents: [[{ boundingBox: [[0, 0], [w, 0], [w, 10], [0, 10]], text: "偽の認識結果。" }]] });
fs.writeFileSync(path.join(out, "result.json"), result);
`;

  async function runtime(options: { readonly tamper?: "executable" | "manifest" | "managedBy" } = {}): Promise<{ configPath: string; setMode(mode: string): Promise<void> }> {
    const base = await tempDir();
    const distribution = path.join(base, "dist");
    await mkdir(path.join(distribution, "ndlocr-lite"), { recursive: true });
    const executable = path.join(distribution, "ndlocr-lite", "ndlocr-lite.exe");
    await writeFile(executable, windowsFake ?? FAKE);
    await chmod(executable, 0o755);
    await writeFile(path.join(distribution, "ndlocr-lite", "mode.txt"), "ok");
    const executableBytes = await readFile(executable);
    const executableSha256 = createHash("sha256").update(executableBytes).digest("hex");
    const manifest = JSON.stringify({ schemaVersion: 1, engine: NDLOCR_ENGINE, version: NDLOCR_VERSION, source: { repository: NDLOCR_REPOSITORY, tag: NDLOCR_VERSION, commit: NDLOCR_COMMIT }, files: [{ path: "ndlocr-lite/ndlocr-lite.exe", sha256: executableSha256, size: executableBytes.length }] });
    const manifestPath = path.join(distribution, "manifest.json");
    await writeFile(manifestPath, manifest);
    const configPath = path.join(base, "ndlocr.json");
    await writeFile(configPath, JSON.stringify({
      schemaVersion: 1, managedBy: options.tamper === "managedBy" ? "someone else" : "MAGINALIA Desktop", engine: NDLOCR_ENGINE, version: NDLOCR_VERSION, commit: NDLOCR_COMMIT,
      manifestPath, distributionSha256: createHash("sha256").update(manifest).digest("hex"), executableSha256,
      command: [executable, "--sourceimg", "{input}", "--output", "{outputDir}", "--json-only", "--device", "cpu"]
    }));
    if (options.tamper === "executable") await writeFile(executable, Buffer.concat([executableBytes, Buffer.from("\n// changed\n")]));
    if (options.tamper === "manifest") await writeFile(manifestPath, `${manifest} `);
    return { configPath, setMode: (mode) => writeFile(path.join(distribution, "ndlocr-lite", "mode.txt"), mode) };
  }
  const image = { bytes: pngHeader(320, 480), mediaType: "image/png" as const, width: 320, height: 480 };

  it("runs a verified runtime and reads its lines", async () => {
    const { configPath } = await runtime();
    // Only the engine's own folders (`mkdtemp` suffix without a dash), and only the ones this run left behind.
    const engineFolders = async (): Promise<string[]> => (await readdir(os.tmpdir())).filter((name) => /^maginalia-knowledge-ocr-[^-]{6}$/u.test(name));
    const before = new Set(await engineFolders());
    const result = await createNdlocrEngine({ configPath, now: () => new Date("2026-12-07T03:00:00.000Z") }).recognize(image);
    expect(result).toMatchObject({ kind: "ok", info: { engine: NDLOCR_ENGINE, version: NDLOCR_VERSION, commit: NDLOCR_COMMIT }, executedAt: "2026-12-07T03:00:00.000Z" });
    expect(result.kind === "ok" ? result.lines.map((item) => item.text) : []).toEqual(["偽の認識結果。"]);
    // Its own temporary folder is gone.
    expect((await engineFolders()).filter((name) => !before.has(name))).toEqual([]);
  });

  it("answers unavailable when the configuration is missing or anything does not match, and never runs it", async () => {
    expect((await createNdlocrEngine({ configPath: path.join(await tempDir(), "none.json") }).recognize(image)).kind).toBe("unavailable");
    for (const tamper of ["executable", "manifest", "managedBy"] as const) {
      const { configPath } = await runtime({ tamper });
      expect((await createNdlocrEngine({ configPath }).recognize(image)).kind).toBe("unavailable");
    }
  });

  it("answers failed when the runtime crashes or writes something unreadable", async () => {
    const { configPath, setMode } = await runtime();
    await setMode("crash");
    expect((await createNdlocrEngine({ configPath }).recognize(image)).kind).toBe("failed");
    await setMode("garbage");
    expect((await createNdlocrEngine({ configPath }).recognize(image)).kind).toBe("failed");
  });

  /** Stands in for the Reviewer runtime's one-page mode (sidecars/reviewer page_ocr.py). */
  async function reader(body: string): Promise<() => { command: string; args: string[]; cwd: string }> {
    const cwd = await tempDir();
    const script = path.join(cwd, "reader.cjs");
    await writeFile(script, `const fs = require("node:fs"); const a = process.argv.slice(2); const get = (name) => a[a.indexOf(name) + 1];\n${body}`);
    return () => ({ command: process.execPath, args: [script], cwd });
  }
  const texts = (result: Awaited<ReturnType<OcrEngine["recognize"]>>): string[] => result.kind === "ok" ? result.lines.map((item) => item.text) : [];

  it("takes the lines of the page reader in their order (OCR-09)", async () => {
    const { configPath } = await runtime();
    const pageReader = await reader(`
if (!fs.existsSync(get("--ocr-page")) || !fs.existsSync(get("--ndlocr-config"))) process.exit(1);
const box = { left: 0.1, top: 0.1, right: 0.2, bottom: 0.4 };
fs.writeFileSync(get("--ocr-output"), JSON.stringify({ schemaVersion: 1, width: 320, height: 480, layout: { mode: "per-band" }, lines: [{ text: "上の段", ...box }, { text: "下の段", ...box }] }));`);
    const result = await createNdlocrEngine({ configPath, pageReader }).recognize(image);
    expect(result).toMatchObject({ kind: "ok", info: { engine: NDLOCR_ENGINE, version: NDLOCR_VERSION } });
    expect(texts(result)).toEqual(["上の段", "下の段"]);
  });

  it("reads the whole page when the page reader is missing, fails or writes something unreadable (OCR-09)", async () => {
    const { configPath } = await runtime();
    const absent = (): { command: string; args: string[]; cwd: string } => ({ command: path.join(os.tmpdir(), "no-such-reader"), args: [], cwd: os.tmpdir() });
    for (const pageReader of [() => null, absent, await reader("process.exit(1);"), await reader(`fs.writeFileSync(get("--ocr-output"), "{}");`)]) {
      expect(texts(await createNdlocrEngine({ configPath, pageReader }).recognize(image))).toEqual(["偽の認識結果。"]);
    }
  });

  it("does not start over when the page reader ran out of time, and never starts it without a verified runtime (OCR-09)", async () => {
    const { configPath } = await runtime();
    const pageReader = await reader("setTimeout(() => undefined, 60_000);");
    expect((await createNdlocrEngine({ configPath, pageReader, timeoutMs: 100 }).recognize(image)).kind).toBe("failed");
    const { configPath: tampered } = await runtime({ tamper: "executable" });
    let asked = 0;
    expect((await createNdlocrEngine({ configPath: tampered, pageReader: () => { asked += 1; return null; } }).recognize(image)).kind).toBe("unavailable");
    expect(asked).toBe(0);
  });
});
