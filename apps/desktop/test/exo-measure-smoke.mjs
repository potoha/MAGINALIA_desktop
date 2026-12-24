// Measures the screens (classic, natural, simple) side by side (N6): the time from launch to a usable screen and to an open document, and
// the memory with a long document open (`app.getAppMetrics()`). Same steps in both, alternating, medians of RUNS (3).
// Working sets count shared pages once per process, so the sum is higher than what the machine really gives up.
// Usage: npm run build && node test/exo-measure-smoke.mjs   (RUNS=5 for more).
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { electronExecutable, mainPath, desktopRoot, firstAppWindow } from "./electron-smoke-launcher.mjs";

const { _electron } = createRequire(import.meta.url)("playwright-core");
const RUNS = Number(process.env.RUNS ?? 3);
const LIMIT_MB = 500;
const EXOS = ["classic", "natural", "simple"];
const root = await mkdtemp(path.join(tmpdir(), "maginalia-exo-measure-"));
const project = path.join(root, "研究");
await mkdir(project);
const paragraph = "鴎外の日記を読み、同じ日の手紙と並べて、書かれなかったことを考える。";
await writeFile(path.join(project, "本稿.md"), `# 本稿\n\n${Array.from({ length: 40 }, (_, index) => `## ${index + 1} 節\n\n${paragraph.repeat(12)}\n`).join("\n")}`, "utf8");

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;

async function start(exo) {
  const began = performance.now();
  const app = await _electron.launch({ executablePath: electronExecutable, cwd: desktopRoot, env, args: [`--user-data-dir=${path.join(root, exo)}`, mainPath] });
  const page = await firstAppWindow(app);
  const usable = exo === "natural" ? '.exo-natural [data-panel="workspace"] .exo-natural-row, .exo-natural [data-panel="workspace"] sp-button, .exo-natural [data-panel="workspace"] button' : exo === "simple" ? ".exo-simple [data-step="choose"]" : "#workbench";
  await page.waitForSelector(usable, { timeout: 60_000 });
  return { app, page, began, usable: performance.now() - began };
}
async function stop(app) {
  const stuck = setTimeout(() => { app.process().kill(); }, 15_000);
  await app.close().catch(() => undefined);
  clearTimeout(stuck);
}
/** The first start of a profile takes the choice from the settings file and fills the caches; it is not measured. */
async function prepare(exo) {
  await mkdir(path.join(root, exo, "settings"), { recursive: true });
  await writeFile(path.join(root, exo, "first-run-setup.json"), '{"schemaVersion":1,"stage":"complete"}', "utf8");
  await writeFile(path.join(root, exo, "settings", "user-settings.json"), JSON.stringify({ version: 1, values: { "maginalia.exo.active": exo }, keybindings: { overrides: {} } }), "utf8");
  const app = await _electron.launch({ executablePath: electronExecutable, cwd: desktopRoot, env, args: [`--user-data-dir=${path.join(root, exo)}`, mainPath] });
  const page = await firstAppWindow(app);
  await page.waitForSelector("#workbench", { state: "attached", timeout: 60_000 });
  await page.waitForTimeout(3000);
  await page.reload();
  await page.waitForTimeout(3000);
  const shown = await page.evaluate(() => ["natural", "simple"].find((id) => document.querySelector(`.exo-${id}`) !== null) ?? "classic");
  await stop(app);
  if (shown !== exo) throw new Error(`the profile did not take ${exo}: ${shown}`);
}
/** Linux reports no private bytes; Pss (shared pages divided among their users) is its nearest number. In KB. */
async function pss(pid) {
  const text = await readFile(`/proc/${pid}/smaps_rollup`, "utf8").catch(() => "");
  const found = /^Pss:\s+(\d+) kB/mu.exec(text);
  return found === null ? null : Number(found[1]);
}
async function measure(exo) {
  const { app, page, usable } = await start(exo);
  try {
    await app.evaluate(({ dialog }, picked) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [picked] }); }, project);
    await page.keyboard.press("Control+Shift+P");
    await page.keyboard.type("maginalia.project.open");
    await page.waitForTimeout(400);
    const asked = performance.now();
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => [...document.querySelectorAll(".cm-content, .view-lines")].some((node) => node.textContent.includes("鴎外")), undefined, { timeout: 30_000 });
    const opened = performance.now() - asked;
    await page.waitForTimeout(6000);
    const metrics = await app.evaluate(({ app: electronApp }) => electronApp.getAppMetrics().map((metric) => ({ pid: metric.pid, type: metric.type, working: metric.memory.workingSetSize, own: metric.memory.privateBytes ?? null })));
    if (process.platform === "linux") for (const metric of metrics) metric.own = await pss(metric.pid);
    const mb = (kb) => Math.round(kb / 1024);
    return {
      usable: Math.round(usable), opened: Math.round(opened), total: Math.round(usable + opened),
      workingMb: mb(metrics.reduce((sum, metric) => sum + metric.working, 0)),
      privateMb: metrics.every((metric) => metric.own !== null) ? mb(metrics.reduce((sum, metric) => sum + metric.own, 0)) : null,
      screenMb: mb(Math.max(...metrics.filter((metric) => metric.type === "Tab").map((metric) => metric.working))),
      processes: metrics.length
    };
  } finally {
    await stop(app);
  }
}
const median = (values) => (values.some((value) => value === null) ? null : [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]);

let failed = 0;
try {
  for (const exo of EXOS) await prepare(exo);
  const results = Object.fromEntries(EXOS.map((exo) => [exo, []]));
  for (let run = 0; run < RUNS; run += 1) for (const exo of EXOS) results[exo].push(await measure(exo));
  process.stdout.write(`${process.platform}, ${RUNS} runs each, medians\n| | 画面が使えるまで | Project を開いて本文が出るまで | 合計 | ワーキングセット合計 | うち画面のプロセス | 実際に使う分（Windows は専有、Linux は PSS） | プロセス |\n| --- | --- | --- | --- | --- | --- | --- | --- |\n`);
  for (const exo of EXOS) {
    const of = (key) => median(results[exo].map((entry) => entry[key]));
    process.stdout.write(`| ${exo} | ${of("usable")} ms | ${of("opened")} ms | ${of("total")} ms | ${of("workingMb")} MB | ${of("screenMb")} MB | ${of("privateMb") === null ? "（この OS では出ない）" : `${of("privateMb")} MB`} | ${of("processes")} |\n`);
    process.stdout.write(`  ${exo} runs: ${JSON.stringify(results[exo])}\n`);
  }
  // What a person's machine really gives up: private bytes on Windows, Pss on Linux.
  for (const exo of ["natural", "simple"]) {
    const own = median(results[exo].map((entry) => entry.privateMb));
    if (own === null) { process.stdout.write(`NOT VERIFIED ${exo} stays within ${LIMIT_MB} MB — this system does not report private memory\n`); continue; }
    if (own > LIMIT_MB) failed += 1;
    process.stdout.write(`${own > LIMIT_MB ? "FAIL" : "PASS"} ${exo} stays within ${LIMIT_MB} MB — ${own} MB\n`);
  }
} catch (error) {
  failed += 1;
  process.stdout.write(`FAIL measuring stopped — ${error instanceof Error ? error.message : String(error)}\n`);
} finally {
  await rm(root, { recursive: true, force: true }).catch(() => undefined);
}
process.exitCode = failed === 0 ? 0 : 1;
