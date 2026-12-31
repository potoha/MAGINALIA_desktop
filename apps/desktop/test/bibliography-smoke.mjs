// 仕様: BIB-02, BIB-03, BIB-04
// Real Electron smoke for 0.2.13 「参考文献」 (#57): open a Project, add a manual entry from the palette (an entry
// without title or URL is refused), find it with 「参考文献の不足を確かめる」, correct it, export Markdown and find it
// in the reference list, leave it out of exports, remove it. The manuscript is never changed.
// Usage: npm run build && node test/bibliography-smoke.mjs [--json <file>] [--keep]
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
const shotsIndex = process.argv.indexOf("--shots");
const shotsDir = shotsIndex > 0 ? process.argv[shotsIndex + 1] : null;



const MAIN = "# 本稿\n\n本文の段落。\n";
const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok, detail });
  process.stdout.write(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}\n`);
}

const root = await mkdtemp(path.join(tmpdir(), "maginalia-bibliography-smoke-"));
let app;
try {
  const projectRoot = path.join(root, "研究プロジェクト");
  await mkdir(projectRoot, { recursive: true });
  const manuscript = path.join(projectRoot, "本稿.md");
  await writeFile(manuscript, MAIN, "utf8");
  const exported = path.join(root, "書き出し.md");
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
  await app.evaluate(({ dialog }, [folder, output]) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: output });
  }, [projectRoot, exported]);
  const palette = async (query) => {
    if (await page.locator("dialog[open]").count() > 0) { await page.keyboard.press("Escape"); await page.waitForTimeout(300); }
    await page.keyboard.press("Control+Shift+P");
    const input = page.locator(".command-palette input").first();
    await input.waitFor({ timeout: 5_000 });
    await page.waitForTimeout(200);
    await input.fill(`>${query}`);
    await page.waitForTimeout(400);
    const text = await page.locator(".command-palette").first().innerText();
    await page.keyboard.press("Enter");
    await page.waitForTimeout(800);
    return text;
  };
  const bibliographyFile = path.join(projectRoot, ".maginalia", "bibliography.json");
  const readBibliography = async () => JSON.parse(await readFile(bibliographyFile, "utf8"));
  const status = () => page.locator("#document-status").innerText();

  await palette("Open Project");
  check("the Project opens", await page.waitForFunction(() => document.body.innerText.includes("本稿.md"), undefined, { timeout: 15_000 }).then(() => true, () => false));
  await page.getByText("本稿.md", { exact: true }).first().click();
  check("the manuscript opens", await page.waitForFunction(() => (document.querySelector(".maginalia-cm6 .cm-content")?.textContent ?? "").includes("本文の段落"), undefined, { timeout: 15_000 }).then(() => true, () => false));

  const hit = await palette("参考文献 追加");
  check("palette finds 参考文献を手で追加…", hit.includes("参考文献を手で追加"), JSON.stringify(hit.slice(0, 100)));
  const form = page.locator("dialog.bibliography-form");
  check("the entry form opens", await form.waitFor({ timeout: 5_000 }).then(() => true, () => false));
  await form.locator('textarea[name="authors"]').fill("佐藤花子");
  await form.locator(".bibliography-save").click();
  await page.waitForTimeout(200);
  check("an entry without a title or URL is refused in the form", (await form.locator(".bibliography-error").innerText()).includes("題名か URL"));
  await form.locator('input[name="title"]').fill("近代日本の新聞");
  await form.locator('input[name="publishedDate"]').fill("2001");
  await form.locator('input[name="title"]').press("Control+Enter");
  await page.waitForTimeout(800);
  let saved = await readBibliography().catch(() => null);
  check("the manual entry is saved in the Project's .maginalia/bibliography.json", saved?.manual?.length === 1 && saved.manual[0].title === "近代日本の新聞" && saved.manual[0].authors?.[0] === "佐藤花子" && saved.manual[0].include === true, JSON.stringify(saved));

  await palette("参考文献の不足");
  const list = page.locator("dialog.bibliography-list");
  check("参考文献の不足を確かめる lists the entry missing its publisher", await list.waitFor({ timeout: 5_000 }).then(async () => (await list.innerText()).includes("足りない：出版者"), () => false), await list.innerText().catch(() => ""));
  await list.locator(".bibliography-row").first().click();
  await form.waitFor({ timeout: 5_000 });
  check("the form opens with the entry's values", await form.locator('input[name="title"]').inputValue() === "近代日本の新聞");
  await form.locator('input[name="publisher"]').fill("新聞社");
  await form.locator(".bibliography-save").click();
  await page.waitForTimeout(800);
  saved = await readBibliography();
  check("the correction is saved", saved.manual[0].publisher === "新聞社", JSON.stringify(saved.manual[0]));
  await palette("参考文献の不足");
  check("after the correction nothing is missing", (await status()).includes("足りない項目はありません"), await status());

  await palette("Export Markdown");
  const exportedText = await page.waitForFunction(() => true).then(async () => { for (let i = 0; i < 40; i += 1) { try { return await readFile(exported, "utf8"); } catch { await new Promise((r) => setTimeout(r, 250)); } } return ""; });
  check("the export's reference list includes the manual entry", exportedText.includes("## 参考文献") && exportedText.includes("近代日本の新聞") && exportedText.includes("新聞社"), JSON.stringify(exportedText.slice(-200)));
  check("the manuscript itself is unchanged", await readFile(manuscript, "utf8") === MAIN);

  await palette("参考文献を見る");
  await list.waitFor({ timeout: 5_000 });
  await list.locator(".bibliography-row").first().click();
  await form.waitFor({ timeout: 5_000 });
  await form.locator('input[name="include"]').uncheck();
  await form.locator(".bibliography-save").click();
  await page.waitForTimeout(800);
  saved = await readBibliography();
  check("an entry can be left out of exports", saved.manual[0].include === false);
  await palette("参考文献を見る");
  await list.waitFor({ timeout: 5_000 });
  await list.locator(".bibliography-row").first().click();
  await form.waitFor({ timeout: 5_000 });
  await form.locator(".bibliography-remove").click();
  await page.waitForTimeout(800);
  saved = await readBibliography();
  check("an entry can be removed", saved.manual.length === 0, JSON.stringify(saved));
} catch (error) {
  check("smoke ran to completion", false, error instanceof Error ? error.message.split("\n")[0] : String(error));
} finally {
  await app?.close().catch(() => undefined);
  if (!process.argv.includes("--keep") && path.dirname(root) === path.resolve(tmpdir()) && path.basename(root).startsWith("maginalia-bibliography-smoke-")) {
    await rm(root, { recursive: true, force: true });
  }
}
const failed = results.filter((result) => !result.ok);
process.stdout.write(`${failed.length === 0 ? "MAGINALIA_BIBLIOGRAPHY_SMOKE_OK" : "MAGINALIA_BIBLIOGRAPHY_SMOKE_FAILED"} ${results.length - failed.length}/${results.length}\n`);
const jsonIndex = process.argv.indexOf("--json");
if (jsonIndex > 0) await writeFile(process.argv[jsonIndex + 1], JSON.stringify(results, null, 2), "utf8");
process.exitCode = failed.length === 0 ? 0 : 1;
