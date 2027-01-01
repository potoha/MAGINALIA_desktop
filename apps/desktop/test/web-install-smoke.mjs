// INS-08, INS-09
/*
 * Windows only: runs the installer's real download macros (packaging/web-install.nsh) against a
 * local server, in a temporary folder. Nothing is installed and no registry key is written.
 *   npm run package:windows:runtime   (writes packaging/runtime/ndlocr-pack.nsh; needs the pack)
 *   node test/web-install-smoke.mjs
 */
import assert from "node:assert/strict";
import { execFile, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import { copyFile, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pin = JSON.parse(await readFile(path.join(desktopRoot, "packaging", "ndlocr-pack.json"), "utf8"));
const pack = path.join(desktopRoot, "packaging", "ndlocr-pack", pin.file);
const require = createRequire(import.meta.url);
const builder = path.join(path.dirname(require.resolve("app-builder-lib/package.json")), "out", "toolsets", "windows.js");
const { getMakeNsisPath, getNsisPluginsPath } = require(builder);

const good = Buffer.from("the app package ".repeat(50_000));
let appBody = good;
let requests = [];
const server = createServer((request, response) => {
  requests.push(path.basename(request.url));
  if (request.url === "/app.7z") return void response.writeHead(200, { "content-length": appBody.length }).end(appBody);
  if (request.url === `/${pin.file}`) return void createReadStream(pack).pipe(response.writeHead(200, { "content-length": pin.bytes }));
  response.writeHead(404).end();
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const url = `http://127.0.0.1:${server.address().port}`;

const work = await mkdtemp(path.join(tmpdir(), "maginalia-web-install-"));
const exe = path.join(work, "test-setup.exe");
const makensis = await getMakeNsisPath();
const plugins = await getNsisPluginsPath();
const include = path.join(path.dirname(require.resolve("app-builder-lib/package.json")), "templates", "nsis", "include");
const compiled = spawnSync(makensis.path, [
  "-V2", "-WX", "-INPUTCHARSET", "UTF8", `-DPROJECT_DIR=${desktopRoot}`, `-DTEST_URL=${url}`,
  `-DTEST_SHA512=${createHash("sha512").update(good).digest("hex")}`, `-XOutFile "${exe}"`, "-XUnicode true",
  `-X!addincludedir "${include}"`, `-X!addplugindir /x86-unicode "${path.join(plugins, "x86-unicode")}"`,
  path.join(desktopRoot, "test", "web-install.nsi"),
], { env: { ...process.env, ...makensis.env }, encoding: "utf8" });
assert.equal(compiled.status, 0, `${compiled.stdout}\n${compiled.stderr}`);
if (process.argv.includes("--compile-only")) { server.close(); await rm(work, { recursive: true, force: true }); console.log("WEB_INSTALL_COMPILE_OK"); process.exit(0); }

const run = async (state = "") => {
  requests = [];
  await rm(path.join(work, "result.txt"), { force: true });
  const code = await new Promise((resolve) => execFile(exe, state ? [`/ndlocr=${state}`] : [], { timeout: 180_000 }, (error) => resolve(error === null ? 0 : error.killed ? "timeout" : error.code)));
  const [app, ndlocr, ready] = (await readFile(path.join(work, "result.txt"), "utf16le").catch(() => "")).replace(/\0/gu, "").split("|");
  return { code, app, ndlocr, ready, requests };
};
const beside = path.join(work, "app.7z");
const installed = path.join(work, "components", "ndlocr", "ndlocr-lite", "ndlocr-lite.exe");
const check = (name, condition, detail) => { console.log(`${condition ? "PASS" : "FAIL"} ${name}${condition ? "" : ` ${JSON.stringify(detail)}`}`); if (!condition) process.exitCode = 1; };

try {
  let r = await run();
  check("downloads the package and accepts the right hash", r.code === 0 && r.requests.includes("app.7z"), r);
  appBody = Buffer.from("something else");
  r = await run();
  check("stops with code 2 when the hash is wrong", r.code === 2 && !existsSync(path.join(work, "result.txt")), r);
  await writeFile(beside, good);
  r = await run();
  check("uses a matching file beside the installer, without downloading", r.code === 0 && r.requests.length === 0, r);
  appBody = good;
  await writeFile(beside, "damaged");
  r = await run();
  check("ignores a damaged file beside the installer and downloads", r.code === 0 && r.requests.includes("app.7z"), r);
  await writeFile(beside, good);
  r = await run("on");
  check("downloads and unpacks NDLOCR-Lite when chosen", r.code === 0 && r.requests.includes(pin.file) && existsSync(installed), r);
  r = await run("on");
  check("does not download NDLOCR-Lite again", r.code === 0 && r.requests.length === 0 && existsSync(installed), r);
  r = await run();
  check("leaves NDLOCR-Lite alone when the page was not shown", r.code === 0 && existsSync(installed), r);
  r = await run("off");
  check("removes NDLOCR-Lite when it is not chosen", r.code === 0 && !existsSync(installed), r);
  await rm(beside);
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  r = await run();
  check("stops with code 2 when there is no connection", r.code === 2 && !existsSync(path.join(work, "result.txt")), r);
} finally {
  server.close();
  await rm(work, { recursive: true, force: true });
}
