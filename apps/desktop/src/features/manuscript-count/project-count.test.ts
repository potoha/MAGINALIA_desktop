import { serializeQuoteRef } from "@maginalia/writing-core";
import { describe, expect, it, vi } from "vitest";
import type { ReviewerResolutionResult } from "../../reviewer-resolution";
import { createProjectCounter, registerManuscriptCountMain } from "./main/project-count";
import { COUNT_PROJECT_MANUSCRIPTS_CHANNEL } from "./shared/ipc-contract";

const QUOTE_REF = { quoteId: "01890f47-3c4b-7cc2-98c4-dc0c0c073990", mode: "normal", display: "inline" } as const;
const MARKER = serializeQuoteRef(QUOTE_REF);
const PROJECT = "01890f47-3c4b-7cc2-98c4-dc0c0c073991";
const owner = {};

function answer(quote: string): (owner: object, text: string) => Promise<ReviewerResolutionResult> {
  return async (_owner, text) => ({
    kind: "resolved", sources: [], unresolved: [],
    resolved: text.includes(MARKER) ? [{ occurrence: { marker: MARKER }, quoteRef: QUOTE_REF, quotation: { quote } }] : []
  }) as never;
}
function disk(texts: Record<string, { text: string; mtimeMs: number }>) {
  return {
    stat: vi.fn(async (path: string) => ({ mtimeMs: texts[path]!.mtimeMs, size: texts[path]!.text.length })),
    readFile: vi.fn(async (path: string) => texts[path]!.text)
  };
}
const list = (texts: object) => async () => Object.keys(texts).map((path) => ({ manuscriptId: `id-${path}`, displayName: path, canonicalPath: path }));

// MSC-03: the total is counted in main.
describe("counting a Project", () => {
  const texts = {
    "a.md": { text: `---\ntitle: a\ntype: body\n---\n本文です${MARKER}`, mtimeMs: 1 },
    "memo.md": { text: "---\ntitle: m\ntype: memo\n---\nメモ", mtimeMs: 1 },
    "parent.md": { text: "親\n\n<!-- maginalia:synced-block v1 a.md -->", mtimeMs: 1 }
  };

  it("names each file's type, adds the quotation shown, and does not expand synced blocks", async () => {
    const count = createProjectCounter({ listMarkdown: list(texts), resolve: answer("引用文"), files: disk(texts) });
    const result = await count(owner, PROJECT);
    expect(result).toMatchObject({ kind: "counted", partial: false, files: [
      { fileId: "id-a.md", documentType: "body", body: 4, quotes: 5, unresolvedQuotes: 0 },
      { fileId: "id-memo.md", documentType: "memo", body: 2 },
      { fileId: "id-parent.md", documentType: "other", body: 1 }
    ] });
  });
  it("reads only what changed, and follows the Shelf without reading again", async () => {
    const own = structuredClone(texts);
    const files = disk(own);
    let quote = "引用文";
    const count = createProjectCounter({ listMarkdown: list(own), resolve: (o, text) => answer(quote)(o, text), files });
    await count(owner, PROJECT);
    expect(files.readFile).toHaveBeenCalledTimes(3);
    quote = "長い引用文";
    expect(await count(owner, PROJECT)).toMatchObject({ files: [{ quotes: 7 }, {}, {}] });
    expect(files.readFile).toHaveBeenCalledTimes(3);
    own["memo.md"] = { text: "メモが増えた", mtimeMs: 2 };
    await count(owner, PROJECT);
    expect(files.readFile).toHaveBeenCalledTimes(4);
  });
  it("still counts the text when quotations cannot be looked up", async () => {
    const count = createProjectCounter({ listMarkdown: list(texts), resolve: async () => { throw new Error("no shelf"); }, files: disk(texts) });
    expect(await count(owner, PROJECT)).toMatchObject({ kind: "counted", partial: true, files: [{ body: 4, quotes: 0, unresolvedQuotes: 1 }, {}, {}] });
  });
  it("refuses other senders and malformed requests", async () => {
    const handlers = new Map<string, (event: { sender: object }, ...args: unknown[]) => unknown>();
    const listMarkdown = vi.fn(list(texts));
    registerManuscriptCountMain({ ipcMain: { handle: (channel, handler) => { handlers.set(channel, handler); } }, isTrustedSender: (sender) => sender === owner, listMarkdown, resolve: answer(""), files: disk(texts) });
    const ask = handlers.get(COUNT_PROJECT_MANUSCRIPTS_CHANNEL)!;
    expect(await ask({ sender: {} }, { projectId: PROJECT })).toMatchObject({ kind: "error" });
    expect(await ask({ sender: owner }, { projectId: "../x" })).toMatchObject({ kind: "error" });
    expect(await ask({ sender: owner }, { projectId: PROJECT, path: "/" })).toMatchObject({ kind: "error" });
    expect(listMarkdown).not.toHaveBeenCalled();
    expect(await ask({ sender: owner }, { projectId: PROJECT })).toMatchObject({ kind: "counted" });
  });
});
