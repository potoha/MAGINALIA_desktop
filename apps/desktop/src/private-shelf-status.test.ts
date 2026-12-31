// 仕様: REV-35, REV-36
import { mkdtemp, mkdir, readdir, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { serializeFolderMarker } from "@maginalia/repository-core";
import { ConfiguredPrivateShelf } from "./configured-private-shelf";
import { LibraryService } from "./library-service";
import {
  sanitizeDisplayName,
  sanitizeDisplayPath,
  normalizePrivateShelfChangeIpcResult,
  normalizePrivateShelfStatus,
  normalizePrivateShelfStatusIpcResult,
} from "./private-shelf-status";
import { SHELF_LOCATION_FILE_NAME, ShelfLocationRegistry } from "./shelf-location-registry";

const MARKER_ID = "11111111-1111-4111-8111-111111111111";

async function withTempDirectory<T>(run: (directory: string) => Promise<T>): Promise<T> {
  const directory = await mkdtemp(path.join(os.tmpdir(), "maginalia-shelf-status-"));
  try {
    return await run(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function createShelf(root: string, name: string, options: { readonly marker?: boolean } = {}): Promise<void> {
  await mkdir(path.join(root, "books"), { recursive: true });
  await mkdir(path.join(root, "annotations"), { recursive: true });
  await writeFile(path.join(root, "library.json"), `${JSON.stringify({
    type: "library", version: "0.1", name, booksPath: "books", annotationsPath: "annotations",
  })}\n`, "utf8");
  if (options.marker !== false) {
    await writeFile(path.join(root, "shelf.magi"), serializeFolderMarker({ version: 1, type: "shelf", id: MARKER_ID }), "utf8");
  }
}

function locationYaml(registry: string | null): string {
  return [
    "version: 1",
    "",
    "private_shelf:",
    `  registry: ${registry === null ? "null" : JSON.stringify(registry)}`,
    "  urls:",
    "    github: null",
    "    homepage: null",
    "    other: []",
    "",
    "public_shelf:",
    "  registry: null",
    "  urls:",
    "    github: null",
    "    homepage: null",
    "    other: []",
    "",
  ].join("\n");
}

/** Every file under `root` with its bytes and mtime, so any write shows up. */
async function snapshotTree(root: string): Promise<Record<string, string>> {
  const result: Record<string, string> = {};
  async function visit(directory: string): Promise<void> {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        result[`${path.relative(root, full)}/`] = String((await stat(full)).mtimeMs);
        await visit(full);
      } else {
        result[path.relative(root, full)] = `${(await stat(full)).mtimeMs}:${(await readFile(full)).toString("base64")}`;
      }
    }
  }
  await visit(root);
  return result;
}

describe("ConfiguredPrivateShelf.getPrivateShelfStatus", () => {
  it("reports unconfigured when private_shelf.registry is null", async () => {
    await withTempDirectory(async (directory) => {
      const configPath = path.join(directory, SHELF_LOCATION_FILE_NAME);
      await writeFile(configPath, locationYaml(null), "utf8");
      const configured = new ConfiguredPrivateShelf(new ShelfLocationRegistry(configPath), new LibraryService());
      await expect(configured.getPrivateShelfStatus({})).resolves.toEqual({ state: "unconfigured" });
    });
  });

  it("reports unavailable when the configuration cannot be read", async () => {
    await withTempDirectory(async (directory) => {
      const configured = new ConfiguredPrivateShelf(
        new ShelfLocationRegistry(path.join(directory, SHELF_LOCATION_FILE_NAME)),
        new LibraryService(),
      );
      await expect(configured.getPrivateShelfStatus({})).resolves.toEqual({ state: "unavailable" });
    });
  });

  it("reports unavailable (with the raw registry value) when the registered folder is missing", async () => {
    await withTempDirectory(async (directory) => {
      const configPath = path.join(directory, SHELF_LOCATION_FILE_NAME);
      const missing = path.join(directory, "消えた棚");
      await writeFile(configPath, locationYaml(missing), "utf8");
      const configured = new ConfiguredPrivateShelf(new ShelfLocationRegistry(configPath), new LibraryService());
      await expect(configured.getPrivateShelfStatus({})).resolves.toEqual({ state: "unavailable", registryValue: missing });
    });
  });

  it("reports configured with name and path for a registered Shelf that has not been opened yet", async () => {
    await withTempDirectory(async (directory) => {
      const configPath = path.join(directory, SHELF_LOCATION_FILE_NAME);
      const shelfRoot = path.join(directory, "資料", "日本語の棚");
      await createShelf(shelfRoot, "日本語の引用棚");
      await writeFile(configPath, locationYaml(shelfRoot), "utf8");
      const configured = new ConfiguredPrivateShelf(new ShelfLocationRegistry(configPath), new LibraryService());
      const status = await configured.getPrivateShelfStatus({});
      expect(status).toEqual({ state: "configured", displayName: "日本語の引用棚", registryValue: shelfRoot });
      expect(status.matches).toBeUndefined();
      expect(status.activeRoot).toBeUndefined();
    });
  });

  it("reports matches=true when the open Shelf is the registered one", async () => {
    await withTempDirectory(async (directory) => {
      const configPath = path.join(directory, SHELF_LOCATION_FILE_NAME);
      const shelfRoot = path.join(directory, "棚A");
      await createShelf(shelfRoot, "棚A");
      await writeFile(configPath, locationYaml(shelfRoot), "utf8");
      const owner = {};
      const configured = new ConfiguredPrivateShelf(new ShelfLocationRegistry(configPath), new LibraryService());
      await configured.getActive(owner);
      const status = await configured.getPrivateShelfStatus(owner);
      expect(status).toMatchObject({ state: "configured", displayName: "棚A", registryValue: shelfRoot, matches: true });
      expect(typeof status.activeRoot).toBe("string");
    });
  });

  it("reports matches=false when the registry was changed after the Desktop opened another Shelf", async () => {
    await withTempDirectory(async (directory) => {
      const configPath = path.join(directory, SHELF_LOCATION_FILE_NAME);
      const first = path.join(directory, "棚A");
      const second = path.join(directory, "棚B");
      await createShelf(first, "棚A");
      await createShelf(second, "棚B");
      await writeFile(configPath, locationYaml(first), "utf8");
      const owner = {};
      const configured = new ConfiguredPrivateShelf(new ShelfLocationRegistry(configPath), new LibraryService());
      await configured.getActive(owner);
      await writeFile(configPath, locationYaml(second), "utf8");

      const status = await configured.getPrivateShelfStatus(owner);
      expect(status).toMatchObject({ state: "configured", displayName: "棚B", registryValue: second, matches: false });
      expect(status.activeRoot).not.toBe(second);
      // The status read must not have re-opened anything: the owner is still bound to the first Shelf.
      const libraries = (configured as unknown as { libraries: LibraryService }).libraries;
      const active = libraries.getActivePrivateShelfForOwner(owner);
      expect(active.kind === "private-shelf" ? active.library.displayName : null).toBe("棚A");
    });
  });

  it("reports identity-problem when the registered folder has no typed Shelf marker", async () => {
    await withTempDirectory(async (directory) => {
      const configPath = path.join(directory, SHELF_LOCATION_FILE_NAME);
      const shelfRoot = path.join(directory, "マーカーなし");
      await createShelf(shelfRoot, "マーカーなし", { marker: false });
      await writeFile(configPath, locationYaml(shelfRoot), "utf8");
      const configured = new ConfiguredPrivateShelf(new ShelfLocationRegistry(configPath), new LibraryService());
      await expect(configured.getPrivateShelfStatus({})).resolves.toEqual({
        state: "identity-problem",
        displayName: "マーカーなし",
        registryValue: shelfRoot,
      });
    });
  });

  it("reports unavailable when the registered folder has no valid library.json", async () => {
    await withTempDirectory(async (directory) => {
      const configPath = path.join(directory, SHELF_LOCATION_FILE_NAME);
      const shelfRoot = path.join(directory, "壊れた棚");
      await mkdir(shelfRoot, { recursive: true });
      await writeFile(path.join(shelfRoot, "shelf.magi"), serializeFolderMarker({ version: 1, type: "shelf", id: MARKER_ID }), "utf8");
      await writeFile(configPath, locationYaml(shelfRoot), "utf8");
      const configured = new ConfiguredPrivateShelf(new ShelfLocationRegistry(configPath), new LibraryService());
      await expect(configured.getPrivateShelfStatus({})).resolves.toEqual({ state: "unavailable", registryValue: shelfRoot });
    });
  });

  it("never creates or modifies anything in the Shelf folder, the registry file, or beside them", async () => {
    await withTempDirectory(async (directory) => {
      const configPath = path.join(directory, "設定", SHELF_LOCATION_FILE_NAME);
      const shelfRoot = path.join(directory, "棚");
      const bareRoot = path.join(directory, "マーカーなし");
      await mkdir(path.dirname(configPath), { recursive: true });
      await createShelf(shelfRoot, "棚");
      await createShelf(bareRoot, "マーカーなし", { marker: false });
      const owner = {};
      for (const registry of [shelfRoot, bareRoot, path.join(directory, "無い"), null]) {
        await writeFile(configPath, locationYaml(registry), "utf8");
        const before = await snapshotTree(directory);
        const configured = new ConfiguredPrivateShelf(new ShelfLocationRegistry(configPath), new LibraryService());
        await configured.getPrivateShelfStatus(owner);
        expect(await snapshotTree(directory)).toEqual(before);
      }
    });
  });

  it("follows a symbolic link to the same Shelf when comparing roots", async () => {
    await withTempDirectory(async (directory) => {
      const configPath = path.join(directory, SHELF_LOCATION_FILE_NAME);
      const shelfRoot = path.join(directory, "実体");
      const link = path.join(directory, "リンク");
      await createShelf(shelfRoot, "実体の棚");
      try {
        await symlink(shelfRoot, link, "junction");
      } catch {
        return; // The platform refuses links; the comparison is covered by the other cases.
      }
      await writeFile(configPath, locationYaml(link), "utf8");
      const owner = {};
      const configured = new ConfiguredPrivateShelf(new ShelfLocationRegistry(configPath), new LibraryService());
      await configured.getActive(owner);
      const status = await configured.getPrivateShelfStatus(owner);
      expect(status).toMatchObject({ state: "configured", registryValue: link, matches: true });
    });
  });
});

describe("display sanitizer", () => {
  it("removes control, format and bidi characters and collapses whitespace", () => {
    expect(sanitizeDisplayName("  a\tb\r\n\n c\u00A0\u3000d  ")).toBe("a b c d");
    // U+FEFF counts as whitespace in JavaScript, so it becomes a space like other spaces.
    expect(sanitizeDisplayName("x\u202Ey\u2066z\u2069\u200B\uFEFFw\u0007")).toBe("xyz w");
    expect(sanitizeDisplayName("lone\uD800surrogate")).toBe("lonesurrogate");
    expect(sanitizeDisplayName(undefined)).toBe("");
    expect(sanitizeDisplayName(42)).toBe("");
  });

  it("keeps the head of a long name and the tail of a long path, counting characters (not UTF-16 units)", () => {
    const name = sanitizeDisplayName("😀".repeat(200));
    expect(Array.from(name)).toHaveLength(80);
    expect(name.endsWith("\u2026")).toBe(true);
    expect(sanitizeDisplayName("短い名前")).toBe("短い名前");
    const p = sanitizeDisplayPath("D:\\" + "x".repeat(400) + "\\一つ前\\最後");
    expect(Array.from(p)).toHaveLength(120);
    expect(p.startsWith("\u2026")).toBe(true);
    expect(p.endsWith("\\一つ前\\最後")).toBe(true);
    expect(sanitizeDisplayPath("D:\\短い\\パス")).toBe("D:\\短い\\パス");
  });

  it("bounds the work for a megabyte-sized input", () => {
    const started = Date.now();
    sanitizeDisplayName("a ".repeat(1_000_000));
    sanitizeDisplayPath("/b".repeat(1_000_000));
    expect(Date.now() - started).toBeLessThan(500);
  });
});

describe("private shelf status normalizers", () => {
  it("copies only allow-listed fields and rejects unknown states", () => {
    expect(normalizePrivateShelfStatus({
      state: "configured", displayName: "棚", registryValue: "/a", activeRoot: "/b", matches: false, secret: "x",
    })).toEqual({ state: "configured", displayName: "棚", registryValue: "/a", activeRoot: "/b", matches: false });
    expect(normalizePrivateShelfStatus({ state: "weird" })).toBeNull();
    expect(normalizePrivateShelfStatus(null)).toBeNull();
    // Over-long values are truncated, never silently dropped.
    const long = normalizePrivateShelfStatus({ state: "configured", displayName: "x".repeat(500_000), matches: "yes" });
    expect(Array.from(long?.displayName ?? "")).toHaveLength(80);
    expect(long?.displayName?.endsWith("\u2026")).toBe(true);
    expect(long?.matches).toBeUndefined();
    const path = normalizePrivateShelfStatus({ state: "configured", registryValue: "/" + "a".repeat(5000) + "/tail" });
    expect(Array.from(path?.registryValue ?? "")).toHaveLength(260);
    expect(path?.registryValue?.startsWith("\u2026")).toBe(true);
    expect(path?.registryValue?.endsWith("/tail")).toBe(true);
    // Control/bidi characters never reach the Reviewer page.
    expect(normalizePrivateShelfStatus({ state: "configured", displayName: "a\u202Eb\nc\u2028d", activeRoot: "/x\u0000y" }))
      .toEqual({ state: "configured", displayName: "ab c d", activeRoot: "/xy" });
    expect(normalizePrivateShelfStatus({ state: "configured", displayName: "\u202E\u200B" })).toEqual({ state: "configured" });
  });

  it("normalizes IPC results to the closed result shapes", () => {
    expect(normalizePrivateShelfStatusIpcResult({ kind: "status", status: { state: "unconfigured", extra: 1 }, extra: 1 }))
      .toEqual({ kind: "status", status: { state: "unconfigured" } });
    expect(normalizePrivateShelfStatusIpcResult({ kind: "status", status: { state: "nope" } })).toEqual({ kind: "error", code: "unavailable" });
    expect(normalizePrivateShelfStatusIpcResult({ kind: "error", code: "forbidden" })).toEqual({ kind: "error", code: "forbidden" });
    expect(normalizePrivateShelfStatusIpcResult({ kind: "error", code: "made-up" })).toEqual({ kind: "error", code: "unavailable" });

    expect(normalizePrivateShelfChangeIpcResult({
      kind: "result", changed: true, outcome: "changed", status: { state: "configured", displayName: "棚" }, leak: "/secret",
    })).toEqual({ kind: "result", changed: true, outcome: "changed", status: { state: "configured", displayName: "棚" } });
    expect(normalizePrivateShelfChangeIpcResult({ kind: "result", changed: true, outcome: "bogus", status: { state: "configured" } }))
      .toEqual({ kind: "error", code: "unavailable" });
    expect(normalizePrivateShelfChangeIpcResult(undefined)).toEqual({ kind: "error", code: "unavailable" });
  });
});

describe("conflicting Shelf markers", () => {
  it("reports identity-problem when the registered folder has two different typed markers", async () => {
    await withTempDirectory(async (directory) => {
      const configPath = path.join(directory, SHELF_LOCATION_FILE_NAME);
      const shelfRoot = path.join(directory, "競合する棚");
      await createShelf(shelfRoot, "競合する棚");
      await writeFile(path.join(shelfRoot, "other.magi"), serializeFolderMarker({
        version: 1, type: "shelf", id: "22222222-2222-4222-8222-222222222222",
      }), "utf8");
      await writeFile(configPath, locationYaml(shelfRoot), "utf8");
      const configured = new ConfiguredPrivateShelf(new ShelfLocationRegistry(configPath), new LibraryService());
      await expect(configured.getPrivateShelfStatus({})).resolves.toMatchObject({ state: "identity-problem" });
    });
  });
});
