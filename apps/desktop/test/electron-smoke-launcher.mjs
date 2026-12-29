import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const repositoryRoot = path.resolve(desktopRoot, "../..");
export const electronExecutable = path.join(
  repositoryRoot,
  "node_modules",
  "electron",
  "dist",
  process.platform === "win32"
    ? "electron.exe"
    : process.platform === "darwin"
      ? "Electron.app/Contents/MacOS/Electron"
      : "electron"
);
export const mainPath = path.join(desktopRoot, "dist", "main", "main.js");

// The app starts with natural when no screen has been chosen. Most smokes drive the classic screen, so a start without a
// choice shows that one here; a stored choice still wins. Smokes about the real default delete this variable.
process.env.MAGINALIA_SMOKE_DEFAULT_EXO ??= "classic";

/**
 * The first window that is the app itself. When the start is slow the progress window (a `data:` page) opens before
 * it and closes again, so Playwright's own `firstWindow()` may return that one.
 */
export async function firstAppWindow(app) {
  const isApp = (page) => page.url().includes("index.html");
  for (let waited = 0; waited < 60_000; waited += 100) {
    const found = app.windows().find(isApp);
    if (found !== undefined) return found;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`The app window did not open: ${app.windows().map((page) => page.url().slice(0, 80)).join(", ") || "no window"}`);
}

function formatExit(code, signal) {
  return code === null ? `signal ${signal ?? "unknown"}` : `exit ${code}`;
}

/**
 * Launch the built Desktop app with Chromium switches before its entry point.
 * A caller-owned, unique profile is required so smoke runs never acquire the
 * normal Desktop single-instance lock.
 */
export function runElectronSmoke({ userDataRoot, appArgs, env = {}, electronSwitches = [], timeoutMs = 60_000 }) {
  if (!userDataRoot) throw new Error("Electron smoke requires an isolated userData directory.");
  if (appArgs.some((argument) => argument.startsWith("--user-data-dir"))) {
    throw new Error("--user-data-dir is an Electron switch and must not be an application argument.");
  }

  const childEnv = {
    ...process.env,
    ...env,
    MAGINALIA_SMOKE_EXPECTED_USER_DATA: path.resolve(userDataRoot)
  };
  // This makes programmatic Electron launches behave as Electron even when a
  // parent Node-based test runner inherited this development-only switch.
  delete childEnv.ELECTRON_RUN_AS_NODE;

  const packagedExecutable = process.env.MAGINALIA_SMOKE_PACKAGED_EXECUTABLE;
  const executable = packagedExecutable || electronExecutable;
  const applicationEntry = packagedExecutable ? [] : [mainPath];

  const child = spawn(executable, [
    ...electronSwitches,
    `--user-data-dir=${userDataRoot}`,
    ...applicationEntry,
    ...appArgs
  ], {
    cwd: desktopRoot,
    env: childEnv,
    stdio: ["ignore", "pipe", "pipe"]
  });
  let stdout = "";
  let stderr = "";
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data", (chunk) => { stdout += chunk; });
  child.stderr.on("data", (chunk) => { stderr += chunk; });

  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`Electron smoke timed out after ${timeoutMs}ms.\n${stdout}${stderr}`));
    }, timeoutMs);
    child.once("error", (error) => {
      clearTimeout(timer);
      reject(new Error(`Electron smoke could not spawn: ${error.message}`));
    });
    child.once("exit", (code, signal) => {
      clearTimeout(timer);
      resolve({ code, signal, stdout, stderr, exitDescription: formatExit(code, signal) });
    });
  });
}

export function assertElectronSmokeMarker(result, marker, label) {
  if (result.code === 0 && result.stdout.includes(marker)) return;
  throw new Error(
    `${label} failed (${result.exitDescription}); expected ${marker}.\n`
      + `stdout:\n${result.stdout}\n`
      + `stderr:\n${result.stderr}`
  );
}

/** Answers yes to every question MAGINALIA asks in the page (`askYesNo`); questions that ask for a name stay open. */
export async function acceptQuestions(target, { log = false } = {}) {
  const watch = (say) => {
    if (globalThis.__answersQuestions === true) return;
    globalThis.__answersQuestions = true;
    new MutationObserver(() => {
      for (const dialog of document.querySelectorAll("dialog.core-name-dialog[open]")) {
        if (dialog.querySelector("input, select") !== null) continue;
        if (say) console.log("QUESTION", dialog.textContent);
        dialog.querySelector(".exo-switch-dialog-ok").click();
      }
    }).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ["open"] });
  };
  await target.addInitScript(watch, log);
  await target.evaluate(watch, log).catch(() => undefined);
}
