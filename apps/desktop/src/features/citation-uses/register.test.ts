import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { quoteBasis, serializeQuoteRef } from "@maginalia/writing-core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CitationDialogContent } from "./renderer/citation-dialog";
import { registerCitationUses, type QuotationResolver } from "./renderer/register";
import type { CitationUse, QuotationInfo } from "./shared/scan";

const dialog = vi.hoisted(() => ({
  shown: [] as unknown[],
  /** What the person picks; null closes the dialog. */
  pick: null as null | ((content: unknown) => unknown)
}));
vi.mock("./renderer/citation-dialog", () => ({
  openCitationDialog: async (_document: unknown, content: unknown) => {
    dialog.shown.push(content);
    return dialog.pick === null ? null : dialog.pick(content);
  }
}));
beforeEach(() => { dialog.shown.length = 0; dialog.pick = null; });

const marker = (quoteId: string): string => serializeQuoteRef({ quoteId, mode: "normal" });
const partialInline = serializeQuoteRef({ quoteId: "ann:A", mode: "normal", display: "inline", excerpt: { ranges: [[0, 2]], lead: false, tail: true, basis: quoteBasis("新聞は社会を映す") } });
const MAIN = `# 本稿\n\n明治の新聞について述べる。\n\n${marker("ann:A")}\n`;
const CHAPTER = `# 第2章\n\n文中で${partialInline}と書いた。\n\n${marker("ann:B")}\n`;
const INFO: ReadonlyMap<string, QuotationInfo> = new Map([["ann:A", { sourceKey: "source:1", sourceTitle: "明治新聞史", authors: ["山田"], quote: "新聞は社会を映す", page: "p. 12" }]]);

type Content = CitationDialogContent<CitationUse>;

function setup(options: { files?: Record<string, string>; resolve?: QuotationResolver; unreadable?: readonly string[] } = {}) {
  const files: Record<string, string> = { "本稿.md": MAIN, "第2章.md": CHAPTER, ...options.files };
  let active = "本稿.md";
  let cursor = files["本稿.md"]!.indexOf("<!--");
  const handlers = new Map<string, () => Promise<void>>();
  const menus: { location: string; command: string }[] = [];
  const revealed: { start: number; end: number }[] = [];
  const opened: string[] = [];
  const notices: { level: string; message: string }[] = [];
  registerCitationUses({
    document: {} as Document,
    commandRegistry: { register: (command: { id: string }, handler: () => Promise<void>) => { handlers.set(command.id, handler); return () => undefined; } } as never,
    contextMenuRegistry: { register: (entry: { location: string; command: string }) => { menus.push(entry); return () => undefined; } } as never,
    writing: {
      getDocumentState: () => ({ currentText: files[active]! }),
      getSelection: () => ({ start: cursor, end: cursor }),
      revealRange: (range) => { revealed.push(range); return true; }
    },
    project: () => ({
      documents: () => Object.keys(files).map((name) => ({ fileId: name, displayName: name })),
      read: async ({ fileId }) => options.unreadable?.includes(fileId) ? { kind: "error" } : { kind: "ok", text: files[fileId]! },
      open: async (fileId) => { opened.push(fileId); active = fileId; return true; }
    }),
    resolve: options.resolve ?? (async () => INFO),
    reportStatus: (notice) => { notices.push(notice); }
  });
  return {
    files, handlers, menus, revealed, opened, notices,
    moveCursor: (offset: number) => { cursor = offset; },
    run: (id: string) => handlers.get(id)!(),
    content: () => dialog.shown.at(-1) as Content
  };
}

const rows = (content: Content) => content.sections.flatMap((section) => section.rows);
const pickRow = (fileId: string) => (content: unknown): unknown => rows(content as Content).find((row) => row.value.fileId === fileId)!.value;

describe("この引用を使っている文書を探す (CIT-01)", () => {
  it("lists every document and line that uses the quotation at the cursor, with kind and context", async () => {
    const app = setup();
    await app.run("maginalia.citations.findUses");
    expect(rows(app.content()).map((row) => [row.label, row.detail])).toEqual([
      ["本稿.md　5 行目（段落）", "明治の新聞について述べる。 → 〔引用〕"],
      ["第2章.md　3 行目（文中・一部）", "文中で〔引用〕と書いた。"]
    ]);
    expect(app.menus).toContainEqual(expect.objectContaining({ location: "editor.quote-ref", command: "maginalia.citations.findUses" }));
  });
  it("asks for a citation when the cursor line has none", async () => {
    const app = setup();
    app.moveCursor(0);
    await expect(app.run("maginalia.citations.findUses")).rejects.toThrow("引用（QuoteRef）がありません");
    expect(dialog.shown).toEqual([]);
  });
});

describe("opening a listed place (CIT-02)", () => {
  it("opens the document and puts the cursor on the citation", async () => {
    const app = setup();
    dialog.pick = pickRow("第2章.md");
    await app.run("maginalia.citations.findUses");
    const start = CHAPTER.indexOf(partialInline);
    expect(app.opened).toEqual(["第2章.md"]);
    expect(app.revealed).toEqual([{ start, end: start + partialInline.length }]);
  });
  it("finds the same marker again when text was added above it after the list was read", async () => {
    const app = setup();
    const changed = `追記した段落。\n\n${CHAPTER}`;
    dialog.pick = (content) => { app.files["第2章.md"] = changed; return pickRow("第2章.md")(content); };
    await app.run("maginalia.citations.findUses");
    const start = changed.indexOf(partialInline);
    expect(app.revealed).toEqual([{ start, end: start + partialInline.length }]);
  });
  it("says so when the marker is gone after the list was read", async () => {
    const app = setup();
    dialog.pick = (content) => { app.files["第2章.md"] = "# 第2章\n\n引用は消した。本文だけが残っている長い段落。\n".repeat(5); return pickRow("第2章.md")(content); };
    await app.run("maginalia.citations.findUses");
    expect(app.revealed).toEqual([]);
    expect(app.notices.at(-1)).toMatchObject({ level: "warning", message: expect.stringContaining("見つかりませんでした") });
  });
});

describe("Project の引用一覧 (CIT-03)", () => {
  it("groups every citation by source with the count, authors, the start of the quotation and the page", async () => {
    const app = setup();
    await app.run("maginalia.citations.list");
    const content = app.content();
    expect(content.summary).toBe("2 件の文書・3 か所・出典 1 件");
    expect(content.sections[0]).toMatchObject({ heading: "明治新聞史（2 か所）", note: "山田" });
    expect(content.sections[0]!.rows[0]!.detail).toContain("「新聞は社会を映す」 p. 12");
  });
});

describe("what could not be checked (CIT-04)", () => {
  it("lists unreadable documents and keeps quotations that the Shelf does not have", async () => {
    const app = setup({ files: { "消えた.md": marker("ann:C") }, unreadable: ["消えた.md"] });
    await app.run("maginalia.citations.list");
    const content = app.content();
    expect(content.problems).toEqual([expect.stringContaining("「消えた.md」を読めませんでした")]);
    expect(content.sections.at(-1)!.heading).toBe("Shelf に見つからない引用（記録は消していません）（1 か所）");
    expect(rows(content)).toHaveLength(3);
  });
  it("says that the Shelf could not be checked and still lists every citation", async () => {
    const app = setup({ resolve: async () => "unavailable" });
    await app.run("maginalia.citations.list");
    expect(app.content().problems).toEqual([expect.stringContaining("Shelf を確かめられなかった")]);
    expect(rows(app.content())).toHaveLength(3);
    await app.run("maginalia.citations.findUses");
    expect(app.content().problems).toEqual([expect.stringContaining("Shelf を確かめられなかった")]);
    expect(rows(app.content())).toHaveLength(2);
  });
  it("says that the quotation is not in the Shelf when finding its uses", async () => {
    const app = setup({ resolve: async () => new Map() });
    await app.run("maginalia.citations.findUses");
    expect(app.content().problems).toEqual([expect.stringContaining("Shelf に見つかりません")]);
  });
});

describe("module boundary (CIT-05)", () => {
  it("keeps shared code pure and adds only one registration to the renderer entry", () => {
    const shared = path.join(__dirname, "shared");
    for (const file of readdirSync(shared)) {
      expect(readFileSync(path.join(shared, file), "utf8"), file).not.toMatch(/from "electron"|from "node:|\bdocument\.createElement|\bwindow\./u);
    }
    const main = readFileSync(path.resolve(__dirname, "../../renderer/main.ts"), "utf8");
    expect(main.match(/registerCitationUses\(/gu)).toHaveLength(1);
    expect(main.match(/features\/citation-uses\//gu)).toHaveLength(1);
  });
});
