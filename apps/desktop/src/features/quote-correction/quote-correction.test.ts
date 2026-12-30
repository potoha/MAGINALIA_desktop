import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { ShelfCaptureTargetError } from "../shelf-capture/main/shelf-capture-main";
import { createQuoteCorrectionHandlers } from "./main/quote-correction-main";
import { QUOTE_CORRECTION_COMMANDS, QUOTE_CORRECTION_MENU } from "./manifest";
import { isQuoteId, parseCorrectionRequest, validateCorrection } from "./shared/correction";

const ANN = "ann:01ARZ3NDEKTSV4RRFFQ69G5FAV";
const REVISION = "a".repeat(64);
const sender = {};

describe("validation (#174)", () => {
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

describe("main handlers", () => {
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

  it("reaches the correction from the manuscript and from the Shelf", () => {
    expect(QUOTE_CORRECTION_COMMANDS.map((command) => [command.id, command.when])).toEqual([
      ["maginalia.quote.correctAtCursor", "editor.hasQuoteRef"],
      ["maginalia.shelf.correctSelected", "shelf.resultSelected"]
    ]);
    expect(QUOTE_CORRECTION_MENU[0]).toMatchObject({ location: "editor.quote-ref", command: "maginalia.quote.correctAtCursor" });
  });
});
