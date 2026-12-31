// 仕様: REV-38
import { readFileSync } from "node:fs";
import * as path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { normalizePrivateShelfStatus } from "./private-shelf-status";
import { REVIEWER_SHELF_CHANGE_CHANNEL, REVIEWER_SHELF_STATUS_CHANNEL } from "./reviewer-view-controller";

const electron = vi.hoisted(() => ({
  exposed: new Map<string, unknown>(),
  invoke: vi.fn(),
  send: vi.fn(),
}));

vi.mock("electron", () => ({
  contextBridge: { exposeInMainWorld: (name: string, api: unknown) => { electron.exposed.set(name, api); } },
  ipcRenderer: { invoke: electron.invoke, send: electron.send },
}));

interface ReviewerBridge {
  captureApproved(id: unknown): void;
  getShelfStatus(...args: unknown[]): Promise<Record<string, unknown>>;
  requestShelfChange(...args: unknown[]): Promise<Record<string, unknown>>;
}

async function loadBridge(): Promise<ReviewerBridge> {
  vi.resetModules();
  electron.exposed.clear();
  await import("./reviewer-preload");
  return electron.exposed.get("maginaliaReviewer") as ReviewerBridge;
}

describe("reviewer preload Shelf bridge", () => {
  beforeEach(() => {
    electron.invoke.mockReset();
    electron.send.mockReset();
    vi.unstubAllGlobals();
  });

  it("keeps its literal channel names aligned with the main-process constants", () => {
    const source = readFileSync(path.join(__dirname, "reviewer-preload.ts"), "utf8");
    expect(source).toContain(`REVIEWER_SHELF_STATUS_CHANNEL = "${REVIEWER_SHELF_STATUS_CHANNEL}"`);
    expect(source).toContain(`REVIEWER_SHELF_CHANGE_CHANNEL = "${REVIEWER_SHELF_CHANGE_CHANNEL}"`);
  });

  it("exposes a frozen API with the two argument-less Shelf methods", async () => {
    const bridge = await loadBridge();
    expect(Object.isFrozen(bridge)).toBe(true);
    expect(Object.keys(bridge).sort()).toEqual(["captureApproved", "getShelfStatus", "requestShelfChange"]);
    expect(bridge.getShelfStatus.length).toBe(0);
    expect(bridge.requestShelfChange.length).toBe(0);
  });

  it("invokes the channels without forwarding any page-supplied argument", async () => {
    const bridge = await loadBridge();
    electron.invoke.mockResolvedValue({ kind: "error", code: "forbidden" });
    await bridge.getShelfStatus("C:\\evil", { path: "C:\\evil" });
    await bridge.requestShelfChange("C:\\evil");
    expect(electron.invoke.mock.calls).toEqual([[REVIEWER_SHELF_STATUS_CHANNEL], [REVIEWER_SHELF_CHANGE_CHANNEL]]);
  });

  it("copies only allow-listed fields to the page", async () => {
    const bridge = await loadBridge();
    electron.invoke.mockResolvedValueOnce({
      kind: "status",
      status: { state: "configured", displayName: "棚", registryValue: "/a", activeRoot: "/b", matches: false, token: "secret" },
      extra: "x",
    });
    const status = await bridge.getShelfStatus();
    expect(status).toEqual({ kind: "status", status: { state: "configured", displayName: "棚", registryValue: "/a", activeRoot: "/b", matches: false } });

    electron.invoke.mockResolvedValueOnce({
      kind: "result", changed: true, outcome: "changed", status: { state: "unconfigured", leak: 1 }, leak: 2,
    });
    const change = await bridge.requestShelfChange();
    expect(change).toEqual({ kind: "result", changed: true, outcome: "changed", status: { state: "unconfigured" } });
  });

  it("turns malformed responses and rejected invokes into an opaque error", async () => {
    const bridge = await loadBridge();
    electron.invoke.mockResolvedValueOnce({ kind: "status", status: { state: "nope" } });
    await expect(bridge.getShelfStatus()).resolves.toEqual({ kind: "error", code: "unavailable" });
    electron.invoke.mockResolvedValueOnce("garbage");
    await expect(bridge.requestShelfChange()).resolves.toEqual({ kind: "error", code: "unavailable" });
    electron.invoke.mockRejectedValueOnce(new Error("C:\\secret"));
    await expect(bridge.getShelfStatus()).resolves.toEqual({ kind: "error", code: "unavailable" });
    electron.invoke.mockResolvedValueOnce({ kind: "error", code: "rate-limited" });
    await expect(bridge.requestShelfChange()).resolves.toEqual({ kind: "error", code: "rate-limited" });
  });

  it("refuses a change request without a live user gesture, without calling the main process", async () => {
    const bridge = await loadBridge();
    vi.stubGlobal("navigator", { userActivation: { isActive: false } });
    await expect(bridge.requestShelfChange()).resolves.toEqual({ kind: "error", code: "forbidden" });
    expect(electron.invoke).not.toHaveBeenCalled();
    // Reading the status is not gesture-gated.
    electron.invoke.mockResolvedValueOnce({ kind: "status", status: { state: "unconfigured" } });
    await expect(bridge.getShelfStatus()).resolves.toMatchObject({ kind: "status" });
  });

  it("forwards the change request while the user activation is active or the API is unavailable", async () => {
    const bridge = await loadBridge();
    electron.invoke.mockResolvedValue({ kind: "result", changed: false, outcome: "cancelled", status: { state: "unconfigured" } });
    vi.stubGlobal("navigator", { userActivation: { isActive: true } });
    await expect(bridge.requestShelfChange()).resolves.toMatchObject({ kind: "result", outcome: "cancelled" });
    vi.stubGlobal("navigator", {});
    await expect(bridge.requestShelfChange()).resolves.toMatchObject({ kind: "result" });
    expect(electron.invoke).toHaveBeenCalledTimes(2);
  });

  it("sanitizes and truncates names and paths exactly like the shared sanitizer", async () => {
    const bridge = await loadBridge();
    const status = {
      state: "configured",
      displayName: "名\u202E前\n偽: " + "長".repeat(500_000),
      registryValue: "/r\u2028" + "a".repeat(5000) + "/tail",
      activeRoot: "/x\u0000y",
    };
    electron.invoke.mockResolvedValueOnce({ kind: "status", status });
    const result = await bridge.getShelfStatus() as { status: Record<string, string> };
    const expected = normalizePrivateShelfStatus(status);
    expect(result.status).toEqual(expected);
    expect(Array.from(result.status.displayName ?? "")).toHaveLength(80);
    expect(result.status.registryValue?.endsWith("/tail")).toBe(true);
    // Not dropped when over-long, and the new outcome is accepted.
    electron.invoke.mockResolvedValueOnce({ kind: "result", changed: false, outcome: "changed-during-confirm", status: { state: "unconfigured" } });
    await expect(bridge.requestShelfChange()).resolves.toMatchObject({ outcome: "changed-during-confirm" });
  });

  it("still reports only valid approvals", async () => {
    const bridge = await loadBridge();
    bridge.captureApproved("not-a-uuid");
    expect(electron.send).not.toHaveBeenCalled();
    bridge.captureApproved("123e4567-e89b-42d3-a456-426614174000");
    expect(electron.send).toHaveBeenCalledWith("maginalia:reviewer-capture-approved", "123e4567-e89b-42d3-a456-426614174000");
  });
});
