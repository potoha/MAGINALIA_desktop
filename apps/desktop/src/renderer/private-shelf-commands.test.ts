// 仕様: REV-37
import { describe, expect, it, vi } from "vitest";
import { APPLICATION_MENU_MANIFEST } from "../application-menu-contract";
import type { PrivateShelfChangeIpcResult } from "../private-shelf-status";
import { CommandRegistry } from "./command-registry";
import { CHANGE_PRIVATE_SHELF_COMMAND_ID, registerPrivateShelfCommands } from "./private-shelf-commands";

const STATUS = { state: "configured" } as const;

describe("maginalia.shelf.changePrivateShelf", () => {
  it("is a namespaced, public Command Registry entry that the Palette can list", () => {
    const registry = new CommandRegistry();
    registerPrivateShelfCommands(registry, { changePrivateShelf: undefined, report: vi.fn(), clearReport: vi.fn() });
    expect(CHANGE_PRIVATE_SHELF_COMMAND_ID).toBe("maginalia.shelf.changePrivateShelf");
    const listed = registry.list({}).find((command) => command.id === CHANGE_PRIVATE_SHELF_COMMAND_ID);
    expect(listed).toMatchObject({ category: "Shelf", title: "Shelf の登録先を変更…" });
  });

  it("dispatches the preload method once, without arguments, and reports a change", async () => {
    const registry = new CommandRegistry();
    const report = vi.fn();
    const change = vi.fn(async (): Promise<PrivateShelfChangeIpcResult> => ({ kind: "result", changed: true, outcome: "changed", status: STATUS }));
    registerPrivateShelfCommands(registry, { changePrivateShelf: change, report, clearReport: vi.fn() });
    await expect(registry.execute(CHANGE_PRIVATE_SHELF_COMMAND_ID, {})).resolves.toEqual({ kind: "executed" });
    expect(change).toHaveBeenCalledWith();
    expect(report).toHaveBeenCalledWith({ kind: "success", message: "Shelf の登録先を変更しました。" });
  });

  it("stays quiet when the user cancels or declines, and reports errors and busy", async () => {
    const registry = new CommandRegistry();
    const report = vi.fn();
    let result: PrivateShelfChangeIpcResult = { kind: "result", changed: false, outcome: "cancelled", status: STATUS };
    registerPrivateShelfCommands(registry, { changePrivateShelf: async () => result, report, clearReport: vi.fn() });
    for (const outcome of ["cancelled", "declined", "unchanged", "invalid-folder"] as const) {
      result = { kind: "result", changed: false, outcome, status: STATUS };
      await registry.execute(CHANGE_PRIVATE_SHELF_COMMAND_ID, {});
    }
    expect(report).not.toHaveBeenCalled();
    result = { kind: "result", changed: false, outcome: "busy", status: STATUS };
    await registry.execute(CHANGE_PRIVATE_SHELF_COMMAND_ID, {});
    result = { kind: "error", code: "forbidden" };
    await registry.execute(CHANGE_PRIVATE_SHELF_COMMAND_ID, {});
    expect(report.mock.calls.map(([feedback]) => feedback.kind)).toEqual(["error", "error"]);
  });

  it("fails visibly (not silently) when the preload method is unavailable", async () => {
    const registry = new CommandRegistry();
    registerPrivateShelfCommands(registry, { changePrivateShelf: undefined, report: vi.fn(), clearReport: vi.fn() });
    await expect(registry.execute(CHANGE_PRIVATE_SHELF_COMMAND_ID, {})).resolves.toMatchObject({ kind: "failed" });
  });
});

describe("Private Shelf change feedback and menu", () => {
  it("clears the previous notice before reporting, in fixed Japanese", async () => {
    const registry = new CommandRegistry();
    const calls: string[] = [];
    let result: PrivateShelfChangeIpcResult = { kind: "result", changed: true, outcome: "changed", status: STATUS };
    registerPrivateShelfCommands(registry, {
      changePrivateShelf: async () => result,
      report: (feedback) => calls.push(feedback.message),
      clearReport: () => calls.push("clear"),
    });
    await registry.execute(CHANGE_PRIVATE_SHELF_COMMAND_ID, {});
    await registry.execute(CHANGE_PRIVATE_SHELF_COMMAND_ID, {});
    result = { kind: "result", changed: false, outcome: "failed", status: STATUS };
    await registry.execute(CHANGE_PRIVATE_SHELF_COMMAND_ID, {});
    expect(calls).toEqual([
      "clear", "Shelf の登録先を変更しました。",
      "clear", "Shelf の登録先を変更しました。",
      "clear", "Shelf の登録先を変更できませんでした。",
    ]);
  });

  it("adds no application menu item", () => {
    expect(JSON.stringify(APPLICATION_MENU_MANIFEST)).not.toContain(CHANGE_PRIVATE_SHELF_COMMAND_ID);
  });
});
