import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { isValidSaveWebQuoteRequest } from "../../collector-native-host-core";
import { CommandRegistry } from "../../renderer/command-registry";
import { ContextMenuRegistry } from "../../renderer/context-menu-registry";
import { FakeDialogDocument, FakeDialogInput, FakeDialogTextarea } from "../../renderer/fake-dialog-dom";
import { commitShelfQuote } from "../../shelf-write-coordination";
import { matchShelfBookWithoutLocator } from "../../shelf-write-core";
import { registerShelfCapture } from "./renderer/register";
import type { ShelfCaptureRequest, ShelfCaptureResult } from "./shared/ipc-contract";
import { SHELF_CAPTURE_COMMANDS, SHELF_CAPTURE_MENU } from "./manifest";
import { captureGetDate, parseCaptureRequest, splitAuthors, validateCapture } from "./shared/capture";
import { captureRequestId, createShelfCaptureHandler, ShelfCaptureTargetError, type ShelfCaptureWriteRequest } from "./main/shelf-capture-main";

const FORM = { url: "https://example.test/article", title: "記事の題", authors: "山田太郎、佐藤花子", comment: "あとで読む" };
const sender = {};
const trusted = (value: object): boolean => value === sender;

describe("validation (0.2.10, #71 A)", () => {
  it("accepts a selection with a web source and normalises line endings", () => {
    const result = validateCapture("一行目\r\n二行目 𠮷", FORM);
    expect(result).toEqual({ kind: "valid", request: { quote: "一行目\n二行目 𠮷", url: FORM.url, title: "記事の題", authors: ["山田太郎", "佐藤花子"], comment: "あとで読む" } });
  });

  it("accepts a source without a URL when it has a title, and refuses a non-http URL", () => {
    expect(validateCapture("  \n ", FORM)).toMatchObject({ kind: "invalid", field: "quote" });
    expect(validateCapture("本文", { ...FORM, url: "" })).toEqual({ kind: "valid", request: { quote: "本文", title: "記事の題", authors: ["山田太郎", "佐藤花子"], comment: "あとで読む" } });
    expect(validateCapture("本文", { ...FORM, url: "", title: " " })).toMatchObject({ kind: "invalid", field: "title" });
    expect(parseCaptureRequest({ quote: "本文", title: "配布資料" })).toEqual({ quote: "本文", title: "配布資料" });
    expect(parseCaptureRequest({ quote: "本文" })).toBeNull();
    expect(validateCapture("本文", { ...FORM, url: "file:///C:/secret.txt" })).toMatchObject({ kind: "invalid", field: "url" });
    expect(validateCapture("本文", { ...FORM, url: "javascript:alert(1)" })).toMatchObject({ kind: "invalid", field: "url" });
  });

  it("keeps optional fields out when empty and splits authors on 、 , and new lines", () => {
    expect(validateCapture("本文", { url: FORM.url, title: " ", authors: "", comment: "" })).toEqual({ kind: "valid", request: { quote: "本文", url: FORM.url } });
    expect(splitAuthors("A, B，C\nD、")).toEqual(["A", "B", "C", "D"]);
  });

  it("main re-validates the payload and refuses unknown fields", () => {
    expect(parseCaptureRequest({ quote: "本文", url: FORM.url })).toEqual({ quote: "本文", url: FORM.url });
    expect(parseCaptureRequest({ quote: "本文", url: FORM.url, path: "C:/x" })).toBeNull();
    expect(parseCaptureRequest({ quote: "", url: FORM.url })).toBeNull();
    expect(parseCaptureRequest(null)).toBeNull();
    expect(parseCaptureRequest({ quote: "本文", url: FORM.url, authors: [1] })).toBeNull();
  });

  it("get.date is local YYYYMMDDHHMM", () => {
    expect(captureGetDate(new Date(2026, 11, 7, 9, 5))).toBe("202612070905");
  });
});

const created: string[] = [];
afterEach(async () => { while (created.length > 0) await rm(created.pop()!, { recursive: true, force: true }); });

async function fixture() {
  const base = await mkdtemp(path.join(os.tmpdir(), "maginalia-shelf-capture-日本語-"));
  created.push(base);
  const shelfId = randomUUID();
  const shelfRoot = path.join(base, "本棚");
  const coordinationRoot = path.join(base, "coordination");
  await mkdir(path.join(shelfRoot, "books"), { recursive: true });
  await mkdir(path.join(shelfRoot, "annotations"), { recursive: true });
  await mkdir(coordinationRoot, { recursive: true });
  await writeFile(path.join(shelfRoot, "shelf.magi"), `version = 1\ntype = shelf\nid = ${shelfId}\n`, "utf8");
  await writeFile(path.join(shelfRoot, "library.json"), `${JSON.stringify({ type: "library", version: "0.1", name: "本棚", booksPath: "books", annotationsPath: "annotations" })}\n`, "utf8");
  return { shelfRoot, expectedShelfId: shelfId, coordinationRoot };
}

async function records(directory: string): Promise<Record<string, unknown>[]> {
  const names = (await readdir(directory)).filter((name) => name.endsWith(".json")).sort();
  return Promise.all(names.map(async (name) => JSON.parse(await readFile(path.join(directory, name), "utf8")) as Record<string, unknown>));
}

describe("main handler with the shared Collector writer (file lease in tests; SHC-03, SHC-04, SHC-06)", () => {
  it("writes exactly one website Book and one Annotation with the selection, and a retry is not a second record", async () => {
    const target = await fixture();
    // In the app this is commitShelfQuoteWithNativeLock (Windows named mutex); the writer is the same function.
    const writeQuote = (request: ShelfCaptureWriteRequest) => commitShelfQuote(request);
    const handler = createShelfCaptureHandler({ resolveTarget: async () => target, writeQuote, isTrustedSender: trusted, now: () => new Date(2026, 11, 7, 9, 5) });
    const payload = { quote: "選んだ一文。\n次の行。", url: FORM.url, title: "記事の題", authors: ["山田太郎"], comment: "あとで読む" };
    const first = await handler({ sender }, payload);
    expect(first).toMatchObject({ kind: "added", bookReused: false });
    const second = await handler({ sender }, payload);
    expect(second).toMatchObject({ kind: "already-added" });
    const annotations = await records(path.join(target.shelfRoot, "annotations"));
    const books = await records(path.join(target.shelfRoot, "books"));
    expect(annotations).toHaveLength(1);
    expect(books).toHaveLength(1);
    expect(annotations[0]).toMatchObject({ type: "annotation", version: "0.4", quote: "選んだ一文。\n次の行。", url: FORM.url, privateMemo: "あとで読む", get: { date: "202612070905" } });
    expect(annotations[0]).not.toHaveProperty("comment");
    expect(books[0]).toMatchObject({ type: "book", version: "0.4", source: { kind: "website" }, url: FORM.url, title: "記事の題", authors: ["山田太郎"] });
  });

  it("writes a source without a URL, reuses its Book only for the same title and authors, and invents no URL (SHC-06)", async () => {
    const target = await fixture();
    const handler = createShelfCaptureHandler({ resolveTarget: async () => target, writeQuote: (request) => commitShelfQuote(request), isTrustedSender: trusted, now: () => new Date(2026, 11, 7, 9, 5) });
    const source = { title: "配布資料", authors: ["山田太郎"] };
    expect(await handler({ sender }, { quote: "一つめ", ...source })).toMatchObject({ kind: "added", bookReused: false });
    expect(await handler({ sender }, { quote: "一つめ", ...source })).toMatchObject({ kind: "already-added" });
    expect(await handler({ sender }, { quote: "二つめ", ...source })).toMatchObject({ kind: "added", bookReused: true });
    expect(await handler({ sender }, { quote: "三つめ", title: "配布資料" })).toMatchObject({ kind: "added", bookReused: false });
    // The same title on the Web is another source.
    expect(await handler({ sender }, { quote: "四つめ", ...source, url: FORM.url })).toMatchObject({ kind: "added", bookReused: false });
    const books = await records(path.join(target.shelfRoot, "books"));
    const annotations = await records(path.join(target.shelfRoot, "annotations"));
    expect([books.length, annotations.length]).toEqual([3, 4]);
    for (const record of [...books, ...annotations].filter((value) => value.url === undefined)) {
      expect(record).toMatchObject({ source: { kind: "bookwithoutisbn" } });
    }
    expect(books.filter((book) => book.url === undefined)).toHaveLength(2);
    expect(annotations.filter((annotation) => annotation.url === undefined)).toHaveLength(3);
  });

  it("SHC-03 reuses the Book of the same URL, stores LF, and refuses unknown fields and paths", async () => {
    const target = await fixture();
    const handler = createShelfCaptureHandler({ resolveTarget: async () => target, writeQuote: (request) => commitShelfQuote(request), isTrustedSender: trusted, now: () => new Date(2026, 11, 7, 9, 5) });
    expect(await handler({ sender }, { quote: "一つめ\r\n次の行", url: FORM.url })).toMatchObject({ kind: "added", bookReused: false });
    expect(await handler({ sender }, { quote: "二つめ", url: FORM.url })).toMatchObject({ kind: "added", bookReused: true });
    expect(await handler({ sender }, { quote: "三つめ", url: FORM.url, shelfRoot: "C:/x" })).toMatchObject({ kind: "error", code: "invalid-request" });
    const annotations = await records(path.join(target.shelfRoot, "annotations"));
    expect(await records(path.join(target.shelfRoot, "books"))).toHaveLength(1);
    expect(annotations.map((annotation) => annotation.quote).sort()).toEqual(["一つめ\n次の行", "二つめ"].sort());
  });

  it("SHC-04 gives its own reason for each failure", async () => {
    const target = await fixture();
    const messageOf = async (resolve: () => Promise<typeof target>, code?: string) => {
      const handler = createShelfCaptureHandler({ resolveTarget: resolve, writeQuote: async () => { throw Object.assign(new Error("x"), { code }); }, isTrustedSender: trusted });
      return (await handler({ sender }, { quote: "本文", url: FORM.url }) as { message: string }).message;
    };
    const messages = [
      await messageOf(async () => { throw new ShelfCaptureTargetError("shelf-unconfigured", "x"); }),
      await messageOf(async () => { throw new ShelfCaptureTargetError("shelf-unavailable", "x"); }),
      await messageOf(async () => target, "shelf-write-busy"),
      await messageOf(async () => target, "EIO")
    ];
    expect(messages).toEqual([
      expect.stringContaining("設定されていません"),
      expect.stringContaining("確かめられない"),
      expect.stringContaining("書き込み中"),
      expect.stringContaining("書き込めませんでした")
    ]);
    for (const message of messages) expect(message).not.toContain("追加しました");
  });

  it("SHC-06 reuses only a Book without ISBN, URL or source file, and the Collector's receiving end demands a URL", () => {
    const candidate = { title: "配布資料", authors: ["山田太郎"] };
    const bare = { type: "book", version: "0.4", id: "book:01ARZ3NDEKTSV4RRFFQ69G5FAV", source: { kind: "bookwithoutisbn" }, get: { date: "202612070905" }, ...candidate };
    const match = (book: object) => matchShelfBookWithoutLocator(candidate, [book as never]).kind;
    expect(match(bare)).toBe("match");
    expect(match({ ...bare, isbn13: "9784000000000" })).toBe("new");
    expect(match({ ...bare, url: FORM.url })).toBe("new");
    expect(match({ ...bare, source: { kind: "bookwithoutisbn", files: [{ sha256: "a".repeat(64) }] } })).toBe("new");
    const collected = { protocol: "p", operation: "o", requestId: randomUUID(), quote: "本文", url: FORM.url, getDate: "202612070905", title: "題" };
    expect(isValidSaveWebQuoteRequest(collected)).toBe(true);
    const { url: _url, ...withoutUrl } = collected;
    expect(isValidSaveWebQuoteRequest(withoutUrl)).toBe(false);
  });

  it("the shared writer still demands a URL from the Collector (D-SHC-02)", async () => {
    const target = await fixture();
    await expect(commitShelfQuote({ ...target, requestId: "req-collector", quote: "本文", title: "題", getDate: "202612070905" }))
      .rejects.toMatchObject({ code: "shelf-write-invalid-request" });
    expect(await records(path.join(target.shelfRoot, "annotations"))).toHaveLength(0);
  });

  it("never reports success when the write fails, and refuses an untrusted sender", async () => {
    const target = await fixture();
    const failing = createShelfCaptureHandler({ resolveTarget: async () => target, writeQuote: async () => { throw Object.assign(new Error("busy"), { code: "shelf-write-busy" }); }, isTrustedSender: trusted });
    expect(await failing({ sender }, { quote: "本文", url: FORM.url })).toMatchObject({ kind: "error", code: "shelf-busy" });
    const noNative = createShelfCaptureHandler({ resolveTarget: async () => target, writeQuote: async () => { throw Object.assign(new Error("x"), { code: "native-mutex-unavailable" }); }, isTrustedSender: trusted });
    expect(await noNative({ sender }, { quote: "本文", url: FORM.url })).toMatchObject({ kind: "error", code: "shelf-unavailable" });
    const unconfigured = createShelfCaptureHandler({ resolveTarget: async () => { throw new ShelfCaptureTargetError("shelf-unconfigured", "x"); }, writeQuote: async () => { throw new Error("must not write"); }, isTrustedSender: trusted });
    expect(await unconfigured({ sender }, { quote: "本文", url: FORM.url })).toMatchObject({ kind: "error", code: "shelf-unconfigured" });
    const wrongShelf = createShelfCaptureHandler({ resolveTarget: async () => target, writeQuote: async (request) => ({ state: "committed", requestId: request.requestId, shelfId: randomUUID(), annotationId: "ann:x", bookReused: false }), isTrustedSender: trusted });
    expect(await wrongShelf({ sender }, { quote: "本文", url: FORM.url })).toMatchObject({ kind: "error", code: "write-failed" });
    const untrusted = createShelfCaptureHandler({ resolveTarget: async () => target, writeQuote: async () => { throw new Error("must not write"); } });
    expect(await untrusted({ sender }, { quote: "本文", url: FORM.url })).toMatchObject({ kind: "error", code: "untrusted-sender" });
    expect(await records(path.join(target.shelfRoot, "annotations"))).toHaveLength(0);
  });

  it("request ids are stable per content and minute, and valid writer ids", () => {
    const id = captureRequestId({ quote: "本文", url: FORM.url }, "202612070905");
    expect(id).toBe(captureRequestId({ quote: "本文", url: FORM.url }, "202612070905"));
    expect(id).not.toBe(captureRequestId({ quote: "本文", url: FORM.url }, "202612070906"));
    expect(id).toMatch(/^desktop-capture-[0-9a-f]{48}$/u);
  });
});

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? files(full) : [full];
  }).filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts"));
}

function capture(options: { text?: string; select?: string; result?: ShelfCaptureResult; fail?: boolean } = {}) {
  vi.stubGlobal("HTMLInputElement", FakeDialogInput);
  vi.stubGlobal("HTMLTextAreaElement", FakeDialogTextarea);
  const doc = new FakeDialogDocument();
  const registry = new CommandRegistry();
  const menus = new ContextMenuRegistry();
  const text = options.text ?? "前の文。選んだ一文。後の文。";
  const selected = options.select ?? "選んだ一文。";
  const writing = { text, getDocumentState: () => ({ currentText: writing.text }), getSelection: () => ({ start: text.indexOf(selected), end: text.indexOf(selected) + selected.length }), focus: vi.fn() };
  const add = vi.fn(async (_request: ShelfCaptureRequest): Promise<ShelfCaptureResult> => {
    if (options.fail) throw new Error("ipc");
    return options.result ?? { kind: "added", annotationId: "ann:x", bookReused: false };
  });
  const refreshShelf = vi.fn();
  registerShelfCapture({ document: doc as never, commandRegistry: registry, contextMenuRegistry: menus, writing, api: () => ({ add }), refreshShelf });
  const context = { "editor.hasDocument": true } as never;
  const run = async (): Promise<void> => {
    const executed = await registry.execute("maginalia.shelf.addSelection", context);
    if (executed.kind === "failed") throw executed.error;
  };
  const submit = async (): Promise<void> => {
    const done = run();
    doc.byId("shelf-capture-url").value = FORM.url;
    doc.byClass("shelf-capture-submit")!.click();
    await done;
  };
  return { doc, registry, menus, context, writing, add, refreshShelf, run, submit, notice: () => doc.byClass("shelf-capture-notice") };
}

describe("command, dialog and feedback", () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it("SHC-01 is found in the palette and the selection menu, and does nothing for a blank selection", async () => {
    const h = capture();
    for (const query of ["本棚", "追加", "登録", "保存"]) {
      expect(h.registry.search(query, h.context).map(({ descriptor }) => descriptor.id), query).toContain("maginalia.shelf.addSelection");
    }
    expect(h.menus.list("editor.selection", h.registry, h.context)).toHaveLength(1);
    for (const select of ["", "　\n "]) {
      const blank = capture({ text: "前。　\n 後。", select });
      await expect(blank.run()).rejects.toThrow("文を選んでから");
      expect(blank.doc.dialog()).toBeUndefined();
      expect(blank.add).not.toHaveBeenCalled();
    }
  });

  it("SHC-02 shows the selection read-only, keeps open with a reason, and adds what was selected with Ctrl+Enter", async () => {
    const h = capture();
    const done = h.run();
    expect(h.doc.dialog()!.open).toBe(true);
    expect(h.doc.byId("shelf-capture-quote")).toMatchObject({ readOnly: true, value: "選んだ一文。" });
    const error = h.doc.byClass("shelf-capture-error")!;
    const enter = (): void => h.doc.dialog()!.fire("keydown", { key: "Enter", ctrlKey: true });
    enter();
    expect(error.textContent).toContain("題");
    h.doc.byId("shelf-capture-url").value = "ftp://example.test/a";
    enter();
    expect(error.textContent).toContain("http://");
    expect(h.doc.dialog()!.open).toBe(true);
    // A later edit of the manuscript does not change what is added.
    h.writing.text = "書き換えた原稿。";
    h.doc.byId("shelf-capture-url").value = FORM.url;
    h.doc.byId("shelf-capture-source-title").value = FORM.title;
    h.doc.byId("shelf-capture-authors").value = FORM.authors;
    h.doc.byId("shelf-capture-comment").value = FORM.comment;
    enter();
    await done;
    expect(h.doc.dialog()).toBeUndefined();
    expect(h.writing.focus).toHaveBeenCalled();
    expect(h.add).toHaveBeenCalledWith({ quote: "選んだ一文。", url: FORM.url, title: FORM.title, authors: ["山田太郎", "佐藤花子"], comment: FORM.comment });
    expect(h.writing.text).toBe("書き換えた原稿。");
  });

  it("SHC-02 does nothing on Escape or キャンセル, and returns the focus", async () => {
    for (const leave of [(h: ReturnType<typeof capture>) => h.doc.dialog()!.fire("cancel"), (h: ReturnType<typeof capture>) => h.doc.byText("キャンセル").click()]) {
      const h = capture();
      const done = h.run();
      leave(h);
      await done;
      expect(h.doc.dialog()).toBeUndefined();
      expect(h.add).not.toHaveBeenCalled();
      expect(h.notice()).toBeUndefined();
      expect(h.writing.focus).toHaveBeenCalled();
    }
  });

  it("SHC-04 says added only on success and then refreshes the Shelf", async () => {
    const added = capture();
    await added.submit();
    expect(added.notice()).toMatchObject({ textContent: "Shelf に追加しました。", dataset: { state: "ok" } });
    expect(added.refreshShelf).toHaveBeenCalledTimes(1);
    const again = capture({ result: { kind: "already-added", annotationId: "ann:x", bookReused: true } });
    await again.submit();
    expect(again.notice()!.textContent).toContain("二重には登録していません");
    for (const failed of [capture({ result: { kind: "error", code: "shelf-busy", message: "書き込み中です。" } }), capture({ fail: true })]) {
      await failed.submit();
      expect(failed.notice()!.dataset.state).toBe("error");
      expect(failed.notice()!.textContent).not.toContain("追加しました");
      expect(failed.refreshShelf).not.toHaveBeenCalled();
    }
  });
});

describe("module boundary (SHC-05)", () => {
  it("no Electron imports; shared has no DOM/Node; renderer has no Node; one registration each", () => {
    for (const file of files(__dirname)) {
      const text = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//gu, "").replace(/^\s*\/\/.*$/gmu, "");
      expect(text, file).not.toMatch(/from "electron"/u);
      if (file.includes(`${path.sep}shared${path.sep}`)) expect(text, file).not.toMatch(/from "node:|\bwindow\.|\bdocument\./u);
      if (file.includes(`${path.sep}renderer${path.sep}`)) expect(text, file).not.toMatch(/from "node:|from "\.\.\/main/u);
    }
    const srcRoot = path.resolve(__dirname, "../..");
    expect(readFileSync(path.join(srcRoot, "renderer/main.ts"), "utf8").match(/registerShelfCapture\(/gu)).toHaveLength(1);
    expect(readFileSync(path.join(srcRoot, "main.ts"), "utf8").match(/registerShelfCaptureMain\(/gu)).toHaveLength(1);
    expect(readFileSync(path.join(srcRoot, "preload-api.ts"), "utf8").match(/shelfCapture: createShelfCapturePreloadApi\(invoke\),/gu)).toHaveLength(1);
  });

  it("SHC-03 main writes through the native-mutex writer and accepts only the main window", () => {
    const registration = /registerShelfCaptureMain\(\{[\s\S]*?\n {2}\}\);/u.exec(readFileSync(path.resolve(__dirname, "../../main.ts"), "utf8"))![0];
    expect(registration).toContain("isTrustedSender: isLiveMainWindowSender");
    expect(registration).toContain("writeQuote: (request) => commitShelfQuoteWithNativeLock(request)");
  });

  it("the command and the selection menu entry exist (SHC-01)", () => {
    expect(SHELF_CAPTURE_COMMANDS.map((command) => command.id)).toEqual(["maginalia.shelf.addSelection"]);
    expect(SHELF_CAPTURE_MENU[0]).toMatchObject({ location: "editor.selection", command: "maginalia.shelf.addSelection" });
  });
});
