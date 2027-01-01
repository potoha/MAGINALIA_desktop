// MPV-01, MPV-02, MPV-03, MPV-04, MPV-05, MPV-06
// Real Electron smoke for the read-only side view (MPV, specs/multi-project.md §4): Project 甲 is open and 乙 is looked
// at. Both hold a 本文.md, an assets/図.png and a Synced Block source of the same names with different contents. Every
// step that could write is done with the real mouse and keyboard, and 乙 is compared byte for byte (times included).
// SHOTS=<folder> writes pictures. Usage: npm run build && node test/reference-view-smoke.mjs
import { mkdir, mkdtemp, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { electronExecutable, mainPath, desktopRoot, firstAppWindow } from "./electron-smoke-launcher.mjs";

const require = createRequire(import.meta.url);
const { _electron } = require("playwright-core");
const sharp = require("sharp");
let failed = 0;
const check = (name, ok, detail = "") => { if (!ok) failed += 1; process.stdout.write(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}\n`); };

const root = await mkdtemp(path.join(tmpdir(), "maginalia-reference-view-"));
const desk = path.join(root, "机");
const picture = (color) => sharp({ create: { width: 80, height: 40, channels: 3, background: color } }).png().toBuffer();
const pictures = { 甲: await picture("#3355cc"), 乙: await picture("#cc5533") };
const folder = (name) => path.join(root, `${name}の研究`);
await mkdir(desk);
for (const name of ["甲", "乙"]) {
  await mkdir(path.join(folder(name), "assets"), { recursive: true });
  await mkdir(path.join(folder(name), "資料"));
  await writeFile(path.join(folder(name), "本文.md"), `# ${name}の章\n\n${name}だけの一文。\n\n![[assets/図.png]]\n\n<!-- maginalia:synced-block v1 {"target":"資料/共通.md"} -->\n\n[[資料/メモ.md]]\n`);
  await writeFile(path.join(folder(name), "資料", "共通.md"), `# 共通\n\n${name}の同期ブロック。\n`);
  await writeFile(path.join(folder(name), "資料", "メモ.md"), `# メモ\n\n${name}のメモ。\n`);
  await writeFile(path.join(folder(name), "assets", "図.png"), pictures[name]);
}
const photo = path.join(root, "photo.png"); // Chromium in a C locale cannot take a non-ASCII path here.
await writeFile(photo, await picture("#118844"));

async function snapshot(name) {
  const entries = (await readdir(folder(name), { recursive: true })).sort();
  return JSON.stringify(await Promise.all(entries.map(async (entry) => {
    const info = await stat(path.join(folder(name), entry));
    return info.isDirectory() ? [entry] : [entry, info.mtimeMs, (await readFile(path.join(folder(name), entry))).toString("base64")];
  })));
}
const textOf = (name, file = "本文.md") => readFile(path.join(folder(name), file), "utf8");

const profile = path.join(root, "profile");
await mkdir(path.join(profile, "settings"), { recursive: true });
await writeFile(path.join(profile, "first-run-setup.json"), '{"schemaVersion":1,"stage":"complete"}', "utf8");
const chooseScreen = (id) => writeFile(path.join(profile, "settings", "user-settings.json"), JSON.stringify({ version: 1, values: { "maginalia.exo.active": id }, keybindings: { overrides: {} } }), "utf8");
await chooseScreen("natural");
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const app = await _electron.launch({ executablePath: electronExecutable, cwd: desktopRoot, env, args: [`--user-data-dir=${profile}`, mainPath] });
const page = await firstAppWindow(app);
page.setDefaultTimeout(8000);
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));

async function until(probe, ms = 8000) {
  for (let waited = 0; waited < ms; waited += 100) { if (await probe()) return true; await page.waitForTimeout(100); }
  return false;
}
const shot = (name) => (process.env.SHOTS ? page.screenshot({ path: path.join(process.env.SHOTS, `${name}.png`) }) : Promise.resolve());
const pick = (picked) => app.evaluate(({ dialog }, target) => {
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [target] });
  dialog.showMessageBox = async (...args) => ({ response: args.at(-1).defaultId ?? 0, checkboxChecked: false });
}, picked);
const size = (width, height) => app.evaluate(({ BrowserWindow }, bounds) => { const win = BrowserWindow.getAllWindows()[0]; win.unmaximize(); win.setBounds({ x: 0, y: 0, ...bounds }); }, { width, height });
const files = page.locator('.exo-natural [data-panel="workspace"]');
const row = (name) => files.locator('[role="treeitem"]').filter({ has: page.locator(".exo-natural-row-label").getByText(name, { exact: true }) });
const button = (name) => files.getByRole("button", { name, exact: true });
const editor = page.locator("#editor .cm-content").first();
const frame = page.locator(".reference-view");
const body = frame.locator(".reference-view-body");
const picker = page.locator("dialog.reference-picker[open]");
const inFrame = (name) => frame.getByRole("button", { name, exact: true });
async function choose(project, file) {
  await picker.waitFor();
  await picker.locator("select").selectOption({ label: `${project}の研究` });
  await picker.getByRole("button", { name: file, exact: true }).click();
  await frame.waitFor();
}
async function palette(words) {
  await page.keyboard.press("Control+Shift+P");
  const input = page.locator(".command-palette input").first();
  await input.fill(words);
  await page.waitForTimeout(250);
  await page.keyboard.press("Enter");
}

try {
  await page.waitForSelector("#workbench", { state: "attached", timeout: 60_000 });
  await page.waitForTimeout(1500);
  await page.evaluate(() => window.localStorage.setItem("maginalia.exo.active.v1", "natural"));
  await page.reload();
  await page.waitForSelector(".exo-natural .dv-dockview", { timeout: 30_000 });
  await size(1500, 940);
  await page.waitForTimeout(800);

  // ------------------------------------------------------------ a Research Table with 甲 and 乙
  await pick(desk);
  await palette("Create Research Table");
  const naming = page.locator("dialog.core-name-dialog[open]");
  await naming.locator('[data-field="title"]').fill("わたしの机");
  await naming.locator("button[type=submit]").click();
  await page.locator('[data-tab-panel="workspace"]').first().click();
  await button("今ある Project を加える…").waitFor();
  const marker = (await readdir(desk, { recursive: true })).find((name) => name.endsWith(".magi"));
  const deskId = /id = (\S+)/u.exec(await readFile(path.join(desk, marker), "utf8"))[1];
  for (const [index, name] of ["乙", "甲"].entries()) {
    await writeFile(path.join(folder(name), "project.magi"), `version = 1\ntype = project\nid = 3f2a1c4e-1111-4111-8111-11111111111${index}\nparent = ${deskId}\n`);
    await pick(folder(name));
    await button("今ある Project を加える…").click();
    if (!(await until(() => row("本文.md").isVisible(), 3000))) await row(`${name}の研究`).click();
    await row("本文.md").waitFor();
    if (name === "乙") { await files.locator(".exo-natural-file-back").click(); await button("今ある Project を加える…").waitFor(); }
  }
  await row("本文.md").click();
  await until(async () => (await editor.innerText()).includes("甲だけの一文"));
  await page.waitForTimeout(1000);
  const remembered = async () => JSON.stringify(await Promise.all((await readdir(profile)).filter((name) => /project.*\.json$/u.test(name)).sort().map(async (name) => [name, await readFile(path.join(profile, name), "utf8")])));
  const rememberedBefore = await remembered();
  const before = await snapshot("乙");
  const tabs = () => page.locator("#document-tabs [role=tab]").allTextContents();
  const tabsBefore = JSON.stringify(await tabs());

  // ------------------------------------------------------------ MPV-01, MPV-02, MPV-03: choosing and reading
  await button("別の Project の文書を見る…").click();
  await picker.waitFor();
  const offered = await picker.locator("select option").allTextContents();
  check("the picker offers 乙 and not the open 甲", JSON.stringify(offered) === '["乙の研究"]', JSON.stringify(offered));
  await until(async () => await picker.locator(".reference-picker-document").count() === 3);
  await shot("mpv-1-picker");
  await choose("乙", "本文.md");
  const title = async () => (await frame.locator(".reference-view-title").innerText()).replace(/\s+/gu, " ");
  check("the header names the Project, the document and 見るだけ", await title() === "見るだけ 乙の研究 本文.md", await title());
  const shown = await body.innerText();
  check("the text and the Synced Block are 乙's", shown.includes("乙だけの一文") && shown.includes("乙の同期ブロック") && !shown.includes("甲"), JSON.stringify(shown));
  const source = await body.locator("img").getAttribute("src");
  check("the picture is 乙's", source === `data:image/png;base64,${pictures["乙"].toString("base64")}`);
  check("the manuscript, its tabs and the open Project stay", (await editor.innerText()).includes("甲だけの一文") && JSON.stringify(await tabs()) === tabsBefore && await row("本文.md").isVisible());
  const [left, right] = [await page.locator("#editor").boundingBox(), await frame.boundingBox()];
  check("the frame stands beside the manuscript without covering it", left.x + left.width <= right.x + 1 && right.width > 300, JSON.stringify([left, right]));
  await shot("mpv-2-side");

  // ------------------------------------------------------------ §4 (4): nothing in the frame writes
  const manuscriptBefore = await editor.innerText();
  await body.focus();
  await page.keyboard.type("abc");
  check("typing shows why nothing happens", (await frame.locator(".reference-view-status").innerText()).includes("見るだけ"), await frame.locator(".reference-view-status").innerText());
  await page.evaluate(() => navigator.clipboard.writeText("貼り付け"));
  for (const chord of ["Enter", "Backspace", "Delete", "Control+V", "Control+X", "Control+Z", "Control+Y", "Control+S", "Control+B"]) await page.keyboard.press(chord);
  await body.evaluate((target) => {
    const data = new DataTransfer();
    data.items.add(new File([new Uint8Array([137, 80, 78, 71])], "落とした.png", { type: "image/png" }));
    for (const type of ["dragover", "drop"]) target.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data }));
  });
  await page.waitForTimeout(1500);
  check("typing, pasting, dropping, undo and save in the frame leave 乙 as it was", await snapshot("乙") === before);
  check("and do not reach the manuscript of 甲", await editor.innerText() === manuscriptBefore && !(await textOf("甲")).includes("貼り付け"), JSON.stringify(await editor.innerText()));

  // ------------------------------------------------------------ copying
  await body.locator("p", { hasText: "乙だけの一文" }).first().selectText();
  await page.keyboard.press("Control+C");
  const copied = await page.evaluate(async () => (await navigator.clipboard.read()).flatMap((item) => item.types));
  check("Ctrl+C copies the words alone, without markup", JSON.stringify(copied) === '["text/plain"]' && await page.evaluate(() => navigator.clipboard.readText()) === "乙だけの一文。", JSON.stringify(copied));
  await page.evaluate(() => navigator.clipboard.writeText(""));
  await inFrame("選んだ所をコピー").click();
  check("so does the button, for the mouse alone", await until(async () => await page.evaluate(() => navigator.clipboard.readText()) === "乙だけの一文。"));
  await page.evaluate(() => navigator.clipboard.writeText(""));
  await body.locator("p").last().click({ clickCount: 3 });
  await inFrame("選んだ所をコピー").click();
  check("a triple click on the last paragraph copies too", await until(async () => (await page.evaluate(() => navigator.clipboard.readText())).length > 0), await frame.locator(".reference-view-status").innerText());
  check("the frame says no source is attached", (await frame.locator(".reference-view-status").innerText()).includes("出典は付きません"));

  // ------------------------------------------------------------ §4 (1) and (2): writing and importing go to 甲
  await editor.getByText("甲だけの一文").click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("AAA");
  check("autosave writes 甲", await until(async () => (await textOf("甲")).includes("AAA"), 15_000));
  // A real file of this PC, dropped on the manuscript.
  await page.evaluate(() => { const input = document.createElement("input"); input.type = "file"; input.id = "smoke-file"; document.body.append(input); });
  const devtools = await page.context().newCDPSession(page);
  const { root: documentNode } = await devtools.send("DOM.getDocument");
  const { nodeId } = await devtools.send("DOM.querySelector", { nodeId: documentNode.nodeId, selector: "#smoke-file" });
  await devtools.send("DOM.setFileInputFiles", { nodeId, files: [photo] });
  await editor.evaluate((target) => {
    const input = document.querySelector("#smoke-file");
    const data = new DataTransfer();
    data.items.add(input.files[0]);
    target.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: data }));
    input.remove();
  });
  check("a picture put into the manuscript goes to 甲", await until(async () => (await readdir(path.join(folder("甲"), "assets"))).length === 2), JSON.stringify(await readdir(path.join(folder("甲"), "assets"))));
  await until(async () => /assets\/photo/u.test(await textOf("甲")), 15_000);
  check("乙 is still byte for byte the same", await snapshot("乙") === before);
  check("the last Project the application remembers did not change", rememberedBefore !== "[]" && await remembered() === rememberedBefore, rememberedBefore.slice(0, 80));

  // ------------------------------------------------------------ links, reading again, a missing document
  await body.locator("[data-internal-link-target]").click();
  check("a [[link]] opens 乙's document in the same frame", await until(async () => (await body.innerText()).includes("乙のメモ")) && await title() === "見るだけ 乙の研究 資料/メモ.md", await title());
  check("and not in the manuscript", JSON.stringify(await tabs()) === tabsBefore);
  await writeFile(path.join(folder("乙"), "資料", "メモ.md"), "# メモ\n\n外で直した。\n");
  await inFrame("読み直す").click();
  check("読み直す shows what is saved now", await until(async () => (await body.innerText()).includes("外で直した")));
  await rename(path.join(folder("乙"), "資料", "メモ.md"), path.join(folder("乙"), "資料", "覚え書き.md"));
  await inFrame("読み直す").click();
  check("a document that is gone says so and what to do (MPV-06)", await until(async () => (await body.innerText()).includes("見つかりません")) && (await body.innerText()).includes("ほかの文書…"));
  await shot("mpv-3-missing");

  // ------------------------------------------------------------ narrow window
  await size(820, 900);
  const below = await until(async () => { const a = await page.locator("#editor").boundingBox(); const b = await frame.boundingBox(); return a.y + a.height <= b.y + 1; });
  check("in a narrow window the frame stands under the manuscript", below, JSON.stringify([await page.locator("#editor").boundingBox(), await frame.boundingBox()]));
  await shot("mpv-4-narrow");
  await size(1500, 940);

  // ------------------------------------------------------------ from the search of the shelf and every Project
  await inFrame("閉じる").click();
  check("閉じる gives the room back", await frame.count() === 0 && await until(async () => (await page.locator("#editor").boundingBox()).width > left.width + 200));
  await page.evaluate(() => document.activeElement?.blur());
  await palette("横断 検索");
  const search = page.locator("dialog.library-index-dialog");
  await search.locator(".library-index-query").fill("乙だけの一文");
  await search.locator(".library-index-query").press("Enter");
  const look = search.getByRole("button", { name: "見るだけで開く" }).first();
  await look.waitFor({ timeout: 15_000 });
  await shot("mpv-5-search");
  await look.click();
  check("a search result of 乙 opens in the frame", await until(async () => await frame.count() === 1 && (await body.innerText()).includes("乙だけの一文")));
  check("and 甲 stays open", (await editor.innerText()).includes("AAA"));

  // ------------------------------------------------------------ §4 (5): switching, writing in 乙, coming back
  const otherBefore = await snapshot("甲");
  await inFrame("この Project に切り替える").click();
  check("切り替える opens the same document of 乙 to write and closes the frame", await until(async () => (await editor.innerText()).includes("乙だけの一文") && await frame.count() === 0));
  await editor.getByText("乙だけの一文").click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("BBB");
  check("now 乙 is written", await until(async () => (await textOf("乙")).includes("BBB"), 15_000));
  check("and 甲 is not", await snapshot("甲") === otherBefore);
  await button("別の Project の文書を見る…").click();
  await choose("甲", "本文.md");
  check("甲 can be looked at from 乙", await until(async () => (await body.innerText()).includes("AAA")));
  await files.locator(".exo-natural-file-back").click();
  await row("甲の研究").click();
  await row("本文.md").click();
  check("back in 甲, its own text is there", await until(async () => (await editor.innerText()).includes("AAA") && !(await editor.innerText()).includes("BBB")));

  // ------------------------------------------------------------ the other screens
  const beforeScreens = await snapshot("乙");
  for (const [id, selector] of [["classic", "#workbench"], ["simple", ".exo-simple"]]) {
    await chooseScreen(id);
    await page.evaluate((next) => window.localStorage.setItem("maginalia.exo.active.v1", next), id);
    await page.reload();
    await page.waitForSelector(selector, { timeout: 30_000 });
    await page.waitForTimeout(2500);
    await palette("べつのぷろじぇくと");
    await choose("乙", "本文.md").catch(() => undefined);
    check(`${id}: the frame opens from the palette`, await frame.isVisible() && (await body.innerText()).includes("乙だけの一文"));
    await shot(`mpv-6-${id}`);
  }
  check("乙 is unchanged by the other screens", await snapshot("乙") === beforeScreens);
  check("no script errors", errors.length === 0, errors.join(" | "));
} catch (error) {
  failed += 1;
  process.stdout.write(`FAIL the run stopped — ${error instanceof Error ? error.stack : String(error)}\n`);
  await shot("mpv-stopped").catch(() => undefined);
} finally {
  await app.close().catch(() => undefined);
  await rm(root, { recursive: true, force: true });
}
process.exitCode = failed === 0 ? 0 : 1;
