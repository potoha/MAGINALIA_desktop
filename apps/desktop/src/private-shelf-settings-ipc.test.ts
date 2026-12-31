// 仕様: REV-36, REV-37, REV-38
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  createRateLimiter,
  createRendererPrivateShelfHandlers,
  createReviewerShelfSettingsHandlers,
} from "./private-shelf-settings-ipc";
import type { PrivateShelfChangeResult, PrivateShelfStatus } from "./private-shelf-status";

const REVIEWER_SENDER = { name: "reviewer" };
const FOREIGN_SENDER = { name: "foreign" };
const STATUS: PrivateShelfStatus = { state: "configured", displayName: "棚", registryValue: "/棚", activeRoot: "/棚", matches: true };
const CHANGE: PrivateShelfChangeResult = { changed: true, outcome: "changed", status: STATUS };

function reviewerHandlers(overrides: { getStatus?: () => Promise<PrivateShelfStatus>; change?: () => Promise<PrivateShelfChangeResult> } = {}) {
  const getStatus = vi.fn(overrides.getStatus ?? (async () => STATUS));
  const change = vi.fn(overrides.change ?? (async () => CHANGE));
  const handlers = createReviewerShelfSettingsHandlers({
    ownsReviewerWebContents: (sender) => sender === REVIEWER_SENDER,
    getStatus,
    change,
  });
  return { handlers, getStatus, change };
}

describe("Reviewer Shelf settings IPC", () => {
  it("rejects a sender that is not the owned Reviewer view before doing any work", async () => {
    const { handlers, getStatus, change } = reviewerHandlers();
    await expect(handlers.getShelfStatus({ sender: FOREIGN_SENDER })).resolves.toEqual({ kind: "error", code: "forbidden" });
    await expect(handlers.requestShelfChange({ sender: FOREIGN_SENDER })).resolves.toEqual({ kind: "error", code: "forbidden" });
    expect(getStatus).not.toHaveBeenCalled();
    expect(change).not.toHaveBeenCalled();
  });

  it("returns the status and the change result for the owned Reviewer view", async () => {
    const { handlers, getStatus, change } = reviewerHandlers();
    await expect(handlers.getShelfStatus({ sender: REVIEWER_SENDER })).resolves.toEqual({ kind: "status", status: STATUS });
    await expect(handlers.requestShelfChange({ sender: REVIEWER_SENDER })).resolves.toEqual({
      kind: "result", changed: true, outcome: "changed", status: STATUS,
    });
    expect(getStatus).toHaveBeenCalledTimes(1);
    expect(change).toHaveBeenCalledTimes(1);
  });

  it("accepts no parameters: a path or any argument is rejected without running anything", async () => {
    const { handlers, getStatus, change } = reviewerHandlers();
    await expect(handlers.getShelfStatus({ sender: REVIEWER_SENDER }, "C:\\evil")).resolves.toEqual({ kind: "error", code: "invalid-request" });
    await expect(handlers.requestShelfChange({ sender: REVIEWER_SENDER }, { path: "C:\\evil" })).resolves.toEqual({ kind: "error", code: "invalid-request" });
    await expect(handlers.requestShelfChange({ sender: REVIEWER_SENDER }, undefined)).resolves.toEqual({ kind: "error", code: "invalid-request" });
    expect(getStatus).not.toHaveBeenCalled();
    expect(change).not.toHaveBeenCalled();
  });

  it("does not leak extra fields from the main-process results", async () => {
    const leaky = { ...STATUS, token: "secret", nested: { a: 1 } } as unknown as PrivateShelfStatus;
    const { handlers } = reviewerHandlers({
      getStatus: async () => leaky,
      change: async () => ({ changed: false, outcome: "cancelled", status: leaky, extra: "x" } as unknown as PrivateShelfChangeResult),
    });
    const status = await handlers.getShelfStatus({ sender: REVIEWER_SENDER });
    const change = await handlers.requestShelfChange({ sender: REVIEWER_SENDER });
    expect(JSON.stringify(status)).not.toContain("secret");
    expect(JSON.stringify(change)).not.toContain("secret");
    expect(Object.keys(change).sort()).toEqual(["changed", "kind", "outcome", "status"]);
  });

  it("maps failures to an opaque unavailable error", async () => {
    const { handlers } = reviewerHandlers({
      getStatus: async () => { throw new Error("C:\\secret\\path"); },
      change: async () => { throw new Error("C:\\secret\\path"); },
    });
    await expect(handlers.getShelfStatus({ sender: REVIEWER_SENDER })).resolves.toEqual({ kind: "error", code: "unavailable" });
    await expect(handlers.requestShelfChange({ sender: REVIEWER_SENDER })).resolves.toEqual({ kind: "error", code: "unavailable" });
  });

  it("rate-limits repeated requests", async () => {
    const getStatus = vi.fn(async () => STATUS);
    const handlers = createReviewerShelfSettingsHandlers({
      ownsReviewerWebContents: () => true,
      getStatus,
      change: async () => CHANGE,
      statusLimiter: createRateLimiter(2, 1_000, () => 0),
      changeLimiter: createRateLimiter(1, 1_000, () => 0),
    });
    const event = { sender: REVIEWER_SENDER };
    await handlers.getShelfStatus(event);
    await handlers.getShelfStatus(event);
    await expect(handlers.getShelfStatus(event)).resolves.toEqual({ kind: "error", code: "rate-limited" });
    expect(getStatus).toHaveBeenCalledTimes(2);
    await handlers.requestShelfChange(event);
    await expect(handlers.requestShelfChange(event)).resolves.toEqual({ kind: "error", code: "rate-limited" });
  });
});

describe("Reviewer sender-frame check (defense in depth)", () => {
  const TOP_FRAME = { name: "top" };
  const CHILD_FRAME = { name: "child" };

  function frameHandlers() {
    const getStatus = vi.fn(async () => STATUS);
    const change = vi.fn(async () => CHANGE);
    const handlers = createReviewerShelfSettingsHandlers({
      ownsReviewerWebContents: (sender) => sender === REVIEWER_SENDER,
      isOwnedReviewerFrame: (event) => event.senderFrame === TOP_FRAME,
      getStatus,
      change,
    });
    return { handlers, getStatus, change };
  }

  it("accepts the owned view's top frame and rejects a child frame or a missing frame before any work", async () => {
    const { handlers, getStatus, change } = frameHandlers();
    await expect(handlers.getShelfStatus({ sender: REVIEWER_SENDER, senderFrame: TOP_FRAME })).resolves.toMatchObject({ kind: "status" });
    await expect(handlers.requestShelfChange({ sender: REVIEWER_SENDER, senderFrame: TOP_FRAME })).resolves.toMatchObject({ kind: "result" });
    for (const senderFrame of [CHILD_FRAME, null, undefined]) {
      await expect(handlers.getShelfStatus({ sender: REVIEWER_SENDER, senderFrame })).resolves.toEqual({ kind: "error", code: "forbidden" });
      await expect(handlers.requestShelfChange({ sender: REVIEWER_SENDER, senderFrame })).resolves.toEqual({ kind: "error", code: "forbidden" });
    }
    expect(getStatus).toHaveBeenCalledTimes(1);
    expect(change).toHaveBeenCalledTimes(1);
  });

  it("treats a throwing frame check as forbidden", async () => {
    const handlers = createReviewerShelfSettingsHandlers({
      ownsReviewerWebContents: () => true,
      isOwnedReviewerFrame: () => { throw new Error("destroyed frame"); },
      getStatus: async () => STATUS,
      change: async () => CHANGE,
    });
    await expect(handlers.getShelfStatus({ sender: REVIEWER_SENDER })).resolves.toEqual({ kind: "error", code: "forbidden" });
  });
});

describe("Desktop renderer Private Shelf change IPC", () => {
  function rendererHandlers(isMain: (sender: object) => boolean = (sender) => sender === REVIEWER_SENDER) {
    const change = vi.fn(async () => CHANGE);
    return { handlers: createRendererPrivateShelfHandlers({ isMainWindowSender: isMain, change }), change };
  }

  it("rejects senders other than the live main window", async () => {
    const { handlers, change } = rendererHandlers();
    await expect(handlers.changePrivateShelf({ sender: FOREIGN_SENDER })).resolves.toEqual({ kind: "error", code: "forbidden" });
    expect(change).not.toHaveBeenCalled();
  });

  it("rejects any argument and runs the shared change function for the main window", async () => {
    const { handlers, change } = rendererHandlers();
    await expect(handlers.changePrivateShelf({ sender: REVIEWER_SENDER }, "C:\\evil")).resolves.toEqual({ kind: "error", code: "invalid-request" });
    expect(change).not.toHaveBeenCalled();
    await expect(handlers.changePrivateShelf({ sender: REVIEWER_SENDER })).resolves.toEqual({
      kind: "result", changed: true, outcome: "changed", status: STATUS,
    });
    expect(change).toHaveBeenCalledTimes(1);
  });
});

describe("registration in main.ts", () => {
  it("does not put the Reviewer channels behind the main-window sender check, which would refuse the Reviewer", () => {
    const main = readFileSync(join(import.meta.dirname, "main.ts"), "utf8");
    for (const channel of ["REVIEWER_SHELF_STATUS_CHANNEL", "REVIEWER_SHELF_CHANGE_CHANNEL"]) {
      expect(main).toContain(`\n  ipcMain.handle(${channel}, reviewerShelfSettingsHandlers.`);
    }
  });
});

describe("createRateLimiter", () => {
  it("opens a new window after the interval", () => {
    let now = 0;
    const limiter = createRateLimiter(1, 100, () => now);
    expect(limiter.allow()).toBe(true);
    expect(limiter.allow()).toBe(false);
    now = 100;
    expect(limiter.allow()).toBe(true);
  });
});

describe("Reviewer Shelf settings defaults", () => {
  it("allows 10 status reads a second and 5 change requests in 10 seconds", async () => {
    vi.useFakeTimers();
    try {
      const handlers = createReviewerShelfSettingsHandlers({
        ownsReviewerWebContents: () => true,
        getStatus: async () => STATUS,
        change: async () => CHANGE,
      });
      const event = { sender: REVIEWER_SENDER };
      for (let index = 0; index < 10; index += 1) await expect(handlers.getShelfStatus(event)).resolves.toMatchObject({ kind: "status" });
      for (let index = 0; index < 5; index += 1) await expect(handlers.requestShelfChange(event)).resolves.toMatchObject({ kind: "result" });
      await expect(handlers.getShelfStatus(event)).resolves.toEqual({ kind: "error", code: "rate-limited" });
      await expect(handlers.requestShelfChange(event)).resolves.toEqual({ kind: "error", code: "rate-limited" });
      vi.advanceTimersByTime(1_000);
      await expect(handlers.getShelfStatus(event)).resolves.toMatchObject({ kind: "status" });
      await expect(handlers.requestShelfChange(event)).resolves.toEqual({ kind: "error", code: "rate-limited" });
      vi.advanceTimersByTime(9_000);
      await expect(handlers.requestShelfChange(event)).resolves.toMatchObject({ kind: "result" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("is wired in main.ts to the Reviewer view's top frame", () => {
    const main = readFileSync(join(import.meta.dirname, "main.ts"), "utf8");
    expect(main).toContain("return senderFrame != null && senderFrame === (sender as WebContents).mainFrame;");
  });
});
