/** 0.2.17: editor and dialog capabilities handled by ModController. */
import { describe, expect, it, vi } from "vitest";
import { ModController, type ModUiPort } from "./mod-controller";
import type { WritingController } from "./controller";

function editorStub(text: string, selection: { start: number; end: number }) {
  const edits: unknown[] = [];
  const writing = {
    getDocumentState: () => ({ documentId: "doc-a", displayName: "a.md", currentText: text, revision: 3 }),
    getSelection: () => selection,
    captureInsertionTarget: () => ({ documentId: "doc-a", revision: 3, range: selection }),
    applyCommandEdit: (target: unknown, nextSelection: unknown) => { edits.push({ target, nextSelection }); return { kind: "applied", revision: 4, range: selection }; }
  } as unknown as WritingController;
  return { writing, edits };
}

function controllerWith(writing: WritingController, ui?: ModUiPort) {
  const api = {
    loadMods: vi.fn(async () => ({ mods: [], contributions: [] })),
    reloadMods: vi.fn(async () => ({ mods: [], contributions: [] })),
    openModsFolder: vi.fn(async () => ({ kind: "opened" as const })),
    invokeModCommand: vi.fn(async () => ({ kind: "result" as const, value: null }))
  };
  return new ModController({ api, writing, view: { setModState: () => undefined }, ...(ui === undefined ? {} : { ui }) });
}

const ask = (controller: ModController, kind: string, value: unknown) => controller.handleCapability({ modId: "dev.example.poetry", kind: kind as never, requestId: "r", value });

// MOD-06, MOD-08: editor and dialog capabilities.
describe("ModController 0.2.17 capabilities", () => {
  it("reads the selection and the document, and replaces the selection as one command edit", async () => {
    const { writing, edits } = editorStub("春すぎて\n夏来にけらし", { start: 0, end: 11 });
    const controller = controllerWith(writing);
    await expect(ask(controller, "get-selection", null)).resolves.toEqual({ kind: "ok", value: { documentId: "doc-a", start: 0, end: 11, text: "春すぎて\n夏来にけらし" } });
    await expect(ask(controller, "get-document-text", null)).resolves.toEqual({ kind: "ok", value: { documentId: "doc-a", text: "春すぎて\n夏来にけらし" } });
    await expect(ask(controller, "replace-selection", { text: "春すぎて / 夏来にけらし" })).resolves.toEqual({ kind: "ok", value: { kind: "applied" } });
    expect(edits).toEqual([{ target: { documentId: "doc-a", revision: 3, range: { start: 0, end: 11 }, replacement: "春すぎて / 夏来にけらし" }, nextSelection: { start: 0, end: 13 } }]);
    await expect(ask(controller, "replace-selection", { text: 1 })).resolves.toMatchObject({ kind: "error" });
  });

  it("forwards validated dialog questions and returns only a listed answer", async () => {
    const ui: ModUiPort = { pick: vi.fn(async () => "b"), input: vi.fn(async () => "入力"), notify: vi.fn() };
    const controller = controllerWith(editorStub("", { start: 0, end: 0 }).writing, ui);
    await expect(ask(controller, "ui-pick", { title: "出典", items: [{ id: "a", label: "A" }, { id: "b", label: "B" }] })).resolves.toEqual({ kind: "ok", value: "b" });
    await expect(ask(controller, "ui-pick", { title: "出典", items: [{ id: "a", label: "A" }] })).resolves.toEqual({ kind: "ok", value: null });
    await expect(ask(controller, "ui-input", { title: "孫引き元", value: "x" })).resolves.toEqual({ kind: "ok", value: "入力" });
    await expect(ask(controller, "ui-notify", { message: "完了" })).resolves.toEqual({ kind: "ok", value: null });
    expect(ui.notify).toHaveBeenCalledWith("dev.example.poetry", "完了");
    await expect(ask(controller, "ui-pick", { title: "", items: [] })).resolves.toMatchObject({ kind: "error" });
    await expect(ask(controllerWith(editorStub("", { start: 0, end: 0 }).writing), "ui-notify", { message: "x" })).resolves.toMatchObject({ kind: "error" });
  });
});
