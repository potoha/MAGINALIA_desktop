// Loaded into the Electron main process (-r) by exo-startup-splash-smoke.mjs, before the app opens any window:
// records when each window is created, shown and closed, and what the main window's page paints when it is shown.
const { app } = require("electron");

const log = (globalThis.__starts = []);
app.on("browser-window-created", (_event, window) => {
  const entry = { createdAt: Date.now() };
  log.push(entry);
  window.once("show", () => {
    entry.shownAt = Date.now();
    entry.kind = window.webContents.getURL().startsWith("data:") ? "splash" : "main";
    if (entry.kind !== "main") return;
    entry.splashVisible = log.some((other) => other.kind === "splash" && other.closedAt === undefined);
    entry.screen = window.webContents.executeJavaScript(`(() => {
      const shell = document.querySelector("#workbench");
      return {
        classic: shell.getClientRects().length > 0 && getComputedStyle(shell).visibility === "visible",
        natural: document.querySelector(".exo-natural .dv-dockview") !== null,
        simple: document.querySelector(".exo-simple") !== null
      };
    })()`);
  });
  window.once("closed", () => { entry.closedAt = Date.now(); });
});
