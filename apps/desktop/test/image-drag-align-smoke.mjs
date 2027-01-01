// Real Electron smoke for EDT-16 (2026-12-21): in an open Project the editor draws the image itself at its size;
// Requirements: EDT-16 (specs/cm6-editor.md).
// dragging its corner rewrites `|N%` (one undo restores it); the right-click menu aligns one image, written to the
// front matter `image-align` (not the body); the Properties panel sets the document's default; the export preview
// places image paragraphs by that property.
// Usage: npm run build && node test/image-drag-align-smoke.mjs [--shots <dir>] [--json <file>] [--keep]
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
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
const sharp = createRequire(path.join(desktopRoot, "package.json"))("sharp");
const shotsIndex = process.argv.indexOf("--shots");
const shotsDir = shotsIndex > 0 ? process.argv[shotsIndex + 1] : null;

const TARGET = "# 本稿\n\n本文の段落です。図を次に置きます。\n\n![[assets/図版.png|50%]]\n\n結びの段落。\n";

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok, detail });
  process.stdout.write(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}\n`);
}

const root = await mkdtemp(path.join(tmpdir(), "maginalia-image-drag-align-smoke-"));
let app;
try {
  const projectRoot = path.join(root, "試しの Project");
  await mkdir(path.join(projectRoot, "assets"), { recursive: true });
  const targetFile = path.join(projectRoot, "本稿.md");
  await writeFile(targetFile, TARGET, "utf8");
  await sharp({ create: { width: 800, height: 400, channels: 3, background: { r: 70, g: 120, b: 200 } } }).png().toFile(path.join(projectRoot, "assets", "図版.png"));
  const profile = path.join(root, "profile");
  await mkdir(profile, { recursive: true });
  await writeFile(path.join(profile, "first-run-setup.json"), `${JSON.stringify({ schemaVersion: 1, stage: "complete" })}\n`, "utf8");
  const childEnv = { ...process.env };
  delete childEnv.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({ executablePath: electronExecutable, cwd: desktopRoot, env: childEnv, args: [`--user-data-dir=${profile}`, mainPath] });
  const page = await app.firstWindow();
  await page.setViewportSize({ width: 1400, height: 900 }).catch(() => undefined);
  if (process.env.SMOKE_DEBUG) page.on("console", (message) => process.stdout.write(`CONSOLE ${message.type()} ${message.text()}\n`));
  await page.waitForSelector("#workbench", { state: "attached", timeout: 60_000 });
  await page.waitForTimeout(1500);
  await app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
  }, projectRoot);
  const palette = async (query) => {
    await page.keyboard.press("Control+Shift+P");
    const input = page.locator(".command-palette input").first();
    await input.waitFor({ timeout: 5_000 });
    await input.fill(query);
    await page.waitForTimeout(250);
    const text = await page.locator(".command-palette").first().innerText();
    await page.keyboard.press("Enter");
    await page.waitForTimeout(600);
    return text;
  };
  const save = async () => { await page.keyboard.press("Control+S"); await page.waitForTimeout(800); return readFile(targetFile, "utf8"); };
  await palette("Open Project");
  await page.waitForFunction(() => document.body.innerText.includes("本稿.md"), undefined, { timeout: 15_000 });
  await page.getByText("本稿.md", { exact: true }).first().click();
  await page.waitForFunction(() => (document.querySelector(".maginalia-cm6 .cm-content")?.textContent ?? "").includes("本文の段落"), undefined, { timeout: 15_000 });
  await page.locator(".cm-line", { hasText: "結びの段落" }).click();

  // ---- 1. the image itself, at its size
  const frame = page.locator(".maginalia-cm6 .cm-md-image-frame").first();
  const drawn = await frame.waitFor({ timeout: 10_000 }).then(() => true, () => false);
  const ratio = async () => frame.evaluate((element) => {
    const line = element.closest(".cm-line");
    const style = getComputedStyle(line);
    const width = line.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    return Math.round((element.getBoundingClientRect().width / width) * 100);
  }).catch(() => -1);
  const before = await ratio();
  check("editor: the image itself is drawn (not the chip) at 50% of the line", drawn && Math.abs(before - 50) <= 2 && await page.locator(".maginalia-cm6 .cm-md-image").count() === 0, `${before}%`);
  if (shotsDir) { await mkdir(shotsDir, { recursive: true }); await page.screenshot({ path: path.join(shotsDir, "image-in-editor.png") }); }

  // ---- 2. drag the corner
  await frame.hover();
  const handle = frame.locator(".cm-md-image-handle");
  const box = await handle.boundingBox();
  const lineWidth = await frame.evaluate((element) => element.closest(".cm-line").clientWidth);
  if (box !== null) {
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + lineWidth * 0.1, box.y + 20, { steps: 8 });
    const badge = await frame.locator(".cm-md-image-size").innerText().catch(() => "");
    check("drag: the size shows while dragging", /^\d+%$/u.test(badge), badge);
    if (shotsDir) await page.screenshot({ path: path.join(shotsDir, "image-dragging.png") });
    await page.mouse.up();
  }
  await page.waitForTimeout(400);
  let saved = await save();
  const dragged = /!\[\[assets\/図版\.png\|(\d+)%\]\]/u.exec(saved);
  check("drag: releasing writes the new size as a percentage (larger than 50%)", dragged !== null && Number(dragged[1]) >= 55 && Number(dragged[1]) <= 65, dragged?.[0] ?? saved);
  check("drag: the editor redraws at the new size", Math.abs(await ratio() - Number(dragged?.[1] ?? 0)) <= 2, `${await ratio()}%`);
  await page.keyboard.press("Control+Z");
  await page.waitForTimeout(300);
  saved = await save();
  check("drag: one undo restores 50%", saved === TARGET, JSON.stringify(saved));

  // ---- 3. right-click: align this image
  await frame.click({ button: "right" });
  await page.waitForTimeout(400);
  const menu = page.locator(".workbench-context-menu").first();
  const menuText = await menu.innerText().catch(() => "");
  check("menu: right-clicking the image offers left / center / right and the reset", ["この画像を左に揃える", "この画像を中央に揃える", "この画像を右に揃える", "この画像の揃えを文書の設定に戻す", "画像の大きさを変える"].every((label) => menuText.includes(label)), JSON.stringify(menuText.slice(0, 200)));
  if (shotsDir) await page.screenshot({ path: path.join(shotsDir, "image-align-menu.png") });
  await menu.getByText("この画像を右に揃える").click().catch(() => undefined);
  await page.waitForTimeout(500);
  saved = await save();
  check("menu: the alignment goes into the front matter; the body is untouched", saved === `---\nimage-align:\n  assets/図版.png: right\n---\n\n${TARGET}`, JSON.stringify(saved));
  const rightEdge = await page.locator(".maginalia-cm6 .cm-md-image-frame").first().evaluate((element) => {
    const line = element.closest(".cm-line");
    const style = getComputedStyle(line);
    return { aligned: line.classList.contains("cm-mg-align-right"), gap: Math.round(line.getBoundingClientRect().right - parseFloat(style.paddingRight) - element.getBoundingClientRect().right) };
  }).catch(() => ({ aligned: false, gap: -1 }));
  check("editor: the image line is shown right-aligned", rightEdge.aligned && Math.abs(rightEdge.gap) <= 4, JSON.stringify(rightEdge));
  if (shotsDir) await page.screenshot({ path: path.join(shotsDir, "image-right.png") });

  // ---- 4. Properties: the document's default
  const select = page.locator("#properties-image-align");
  const shownValue = await select.inputValue().catch(() => "missing");
  await page.evaluate(() => {
    const element = document.querySelector("#properties-image-align");
    element.value = "center";
    element.dispatchEvent(new Event("input", { bubbles: true }));
    document.querySelector("#properties-form").requestSubmit();
  });
  await page.waitForTimeout(500);
  saved = await save();
  check("properties: 画像の揃え（文書全体） sets the default and keeps the single image", shownValue === "" && saved.includes("image-align:\n  default: center\n  assets/図版.png: right\n") && saved.includes("type: other") , JSON.stringify(saved.slice(0, 160)));

  // ---- 5. the typesetting reads the property
  const flowAlign = async () => {
    await palette("プレビュー（読み取り専用）");
    const flow = page.frameLocator("#export-preview iframe.export-preview-frame");
    await flow.locator("img").first().waitFor({ timeout: 20_000 }).catch(() => undefined);
    const result = await flow.locator("body").evaluate(() => {
      const image = document.querySelector("p img");
      const paragraph = image?.closest("p");
      const p = paragraph?.getBoundingClientRect();
      const i = image?.getBoundingClientRect();
      return { className: paragraph?.className ?? "", left: Math.round((i?.left ?? 0) - (p?.left ?? 0)), right: Math.round((p?.right ?? 0) - (i?.right ?? 0)) };
    }).catch((error) => ({ className: String(error), left: -1, right: -1 }));
    await palette("書く");
    return result;
  };
  const rightFlow = await flowAlign();
  check("preview: the image paragraph is right-aligned (its own setting wins over the default)", rightFlow.className.includes("align-right") && rightFlow.right <= 2 && rightFlow.left > 50, JSON.stringify(rightFlow));
  if (shotsDir) await page.screenshot({ path: path.join(shotsDir, "image-right-preview.png") });
  await page.locator(".maginalia-cm6 .cm-md-image-frame").first().click({ button: "right" });
  await page.waitForTimeout(400);
  await page.locator(".workbench-context-menu").first().getByText("この画像の揃えを文書の設定に戻す").click().catch(() => undefined);
  await page.waitForTimeout(500);
  saved = await save();
  check("menu: the reset removes the single image and keeps the default", saved.includes("image-align: center\n") && !saved.includes("assets/図版.png: right"), JSON.stringify(saved.slice(0, 160)));
  const centerFlow = await flowAlign();
  check("preview: with only the default the image is centered", centerFlow.className.includes("align-center") && Math.abs(centerFlow.left - centerFlow.right) <= 3, JSON.stringify(centerFlow));
} catch (error) {
  check("smoke ran to completion", false, error instanceof Error ? (process.env.SMOKE_DEBUG ? error.message : error.message.split("\n")[0]) : String(error));
} finally {
  await app?.close().catch(() => undefined);
  if (!process.argv.includes("--keep") && path.dirname(root) === path.resolve(tmpdir()) && path.basename(root).startsWith("maginalia-image-drag-align-smoke-")) {
    await rm(root, { recursive: true, force: true });
  }
}
const failed = results.filter((result) => !result.ok);
process.stdout.write(`${failed.length === 0 ? "MAGINALIA_IMAGE_DRAG_ALIGN_SMOKE_OK" : "MAGINALIA_IMAGE_DRAG_ALIGN_SMOKE_FAILED"} ${results.length - failed.length}/${results.length}\n`);
const jsonIndex = process.argv.indexOf("--json");
if (jsonIndex > 0) await writeFile(process.argv[jsonIndex + 1], JSON.stringify(results, null, 2), "utf8");
process.exitCode = failed.length === 0 ? 0 : 1;
