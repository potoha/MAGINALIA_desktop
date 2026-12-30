/**
 * License texts of the packages that Vite bundles into `dist/renderer` and `dist/vivliostyle`.
 *
 * They are not installed next to the packaged app, so the notices collected from the staged `node_modules` miss
 * them. The list is the lockfile's dependency closure of the bundled roots: it can name a package that tree shaking
 * dropped, but never misses one that shipped.
 */
import { copyFile, mkdir, readdir, writeFile } from "node:fs/promises";
import * as path from "node:path";

/** Bundled although it is a devDependency. */
const BUNDLED_DEV_DEPENDENCIES = ["@vivliostyle/core"];
const LICENSE_FILE = /^(?:license|licence|copying|notice|copyright)(?:[._-].*)?$/iu;

/** Lockfile key of `name` as seen from the package at `from`, following Node's lookup; null when absent. */
function resolveLocked(packages, from, name) {
  for (let base = from; ;) {
    const key = `${base === "" ? "" : `${base}/`}node_modules/${name}`;
    if (packages[key] !== undefined) return packages[key].link === true ? packages[key].resolved : key;
    if (base === "") return null;
    const parent = base.lastIndexOf("/node_modules/");
    base = parent === -1 ? "" : base.slice(0, parent);
  }
}

/** Third-party packages bundled into the renderer, sorted. `runtimeNames` are shipped as real packages instead. */
export function listBundledPackages(lock, runtimeNames, workspace = "apps/desktop") {
  const { packages } = lock;
  const seen = new Set();
  const visit = (from, name) => {
    const key = resolveLocked(packages, from, name);
    if (key === null) throw new Error(`The workspace lockfile has no entry for ${name} (needed by ${from}).`);
    if (seen.has(key)) return;
    seen.add(key);
    for (const dependency of Object.keys(packages[key].dependencies ?? {})) visit(key, dependency);
  };
  const roots = Object.keys(packages[workspace].dependencies).filter((name) => !runtimeNames.includes(name));
  for (const name of [...roots, ...BUNDLED_DEV_DEPENDENCIES]) visit(workspace, name);
  return [...seen]
    .filter((key) => key.includes("node_modules/"))
    .map((key) => ({
      name: key.slice(key.lastIndexOf("node_modules/") + "node_modules/".length),
      version: packages[key].version,
      license: packages[key].license ?? "unspecified",
      directory: key
    }))
    .sort((left, right) => left.name.localeCompare(right.name) || left.version.localeCompare(right.version));
}

/** Writes DEPENDENCIES.json and every license file the packages ship. A package without one keeps its license name. */
export async function writeRendererNotices({ repositoryRoot, lock, runtimeNames, outputRoot }) {
  await mkdir(outputRoot, { recursive: true });
  const records = [];
  for (const { directory, ...record } of listBundledPackages(lock, runtimeNames)) {
    const source = path.join(repositoryRoot, directory);
    const files = (await readdir(source, { withFileTypes: true }))
      .filter((entry) => entry.isFile() && LICENSE_FILE.test(entry.name))
      .map((entry) => entry.name);
    if (files.length > 0) {
      const destination = path.join(outputRoot, `${record.name.replaceAll("/", "_")}-${record.version}`);
      await mkdir(destination, { recursive: true });
      for (const file of files) await copyFile(path.join(source, file), path.join(destination, file));
    }
    records.push({ ...record, licenseFiles: files });
  }
  await writeFile(path.join(outputRoot, "DEPENDENCIES.json"), `${JSON.stringify(records, null, 2)}\n`, "utf8");
  return records;
}
