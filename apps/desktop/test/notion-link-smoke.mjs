// Real Electron smoke for the Notion link (Notion / コトバコ): the palette finds the commands by Japanese and by
// romaji, the File menu has the three entries, the import command opens the key step (password field, how-to),
// an unusable key is refused without storing anything, and the dialog closes. Reaching Notion itself is not part
// of this smoke (the container cannot reach api.notion.com); the import path is covered by the unit tests with a
// fake Notion and the real Shelf writer.
// Usage: npm run build && node test/notion-link-smoke.mjs [--shots <dir>] [--json <file>] [--keep]
// For OS encryption in a Linux container run it inside a keyring session (see the handoff); otherwise the
// dialog must say the key cannot be stored safely.
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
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
const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok, detail });
  process.stdout.write(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}\n`);
}

const root = await mkdtemp(path.join(tmpdir(), "maginalia-notion-smoke-"));
let app;
try {
  const fixture = path.join(root, "メモ.md");
  await writeFile(fixture, "# メモ\n\n本文。\n", "utf8");
  const profile = path.join(root, "profile");
  const env = { ...process.env, MAGINALIA_SMOKE_EXPECTED_USER_DATA: profile };
  delete env.ELECTRON_RUN_AS_NODE;
  const extra = process.platform === "linux" ? ["--password-store=gnome-libsecret"] : [];
  app = await _electron.launch({ executablePath: electronExecutable, cwd: desktopRoot, env, args: [`--user-data-dir=${profile}`, ...extra, mainPath, "--smoke-editor", fixture] });
  const page = await app.firstWindow();
  await page.waitForSelector("#open-markdown", { state: "attached", timeout: 60_000 });
  await page.waitForSelector(".maginalia-cm6", { timeout: 20_000 });

  const palette = async (query) => {
    await page.keyboard.press("Control+Shift+P");
    const input = page.locator(".command-palette input").first();
    await input.waitFor({ timeout: 5_000 });
    await input.fill(query);
    await page.waitForTimeout(250);
    return page.locator(".command-palette").first().innerText();
  };
  for (const query of ["Notion 取り込む", "kotobako", "torikomi", "aikagi"]) {
    const text = await palette(query);
    check(`palette finds a Notion command by 「${query}」`, text.includes("Notion"), JSON.stringify(text.slice(0, 160)));
    await page.keyboard.press("Escape");
    await page.waitForTimeout(150);
  }

  const menuLabels = await app.evaluate(({ Menu }) => {
    const labels = [];
    const walk = (menu) => { for (const item of menu?.items ?? []) { labels.push(item.label); walk(item.submenu); } };
    walk(Menu.getApplicationMenu());
    return labels;
  });
  for (const label of ["Notion から引用を取り込む…", "Notion の合鍵を設定…", "Notion の合鍵を外す…"]) {
    check(`the File menu has 「${label}」`, menuLabels.includes(label));
  }

  await palette("Notion から引用を取り込む");
  await page.keyboard.press("Enter");
  const dialog = page.locator("dialog.notion-link-dialog");
  check("the import command opens the dialog", await dialog.waitFor({ timeout: 5_000 }).then(() => true, () => false));
  await page.waitForTimeout(500);
  const secure = await page.locator("#notion-link-token").count() === 1;
  const text = await dialog.innerText();
  if (secure) {
    check("without a key, the key step shows the how-to and a password field", text.includes("インテグレーション") && await page.locator("#notion-link-token").getAttribute("type") === "password");
    if (shotsDir) { await mkdir(shotsDir, { recursive: true }); await page.screenshot({ path: path.join(shotsDir, "notion-key-step.png") }); }
    await page.locator("#notion-link-token").fill("not-a-notion-secret");
    await dialog.getByText("登録する").click();
    const message = await page.waitForFunction(() => {
      const element = document.querySelector(".notion-link-message");
      return element?.dataset.state === "error" ? element.textContent : null;
    }, undefined, { timeout: 10_000 }).then((handle) => handle.jsonValue(), () => "");
    check("an unusable key is refused with a plain message", String(message).includes("合鍵"), JSON.stringify(message));
    check("the field is emptied after a try", await page.locator("#notion-link-token").inputValue() === "");
    if (shotsDir) await page.screenshot({ path: path.join(shotsDir, "notion-key-refused.png") });
  } else {
    check("without OS encryption the dialog refuses to take a key", text.includes("安全にしまえない"), JSON.stringify(text.slice(0, 200)));
  }
  const stored = (await readdir(profile)).filter((name) => name.startsWith("notion-secret"));
  check("nothing was stored", stored.length === 0, JSON.stringify(stored));
  await dialog.getByText("閉じる").click();
  await page.waitForTimeout(300);
  check("閉じる closes the dialog", await dialog.count() === 0);
} catch (error) {
  check("smoke ran to completion", false, error instanceof Error ? error.message.split("\n")[0] : String(error));
} finally {
  await app?.close().catch(() => undefined);
  if (!process.argv.includes("--keep") && path.basename(root).startsWith("maginalia-notion-smoke-")) await rm(root, { recursive: true, force: true });
}
const failed = results.filter((result) => !result.ok);
process.stdout.write(`${failed.length === 0 ? "MAGINALIA_NOTION_SMOKE_OK" : "MAGINALIA_NOTION_SMOKE_FAILED"} ${results.length - failed.length}/${results.length}\n`);
const jsonIndex = process.argv.indexOf("--json");
if (jsonIndex > 0) await writeFile(process.argv[jsonIndex + 1], JSON.stringify(results, null, 2), "utf8");
process.exitCode = failed.length === 0 ? 0 : 1;
