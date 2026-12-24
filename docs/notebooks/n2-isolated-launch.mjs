// Helper for docs/notebooks/n2-natural-theme-check.ipynb (N2 natural theme check).
// Starts the built Desktop app inside a disposable isolation root, the same way the Desktop E2E isolation harness does
// (apps/desktop/test/e2e-isolation-harness.mjs): userData, Documents and Downloads all live under <root>, so the real
// %APPDATA% / Documents MAGINALIA data is never touched.
//
//   node n2-isolated-launch.mjs seed  <root>   prepare <root> (must be an empty directory), mark first-run complete,
//                                              start the app once through Playwright, choose natural, close it.
//                                              Prints one JSON line: { naturalUp, theme, scheme }.
//   node n2-isolated-launch.mjs spawn <root>   start the app detached (for a human) on an already prepared <root>.
//                                              Prints one JSON line: { pid }. The caller owns that pid.
//
// It never deletes anything.
import { writeFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL, fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const desktopTest = path.resolve(here, "..", "..", "apps", "desktop", "test");
const harness = await import(pathToFileURL(path.join(desktopTest, "e2e-isolation-harness.mjs")).href);
const require = createRequire(import.meta.url);

const [mode, root] = process.argv.slice(2);
if (!["seed", "spawn"].includes(mode) || !root || !path.isAbsolute(root)) {
  process.stderr.write("usage: node n2-isolated-launch.mjs <seed|spawn> <absolute isolation root>\n");
  process.exit(2);
}
const STORAGE_KEY = "maginalia.exo.active.v1";

if (mode === "seed") {
  await harness.prepareIsolationRoot(root);
  const spec = await harness.isolatedLaunchSpec({ root });
  await writeFile(path.join(spec.userData, "first-run-setup.json"), `${JSON.stringify({ schemaVersion: 1, stage: "complete" })}\n`, "utf8");
  let playwright;
  for (const name of ["playwright", "playwright-core"]) {
    try { playwright = require(name); break; } catch { /* try the next one */ }
  }
  if (!playwright) throw new Error("playwright or playwright-core is required: npm install --no-save playwright-core");
  const out = { naturalUp: false, theme: "", scheme: "" };
  // The first start of a fresh profile sometimes closes its first window; one retry, as the smokes do.
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const app = await playwright._electron.launch({ executablePath: spec.executable, cwd: harness.desktopRoot, env: spec.env, args: spec.args });
    try {
      const page = await app.firstWindow();
      await page.waitForSelector("#workbench", { state: "attached", timeout: 60_000 });
      await page.waitForTimeout(1500);
      await page.evaluate((key) => window.localStorage.setItem(key, "natural"), STORAGE_KEY);
      await page.reload();
      out.naturalUp = await page.waitForSelector(".exo-natural", { timeout: 30_000 }).then(() => true, () => false);
      await page.waitForTimeout(1000);
      Object.assign(out, await page.evaluate(() => ({ theme: document.documentElement.dataset.theme ?? "", scheme: document.documentElement.dataset.themeScheme ?? "" })));
      await app.close();
      break;
    } catch (error) {
      await app.close().catch(() => undefined);
      if (attempt === 2) throw error;
    }
  }
  process.stdout.write(`${JSON.stringify(out)}\n`);
} else {
  const spec = await harness.isolatedLaunchSpec({ root });
  const child = spawn(spec.executable, spec.args, { cwd: harness.desktopRoot, env: spec.env, stdio: "ignore", detached: true });
  child.unref();
  process.stdout.write(`${JSON.stringify({ pid: child.pid })}\n`);
}
