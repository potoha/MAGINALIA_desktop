// NTB-01: the bar follows the focused panel.
// 仕様: WBN-08, WBN-09, WBN-10, WBN-13
// Real Electron smoke for natural's dock (N3), mouse only after opening the Project: panels, split, float, dock,
// combine, reset, drop rules (a panel cannot enter the documents), bottom pane height, undo button, context bar.
// Usage: npm run build && node test/exo-natural-dock-smoke.mjs [--shots <dir>]
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { acceptQuestions, electronExecutable, mainPath, desktopRoot, firstAppWindow } from "./electron-smoke-launcher.mjs";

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
  await writeFile(path.join(project, "付録.md"), "# 付録\n\n付けたりの文。\n", "utf8");
  const profile = path.join(root, "profile");
  await mkdir(profile, { recursive: true });
  await writeFile(path.join(profile, "first-run-setup.json"), `${JSON.stringify({ schemaVersion: 1, stage: "complete" })}\n`, "utf8");
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({ executablePath: electronExecutable, cwd: desktopRoot, env, args: [`--user-data-dir=${profile}`, mainPath] });
  const page = await firstAppWindow(app);
  const errors = globalThis.__errors = [];
  page.on("console", (message) => { if (message.type() === "error" || /natural/.test(message.text())) errors.push(message.text()); });
  page.on("pageerror", (error) => errors.push(error.message));
  await acceptQuestions(page);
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

  // The 2px underline is the tab's bottom border: a tab taller than its strip has it cut off. With a fractional display
  // scale (125 %) Chromium rounds a border down to whole device pixels, so 2px may read as 1.6px.
  const cutTabs = () => page.evaluate(() => [...document.querySelectorAll(".exo-natural .dv-active-tab .exo-natural-tab")].filter((element) => {
    const strip = element.closest(".dv-tabs-and-actions-container").getBoundingClientRect();
    const box = element.getBoundingClientRect();
    return box.top < strip.top - 0.5 || box.bottom > strip.bottom + 0.5 || Number.parseFloat(getComputedStyle(element).borderBottomWidth) < 2 - 1 / devicePixelRatio;
  }).map((element) => element.dataset.tabPanel));
  check("the underline of every selected tab is inside its strip", (await cutTabs()).length === 0, JSON.stringify(await cutTabs()));
  await page.evaluate(() => document.documentElement.setAttribute("data-exo-scale", "large"));
  await page.waitForTimeout(300);
  check("the underline is inside the strip at the large size", (await cutTabs()).length === 0, JSON.stringify(await cutTabs()));
  await page.evaluate(() => document.documentElement.setAttribute("data-exo-scale", "medium"));
  await page.waitForTimeout(300);
  check("the frame without a document has no 閉じる", (await tab("doc:none").count()) === 1 && !await tab("doc:none").locator(".exo-natural-tab-close").isVisible());

  await page.locator("sp-action-menu.exo-natural-export").click();
  await page.waitForTimeout(500);
  check("書き出す entries are disabled while no document is open", await page.getByRole("menuitem", { name: "PDF にする" }).first().getAttribute("disabled") !== null);
  await page.keyboard.press("Escape");

  await panel("workspace").getByRole("button", { name: "Project を開く" }).click();
  await panel("workspace").getByText("本稿.md").click({ timeout: 15_000 });
  await page.waitForTimeout(1500);
  await panel("workspace").getByText("メモ.md").click();
  await page.waitForTimeout(1500);
  await page.locator('.exo-natural [data-tab-panel^="doc:"]').first().click();
  await page.waitForTimeout(1000);
  check("two documents open as tabs with the editor inside", (await page.locator('.exo-natural [data-tab-panel^="doc:"]').count()) === 2 && await page.locator(".exo-natural .cm-content").isVisible(),
    JSON.stringify([await page.locator('.exo-natural [data-tab-panel^="doc:"]').allInnerTexts(), await page.locator(".exo-natural .cm-content").count(), await page.locator(".exo-natural-status-save").innerText(), await page.locator(".exo-natural-status-problem").textContent()]));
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

  const bold = page.locator('.exo-natural-toolbar [data-command="maginalia.editor.toggleBold"]');
  const off = () => bold.getAttribute("aria-disabled");
  await page.locator(".exo-natural .cm-content").click();
  await page.waitForTimeout(500);
  const caret = await off();
  await page.keyboard.press("Control+Home"); await page.keyboard.press("Shift+End");
  await page.waitForTimeout(500);
  check("太字 of the toolbar is dim without a selection and usable with one", caret === "true" && await off() === "false", `${caret} / ${await off()}`);
  const bar = page.locator(".exo-natural-toolbar");
  await tab("library").click();
  await page.waitForTimeout(500);
  check("the context bar shows the panel's own actions while a panel has the focus", await bar.getAttribute("data-mode") === "panel" && (await bar.innerText()).includes("本棚"), (await bar.innerText()).replace(/\n/g, " "));
  await page.locator(".exo-natural .dv-groupview", { has: page.locator('[data-tab-panel="library"]') }).locator("sp-action-menu.exo-natural-ops").click();
  await page.waitForTimeout(500);
  check("操作 begins with the panel's own actions", await page.locator("sp-action-menu.exo-natural-ops sp-menu-item[data-command]:visible").count() > 0);
  await page.keyboard.press("Escape");

  await page.locator('.exo-natural [data-tab-panel^="doc:"]').first().click();
  await page.waitForTimeout(500);
  check("and the writing tools again back in the document", await bar.getAttribute("data-mode") === "writing" && await bold.isVisible());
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

  const statusBar = await page.locator(".exo-natural-statusbar").innerText();
  check("… and the drag is not taken for a dropped image", !/image|画像/.test(statusBar), statusBar.replace(/\n/g, " "));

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

  // Regressions. They come before the settings tab is opened: 閉じる on a document tab closes that first.
  const fresh = async () => { await page.locator(".exo-natural-status-reset").click(); await page.waitForTimeout(1200); };
  const docTabs = () => page.locator('.exo-natural [data-tab-panel^="doc:"]');
  const closer = page.locator('.exo-natural-tab[data-tab-panel^="doc:"] .exo-natural-tab-close:visible').first();
  check("a document tab closes with a ×, named 閉じる", (await closer.innerText()).trim() === "" && await closer.locator("svg").count() === 1
    && await closer.getAttribute("title") === "閉じる" && (await closer.getAttribute("aria-label")).endsWith("を閉じる"));
  const closeTab = async (id) => { await tab(id).click(); await page.waitForTimeout(500); await tab(id).locator(".exo-natural-tab-close").click(); await page.waitForTimeout(1200); };
  const editorIn = () => page.evaluate(() => document.querySelector(".exo-natural .cm-content")?.closest("[data-document-panel]")?.getAttribute("data-document-panel") ?? null);
  const editorText = () => page.evaluate(() => document.querySelector(".exo-natural .cm-content")?.textContent ?? "");
  const tabIds = () => docTabs().evaluateAll((all) => all.map((entry) => entry.getAttribute("data-tab-panel")));
  const openFile = async (name) => { await panel("workspace").getByText(name).click(); await page.waitForTimeout(1500); };
  const viewMenu = async (item) => {
    await page.locator('sp-action-menu.exo-natural-menu[label="表示"]').click();
    await page.waitForTimeout(500);
    await page.getByRole("menuitem", { name: item }).first().click();
    await page.waitForTimeout(800);
  };
  const splitMenu = async (item) => {
    await page.locator(".exo-natural .cm-content").click({ button: "right" });
    await page.waitForTimeout(500);
    await popup.getByText(item).click();
    await page.waitForTimeout(1200);
  };

  // 3: a hidden pane keeps its own side.
  await fresh();
  await viewMenu(/右ペイン/);
  await viewMenu(/左ペイン/);
  await viewMenu(/右ペイン/);
  const width = async (id) => (await groupOf(id))?.[1].w ?? -1;
  check("a hidden right pane comes back after the left pane was hidden", await width("library") > 50 && await width("workspace") < 1, `library=${await width("library")} workspace=${await width("workspace")}`);
  await viewMenu(/左ペイン/);
  check("… and so does the left pane", await width("workspace") > 50 && (await groupOf("workspace"))?.[1].x < 100, `workspace=${await width("workspace")}`);

  // 1: split a single document, close the original, switch.
  await fresh();
  let ids = await tabIds();
  const other = ids.find((id) => id !== null);
  if (ids.length > 1) await closeTab(ids.at(-1));
  ids = await tabIds();
  const first = ids[0];
  await splitMenu("右に並べて開く");
  check("splitting a lone document makes a second view", (await tabIds()).includes(`${first}~2`), JSON.stringify(await tabIds()));
  await closeTab(first);
  check("closing the original view leaves the editor in the other one", await editorIn() === `${first}~2` && await page.locator(".exo-natural .cm-content").isVisible(), `${await editorIn()} ${other}`);
  const firstText = await editorText();
  const [firstFile, otherFile] = firstText.includes("走り書き") ? ["メモ.md", "本稿.md"] : ["本稿.md", "メモ.md"];
  // The live preview hides marks such as "#" away from the cursor, so compare which document it is, not the raw text.
  const isFirst = async () => (await editorText()).includes("走り書き") === firstText.includes("走り書き");
  await openFile(otherFile);
  const second = (await tabIds()).find((id) => id !== `${first}~2`);
  await tab(second).click();
  await page.waitForTimeout(1200);
  check("another document gets the editor in its own tab", await editorIn() === second && (await isFirst()) === false, `${await editorIn()}`);
  await tab(`${first}~2`).click();
  await page.waitForTimeout(1200);
  check("switching tabs puts the editor back in the remaining view", await editorIn() === `${first}~2` && await isFirst(), `${await editorIn()}`);
  await tab(second).click();
  await page.waitForTimeout(1200);
  await openFile(firstFile);
  check("opening the first document from the list shows it in its remaining view, not in the other tab", await editorIn() === `${first}~2` && await isFirst(), `${await editorIn()}`);

  // 4 + 5: the bottom pane against split documents.
  await fresh();
  const span = async () => {
    const all = Object.entries(await boxes());
    const docs = all.filter(([key]) => key.includes("doc:")).map(([, box]) => box);
    const bottomPane = all.find(([key]) => key.split("+").includes("preflight"))?.[1];
    return {
      x: Math.min(...docs.map((box) => box.x)), right: Math.max(...docs.map((box) => box.x + box.w)),
      h: Math.max(...docs.map((box) => box.y + box.h)) - Math.min(...docs.map((box) => box.y)), count: docs.length, bottom: bottomPane
    };
  };
  const pullSash = async () => {
    const lowerBox = (await groupOf("preflight"))[1];
    await page.mouse.move(lowerBox.x + lowerBox.w / 2, lowerBox.y - 1);
    await page.mouse.down();
    await page.mouse.move(lowerBox.x + lowerBox.w / 2, 120, { steps: 15 });
    await page.mouse.up();
    await page.waitForTimeout(800);
  };
  await splitMenu("右に並べて開く");
  await ops("preflight", "このパネルを閉じる");
  const widths = async () => Object.entries(await boxes())
    .filter(([key]) => /(^|\+)(workspace|library)(\+|$)|doc:/.test(key)).map(([key, box]) => [key, Math.round(box.w)]).sort();
  const widthsBefore = await widths();
  await viewMenu(/書き出し前のチェック/);
  const widthsAfter = await widths();
  check("recreating the bottom pane keeps the side and document widths", widthsBefore.length === 4 && widthsBefore.every(([key, w], index) => widthsAfter[index]?.[0] === key && Math.abs(widthsAfter[index][1] - w) <= 2), `${JSON.stringify(widthsBefore)} -> ${JSON.stringify(widthsAfter)}`);
  let measured = await span();
  check("a recreated bottom pane spans all the side-by-side documents, and only them", measured.count === 2 && Math.abs(measured.bottom.x - measured.x) < 4 && Math.abs(measured.bottom.x + measured.bottom.w - measured.right) < 4, JSON.stringify(measured));
  await pullSash();
  measured = await span();
  check("a recreated bottom pane is still at most a third", measured.bottom.h <= measured.h / 3 + 3, JSON.stringify(measured));
  await fresh();
  await splitMenu("下に並べて開く");
  await pullSash();
  measured = await span();
  check("with documents above one another the limit is a third of the whole area", measured.count === 2 && measured.bottom.h <= measured.h / 3 + 3 && measured.bottom.h > measured.h / 5, JSON.stringify(measured));

  await ops("outline", "このパネルを閉じる");
  await ops("workspace", "このパネルを閉じる");
  await viewMenu(/ファイル$/);
  const column = await groupOf("workspace");
  const around = await span();
  check("a recreated side pane is a full-height column beside all the documents", column?.[1].x < 4 && column?.[1].h > around.h - 4 && around.x >= column?.[1].w - 4, `${JSON.stringify(column)} ${JSON.stringify(around)}`);

  await fresh();
  await ops("preflight", "このパネルを閉じる");
  const dockBox = await page.locator(".exo-natural-dock").boundingBox();
  const source = await tab("outline").boundingBox();
  await page.mouse.move(source.x + 20, source.y + 8);
  await page.mouse.down();
  await page.mouse.move(dockBox.x + dockBox.width / 2, dockBox.y + dockBox.height - 4, { steps: 12 });
  await page.mouse.move(dockBox.x + dockBox.width / 2 + 4, dockBox.y + dockBox.height - 3, { steps: 4 });
  await page.mouse.up();
  await page.waitForTimeout(800);
  const dropped = await groupOf("outline");
  check("dropping on the outer bottom edge makes no full-width pane", dropped?.[1].w < dockBox.width - 100, JSON.stringify(dropped));

  // 2: an autosave that fails is shown in the footer. Change the file behind the app's back, then type.
  await fresh();
  const shownText = await editorText();
  const changedFile = path.join(project, shownText.includes("走り書き") ? "メモ.md" : "本稿.md");
  const beforeChange = await readFile(changedFile);
  await writeFile(changedFile, "# 外で書き換えた\n", "utf8");
  await page.locator(".exo-natural .cm-content").click();
  await page.keyboard.type("保存できない文");
  await page.waitForTimeout(3500);
  const footer = await page.locator(".exo-natural-status-save").innerText();
  const coreStatus = await page.locator("#document-status").textContent();
  check("the footer shows the autosave failure", footer === coreStatus && !/^(Saved|Modified|Saving.*)$/.test(footer), `footer=${footer} core=${coreStatus}`);
  // Put the file back and save, or the unsaved document keeps the app from quitting.
  await writeFile(changedFile, beforeChange);
  await page.locator(".exo-natural .cm-content").click();
  await page.keyboard.type("。");
  await page.waitForTimeout(3000);
  // Opening a document that is not open yet, from the list alone (no tab click): the editor follows it, and what is
  // typed goes into that file.
  await fresh();
  const filesBefore = await Promise.all(["本稿.md", "メモ.md"].map((name) => readFile(path.join(project, name), "utf8")));
  await openFile("付録.md");
  const opened = await page.evaluate(() => {
    const frame = document.querySelector(".exo-natural .cm-content")?.closest("[data-document-panel]")?.getAttribute("data-document-panel");
    return {
      tab: document.querySelector(`.exo-natural [data-tab-panel="${frame}"] .exo-natural-tab-title`)?.textContent ?? "",
      text: document.querySelector(".exo-natural .cm-content")?.textContent ?? "",
      typing: document.activeElement?.closest(".cm-content") !== null
    };
  });
  check("a file opened from the list gets the editor in its own frame", opened.tab.startsWith("付録.md") && opened.text.includes("付けたり") && opened.typing, JSON.stringify(opened));
  await page.keyboard.type("追記甲");
  await page.waitForTimeout(3000);
  const added = await readFile(path.join(project, "付録.md"), "utf8");
  const filesAfter = await Promise.all(["本稿.md", "メモ.md"].map((name) => readFile(path.join(project, name), "utf8")));
  check("… and typing without a click goes into that file only", added.includes("追記甲") && filesAfter.every((text, index) => text === filesBefore[index]), JSON.stringify(added));

  await fresh();
  await page.locator('sp-action-button[aria-label="印刷ビュー"]').first().click();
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
  // An app that will not quit (unsaved work) must not be left running.
  const stuck = setTimeout(() => { app?.process().kill(); }, 30_000);
  await app?.close().catch(() => undefined);
  clearTimeout(stuck);
  await rm(root, { recursive: true, force: true }).catch(() => undefined);
}
process.exitCode = failed === 0 ? 0 : 1;
