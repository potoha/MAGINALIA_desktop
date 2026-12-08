import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { serializeQuoteRef } from "@maginalia/writing-core";
import { LIBRARY_INDEX_COMMANDS } from "./manifest";
import { parseQuoteRef } from "@maginalia/writing-core";
import { buildLibraryIndex, linkCitations, markdownEntries, shelfEntries, withRecordMemos } from "./main/builder";
import { createLibraryIndexHandlers } from "./main/library-index-main";
import { LIBRARY_INDEX_SEARCH_CHANNEL } from "./shared/ipc-contract";
import { parseLibraryIndex, parseQuery, searchIndex, serializeLibraryIndex, type LibraryIndexFile } from "./shared/model";
import { createLibraryIndexPreloadApi } from "./shared/preload-api";

const roots: string[] = [];
async function temp(): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), "maginalia-library-index-test-"));
  roots.push(root);
  return root;
}
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });

const SHELF = {
  books: [{ id: "isbn:9784000000001", title: "近代日本の思想", authors: ["山田太郎"], publisher: "思想社", year: 2020, isbn13: "9784000000001" }],
  annotations: [{ id: "ann:01ARZ3NDEKTSV4RRFFQ69G5FAV", source: "isbn:9784000000001", quote: "思想は時代の子である", location: { page: 42 }, privateMemo: "第二章で使う", deviceMetadata: { maginaliaReviewer: { annotationId: "rev-1" } } }]
};
const MARKER = serializeQuoteRef({ quoteId: "rev-1", mode: "normal" });

describe("typed search (LIX-02)", () => {
  const entries = shelfEntries(SHELF);
  it("parses field prefixes, Japanese aliases and quoted phrases", () => {
    expect(parseQuery('author:山田 "時代 の" 年:2020 foo:bar')).toEqual([
      { field: "author", value: "山田" }, { field: null, value: "時代 の" }, { field: "year", value: "2020" }, { field: null, value: "foo:bar" }
    ]);
  });
  it("matches every term, folds NFKC and ignores ISBN hyphens", () => {
    expect(searchIndex(entries, "ｙｅａｒ:2020").total).toBe(2);
    expect(searchIndex(entries, "isbn:978-4-00-000000-1").total).toBe(2);
    expect(searchIndex(entries, "quote:時代 memo:第二章").results.map((entry) => entry.kind)).toEqual(["quote"]);
    expect(searchIndex(entries, "page:p.42 kind:引用").total).toBe(1);
    expect(searchIndex(entries, "山田 存在しない").total).toBe(0);
    expect(searchIndex(entries, "   ").total).toBe(0);
  });
});

describe("index file (LIX-01)", () => {
  it("round-trips, refuses corrupt files and recognises newer versions", () => {
    const file: LibraryIndexFile = { version: 1, builtAt: "2026-12-07T00:00:00.000Z", sources: [{ kind: "shelf", key: "shelf", title: "本棚", status: "ok", entries: 2 }], entries: shelfEntries(SHELF) };
    const parsed = parseLibraryIndex(serializeLibraryIndex(file));
    expect(parsed).toEqual({ kind: "ok", value: file });
    expect(parseLibraryIndex("{").kind).toBe("corrupt");
    expect(parseLibraryIndex(JSON.stringify({ ...file, entries: [{ id: "x", kind: "nope", fields: {} }] })).kind).toBe("corrupt");
    expect(parseLibraryIndex(JSON.stringify({ ...file, entries: [{ id: "x", kind: "document", fields: {}, relativePath: "../a.md" }] })).kind).toBe("corrupt");
    expect(parseLibraryIndex(JSON.stringify({ ...file, version: 2 }))).toEqual({ kind: "unsupported-version", version: 2 });
  });
});

describe("building from portable files (LIX-03)", () => {
  it("reads documents and QuoteRef uses, and links quotes to the Projects that use them (either id)", () => {
    const project = { key: "project:a", title: "卒論", root: "/x" };
    const doc = markdownEntries(project, "章/第一章.md", `# 第一章\n\n本文。\n\n${MARKER}\n`, parseQuoteRef);
    expect(doc.map((entry) => entry.kind)).toEqual(["document", "citation"]);
    expect(doc[1]).toMatchObject({ relativePath: "章/第一章.md", line: 5, quoteId: "rev-1" });
    const linked = linkCitations([...shelfEntries(SHELF), ...doc], new Map([["project:a", "卒論"]]));
    expect(searchIndex(linked, "project:卒論 kind:引用").total).toBe(1);
    expect(searchIndex(linked, "kind:使用箇所 author:山田").results[0]?.relativePath).toBe("章/第一章.md");
  });

  it("indexes a Project even when the Shelf is unavailable, and reports what could not be read", async () => {
    const root = await temp();
    await mkdir(path.join(root, ".maginalia", "knowledge", "doc-0123456789abcdef"), { recursive: true });
    await mkdir(path.join(root, ".hidden"), { recursive: true });
    await writeFile(path.join(root, "本稿.md"), "# 本稿\n\nレポートの本文\n", "utf8");
    await writeFile(path.join(root, ".hidden", "秘密.md"), "# 秘密\n", "utf8");
    await writeFile(path.join(root, ".maginalia", "bibliography.json"), JSON.stringify({ version: 1, overrides: {}, manual: [{ id: `manual:${"a".repeat(32)}`, kind: "book", include: true, title: "手で足した本", authors: ["佐藤"] }] }), "utf8");
    await writeFile(path.join(root, ".maginalia", "knowledge", "doc-0123456789abcdef", "document.json"), JSON.stringify({ title: "取り込んだ論文", source: { fileName: "paper.pdf" }, segments: [{ text: "資料の本文" }] }), "utf8");
    const file = await buildLibraryIndex({
      readShelf: async () => ({ unavailable: "本棚が設定されていません。" }),
      projects: async () => [{ key: "project:a", title: "卒論", root }, { key: "project:b", title: "消えた Project", unavailable: "この PC では見つかりません。" }]
    });
    expect(file.sources.map((source) => [source.key, source.status])).toEqual([["shelf", "unavailable"], ["project:a", "ok"], ["project:b", "unavailable"]]);
    expect(searchIndex(file.entries, "レポート").results[0]?.relativePath).toBe("本稿.md");
    expect(searchIndex(file.entries, "秘密").total).toBe(0);
    expect(searchIndex(file.entries, "kind:参考文献 author:佐藤").total).toBe(1);
    expect(searchIndex(file.entries, "kind:資料 資料の本文").total).toBe(1);
  });
});

describe("main handlers (LIX-04)", () => {
  const event = { sender: {} };
  async function setup(extra: Partial<Parameters<typeof createLibraryIndexHandlers>[0]> = {}) {
    const dir = await temp();
    const project = await temp();
    await writeFile(path.join(project, "a.md"), "# 開いている文書\n", "utf8");
    let shelfReads = 0;
    const handlers = createLibraryIndexHandlers({
      indexDirectory: path.join(dir, "library-index"),
      readShelf: async () => { shelfReads += 1; return SHELF; },
      registeredProjects: async () => [],
      resolveOpenProject: async () => ({ root: project, title: "開いている" }),
      isTrustedSender: (sender) => sender === event.sender,
      now: () => new Date("2026-12-07T01:02:03.000Z"),
      ...extra
    });
    return { dir, handlers, shelfReads: () => shelfReads };
  }

  it("refuses untrusted senders and bad requests", async () => {
    const { handlers } = await setup();
    expect((await handlers.search({ sender: {} }, { query: "x" })).kind).toBe("error");
    expect((await handlers.search(event, { query: 5 })).kind).toBe("error");
    expect((await handlers.search(event, { query: "x".repeat(501) })).kind).toBe("error");
  });

  it("builds once, caches to disk, includes the open Project and gives its key", async () => {
    const { dir, handlers, shelfReads } = await setup();
    const first = await handlers.search(event, { query: "開いている", projectId: "p1" });
    expect(first.kind === "ok" && first.summary.origin).toBe("built");
    expect(first.kind === "ok" && first.results[0]?.projectKey).toBe(first.kind === "ok" ? first.summary.openProjectKey : "");
    const second = await handlers.search(event, { query: "山田", projectId: "p1" });
    expect(second.kind === "ok" && [second.summary.origin, second.total]).toEqual(["memory", 2]);
    expect(shelfReads()).toBe(1);
    expect(await readdir(path.join(dir, "library-index"))).toEqual(["index.v1.json"]);
  });

  it("sets a corrupt cache aside (never deletes it) and rebuilds", async () => {
    const { dir, handlers } = await setup();
    await mkdir(path.join(dir, "library-index"), { recursive: true });
    await writeFile(path.join(dir, "library-index", "index.v1.json"), "{broken", "utf8");
    const result = await handlers.search(event, { query: "山田" });
    expect(result.kind === "ok" && [result.summary.origin, result.total]).toEqual(["rebuilt-after-corruption", 2]);
    const names = (await readdir(path.join(dir, "library-index"))).sort();
    expect(names[0]).toBe("index.v1.json");
    expect(names[1]).toMatch(/^index\.v1\.json\.corrupt-20261207T010203Z$/u);
    expect(await readFile(path.join(dir, "library-index", names[1]!), "utf8")).toBe("{broken");
  });

  it("never overwrites an index from a newer build", async () => {
    const { dir, handlers } = await setup();
    await mkdir(path.join(dir, "library-index"), { recursive: true });
    const newer = JSON.stringify({ version: 9 });
    await writeFile(path.join(dir, "library-index", "index.v1.json"), newer, "utf8");
    expect((await handlers.search(event, { query: "山田" })).kind).toBe("ok");
    expect(await readFile(path.join(dir, "library-index", "index.v1.json"), "utf8")).toBe(newer);
  });

  it("rebuild drops the old index and reads the sources again", async () => {
    const { handlers, shelfReads } = await setup();
    await handlers.search(event, { query: "山田" });
    const rebuilt = await handlers.rebuild(event, {});
    expect(rebuilt.kind).toBe("ok");
    expect(shelfReads()).toBe(2);
  });
});

describe("module surface (LIX-05)", () => {
  it("preload sends only the query and projectId", async () => {
    const calls: unknown[][] = [];
    const api = createLibraryIndexPreloadApi(async (...args) => { calls.push(args); return { kind: "error", message: "" }; });
    await api.search("山田", "p1");
    await api.search("山田", null);
    expect(calls).toEqual([[LIBRARY_INDEX_SEARCH_CHANNEL, { query: "山田", projectId: "p1" }], [LIBRARY_INDEX_SEARCH_CHANNEL, { query: "山田" }]]);
  });
  it("has two namespaced palette commands", () => {
    expect(LIBRARY_INDEX_COMMANDS.map((command) => command.id)).toEqual(["maginalia.libraryIndex.search", "maginalia.libraryIndex.rebuild"]);
  });

  it("puts a Format v0.1 annotation's private memo back from the snapshot records", () => {
    const entities = { books: [{ id: "isbn:9784000000005", title: "本" }], annotations: [{ id: "ann:A", source: "isbn:9784000000005", quote: "引用文" }, { id: "ann:B", source: "isbn:9784000000005", quote: "別", privateMemo: "元のメモ" }] };
    const merged = withRecordMemos(entities, [{ annotationId: "ann:A", privateMemo: "記録のメモ" }, { annotationId: "ann:B", privateMemo: "上書きしない" }]);
    expect(merged.annotations.map((a) => a.privateMemo)).toEqual(["記録のメモ", "元のメモ"]);
    expect(shelfEntries(merged).find((e) => e.quoteId === "ann:A")?.fields.memo).toBe("記録のメモ");
    expect(withRecordMemos(entities, [])).toBe(entities);
  });
});
