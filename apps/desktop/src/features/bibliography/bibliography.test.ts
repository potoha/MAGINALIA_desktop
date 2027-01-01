// 仕様: SLF-05
import { readFileSync } from "node:fs";
import { mkdtemp, readFile, readdir, rm, writeFile, mkdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createBibliographyHandlers, createBibliographyStore, registerBibliographyMain } from "./main/bibliography-main";
import { BIBLIOGRAPHY_COMMANDS } from "./manifest";
import { createBibliographyService } from "./renderer/bibliography-service";
import { applyBibliography, missingFields, type SourceLike } from "./shared/apply";
import { createBibliographyPreloadApi } from "./shared/preload-api";
import { EMPTY_BIBLIOGRAPHY_FILE, parseBibliographyFile, serializeBibliographyFile, validateBibliographyFile, type BibliographyFile } from "./shared/schema";

const temporary: string[] = [];
afterEach(async () => { for (const directory of temporary.splice(0)) await rm(directory, { recursive: true, force: true }); });
async function projectRoot(): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "maginalia-bibliography-"));
  temporary.push(root);
  return root;
}

const MANUAL_ID = `manual:${"a".repeat(32)}`;
const book: SourceLike = { id: "source:isbn:9784000000000", type: "book", title: "明治新聞史", authors: ["山田太郎"] };
const web: SourceLike = { id: "source:web:1", type: "web", authors: [], url: "https://example.com/a" };
const file: BibliographyFile = {
  version: 1,
  overrides: { [book.id]: { publisher: "岩波書店", publishedDate: "1990" } },
  manual: [
    { id: MANUAL_ID, kind: "book", include: true, title: "手で入れた本", authors: ["佐藤"] },
    { id: `manual:${"b".repeat(32)}`, kind: "web", include: false, title: "入れないページ", url: "https://example.com/b" }
  ]
};

describe("bibliography file (BIB-01)", () => {
  it("round-trips, drops invalid entries and refuses a newer version", () => {
    const parsed = parseBibliographyFile(serializeBibliographyFile(file));
    expect(parsed).toMatchObject({ kind: "ok", dropped: 0 });
    expect(parsed.kind === "ok" ? parsed.value : null).toEqual(file);
    const dirty = parseBibliographyFile(JSON.stringify({ version: 1, overrides: { "bad id": { title: "x" }, ok: { title: "  ", url: "javascript:alert(1)" }, good: { title: " 題名 " } }, manual: [{ id: "manual:zz", kind: "book", title: "x" }, { id: MANUAL_ID, kind: "book" }] }));
    expect(dirty).toMatchObject({ kind: "ok", dropped: 4, value: { overrides: { good: { title: "題名" } }, manual: [] } });
    expect(parseBibliographyFile(JSON.stringify({ version: 9, overrides: {}, manual: [] }))).toEqual({ kind: "unsupported-version", version: 9 });
    expect(parseBibliographyFile("{")).toEqual({ kind: "corrupt" });
    expect(validateBibliographyFile({ ...file, manual: [{ id: "x" }] })).toBeNull();
  });
});

describe("bibliography file values (BIB-01)", () => {
  it("strips control characters and drops unknown kinds and source ids with control characters", () => {
    const parsed = parseBibliographyFile(JSON.stringify({ version: 1, overrides: { "a\u0001b": { title: "x" } }, manual: [{ id: MANUAL_ID, kind: "film", title: "x" }, { id: MANUAL_ID, kind: "book", title: "題\u0000名\u007f" }] }));
    expect(parsed).toMatchObject({ kind: "ok", dropped: 2, value: { overrides: {}, manual: [{ id: MANUAL_ID, title: "題 名" }] } });
  });
});

describe("applying the bibliography (BIB-02, BIB-03)", () => {
  it("replaces only the corrected fields and adds the included manual entries", () => {
    const applied = applyBibliography([book, web], file);
    expect(applied[0]).toEqual({ ...book, publisher: "岩波書店", publishedDate: "1990" });
    expect(applied[1]).toBe(web);
    expect(applied.slice(2).map((source) => [source.id, source.title])).toEqual([[MANUAL_ID, "手で入れた本"]]);
  });
  it("names what a reference is missing by kind", () => {
    expect(missingFields(book)).toEqual(["publisher", "publishedDate"]);
    expect(missingFields(web)).toEqual(["title"]);
    expect(missingFields({ id: "o", type: "other", title: "x", authors: [] })).toEqual(["authors"]);
  });
  it("the renderer service applies to sources and to the quotation's own source, and leaves failures alone", async () => {
    const api = { load: async () => ({ kind: "ok" as const, file }), save: async () => ({ kind: "saved" as const }) };
    const service = createBibliographyService(api);
    const resolution = { kind: "resolved", sources: [book], resolved: [{ source: book, other: 1 }], unresolved: [] };
    const applied = await service.apply("p1", resolution);
    expect(applied.sources?.map((source) => source.id)).toEqual([book.id, MANUAL_ID]);
    expect(applied.resolved?.[0]).toMatchObject({ other: 1, source: { publisher: "岩波書店" } });
    expect(await service.apply(null, resolution)).toBe(resolution);
    const failing = createBibliographyService({ load: async () => ({ kind: "error" as const, message: "x" }), save: async () => ({ kind: "saved" as const }) });
    expect(await failing.apply("p1", resolution)).toBe(resolution);
    const error = { kind: "error", message: "m" };
    expect(await service.apply("p1", error)).toBe(error);
  });
});

describe("Project store and IPC (BIB-01, BIB-05)", () => {
  it("saves atomically into .maginalia and loads it back; a missing file is empty", async () => {
    const root = await projectRoot();
    const store = createBibliographyStore(root);
    expect(await store.load()).toEqual({ kind: "ok", file: EMPTY_BIBLIOGRAPHY_FILE });
    expect(await store.save(file)).toEqual({ kind: "saved" });
    expect(JSON.parse(await readFile(path.join(root, ".maginalia", "bibliography.json"), "utf8")).manual).toHaveLength(2);
    expect(await store.load()).toEqual({ kind: "ok", file });
    expect(await store.save({ version: 1, overrides: {}, manual: [{ id: "bad" }] })).toMatchObject({ kind: "error" });
  });
  it("sets a corrupt file aside and never overwrites a newer version", async () => {
    const root = await projectRoot();
    await mkdir(path.join(root, ".maginalia"));
    const target = path.join(root, ".maginalia", "bibliography.json");
    await writeFile(target, "{ broken");
    const store = createBibliographyStore(root, () => new Date("2026-12-07T00:00:00Z"));
    expect(await store.load()).toEqual({ kind: "ok", file: EMPTY_BIBLIOGRAPHY_FILE, notice: "quarantined" });
    expect((await readdir(path.join(root, ".maginalia"))).some((name) => name.startsWith("bibliography.json.corrupt-"))).toBe(true);
    await writeFile(target, JSON.stringify({ version: 2, overrides: {}, manual: [] }));
    expect(await store.load()).toEqual({ kind: "unsupported-version", version: 2 });
    expect(await store.save(file)).toMatchObject({ kind: "error" });
  });
  it("refuses untrusted senders and requests without a projectId; never takes a path", async () => {
    const root = await projectRoot();
    const handlers = createBibliographyHandlers({ resolveProjectRoot: async () => ({ kind: "resolved", canonicalRoot: root }), isTrustedSender: (sender) => sender === trusted });
    const trusted = {};
    expect(await handlers.load({ sender: {} }, { projectId: "p" })).toMatchObject({ kind: "error" });
    expect(await handlers.load({ sender: trusted }, {})).toMatchObject({ kind: "error" });
    expect(await handlers.load({ sender: trusted }, { projectId: "p" })).toMatchObject({ kind: "ok" });
    const calls: unknown[][] = [];
    await createBibliographyPreloadApi(async (...args) => { calls.push(args); return { kind: "saved" }; }).save("p", { ...file, extra: "x" } as BibliographyFile);
    expect(Object.keys(calls[0]![1] as object)).toEqual(["projectId", "file"]);
    expect(Object.keys((calls[0]![1] as { file: object }).file)).toEqual(["version", "overrides", "manual"]);
  });
});

describe("module wiring (BIB-02, BIB-05)", () => {
  const source = (file: string): string => readFileSync(path.resolve(__dirname, "../..", file), "utf8");

  it("registers two channels that check the sender and never answer with a path", async () => {
    const root = await projectRoot();
    const trusted = {};
    const channels = new Map<string, (event: { sender: object }, request: unknown) => unknown>();
    registerBibliographyMain({
      ipcMain: { handle: (channel, listener) => { channels.set(channel, listener); }, removeHandler: () => undefined },
      resolveProjectRoot: async () => ({ kind: "resolved", canonicalRoot: root }),
      isTrustedSender: (sender) => sender === trusted
    });
    expect([...channels.keys()]).toEqual(["maginalia:bibliography:load", "maginalia:bibliography:save"]);
    const saveChannel = channels.get("maginalia:bibliography:save")!;
    expect(await saveChannel({ sender: {} }, { projectId: "p", file })).toMatchObject({ kind: "error" });
    await writeFile(path.join(root, ".maginalia"), "not a folder");
    const failed = await saveChannel({ sender: trusted }, { projectId: "p", file });
    expect(failed).toMatchObject({ kind: "error" });
    expect(JSON.stringify(failed)).not.toContain(path.basename(root));
  });

  it("adds one registration to each entry and three wrappers around the resolution", () => {
    expect(source("main.ts").match(/registerBibliographyMain\(\{/gu)).toHaveLength(1);
    expect(source("preload-api.ts").match(/createBibliographyPreloadApi\(invoke\)/gu)).toHaveLength(1);
    const renderer = source("renderer/main.ts");
    expect(renderer.match(/registerBibliography\(\{/gu)).toHaveLength(1);
    expect(renderer.match(/bibliographyService\.apply\(/gu)).toHaveLength(3);
  });
});

describe("manifest (BIB-05)", () => {
  it("offers the three commands in the palette", () => {
    expect(BIBLIOGRAPHY_COMMANDS.map((command) => command.id)).toEqual(["maginalia.bibliography.check", "maginalia.bibliography.edit", "maginalia.bibliography.addManual"]);
  });
});
