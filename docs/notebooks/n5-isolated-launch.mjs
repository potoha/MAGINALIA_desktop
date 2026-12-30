// Helper for docs/notebooks/n5-natural-window-check.ipynb (N5 native windows check).
// Seeds a disposable isolation root (same layout as n2-isolated-launch.mjs, which is still used to `spawn` the app
// for the human): natural chosen in the settings file (so the title bar is hidden from the first launch), a sample
// Project with a manuscript, and a sample Private Shelf with one book and two quotations.
//
//   node n5-isolated-launch.mjs seed <root>   <root> must be an empty directory. Starts the app once through
//       Playwright, opens the Project, searches the shelf, closes it. Prints one JSON line:
//       { naturalUp, titleBarHidden, projectOpened, quotesFound, settingsValue }.
//
// It never deletes anything.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL, fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const desktopTest = path.resolve(here, "..", "..", "apps", "desktop", "test");
const harness = await import(pathToFileURL(path.join(desktopTest, "e2e-isolation-harness.mjs")).href);
const require = createRequire(import.meta.url);

const [mode, root] = process.argv.slice(2);
if (mode !== "seed" || !root || !path.isAbsolute(root)) {
  process.stderr.write("usage: node n5-isolated-launch.mjs seed <absolute isolation root>\n");
  process.exit(2);
}
let playwright;
for (const name of ["playwright", "playwright-core"]) {
  try { playwright = require(name); break; } catch { /* try the next one */ }
}
if (!playwright) throw new Error("playwright or playwright-core is required: npm install --no-save playwright-core (or set NODE_PATH)");

const json = (value) => `${JSON.stringify(value)}\n`;
const QUOTES = [
  ["ann:01ARZ3NDEKTSV4RRFFQ69G5FA1", 42, "思想は時代の子である"],
  ["ann:01ARZ3NDEKTSV4RRFFQ69G5FA2", 108, "思想は言葉を得て、はじめて人に届く"]
];

await harness.prepareIsolationRoot(root);
const spec = await harness.isolatedLaunchSpec({ root });
const settingsFile = path.join(spec.userData, "settings", "user-settings.json");
const project = path.join(spec.root, "Documents", "研究A");
const shelf = path.join(spec.root, "Documents", "見本の本棚");

await mkdir(path.dirname(settingsFile), { recursive: true });
await writeFile(path.join(spec.userData, "first-run-setup.json"), json({ schemaVersion: 1, stage: "complete" }), "utf8");
await writeFile(settingsFile, json({ version: 1, values: { "maginalia.exo.active": "natural" }, keybindings: { overrides: {} } }), "utf8");
await mkdir(project, { recursive: true });
await writeFile(path.join(project, "原稿.md"), "# 研究A\n\n## はじめに\n\n研究A の本文です。\n", "utf8");

const isbn13 = "9780000000002";
await mkdir(path.join(shelf, "books"), { recursive: true });
await mkdir(path.join(shelf, "annotations"), { recursive: true });
await writeFile(path.join(shelf, "library.json"), json({ type: "library", version: "0.1", name: "見本の本棚", booksPath: "books", annotationsPath: "annotations" }), "utf8");
await writeFile(path.join(shelf, "books", `${isbn13}.json`), json({ type: "book", version: "0.1", id: `isbn:${isbn13}`, isbn13, title: "近代日本の思想", authors: ["山田太郎"], publisher: "思想社", year: 2020 }), "utf8");
for (const [index, [id, page, quote]] of QUOTES.entries()) {
  await writeFile(path.join(shelf, "annotations", `annotation-${index}.json`), json({
    type: "annotation", version: "0.1", id, source: `isbn:${isbn13}`, location: { page }, quote, privateMemo: "",
    deviceMetadata: { maginaliaReviewer: { version: 1, annotationId: `sample-annotation-${index}`, digest: `sha256:n5-sample-${index}` } }
  }), "utf8");
}
await writeFile(path.join(spec.userData, "shelf_location.yml"), [
  "version: 1", "", "private_shelf:", `  registry: ${JSON.stringify(shelf)}`, "  urls:", "    github: null", "    homepage: null", "    other: []", "",
  "public_shelf:", "  registry: null", "  urls:", "    github: null", "    homepage: null", "    other: []", ""
].join("\n"), "utf8");

/** The startup asks for a Workdesk (answered "cancel"); `picked` answers the next folder question. */
const answerDialogs = (app, picked) => app.evaluate(({ dialog }, folder) => {
  dialog.showOpenDialog = async () => (folder === null ? { canceled: true, filePaths: [] } : { canceled: false, filePaths: [folder] });
}, picked);

const out = { naturalUp: false, titleBarHidden: false, projectOpened: false, quotesFound: 0, settingsValue: "" };
// The first start of a fresh profile sometimes closes its first window; one retry, as the smokes do.
for (let attempt = 1; attempt <= 2; attempt += 1) {
  const app = await playwright._electron.launch({ executablePath: spec.executable, cwd: harness.desktopRoot, env: spec.env, args: [...spec.args] });
  try {
    await answerDialogs(app, null);
    const page = await app.firstWindow();
    await page.waitForSelector("#workbench", { state: "attached", timeout: 60_000 });
    await page.waitForTimeout(2000);
    await page.evaluate(() => window.localStorage.setItem("maginalia.exo.active.v1", "natural"));
    await page.reload();
    out.naturalUp = await page.waitForSelector(".exo-natural .dv-dockview", { timeout: 30_000 }).then(() => true, () => false);
    await page.waitForTimeout(1500);
    out.titleBarHidden = await page.evaluate(() => navigator.windowControlsOverlay?.visible === true);

    await answerDialogs(app, project);
    await page.keyboard.press("Control+Shift+P");
    await page.waitForTimeout(300);
    await page.keyboard.type("maginalia.project.open");
    await page.waitForTimeout(400);
    await page.keyboard.press("Enter");
    out.projectOpened = await page.locator('[data-tab-panel^="doc:"]', { hasText: "原稿" })
      .or(page.locator(".exo-natural-row", { hasText: "原稿" })).first().waitFor({ timeout: 15_000 }).then(() => true, () => false);
    await answerDialogs(app, null);

    await page.locator('[data-tab-panel="library"]').click();
    const search = page.locator('[data-panel="library"] input.exo-natural-search');
    await search.click();
    await page.keyboard.type("思想");
    await page.keyboard.press("Enter");
    await page.locator(".exo-natural-row", { hasText: QUOTES[0][2] }).first().waitFor({ timeout: 15_000 }).catch(() => undefined);
    let found = 0;
    for (const [, , quote] of QUOTES) found += (await page.locator(".exo-natural-row", { hasText: quote }).count()) > 0 ? 1 : 0;
    out.quotesFound = found;
    await search.fill("");
    await page.waitForTimeout(2000);
    await app.close();
    break;
  } catch (error) {
    await app.close().catch(() => undefined);
    if (attempt === 2) throw error;
  }
}
out.settingsValue = JSON.parse(await readFile(settingsFile, "utf8")).values["maginalia.exo.active"] ?? "";
process.stdout.write(json(out));
