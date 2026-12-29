import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
// @ts-expect-error build script without type declarations
import { listBundledPackages, writeRendererNotices } from "../scripts/renderer-notices.mjs";

const repositoryRoot = path.resolve(import.meta.dirname, "../../..");
const runtimeNames = ["fflate", "isomorphic-git", "sharp", "unpdf", "yaml"];
const readLock = async () => JSON.parse(await readFile(path.join(repositoryRoot, "package-lock.json"), "utf8"));
let output: string | null = null;

afterEach(async () => {
  if (output !== null) await rm(output, { recursive: true, force: true });
  output = null;
});

describe("notices of the packages bundled into the renderer", () => {
  it("lists the bundled packages with their dependencies, and not the ones shipped as packages", async () => {
    const names = (listBundledPackages(await readLock(), runtimeNames) as { name: string }[]).map((entry) => entry.name);
    expect(names).toEqual(expect.arrayContaining([
      "@codemirror/view", "@lezer/common", "dockview-core", "@spectrum-web-components/base", "lit", "@vivliostyle/core"
    ]));
    expect(names).not.toContain("isomorphic-git");
    expect(names.some((name) => name.startsWith("@maginalia/"))).toBe(false);
  });

  it("fails when the lockfile misses a package", () => {
    const lock = { packages: { "apps/desktop": { dependencies: { gone: "1.0.0" } } } };
    expect(() => listBundledPackages(lock, [])).toThrow(/no entry for gone/u);
  });

  it("copies the license texts", async () => {
    output = await mkdtemp(path.join(tmpdir(), "maginalia-notices-"));
    const records = await writeRendererNotices({ repositoryRoot, lock: await readLock(), runtimeNames, outputRoot: output }) as
      { name: string; version: string }[];
    const dockview = records.find((entry) => entry.name === "dockview-core")!;
    expect(await readFile(path.join(output, `dockview-core-${dockview.version}`, "LICENCE.md"), "utf8")).toMatch(/MIT|Permission is hereby granted/u);
    expect(JSON.parse(await readFile(path.join(output, "DEPENDENCIES.json"), "utf8"))).toHaveLength(records.length);
  });
});
