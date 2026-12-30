// 仕様: PRJ-03
// Real Electron smoke: with a Research Table open, "Project を開く" opens a Project that belongs to no Research Table,
// both from inside one of the Table's Projects and from the Table's home, without touching the Project's marker.
// Usage: npm run build && node test/open-unlinked-project-smoke.mjs
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { acceptQuestions, electronExecutable, mainPath, desktopRoot, firstAppWindow } from "./electron-smoke-launcher.mjs";

const { _electron } = createRequire(import.meta.url)("playwright-core");
let failed = 0;
const check = (name, ok, detail = "") => { if (!ok) failed += 1; process.stdout.write(`${ok ? "PASS" : "FAIL"} ${name}${detail && !ok ? ` — ${detail}` : ""}\n`); };

const root = await mkdtemp(path.join(tmpdir(), "maginalia-unlinked-"));
const profile = path.join(root, "profile");
const table = path.join(root, "机");
const loose = path.join(root, "研究A");
await mkdir(table);
await mkdir(loose);
await mkdir(path.join(profile, "settings"), { recursive: true });
await writeFile(path.join(profile, "first-run-setup.json"), '{"schemaVersion":1,"stage":"complete"}', "utf8");
const marker = "version = 1\ntype = project\nid = 7b0c6d3e-1111-4222-8333-944445555666\nparent = null\n";
await writeFile(path.join(loose, "project.magi"), marker, "utf8");
await writeFile(path.join(loose, "本稿.md"), "# 本稿\n", "utf8");

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const app = await _electron.launch({ executablePath: electronExecutable, cwd: desktopRoot, env, args: [`--user-data-dir=${profile}`, mainPath] });
try {
  const page = await firstAppWindow(app);
  page.setDefaultTimeout(8000);
  await acceptQuestions(page);
  await page.waitForSelector("#workbench", { state: "attached", timeout: 60_000 });
  await page.waitForTimeout(2000);
  await app.evaluate(({ dialog }) => {
    globalThis.__folder = [];
    globalThis.__asked = [];
    dialog.showOpenDialog = async () => ({ canceled: globalThis.__folder.length === 0, filePaths: globalThis.__folder });
    dialog.showMessageBox = async (...args) => { globalThis.__asked.push(args.at(-1).message); return { response: args.at(-1).defaultId ?? 0, checkboxChecked: false }; };
  });
  await page.evaluate(() => window.localStorage.setItem("maginalia.exo.active.v1", "natural"));
  await page.reload();
  await page.locator(".exo-natural").first().waitFor({ timeout: 30_000 });
  await page.waitForTimeout(2000);
  const choose = (folder) => app.evaluate((_electron, value) => { globalThis.__folder = [value]; }, folder);
  const palette = async (name) => {
    await page.keyboard.press("Control+Shift+P");
    await page.locator(".command-palette input").first().fill(`>${name}`);
    await page.waitForTimeout(400);
    await page.keyboard.press("Enter");
  };
  const answer = async (value) => {
    const dialog = page.locator("dialog.core-name-dialog");
    await dialog.waitFor();
    await dialog.locator("input").first().fill(value);
    await page.keyboard.press("Enter");
  };
  const shows = async (text) => {
    for (let waited = 0; waited < 10_000; waited += 200) {
      if ((await page.locator("body").innerText()).includes(text)) return true;
      await page.waitForTimeout(200);
    }
    return false;
  };
  const openLoose = async (where) => {
    await choose(loose);
    await app.evaluate(() => { globalThis.__asked = []; });
    await palette("ほかのぷろじぇくとをひらく");
    check(`${where}: the Project outside every Table opens`, await shows("本稿.md"), (await page.locator("body").innerText()).slice(0, 600));
    const asked = await app.evaluate(() => globalThis.__asked);
    check(`${where}: it asked first`, asked.some((message) => message.includes("属していません")), asked.join(" / "));
  };

  await choose(table);
  await palette("りさーちてーぶるをつくる");
  await answer("わたしの机");
  await page.waitForTimeout(2000);
  await palette("あたらしいぷろじぇくと");
  await answer("机の中の Project");
  await page.waitForTimeout(2500);
  check("a Project of the Table is open", await shows("机の中の Project"));
  await openLoose("inside a Project");
  await palette("りさーちてーぶるにもどる");
  await page.waitForTimeout(2000);
  await openLoose("from the Table's home");
  check("its marker is unchanged", await readFile(path.join(loose, "project.magi"), "utf8") === marker);
} finally {
  await app.close().catch(() => undefined);
}
process.exit(failed === 0 ? 0 : 1);
