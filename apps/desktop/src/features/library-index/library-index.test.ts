import { readdirSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { serializeQuoteRef } from "@maginalia/writing-core";
import { LIBRARY_INDEX_COMMANDS } from "./manifest";
import { parseQuoteRef } from "@maginalia/writing-core";
import { buildLibraryIndex, linkCitations, markdownEntries, shelfEntries, shelfFingerprint, withRecordMemos } from "./main/builder";
import { createLibraryIndexHandlers, registerLibraryIndexMain } from "./main/library-index-main";
import { LIBRARY_INDEX_REBUILD_CHANNEL, LIBRARY_INDEX_SEARCH_CHANNEL } from "./shared/ipc-contract";
import { MAX_INDEX_ENTRIES, MAX_INDEX_FILE_BYTES, MAX_SEARCH_RESULTS, highlightTerms, parseLibraryIndex, parseQuery, searchIndex, serializeLibraryIndex, type IndexEntry, type LibraryIndexFile } from "./shared/model";
import { actionsOf, EMPTY_FORM, formFromQuery, highlight, queryFromForm, sortResults, viewOf } from "./shared/presentation";
import { createLibraryIndexPreloadApi } from "./shared/preload-api";

// Only one file can be made unreadable (as a lock or a permission would); everything else is the real file system.
const unreadable = vi.hoisted(() => ({ path: "", rename: false }));
vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...actual,
    readFile: ((target: unknown, ...rest: unknown[]) => target === unreadable.path
      ? Promise.reject(Object.assign(new Error("locked"), { code: "EACCES" }))
      : (actual.readFile as (...args: unknown[]) => unknown)(target, ...rest)) as typeof actual.readFile,
    rename: ((from: string, to: string) => from === unreadable.path && unreadable.rename
      ? Promise.reject(Object.assign(new Error("locked"), { code: "EBUSY" }))
      : actual.rename(from, to)) as typeof actual.rename
  };
});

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

describe("typed search (LIX-03)", () => {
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
  });
  it("narrows by every field, under its English and Japanese names", () => {
    const entry: IndexEntry = { id: "x", kind: "quote", fields: {
      title: "Title-A", author: "Author-B", publisher: "Pub-C", year: "1999", isbn: "9784000000001", url: "https://example.test/u",
      quote: "Quote-D", memo: "Memo-E", locator: "p.7", project: "Proj-F", path: "dir/file.md", text: "Body-G"
    } };
    for (const query of [
      "title:title-a", "書名:title-a", "題名:title-a", "タイトル:title-a", "author:author-b", "著者:author-b", "publisher:pub-c", "出版者:pub-c", "出版社:pub-c",
      "year:1999", "発行年:1999", "isbn:9784000000001", "url:example.test", "quote:quote-d", "引用:quote-d", "memo:memo-e", "メモ:memo-e",
      "page:p.7", "ページ:p.7", "場所:p.7", "project:proj-f", "プロジェクト:proj-f", "path:dir/file", "file:file.md", "ファイル:file.md",
      "text:body-g", "本文:body-g", "kind:quote", "種類:引用"
    ]) expect(searchIndex([entry], query).total, query).toBe(1);
    expect(searchIndex([entry], "title:author-b").total).toBe(0);
    for (const [name, kind] of [["本", "book"], ["引用", "quote"], ["文書", "document"], ["使用箇所", "citation"], ["参考文献", "reference"], ["資料", "material"]] as const) {
      expect(searchIndex([{ ...entry, kind }], `kind:${name}`).total, name).toBe(1);
    }
  });
  it("returns at most 200 results and says how many matched", () => {
    const many = Array.from({ length: MAX_SEARCH_RESULTS + 1 }, (_, index): IndexEntry => ({ id: `b${index}`, kind: "book", fields: { title: "同じ書名" } }));
    const outcome = searchIndex(many, "同じ");
    expect([MAX_SEARCH_RESULTS, outcome.results.length, outcome.total]).toEqual([200, 200, 201]);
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
  it("refuses more than 50,000 entries", () => {
    const entry = { id: "x", kind: "book", fields: {} };
    const file = (count: number) => JSON.stringify({ version: 1, builtAt: "2026-12-07T00:00:00.000Z", sources: [], entries: Array.from({ length: count }, () => entry) });
    expect([MAX_INDEX_ENTRIES, parseLibraryIndex(file(MAX_INDEX_ENTRIES)).kind, parseLibraryIndex(file(MAX_INDEX_ENTRIES + 1)).kind]).toEqual([50_000, "ok", "corrupt"]);
  });
});

describe("building from portable files (LIX-02)", () => {
  it("reads documents and QuoteRef uses, and links quotes to the Projects that use them (either id)", () => {
    const project = { key: "project:a", title: "卒論", root: "/x" };
    const doc = markdownEntries(project, "章/第一章.md", `# 第一章\n\n本文。\n\n${MARKER}\n`, parseQuoteRef);
    expect(doc.map((entry) => entry.kind)).toEqual(["document", "citation"]);
    expect(doc[1]).toMatchObject({ relativePath: "章/第一章.md", line: 5, quoteId: "rev-1" });
    const linked = linkCitations([...shelfEntries(SHELF), ...doc], new Map([["project:a", "卒論"]]));
    expect(searchIndex(linked, "project:卒論 kind:引用").total).toBe(1);
    expect(searchIndex(linked, "kind:使用箇所 author:山田").results[0]?.relativePath).toBe("章/第一章.md");
  });

  it("puts the quotation's words, book and author on a usage, under the Reviewer ID too", () => {
    const project = { key: "project:a", title: "卒論", root: "/x" };
    const doc = markdownEntries(project, "a.md", `${MARKER}\n`, parseQuoteRef);
    const linked = linkCitations([...shelfEntries(SHELF), ...doc], new Map([["project:a", "卒論"]]));
    expect(linked.find((entry) => entry.kind === "quote")).toMatchObject({ quoteAlias: "rev-1", fields: { project: "卒論" } });
    expect(linked.find((entry) => entry.kind === "citation")?.fields).toMatchObject({ quote: "思想は時代の子である", author: "山田太郎", title: expect.stringContaining("近代日本の思想") });
  });

  it("skips node_modules and linked folders, and writes nothing into the Project", async () => {
    const root = await temp();
    const outside = await temp();
    await mkdir(path.join(root, "node_modules"), { recursive: true });
    await writeFile(path.join(root, "node_modules", "依存.md"), "# 鵺\n", "utf8");
    await writeFile(path.join(outside, "外.md"), "# 鵺\n", "utf8");
    await symlink(outside, path.join(root, "link"), "junction");
    await writeFile(path.join(root, "a.md"), "# 中の文書\n", "utf8");
    const tree = async () => (await readdir(root, { recursive: true })).sort();
    const before = [await tree(), await readFile(path.join(root, "a.md"), "utf8")];
    const file = await buildLibraryIndex({ readShelf: async () => SHELF, projects: async () => [{ key: "project:a", title: "卒論", root }] });
    expect(file.entries.filter((entry) => entry.kind === "document").map((entry) => entry.relativePath)).toEqual(["a.md"]);
    expect([await tree(), await readFile(path.join(root, "a.md"), "utf8")]).toEqual(before);
  });

  it("indexes every registered Project, and the open one only once when it is registered", async () => {
    const open = await temp();
    const other = await temp();
    await writeFile(path.join(open, "開.md"), "# 鵺一\n", "utf8");
    await writeFile(path.join(other, "他.md"), "# 鵺二\n", "utf8");
    const sender = {};
    const handlers = createLibraryIndexHandlers({
      indexDirectory: path.join(await temp(), "library-index"),
      readShelf: async () => SHELF,
      registeredProjects: async () => [
        { projectIdentityId: "AAA", title: "開いている", root: open },
        { projectIdentityId: "BBB", title: "別", root: other }
      ],
      resolveOpenProject: async () => ({ root: open, title: "開いている" }),
      isTrustedSender: () => true
    });
    const found = await handlers.search({ sender }, { query: "鵺", projectId: "p" });
    expect(found.kind === "ok" && found.results.map((entry) => entry.projectKey).sort()).toEqual(["project:aaa", "project:bbb"]);
    expect(found.kind === "ok" && found.summary.openProjectKey).toBe("project:aaa");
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

  it("puts a Format v0.1 annotation's private memo back from the snapshot records", () => {
    const entities = { books: [{ id: "isbn:9784000000005", title: "本" }], annotations: [{ id: "ann:A", source: "isbn:9784000000005", quote: "引用文" }, { id: "ann:B", source: "isbn:9784000000005", quote: "別", privateMemo: "元のメモ" }] };
    const merged = withRecordMemos(entities, [{ annotationId: "ann:A", privateMemo: "記録のメモ" }, { annotationId: "ann:B", privateMemo: "上書きしない" }]);
    expect(merged.annotations.map((a) => a.privateMemo)).toEqual(["記録のメモ", "元のメモ"]);
    expect(shelfEntries(merged).find((e) => e.quoteId === "ann:A")?.fields.memo).toBe("記録のメモ");
    expect(withRecordMemos(entities, [])).toBe(entities);
  });
});

describe("main handlers (LIX-01)", () => {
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

  it("sets a file over 64 MiB aside and rebuilds", async () => {
    const { dir, handlers } = await setup();
    const index = path.join(dir, "library-index", "index.v1.json");
    await mkdir(path.dirname(index), { recursive: true });
    await writeFile(index, "");
    await truncate(index, MAX_INDEX_FILE_BYTES + 1);
    const result = await handlers.search(event, { query: "山田" });
    expect(MAX_INDEX_FILE_BYTES).toBe(64 * 1024 * 1024);
    expect(result.kind === "ok" && result.summary.origin).toBe("rebuilt-after-corruption");
    expect(await readdir(path.dirname(index))).toContain("index.v1.json.corrupt-20261207T010203Z");
  });

  it("rebuilds when the open Project is not in the index yet", async () => {
    const { handlers, shelfReads } = await setup();
    await handlers.search(event, { query: "開いている" });
    const opened = await handlers.search(event, { query: "開いている", projectId: "p1" });
    expect(opened.kind === "ok" && [opened.summary.origin, opened.total]).toEqual(["built", 1]);
    expect(shelfReads()).toBeGreaterThan(1);
  });

  it("sets an unreadable file aside before writing a new one", async () => {
    const { dir, handlers } = await setup();
    const index = path.join(dir, "library-index", "index.v1.json");
    await mkdir(path.dirname(index), { recursive: true });
    await writeFile(index, "locked contents", "utf8");
    unreadable.path = index;
    try { await handlers.search(event, { query: "山田" }); } finally { unreadable.path = ""; }
    expect(await readdir(path.dirname(index))).toContain("index.v1.json.corrupt-20261207T010203Z");
  });

  it("keeps an unreadable file it cannot set aside (LIX-01)", async () => {
    const { dir, handlers } = await setup();
    const index = path.join(dir, "library-index", "index.v1.json");
    await mkdir(path.dirname(index), { recursive: true });
    await writeFile(index, "locked contents", "utf8");
    unreadable.path = index;
    unreadable.rename = true;
    try { expect((await handlers.search(event, { query: "山田" })).kind).toBe("ok"); }
    finally { unreadable.path = ""; unreadable.rename = false; }
    expect(await readFile(index, "utf8")).toBe("locked contents");
  });

  it("writes the index again when a search and a rebuild both meet a corrupt cache (LIX-01)", async () => {
    const { dir, handlers } = await setup();
    const index = path.join(dir, "library-index", "index.v1.json");
    await mkdir(path.dirname(index), { recursive: true });
    await writeFile(index, "{ not json", "utf8");
    const results = await Promise.all([handlers.search(event, { query: "山田" }), handlers.rebuild(event, {})]);
    expect(results.map((result) => result.kind)).toEqual(["ok", "ok"]);
    expect(parseLibraryIndex(await readFile(index, "utf8")).kind).toBe("ok");
    expect(await readdir(path.dirname(index))).toHaveLength(2);
  });

  it("does not overwrite an index from a newer build when the first action is a rebuild", async () => {
    const { dir, handlers } = await setup();
    const index = path.join(dir, "library-index", "index.v1.json");
    await mkdir(path.dirname(index), { recursive: true });
    const newer = JSON.stringify({ version: 9 });
    await writeFile(index, newer, "utf8");
    expect((await handlers.rebuild(event, {})).kind).toBe("ok");
    expect(await readFile(index, "utf8")).toBe(newer);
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

  it("registers two channels that check the sender and return no Project path", async () => {
    const project = await temp();
    await writeFile(path.join(project, "a.md"), "# 文書\n", "utf8");
    const channels = new Map<string, (event: { sender: object }, request: unknown) => unknown>();
    const sender = {};
    registerLibraryIndexMain({
      ipcMain: { handle: (channel, listener) => { channels.set(channel, listener as never); }, removeHandler: () => undefined },
      indexDirectory: path.join(await temp(), "library-index"),
      readShelf: async () => SHELF,
      registeredProjects: async () => [],
      resolveOpenProject: async () => ({ root: project, title: "開いている" }),
      isTrustedSender: (candidate) => candidate === sender
    });
    expect([...channels.keys()]).toEqual([LIBRARY_INDEX_SEARCH_CHANNEL, LIBRARY_INDEX_REBUILD_CHANNEL]);
    for (const [channel, listener] of channels) expect(await listener({ sender: {} }, { query: "x" }), channel).toMatchObject({ kind: "error" });
    for (const listener of channels.values()) {
      const answer = await listener({ sender }, { query: "文書", projectId: "p" });
      expect(answer).toMatchObject({ kind: "ok" });
      expect(JSON.stringify(answer)).not.toContain(path.basename(project));
    }
  });

  it("keeps manifest and shared free of DOM and Node, and is only registered from the outside", () => {
    const sources = (folder: string) => readdirSync(path.join(__dirname, folder)).filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts"))
      .map((name) => path.join(__dirname, folder, name));
    for (const file of [path.join(__dirname, "manifest.ts"), ...sources("shared")]) {
      expect(readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//gu, ""), file).not.toMatch(/from "(node:|electron)|\b(document|window)\./u);
    }
    const source = (name: string) => readFileSync(path.join(__dirname, "../..", name), "utf8");
    expect(source("main.ts").match(/registerLibraryIndexMain\(/gu)).toHaveLength(1);
    expect(source("preload-api.ts").match(/createLibraryIndexPreloadApi\(/gu)).toHaveLength(1);
    expect(source("renderer/main.ts").match(/registerLibraryIndex\(/gu)).toHaveLength(1);
  });
});

describe("advanced search (LIX-06, LIX-07)", () => {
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
  it("writes the query from the form and reads it back", () => {
    const form = { ...EMPTY_FORM, words: "近代 日本", phrase: "時代の子", exclude: "未読", author: "山田 太郎", yearFrom: "1950", yearTo: "1970", kinds: ["book", "quote"] as const };
    const query = queryFromForm(form);
    expect(query).toBe("近代 日本 「時代の子」 author:「山田 太郎」 year:1950..1970 kind:本,引用 -未読");
    const back = formFromQuery(query);
    expect([back.words, back.phrase, back.exclude, back.author, back.yearFrom, back.yearTo, back.kinds]).toEqual(["近代 日本", "時代の子", "未読", "山田 太郎", "1950", "1970", ["book", "quote"]]);
    expect(queryFromForm(EMPTY_FORM)).toBe("");
  });
  it("writes every field of the form and reads it back", () => {
    const form = { ...EMPTY_FORM, words: "w", title: "t", author: "a", publisher: "pu", isbn: "9784000000001", quote: "q", memo: "m", page: "p.3", project: "pr", path: "f.md", text: "b", url: "example.test", yearFrom: "2000", kinds: ["citation", "document", "reference", "material"] as const };
    const query = queryFromForm(form);
    expect(query).toBe("w title:t author:a publisher:pu isbn:9784000000001 quote:q memo:m page:p.3 project:pr path:f.md text:b url:example.test year:2000.. kind:使用箇所,文書,参考文献,資料");
    expect(formFromQuery(query)).toEqual(form);
  });
  it("does not mark page numbers, ISBNs, URLs or years, and ranks title hits first", () => {
    expect(highlightTerms("page:40 isbn:978 url:x year:1999 kind:本 quote:対話 -未読")).toEqual(["対話"]);
    const ranked = searchIndex([
      { id: "b", kind: "book", fields: { title: "別", memo: "鵺" } },
      { id: "c", kind: "citation", fields: { title: "鵺の本" } }
    ], "鵺");
    expect(ranked.results.map((entry) => entry.id)).toEqual(["c", "b"]);
  });
  it("gives every kind an action or a reason, wherever it lives", () => {
    const context = { openProjectKey: "open:1", canOpenProject: (key: string) => key === "project:2" };
    for (const kind of ["book", "quote", "citation", "document", "reference", "material"] as const) {
      for (const projectKey of ["open:1", "project:2", "project:3"]) {
        const result = actionsOf({ id: "x", kind, projectKey, relativePath: "a.md", line: 5, fields: { title: "t" } }, context);
        expect(result.actions.length > 0 || result.note !== undefined, `${kind} ${projectKey}`).toBe(true);
      }
    }
    const book = entries.find((entry) => entry.kind === "book")!;
    expect(actionsOf(book, context).actions).toEqual([{ kind: "copy", label: "書誌をコピー", text: "山田太郎、『近代日本の思想』、思想社、2020" }]);
    const elsewhere = actionsOf({ id: "x", kind: "citation", projectKey: "project:2", relativePath: "a.md", line: 5, fields: {} }, context);
    expect(elsewhere.actions[0]).toMatchObject({ kind: "open-in-project", line: 5 });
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
    // MPV-01: the search result action.
    // MPV-01: another registered Project's document can also be looked at without opening that Project.
    const viewing = { ...context, canViewDocuments: true };
    expect(actionsOf(doc("project:2"), viewing).actions.map((action) => action.label)).toEqual(["Project を開いて移動", "見るだけで開く"]);
    expect(actionsOf(doc("project:3"), viewing).actions).toMatchObject([{ kind: "view-document", projectKey: "project:3", relativePath: "a.md" }]);
    expect(actionsOf(doc("open:1"), viewing).actions).toHaveLength(1);
    expect(actionsOf(doc("open:2"), viewing).actions).toEqual([]);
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
    expect(sortResults(books, "title").map((entry) => entry.fields.title)).toEqual(["近代日本の思想", "戦後の思想"]);
    const at = (project: string, relativePath: string): IndexEntry => ({ id: `${project}/${relativePath}`, kind: "document", relativePath, fields: { project } });
    expect(sortResults([at("b", "a.md"), at("a", "z.md"), at("a", "b.md")], "place").map((entry) => entry.id)).toEqual(["a/b.md", "a/z.md", "b/a.md"]);
  });
});

describe("noticing changes (LIX-08, 0.2.15 h4)", () => {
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
  async function watched() {
    const project = await temp();
    await writeFile(path.join(project, "a.md"), "# 文書\n", "utf8");
    let clock = Date.parse("2026-12-10T00:00:00.000Z");
    let shelf = SHELF;
    const handlers = createLibraryIndexHandlers({
      indexDirectory: path.join(await temp(), "library-index"), readShelf: async () => shelf, registeredProjects: async () => [],
      resolveOpenProject: async () => ({ root: project, title: "開いている" }), isTrustedSender: () => true, now: () => new Date(clock)
    });
    const search = async (query: string) => {
      clock += 3_000;
      const result = await handlers.search(event, { query, projectId: "p" });
      return result.kind === "ok" ? [result.total, result.summary.origin] : result.message;
    };
    await search("文書");
    return { project, search, setShelf: (next: typeof SHELF) => { shelf = next; } };
  }

  it("notices an edited or removed document, a reference list, a material and a Shelf memo", async () => {
    const { project, search, setShelf } = await watched();
    await writeFile(path.join(project, "a.md"), "# 文書\n\n鵺の段落を足した。\n", "utf8");
    expect(await search("鵺")).toEqual([1, "refreshed"]);
    await rm(path.join(project, "a.md"));
    expect(await search("鵺")).toEqual([0, "refreshed"]);
    await mkdir(path.join(project, ".maginalia", "knowledge", "doc-0123456789abcdef"), { recursive: true });
    await writeFile(path.join(project, ".maginalia", "bibliography.json"), JSON.stringify({ version: 1, overrides: {}, manual: [{ id: `manual:${"a".repeat(32)}`, kind: "book", include: true, title: "雷獣の本", authors: [] }] }), "utf8");
    expect(await search("雷獣")).toEqual([1, "refreshed"]);
    await writeFile(path.join(project, ".maginalia", "knowledge", "doc-0123456789abcdef", "document.json"), JSON.stringify({ title: "河童の資料", segments: [] }), "utf8");
    expect(await search("河童")).toEqual([1, "refreshed"]);
    setShelf({ ...SHELF, annotations: [{ ...SHELF.annotations[0]!, privateMemo: "天狗" }] });
    expect(await search("天狗")).toEqual([1, "refreshed"]);
  });

  it("notices a book's ISBN changed on the Shelf", async () => {
    const { search, setShelf } = await watched();
    setShelf({ ...SHELF, books: [{ ...SHELF.books[0]!, isbn13: "9784101010014" }] });
    expect(await search("isbn:9784101010014")).toEqual([2, "refreshed"]);
  });

  it("changes the Shelf fingerprint when any indexed field changes (LIX-08)", () => {
    const annotation = { ...SHELF.annotations[0]!, location: {} };
    const base = { books: SHELF.books, annotations: [annotation] };
    const changed = [
      { url: "https://example.test/q" },
      { isbn13: "9784101010014" },
      { source: "isbn:other" },
      { location: { path: "chapter-2" } },
      { deviceMetadata: { maginaliaReviewer: { annotationId: "rev-2" } } }
    ].map((patch) => ({ books: SHELF.books, annotations: [{ ...annotation, ...patch }] }));
    changed.push({ books: [{ ...SHELF.books[0]!, isbn13: "9784101010014" }], annotations: [annotation] });
    for (const entities of changed) expect(shelfFingerprint(entities), JSON.stringify(entities)).not.toBe(shelfFingerprint(base));
    expect(shelfFingerprint({ books: [...base.books], annotations: [{ ...annotation }] })).toBe(shelfFingerprint(base));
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

