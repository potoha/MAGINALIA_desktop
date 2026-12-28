// Real Electron smoke for the start of the app (NWN-14): the splash stays until the chosen exo is up, and the classic
// shell is never painted on the way, neither at the start nor when the page is read again.
// SHOTS=<folder> writes pictures. Usage: npm run build && node test/exo-startup-splash-smoke.mjs [natural|simple|classic]
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { electronExecutable, mainPath, desktopRoot, firstAppWindow } from "./electron-smoke-launcher.mjs";

const { _electron } = createRequire(import.meta.url)("playwright-core");
let failed = 0;
const check = (name, ok, detail = "") => { if (!ok) failed += 1; process.stdout.write(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}\n`); };
const root = await mkdtemp(path.join(tmpdir(), "maginalia-startup-splash-"));
const recorderPath = path.join(desktopRoot, "test", "startup-window-recorder.cjs");
const ROOT_OF = { natural: ".exo-natural .dv-dockview", simple: ".exo-simple", classic: "#workbench" };

async function launch(profile) {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await _electron.launch({ executablePath: electronExecutable, cwd: desktopRoot, env, args: ["-r", recorderPath, `--user-data-dir=${profile}`, mainPath] });
  const page = await firstAppWindow(app);
  page.setDefaultTimeout(20_000);
  return { app, page };
}

const starts = (app) => app.evaluate(async () => Promise.all(globalThis.__starts.map(async (entry) => ({ ...entry, screen: await entry.screen }))));

async function run(exo) {
  const profile = path.join(root, exo);
  await mkdir(path.join(profile, "settings"), { recursive: true });
  await writeFile(path.join(profile, "first-run-setup.json"), '{"schemaVersion":1,"stage":"complete"}', "utf8");
  await writeFile(path.join(profile, "settings", "user-settings.json"),
    JSON.stringify({ version: 1, values: { "maginalia.exo.active": exo }, keybindings: { overrides: {} } }), "utf8");
  // The first start only stores the choice where the page reads it.
  const first = await launch(profile);
  await first.page.waitForSelector("#workbench", { state: "attached" });
  await first.page.evaluate((id) => window.localStorage.setItem("maginalia.exo.active.v1", id), exo);
  await first.page.waitForTimeout(1500);
  await first.app.close();

  const { app, page } = await launch(profile);
  try {
    await page.waitForSelector(ROOT_OF[exo]);
    await page.waitForTimeout(1500);
    const seen = await starts(app);
    const splash = seen.find((entry) => entry.kind === "splash");
    const main = seen.find((entry) => entry.kind === "main");
    const times = splash === undefined || main?.shownAt === undefined ? "no splash or no window"
      : `splash ${splash.shownAt - splash.createdAt} ms after its creation, screen ${main.shownAt - splash.createdAt} ms`;
    check(`${exo}: the splash is shown before the window`, splash?.shownAt < main?.shownAt, times);
    check(`${exo}: the splash is still there when the window appears, then goes`, main?.splashVisible === true && splash?.closedAt >= main?.shownAt);
    check(`${exo}: the window appears with the chosen screen`, main?.screen[exo] === true && main.screen.classic === (exo === "classic"), JSON.stringify(main?.screen));

    // Reading the page again (switching to a screen with the same frame): record every frame in which the shell is painted.
    await page.addInitScript(() => {
      globalThis.__classicFrames = 0;
      const look = () => {
        const shell = document.querySelector("#workbench");
        if (shell !== null && shell.getClientRects().length > 0 && getComputedStyle(shell).visibility === "visible") globalThis.__classicFrames += 1;
        requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    });
    await page.reload();
    await page.waitForSelector(ROOT_OF[exo]);
    await page.waitForTimeout(1500);
    const frames = await page.evaluate(() => globalThis.__classicFrames);
    check(`${exo}: reading the page again ${exo === "classic" ? "shows" : "never paints"} the classic shell`, exo === "classic" ? frames > 0 : frames === 0, `${frames} frames`);
    if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `startup-${exo}.png`) });
  } finally {
    await app.close();
  }
}

try {
  const chosen = process.argv.slice(2).filter((name) => name in ROOT_OF);
  for (const exo of chosen.length > 0 ? chosen : Object.keys(ROOT_OF)) await run(exo);
} catch (error) {
  failed += 1;
  process.stderr.write(`${error instanceof Error ? error.stack : String(error)}\n`);
} finally {
  await rm(root, { recursive: true, force: true });
}
process.exitCode = failed === 0 ? 0 : 1;
