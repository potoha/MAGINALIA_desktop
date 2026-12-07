// Container-only probe for the backup flow in the real (unpackaged) Electron app.
// Drives: first-run wizard -> tutorial project -> backup status button -> connect
// (device flow against test/fake-git-host.mjs) -> create destination -> edit -> sync now.
// Linux needs an unlocked Secret Service (safeStorage refuses plain text), e.g.:
//   dbus-run-session -- bash -c 'eval "$(echo -n test | gnome-keyring-daemon --unlock --components=secrets)"; xvfb-run -a node apps/desktop/test/backup-sync-electron-probe.mjs'
// Env: PLAYWRIGHT_MODULE (default "playwright"), E2E_OUT (default <tmp>/maginalia-backup-e2e).
import { startFakeGitHost } from "./fake-git-host.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
const { _electron: electron } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");
const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = process.env.E2E_OUT ?? path.join(os.tmpdir(), "maginalia-backup-e2e");
fs.mkdirSync(out, { recursive: true });
const work = fs.mkdtempSync(path.join(out, "run-"));
const userData = path.join(work, "profile");
const docs = path.join(work, "docs"); fs.mkdirSync(docs, { recursive: true });
const host = await startFakeGitHost({ root: path.join(work, "host") });
const shot = (page, name) => page.screenshot({ path: path.join(out, name) });
const app = await electron.launch({
  executablePath: path.join(desktop, "..", "..", "node_modules", "electron", "dist", process.platform === "win32" ? "electron.exe" : "electron"),
  args: ["--no-sandbox", "--password-store=gnome-libsecret", `--user-data-dir=${userData}`, path.join(desktop, "dist/main/main.js")],
  cwd: desktop,
  env: { ...process.env, ELECTRON_RUN_AS_NODE: "", MAGINALIA_TEST_SYNC_HOST: host.url, MAGINALIA_TEST_SYNC_CLIENT_ID: host.clientId },
  timeout: 60000,
});
await app.evaluate(({ dialog, shell }, dir) => {
  const fs = process.mainModule.require("node:fs");
  let n = 0;
  dialog.showOpenDialog = async () => { const p = dir + "/pick" + (++n); fs.mkdirSync(p, { recursive: true }); return { canceled: false, filePaths: [p] }; };
  shell.openExternal = async (url) => { globalThis.__opened = (globalThis.__opened ?? []).concat(url); };
}, docs);
let page;
for (let i = 0; i < 30 && !page; i++) { await new Promise(r => setTimeout(r, 500)); page = app.windows().find(w => w.url().includes("index.html")); }
await page.waitForTimeout(1500);
await page.getByRole("button", { name: "保存場所を選んで設定する" }).click();
await page.getByRole("button", { name: "MAGINALIAを開く" }).click({ timeout: 30000 });
for (let i = 0; i < 40; i++) { await new Promise(r => setTimeout(r, 500)); const w = app.windows().find(x => x.url().includes("index.html") && !x.url().includes("setup=")); if (w) { page = w; break; } }
await page.waitForTimeout(4000);
await shot(page, "01-main.png");
const status = page.locator("#backup-status");
console.log("status:", await status.textContent(), "| aria:", await status.getAttribute("aria-label"));
console.log("visible:", await status.isVisible(), await page.locator("#document-status").isVisible());
console.log("ancestors:", await status.evaluate((el) => { const out = []; let n = el; while (n && out.length < 8) { out.push(n.tagName + "#" + n.id + "." + n.className + (getComputedStyle(n).display === "none" ? "[none]" : "") + (n.hidden ? "[hidden]" : "")); n = n.parentElement; } return out.join(" < "); }));
await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach(w => w.setSize(1400, 900)));
await page.waitForTimeout(500);
await shot(page, "01b-wide.png");
await status.focus();
await page.keyboard.press("Enter");
await page.waitForTimeout(800);
await shot(page, "02-dialog.png");
console.log("dialog text:", (await page.locator("#backup-dialog").innerText()).replace(/\n+/g, " / "));

const dlg = page.locator("#backup-dialog");
const txt = async () => (await dlg.innerText()).replace(/\n+/g, " / ");
await dlg.getByRole("button", { name: "GitHub と接続する" }).click();
await page.waitForTimeout(1500);
console.log("code shown:", await txt());
console.log("opened:", await app.evaluate(() => globalThis.__opened));
await shot(page, "03-code.png");
host.controls.device("approved");
await dlg.getByText("として接続しました").waitFor({ timeout: 30000 });
console.log("connected:", await txt());
await shot(page, "04-connected.png");
await dlg.getByRole("button", { name: "このプロジェクトのバックアップ先を作成" }).click();
await page.waitForTimeout(5000);
console.log("created:", await txt());
console.log("status:", await status.textContent());
await shot(page, "05-created.png");
const reqs = host.controls.requests().filter(r => r.path.includes("/user/repos") && r.method === "POST");
console.log("POST /user/repos:", reqs.length);
const projDir = path.join(docs, "pick1", "projects", fs.readdirSync(path.join(docs, "pick1", "projects"))[0]);
fs.writeFileSync(path.join(projDir, "notes", "e2e-memo.md"), "# 追記メモ\n通し確認で追加。\n");
const btn = dlg.getByRole("button", { name: "今すぐ同期" });
if (await btn.count()) { await btn.click(); await page.waitForTimeout(5000); console.log("after sync:", await txt()); console.log("status:", await status.textContent()); }
await shot(page, "06-synced.png");
// inspect bare repos on the host
const { execFileSync } = await import("node:child_process");
const hostRoot = path.join(work, "host");
const found = execFileSync("find", [hostRoot, "-maxdepth", "4", "-type", "d", "-name", "*.git"]).toString().trim().split("\n");
for (const dir of found) { try { console.log("bare:", dir, execFileSync("git", ["--git-dir", dir, "log", "--format=%h %s", "-3", "main"]).toString().trim() + " | files: " + execFileSync("git", ["--git-dir", dir, "ls-tree", "-r", "--name-only", "main"]).toString().trim()); } catch (e) { console.log("bare:", dir, "no main"); } }
await app.close();
await host.stop();
