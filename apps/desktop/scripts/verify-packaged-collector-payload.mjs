/**
 * Verify, read-only, that a built Windows package (`win-unpacked`, the tree NSIS wraps)
 * carries the Collector files the installer registers (Collector shrink K1).
 *
 * Usage: node scripts/verify-packaged-collector-payload.mjs <absolute win-unpacked directory> [result.json]
 *
 * Checks:
 *   - `<resources>/collector-host/` holds exactly the expected regular files, the manifest is the
 *     committed one (relative `path`, the Host's extension ID as the only origin), and the addon
 *     equals `<resources>/shelf-mutex/shelf_mutex.node`;
 *   - `<resources>/collector-extension/` holds exactly the pinned file list, and its manifest.json
 *     has the pinned version and a key deriving the pinned ID;
 *   - no entry is a symbolic link or other non-regular file.
 * It executes nothing and writes nothing except the optional result file.
 */
import { lstat, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { HOST_ADDON, deriveExtensionId, readCollectorPin, sha256 } from "./collector-payload.mjs";
import { EXTENSION_RESOURCE_DIRECTORY, HOST_MANIFEST_NAME, HOST_RESOURCE_DIRECTORY, HOST_RESOURCE_FILES, readHostExtensionId, readHostManifest } from "./stage-collector-payload.mjs";

const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function check(condition, message) {
  if (!condition) throw new Error(message);
}

async function regularFileNames(directory) {
  const entries = await readdir(directory);
  for (const name of entries) {
    const info = await lstat(path.join(directory, name));
    check(info.isFile() && !info.isSymbolicLink(), `${path.basename(directory)}/${name} is not a regular file`);
  }
  return entries.sort();
}

/** Verify a `<resources>` directory. Exported for tests. */
export async function verifyCollectorResources(resources, { pin, hostExtensionId, manifestBytes }) {
  const hostDirectory = path.join(resources, HOST_RESOURCE_DIRECTORY);
  const hostNames = await regularFileNames(hostDirectory);
  check(JSON.stringify(hostNames) === JSON.stringify([...HOST_RESOURCE_FILES].sort()), `collector-host must hold exactly: ${HOST_RESOURCE_FILES.join(", ")}`);
  check((await readFile(path.join(hostDirectory, HOST_MANIFEST_NAME))).equals(manifestBytes), `collector-host/${HOST_MANIFEST_NAME} is not the committed manifest`);
  const addon = await readFile(path.join(hostDirectory, HOST_ADDON));
  const shelfMutex = await readFile(path.join(resources, "shelf-mutex", HOST_ADDON));
  check(sha256(addon) === sha256(shelfMutex), "the Host addon is not the same build as <resources>/shelf-mutex/shelf_mutex.node");

  const extensionDirectory = path.join(resources, EXTENSION_RESOURCE_DIRECTORY);
  const extensionNames = await regularFileNames(extensionDirectory);
  check(JSON.stringify(extensionNames) === JSON.stringify([...pin.files].sort()), "collector-extension does not hold exactly the pinned files");
  const manifest = JSON.parse(await readFile(path.join(extensionDirectory, "manifest.json"), "utf8"));
  check(manifest.version === pin.version, "extension manifest version does not match the pin");
  check(deriveExtensionId(manifest.key) === pin.extensionId, "extension manifest key does not derive the pinned ID");
  check(hostExtensionId === undefined || pin.extensionId === hostExtensionId, "the pinned extension ID does not match the Host constant");
  return { extensionVersion: manifest.version, extensionId: pin.extensionId };
}

async function main() {
  const [unpackedArgument, resultPath] = process.argv.slice(2);
  check(unpackedArgument && path.isAbsolute(unpackedArgument), "usage: verify-packaged-collector-payload.mjs <absolute win-unpacked directory> [result.json]");
  const resources = path.join(path.resolve(unpackedArgument), "resources");
  const pin = readCollectorPin(JSON.parse(await readFile(path.join(desktopRoot, "packaging", "runtime-versions.json"), "utf8")));
  const hostExtensionId = await readHostExtensionId(desktopRoot);
  const manifestBytes = await readHostManifest(desktopRoot, hostExtensionId);
  const result = await verifyCollectorResources(resources, { pin, hostExtensionId, manifestBytes });
  const output = { status: "PASS", verified: "win-unpacked directory package (not an NSIS installation); read-only, nothing executed", ...result };
  const text = `${JSON.stringify(output, null, 2)}\n`;
  if (resultPath) await writeFile(resultPath, text, "utf8");
  process.stdout.write(text);
}

if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    process.stderr.write(`verify-packaged-collector-payload: FAIL ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
