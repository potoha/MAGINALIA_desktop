// Real Electron smoke: natural's one status line carries core's backup status, and classic gets it back.
// Usage: npm run build && node test/exo-natural-backup-footer-smoke.mjs   (SHOTS=<dir> to keep a screenshot)
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { acceptQuestions, electronExecutable, mainPath, desktopRoot, firstAppWindow } from "./electron-smoke-launcher.mjs";

const { _electron } = createRequire(import.meta.url)("playwright-core");
let failed = 0;
const check = (name, ok, detail = "") => { if (!ok) failed += 1; process.stdout.write(`${ok ? "PASS" : "FAIL"} ${name}${detail && !ok ? ` — ${detail}` : ""}\n`); };

const profile = path.join(await mkdtemp(path.join(tmpdir(), "maginalia-natural-footer-")), "profile");
await mkdir(path.join(profile, "settings"), { recursive: true });
await writeFile(path.join(profile, "first-run-setup.json"), '{"schemaVersion":1,"stage":"complete"}', "utf8");
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const app = await _electron.launch({ executablePath: electronExecutable, cwd: desktopRoot, env, args: [`--user-data-dir=${profile}`, mainPath] });
try {
  const page = await firstAppWindow(app);
  page.setDefaultTimeout(8000);
  await acceptQuestions(page);
  await page.waitForSelector("#workbench", { state: "attached", timeout: 60_000 });
  await page.waitForTimeout(2000);
  const use = async (exo) => {
    await page.evaluate((id) => window.localStorage.setItem("maginalia.exo.active.v1", id), exo);
    await page.reload();
    await page.waitForSelector(exo === "natural" ? ".exo-natural-statusbar" : "#workbench > .backup-bar", { timeout: 30_000 });
    await page.waitForTimeout(1500);
  };
  await use("natural");
  const bar = page.locator(".exo-natural-statusbar .backup-bar");
  check("one backup status, inside natural's status line", await bar.count() === 1 && await page.locator(".backup-bar").count() === 1);
  check("it says the state in words", (await bar.innerText()).includes("バックアップは未設定です"), await bar.innerText().catch(() => ""));
  const inside = await page.evaluate(() => {
    const line = document.querySelector(".exo-natural-statusbar").getBoundingClientRect();
    const own = document.querySelector("#backup-status").getBoundingClientRect();
    return own.height > 0 && own.top >= line.top - 1 && own.bottom <= line.bottom + 1;
  });
  check("it fits the line's height", inside);
  await page.locator("#backup-status").click();
  const onTop = await page.evaluate(() => [...document.querySelectorAll("#backup-panel button")].every((button) => {
    const box = button.getBoundingClientRect();
    return box.height > 0 && button.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
  }));
  check("☁ opens the small panel, not clipped by the line", await page.locator("#backup-panel").isVisible() && onTop);
  if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, "natural-backup-footer.png") });
  await page.locator("#backup-panel button", { hasText: "バックアップを設定" }).click();
  check("「バックアップを設定」 opens the dialog", await page.locator("#backup-dialog").isVisible());
  await page.keyboard.press("Escape");
  await use("classic");
  check("classic has it back at the bottom of the workbench", await page.locator("#workbench > .backup-bar").isVisible());
} finally {
  await app.close().catch(() => undefined);
}
process.exit(failed === 0 ? 0 : 1);
