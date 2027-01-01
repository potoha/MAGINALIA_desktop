import { describe, expect, it, vi } from "vitest";
import { ADD_TUTORIAL_QUOTES_CHANNEL } from "../shared/ipc-contract";
import { registerTutorialMain, type TutorialMainOptions } from "./tutorial-main";

function setUp(options: Partial<TutorialMainOptions> = {}) {
  let handler: ((event: { readonly sender: object }, ...args: unknown[]) => unknown) | null = null;
  const addSeed = vi.fn(async () => ({ booksAdded: 3, annotationsAdded: 2, conflicts: [{ kind: "book" as const, id: "b", reason: "same-id-different-content" as const }] }));
  registerTutorialMain({
    ipcMain: { handle: (channel, listener) => { expect(channel).toBe(ADD_TUTORIAL_QUOTES_CHANNEL); handler = listener; } },
    isTrustedSender: () => true,
    getActivePrivateShelf: async () => ({ kind: "private-shelf", canonicalRoot: "/shelf" }) as never,
    tutorialRoot: () => "/tutorial",
    addSeed,
    ...options
  });
  return { addSeed, call: (...args: unknown[]) => handler!({ sender: {} }, ...args) };
}

// TUT-06
describe("the practice quotations", () => {
  it("are added to the open shelf, and the answer carries no path", async () => {
    const { addSeed, call } = setUp();
    expect(await call()).toEqual({ kind: "ready", added: 2, conflicts: 1 });
    expect(addSeed).toHaveBeenCalledWith(expect.stringMatching(/installer-copy-manifest\.json$/u), "/shelf");
  });

  it("are not added without a shelf, for a stranger, or with arguments", async () => {
    const none = setUp({ getActivePrivateShelf: async () => ({ kind: "error", message: "x" }) as never });
    expect(await none.call()).toEqual({ kind: "no-shelf" });
    const stranger = setUp({ isTrustedSender: () => false });
    expect(await stranger.call()).toEqual({ kind: "error" });
    const { addSeed, call } = setUp();
    expect(await call("/etc")).toEqual({ kind: "error" });
    for (const seed of [none.addSeed, stranger.addSeed, addSeed]) expect(seed).not.toHaveBeenCalled();
  });

  it("report a failure without its message", async () => {
    const { call } = setUp({ addSeed: async () => { throw new Error("/home/me/secret"); } });
    expect(await call()).toEqual({ kind: "error" });
  });
});
