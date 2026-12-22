// Real Electron smoke for natural's dock (N3), mouse only after opening the Project: panels, split, float, dock,
// combine, reset, drop rules (a panel cannot enter the documents), bottom pane height, undo button, context bar.
// Usage: npm run build && node test/exo-natural-dock-smoke.mjs [--shots <dir>]
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { electronExecutable, mainPath, desktopRoot } from "./electron-smoke-launcher.mjs";

const require = createRequire(import.meta.url);
const { _electron } = require("playwright-core");
const shots = process.argv.includes("--shots") ? process.argv[process.argv.indexOf("--shots") + 1] : null;
let failed = 0;
const check = (name, ok, detail = "") => { if (!ok) failed += 1; process.stdout.write(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}\n`); };

const root = await mkdtemp(path.join(tmpdir(), "maginalia-natural-dock-"));
let app;
try {
  const project = path.join(root, "研究プロジェクト");
  await mkdir(project, { recursive: true });
  await writeFile(path.join(project, "本稿.md"), "# 本稿\n\n## はじめに\n\n本文の一行目です。\n\n## 方法\n\n二つ目の節。\n", "utf8");
  await writeFile(path.join(project, "メモ.md"), "# メモ\n\n走り書き。\n", "utf8");
  const profile = path.join(root, "profile");
  await mkdir(profile, { recursive: true });
  await writeFile(path.join(profile, "first-run-setup.json"), `${JSON.stringify({ schemaVersion: 1, stage: "complete" })}\n`, "utf8");
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({ executablePath: electronExecutable, cwd: desktopRoot, env, args: [`--user-data-dir=${profile}`, mainPath] });
  const page = await app.firstWindow();
  const errors = globalThis.__errors = [];
  page.on("console", (message) => { if (message.type() === "error" || /natural/.test(message.text())) errors.push(message.text()); });
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("dialog", (dialog) => { void dialog.accept().catch(() => undefined); });
  await page.waitForSelector("#workbench", { state: "attached", timeout: 60_000 });
  await app.evaluate(({ dialog, BrowserWindow }, picked) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [picked] });
    BrowserWindow.getAllWindows()[0].setContentSize(1440, 900);
  }, project);
  await page.evaluate(() => window.localStorage.setItem("maginalia.exo.active.v1", "natural"));
  await page.reload();
  await page.waitForSelector(".exo-natural .dv-dockview", { timeout: 30_000 });
  await app.evaluate(({ BrowserWindow }) => { const win = BrowserWindow.getAllWindows()[0]; win.unmaximize(); win.setBounds({ x: 0, y: 0, width: 1440, height: 940 }); });
  await page.waitForTimeout(2000);
  const shot = async (name) => { if (shots) { await mkdir(shots, { recursive: true }); await page.screenshot({ path: path.join(shots, `${name}.png`) }); } };

  const panel = (id) => page.locator(`.exo-natural [data-panel="${id}"]`);
  const tab = (id) => page.locator(`.exo-natural [data-tab-panel="${id}"]`);
  const boxes = () => page.evaluate(() => Object.fromEntries([...document.querySelectorAll(".exo-natural .dv-groupview")].map((group) => {
    const b = group.getBoundingClientRect();
    return [[...group.querySelectorAll("[data-tab-panel]")].map((t) => t.getAttribute("data-tab-panel")).join("+"), { x: b.x, y: b.y, w: b.width, h: b.height, floating: group.closest(".dv-resize-container") !== null }];
  })));
  check("header, footer and the dock are shown", await page.locator(".exo-natural-topbar").isVisible() && await page.locator(".exo-natural-statusbar").isVisible());
  check("panels of the default layout are open", (await panel("workspace").count()) === 1 && (await panel("library").count()) === 1);

  await panel("workspace").getByRole("button", { name: "Project を開く" }).click();
  await panel("workspace").getByText("本稿.md").click({ timeout: 15_000 });
  await page.waitForTimeout(1500);
  await panel("workspace").getByText("メモ.md").click();
  await page.waitForTimeout(1000);
  await page.locator('.exo-natural [data-tab-panel^="doc:"]').first().click();
  await page.waitForTimeout(1000);
  check("two documents open as tabs with the editor inside", (await page.locator('.exo-natural [data-tab-panel^="doc:"]').count()) === 2 && await page.locator(".exo-natural .cm-content").isVisible());
  check("outline lists the headings", (await panel("outline").innerText()).match(/本稿|メモ/) !== null);
  await shot("1-default");

  const undo = page.locator(".exo-natural-undo");
  check("undo is disabled before any edit", await undo.getAttribute("disabled") !== null);
  await page.locator(".exo-natural .cm-content").click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("取り消す文");
  await page.waitForTimeout(500);
  check("undo is enabled after typing", await undo.getAttribute("disabled") === null);
  await undo.click();
  await page.waitForTimeout(500);
  check("the undo button removes the typed text", !(await page.locator(".exo-natural .cm-content").innerText()).includes("取り消す文"));

  const bar = page.locator(".exo-natural-contextbar");
  const barCaret = await bar.innerText();
  await page.locator(".exo-natural .cm-content").click();
  await page.keyboard.press("Control+Home"); await page.keyboard.press("Shift+End");
  await page.waitForTimeout(500);
  const barSelection = await bar.innerText();
  check("context bar changes with a selection", await bar.isVisible() && barCaret !== barSelection, `${barCaret.replace(/\n/g, " ")} / ${barSelection.replace(/\n/g, " ")}`);
  await panel("library").click({ position: { x: 5, y: 200 } });
  await tab("library").click();
  await page.waitForTimeout(500);
  check("context bar shows the panel's actions when a panel has the focus", (await bar.innerText()) !== barSelection, (await bar.innerText()).replace(/\n/g, " "));

  await page.locator('.exo-natural [data-tab-panel^="doc:"]').first().click();
  await page.waitForTimeout(500);
  await page.locator(".exo-natural .cm-content").click({ button: "right" });
  await page.waitForTimeout(500);
  const popup = page.locator(".exo-natural-popup");
  check("right click shows the Spectrum context menu", await popup.isVisible());
  await popup.getByText("右に並べて開く").click();
  await page.waitForTimeout(1000);
  const split = Object.entries(await boxes()).filter(([key]) => key.includes("doc:"));
  check("documents split left and right", split.length === 2 && Math.abs(split[0][1].y - split[1][1].y) < 2, JSON.stringify(split));
  await shot("2-split");

  const ops = async (id, item) => {
    await tab(id).click();
    await page.waitForTimeout(300);
    const group = page.locator(".exo-natural .dv-groupview", { has: page.locator(`[data-tab-panel="${id}"]`) });
    await group.locator("sp-action-menu.exo-natural-ops").click();
    await page.waitForTimeout(500);
    await page.getByRole("menuitem", { name: item }).first().click();
    await page.waitForTimeout(800);
  };
  const groupOf = async (id) => Object.entries(await boxes()).find(([key]) => key.split("+").includes(id));
  await ops("record", "浮かせる");
  check("操作 → 浮かせる floats the panel", (await groupOf("record"))?.[1].floating === true);
  await shot("3-float");
  await ops("record", "ペインに戻す");
  check("操作 → ペインに戻す docks it again", (await groupOf("record"))?.[1].floating === false);
  await ops("record", "左ペインへ移す");
  check("操作 → 左ペインへ移す", (await groupOf("record"))?.[1].x < 100, (await groupOf("record"))?.[0]);
  await ops("record", /まとめる: 『(本棚|注と引用|文書の情報)』/);
  check("操作 → まとめる puts it into the Shelf frame", /references|library|properties/.test((await groupOf("record"))?.[0] ?? ""), (await groupOf("record"))?.[0]);
  await ops("record", "下ペインへ移す");
  const bottom = await groupOf("record");
  check("操作 → 下ペインへ移す", bottom?.[0].split("+").includes("preflight"), bottom?.[0]);
  await ops("record", "このパネルを閉じる");
  check("操作 → このパネルを閉じる", (await tab("record").count()) === 0);
  await page.locator(".exo-natural-status-reset").click();
  await page.waitForTimeout(1500);
  check("配置を初期に戻す brings the panel back and keeps the editor", (await tab("record").count()) === 1 && await page.locator(".exo-natural .cm-content").isVisible());

  await page.waitForTimeout(500);
  const afterReset = await page.evaluate(() => ({
    lines: document.querySelectorAll(".exo-natural .cm-line").length,
    text: document.querySelector(".exo-natural .cm-content")?.textContent?.slice(0, 40),
    hidden: document.querySelector("#editor")?.hidden,
    box: document.querySelector(".exo-natural .cm-content")?.getBoundingClientRect().toJSON(),
    host: document.querySelector(".exo-natural .cm-editor")?.getBoundingClientRect().toJSON()
  }));
  check("the manuscript is still shown after the reset", afterReset.lines > 1 && afterReset.box.height > 50, JSON.stringify(afterReset));
  await shot("3b-reset");

  // A real drag of a panel tab onto the document area must not move it there.
  const doc = await page.locator(".exo-natural .cm-content").boundingBox();
  const from = await tab("outline").boundingBox();
  await page.mouse.move(from.x + 20, from.y + 8);
  await page.mouse.down();
  await page.mouse.move(doc.x + doc.width / 2, doc.y + 200, { steps: 12 });
  await page.mouse.move(doc.x + doc.width / 2 + 5, doc.y + 205, { steps: 4 });
  const hint = await page.locator(".exo-natural-drop-hint").innerText().catch(() => "");
  await shot("4-drag");
  await page.mouse.up();
  await page.waitForTimeout(800);
  check("a panel cannot be dropped into the documents, and says why", !(await groupOf("outline"))?.[0].includes("doc:") && hint.includes("置けません"), `${hint} | ${JSON.stringify(await groupOf("outline"))}`);

  // The bottom pane stays within a third of the documents even when its sash is pulled up.
  const lower = (await groupOf("preflight"))[1];
  await page.mouse.move(lower.x + lower.w / 2, lower.y - 1);
  await page.mouse.down();
  await page.mouse.move(lower.x + lower.w / 2, 120, { steps: 15 });
  await page.mouse.up();
  await page.waitForTimeout(800);
  const after = await boxes();
  const pane = Object.entries(after).find(([key]) => key.includes("preflight"))[1];
  const center = Object.entries(after).find(([key]) => key.includes("doc:"))[1];
  check("the bottom pane is at most a third of the documents", pane.h <= center.h / 3 + 3, `bottom=${Math.round(pane.h)} documents=${Math.round(center.h)}`);

  await page.locator('sp-action-menu.exo-natural-menu[label="表示"]').click();
  await page.waitForTimeout(600);
  await shot("5-view-menu");
  check("表示 menu lists the panels with check marks", await page.getByRole("menuitem", { name: /✓ 本棚/ }).first().isVisible());
  await page.keyboard.press("Escape");

  await page.locator(".exo-natural-inputbar").click();
  const input = page.locator(".command-palette input").first();
  await input.fill("> ukaseru");
  await page.waitForTimeout(600);
  const found = await page.locator(".command-palette").innerText();
  check("the palette finds natural commands by romaji (ukaseru)", found.includes("浮かせる"));
  await input.fill("> haichiwoshokini");
  await page.waitForTimeout(600);
  check("… and haichiwoshokini", (await page.locator(".command-palette").innerText()).includes("配置を初期に戻す"));
  await page.keyboard.press("Escape");

  await page.locator('sp-action-button[aria-label="組版ビュー"]').first().click();
  await page.waitForTimeout(4000);
  const preview = await page.locator("#export-preview").boundingBox();
  check("the typeset view has a visible size", preview !== null && preview.width > 200 && preview.height > 200, JSON.stringify(preview));
  await shot("6-typeset");
  await page.locator('sp-action-button[aria-label="エディタ"]').first().click();
  await page.locator(".exo-natural-topbar sp-action-button", { hasText: "設定" }).click();
  await page.waitForTimeout(1500);
  await shot("7-settings");
  if (errors.length > 0) process.stdout.write(`CONSOLE ${errors.slice(0, 8).join("\nCONSOLE ")}\n`);
} catch (error) {
  failed += 1;
  process.stdout.write(`FAIL smoke stopped: ${error.message}\n`);
  process.stdout.write(`CONSOLE ${(globalThis.__errors ?? []).slice(0, 8).join("\nCONSOLE ")}\n`);
} finally {
  await app?.close().catch(() => undefined);
  await rm(root, { recursive: true, force: true }).catch(() => undefined);
}
process.exitCode = failed === 0 ? 0 : 1;
