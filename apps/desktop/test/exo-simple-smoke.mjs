// Real Electron smoke for the simple exo: a report from choosing the document to the finished file, with the mouse
// alone. SHOTS=<folder> writes pictures. Usage: npm run build && node test/exo-simple-smoke.mjs
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { electronExecutable, mainPath, desktopRoot, firstAppWindow } from "./electron-smoke-launcher.mjs";

const { _electron } = createRequire(import.meta.url)("playwright-core");
let failed = 0;
const check = (name, ok, detail = "") => { if (!ok) failed += 1; process.stdout.write(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}\n`); };

const root = await mkdtemp(path.join(tmpdir(), "maginalia-simple-"));
const project = path.join(root, "研究");
const manuscript = path.join(project, "本稿.md");
const profile = path.join(root, "profile");
const shelf = path.join(root, "shelf");
const isbn13 = "9780000000002";
const quote = "近代の思想は、翻訳の言葉から始まった。";
await mkdir(path.join(project, "資料"), { recursive: true });
await writeFile(manuscript, "# 本稿\n\n鴎外の日記を読む。\n", "utf8");
await writeFile(path.join(project, "資料", "覚え.md"), "# 覚え\n\n漱石の手紙。\n", "utf8");
await mkdir(path.join(shelf, "books"), { recursive: true });
await mkdir(path.join(shelf, "annotations"));
await writeFile(path.join(shelf, "library.json"), JSON.stringify({ type: "library", version: "0.1", name: "試験の本棚", booksPath: "books", annotationsPath: "annotations" }), "utf8");
await writeFile(path.join(shelf, "books", `${isbn13}.json`), JSON.stringify({ type: "book", version: "0.1", id: `isbn:${isbn13}`, isbn13, title: "近代日本の思想", authors: ["山田太郎"], publisher: "思想社", year: 2020 }), "utf8");
await writeFile(path.join(shelf, "annotations", "annotation-0.json"), JSON.stringify({
  type: "annotation", version: "0.1", id: "ann:01ARZ3NDEKTSV4RRFFQ69G5FAV", source: `isbn:${isbn13}`, location: { page: 12 }, quote,
  deviceMetadata: { maginaliaReviewer: { version: 1, annotationId: "smoke-annotation", digest: "sha256:simple-smoke" } }
}), "utf8");
await mkdir(path.join(profile, "settings"), { recursive: true });
await writeFile(path.join(profile, "first-run-setup.json"), '{"schemaVersion":1,"stage":"complete"}', "utf8");
await writeFile(path.join(profile, "shelf_location.yml"), [
  "version: 1", "", "private_shelf:", `  registry: ${JSON.stringify(shelf)}`, "  urls:", "    github: null", "    homepage: null", "    other: []", "",
  "public_shelf:", "  registry: null", "  urls:", "    github: null", "    homepage: null", "    other: []", ""
].join("\n"), "utf8");

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const app = await _electron.launch({ executablePath: electronExecutable, cwd: desktopRoot, env, args: [`--user-data-dir=${profile}`, mainPath] });
const page = await firstAppWindow(app);
page.setDefaultTimeout(8000);
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
page.on("dialog", (dialog) => { void dialog.accept().catch(() => undefined); });

async function until(probe, ms = 10_000) {
  for (let waited = 0; waited < ms; waited += 100) { if (await probe()) return true; await page.waitForTimeout(100); }
  return false;
}
const shot = async (name) => { if (process.env.SHOTS) { await page.waitForTimeout(400); await page.screenshot({ path: path.join(process.env.SHOTS, `${name}.png`) }); } };
const simple = page.locator(".exo-simple");
const button = (name, within = simple) => within.getByRole("button", { name, exact: true });
const step = (id) => simple.locator(`[data-step="${id}"]`);
const current = () => simple.locator('[aria-current="step"]').getAttribute("data-step").catch(() => null);
const footer = () => simple.locator("footer").innerText();
const row = (name) => simple.locator(".exo-simple-row-face:visible").filter({ hasText: name }).first();
const text = () => readFile(manuscript, "utf8");

try {
  await page.waitForSelector("#workbench", { state: "attached", timeout: 60_000 });
  await page.waitForTimeout(2000);
  await app.evaluate(({ BrowserWindow, dialog }, picked) => {
    const win = BrowserWindow.getAllWindows()[0];
    win.unmaximize();
    win.setBounds({ x: 0, y: 0, width: 1280, height: 800 });
    // Core asks for a Workdesk folder at the start of a profile without one: not now.
    globalThis.__picked = [];
    globalThis.__project = [picked];
    dialog.showOpenDialog = async () => ({ canceled: globalThis.__picked.length === 0, filePaths: globalThis.__picked });
    dialog.showMessageBox = async (...args) => ({ response: args.at(-1).defaultId ?? 0, checkboxChecked: false });
  }, project);

  // ------------------------------------------------------------ choosing the screen
  await page.keyboard.press("Control+Shift+P");
  await page.locator(".command-palette input").first().fill(">画面の形を切り替える");
  await page.waitForTimeout(400);
  await page.keyboard.press("Enter");
  const chooser = page.locator("dialog.exo-switch-dialog");
  await chooser.locator('input[value="simple"]').check();
  await shot("0-chooser");
  await chooser.getByRole("button", { name: "切り替える" }).click();
  await simple.waitFor({ timeout: 30_000 });
  check("the chooser switches to simple and hides the classic screen", await until(() => page.evaluate(() => document.querySelector("#workbench").hidden)));

  // ------------------------------------------------------------ 1 choose
  await step("choose").waitFor();
  await page.waitForTimeout(1500);
  check("without a document only the first step can be pressed", await step("write").isDisabled() && await step("submit").isDisabled() && await current() === "choose");
  await shot("1-start");
  await app.evaluate(() => { globalThis.__picked = globalThis.__project; });
  await button("Project を開く").click();
  await row("本稿.md").waitFor();
  await page.waitForTimeout(1000);
  check("opening a Project shows its documents to choose from", await current() === "choose");
  await shot("1-choose");
  await row("資料").click();
  check("a folder opens in place", await until(() => row("覚え.md").isVisible()));
  await row("本稿.md").click();
  check("choosing a document goes on to writing", await until(async () => await current() === "write" && (await simple.locator(".cm-content").first().innerText()).includes("鴎外")));

  // ------------------------------------------------------------ 2 write
  await simple.locator(".cm-content").first().click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("書き足した一行。");
  await shot("2-write");
  await button("取り消す").click();
  check("取り消す takes the line back", await until(async () => !(await simple.locator(".cm-content").first().innerText()).includes("書き足した一行。")));
  await button("やり直す").click();
  check("やり直す brings it back, and it is saved without a button", await until(async () => (await text()).includes("書き足した一行。")), await footer());

  await button("引用を入れる").click();
  const sheet = simple.locator(".exo-simple-sheet");
  await sheet.locator("input").fill("翻訳");
  await sheet.getByRole("button", { name: "さがす" }).click();
  await row(quote).click();
  await button("この引用を原稿に入れる", sheet).waitFor();
  await shot("2-quote");
  await button("この引用を原稿に入れる", sheet).click();
  check("a quotation from the shelf goes into the manuscript", await until(async () => (await text()).includes("ann:01ARZ3NDEKTSV4RRFFQ69G5FAV")), await text());
  await button("閉じる", sheet).click();
  check("the sheet closes", !(await sheet.isVisible()));

  // ------------------------------------------------------------ 3 check
  await step("check").click();
  check("仕上がりを見る shows the pages", await until(() => page.evaluate(() => [...document.querySelectorAll(".exo-simple-editor iframe")].some((frame) => frame.getBoundingClientRect().height > 100)), 20_000));
  await page.waitForTimeout(4000);
  await shot("3-check");
  check("the tools are away while reading", !(await simple.locator(".exo-simple-tools").isVisible()) && await current() === "check");
  await step("write").click();
  check("書く is ready to write again", await until(() => simple.locator(".cm-content").first().isVisible()));

  // ------------------------------------------------------------ 4 submit
  await step("submit").click();
  await shot("4-submit");
  for (const [name, file, magic] of [["PDF にする", "本稿.pdf", "%PDF"], ["Word ファイルにする", "本稿.docx", "PK"]]) {
    const target = path.join(root, file);
    await app.evaluate(({ dialog }, filePath) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath }); }, target);
    await simple.locator(".exo-simple-card").filter({ hasText: name }).click();
    const made = await until(async () => await access(target).then(() => true, () => false) || (await simple.locator(".exo-simple-outcome").innerText()).includes("書き出せません"), 40_000) && await access(target).then(() => true, () => false);
    const head = made ? (await readFile(target)).subarray(0, magic.length).toString("latin1") : "";
    // DOCX needs a recent Pandoc, which the app ships only on Windows.
    if (!made && process.platform !== "win32" && magic === "PK") {
      check("a failed export is said on the page", (await simple.locator(".exo-simple-outcome").innerText()).includes("書き出せませんでした"));
      process.stdout.write(`NOT VERIFIED ${name} — ${(await footer()).replace(/\n/gu, " ")}\n`);
    }
    else check(`${name} makes the file and says so`, head === magic && await until(async () => (await simple.locator(".exo-simple-outcome").innerText()).includes("書き出しました")), await footer());
  }
  await shot("4-done");
  await button("引用と注の抜けを調べる").click();
  const preflight = page.locator("dialog.preflight-dialog");
  check("the check before submitting opens", await preflight.waitFor().then(() => true, () => false));
  await preflight.locator(".preflight-close").click();

  // ------------------------------------------------------------ everything else
  await button("すべての機能").click();
  const missing = await page.evaluate(() => document.querySelectorAll(".exo-simple [data-function]").length);
  check("すべての機能 lists the functions", missing > 150, String(missing));
  await shot("5-functions");
  await simple.locator(".exo-simple-functions > input").fill("hozon");
  check("they can be narrowed in romaji", await until(async () => await simple.locator('[data-function="maginalia.document.save"]').isVisible() && await simple.locator("[data-function]").count() < 40));
  await simple.locator(".exo-simple-functions > input").fill("Project 内");
  await simple.locator("[data-key='panel:search']").click();
  await sheet.locator("input").fill("漱石");
  await sheet.locator("input").press("Enter");
  check("a panel opens beside the manuscript and works", await until(() => row("覚え.md").isVisible()), await sheet.innerText());

  await button("設定").click();
  check("the settings open inside the screen", await until(async () => (await simple.locator(".exo-simple-service").innerText()).includes("テーマ")));
  await shot("6-settings");
  await button("← もどる").click();
  check("もどる goes back to the step before", await current() === "write" && !(await simple.locator(".exo-simple-over").isVisible()));

  await button("すべての機能").click();
  await simple.locator("[data-function='maginalia.shelf.openReviewer']").click();
  const service = simple.locator(".exo-simple-service");
  // The Reviewer's own program is not part of a source build: either its view or the reason is shown.
  check("the Reviewer opens inside the screen, or says why not", await until(async () => await service.locator(".reviewer-window-view").isVisible() && !(await service.innerText()).includes("開いています"), 40_000), await service.innerText());
  await button("← もどる").click();
  check("もどる closes it", await until(async () => await service.count() === 0));

  // ------------------------------------------------------------ files
  await step("choose").click();
  await simple.getByRole("button", { name: "新しい本文…" }).click();
  const names = page.locator("dialog.core-name-dialog[open]");
  await names.locator('[data-field="title"]').fill("序章");
  await names.locator("button[type=submit]").click();
  check("a new document is made and ready to write in", await until(async () => await current() === "write" && (await footer()).includes("序章")), await footer());
  await step("choose").click();
  await simple.getByRole("button", { name: "序章", exact: false }).filter({ hasText: "操作" }).click();
  await button("名前を変更…").click();
  await names.locator('[data-field="name"]').fill("はじめに.md");
  await names.locator("button[type=submit]").click();
  check("操作 → 名前を変更 renames it", await until(() => row("はじめに.md").isVisible()));

  // ------------------------------------------------------------ small window, large text
  await page.evaluate(() => { document.documentElement.dataset.exoScale = "large"; });
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].setBounds({ x: 0, y: 0, width: 900, height: 600 }); });
  await row("本稿.md").click();
  await button("引用を入れる").click();
  await page.waitForTimeout(500);
  await shot("7-small-large");
  const overflow = await page.evaluate(() => [document.documentElement.scrollWidth - innerWidth, Math.round(document.querySelector(".exo-simple-editor").getBoundingClientRect().height)]);
  check("a small window with large text keeps a usable manuscript", overflow[0] <= 0 && overflow[1] >= 200, overflow.join(" / "));
  await button("すべての機能").click();
  await simple.locator(".exo-simple-functions > input").fill("夜");
  await simple.locator("[data-function^='maginalia.theme.use-']").first().click();
  check("the night theme turns the whole screen dark", await until(() => page.evaluate(() => {
    const light = (selector) => Math.max(...getComputedStyle(document.querySelector(selector)).backgroundColor.match(/\d+/gu).slice(0, 3).map(Number));
    return light(".exo-simple") < 90 && light(".exo-simple-header") < 90 && light(".exo-simple-sheet") < 90;
  })));
  await shot("8-night");
  check("no error in the page", errors.length === 0, errors.join(" | "));
} catch (error) {
  await shot("error");
  check("the smoke ran to its end", false, `${error instanceof Error ? error.message.split("\n").slice(0, 4).join(" ") : String(error)} | ${await footer().catch(() => "")} | ${errors.join(" | ")}`);
} finally {
  const stuck = setTimeout(() => { app.process().kill(); }, 15_000);
  await app.close().catch(() => undefined);
  clearTimeout(stuck);
  await rm(root, { recursive: true, force: true });
}
process.stdout.write(`${failed === 0 ? "MAGINALIA_EXO_SIMPLE_SMOKE_OK" : `MAGINALIA_EXO_SIMPLE_SMOKE_FAILED ${failed}`}\n`);
process.exitCode = failed === 0 ? 0 : 1;
