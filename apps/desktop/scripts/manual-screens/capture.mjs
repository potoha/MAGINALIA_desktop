// Takes the user manual's screenshots (manual/images/) from the real app, in temporary profiles with the made-up
// report of sample.mjs. No real user data is read. Only the natural screen is shown.
// Needs: npm run build, playwright-core, sharp, and (for the approval picture) `uv sync` in sidecars/reviewer.
// Usage: node apps/desktop/scripts/manual-screens/capture.mjs [scene ...]
//   On Linux without a display: xvfb-run -a -s "-screen 0 3400x2400x24" with ELECTRON_DISABLE_SANDBOX=1, and fonts-noto-cjk.
//   The backup window also needs a keyring there: run inside dbus-run-session with gnome-keyring, MANUAL_KEYRING=1.
import { copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { acceptQuestions, electronExecutable, mainPath, desktopRoot, firstAppWindow } from "../../test/electron-smoke-launcher.mjs";
import { DRAFT, FINISHED, HERO_QUOTE, MARKS, magicap, prepare } from "./sample.mjs";

const { _electron } = createRequire(import.meta.url)("playwright-core");
const out = fileURLToPath(new URL("../../../../manual/images/", import.meta.url));
await mkdir(out, { recursive: true });
const only = process.argv.slice(2);
const failures = [];

const save = async (name, png) => {
  const info = await sharp(png).resize({ width: 1600, withoutEnlargement: true }).png({ palette: true, quality: 90, effort: 8 }).toFile(path.join(out, `${name}.png`));
  console.log(`saved ${name}.png ${info.width}x${info.height} ${Math.round(info.size / 1024)} KB`);
};

async function scene(name, { text = null, setup = false }, work) {
  if (only.length > 0 && !only.includes(name)) return;
  const root = await mkdtemp(path.join(tmpdir(), "maginalia-manual-"));
  const made = text === null ? { project: null, profile: path.join(root, "profile") } : await prepare(root, { exo: "natural", text });
  await mkdir(path.join(root, "わたしの机"), { recursive: true });
  if (text === null && !setup) {
    const shelf = await prepare(path.join(root, "shelf-only"), { exo: "natural", text: "" });
    made.profile = shelf.profile;
  }
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.MAGINALIA_SMOKE_DEFAULT_EXO;
  const app = await _electron.launch({ executablePath: electronExecutable, cwd: desktopRoot, env, args: [`--user-data-dir=${made.profile}`, "--force-device-scale-factor=2", ...(process.env.MANUAL_KEYRING ? ["--password-store=gnome-libsecret"] : []), mainPath] });
  let page;
  try {
    page = await firstAppWindow(app);
    page.setDefaultTimeout(12_000);
    await acceptQuestions(page);
    const size = async (width, height) => {
      await app.evaluate(({ BrowserWindow }, box) => { for (const win of BrowserWindow.getAllWindows()) { win.unmaximize(); win.setContentSize(box.width, box.height); } }, { width, height });
      await page.waitForTimeout(700);
    };
    await app.evaluate(({ dialog }) => {
      globalThis.picked = [];
      dialog.showOpenDialog = async () => ({ canceled: globalThis.picked.length === 0, filePaths: globalThis.picked });
      dialog.showMessageBox = async (...args) => ({ response: args.at(-1).defaultId ?? 0, checkboxChecked: false });
    });
    const pick = (folder) => app.evaluate((_e, value) => { globalThis.picked = [value]; }, folder);
    const command = async (query) => {
      await page.keyboard.press("Control+Shift+P");
      await page.locator(".command-palette input").first().fill(`>${query}`);
      await page.waitForTimeout(500);
      await page.keyboard.press("Enter");
      await page.waitForTimeout(900);
    };
    const whole = async (file) => { await page.waitForTimeout(600); await save(file, await page.screenshot()); };
    /** The part of the window around the given elements, with a margin. */
    const part = async (file, locators, margin = 0, extra = {}) => {
      await page.waitForTimeout(600);
      const boxes = [];
      for (const locator of locators) boxes.push(await locator.boundingBox());
      const view = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
      const x = Math.max(0, Math.min(...boxes.map((b) => b.x)) - margin); const y = Math.max(0, Math.min(...boxes.map((b) => b.y)) - margin);
      const right = Math.min(view.width, Math.max(...boxes.map((b) => b.x + b.width)) + margin);
      const bottom = Math.min(view.height, Math.max(...boxes.map((b) => b.y + b.height)) + margin, extra.maxBottom ?? Infinity);
      await save(file, await page.screenshot({ clip: { x, y, width: right - x, height: bottom - y } }));
    };
    const panel = (id) => page.locator(".dv-groupview", { has: page.locator(`[data-tab-panel="${id}"]`) }).first();
    const show = async (id) => { await page.locator(`[data-tab-panel="${id}"]`).first().click(); await page.waitForTimeout(500); };
    if (!setup) {
      await page.locator(".exo-natural").waitFor({ timeout: 60_000 });
      await page.waitForTimeout(2000);
      await size(1440, 900);
    }
    if (made.project !== null) {
      await pick(made.project);
      await command("maginalia.project.open");
      await page.locator(".exo-natural-row:visible, .exo-natural-row-face:visible").filter({ hasText: "レポート本文" }).first().click();
      await page.waitForFunction(() => document.body.innerText.includes("本はどこで読まれてきたのか"));
      await page.waitForTimeout(800);
    }
    await work({ app, page, root, size, pick, command, whole, part, panel, show });
  } catch (error) {
    failures.push(name);
    console.log(`FAILED ${name}: ${error instanceof Error ? error.message.split("\n").slice(0, 4).join(" | ") : error}`);
    await page?.screenshot({ path: path.join(tmpdir(), `manual-failed-${name}.png`) }).catch(() => undefined);
  } finally {
    await app.close().catch(() => undefined);
    await rm(root, { recursive: true, force: true }).catch(() => undefined);
  }
}

const searchShelf = async (page) => {
  const input = page.locator('[data-panel="library"] input').first();
  await input.fill("読"); await input.press("Enter");
  await page.waitForTimeout(900);
};
const chooseHero = (page) => page.locator('[data-panel="library"]').locator(".exo-natural-row:visible, .exo-natural-row-face:visible").filter({ hasText: HERO_QUOTE }).first().click();

await scene("setup", { setup: true }, async ({ page, size, whole }) => {
  await page.locator("#first-run-setup").waitFor({ timeout: 60_000 });
  await size(1000, 720);
  await whole("02-setup");
});

await scene("tutorial", {}, async ({ page, root, pick, command, whole, part, panel }) => {
  const card = page.locator(".tutorial-card");
  const doIt = card.locator('[data-command="maginalia.tutorial.doIt"]');
  const next = card.locator('[data-command="maginalia.tutorial.next"]');
  const at = (step) => page.waitForFunction((id) => document.querySelector(".tutorial-card")?.getAttribute("data-step") === id, step);
  const answer = async (value) => { const dialog = page.locator("dialog.core-name-dialog"); await dialog.waitFor(); await dialog.locator("input").first().fill(value); await page.keyboard.press("Enter"); };
  await command("チュートリアルをえらぶ");
  await card.waitFor();
  await part("02-tutorial-levels", [card]);
  await card.locator(".tutorial-level", { hasText: "基礎" }).click();
  await at("welcome"); await next.click();
  await at("home"); await pick(path.join(root, "わたしの机")); await doIt.click(); await answer("わたしの机");
  await at("project"); await page.waitForTimeout(1500);
  await whole("02-tutorial-step");
  await doIt.click(); await at("manuscript"); await doIt.click();
  await at("capture");
  await card.locator('[data-command="maginalia.tutorial.close"]').first().click().catch(() => undefined);
  await page.waitForTimeout(800);
  await command("maginalia.workdesk.return");
  await page.waitForTimeout(800);
  await part("04-research-table", [panel("workspace")], 0);
});

await scene("write", { text: DRAFT }, async ({ page, command, whole, part, panel, show }) => {
  await part("04-files", [panel("workspace")], 0);
  await searchShelf(page);
  await page.locator(".cm-line", { hasText: "水野は、車内の読者について" }).click();
  await page.keyboard.press("End"); await page.keyboard.press("ArrowDown");
  await chooseHero(page);
  await part("07-shelf", [panel("library")], 0);
  await page.locator('[data-panel="library"]').getByRole("button", { name: "選んだ引用を挿入" }).click();
  await page.waitForTimeout(1200);
  await page.locator(".cm-line", { hasText: "ここで注目したいのは" }).click();
  await whole("03-screen");
  await part("07-inserted", [page.locator(".exo-natural .cm-scroller")]);
  await page.locator(".exo-natural-inputbar").click();
  await page.locator(".command-palette input").first().fill(">insatsu");
  await page.waitForTimeout(700);
  await part("03-command", [page.locator(".command-palette")]);
  await page.keyboard.press("Escape");
  await command("機能の一覧を開く");
  await whole("03-functions");
});

await scene("marks", { text: MARKS }, async ({ page, part }) => {
  await page.locator(".cm-content").click({ position: { x: 300, y: 5 } }).catch(() => undefined);
  await page.keyboard.press("Control+Home");
  await part("05-marks", [page.locator(".exo-natural .cm-scroller")]);
  await page.locator('.exo-natural-toolbar [aria-label="注"]').first().click();
  await page.waitForTimeout(700);
  const bar = await page.locator(".exo-natural-toolbar").first().boundingBox();
  await save("05-toolbar", await page.screenshot({ clip: { x: bar.x - 8, y: bar.y - 6, width: bar.width + 16, height: 215 } }));
});

await scene("check", { text: `${FINISHED}\n駅の売店については、次の節で述べる[^1]。\n` }, async ({ page, part }) => {
  await page.getByText("チェックする", { exact: true }).first().click();
  const dialog = page.locator("dialog[open]").first();
  await dialog.waitFor();
  await part("08-check", [dialog]);
});

await scene("export", { text: FINISHED }, async ({ page, size, command, whole, part, panel, show }) => {
  await size(1440, 1200);
  await show("export");
  await part("08-export", [panel("export")], 0);
  await size(1440, 900);
  await command("maginalia.renderer.showPrintView");
  await page.waitForTimeout(6000);
  await whole("08-print");
  await command("書き出しを縦書きに");
  await page.waitForTimeout(6000);
  await whole("08-vertical");
});

await scene("history", { text: FINISHED }, async ({ page, command, whole, part }) => {
  await page.locator(".cm-line", { hasText: "ここで注目したいのは" }).click();
  await page.keyboard.press("End");
  for (const words of ["この一文は、あとで書き直す。", "車内という場所の条件も考えたい。"]) { await page.keyboard.type(words); await page.keyboard.press("Control+S"); await page.waitForTimeout(1500); }
  await command("maginalia.documentHistory.open");
  await page.waitForTimeout(1200);
  await whole("09-history");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(500);
  await page.locator("#backup-status").click();
  await page.locator("#backup-panel button", { hasText: "バックアップを設定" }).click();
  await page.waitForTimeout(800);
  await part("09-backup", [page.locator("#backup-dialog")]);
});

await scene("customize", { text: FINISHED }, async ({ app, page, command, whole, part }) => {
  await searchShelf(page);
  await command("夜");
  await page.locator(".cm-line", { hasText: "ここで注目したいのは" }).click();
  await whole("10-night");
  await command("紙");
  await command("画面の形を切り替える");
  await part("10-switch", [page.locator("dialog.exo-switch-dialog")]);
  await page.keyboard.press("Escape");
  // The settings have a window of their own.
  const opened = app.waitForEvent("window");
  await page.getByRole("button", { name: "設定", exact: true }).first().click();
  const settings = await opened;
  await settings.waitForTimeout(3000);
  await save("10-settings", await settings.screenshot());
});

await scene("reviewer", { text: FINISHED }, async ({ app, page, size, command }) => {
  await command("maginalia.shelf.openReviewer");
  const view = (code) => app.evaluate(async ({ webContents }, source) => webContents.getAllWebContents().find((c) => /^http:\/\/(127\.0\.0\.1|localhost):/u.test(c.getURL()))?.executeJavaScript(source, true), code);
  for (let i = 0; i < 120 && !(await view("document.readyState === 'complete' && !!document.body.innerText.trim()").catch(() => false)); i += 1) await page.waitForTimeout(500);
  const picture = async (file) => {
    await page.waitForTimeout(900);
    await save(file, Buffer.from(await app.evaluate(async ({ webContents }) => (await webContents.getAllWebContents().find((c) => /^http:\/\/(127\.0\.0\.1|localhost):/u.test(c.getURL())).capturePage()).toPNG().toString("base64")), "base64"));
  };
  await size(1360, 900);
  const bytes = (await magicap()).toString("base64");
  await view(`(async()=>{const bytes=Uint8Array.from(atob(${JSON.stringify(bytes)}),c=>c.charCodeAt(0));const input=document.querySelector('input[type=file]');const data=new DataTransfer();data.items.add(new File([bytes],'汽車と読書.magicap'));input.files=data.files;input.dispatchEvent(new Event('change',{bubbles:true}));return true})()`);
  await picture("06-import");
  const pressed = async (text) => { for (let i = 0; i < 60; i += 1) { if (await view(`(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.offsetParent&&b.innerText.trim()===${JSON.stringify(text)});b?.click();return !!b})()`)) return; await page.waitForTimeout(250); } throw new Error(`no button ${text}: ${await view("document.body.innerText")}`); };
  await size(1360, 1380);
  await pressed("取り込む"); await pressed("文字認識へ"); await pressed("OCRを使わず入力する");
  await page.waitForTimeout(1500);
  await view(`(()=>{const put=(label,value)=>{const l=[...document.querySelectorAll('label')].find(l=>l.innerText.trim().startsWith(label));const e=l.control??l.querySelector('input,textarea');e.value=value;e.dispatchEvent(new Event('input',{bubbles:true}))};put('引用本文',${JSON.stringify(HERO_QUOTE)});put('ページ','48');put('メモ','「声を落とす」に注目。黙読のはじまり？');document.activeElement?.blur();scrollTo(0,150);return true})()`);
  await picture("06-approve");
});

if (only.length === 0 || only.includes("phone")) {
  for (const name of ["capture-1-book", "capture-2-photo", "capture-3-select", "capture-4-send"]) {
    await copyFile(path.join(desktopRoot, "src/features/tutorial/renderer/pictures", `${name}.jpg`), path.join(out, `06-${name}.jpg`));
    console.log(`copied 06-${name}.jpg`);
  }
}
if (failures.length > 0) { console.log(`FAILED scenes: ${failures.join(", ")}`); process.exitCode = 1; }
