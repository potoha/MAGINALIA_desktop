import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { serializeQuoteRef } from "@maginalia/writing-core";
import { CommandRegistry } from "../../renderer/command-registry";
import { ContextMenuRegistry } from "../../renderer/context-menu-registry";
import { FakeDialogDocument } from "../../renderer/fake-dialog-dom";
import { ShelfCaptureTargetError } from "../shelf-capture/main/shelf-capture-main";
import { createQuoteCorrectionHandlers } from "./main/quote-correction-main";
import { registerQuoteCorrection } from "./renderer/register";
import type { QuoteCorrectionReadResult, QuoteCorrectionWriteResult } from "./shared/ipc-contract";
import { QUOTE_CORRECTION_COMMANDS, QUOTE_CORRECTION_MENU } from "./manifest";
import { isQuoteId, parseCorrectionRequest, validateCorrection } from "./shared/correction";

const ANN = "ann:01ARZ3NDEKTSV4RRFFQ69G5FAV";
const REVISION = "a".repeat(64);
const sender = {};

describe("validation (#174, SHC-07)", () => {
  it("accepts full-width page digits and an empty page, and refuses an empty quotation or a non-numeric page", () => {
    expect(validateCorrection({ quote: "引用\r\n二行", page: "１２", memo: "" })).toEqual({ kind: "valid", text: { quote: "引用\n二行", page: 12, memo: "" } });
    expect(validateCorrection({ quote: "引用", page: " ", memo: "m" })).toEqual({ kind: "valid", text: { quote: "引用", memo: "m" } });
    expect(validateCorrection({ quote: " \n", page: "", memo: "" })).toMatchObject({ kind: "invalid", field: "quote" });
    for (const page of ["0", "12a", "-1", "1.5"]) expect(validateCorrection({ quote: "引用", page, memo: "" })).toMatchObject({ kind: "invalid", field: "page" });
  });

  it("main re-validates the payload and refuses unknown fields, paths and bad IDs", () => {
    const request = { annotationId: ANN, revision: REVISION, text: { quote: "引用", memo: "" } };
    expect(parseCorrectionRequest(request)).toEqual(request);
    expect(parseCorrectionRequest({ ...request, path: "C:/x" })).toBeNull();
    expect(parseCorrectionRequest({ ...request, text: { ...request.text, page: 0 } })).toBeNull();
    expect(parseCorrectionRequest({ ...request, annotationId: "../x" })).toBeNull();
    expect(isQuoteId("123e4567-e89b-42d3-a456-426614174000")).toBe(true);
  });
});

describe("main handlers (SHC-07)", () => {
  const target = { shelfRoot: "/shelf", expectedShelfId: "id", coordinationRoot: "/c" };
  const request = { annotationId: ANN, revision: REVISION, text: { quote: "引用", memo: "" } };
  function handlers(overrides: Partial<Parameters<typeof createQuoteCorrectionHandlers>[0]> = {}) {
    return createQuoteCorrectionHandlers({
      resolveShelfRoot: async () => target.shelfRoot,
      resolveTarget: async () => target,
      readQuote: async () => ({ kind: "not-found" }),
      correctQuote: async () => "corrected",
      isTrustedSender: (value) => value === sender,
      ...overrides
    });
  }

  it("refuses an untrusted sender before touching the Shelf", async () => {
    const correctQuote = vi.fn(async () => "corrected" as const);
    expect(await handlers({ correctQuote }).write({ sender: {} }, request)).toMatchObject({ kind: "error", code: "untrusted-sender" });
    expect(await handlers().read({ sender: {} }, ANN)).toMatchObject({ kind: "error", code: "untrusted-sender" });
    expect(correctQuote).not.toHaveBeenCalled();
  });

  it("maps every state, and never reports a failed write as corrected", async () => {
    expect(await handlers().read({ sender }, ANN)).toMatchObject({ kind: "error", code: "not-found" });
    expect(await handlers({ readQuote: async () => ({ kind: "ambiguous" }) }).read({ sender }, ANN)).toMatchObject({ code: "not-correctable" });
    expect(await handlers().write({ sender }, request)).toEqual({ kind: "corrected" });
    expect(await handlers({ correctQuote: async () => "changed-elsewhere" }).write({ sender }, request)).toMatchObject({ code: "changed-elsewhere" });
    const failing = (code: string) => handlers({ correctQuote: async () => { throw Object.assign(new Error("x"), { code }); } }).write({ sender }, request);
    expect(await failing("shelf-write-busy")).toMatchObject({ code: "shelf-busy" });
    expect(await failing("native-mutex-unavailable")).toMatchObject({ code: "shelf-unavailable" });
    expect(await failing("anything")).toMatchObject({ code: "write-failed" });
    expect(await handlers({ resolveTarget: async () => { throw new ShelfCaptureTargetError("shelf-unconfigured", "x"); } }).write({ sender }, request)).toMatchObject({ code: "shelf-unconfigured" });
  });
});

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? files(full) : [full];
  }).filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts"));
}

function correction(options: { found?: QuoteCorrectionReadResult; result?: QuoteCorrectionWriteResult; text?: string; selected?: string | null } = {}) {
  const doc = new FakeDialogDocument();
  const registry = new CommandRegistry();
  const menus = new ContextMenuRegistry();
  const text = options.text ?? serializeQuoteRef({ quoteId: ANN, mode: "normal" });
  const read = vi.fn(async (_id: string): Promise<QuoteCorrectionReadResult> => options.found ?? { kind: "shelf", annotationId: ANN, revision: REVISION, text: { quote: "誤り", page: 3, memo: "覚え書き" } });
  const write = vi.fn(async (): Promise<QuoteCorrectionWriteResult> => options.result ?? { kind: "corrected" });
  const openReviewer = vi.fn(async () => undefined);
  const refreshShelf = vi.fn();
  // The writing port has no way to edit: the manuscript cannot be changed from here.
  const writing = { getDocumentState: () => ({ currentText: text }), getSelection: () => ({ start: 0, end: 0 }), focus: vi.fn() };
  registerQuoteCorrection({ document: doc as never, commandRegistry: registry, contextMenuRegistry: menus, writing, selectedShelfQuote: () => options.selected ?? null, api: () => ({ read, write }), openReviewer, refreshShelf });
  const context = { "editor.hasQuoteRef": true, "shelf.resultSelected": true } as never;
  const run = async (id: "quote.correctAtCursor" | "shelf.correctSelected"): Promise<void> => {
    const executed = await registry.execute(`maginalia.${id}`, context);
    if (executed.kind === "failed") throw executed.error;
  };
  /** Let the dialog open (the record is read first). */
  const opened = () => vi.waitFor(() => { expect(doc.dialog()).toBeDefined(); });
  return { doc, registry, menus, context, read, write, openReviewer, refreshShelf, writing, run, opened, notice: () => doc.byClass("shelf-capture-notice") };
}

describe("commands and dialog (SHC-07)", () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it("reaches the quotation at the cursor and the one selected in the Shelf, from the palette and the right-click (REV-59)", async () => {
    const h = correction({ found: { kind: "reviewer", reviewerAnnotationId: "r-1" }, selected: "ann:selected" });
    expect(h.registry.search("誤り", h.context).map(({ descriptor }) => descriptor.id).sort()).toEqual(["maginalia.quote.correctAtCursor", "maginalia.shelf.correctSelected"]);
    expect(h.menus.list("editor.quote-ref", h.registry, h.context)).toHaveLength(1);
    await h.run("quote.correctAtCursor");
    await h.run("shelf.correctSelected");
    expect(h.read.mock.calls).toEqual([[ANN], ["ann:selected"]]);
    // A quotation from the Reviewer goes to the Reviewer; nothing is written and no dialog opens.
    expect(h.openReviewer).toHaveBeenCalledWith("r-1");
    expect(h.doc.dialog()).toBeUndefined();
    expect(h.write).not.toHaveBeenCalled();
    await expect(correction({ text: "引用の無い本文" }).run("quote.correctAtCursor")).rejects.toThrow("引用がありません");
    await expect(correction().run("shelf.correctSelected")).rejects.toThrow("本棚で引用を選んで");
  });

  it("shows quote, page and memo, refuses bad input in the dialog, writes and refreshes the Shelf", async () => {
    const h = correction();
    const done = h.run("quote.correctAtCursor");
    await h.opened();
    expect(["quote", "page", "memo"].map((name) => h.doc.byId(`quote-correction-${name}`).value)).toEqual(["誤り", "3", "覚え書き"]);
    h.doc.byId("quote-correction-quote").value = " ";
    h.doc.byText("直す").click();
    expect(h.doc.byClass("shelf-capture-error")!.textContent).toContain("空にはできません");
    h.doc.byId("quote-correction-quote").value = "正しい";
    h.doc.byId("quote-correction-page").value = "0";
    h.doc.byText("直す").click();
    expect(h.doc.byClass("shelf-capture-error")!.textContent).toContain("1 以上");
    h.doc.byId("quote-correction-page").value = "";
    h.doc.byText("直す").click();
    await done;
    expect(h.write).toHaveBeenCalledWith({ annotationId: ANN, revision: REVISION, text: { quote: "正しい", memo: "覚え書き" } });
    expect(h.notice()!.textContent).toBe("引用を直しました。");
    expect(h.refreshShelf).toHaveBeenCalledTimes(1);
  });

  it("writes nothing on cancel, and tells when the record changed meanwhile without refreshing", async () => {
    const cancelled = correction();
    const cancel = cancelled.run("quote.correctAtCursor");
    await cancelled.opened();
    cancelled.doc.dialog()!.fire("cancel");
    await cancel;
    expect(cancelled.write).not.toHaveBeenCalled();
    const stale = correction({ result: { kind: "error", code: "changed-elsewhere", message: "開いている間に本棚の引用が変わりました。" } });
    const done = stale.run("quote.correctAtCursor");
    await stale.opened();
    stale.doc.byText("直す").click();
    await done;
    expect(stale.notice()).toMatchObject({ textContent: "開いている間に本棚の引用が変わりました。", dataset: { state: "error" } });
    expect(stale.refreshShelf).not.toHaveBeenCalled();
  });
});

describe("module boundary", () => {
  it("no Electron imports, renderer and shared have no Node, one registration each", () => {
    for (const file of files(__dirname)) {
      const text = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//gu, "");
      expect(text, file).not.toMatch(/from "electron"/u);
      if (!file.includes(`${path.sep}main${path.sep}`)) expect(text, file).not.toMatch(/from "node:|from "\.\.\/main/u);
    }
    const srcRoot = path.resolve(__dirname, "../..");
    expect(readFileSync(path.join(srcRoot, "renderer/main.ts"), "utf8").match(/registerQuoteCorrection\(/gu)).toHaveLength(1);
    expect(readFileSync(path.join(srcRoot, "main.ts"), "utf8").match(/registerQuoteCorrectionMain\(/gu)).toHaveLength(1);
  });

  it("reaches the correction from the manuscript and from the Shelf (SHC-07)", () => {
    expect(QUOTE_CORRECTION_COMMANDS.map((command) => [command.id, command.when])).toEqual([
      ["maginalia.quote.correctAtCursor", "editor.hasQuoteRef"],
      ["maginalia.shelf.correctSelected", "shelf.resultSelected"]
    ]);
    expect(QUOTE_CORRECTION_MENU[0]).toMatchObject({ location: "editor.quote-ref", command: "maginalia.quote.correctAtCursor" });
  });
});
