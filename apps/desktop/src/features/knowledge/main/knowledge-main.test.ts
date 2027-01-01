import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { KNOWLEDGE_GET_CHANNEL,
  KNOWLEDGE_OCR_CHANNEL, KNOWLEDGE_IMPORT_CHANNEL, KNOWLEDGE_LIST_CHANNEL, KNOWLEDGE_SEARCH_CHANNEL } from "../shared/ipc-contract";
import { createKnowledgeHandlers, electronKnowledgePicker, registerKnowledgeMain, type KnowledgeMainOptions } from "./knowledge-main";

const temporary: string[] = [];
afterEach(async () => {
  for (const directory of temporary.splice(0)) await rm(directory, { recursive: true, force: true });
});

const trustedSender = { id: "main-window" };
const event = { sender: trustedSender };

async function setup(overrides: Partial<KnowledgeMainOptions> = {}) {
  const base = await mkdtemp(path.join(os.tmpdir(), "maginalia-knowledge-main-"));
  temporary.push(base);
  const file = path.join(base, "note.md");
  await writeFile(file, "# 題\n\n検索できる本文。\n");
  const handlers = createKnowledgeHandlers({
    resolveProjectRoot: async (_owner, projectId) => projectId === "p1" ? { kind: "resolved", canonicalRoot: base } : { kind: "missing" },
    isTrustedSender: (sender) => sender === trustedSender,
    pickFiles: async () => ({ canceled: false, filePaths: [file] }),
    ...overrides
  });
  return { handlers, base, file };
}

// KNW-06, KNW-08, OCR-06
describe("knowledge IPC handlers (KNW-08)", () => {
  it("imports through the main-side picker and serves list, search and get", async () => {
    const { handlers } = await setup();
    const imported = await handlers.importFiles(event, { projectId: "p1" });
    expect(imported.kind).toBe("done");
    const id = imported.kind === "done" && imported.outcomes[0]!.kind === "imported" ? imported.outcomes[0]!.id : "";
    const listed = await handlers.list(event, { projectId: "p1" });
    expect(listed.kind === "ok" && listed.documents.map((document) => document.id)).toEqual([id]);
    const found = await handlers.search(event, { projectId: "p1", query: "検索" });
    expect(found).toMatchObject({ kind: "ok", total: 1 });
    const got = await handlers.get(event, { projectId: "p1", documentId: id });
    expect(got.kind === "ok" && got.document.title).toBe("題");
    expect(await handlers.get(event, { projectId: "p1", documentId: "doc-0000000000000000" })).toEqual({ kind: "missing" });
  });

  it("fails closed for untrusted senders and when no trust check is configured", async () => {
    const { handlers } = await setup();
    expect((await handlers.list({ sender: {} }, { projectId: "p1" })).kind).toBe("error");
    const open = createKnowledgeHandlers({ resolveProjectRoot: async () => ({ kind: "resolved", canonicalRoot: "/" }) });
    expect((await open.importFiles(event, { projectId: "p1" })).kind).toBe("error");
    const throwing = createKnowledgeHandlers({ resolveProjectRoot: async () => ({ kind: "resolved", canonicalRoot: "/" }), isTrustedSender: () => { throw new Error("x"); } });
    expect((await throwing.list(event, { projectId: "p1" })).kind).toBe("error");
  });

  it("refuses malformed requests and reports a missing project", async () => {
    const { handlers } = await setup();
    expect((await handlers.list(event, null)).kind).toBe("error");
    expect((await handlers.list(event, { projectId: 3 })).kind).toBe("error");
    expect((await handlers.search(event, { projectId: "p1", query: "x".repeat(201) })).kind).toBe("error");
    expect((await handlers.get(event, { projectId: "p1" })).kind).toBe("error");
    expect(await handlers.list(event, { projectId: "other" })).toEqual({ kind: "no-project" });
    expect(await handlers.importFiles(event, { projectId: "other" })).toEqual({ kind: "no-project" });
  });

  it("reports cancel and caps the number of files", async () => {
    const cancelled = await setup({ pickFiles: async () => ({ canceled: true, filePaths: [] }) });
    expect(await cancelled.handlers.importFiles(event, { projectId: "p1" })).toEqual({ kind: "cancelled" });
    const many = await setup({ pickFiles: async () => ({ canceled: false, filePaths: Array.from({ length: 51 }, (_, i) => `/x/${i}.md`) }) });
    expect((await many.handlers.importFiles(event, { projectId: "p1" })).kind).toBe("error");
  });

  it("the Electron picker opens on the sender's window with the supported extensions", async () => {
    const calls: unknown[][] = [];
    const window = { name: "owner" };
    const picker = electronKnowledgePicker({
      dialog: { showOpenDialog: async (...args: unknown[]) => { calls.push(args); return { canceled: true, filePaths: [] }; } },
      BrowserWindow: { fromWebContents: () => window }
    });
    await picker(event);
    expect(calls[0]![0]).toBe(window);
    expect(JSON.stringify(calls[0]![1])).toContain("docx");
  });

  it("registers exactly the five channels (0.2.11 adds OCR)", () => {
    const handled: string[] = [];
    registerKnowledgeMain({
      ipcMain: { handle: (channel) => { handled.push(channel); }, removeHandler: () => undefined },
      resolveProjectRoot: async () => ({ kind: "missing" })
    });
    expect(handled.sort()).toEqual([KNOWLEDGE_GET_CHANNEL, KNOWLEDGE_IMPORT_CHANNEL, KNOWLEDGE_LIST_CHANNEL, KNOWLEDGE_SEARCH_CHANNEL, KNOWLEDGE_OCR_CHANNEL].sort());
  });
});
