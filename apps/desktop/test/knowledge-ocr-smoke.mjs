// OCR-01, OCR-04, OCR-05, OCR-06, OCR-07
// Real Electron smoke for 0.2.11 「資料の OCR 取り込み」 (#49): open a Project (native dialogs stubbed in the main
// process), import a scanned page image with no OCR runtime (kept as an image, partial), run 「資料の文字認識を
// やり直す」 (unchanged), then add a verified fake NDLOCR-Lite runtime to the profile and run it again: the page
// becomes searchable text. The fake runtime is a node script; it only exists in this run's temporary folder.
// Usage: npm run build && node test/knowledge-ocr-smoke.mjs [--json <file>] [--keep]
import { createHash } from "node:crypto";
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { electronExecutable, mainPath, desktopRoot } from "./electron-smoke-launcher.mjs";

const require = createRequire(import.meta.url);
function loadPlaywright() {
  for (const name of ["playwright", "playwright-core"]) {
    try { return require(name); } catch { /* try the next one */ }
  }
  throw new Error("playwright or playwright-core is required: npm install --no-save playwright-core");
}
const { _electron } = loadPlaywright();

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok, detail });
  process.stdout.write(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}\n`);
}
function skip(name, detail) {
  results.push({ name, ok: true, skipped: true, detail });
  process.stdout.write(`SKIP ${name} — ${detail}\n`);
}
// The fake runtime is a script with a shebang; Windows cannot start it as an .exe, so those checks are skipped there
// (the real NDLOCR-Lite is tried by hand in the 0.2.11 notebook).
const FAKE_RUNTIME_SUPPORTED = process.platform !== "win32";
const FAKE_NAMES = [
  "with a verified runtime the page is recognised",
  "the document now holds OCR text with its provenance and is complete",
  "no set-aside folder is left behind",
  "the recognised text is found by the knowledge search"
];

function pngHeader(width, height) {
  const bytes = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]).copy(bytes);
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  Buffer.from([8, 0, 0, 0, 0]).copy(bytes, 24);
  return bytes;
}

const FAKE = `#!/usr/bin/env node
const fs = require("node:fs"); const path = require("node:path");
const args = process.argv.slice(2); const input = args[args.indexOf("--sourceimg") + 1]; const out = args[args.indexOf("--output") + 1];
const b = fs.readFileSync(input); const w = b.readUInt32BE(16); const h = b.readUInt32BE(20);
fs.writeFileSync(path.join(out, "result.json"), JSON.stringify({ imginfo: { img_width: w, img_height: h }, contents: [[{ boundingBox: [[0, 0], [w, 0], [w, 10], [0, 10]], text: "明治の新聞は急速に部数を伸ばした。" }]] }));
`;

async function installFakeRuntime(base, configPath) {
  const distribution = path.join(base, "ndlocr-dist");
  await mkdir(path.join(distribution, "ndlocr-lite"), { recursive: true });
  const executable = path.join(distribution, "ndlocr-lite", "ndlocr-lite.exe");
  await writeFile(executable, FAKE);
  await chmod(executable, 0o755);
  const executableBytes = await readFile(executable);
  const executableSha256 = createHash("sha256").update(executableBytes).digest("hex");
  const commit = "6feccb29e33c2467ea48894e66502a7788ae2b2d";
  const manifest = JSON.stringify({ schemaVersion: 1, engine: "NDLOCR-Lite", version: "1.3.1", source: { repository: "https://github.com/ndl-lab/ndlocr-lite", tag: "1.3.1", commit }, files: [{ path: "ndlocr-lite/ndlocr-lite.exe", sha256: executableSha256, size: executableBytes.length }] });
  const manifestPath = path.join(distribution, "manifest.json");
  await writeFile(manifestPath, manifest);
  await writeFile(configPath, JSON.stringify({
    schemaVersion: 1, managedBy: "MAGINALIA Desktop", engine: "NDLOCR-Lite", version: "1.3.1", commit,
    manifestPath, distributionSha256: createHash("sha256").update(manifest).digest("hex"), executableSha256,
    command: [executable, "--sourceimg", "{input}", "--output", "{outputDir}", "--json-only", "--device", "cpu"]
  }));
}

const root = await mkdtemp(path.join(tmpdir(), "maginalia-knowledge-ocr-smoke-"));
let app;
try {
  const projectRoot = path.join(root, "研究プロジェクト");
  await mkdir(projectRoot, { recursive: true });
  await writeFile(path.join(projectRoot, "本稿.md"), "# 本稿\n\n本文。\n", "utf8");
  const scan = path.join(root, "スキャン1.png");
  await writeFile(scan, pngHeader(600, 900));
  const profile = path.join(root, "profile");
  await mkdir(profile, { recursive: true });
  await writeFile(path.join(profile, "first-run-setup.json"), `${JSON.stringify({ schemaVersion: 1, stage: "complete" })}\n`, "utf8");
  const childEnv = { ...process.env };
  delete childEnv.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({ executablePath: electronExecutable, cwd: desktopRoot, env: childEnv, args: [`--user-data-dir=${profile}`, mainPath] });
  const page = await app.firstWindow();
  if (process.env.SMOKE_DEBUG) page.on("console", (message) => process.stdout.write(`CONSOLE ${message.type()} ${message.text()}\n`));
  await page.waitForSelector("#workbench", { state: "attached", timeout: 60_000 });
  await page.waitForTimeout(1500);
  const stubDialog = (paths) => app.evaluate(({ dialog }, filePaths) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths }); }, paths);
  const palette = async (query) => {
    // The knowledge dialog is modal (it opens after an import); the palette is reached after closing it.
    if (await page.locator("dialog.knowledge-dialog[open]").count() > 0) { await page.keyboard.press("Escape"); await page.waitForTimeout(300); }
    await page.keyboard.press("Control+Shift+P");
    const input = page.locator(".command-palette input").first();
    await input.waitFor({ timeout: 5_000 });
    await page.waitForTimeout(200);
    await input.fill(`>${query}`);
    await page.waitForFunction((q) => document.querySelector(".command-palette input")?.value === `>${q}`, query, { timeout: 2_000 }).catch(() => undefined);
    await page.waitForTimeout(300);
    if (process.env.SMOKE_DEBUG) process.stdout.write(`PALETTE ${JSON.stringify(await page.evaluate(() => [...document.querySelectorAll(".command-palette input")].map((i) => [i.value, i.offsetParent !== null, document.activeElement === i])))}\n`);
    const text = await page.locator(".command-palette").first().innerText();
    await page.keyboard.press("Enter");
    await page.waitForTimeout(600);
    return text;
  };
  const statusText = () => page.locator("#document-status").innerText();
  const waitStatus = (needle) => page.waitForFunction((text) => (document.querySelector("#document-status")?.textContent ?? "").includes(text), needle, { timeout: 20_000 }).then(() => true, () => false);

  await stubDialog([projectRoot]);
  await palette("Open Project");
  check("the Project opens", await page.waitForFunction(() => document.body.innerText.includes("本稿.md"), undefined, { timeout: 15_000 }).then(() => true, () => false));

  await stubDialog([scan]);
  const hit = await palette("資料を取り込む");
  check("palette finds 資料を取り込む…", hit.includes("資料を取り込む"));
  check("the image is imported", await waitStatus("取り込"), await statusText());
  const knowledgeRoot = path.join(projectRoot, ".maginalia", "knowledge");
  const ids = (await readdir(knowledgeRoot)).filter((name) => name.startsWith("doc-"));
  check("one knowledge document was written", ids.length === 1, JSON.stringify(ids));
  const documentPath = path.join(knowledgeRoot, ids[0], "document.json");
  let stored = JSON.parse(await readFile(documentPath, "utf8"));
  check("without an OCR runtime it is kept as an image (partial, figure, asset, ocr-unavailable)",
    stored.status === "partial" && stored.source.format === "image" && stored.figures.length === 1 && stored.issues.some((issue) => issue.code === "ocr-unavailable"),
    JSON.stringify({ status: stored.status, format: stored.source.format, issues: stored.issues.map((issue) => issue.code) }));
  const assets = await readdir(path.join(knowledgeRoot, ids[0], "assets")).catch(() => []);
  check("the page image is stored as an asset", assets.length === 1, JSON.stringify(assets));
  check("the original is a byte-identical copy", Buffer.compare(await readFile(path.join(knowledgeRoot, ids[0], stored.source.original)), await readFile(scan)) === 0);

  const ocrHit = await palette("文字認識");
  check("palette finds 資料の文字認識をやり直す（OCR）", ocrHit.includes("資料の文字認識をやり直す"), JSON.stringify(ocrHit.slice(0, 120)));
  check("running OCR without a runtime leaves the document unchanged", await waitStatus("変わりませんでした"), await statusText());

  if (!FAKE_RUNTIME_SUPPORTED) {
    for (const name of FAKE_NAMES) skip(name, "Windows では偽の実行ファイルを起動できないため省略");
    throw Object.assign(new Error("done"), { done: true });
  }
  await installFakeRuntime(root, path.join(profile, "ndlocr.json"));
  await palette("文字認識");
  check("with a verified runtime the page is recognised", await waitStatus("文字にしました"), await statusText());
  stored = JSON.parse(await readFile(documentPath, "utf8"));
  check("the document now holds OCR text with its provenance and is complete",
    stored.status === "complete" && stored.segments.some((segment) => segment.origin === "ocr" && segment.text.includes("明治の新聞")) && stored.provenance.ocr?.engine === "NDLOCR-Lite",
    JSON.stringify({ status: stored.status, ocr: stored.provenance.ocr }));
  check("no set-aside folder is left behind", (await readdir(knowledgeRoot)).every((name) => !name.includes(".previous-") && !name.startsWith(".staging-")));

  await palette("取り込んだ資料を検索");
  const search = page.locator("#knowledge-search");
  await search.waitFor({ timeout: 5_000 });
  await search.fill("新聞");
  const found = await page.waitForFunction(() => (document.querySelector(".knowledge-results")?.textContent ?? "").includes("新聞"), undefined, { timeout: 5_000 }).then(() => true, () => false);
  check("the recognised text is found by the knowledge search", found, await page.locator(".knowledge-results").innerText().catch(() => ""));
} catch (error) {
  if (error?.done) { /* finished early on purpose */ } else
  check("smoke ran to completion", false, error instanceof Error ? error.message.split("\n")[0] : String(error));
} finally {
  await app?.close().catch(() => undefined);
  if (!process.argv.includes("--keep") && path.dirname(root) === path.resolve(tmpdir()) && path.basename(root).startsWith("maginalia-knowledge-ocr-smoke-")) {
    await rm(root, { recursive: true, force: true });
  }
}
const failed = results.filter((result) => !result.ok);
const skipped = results.filter((result) => result.skipped).length;
process.stdout.write(`${failed.length === 0 ? "MAGINALIA_KNOWLEDGE_OCR_SMOKE_OK" : "MAGINALIA_KNOWLEDGE_OCR_SMOKE_FAILED"} ${results.length - failed.length - skipped}/${results.length}${skipped > 0 ? ` (skipped ${skipped})` : ""}\n`);
const jsonIndex = process.argv.indexOf("--json");
if (jsonIndex > 0) await writeFile(process.argv[jsonIndex + 1], JSON.stringify(results, null, 2), "utf8");
process.exitCode = failed.length === 0 ? 0 : 1;
