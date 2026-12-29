import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

/** Identifies the text the HTML user guide was built from, so that a test can tell when index.html is out of date. */
export async function manualSourceHash(root) {
  const manual = path.join(root, "manual");
  const files = (await readdir(manual)).filter((name) => name.endsWith(".md")).sort().map((name) => path.join(manual, name));
  files.push(path.join(root, "apps/desktop/scripts/manual-html/template.html"));
  const hash = createHash("sha256");
  for (const file of files) hash.update(`${path.basename(file)}\0${(await readFile(file, "utf8")).replace(/\r\n/gu, "\n")}\0`);
  return hash.digest("hex");
}
