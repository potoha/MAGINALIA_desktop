import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { serializeQuoteRef } from "@maginalia/writing-core";
import { CommandRegistry } from "../../../renderer/command-registry";
import { FakeDialogDocument, FakeDialogElement } from "../../../renderer/fake-dialog-dom";
import { createLibraryIndexHandlers } from "../main/library-index-main";
import { describeSummary, registerLibraryIndex } from "./register";

/** The result screen needs a little more DOM than the small dialogs. Real layout, focus and CSS stay NOT VERIFIED. */
class Element extends FakeDialogElement {
  tabIndex = 0;
  get childNodes(): FakeDialogElement[] { return this.children; }
  replaceChildren(...children: FakeDialogElement[]): void { this.children = []; this.append(...children); }
  querySelectorAll(selector: string): FakeDialogElement[] { return this.all().filter((element) => element.className.split(" ").includes(selector.slice(1))); }
  closest(selector: string): FakeDialogElement | null {
    for (let at: FakeDialogElement | null = this; at !== null; at = at.parent) if (at.className.split(" ").includes(selector.slice(1))) return at;
    return null;
  }
  scrollIntoView(): void {}
}
class Document extends FakeDialogDocument {
  override createElement(tag: string): Element { return new Element(tag, this); }
  override createTextNode(text: string): Element { const node = new Element("#text", this); node.textContent = text; return node; }
  override querySelector(selector: string): FakeDialogElement | null { return this.byClass(selector.split(" ").at(-1)!.slice(1)) ?? null; }
}

const ID = "ann:01ARZ3NDEKTSV4RRFFQ69G5FAV";
let root = "";
beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), "maginalia-library-index-screen-"));
  await mkdir(path.join(root, "project"), { recursive: true });
  await writeFile(path.join(root, "project", "本稿.md"), `# 本稿\n\n序論。\n\n${serializeQuoteRef({ quoteId: ID, mode: "normal" })}\n`, "utf8");
});
afterAll(async () => { await rm(root, { recursive: true, force: true }); });

function screen() {
  const doc = new Document();
  const registry = new CommandRegistry();
  const sender = {};
  const handlers = createLibraryIndexHandlers({
    indexDirectory: path.join(root, "index"),
    readShelf: async () => ({
      books: [{ id: "isbn:9784000000001", title: "対話の本", authors: ["山田太郎"], year: 2020 }],
      annotations: [{ id: ID, source: "isbn:9784000000001", quote: "歴史は対話である", location: { page: 4 } }]
    }),
    registeredProjects: async () => [],
    resolveOpenProject: async () => ({ root: path.join(root, "project"), title: "卒論" }),
    isTrustedSender: (candidate) => candidate === sender
  });
  const search = vi.fn((query: string, projectId: string | null, kinds?: readonly string[]) => handlers.search({ sender }, { query, ...(projectId === null ? {} : { projectId }), ...(kinds === undefined ? {} : { kinds }) }));
  const rebuild = vi.fn(() => handlers.rebuild({ sender }, { projectId: "p" }));
  const openDocument = vi.fn(async (_path: string, _line?: number) => true);
  const copyText = vi.fn(async (_text: string) => undefined);
  const reportStatus = vi.fn();
  registerLibraryIndex({ document: doc as never, commandRegistry: registry, api: () => ({ search, rebuild }), getProjectId: () => "p", openDocument, copyText, reportStatus });
  const run = async (id: "search" | "rebuild") => { await registry.execute(`maginalia.libraryIndex.${id}`, {} as never); };
  const one = (name: string) => doc.byClass(`library-index-${name}`)!;
  const all = (name: string) => doc.body.all().filter((element) => element.className.split(" ").includes(`library-index-${name}`)) as Element[];
  const kinds = () => all("result").map((item) => item.dataset.kind);
  const type = async (query: string) => {
    one("query").value = query;
    one("go").click();
    await vi.waitFor(() => { expect(search.mock.calls.at(-1)![0]).toBe(query); expect(one("count").textContent).not.toContain("言葉を入れて"); });
    await search.mock.results.at(-1)!.value;
  };
  const open = async () => { await run("search"); await vi.waitFor(() => { expect(one("summary").textContent).toContain("件"); }); };
  return { doc, registry, search, rebuild, openDocument, copyText, reportStatus, run, one, all, kinds, type, open };
}

describe("palette commands and search dialog (LIX-04)", () => {
  it("opens the dialog from the palette and opens a usage of the open Project at its line", async () => {
    const h = screen();
    expect(h.registry.search("索引", {} as never).map(({ descriptor }) => descriptor.title).sort()).toEqual(["ライブラリ索引で探す…", "ライブラリ索引を作り直す"]);
    await h.open();
    expect(h.doc.dialog()!.open).toBe(true);
    await h.type("対話");
    const usage = h.all("result").find((item) => item.dataset.kind === "citation")!;
    usage.all().find((element) => element.textContent === "その行を開く")!.click();
    await vi.waitFor(() => { expect(h.openDocument).toHaveBeenCalledWith("本稿.md", 5); });
    expect(h.doc.dialog()).toBeUndefined();
  });

  it("rebuilds from the palette and reports it", async () => {
    const h = screen();
    await h.run("rebuild");
    expect(h.rebuild).toHaveBeenCalledTimes(1);
    expect(h.reportStatus).toHaveBeenCalledWith(expect.objectContaining({ level: "info", message: expect.stringContaining("ライブラリ索引を作り直しました") }));
  });

  it("tells what could not be read and why the index was rebuilt (LIX-02, LIX-08)", () => {
    const text = describeSummary({ builtAt: "2026-12-07T00:00:00.000Z", entries: 1, origin: "refreshed", sources: [
      { kind: "shelf", key: "shelf", title: "本棚", status: "unavailable", message: "本棚が設定されていません。", entries: 0 },
      { kind: "project", key: "project:a", title: "卒論", status: "ok", entries: 1 }
    ] });
    expect(text).toContain("読めなかったもの：本棚（本棚が設定されていません。）");
    expect(text).toContain("変化を見つけたので作り直しました");
  });
});

describe("advanced search on the screen (LIX-06)", () => {
  it("writes the query from the fields, reads a typed query back, and explains the syntax", async () => {
    const h = screen();
    await h.open();
    expect(h.one("help").all().map((element) => element.textContent)).toContain("検索の書き方");
    h.one("advanced-toggle").click();
    const field = (name: string) => h.doc.body.all().find((element) => element.name === name)!;
    field("author").value = "山田";
    field("yearFrom").value = "2000";
    h.one("advanced").fire("submit");
    expect(h.one("query").value).toBe("author:山田 year:2000..");
    await vi.waitFor(() => { expect(h.kinds()).toContain("book"); });
    h.one("query").value = "title:本 -未読";
    h.one("query").fire("input");
    expect([field("title").value, field("exclude").value, field("author").value]).toEqual(["本", "未読", ""]);
    expect(h.doc.body.all().filter((element) => element.type === "checkbox")).toHaveLength(6);
    h.one("clear").click();
    expect([h.one("query").value, field("title").value]).toEqual(["", ""]);
  });
});

describe("result screen (LIX-07)", () => {
  it("shows tabs with counts, marks the words, colours by kind, copies, and rebuilds from the screen", async () => {
    const h = screen();
    await h.open();
    await h.type("対話");
    await vi.waitFor(() => { expect(h.all("tab").map((tab) => tab.textContent)).toContain("すべて 3"); });
    expect(h.all("tab").map((tab) => tab.textContent)).toContain("引用 1");
    expect(h.all("hit").map((mark) => mark.textContent)).toContain("対話");
    for (const item of h.all("result")) expect(item.className).toContain(`library-index-kind-${item.dataset.kind}`);
    const quote = h.all("result").find((item) => item.dataset.kind === "quote")!;
    quote.all().find((element) => element.textContent === "引用文をコピー")!.click();
    await vi.waitFor(() => { expect(h.copyText).toHaveBeenCalledWith("「歴史は対話である」（山田太郎『対話の本』p.4）"); });
    h.all("tab").find((tab) => tab.dataset.kind === "quote")!.click();
    await vi.waitFor(() => { expect(h.kinds()).toEqual(["quote"]); });
    h.one("refresh").click();
    await vi.waitFor(() => { expect(h.rebuild).toHaveBeenCalled(); });
  });

  it("moves with the arrow keys and runs the first action with Enter", async () => {
    const h = screen();
    await h.open();
    await h.type("対話");
    h.one("query").fire("keydown", { key: "ArrowDown" });
    const items = h.all("result");
    expect(h.doc.activeElement).toBe(items[0]);
    h.one("results").fire("keydown", { key: "ArrowDown", target: items[0] });
    expect(h.doc.activeElement).toBe(items[1]);
    h.one("results").fire("keydown", { key: "ArrowUp", target: items[1] });
    expect(h.doc.activeElement).toBe(items[0]);
    const usage = items.find((item) => item.dataset.kind === "citation")!;
    usage.fire("keydown", { key: "Enter", target: usage });
    await vi.waitFor(() => { expect(h.openDocument).toHaveBeenCalledWith("本稿.md", 5); });
  });
});
