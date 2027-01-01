// TUT-01, TUT-02, TUT-03, TUT-04, TUT-05, TUT-07, TUT-08
// Real Electron smoke for チュートリアル（基礎）, from an empty profile to a PDF on disk, in every screen: once with
// 「代わりにやる」 only (auto), and once by pressing with the mouse whatever the ring points at (hand).
// SHOTS=<folder> writes pictures. Usage: npm run build && node test/tutorial-smoke.mjs [classic|natural|simple] [auto|hand]
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { acceptQuestions, electronExecutable, mainPath, desktopRoot, firstAppWindow } from "./electron-smoke-launcher.mjs";

const { _electron } = createRequire(import.meta.url)("playwright-core");
let failed = 0;
let label = "";
const check = (name, ok, detail = "") => { if (!ok) failed += 1; process.stdout.write(`${ok ? "PASS" : "FAIL"} [${label}] ${name}${detail && !ok ? ` — ${detail}` : ""}\n`); };
const allFiles = async (folder) => (await readdir(folder, { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile()).map((entry) => path.join(entry.parentPath, entry.name));

async function runTutorial(screen, mode) {
  label = `${screen} ${mode}`;
  const root = await mkdtemp(path.join(tmpdir(), "maginalia-tutorial-"));
  const profile = path.join(root, "profile");
  const shelf = path.join(root, "shelf");
  const table = path.join(root, "机");
  const pdf = path.join(root, "レポート.pdf");
  // The person's own shelf, with one quotation of their own that must stay as it is.
  const own = path.join(shelf, "annotations", "annotation-0.json");
  const ownText = JSON.stringify({ type: "annotation", version: "0.1", id: "ann:01ARZ3NDEKTSV4RRFFQ69G5FAV", source: "isbn:9780000000002", location: { page: 12 }, quote: "近代の思想は、翻訳の言葉から始まった。", deviceMetadata: { maginaliaReviewer: { version: 1, annotationId: "own", digest: "sha256:own" } } });
  await mkdir(path.join(shelf, "books"), { recursive: true });
  await mkdir(path.join(shelf, "annotations"));
  await mkdir(table);
  await writeFile(path.join(shelf, "library.json"), JSON.stringify({ type: "library", version: "0.1", name: "試験の本棚", booksPath: "books", annotationsPath: "annotations" }), "utf8");
  await writeFile(path.join(shelf, "books", "9780000000002.json"), JSON.stringify({ type: "book", version: "0.1", id: "isbn:9780000000002", isbn13: "9780000000002", title: "近代日本の思想", authors: ["山田太郎"], publisher: "思想社", year: 2020 }), "utf8");
  await writeFile(own, ownText, "utf8");
  await mkdir(path.join(profile, "settings"), { recursive: true });
  await writeFile(path.join(profile, "first-run-setup.json"), '{"schemaVersion":1,"stage":"complete"}', "utf8");
  await writeFile(path.join(profile, "shelf_location.yml"), [
    "version: 1", "", "private_shelf:", `  registry: ${JSON.stringify(shelf)}`, "  urls:", "    github: null", "    homepage: null", "    other: []", "",
    "public_shelf:", "  registry: null", "  urls:", "    github: null", "    homepage: null", "    other: []", ""
  ].join("\n"), "utf8");

  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await _electron.launch({ executablePath: electronExecutable, cwd: desktopRoot, env, args: [`--user-data-dir=${profile}`, ...(process.env.SHOTS ? ["--force-device-scale-factor=2"] : []), mainPath] });
  const page = await firstAppWindow(app);
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on("crash", () => errors.push("renderer crashed"));
  app.process().stderr.on("data", (data) => { if (process.env.DEBUG_APP) process.stdout.write(data); });
  app.on("close", () => { if (process.env.DEBUG_APP) process.stdout.write("APP CLOSED\n"); });
  page.on("pageerror", (error) => errors.push(error.message));
  await acceptQuestions(page);

  async function until(probe, ms = 10_000) {
    for (let waited = 0; waited < ms; waited += 100) { if (await probe()) return true; await page.waitForTimeout(100); }
    return false;
  }
  const shot = async (name) => { if (process.env.SHOTS) { await page.waitForTimeout(500); await page.screenshot({ path: path.join(process.env.SHOTS, `${screen}-${mode}-${name}.png`) }); } };
  const palette = async (name) => {
    await page.keyboard.press("Control+Shift+P");
    await page.locator(".command-palette input").first().fill(`>${name}`);
    await page.waitForTimeout(400);
    await page.keyboard.press("Enter");
  };
  const folders = async () => (await readdir(table, { recursive: true, withFileTypes: true })).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  const card = page.locator(".tutorial-card");
  const step = () => card.getAttribute("data-step").catch(() => null);
  const doIt = card.locator('[data-command="maginalia.tutorial.doIt"]');
  const next = card.locator('[data-command="maginalia.tutorial.next"]');
  const ring = () => page.evaluate(() => {
    const element = document.querySelector(".tutorial-ring:popover-open");
    const box = element?.getBoundingClientRect();
    const cardBox = document.querySelector(".tutorial-card").getBoundingClientRect();
    return box === undefined ? null : {
      x: box.left + box.width / 2, y: box.top + box.height / 2,
      covered: cardBox.left < box.right && cardBox.right > box.left && cardBox.top < box.bottom && cardBox.bottom > box.top
    };
  });
  const press = async () => {
    // The ring looks again five times a second, and settles after a panel has opened.
    await page.waitForTimeout(500);
    let at = null;
    await until(async () => { const before = at; at = await ring(); return at !== null && before !== null && Math.abs(before.x - at.x) + Math.abs(before.y - at.y) < 1; }, 6000);
    check(`the ring points at something (${await step()})`, at !== null);
    if (at === null) return false;
    check(`the card is clear of the ring (${await step()})`, !at.covered);
    await page.mouse.click(at.x, at.y);
    return true;
  };
  const answer = async (value) => {
    const dialog = page.locator("dialog.core-name-dialog");
    if (!await until(() => dialog.isVisible(), 1500)) return false;
    await dialog.locator("input").first().fill(value);
    await page.keyboard.press("Enter");
    return true;
  };

  try {
    await page.waitForSelector("#workbench", { state: "attached", timeout: 60_000 });
    await page.waitForTimeout(2000);
    await app.evaluate(({ BrowserWindow, dialog }, target) => {
      const win = BrowserWindow.getAllWindows()[0];
      win.unmaximize();
      win.setBounds({ x: 0, y: 0, width: 1280, height: 800 });
      globalThis.__folder = [];
      dialog.showOpenDialog = async () => ({ canceled: globalThis.__folder.length === 0, filePaths: globalThis.__folder });
      dialog.showMessageBox = async (...args) => ({ response: args.at(-1).defaultId ?? 0, checkboxChecked: false });
      globalThis.__saves = 0;
      // The first time the person changes their mind.
      dialog.showSaveDialog = async () => (globalThis.__saves++ === 0 ? { canceled: true, filePath: "" } : { canceled: false, filePath: target });
    }, pdf);
    if (screen !== "classic") {
      // Not through the chooser: it opens natural in a window of its own.
      await page.evaluate((exo) => window.localStorage.setItem("maginalia.exo.active.v1", exo), screen);
      await page.reload();
      await page.locator(`.exo-${screen}`).first().waitFor({ timeout: 30_000 });
      await page.waitForTimeout(2000);
    }
    await app.evaluate((_electron, folder) => { globalThis.__folder = [folder]; }, table);

    // ------------------------------------------------------------ choosing the level
    await palette("チュートリアルをえらぶ");
    await card.waitFor();
    await shot("00-levels");
    check("only 基礎 can be chosen for now", await card.locator(".tutorial-level:enabled").count() === 1);
    await card.locator(".tutorial-level", { hasText: "基礎" }).click();

    // ------------------------------------------------------------ every step
    const seen = [];
    const texts = [];
    for (let guard = 0; guard < 30; guard += 1) {
      const id = await step();
      if (id === "finish") break;
      seen.push(id);
      await shot(`${String(seen.length).padStart(2, "0")}-${id}`);
      texts.push(await card.innerText());
      const acts = await doIt.count() > 0;
      if (!acts) {
        if (id === "capture") {
          const caption = card.locator(".tutorial-caption");
          const first = await caption.innerText();
          await card.getByRole("button", { name: "次の画面 ›" }).click();
          check("the pictures turn", first !== await caption.innerText() && await card.locator("img").evaluate((image) => image.decode().then(() => image.naturalWidth > 0)));
          await card.locator(".tutorial-picture-frame").click();
          await shot("capture-large");
          await card.locator(".tutorial-picture-frame").click();
        }
        await next.click();
      } else if (mode === "auto" || id === "samples") {
        await doIt.click();
        if (id === "home") await answer("わたしの机");
        if (id === "pdf") {
          check("a cancelled save is explained and can be tried again", await until(async () => (await card.innerText()).includes("書き出しをやめました"), 40_000), await card.innerText());
          await doIt.click();
        }
      } else if (id === "level" && screen === "simple") {
        // This screen has one heading button: the card changes the level.
        await doIt.click();
      } else if (id === "home") {
        // No Research Table yet: its button may be in a closed menu, so the card makes it.
        await doIt.click();
        await answer("わたしの机");
      } else if (!await press()) {
        break;
      } else if (id === "project" || id === "manuscript") {
        const name = id === "project" ? "手で作った Project" : "さいわいについて";
        if (screen === "classic" && id === "manuscript") await press();
        if (!await answer(name)) { await page.keyboard.type(name); await page.keyboard.press("Enter"); }
      } else if (id === "search") {
        await page.keyboard.type("さいわい");
        await page.keyboard.press("Enter");
      } else if (id === "pdf") {
        if (screen === "simple") await press();
        await page.waitForTimeout(3000);
        check("a cancelled save leaves the step open", await step() === "pdf");
        await press();
      }
      if (!await until(async () => await step() !== id, 40_000)) {
        await shot(`stuck-${id}`);
        check(`goes on after ${id}`, false, await card.innerText());
        break;
      }
    }
    await shot("99-end");
    check("reaches the end through every step", await step() === "finish" && ["welcome", "home", "project", "manuscript", "capture", "import", "samples", "search", "choose", "insert", "heading", "level", "print", "pdf"].every((id) => seen.includes(id)), seen.join(" "));
    check("no page shows an English message", texts.every((text) => !/error|failed|undefined|unavailable/iu.test(text)));
    await page.waitForTimeout(2500);

    // ------------------------------------------------------------ what is on disk
    const written = (await allFiles(table)).filter((file) => file.endsWith(".md") && path.basename(file).includes("さいわい"));
    const manuscript = written.length === 1 ? await readFile(written[0], "utf8") : "";
    check("one manuscript, with the heading above the quotation", /^#{2,3} さいわいとは何か$/mu.test(manuscript) && manuscript.indexOf("さいわいとは何か") < manuscript.indexOf("maginalia:quote-ref") && manuscript.includes("ann:01JABCDEFGHJKMNPQRSTVWXYZ1"), `${written.join(" ")}\n${manuscript}`);
    check("the PDF is a PDF", (await readFile(pdf).catch(() => Buffer.alloc(0))).subarray(0, 4).toString("latin1") === "%PDF");
    check("three quotations are added and the person's own is untouched", (await readdir(path.join(shelf, "annotations"))).length === 4 && await readFile(own, "utf8") === ownText);

    // ------------------------------------------------------------ closing
    await next.click();
    check("おわる puts the card and the ring away", await until(async () => await card.count() === 0 && await page.locator(".tutorial-ring").count() === 0));

    if (mode === "auto") {
      // A second time: the names that are taken are passed over, and the card can be moved.
      await palette("チュートリアル（基礎）");
      await card.waitFor();
      const before = await card.boundingBox();
      await page.mouse.move(before.x + 60, before.y + 20);
      await page.mouse.down();
      await page.mouse.move(before.x - 240, before.y - 100, { steps: 5 });
      await page.mouse.up();
      const after = await card.boundingBox();
      check("the card can be dragged", Math.abs(after.x - before.x + 300) < 4, JSON.stringify([before, after]));
      for (const id of ["welcome", "home", "project"]) {
        await until(async () => await step() === id);
        await (id === "welcome" ? next : doIt).click();
        await until(async () => await step() !== id, 20_000);
      }
      check("a second run makes a Project of its own", await step() === "manuscript" && (await folders()).filter((name) => name.startsWith("はじめてのレポート")).length === 2, `${await step()} ${(await folders()).join(" ")}`);
      await card.locator(".tutorial-close").click();
      check("× closes it in the middle", await until(async () => await card.count() === 0));
    }
    check("no script errors", errors.length === 0, errors.join(" / "));
  } catch (error) {
    check("runs to the end", false, `${await step()}: ${error.stack}`);
    await shot("crash").catch(() => undefined);
  } finally {
    await app.close().catch(() => undefined);
    await rm(root, { recursive: true, force: true }).catch(() => undefined);
  }
}

const [onlyScreen, onlyMode] = process.argv.slice(2);
for (const screen of ["classic", "natural", "simple"]) {
  for (const mode of ["auto", "hand"]) {
    if ((onlyScreen === undefined || onlyScreen === screen) && (onlyMode === undefined || onlyMode === mode)) await runTutorial(screen, mode);
  }
}
process.stdout.write(failed === 0 ? "ALL PASS\n" : `${failed} FAILED\n`);
process.exitCode = failed === 0 ? 0 : 1;
