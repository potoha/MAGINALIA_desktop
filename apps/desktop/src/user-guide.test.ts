import { readFile } from "node:fs/promises";
import * as path from "node:path";
import { describe, expect, it, vi } from "vitest";
// @ts-expect-error -- plain JavaScript build script without type declarations
import { manualSourceHash } from "../scripts/manual-source-hash.mjs";
import { openUserGuide, USER_GUIDE_URL, type UserGuideDependencies } from "./user-guide";

const url = "https://guide.example.test/maginalia/";
function setup(overrides: Partial<UserGuideDependencies> = {}) {
  const openExternal = vi.fn(async () => undefined);
  const openPath = vi.fn(async () => "");
  const fetch = vi.fn(async () => ({ ok: true }));
  return { url, isOnline: () => true, fetch, openExternal, openPath, exists: () => true, files: ["index.html", "guide.pdf"], ...overrides, spies: { openExternal, openPath, fetch } };
}

// INS-10
describe("openUserGuide", () => {
  it("opens the site when it answers", async () => {
    const guide = setup();
    await expect(openUserGuide(guide)).resolves.toEqual({ kind: "opened" });
    expect(guide.spies.openExternal).toHaveBeenCalledWith(url);
    expect(guide.spies.openPath).not.toHaveBeenCalled();
  });

  it.each<[string, Partial<UserGuideDependencies>]>([
    ["there is no site yet", { url: null }],
    ["the PC is offline", { isOnline: () => false }],
    ["the connection fails", { fetch: async () => { throw new Error("ERR_NAME_NOT_RESOLVED"); } }],
    ["the site answers with an error", { fetch: async () => ({ ok: false }) }],
    ["the site does not answer in time", { timeoutMs: 10, fetch: (_, { signal }) => new Promise((_resolve, reject) => { signal.addEventListener("abort", () => { reject(new Error("timeout")); }); }) }],
  ])("opens the bundled HTML when %s", async (_, overrides) => {
    const guide = setup(overrides);
    await expect(openUserGuide(guide)).resolves.toEqual({ kind: "opened" });
    expect(guide.spies.openExternal).not.toHaveBeenCalled();
    expect(guide.spies.openPath.mock.calls).toEqual([["index.html"]]);
  });

  it("opens the bundled HTML when no browser takes the address", async () => {
    const guide = setup({ openExternal: async () => { throw new Error("no browser"); } });
    await expect(openUserGuide(guide)).resolves.toEqual({ kind: "opened" });
    expect(guide.spies.openPath).toHaveBeenCalledWith("index.html");
  });

  it("falls back to the PDF, then reports what happened", async () => {
    const openPath = vi.fn(async (file: string) => file === "index.html" ? "no application" : "");
    await expect(openUserGuide(setup({ url: null, openPath }))).resolves.toEqual({ kind: "opened" });
    expect(openPath).toHaveBeenLastCalledWith("guide.pdf");
    await expect(openUserGuide(setup({ url: null, openPath: async () => "no application" }))).resolves.toEqual({ kind: "error" });
    await expect(openUserGuide(setup({ url: null, exists: () => false }))).resolves.toEqual({ kind: "missing" });
  });

  it("uses https for the site", () => {
    if (USER_GUIDE_URL !== null) expect(new URL(USER_GUIDE_URL).protocol).toBe("https:");
  });
});

describe("the bundled HTML guide", () => {
  const root = path.resolve(__dirname, "../../..");
  const read = async () => readFile(path.join(root, "apps/desktop/packaging/manual/index.html"), "utf8");

  it("was built from the current manual/ (run scripts/build-manual-html.mjs after a change)", async () => {
    expect(await read()).toContain(`name="maginalia-manual-source" content="${await manualSourceHash(root)}"`);
  });

  it("loads nothing from the network and has every picture", async () => {
    const page = await read();
    expect(page).not.toMatch(/(?:src|<link[^>]+href)="(?:https?:)?\/\//u);
    const pictures = [...page.matchAll(/src="(images\/[^"]+)"/gu)].map((match) => match[1]!);
    expect(pictures.length).toBeGreaterThan(20);
    for (const picture of pictures) await readFile(path.join(root, "manual", picture));
  });
});
