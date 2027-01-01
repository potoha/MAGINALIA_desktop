// NTB-08: the file buttons reached with the mouse.
// Real Electron smoke for natural's reach (N6): what a person can do in natural with the mouse alone, and that the result
// is on the screen. Files and folders, search, versions, the Workdesk, and the list of functions against the reach map.
// SHOTS=<folder> writes pictures. Usage: npm run build && node test/exo-natural-reach-smoke.mjs
import { access, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { acceptQuestions, electronExecutable, mainPath, desktopRoot, repositoryRoot, firstAppWindow } from "./electron-smoke-launcher.mjs";

const { _electron } = createRequire(import.meta.url)("playwright-core");
let failed = 0;
const check = (name, ok, detail = "") => { if (!ok) failed += 1; process.stdout.write(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}\n`); };

const root = await mkdtemp(path.join(tmpdir(), "maginalia-natural-reach-"));
const project = path.join(root, "研究");
const desk = path.join(root, "机");
const versions = path.join(root, "版");
await mkdir(path.join(project, "資料"), { recursive: true });
await mkdir(desk);
await mkdir(versions);
await writeFile(path.join(project, "本稿.md"), "# 本稿\n\n鴎外の日記を読む。\n", "utf8");
await writeFile(path.join(project, "資料", "覚え.md"), "# 覚え\n\n漱石の手紙。\n", "utf8");

const profile = path.join(root, "profile");
await mkdir(profile);
await writeFile(path.join(profile, "first-run-setup.json"), '{"schemaVersion":1,"stage":"complete"}', "utf8");

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const app = await _electron.launch({ executablePath: electronExecutable, cwd: desktopRoot, env, args: [`--user-data-dir=${profile}`, mainPath] });
const page = await firstAppWindow(app);
page.setDefaultTimeout(5000);
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
await acceptQuestions(page);

const exists = (...parts) => access(path.join(...parts)).then(() => true, () => false);
async function until(probe, ms = 8000) {
  for (let waited = 0; waited < ms; waited += 100) { if (await probe()) return true; await page.waitForTimeout(100); }
  return false;
}
const shot = (name) => (process.env.SHOTS ? page.screenshot({ path: path.join(process.env.SHOTS, `${name}.png`) }) : Promise.resolve());
const pick = (folder) => app.evaluate(({ dialog }, picked) => {
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [picked] });
  dialog.showMessageBox = async (...args) => ({ response: args.at(-1).defaultId ?? 0, checkboxChecked: false });
}, folder);
const panel = (id) => page.locator(`.exo-natural [data-panel="${id}"]`);
const row = (id, name) => panel(id).locator(".exo-natural-row").filter({ hasText: name }).first();
const footer = () => page.locator(".exo-natural footer").innerText();

async function showFunctions() {
  if (await panel("functions").isVisible()) return;
  await page.locator('.exo-natural sp-action-menu[label="ヘルプ"]').click();
  await page.locator('.exo-natural sp-action-menu[label="ヘルプ"] > sp-menu-item', { hasText: "機能の一覧を開く" }).click();
  await panel("functions").waitFor();
}
/** ヘルプ → 機能の一覧, open the group that holds it, press it. Mouse only, as the map promises. */
async function useFunction(id) {
  await showFunctions();
  const face = panel("functions").locator(`[data-function="${id}"]`);
  const group = panel("functions").locator("details").filter({ has: page.locator(`[data-function="${id}"]`) });
  if (!(await group.evaluate((element) => element.open))) await group.locator("summary").click();
  await face.click();
}
async function answer(values) {
  const dialog = page.locator("dialog.core-name-dialog[open]");
  await dialog.waitFor();
  for (const [field, value] of Object.entries(values)) {
    const input = dialog.locator(`[data-field="${field}"]`);
    if (await input.evaluate((element) => element.tagName) === "SELECT") await input.selectOption(value);
    else await input.fill(value);
  }
  await dialog.locator("button[type=submit]").click();
  await dialog.waitFor({ state: "detached" });
}
/** A new folder and a new name are typed in the list itself. */
async function answerInList(name) {
  const input = panel("workspace").locator(".exo-natural-naming input");
  await input.fill(name);
  await input.press("Enter");
}

try {
  await page.waitForSelector("#workbench", { state: "attached", timeout: 60_000 });
  await page.waitForTimeout(2000);
  await page.evaluate(() => window.localStorage.setItem("maginalia.exo.active.v1", "natural"));
  await page.reload();
  await page.waitForSelector(".exo-natural .dv-dockview", { timeout: 30_000 });
  await app.evaluate(({ BrowserWindow }) => { const win = BrowserWindow.getAllWindows()[0]; win.unmaximize(); win.setBounds({ x: 0, y: 0, width: 1440, height: 940 }); });
  await page.waitForTimeout(1000);

  // ------------------------------------------------------------ files
  await pick(project);
  await panel("workspace").getByRole("button", { name: "Project を開く" }).click();
  await row("workspace", "本稿.md").click();
  check("a row of ファイル opens the document", await until(async () => (await page.locator(".exo-natural .cm-content").first().innerText()).includes("鴎外")));

  await panel("workspace").getByRole("button", { name: "新しい本文…" }).click();
  await answer({ title: "序章" });
  check("新しい本文 asks for the title on the screen and makes the file", await until(async () => (await readdir(project)).some((name) => name.includes("序章"))), (await readdir(project)).join(" "));
  check("the new document is in the list", await until(() => row("workspace", "序章").isVisible()));

  await panel("workspace").getByRole("button", { name: "新しいフォルダー…" }).click();
  await answerInList("図版");
  check("新しいフォルダー makes the folder", await until(() => exists(project, "図版")));

  await row("workspace", "資料").click();
  check("a folder opens in place", await until(() => row("workspace", "覚え.md").isVisible()));

  await row("workspace", "覚え.md").click({ button: "right" });
  await shot("reach-file-menu");
  await page.getByText("名前を変更…", { exact: true }).last().click();
  await answerInList("手紙.md");
  check("right click → 名前を変更 renames the file", await until(() => exists(project, "資料", "手紙.md")));

  await row("workspace", "図版").click({ button: "right" });
  await page.getByText("ごみ箱へ移動…", { exact: true }).last().click();
  check("right click → ごみ箱へ移動 removes it from the list", await until(async () => !(await row("workspace", "図版").isVisible())), await footer());

  // ------------------------------------------------------------ the list of functions
  await row("workspace", "本稿.md").click();
  await page.waitForTimeout(500);
  await useFunction("maginalia.search.projectMarkdown");
  await panel("search").locator("input").fill("漱石");
  await panel("search").locator("input").press("Enter");
  check("Project 内を探す shows its results", await until(() => row("search", "手紙.md").isVisible()));
  await row("search", "手紙.md").click();
  check("a result opens its document", await until(async () => (await page.locator(".exo-natural-location").innerText()).includes("手紙.md")));

  await page.locator(".exo-natural .cm-content").first().getByText("漱石").dblclick();
  await useFunction("maginalia.editor.toggleBold");
  check("a function acts on the text that was selected before", await until(async () => (await page.locator(".exo-natural .cm-content").first().innerText()).includes("**") || (await page.locator(".exo-natural .cm-content strong, .exo-natural .cm-content [class*=strong]").count()) > 0));

  await useFunction("maginalia.editor.findInDocument");
  check("本文内を検索 opens the search box in the document", await until(() => page.locator(".exo-natural .cm-search").first().isVisible()));

  await useFunction("maginalia.shelf.refresh");
  check("refreshing the Shelf says how it went", await until(async () => /更新/u.test(await footer())), await footer());

  // ------------------------------------------------------------ versions
  await pick(versions);
  await useFunction("maginalia.repository.create");
  await shot("reach-repository");
  await answer({ title: "研究の版" });
  check("保管場所を作る asks on the screen and makes it", await until(async () => (await readdir(versions)).length > 0), (await readdir(versions)).join(" "));
  // The new Project opens its manuscript, which takes the focus.
  await until(() => row("workspace", "manuscript.md").isVisible());
  await page.waitForTimeout(1000);
  await page.locator('.exo-natural sp-action-menu[label="表示"]').click();
  await page.locator('.exo-natural sp-action-menu[label="表示"] > sp-menu-item', { hasText: "保存した版" }).click();
  await panel("history").waitFor();
  const history = () => panel("history").innerText();
  await until(async () => !(await panel("history").getByRole("button", { name: "開いた保管場所を使う" }).isDisabled()));
  await panel("history").getByRole("button", { name: "開いた保管場所を使う" }).click().catch(() => undefined);
  await page.waitForTimeout(1500);
  const rows = () => panel("history").locator(".exo-natural-row").count();
  const before = await rows();
  await panel("history").getByRole("button", { name: "今の状態を版として残す" }).click();
  check("the panel 保存した版 lists the version made", await until(async () => (await rows()) > before), (await history()).replace(/\n/gu, " "));
  await shot("reach-history");

  // ------------------------------------------------------------ the reach map
  const map = await readFile(path.join(repositoryRoot, "docs/design/exo-natural-access-map.md"), "utf8");
  const promised = new Set([...map.split("## 2.")[0].matchAll(/^\| [^|]* \| `([^`]+)` \|/gmu)].map((match) => match[1]));
  await showFunctions();
  const offered = await panel("functions").locator("[data-function]").evaluateAll((faces) => faces.map((face) => face.dataset.function));
  const missing = [...promised].filter((id) => !offered.includes(id));
  const patterns = [/^maginalia\.theme\.use-/u, /^maginalia\.explorer\.new/u, /^maginalia\.workdesk\.new/u];
  const unknown = offered.filter((id) => !promised.has(id) && !patterns.some((pattern) => pattern.test(id)));
  check("every function of the map is in 機能の一覧", missing.length === 0 && offered.length > 150, missing.join(" ") || `${offered.length} functions`);
  check("every function in the list is in the map", unknown.length === 0, unknown.join(" "));
  check("no function has a name only: icons never stand alone", await panel("functions").locator("[data-function]").evaluateAll((faces) => faces.every((face) => face.textContent.trim().length > 0)));
  await shot("reach-functions");

  // ------------------------------------------------------------ the Workdesk
  await pick(desk);
  await useFunction("maginalia.workdesk.create");
  await answer({ title: "わたしの机" });
  const home = panel("workspace").getByRole("button", { name: "新しい Project…" });
  check("a new Workdesk shows its home", await until(() => home.isVisible()), (await footer()).replace(/\n/gu, " "));
  await home.click();
  await answer({ title: "卒業論文" });
  await page.waitForTimeout(1500);
  check("新しい Project makes and opens it", await until(async () => (await page.locator(".exo-natural-location").innerText()).includes("卒業論文")), (await footer()).replace(/\n/gu, " "));
  await panel("workspace").getByRole("button", { name: "Research Table に戻る" }).click();
  check("the Workdesk lists its Projects", await until(() => row("workspace", "卒業論文").isVisible()));
  await shot("reach-workdesk");
  await row("workspace", "卒業論文").click();
  check("a Project opens from the list", await until(async () => !(await home.isVisible())));
  check("no uncaught errors", errors.length === 0, errors.join(" | "));
} catch (error) {
  await page.screenshot({ path: path.join(process.env.SHOTS ?? tmpdir(), "reach-failure.png") }).catch(() => undefined);
  check("the smoke ran to its end", false, error instanceof Error ? error.message.split("\n").slice(0, 4).join(" ") : String(error));
} finally {
  const stuck = setTimeout(() => { app.process().kill(); }, 15_000);
  await app.close().catch(() => undefined);
  clearTimeout(stuck);
  await rm(root, { recursive: true, force: true }).catch(() => undefined);
}
process.stdout.write(`MAGINALIA_EXO_NATURAL_REACH_SMOKE_${failed === 0 ? "OK" : "FAILED"} fail=${failed}\n`);
process.exitCode = failed === 0 ? 0 : 1;
