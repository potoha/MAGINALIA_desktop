// End-to-end probe for the backup flow in the real (unpackaged) Electron app,
// against the loopback fake git host (test/fake-git-host.mjs). No real GitHub.
//
// Requirements: SYNC-12, SYNC-33, SYNC-34
//
// Drives: first-run wizard -> tutorial project -> backup status button in the toolbar
// -> "GitHub と接続する" (device flow) -> approve -> "このプロジェクトのバックアップ先を作成"
// -> add a file -> "今すぐ同期" -> the fake host's repository has both commits.
//
// Usage: node test/backup-sync-electron-probe.mjs [--out <dir>] [--json <file>]
//   Windows: works as is (safeStorage uses DPAPI).
//   Linux:   safeStorage needs an unlocked Secret Service, e.g.
//     dbus-run-session -- bash -c 'eval "$(echo -n test | gnome-keyring-daemon --unlock --components=secrets)"; xvfb-run -a node test/backup-sync-electron-probe.mjs'
//   Env: PLAYWRIGHT_MODULE (default "playwright"; "playwright-core" also works).
// Leaves everything it creates under --out (a temp folder by default); deletes nothing.
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { startFakeGitHost } from "./fake-git-host.mjs";

const execFileAsync = promisify(execFile);
const args = process.argv.slice(2);
const argValue = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.resolve(argValue("--out") ?? path.join(os.tmpdir(), "maginalia-backup-e2e"));
const jsonPath = argValue("--json");
fs.mkdirSync(out, { recursive: true });
const work = fs.mkdtempSync(path.join(out, "run-"));
const userData = path.join(work, "profile");
const docs = path.join(work, "docs");
fs.mkdirSync(docs, { recursive: true });

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok: Boolean(ok), detail: String(detail) });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}  ${String(detail).slice(0, 300)}`);
}
function save() {
  if (jsonPath) fs.writeFileSync(jsonPath, JSON.stringify(results, null, 2) + "\n", "utf8");
}

const { _electron: electron } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");
const host = await startFakeGitHost({ root: path.join(work, "host") });
const electronBin = path.join(desktop, "..", "..", "node_modules", "electron", "dist", process.platform === "win32" ? "electron.exe" : "electron");
const launchArgs = [`--user-data-dir=${userData}`, path.join(desktop, "dist", "main", "main.js")];
if (process.platform === "linux") launchArgs.unshift("--no-sandbox", "--password-store=gnome-libsecret");
const env = { ...process.env, MAGINALIA_TEST_SYNC_HOST: host.url, MAGINALIA_TEST_SYNC_CLIENT_ID: host.clientId };
delete env.ELECTRON_RUN_AS_NODE;

let app;
try {
  app = await electron.launch({ executablePath: electronBin, args: launchArgs, cwd: desktop, env, timeout: 90000 });
  // Folder pickers return fresh folders under docs; the browser is not opened.
  await app.evaluate(({ dialog, shell }, dir) => {
    const nodeFs = process.mainModule.require("node:fs");
    const nodePath = process.mainModule.require("node:path");
    let n = 0;
    dialog.showOpenDialog = async () => { const p = nodePath.join(dir, "pick" + (++n)); nodeFs.mkdirSync(p, { recursive: true }); return { canceled: false, filePaths: [p] }; };
    shell.openExternal = async (url) => { globalThis.__opened = (globalThis.__opened ?? []).concat(url); };
  }, docs);
  const shot = (page, name) => page.screenshot({ path: path.join(out, name) }).catch(() => undefined);
  const findWindow = async (pred, tries = 60) => {
    for (let i = 0; i < tries; i++) {
      const w = app.windows().find((x) => pred(x.url()));
      if (w) return w;
      await new Promise((r) => setTimeout(r, 500));
    }
    return null;
  };

  let page = await findWindow((u) => u.includes("index.html"));
  await page.waitForTimeout(1500);
  await page.getByRole("button", { name: "保存場所を選んで設定する" }).click({ timeout: 30000 });
  await page.getByRole("button", { name: "MAGINALIAを開く" }).click({ timeout: 60000 });
  page = await findWindow((u) => u.includes("index.html") && !u.includes("setup="), 80);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((w) => w.setSize(1400, 900)));
  await page.waitForTimeout(4000);

  const status = page.locator("#backup-status");
  await status.waitFor({ timeout: 30000 });
  const inFooter = await status.evaluate((el) => Boolean(el.closest("#workbench > .backup-bar")));
  check("status in the footer, readable without hovering", (await status.isVisible()) && inFooter && (await status.textContent()).includes("バックアップは未設定です"), await status.textContent());
  await shot(page, "backup-01-footer.png");
  const synced = async () => /\d\d:\d\d 同期しました$/.test((await status.textContent()) ?? "");
  const openDialog = async () => {
    await status.click();
    await page.locator("#backup-panel button").last().click();
  };

  await status.focus();
  await page.keyboard.press("Enter");
  await shot(page, "backup-01b-panel.png");
  await page.locator("#backup-panel button").last().press("Enter");
  const dlg = page.locator("#backup-dialog");
  await dlg.waitFor({ timeout: 10000 });
  const text = async () => (await dlg.innerText()).replace(/\n+/g, " / ");
  check("dialog opens from the keyboard and explains the repo permission", (await text()).includes("「repo」権限"), await text());
  await shot(page, "backup-02-dialog.png");

  await dlg.getByRole("button", { name: "GitHub と接続する" }).click();
  await dlg.locator(".backup-code").waitFor({ timeout: 20000 });
  const opened = await app.evaluate(() => globalThis.__opened ?? []);
  const code = await dlg.locator(".backup-code").textContent();
  check("device code shown and the verification page requested", /^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(code ?? "") && opened.length === 1, `${code} ${opened}`);
  await shot(page, "backup-03-code.png");

  host.controls.device("approved");
  await dlg.getByText("として接続しました").waitFor({ timeout: 40000 });
  check("approval detected; account name shown", (await text()).includes(`接続中のアカウント：${host.login}`), await text());

  const picker = dlg.locator("select[data-backup-send]");
  check("creation asks how to send; manual is preselected", (await picker.inputValue()) === "manual", await picker.locator("option:checked").textContent());
  await shot(page, "backup-03b-send-choice.png");
  await dlg.getByRole("button", { name: "このプロジェクトのバックアップ先を作成" }).click();
  await dlg.getByText("最初のバックアップを送りました").waitFor({ timeout: 60000 }).catch(() => undefined);
  const created = await text();
  const repoDirOf = () => {
    const ownerDir = path.join(work, "host", "repos", host.login);
    const names = fs.existsSync(ownerDir) ? fs.readdirSync(ownerDir).filter((n) => n.endsWith(".git")) : [];
    return names.length === 1 ? path.join(ownerDir, names[0]) : null;
  };
  const repoDir = repoDirOf();
  const record = repoDir ? host.controls.repoRecord(host.login, path.basename(repoDir, ".git")) : null;
  check("destination created (private) and first backup sent", created.includes("最初のバックアップを送りました") && (await synced()) && record?.private === true,
    `${created} | repo=${repoDir ? path.basename(repoDir) : "none"} private=${record?.private}`);
  await shot(page, "backup-04-created.png");

  const gitLog = async () => repoDir ? (await execFileAsync("git", ["--git-dir", repoDir, "rev-list", "--count", "main"])).stdout.trim() : "0";
  const gitFiles = async () => repoDir ? (await execFileAsync("git", ["--git-dir", repoDir, "ls-tree", "-r", "--name-only", "main"])).stdout : "";
  const firstFiles = await gitFiles();
  check("first backup holds the project and its .magi, not assets/", firstFiles.includes("project.magi") && firstFiles.includes("manuscript.md") && !firstFiles.includes("assets/"), firstFiles.split("\n").filter(Boolean).length + " files");

  const projectsDir = path.join(docs, "pick1", "projects");
  const projectDir = path.join(projectsDir, fs.readdirSync(projectsDir)[0]);
  fs.writeFileSync(path.join(projectDir, "notes", "e2e-memo.md"), "# 追記メモ\n通し確認で追加。\n", "utf8");
  await dlg.getByRole("button", { name: "今すぐ同期" }).click();
  await page.waitForTimeout(6000);
  const afterFiles = await gitFiles();
  const count = await gitLog();
  check("sync now sends the new file as a second commit", afterFiles.includes("notes/e2e-memo.md") && count === "2" && (await synced()), `commits=${count}`);
  await shot(page, "backup-05-synced.png");

  // A change from "another device" reaches the document that is open here, and saving still works.
  await picker.selectOption("every-30");
  await dlg.getByText("送り方を変更しました").waitFor({ timeout: 10000 }).catch(() => undefined);
  check("the setting can be changed after creation", (await dlg.locator("select[data-backup-send]").inputValue()) === "every-30", await text());
  await dlg.getByRole("button", { name: "閉じる" }).click();
  const footerSend = page.locator("select.backup-bar-send");
  check("the footer shows the setting", (await footerSend.inputValue()) === "every-30", await footerSend.locator("option:checked").textContent());
  await footerSend.selectOption("manual");
  await page.waitForTimeout(1500);
  fs.writeFileSync(path.join(projectDir, "notes", "unsent.md"), "# 未送信\n", "utf8");
  await status.click();
  await page.keyboard.press("Escape");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await page.waitForTimeout(62000);
  check("a saved file that was not sent is announced", (await status.textContent()).includes("未同期のコンテンツがあります"), await status.textContent());
  await shot(page, "backup-05a-unsent.png");
  await status.click();
  await page.locator("#backup-panel").getByRole("button", { name: "今すぐ同期" }).click();
  await page.waitForTimeout(6000);
  check("sync from the footer panel", await synced(), await status.textContent());
  await footerSend.selectOption("every-30");
  await page.waitForTimeout(1500);
  await shot(page, "backup-05c-footer-synced.png");
  const editorText = () => page.locator(".cm-content, .monaco-editor .view-lines").filter({ visible: true }).first().innerText();
  const openText = await editorText().catch((error) => `no editor: ${error.message}`);
  const other = path.join(work, "other-device");
  await execFileAsync("git", ["clone", "-q", repoDir, other]);
  const tracked = (await execFileAsync("git", ["-C", other, "ls-files", "-z"])).stdout.split("\0");
  // The visible editor starts with its file's opening lines.
  // Live preview hides heading marks and draws list marks as bullets.
  const squash = (value) => value.replace(/[\s•#*-]+/g, "");
  const shared = (name) => (squash(openText).startsWith(squash(fs.readFileSync(path.join(other, name), "utf8")).slice(0, 80)) ? 1 : 0);
  const openFile = tracked.filter((name) => name.endsWith(".md")).sort((a, b) => shared(b) - shared(a))[0];
  check("an editor document is open and tracked", Boolean(openFile) && shared(openFile) > 0, `${openFile} | ${openText.slice(0, 60)}`);
  fs.writeFileSync(path.join(other, openFile), "別の端末で書いた行\n", "utf8");
  await execFileAsync("git", ["-C", other, "-c", "user.name=o", "-c", "user.email=o@example.invalid", "commit", "-qam", "other"]);
  await execFileAsync("git", ["-C", other, "push", "-q", "origin", "main"]);
  await openDialog();
  await dlg.getByRole("button", { name: "今すぐ同期" }).click();
  await page.waitForTimeout(6000);
  await dlg.getByRole("button", { name: "閉じる" }).click();
  const received = await editorText();
  check("the open document shows the received text", received.includes("別の端末で書いた行"), received.slice(0, 80));
  await shot(page, "backup-05b-received.png");
  await page.locator(".cm-content, .monaco-editor .view-lines").filter({ visible: true }).first().click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("jushingo");
  await page.keyboard.press("Control+S");
  await page.waitForTimeout(3000);
  const openPath = path.join(docs, "pick1", "projects", fs.readdirSync(path.join(docs, "pick1", "projects"))[0], openFile);
  check("saving after the receive works and keeps the received text", fs.readFileSync(openPath, "utf8").includes("jushingo") && fs.readFileSync(openPath, "utf8").includes("別の端末で書いた行"), fs.readFileSync(openPath, "utf8").slice(0, 80));
  await openDialog();
  await dlg.getByRole("button", { name: "今すぐ同期" }).click();
  await page.waitForTimeout(6000);

  // Workdesk and Shelf: switch the dialog's folder and create their destinations.
  const filesOf = async (name) => {
    const dir = path.join(work, "host", "repos", host.login, name);
    if (!fs.existsSync(dir)) return null;
    return (await execFileAsync("git", ["-c", "core.quotepath=off", "--git-dir", dir, "ls-tree", "-r", "--name-only", "main"])).stdout.split("\n").filter(Boolean);
  };
  const reposNow = () => fs.readdirSync(path.join(work, "host", "repos", host.login)).filter((n) => n.endsWith(".git"));
  fs.writeFileSync(path.join(docs, "pick2", "covers-test.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  for (const [target, label, button] of [["workdesk", "Workdesk", "Workdesk のバックアップ先を作成"], ["shelf", "書架", "書架のバックアップ先を作成"]]) {
    await dlg.locator(`.backup-targets button[data-target="${target}"]`).click();
    const create = dlg.getByRole("button", { name: button });
    await create.waitFor({ timeout: 15000 }).catch(() => undefined);
    const shown = await text();
    await shot(page, `backup-06-${target}-before.png`);
    if (!(await create.count())) { check(`${label}: destination created`, false, shown); continue; }
    await create.click();
    await dlg.getByText("最初のバックアップを送りました").waitFor({ timeout: 60000 }).catch(() => undefined);
    const repo = reposNow().find((n) => n.startsWith(`maginalia-${target}-`));
    const files = repo ? await filesOf(repo) : null;
    await shot(page, `backup-07-${target}-created.png`);
    if (target === "workdesk") {
      check("Workdesk: destination created; child Projects (projects/) not sent", Boolean(files) && files.includes("workdesk.magi") && !files.some((f) => f.startsWith("projects/")) && (await text()).includes("同期済み"), `${repo} ${files?.length} files`);
    } else {
      check("Shelf: destination created; records sent, images not sent", Boolean(files) && files.includes("library.json") && files.some((f) => f.startsWith("books/")) && !files.some((f) => /\.(png|jpe?g|pdf)$/i.test(f)) && (await text()).includes("同期済み"), `${repo} ${files?.length} files`);
    }
  }
  check("footer still shows the project", await synced(), await status.textContent());
  // SYNC-34: the Workdesk's one destination also holds its Projects, except the one with its own.
  const added = await page.evaluate(async () => {
    const opened = await window.maginalia.restoreWorkdesk();
    return window.maginalia.createWorkdeskProject({ workdeskIdentityId: opened.workdesk.workdeskIdentityId, title: "まとめて送る子" });
  });
  await page.waitForTimeout(1500);
  if (!(await dlg.isVisible())) await openDialog();
  await dlg.locator('.backup-targets button[data-target="shelf"]').click();
  await dlg.locator('.backup-targets button[data-target="workdesk"]').click();
  const include = dlg.locator("input[data-backup-include]");
  await include.waitFor({ timeout: 15000 });
  const projectRepos = () => reposNow().filter((n) => n.startsWith("maginalia-project-")).length;
  const deskFiles = () => filesOf(reposNow().find((n) => n.startsWith("maginalia-workdesk-")));
  const sentChildren = async () => (await deskFiles()).filter((f) => f.startsWith("projects/"));
  const deskText = async (file) => (await execFileAsync("git", ["-c", "core.quotepath=off", "--git-dir", path.join(work, "host", "repos", host.login, reposNow().find((n) => n.startsWith("maginalia-workdesk-"))), "show", `main:${file}`])).stdout;
  const until = async (test) => { for (let i = 0; i < 80; i++) { if (await test().catch(() => false)) return true; await new Promise((r) => setTimeout(r, 250)); } return false; };
  check("child Projects: the option is there, off, and says which one has its own destination", !(await include.isChecked()) && (await text()).includes("中のプロジェクトも含める（1 件）") && (await text()).includes("1 件は自分の保存先がある"), `${added?.kind} | ${await text()}`);
  await include.click();
  await dlg.getByText("次の同期から、中のプロジェクトも").waitFor({ timeout: 10000 }).catch(() => undefined);
  check("child Projects: turning it on sends nothing by itself", await include.isChecked() && (await sentChildren()).length === 0, await text());
  await dlg.getByRole("button", { name: "今すぐ同期" }).click();
  const arrived = await until(async () => (await sentChildren()).length > 0);
  await page.waitForTimeout(1500);
  await shot(page, "backup-08-workdesk-include.png");
  const children = await sentChildren();
  const childDirs = new Set(children.map((f) => f.split("/")[1]));
  check("child Projects: in the Workdesk's one destination, without the independent one or any .git", arrived && childDirs.size === 1 && !childDirs.has(path.basename(projectDir)) && !children.some((f) => f.includes(".git/")) && projectRepos() === 1, `${children.length} files | ${await text()}`);
  const childDir = [...childDirs][0];
  const workdeskDir = path.dirname(path.dirname(projectDir));
  const childFile = path.join(workdeskDir, "projects", childDir, "manuscript.md");
  fs.writeFileSync(childFile, "# 子\n\n切り替えの前に書いた文\n");
  await dlg.getByRole("button", { name: "閉じる" }).click();
  // Opening another Project sends the change by itself; the independent Project is what is open now.
  await page.keyboard.press("Control+Shift+P");
  await page.locator(".command-palette input").first().fill(">りさーちてーぶるにもどる");
  await page.waitForTimeout(500);
  await page.keyboard.press("Enter");
  await page.waitForTimeout(2000);
  await shot(page, "backup-08b-home.png");
  await page.getByText("まとめて送る子", { exact: true }).first().click({ timeout: 15000 });
  const switched = await until(async () => (await deskText(`projects/${childDir}/manuscript.md`)).includes("切り替えの前に書いた文"));
  await page.waitForTimeout(1500);
  check("child Projects: opening another Project sends without pressing anything", switched, await status.textContent());
  await status.click();
  const panelText = await page.locator("#backup-panel").innerText();
  check("child Projects: the footer says the Workdesk holds it", panelText.includes("Workdesk のバックアップに含まれています"), panelText);
  await page.locator("#backup-panel button").last().click();
  await dlg.locator('.backup-targets button[data-target="project"]').click();
  await page.waitForTimeout(1500);
  await shot(page, "backup-09-held-project.png");
  await dlg.locator("summary").click();
  await dlg.getByRole("button", { name: "このプロジェクトのバックアップ先を作成" }).click();
  await dlg.getByText("次に Workdesk を同期したときに外れます").waitFor({ timeout: 60000 }).catch(() => undefined);
  check("child Projects: giving it its own destination says it will leave", projectRepos() === 2 && (await sentChildren()).length > 0 && (await text()).includes("次に Workdesk を同期したときに外れます"), await text());
  await shot(page, "backup-10-independent.png");

  const gitConfig = fs.readFileSync(path.join(projectDir, ".git", "config"), "utf8");
  check("no remote URL or token in the project's .git/config", !/url\s*=|127\.0\.0\.1|token/i.test(gitConfig), gitConfig.replace(/\s+/g, " ").slice(0, 200));
  const leaked = [];
  for (const dir of [docs]) {
    const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) { if (e.name !== "objects") walk(p); } else if (e.isFile() && fs.statSync(p).size < 2_000_000) { const t = fs.readFileSync(p, "latin1"); if (t.includes("gho_")) leaked.push(path.relative(work, p)); } } };
    walk(dir);
  }
  const credFile = path.join(userData, "sync-credentials.bin");
  const credText = fs.existsSync(credFile) ? fs.readFileSync(credFile, "latin1") : "";
  check("token is stored encrypted only (no plain token in the folders or the credential file)", fs.existsSync(credFile) && !credText.includes("gho_") && leaked.length === 0, `credentials=${fs.existsSync(credFile)} leaked=${leaked}`);
  // Quitting sends too: the Workdesk's next version no longer holds the Project that became independent.
  await app.close();
  app = undefined;
  const left = await sentChildren();
  check("child Projects: quitting sends, and the independent one is gone from the Workdesk only", left.length === 0 && fs.readFileSync(childFile, "utf8").includes("切り替えの前に書いた文"), `${left.length} files left`);
} catch (error) {
  check("probe finished without an exception", false, error?.stack ?? String(error));
} finally {
  save();
  if (app) await app.close().catch(() => undefined);
  await host.stop().catch(() => undefined);
  console.log("work folder (kept):", work);
}
process.exit(results.every((r) => r.ok) ? 0 : 1);
