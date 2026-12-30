/**
 * Collector payload staging (WP-4, design §2.2; Collector shrink K1).
 *
 * Inputs:
 *   - the Host payload built by `build-collector-host.mjs` (release/collector-host/payload);
 *   - the static Native Messaging manifest `packaging/collector-host/org.maginalia.collector.json`
 *     (relative `path`; the installer registers it, see packaging/collector-install.nsh);
 *   - the pinned Collector release ZIP (runtime-versions.json `collectorExtension`),
 *     downloaded from the pinned URL or, for a release that is not published yet, read from
 *     an explicit local path given with the build-time flag `--collector-zip <absolute path>`.
 *     A local ZIP is verified against the same pinned SHA-256; there is no unpinned mode.
 *
 * Output (under `packaging/runtime/`, consumed by electron-builder `extraResources`):
 *   collector-host/        Host exe, manifest, shelf_mutex.node, LICENSE/NOTICE/NODE-LICENSE/PROVENANCE
 *   collector-extension/   the exact release file list, verbatim bytes (the folder users load)
 *
 * Fails closed on any mismatch (ZIP hash, entry set, manifest version, derived extension
 * ID versus pin and versus the Host's COLLECTOR_EXTENSION_ID constant, the manifest's origin).
 */
import { copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import * as path from "node:path";
import { HOST_ADDON, HOST_EXECUTABLE, loadCollectorZip, readCollectorPin, sha256, verifyCollectorExtension } from "./collector-payload.mjs";

export const HOST_RESOURCE_DIRECTORY = "collector-host";
export const EXTENSION_RESOURCE_DIRECTORY = "collector-extension";
export const HOST_MANIFEST_NAME = "org.maginalia.collector.json";
/** Files built into the Host payload. */
export const HOST_PAYLOAD_FILES = Object.freeze([HOST_EXECUTABLE, HOST_ADDON, "LICENSE.txt", "NOTICE.txt", "NODE-LICENSE.txt", "PROVENANCE.txt"]);
/** Files shipped in `<resources>/collector-host/`. */
export const HOST_RESOURCE_FILES = Object.freeze([...HOST_PAYLOAD_FILES, HOST_MANIFEST_NAME]);

/** The Host's compiled extension ID constant is the single source of truth for the ID. */
export async function readHostExtensionId(desktopRoot) {
  const source = await readFile(path.join(desktopRoot, "src", "collector-native-host-product.ts"), "utf8");
  const id = /COLLECTOR_EXTENSION_ID = "([a-p]{32})"/u.exec(source)?.[1];
  if (!id) throw new Error("The Collector extension ID constant was not found in collector-native-host-product.ts.");
  return id;
}

/** The committed manifest, checked against the Host's extension ID. Returns its bytes. */
export async function readHostManifest(desktopRoot, hostExtensionId) {
  const bytes = await readFile(path.join(desktopRoot, "packaging", "collector-host", HOST_MANIFEST_NAME));
  const manifest = JSON.parse(bytes.toString("utf8"));
  const expected = {
    name: "org.maginalia.collector",
    description: "MAGINALIA Collector Native Messaging Host",
    path: HOST_EXECUTABLE,
    type: "stdio",
    allowed_origins: [`chrome-extension://${hostExtensionId}/`],
  };
  if (JSON.stringify(manifest) !== JSON.stringify(expected)) throw new Error(`packaging/collector-host/${HOST_MANIFEST_NAME} must be exactly ${JSON.stringify(expected)}.`);
  return bytes;
}

export async function stageCollectorPayload({ desktopRoot, runtimeRoot, localZip, shelfMutexSha256, fetchImpl }) {
  const packagingRoot = path.join(desktopRoot, "packaging");
  const pin = readCollectorPin(JSON.parse(await readFile(path.join(packagingRoot, "runtime-versions.json"), "utf8")));
  const hostPayload = path.join(desktopRoot, "release", "collector-host", "payload");
  const hostFiles = new Map();
  for (const name of HOST_PAYLOAD_FILES) {
    hostFiles.set(name, await readFile(path.join(hostPayload, name)).catch(() => {
      throw new Error(`The Collector Host payload is incomplete (missing ${name}); run npm run package:windows:collector-host first.`);
    }));
  }
  if (shelfMutexSha256 !== undefined && sha256(hostFiles.get(HOST_ADDON)) !== shelfMutexSha256) {
    throw new Error("The Host shelf_mutex.node differs from the staged Shelf mutex addon; rebuild the Host payload after build:native.");
  }
  const hostExtensionId = await readHostExtensionId(desktopRoot);
  const manifest = await readHostManifest(desktopRoot, hostExtensionId);
  const zip = await loadCollectorZip(pin, { localZip, fetchImpl });
  const extension = verifyCollectorExtension(zip.bytes, pin, { hostExtensionId });

  const hostOutput = path.join(runtimeRoot, HOST_RESOURCE_DIRECTORY);
  const extensionOutput = path.join(runtimeRoot, EXTENSION_RESOURCE_DIRECTORY);
  await rm(hostOutput, { recursive: true, force: true });
  await rm(extensionOutput, { recursive: true, force: true });
  await rm(path.join(runtimeRoot, "collector-payload.json"), { force: true });
  await mkdir(hostOutput, { recursive: true });
  await mkdir(extensionOutput, { recursive: true });
  for (const name of HOST_PAYLOAD_FILES) await copyFile(path.join(hostPayload, name), path.join(hostOutput, name));
  await writeFile(path.join(hostOutput, HOST_MANIFEST_NAME), manifest);
  for (const [name, bytes] of extension.files) await writeFile(path.join(extensionOutput, name), bytes);
  return { extension: { version: extension.version, id: extension.extensionId, zipSha256: extension.zipSha256 }, source: zip.source, pin };
}
