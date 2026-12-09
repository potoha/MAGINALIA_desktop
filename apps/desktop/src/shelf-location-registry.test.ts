import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { ShelfLocationRegistry } from "./shelf-location-registry";

async function withRoot<T>(run: (root: string) => Promise<T>): Promise<T> {
  const root = await mkdtemp(path.join(os.tmpdir(), "maginalia-shelf-location-"));
  try {
    return await run(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

describe("shelf_location.yml writes (review M-1)", () => {
  it("keeps both Shelf locations when they are saved at the same moment", async () => {
    await withRoot(async (root) => {
      const file = path.join(root, "shelf_location.yml");
      const registry = new ShelfLocationRegistry(file);
      expect((await registry.initializeEmpty()).kind).toBe("loaded");
      const privateShelf = path.join(root, "private-shelf");
      const publicShelf = path.join(root, "public-shelf");
      // Two separate registry objects on the same file, as two windows or services would have.
      const [first, second] = await Promise.all([
        registry.savePrivateShelfRegistry(privateShelf),
        new ShelfLocationRegistry(file).savePublicShelfRegistry(publicShelf),
      ]);
      expect(first.kind).toBe("loaded");
      expect(second.kind).toBe("loaded");
      const text = await readFile(file, "utf8");
      expect(text).toContain(privateShelf);
      expect(text).toContain(publicShelf);
      // No temporary files are left next to it.
      expect(await readdir(root)).toEqual(["shelf_location.yml"]);
    });
  });

  it("never replaces an existing file when creating the empty one", async () => {
    await withRoot(async (root) => {
      const file = path.join(root, "shelf_location.yml");
      const registry = new ShelfLocationRegistry(file);
      await registry.initializeEmpty();
      await registry.savePrivateShelfRegistry(path.join(root, "private-shelf"));
      const before = await readFile(file, "utf8");
      await registry.initializeEmpty();
      expect(await readFile(file, "utf8")).toBe(before);
      await writeFile(file, before, "utf8");
    });
  });
});
