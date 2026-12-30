import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { commitShelfQuote } from "../../shelf-write-coordination";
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

describe("main handler with the shared Collector writer (file lease in tests)", () => {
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

describe("module boundary", () => {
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
    expect(readFileSync(path.join(srcRoot, "preload-api.ts"), "utf8")).toContain("shelfCapture: createShelfCapturePreloadApi(invoke),");
  });

  it("the command and the selection menu entry exist", () => {
    expect(SHELF_CAPTURE_COMMANDS.map((command) => command.id)).toEqual(["maginalia.shelf.addSelection"]);
    expect(SHELF_CAPTURE_MENU[0]).toMatchObject({ location: "editor.selection", command: "maginalia.shelf.addSelection" });
  });
});
