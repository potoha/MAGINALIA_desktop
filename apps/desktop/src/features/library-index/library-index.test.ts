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
import { parseLibraryIndex, parseQuery, searchIndex, serializeLibraryIndex, type IndexEntry, type LibraryIndexFile } from "./shared/model";
import { actionsOf, EMPTY_FORM, formFromQuery, highlight, queryFromForm, sortResults, viewOf } from "./shared/presentation";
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
      { field: "author", value: "山田" }, { field: null, value: "時代 の", quoted: true }, { field: "year", value: "2020" }, { field: null, value: "foo:bar" }
    ]);
  });
  it("matches every term, folds NFKC and ignores ISBN hyphens", () => {
    expect(searchIndex(entries, "ｙｅａｒ:2020").total).toBe(2);
    expect(searchIndex(entries, "isbn:978-4-00-000000-1").total).toBe(2);
    expect(searchIndex(entries, "quote:時代 memo:第二章").results.map((entry) => entry.kind)).toEqual(["quote"]);
    expect(searchIndex(entries, "page:p.42 kind:引用").total).toBe(1);
    expect(searchIndex(entries, "山田 存在しない").total).toBe(0);
    expect(searchIndex(entries, "   ").total).toBe(0);
    expect(parseQuery("toString:foo constructor:bar")).toEqual([
      { field: null, value: "toString:foo" },
      { field: null, value: "constructor:bar" }
    ]);
    expect(searchIndex(entries, "year:2010-2025").total).toBe(2);
    expect(searchIndex(entries, "year:2010－2025").total).toBe(2);
    expect(searchIndex(entries, "2010-2025").total).toBe(0);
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

describe("advanced search (LIX-06)", () => {
  const entries = shelfEntries({
    books: [...SHELF.books, { id: "isbn:9784000000002", title: "戦後の思想", authors: ["佐藤花子"], publisher: "未来社", year: 1965, isbn13: "9784000000002" }],
    annotations: SHELF.annotations
  });
  it("excludes with -, takes year ranges and several kinds, and counts every kind", () => {
    expect(searchIndex(entries, "思想 -山田").results.map((entry) => entry.fields.title)).toEqual(["戦後の思想"]);
    expect(searchIndex(entries, "思想 -author:佐藤").total).toBe(2);
    expect(searchIndex(entries, "year:1950..1970").results.map((entry) => entry.fields.title)).toEqual(["戦後の思想"]);
    expect(searchIndex(entries, "year:2000..").total).toBe(2);
    expect(searchIndex(entries, "年:..1970").total).toBe(1);
    expect(searchIndex(entries, "思想 kind:本,引用").total).toBe(3);
    expect(searchIndex(entries, "思想").counts).toEqual({ book: 2, quote: 1 });
    const onlyQuotes = searchIndex(entries, "思想", undefined, ["quote"]);
    expect([onlyQuotes.total, onlyQuotes.counts]).toEqual([1, { book: 2, quote: 1 }]);
    expect(searchIndex(entries, "-山田").total).toBe(0);
  });
  it("prefers 4-digit years and ignores era-prefixed numbers in year ranges", () => {
    const eraEntries: IndexEntry[] = [
      { id: "book:reiwa", kind: "book", fields: { title: "令和の本", year: "令和3年（2021）" } },
      { id: "book:showa", kind: "book", fields: { title: "昭和の本", year: "昭和25年" } },
      { id: "book:nara", kind: "book", fields: { title: "平安の本", year: "794年" } },
      { id: "book:kentoshi", kind: "book", fields: { title: "遣唐使の本", year: "西暦894年" } }
    ];
    expect(searchIndex(eraEntries, "year:2000..2025").results.map((e) => e.fields.title)).toEqual(["令和の本"]);
    expect(searchIndex(eraEntries, "year:2000-2025").results.map((e) => e.fields.title)).toEqual(["令和の本"]);
    expect(searchIndex(eraEntries, "year:..1970").results.map((e) => e.fields.title)).toEqual(["平安の本", "遣唐使の本"]);
    expect(searchIndex(eraEntries, "year:700..900").results.map((e) => e.fields.title)).toEqual(["平安の本", "遣唐使の本"]);
    expect(searchIndex(eraEntries, "year:700-900").results.map((e) => e.fields.title)).toEqual(["平安の本", "遣唐使の本"]);
    expect(searchIndex(eraEntries, "year:昭和25").results.map((e) => e.fields.title)).toEqual(["昭和の本"]);
  });
  it("writes the query from the form and reads it back", () => {
    const form = { ...EMPTY_FORM, words: "近代 日本", phrase: "時代の子", exclude: "未読", author: "山田 太郎", yearFrom: "1950", yearTo: "1970", kinds: ["book", "quote"] as const };
    const query = queryFromForm(form);
    expect(query).toBe("近代 日本 「時代の子」 author:「山田 太郎」 year:1950..1970 kind:本,引用 -未読");
    const back = formFromQuery(query);
    expect([back.words, back.phrase, back.exclude, back.author, back.yearFrom, back.yearTo, back.kinds]).toEqual(["近代 日本", "時代の子", "未読", "山田 太郎", "1950", "1970", ["book", "quote"]]);
    expect(queryFromForm(EMPTY_FORM)).toBe("");
  });
  it("marks the hits (NFKC, case) and shows each kind's line", () => {
    expect(highlight("ＡＢＣの思想", "abc 思想")).toEqual([{ text: "ＡＢＣ", hit: true }, { text: "の", hit: false }, { text: "思想", hit: true }]);
    expect(highlight("思想", "-思想")).toEqual([{ text: "思想", hit: false }]);
    const quote = entries.find((entry) => entry.kind === "quote")!;
    expect(viewOf(quote, "時代")).toMatchObject({ kindLabel: "引用", heading: "近代日本の思想", byline: "山田太郎・思想社・2020・ISBN 9784000000001・p.42" });
  });
  it("gives every result an action or a reason", () => {
    const doc = (projectKey: string): IndexEntry => ({ id: `document:${projectKey}:a.md`, kind: "document", projectKey, relativePath: "a.md", fields: { title: "a", project: "卒論" } });
    const context = { openProjectKey: "open:1", canOpenProject: (key: string) => key === "project:2" };
    expect(actionsOf(doc("open:1"), context).actions[0]).toMatchObject({ kind: "open-document", relativePath: "a.md" });
    expect(actionsOf(doc("project:2"), context).actions[0]).toMatchObject({ kind: "open-in-project", projectKey: "project:2" });
    expect(actionsOf(doc("project:3"), context)).toMatchObject({ actions: [], note: expect.stringContaining("開けません") });
    expect(actionsOf({ ...doc("open:1"), kind: "material" }, context).actions[0]).toMatchObject({ kind: "run-command", command: "maginalia.knowledge.open" });
    expect(actionsOf({ ...doc("project:2"), kind: "reference" }, context).actions[0]).toMatchObject({ kind: "run-command", command: "maginalia.bibliography.edit", projectKey: "project:2" });
    const quote = entries.find((entry) => entry.kind === "quote")!;
    expect(actionsOf(quote, context).actions[0]).toMatchObject({ kind: "copy", text: "「思想は時代の子である」（山田太郎『近代日本の思想』p.42）" });
  });
  it("sorts by title, year and place", () => {
    const books = entries.filter((entry) => entry.kind === "book");
    expect(sortResults(books, "year-old").map((entry) => entry.fields.year)).toEqual(["1965", "2020"]);
    expect(sortResults(books, "year-new").map((entry) => entry.fields.year)).toEqual(["2020", "1965"]);
    expect(sortResults(books, "relevance")).toEqual(books);
  });
});

describe("noticing changes (LIX-07, 0.2.15 h4)", () => {
  const event = { sender: {} };
  it("rebuilds on a search when a Project file is added, and not more often than the interval", async () => {
    const dir = await temp();
    const project = await temp();
    await writeFile(path.join(project, "a.md"), "# 最初の文書\n", "utf8");
    let clock = Date.parse("2026-12-10T00:00:00.000Z");
    const handlers = createLibraryIndexHandlers({
      indexDirectory: path.join(dir, "library-index"),
      readShelf: async () => SHELF,
      registeredProjects: async () => [],
      resolveOpenProject: async () => ({ root: project, title: "開いている" }),
      isTrustedSender: (sender) => sender === event.sender,
      now: () => new Date(clock)
    });
    expect((await handlers.search(event, { query: "鵺", projectId: "p" })).kind === "ok").toBe(true);
    await writeFile(path.join(project, "新しい.md"), "# 新しい\n\n鵺の話\n", "utf8");
    clock += 500;
    const soon = await handlers.search(event, { query: "鵺", projectId: "p" });
    expect(soon.kind === "ok" && [soon.total, soon.summary.origin]).toEqual([0, "memory"]);
    clock += 3_000;
    const later = await handlers.search(event, { query: "鵺", projectId: "p" });
    expect(later.kind === "ok" && [later.total, later.summary.origin]).toEqual([1, "refreshed"]);
    clock += 3_000;
    const again = await handlers.search(event, { query: "鵺", projectId: "p" });
    expect(again.kind === "ok" && again.summary.origin).toBe("memory");
  });
  it("narrows by kinds and refuses unknown kinds", async () => {
    const dir = await temp();
    const handlers = createLibraryIndexHandlers({
      indexDirectory: path.join(dir, "library-index"), readShelf: async () => SHELF, registeredProjects: async () => [],
      resolveOpenProject: async () => null, isTrustedSender: (sender) => sender === event.sender
    });
    const quotes = await handlers.search(event, { query: "山田", kinds: ["quote"] });
    expect(quotes.kind === "ok" && [quotes.total, quotes.counts]).toEqual([1, { book: 1, quote: 1 }]);
    expect((await handlers.search(event, { query: "山田", kinds: ["nope"] })).kind).toBe("error");
  });
});

