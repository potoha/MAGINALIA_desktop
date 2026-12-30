/*
 * Last step of dist:windows: gathers the files of the GitHub Release in release/upload.
 * The installer downloads the other two by name, so the names here and in packaging/web-install.nsh
 * must agree (src/web-install.test.ts).
 */
import { copyFile, mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { hash } from "./ndlocr-pack.mjs";

const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const release = path.join(desktopRoot, "release");
const built = path.join(release, "nsis-web"); // the target name is also the output folder
const upload = path.join(release, "upload");
const { version } = JSON.parse(await readFile(path.join(desktopRoot, "package.json"), "utf8"));
const pin = JSON.parse(await readFile(path.join(desktopRoot, "packaging", "ndlocr-pack.json"), "utf8"));
const installer = `MAGINALIA-desktop-${version}-Setup.exe`;
const app = `MAGINALIA-desktop-${version}-app.7z`;

await rm(upload, { recursive: true, force: true });
await mkdir(upload, { recursive: true });
await rename(path.join(built, installer), path.join(upload, installer));
// electron-builder names it after the npm package, with an "@" that GitHub would change.
const archives = (await readdir(built)).filter((name) => name.endsWith(`-${version}-x64.nsis.7z`));
if (archives.length !== 1) throw new Error(`Expected one app package in ${built}, found: ${archives.join(", ") || "none"}`);
await rename(path.join(built, archives[0]), path.join(upload, app));
await copyFile(path.join(desktopRoot, "packaging", "ndlocr-pack", pin.file), path.join(upload, pin.file));

const lines = [];
for (const name of [installer, app, pin.file]) {
  const file = path.join(upload, name);
  lines.push(`${(await hash("sha256", file)).toUpperCase()}  ${name}  ${(await stat(file)).size}`);
}
await writeFile(path.join(release, "SHA256SUMS.txt"), `${lines.join("\n")}\n`, "utf8");
process.stdout.write(`Release files in ${upload}\n${lines.join("\n")}\n`);
