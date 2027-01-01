// NTB-01, NTB-02, NTB-03, NTB-04, NTB-05, NTB-08: the bar, the table window and the file buttons.
// Real Electron smoke for natural's manuscript toolbar (specs/natural-toolbar.md, NTB-01, 02, 05) and the file buttons.
// SHOTS=<folder> writes pictures. Usage: npm run build && node test/exo-natural-toolbar-smoke.mjs
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { electronExecutable, mainPath, desktopRoot, firstAppWindow } from "./electron-smoke-launcher.mjs";

const require = createRequire(import.meta.url);
function loadPlaywright() {
  for (const name of ["playwright", "playwright-core"]) {
    try { return require(name); } catch { /* try the next one */ }
  }
  throw new Error("playwright or playwright-core is required: npm install --no-save playwright-core");
}
const { _electron } = loadPlaywright();
let failed = 0;
let passed = 0;
const check = (name, ok, detail = "") => { if (ok) passed += 1; else failed += 1; process.stdout.write(`${ok ? "PASS" : "FAIL"} ${name}${detail && !ok ? ` — ${detail}` : ""}\n`); };

const root = await mkdtemp(path.join(tmpdir(), "maginalia-toolbar-"));
const project = path.join(root, "研究");
const profile = path.join(root, "profile");
await mkdir(project, { recursive: true });
await mkdir(path.join(profile, "settings"), { recursive: true });
await writeFile(path.join(project, "本稿.md"), "---\ntitle: 本稿\ntype: body\n---\n一つ目の段落。\n\n途中の文\n", "utf8");
await writeFile(path.join(project, "二章.md"), "---\ntitle: 二章\ntype: body\n---\n二章の段落。\n", "utf8");
await writeFile(path.join(profile, "settings", "user-settings.json"), JSON.stringify({ version: 1, values: { "maginalia.exo.active": "natural" }, keybindings: { overrides: {} } }), "utf8");
await writeFile(path.join(profile, "first-run-setup.json"), '{"schemaVersion":1,"stage":"complete"}', "utf8");
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const app = await _electron.launch({ executablePath: electronExecutable, cwd: desktopRoot, env, args: [`--user-data-dir=${profile}`, ...(process.env.SHOTS ? ["--force-device-scale-factor=2"] : []), mainPath] });
try {
  const page = await firstAppWindow(app);
  page.setDefaultTimeout(10_000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("dialog", (dialog) => { void dialog.accept().catch(() => undefined); });
  const shot = async (name) => { if (process.env.SHOTS) { await page.waitForTimeout(300); await page.screenshot({ path: path.join(process.env.SHOTS, `toolbar-${name}.png`) }); } };
  await page.waitForSelector("#workbench", { state: "attached", timeout: 60_000 });
  await app.evaluate(({ BrowserWindow, dialog }, folder) => {
    const win = BrowserWindow.getAllWindows()[0];
    win.unmaximize();
    win.setBounds({ x: 0, y: 0, width: 1440, height: 900 });
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
    dialog.showMessageBox = async (...args) => ({ response: args.at(-1).defaultId ?? 0, checkboxChecked: false });
  }, project);
  await page.evaluate(() => window.localStorage.setItem("maginalia.exo.active.v1", "natural"));
  await page.reload();
  const files = page.locator('.exo-natural [data-panel="workspace"]');
  await files.getByRole("button", { name: "Project を開く" }).click();
  await files.locator(".exo-natural-row", { hasText: "本稿" }).first().click();
  const editor = page.locator(".exo-natural .cm-content");
  await editor.waitFor();
  // The window comes up at its own size; ask again now that it is there.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setBounds({ x: 0, y: 0, width: 1440, height: 900 }));
  await page.waitForTimeout(1500);

  const bar = page.locator(".exo-natural-toolbar");
  const tool = (name) => bar.getByRole("button", { name });
  const source = () => page.evaluate(() => { const content = document.querySelector(".exo-natural .cm-content"); return (content.cmTile ?? content.cmView).view.state.doc.toString(); });
  const inEditor = () => page.evaluate(() => document.activeElement?.closest(".cm-content") !== null);
  const visible = () => bar.locator(".exo-natural-tool:visible").evaluateAll((items) => items.map((item) => item.getAttribute("aria-label")));
  /** The words of the open list, without the letters drawn inside the pictures. */
  const words = () => page.locator(".exo-natural-popup > sp-menu > sp-menu-item").evaluateAll((items) => items.map((item) => [...item.childNodes].filter((node) => node.nodeType === 3).map((node) => node.textContent).join("").trim()));
  const line = (text) => editor.locator(".cm-line", { hasText: text }).first();
  const select = async (text) => { await line(text).click(); await page.keyboard.press("Home"); await page.keyboard.press("Shift+End"); await page.waitForTimeout(300); };

  /** The context bar against the frame of the document being edited. */
  const place = () => page.evaluate(() => {
    const row = document.querySelector(".exo-natural-toolbar").getBoundingClientRect();
    const host = document.querySelector("[data-exo-editor-host]");
    const frame = host.closest(".dv-groupview").getBoundingClientRect();
    const buttons = [...document.querySelectorAll(".exo-natural-toolbar .exo-natural-tool")].map((item) => item.getBoundingClientRect()).filter((box) => box.width > 0);
    return {
      width: window.innerWidth, frame: Math.round(frame.width), bar: Math.round(row.width),
      row: buttons.every((box) => box.top >= row.top && box.bottom <= row.bottom && box.right <= row.right),
      inside: row.left >= frame.left && row.right <= frame.right && row.top > frame.top, clear: row.bottom <= host.querySelector(".cm-editor").getBoundingClientRect().top,
      middle: Math.abs((row.left + row.right) / 2 - (frame.left + frame.right) / 2) <= 1
    };
  });
  const good = (at) => at.row && at.inside && at.clear && at.middle;
  const first = await place();
  check("the bar floats inside the middle pane, above the text", good(first), JSON.stringify(first));
  await shot("floating");
  // The files panel has the focus: its own actions.
  await page.locator('.exo-natural [data-tab-panel="workspace"]').click();
  await page.waitForTimeout(500);
  check("with the files panel focused the bar has the panel's actions", await bar.getAttribute("data-mode") === "panel" && await bar.locator('[data-command="maginalia.explorer.newBody"]').isVisible(), await bar.innerText());
  await shot("panel");
  // Room for all of it: the right pane away.
  await page.keyboard.press("Control+Shift+P");
  const palette = page.locator(".command-palette input").first();
  await palette.waitFor();
  await palette.fill("右ペイン");
  await page.waitForTimeout(300);
  await page.keyboard.press("Enter");
  await line("一つ目の段落").click();
  await page.waitForTimeout(800);
  check("back in the manuscript the writing tools stand there again", await bar.getAttribute("data-mode") === "writing", JSON.stringify(await place()));
  const names = await visible();
  check("every button has a Japanese name, and the tooltip says the same", names.every((name) => /[ぁ-んァ-ヶ一-龠]/u.test(name)) && await bar.locator(".exo-natural-tool").evaluateAll((items) => items.every((item) => item.title === item.getAttribute("aria-label"))), JSON.stringify(names));
  check("with room for it every item stands on the row", names.at(-2) === "道具箱" && names.at(-1) === "ほか", JSON.stringify(names));
  check("no 横書き／縦書き, undo or bare > on the row", !names.some((name) => /横書きに|縦書きに|元に戻す|やり直|^>/u.test(name)));
  await shot("wide");

  check("太字 is dim without a selection and does nothing", await tool(/^太字/u).getAttribute("aria-disabled") === "true");
  const before = await source();
  await tool(/^太字/u).click({ force: true });
  check("a dim button leaves the manuscript alone", await source() === before);
  await select("一つ目の段落");
  await tool(/^太字/u).click();
  await page.waitForTimeout(300);
  check("太字 works on the selection and typing stays in the manuscript", (await source()).includes("**一つ目の段落。**") && await inEditor(), await source());
  check("the text is still selected", await page.evaluate(() => window.getSelection().toString().includes("一つ目の段落")), await page.evaluate(() => JSON.stringify([window.getSelection().toString(), window.getSelection().anchorNode?.textContent])));
  await page.keyboard.press("Control+z");

  await line("一つ目の段落").click();
  await tool("注").click();
  await page.waitForTimeout(500);
  const popup = page.locator(".exo-natural-popup");
  check("注 opens a list of 注, 脚注 and 頭注", JSON.stringify(await words()) === JSON.stringify(["注", "脚注", "頭注", "注番号を入れて本文を書く"]), JSON.stringify(await words()));
  await shot("notes");
  await popup.locator("sp-menu-item").nth(1).click();
  await page.waitForTimeout(300);
  check("脚注 of the list writes the footnote", (await source()).includes("^[_"), await source());
  await page.keyboard.press("Control+z");
  await tool("道具箱").click();
  await page.waitForTimeout(400);
  check("道具箱 has the era conversion", (await words()).includes("和暦・西暦の換算…"));
  await page.keyboard.press("Escape");
  check("Escape closes the list and returns to the manuscript", await popup.count() === 0 && await inEditor());

  // The formats (NTB-03): on, off again, and one undo each.
  const original = await source();
  for (const [name, made] of [[/^打ち消し線/u, "~~途中の文~~"], [/^下線/u, "<u>途中の文</u>"], [/^ハイライト/u, "==途中の文=="]]) {
    await select("途中の文");
    await tool(name).click();
    await page.waitForTimeout(300);
    const on = await source();
    await tool(name).click();
    await page.waitForTimeout(300);
    const off = await source();
    await page.keyboard.press("Control+z");
    await page.waitForTimeout(200);
    const back = await source();
    await page.keyboard.press("Control+z");
    await page.waitForTimeout(200);
    check(`${made} goes on and off, one undo each`, on === original.replace("途中の文", made) && off === original && back === on && await source() === original, JSON.stringify([on, off, back, await source()]));
  }
  await select("途中の文");
  await tool(/^太字/u).click(); await page.waitForTimeout(200);
  await tool(/^ハイライト/u).click(); await page.waitForTimeout(200);
  const both = await source();
  await tool("書式を消す").click();
  await page.waitForTimeout(300);
  check("書式を消す takes off the marks and leaves the words", both.includes("==**途中の文**==") && await source() === original, JSON.stringify([both, await source()]));
  for (let press = 0; press < 3; press += 1) { await page.keyboard.press("Control+z"); await page.waitForTimeout(200); }
  const fromList = async (name) => { await tool("箇条書きの一覧").click(); await page.waitForTimeout(400); await popup.locator("sp-menu-item", { hasText: name }).click(); await page.waitForTimeout(400); };
  await line("途中の文").click();
  await page.keyboard.press("End");
  await fromList("区切り線");
  await page.keyboard.type("終わり");
  await fromList("チェックリスト");
  check("区切り線 has blank lines around it, and チェックリスト marks the line", (await source()).includes("途中の文\n\n---\n\n- [ ] 終わり"), await source());
  await line("一つ目の段落").click();
  await page.waitForTimeout(400);
  check("the writing view shows the box and the rule (and the one that opens the properties)", await editor.locator(".cm-md-task").count() === 1 && await editor.locator(".cm-md-hr-rule").count() === 2);
  await shot("formats");
  for (let press = 0; press < 8 && await source() !== original; press += 1) { await page.keyboard.press("Control+z"); await page.waitForTimeout(200); }
  check("undo returns to the start", await source() === original, await source());

  // The toolbox (NTB-04).
  const toolbox = async (name) => { await tool("道具箱").click(); await page.waitForTimeout(400); await popup.locator("sp-menu-item", { hasText: name }).click({ force: true }); await page.waitForTimeout(400); };
  await line("途中の文").click();
  await tool("道具箱").click();
  await page.waitForTimeout(400);
  const dim = await popup.locator("sp-menu-item").evaluateAll((items) => items.map((item) => [item.textContent.trim(), item.disabled]));
  check("without a selection the toolbox items are dim, but for the era conversion", dim.length === 7 && dim.every(([name, off]) => off === !name.includes("和暦")), JSON.stringify(dim));
  await shot("toolbox");
  await page.keyboard.press("Escape");
  for (const [name, typed, made] of [["全角にする", "ABC 123", "ＡＢＣ １２３"], ["余分な空白をまとめる", "ａ   ｂ", "ａ ｂ"], ["空白をすべて削除", "日 本 Big Cat", "日本Big Cat"]]) {
    await select("途中の文");
    await page.keyboard.insertText(typed);
    await page.waitForTimeout(200);
    await select(typed.slice(0, 3));
    await toolbox(name);
    const after = await source();
    await page.keyboard.press("Control+z");
    await page.waitForTimeout(200);
    const undone = await source();
    await page.keyboard.press("Control+z");
    await page.waitForTimeout(200);
    check(`${name}: ${typed} becomes ${made}, one undo`, after === original.replace("途中の文", made) && undone === original.replace("途中の文", typed) && await source() === original, JSON.stringify([after, undone, await source()]));
  }
  await line("一つ目の段落").click();
  await page.keyboard.press("Home");
  for (let step = 0; step < 2; step += 1) await page.keyboard.press("Shift+ArrowDown");
  await page.keyboard.press("Shift+End");
  await page.waitForTimeout(300);
  await toolbox("空行を削除");
  check("空行を削除 takes the empty line", (await source()).includes("一つ目の段落。\n途中の文"), await source());
  await toolbox("行を結合");
  check("行を結合 makes one line of the two", (await source()).includes("一つ目の段落。途中の文"), await source());
  for (let press = 0; press < 2; press += 1) { await page.keyboard.press("Control+z"); await page.waitForTimeout(200); }
  check("two undos bring both lines back", await source() === original, await source());

  // The table window.
  const table = page.locator(".exo-natural-table-window");
  const fields = () => table.locator("input").evaluateAll((items) => items.map((item) => item.value));
  await line("途中の文").click();
  await page.keyboard.press("Home");
  await page.keyboard.press("ArrowRight"); await page.keyboard.press("ArrowRight");
  await tool(/^表/u).click();
  check("表 opens the window at 3 × 3", JSON.stringify(await fields()) === '["3","3"]', JSON.stringify(await fields()));
  await table.locator('[data-columns="4"]').nth(4).hover();
  check("the squares write the numbers", JSON.stringify(await fields()) === '["4","5"]', JSON.stringify(await fields()));
  await shot("table");
  const insert = table.getByRole("button", { name: "挿入" });
  for (const [columns, rows, word] of [["21", "3", "列は"], ["3", "1", "行は"], ["あ", "3", "数字"]]) {
    await table.locator("input").nth(0).fill(columns);
    await table.locator("input").nth(1).fill(rows);
    check(`${columns} × ${rows} cannot be inserted, and the reason is shown`, await insert.isDisabled() && (await table.locator(".exo-natural-table-reason").textContent()).includes(word));
  }
  await shot("table-reason");
  await table.locator('[data-columns="3"]').nth(3).click();
  await page.waitForTimeout(500);
  const made = "途中\n\n|  |  |  |\n| --- | --- | --- |\n|  |  |  |\n|  |  |  |\n|  |  |  |\n\nの文";
  check("a click on column 3, row 4 puts an empty table with blank lines around it", (await source()).includes(made), await source());
  await page.keyboard.type("甲");
  await page.waitForTimeout(400);
  check("the caret is in the first cell", /途中\n\n\| ?甲 ?\|/u.test(await source()), await source());
  await shot("table-made");
  for (let press = 0; press < 5 && (await source()).includes("| ---"); press += 1) { await page.keyboard.press("Control+z"); await page.waitForTimeout(200); if (!(await source()).includes("甲")) break; }
  await editor.focus();
  if ((await source()).includes("| ---")) { await page.keyboard.press("Control+z"); await page.waitForTimeout(200); }
  check("one undo takes the table away", (await source()).includes("途中の文") && !(await source()).includes("| ---"), await source());

  // All of it with the keyboard.
  await tool("見出し 2").focus();
  await page.keyboard.press("End");
  check("End goes to ほか", await page.evaluate(() => document.activeElement?.getAttribute("aria-label")) === "ほか");
  await page.keyboard.press("Home");
  await page.keyboard.press("ArrowRight");
  check("the arrows go from button to button", (await page.evaluate(() => document.activeElement?.getAttribute("aria-label")))?.startsWith("見出し 2") === true);
  check("the row is one stop of Tab", await bar.locator('.exo-natural-tool[tabindex="0"]').count() === 1);
  await line("途中の文").click();
  await page.keyboard.press("End");
  await tool(/^表/u).focus();
  await page.keyboard.press("Enter");
  await page.waitForTimeout(200);
  await page.keyboard.press("ArrowRight"); await page.keyboard.press("ArrowDown");
  check("the arrows choose the size", JSON.stringify(await fields()) === '["4","4"]', JSON.stringify(await fields()));
  await page.keyboard.press("Escape");
  check("Escape closes the window and returns to the manuscript", await table.count() === 0 && await inEditor());
  await tool(/^表/u).focus();
  await page.keyboard.press("Enter");
  await page.waitForTimeout(200);
  await page.keyboard.press("Tab"); await page.keyboard.press("Tab");
  await page.keyboard.type("2"); await page.keyboard.press("Tab"); await page.keyboard.type("2");
  const typed = await fields();
  await page.keyboard.press("Enter");
  await page.waitForTimeout(400);
  check("numbers and Enter insert it too", (await source()).includes("|  |  |\n| --- | --- |\n|  |  |") , `${JSON.stringify(typed)} ${await source()}`);
  await page.keyboard.press("Control+z");

  // Narrow: still one row, nothing over the text, the rest behind ほか.
  await app.evaluate(({ BrowserWindow }) => { const win = BrowserWindow.getAllWindows()[0]; win.setMinimumSize(400, 400); win.setBounds({ x: 0, y: 0, width: 880, height: 700 }); });
  await page.waitForTimeout(1000);
  const narrow = await place();
  check("at 880 it is one row above the text", narrow.width <= 880 && good(narrow), JSON.stringify(narrow));
  await shot("880");
  for (const width of [880, 520]) {
    await app.evaluate(({ BrowserWindow }, value) => BrowserWindow.getAllWindows()[0].setBounds({ x: 0, y: 0, width: value, height: 700 }), width);
    await page.waitForTimeout(800);
    const shown = await visible();
    await tool("ほか").click();
    await page.waitForTimeout(400);
    const rest = await words();
    const all = [...shown.map((name) => name.replace(/[（…].*$/u, "")), ...rest.map((name) => name.replace(/[（…].*$/su, "").trim())];
    check(`at ${width} every item is on the row or behind ほか`, ["見出し 2", "コメント", "太字", "表", "画像"].every((name) => all.some((other) => other.startsWith(name))) && all.some((other) => other.startsWith("道具箱")), JSON.stringify([shown, rest]));
    if (width === 520) await shot("520-more");
    await page.keyboard.press("Escape");
  }
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setBounds({ x: 0, y: 0, width: 1440, height: 900 }));
  await page.waitForTimeout(800);

  // Two documents side by side: the one being edited gets it.
  await files.locator(".exo-natural-row", { hasText: "二章" }).first().click();
  await page.waitForTimeout(1200);
  await editor.click({ button: "right" });
  await popup.getByText("右に並べて開く").click();
  await page.waitForTimeout(1200);
  await line("二章の段落").click();
  await tool("見出し 2").click();
  await page.waitForTimeout(400);
  check("when split, the side being edited gets it", (await source()).includes("## 二章の段落。"), await source());
  await shot("split");

  check("when split, the bar stands over the side being edited", good(await place()), JSON.stringify(await place()));

  // On a quotation and on an image: what can be done with it.
  await page.keyboard.press("End");
  for (const [mark, mode, command, name] of [
    ['<!-- maginalia:quote-ref v1 {"annotationId":"smoke","quoteId":"smoke"} -->', "quotation", "maginalia.quote.toggleDisplay", "quotation"],
    ["![[図.png]]", "image", "maginalia.editor.setImageSize", "image"]
  ]) {
    await page.keyboard.press("Control+End");
    await page.keyboard.insertText(`\n\n${mark}`);
    await page.keyboard.press("ArrowLeft");
    await page.waitForTimeout(500);
    check(`on a ${name} the bar has its own actions`, await bar.getAttribute("data-mode") === mode && await bar.locator(`[data-command="${command}"]`).count() === 1 && !/[a-z]{3}/iu.test((await bar.innerText()).replaceAll("PNG", "")), `${await bar.getAttribute("data-mode")} ${await bar.innerText()}`);
    await shot(name);
  }
  await line("二章の段落").click();
  await page.waitForTimeout(500);
  check("and the writing tools again back in the text", await bar.getAttribute("data-mode") === "writing");
  await page.keyboard.press("Control+Shift+P");
  await palette.waitFor();
  await palette.fill("プレビュー（読み取り専用）");
  await page.waitForTimeout(300);
  await page.keyboard.press("Enter");
  await page.waitForTimeout(1500);
  check("the bar is away while a reading view covers the manuscript", !await bar.isVisible());

  // The file buttons.
  const pictures = files.locator(".exo-natural-panel-pictures button");
  const labels = await pictures.evaluateAll((items) => items.map((item) => [item.title, item.getAttribute("aria-label"), item.textContent.trim()]));
  check("the file buttons are pictures named by their tooltip", labels.length >= 5 && labels.every(([title, name, text]) => title !== "" && title === name && text === ""), JSON.stringify(labels));
  await (await files.elementHandle()).screenshot({ path: process.env.SHOTS ? path.join(process.env.SHOTS, "toolbar-files.png") : path.join(root, "files.png") });
  check("no page error", errors.length === 0, errors.join(" / "));
} catch (error) {
  check("ran to the end", false, error.stack);
} finally {
  await app.evaluate(({ app: electronApp }) => electronApp.exit(0)).catch(() => undefined);
  await app.close().catch(() => undefined);
  await rm(root, { recursive: true, force: true, maxRetries: 5 }).catch(() => undefined);
}
process.stdout.write(`${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
