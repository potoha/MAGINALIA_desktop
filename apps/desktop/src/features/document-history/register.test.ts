import { afterEach, describe, expect, it, vi } from "vitest";
import { CommandRegistry } from "../../renderer/command-registry";
import type { DocumentHistoryPreloadApi } from "./shared/preload-api";
import { DOCUMENT_HISTORY_COMMAND_ID } from "./manifest";
import { registerDocumentHistory } from "./renderer/register";

const dialogs = vi.hoisted(() => ({ choice: null as { text: string; label: string } | null }));
vi.mock("./renderer/history-dialog", () => ({ openHistoryDialog: async () => dialogs.choice }));

function setup(options: { saves?: boolean[]; kept?: Awaited<ReturnType<DocumentHistoryPreloadApi["keepCurrent"]>> } = {}) {
  const order: string[] = [];
  const saves = options.saves ?? [];
  let text = "今";
  const notices: string[] = [];
  const registry = new CommandRegistry();
  registerDocumentHistory({
    document: {} as Document,
    commandRegistry: registry,
    writing: {
      getDocumentState: () => ({ documentId: "d", displayName: "本稿.md", currentText: text }),
      replaceText: (next) => { order.push("replace"); text = next; return true; }
    },
    api: () => ({
      list: async () => { order.push("list"); return { kind: "listed", entries: [], failing: false }; },
      read: async () => ({ kind: "read", text: "前" }),
      keepCurrent: async () => { order.push("keep"); return options.kept ?? { kind: "kept" }; },
      keepBranch: async () => undefined,
      readUndo: async () => null,
      writeUndo: async () => undefined,
      readTree: async () => null,
      writeTree: async () => undefined
    }),
    save: async () => { order.push("save"); return saves.shift() ?? true; },
    reportStatus: ({ level }) => notices.push(level)
  });
  return { order, notices, text: () => text, run: () => registry.execute(DOCUMENT_HISTORY_COMMAND_ID, { "editor.hasDocument": true }) };
}

describe("going back to an earlier state", () => {
  afterEach(() => { dialogs.choice = null; });
  it("DHI-04: saves and keeps the current text before one edit replaces it, then saves", async () => {
    dialogs.choice = { text: "前", label: "12:00" };
    const target = setup();
    await target.run();
    expect(target.order).toEqual(["save", "list", "save", "keep", "replace", "save"]);
    expect(target.text()).toBe("前");
    expect(target.notices).toEqual(["info"]);
  });
  it("DHI-04: changes nothing when closed, when the text cannot be saved, or when it cannot be kept", async () => {
    const closed = setup();
    await closed.run();
    dialogs.choice = { text: "前", label: "12:00" };
    const unsaved = setup({ saves: [true, false] });
    await unsaved.run();
    const unkept = setup({ kept: { kind: "error", message: "残せない" } });
    await unkept.run();
    for (const target of [closed, unsaved, unkept]) expect(target.text()).toBe("今");
    expect([closed.notices, unsaved.notices, unkept.notices]).toEqual([[], ["error"], ["error"]]);
  });
});
