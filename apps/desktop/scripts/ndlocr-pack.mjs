/*
 * The NDLOCR-Lite pack: one .7z that the installer downloads only for people who choose it.
 *
 * packaging/ndlocr-pack.json pins the pack (URL, SHA-512) together with the runtime contract that
 * the app checks at start. A build never remakes the pack, so an update does not make people
 * download it again. Make a new one only when NDLOCR-Lite itself changes:
 *
 *   npm run package:windows:ndlocr --workspace @maginalia/desktop
 *   npm run package:windows:ndlocr --workspace @maginalia/desktop -- --reuse   (pack packaging/runtime/ndlocr as it is)
 *
 * It writes packaging/ndlocr-pack/<pack>.7z (upload it to the GitHub Release named in the pin) and
 * the pin (commit it).
 */
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import * as path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath, pathToFileURL } from "node:url";

const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pinPath = path.join(desktopRoot, "packaging", "ndlocr-pack.json");

/** Puts the pinned pack in runtime/ndlocr and writes what the installer and the app read about it. */
export async function stageNdlocrPack({ packagingRoot, runtimeRoot }) {
  const pin = JSON.parse(await readFile(pinPath, "utf8"));
  const pack = path.join(packagingRoot, "ndlocr-pack", pin.file);
  if (await hash("sha512", pack).catch(() => "") !== pin.sha512) {
    await mkdir(path.dirname(pack), { recursive: true });
    const response = await fetch(pin.url, { redirect: "follow" });
    if (!response.ok || response.body === null) throw new Error(`Could not download the pinned NDLOCR-Lite pack (${response.status}): ${pin.url}`);
    await pipeline(Readable.fromWeb(response.body), createWriteStream(pack));
    if (await hash("sha512", pack) !== pin.sha512) throw new Error("The NDLOCR-Lite pack does not match packaging/ndlocr-pack.json.");
  }
  const component = path.join(runtimeRoot, "ndlocr");
  await rm(component, { recursive: true, force: true });
  await run7za(["x", "-y", "-bd", `-o${component}`, pack], packagingRoot);
  if (await hash("sha256", path.join(component, "runtime-manifest.json")) !== pin.contract.manifestSha256) {
    throw new Error("The NDLOCR-Lite pack does not hold the runtime named in its contract.");
  }
  await writeFile(path.join(runtimeRoot, "ndlocr-runtime-contract.json"), `${JSON.stringify(pin.contract, null, 2)}\n`, "utf8");
  await writeFile(path.join(runtimeRoot, "ndlocr-pack.nsh"), installerDefines(pin), "utf8");
}

export function installerDefines(pin) {
  const megabytes = (bytes) => Math.ceil(bytes / 1_000_000);
  return [
    ["PACK", pin.file], ["URL", pin.url], ["SHA512", pin.sha512], ["MANIFEST_SHA256", pin.contract.manifestSha256],
    ["DOWNLOAD_MB", megabytes(pin.bytes)], ["SIZE_MB", megabytes(pin.installedBytes)],
  ].map(([name, value]) => `!define MAGINALIA_NDLOCR_${name} "${value}"\n`).join("");
}

export async function hash(algorithm, filename) {
  const digest = createHash(algorithm);
  for await (const chunk of createReadStream(filename)) digest.update(chunk);
  return digest.digest("hex");
}

async function run7za(args, cwd) {
  const require = createRequire(import.meta.url);
  const { getPath7za } = require(path.join(path.dirname(require.resolve("app-builder-lib/package.json")), "out", "toolsets", "7zip.js"));
  const command = await getPath7za();
  await new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, stdio: "inherit", windowsHide: true });
    child.once("error", reject);
    child.once("exit", (code) => code === 0 ? resolve() : reject(new Error(`7za failed (${code}).`)));
  });
}

async function makePack(reuse) {
  const packagingRoot = path.join(desktopRoot, "packaging");
  const runtimeRoot = path.join(packagingRoot, "runtime");
  if (!reuse) {
    const { buildNdlocrRuntime } = await import("./build-ndlocr-runtime.mjs");
    const stagingRoot = path.join(packagingRoot, ".stage", "windows-runtime");
    await mkdir(stagingRoot, { recursive: true });
    await mkdir(runtimeRoot, { recursive: true });
    await buildNdlocrRuntime({
      repositoryRoot: path.resolve(desktopRoot, "..", ".."), packagingRoot, runtimeRoot, stagingRoot,
      versions: JSON.parse(await readFile(path.join(packagingRoot, "runtime-versions.json"), "utf8")),
    });
  }
  const component = path.join(runtimeRoot, "ndlocr");
  const contract = JSON.parse(await readFile(path.join(runtimeRoot, "ndlocr-runtime-contract.json"), "utf8"));
  if (await hash("sha256", path.join(component, "runtime-manifest.json")) !== contract.manifestSha256) throw new Error("packaging/runtime/ndlocr does not match its contract.");
  const manifest = JSON.parse(await readFile(path.join(component, "runtime-manifest.json"), "utf8"));
  for (const entry of manifest.files) {
    if (await hash("sha256", path.join(component, ...entry.path.split("/"))) !== entry.sha256) throw new Error(`Changed since it was built: ${entry.path}`);
  }
  const { version } = JSON.parse(await readFile(path.join(desktopRoot, "package.json"), "utf8"));
  const file = `MAGINALIA-NDLOCR-Lite-${contract.version}.7z`;
  const pack = path.join(packagingRoot, "ndlocr-pack", file);
  await mkdir(path.dirname(pack), { recursive: true });
  await rm(pack, { force: true });
  await run7za(["a", "-t7z", "-mx=9", "-bd", pack, "."], component);
  await writeFile(pinPath, `${JSON.stringify({
    file,
    url: `https://github.com/potoha/MAGINALIA_desktop/releases/download/v${version}/${file}`,
    bytes: (await stat(pack)).size,
    sha512: await hash("sha512", pack),
    installedBytes: manifest.totalBytes,
    contract,
  }, null, 2)}\n`, "utf8");
  process.stdout.write(`NDLOCR-Lite pack: ${pack}\nPinned in ${pinPath}\n`);
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) await makePack(process.argv.includes("--reuse"));
