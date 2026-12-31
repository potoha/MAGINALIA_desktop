import { describe, expect, it } from "vitest";
import { adaptBookSource, type IsbnBookSource } from "@maginalia/source-core";
import { serializeQuoteRef } from "@maginalia/writing-core";
import type { ReviewerQuotation } from "../../reviewer-ipc";
import type { ResolvedQuoteRef } from "../../reviewer-resolution";
import { renderResolvedMarkdown, markdownHeadingOffsets } from "../../renderer/export-renderer";
import { REFERENCE_LIST_MARKER_END, REFERENCE_LIST_MARKER_START } from "../../renderer/reference-list";
import {
  createExportPresentationSettings,
  isExportPresentationSettings
} from "../../export-presentation-settings";
import {
  fullCitation,
  isCitationNotation,
  planCitationNotations,
  yearOf,
  type CitationOccurrence
} from "./shared/notation";

function occ(sourceKey: string, offset: number, overrides: Partial<CitationOccurrence> = {}): CitationOccurrence {
  const base: Record<string, CitationOccurrence> = {
    a: { sourceKey: "a", authors: ["山田太郎"], title: "近代の文体", publisher: "岩波書店", publishedDate: "2020-04", pageLabel: "12", offset: 0 },
    b: { sourceKey: "b", authors: ["佐藤花子"], title: "読むことの歴史", publisher: "みすず書房", publishedDate: "2015", pageLabel: "3", offset: 0 },
    c: { sourceKey: "c", authors: ["山田太郎"], title: "近代の語彙", publisher: "岩波書店", publishedDate: "2020", pageLabel: "8", offset: 0 }
  };
  return { ...base[sourceKey]!, offset, ...overrides };
}

describe("citation notation plan (CNT-01, CNT-02, CNT-03, CNT-04, CNT-05)", () => {
  it("CNT-02: first occurrence is the full form; later ones are short (author-date)", () => {
    const plan = planCitationNotations([occ("a", 0), occ("b", 10), occ("a", 20, { pageLabel: "30" })], { notation: "author-date" });
    expect(plan.map((item) => item.text)).toEqual([
      "（山田太郎『近代の文体』岩波書店、2020年、p.12）",
      "（佐藤花子『読むことの歴史』みすず書房、2015年、p.3）",
      "（山田太郎 2020、p.30）"
    ]);
    expect(plan.map((item) => item.form)).toEqual(["full", "full", "short"]);
  });

  it("CNT-03: 前掲方式 uses 著者、前掲書", () => {
    const plan = planCitationNotations([occ("a", 0), occ("b", 10), occ("a", 20, { pageLabel: "30" })], { notation: "ibid" });
    expect(plan[2]!.text).toBe("（山田太郎、前掲書、p.30）");
    const untitledAuthor = planCitationNotations([occ("a", 0, { authors: [] }), occ("b", 5), occ("a", 9, { authors: [] })], { notation: "ibid" });
    expect(untitledAuthor[2]!.text).toBe("（『近代の文体』、前掲、p.12）");
  });

  it("CNT-04: author-date never uses 同上 (D-CNT-06); the same source right after stays 著者 年", () => {
    const plan = planCitationNotations([occ("a", 0), occ("a", 10), occ("a", 20, { pageLabel: "13" })], { notation: "author-date" });
    expect(plan.map((item) => item.text)).toEqual([
      "（山田太郎『近代の文体』岩波書店、2020年、p.12）",
      "（山田太郎 2020、p.12）",
      "（山田太郎 2020、p.13）"
    ]);
    expect(plan.some((item) => item.form === "ibid")).toBe(false);
  });

  it("CNT-04: in 前掲方式 the same source right after is 同上, page dropped when equal; a heading in between resets it", () => {
    const plan = planCitationNotations([occ("a", 0), occ("a", 10), occ("a", 20, { pageLabel: "13" })], { notation: "ibid" });
    expect(plan.map((item) => item.text)).toEqual([
      "（山田太郎『近代の文体』岩波書店、2020年、p.12）",
      "（同上）",
      "（同上、p.13）"
    ]);
    const afterHeading = planCitationNotations([occ("a", 0), occ("a", 50)], { notation: "ibid", headingOffsets: [30] });
    expect(afterHeading[1]!.text).toBe("（山田太郎、前掲書、p.12）");
  });

  it("CNT-02: same author and year are told apart as 2020a / 2020b in the order they appear", () => {
    const plan = planCitationNotations([occ("c", 0), occ("a", 5), occ("c", 10), occ("a", 15)], { notation: "author-date" });
    expect(plan[2]!.text).toBe("（山田太郎 2020a、p.8）");
    expect(plan[3]!.text).toBe("（山田太郎 2020b、p.12）");
  });

  it("CNT-05: reordering the text re-plans the forms", () => {
    const forward = planCitationNotations([occ("a", 0), occ("b", 10), occ("a", 20)], { notation: "author-date" });
    const swapped = planCitationNotations([occ("a", 0), occ("b", 10), occ("a", 20)].reverse(), { notation: "author-date" });
    expect(forward[0]!.form).toBe("full");
    expect(swapped.map((item) => item.form)).toEqual(["full", "full", "short"]);
  });

  it("full notation never shortens; missing fields are skipped; no year falls back to name + title", () => {
    const plan = planCitationNotations([occ("a", 0), occ("a", 5)], { notation: "full" });
    expect(plan.every((item) => item.form === "full")).toBe(true);
    expect(fullCitation(occ("a", 0, { publisher: "", publishedDate: "", pageLabel: "" }))).toBe("（山田太郎『近代の文体』）");
    expect(fullCitation(occ("a", 0, { authors: [], title: "", publisher: "", publishedDate: "", pageLabel: "" }))).toBe("");
    const noYear = planCitationNotations([occ("a", 0, { publishedDate: "" }), occ("b", 3), occ("a", 6, { publishedDate: "" })], { notation: "author-date" });
    expect(noYear[2]!.text).toBe("（山田太郎『近代の文体』、p.12）");
    expect(planCitationNotations([occ("a", 0, { authors: ["A", "B"] }), occ("b", 3), occ("a", 6, { authors: ["A", "B"] })], { notation: "author-date" })[2]!.text)
      .toBe("（Aほか 2020、p.12）");
  });

  it("CNT-02: a later occurrence of a work without an author is named by 『題』", () => {
    const plan = planCitationNotations([occ("a", 0, { authors: [] }), occ("b", 3), occ("a", 6, { authors: [] })], { notation: "author-date" });
    expect(plan[2]!.text).toBe("（『近代の文体』 2020、p.12）");
  });

  it("reads the year from stored dates, including full-width digits", () => {
    expect(yearOf("2020-04-01")).toBe("2020");
    expect(yearOf("２０１９年")).toBe("2019");
    expect(yearOf("不明")).toBe("");
    expect(isCitationNotation("ibid")).toBe(true);
    expect(isCitationNotation("chicago")).toBe(false);
  });
});

describe("settings (CNT-06)", () => {
  it("keeps older saved settings valid and rejects an unknown notation", () => {
    const old = { paperSize: "A4", orientation: "portrait", paragraphIndent: true, pageNumber: true, header: { left: "", center: "", right: "" } };
    expect(isExportPresentationSettings(old)).toBe(true);
    expect(createExportPresentationSettings(old).citationNotation).toBe("author-date");
    expect(isExportPresentationSettings({ ...old, citationNotation: "chicago" })).toBe(false);
    expect(() => createExportPresentationSettings({ citationNotation: "chicago" })).toThrow(RangeError);
    expect(createExportPresentationSettings({ citationNotation: "ibid" }).citationNotation).toBe("ibid");
  });
});

const sourceA = adaptBookSource({ isbn13: "9780306406157", title: "開かれた作品", authors: ["ウンベルト・エーコ"], publisher: "青土社", publishedDate: "1990" }) as IsbnBookSource;
const sourceB = adaptBookSource({ isbn13: "9780134685991", title: "第二の本", authors: ["第二著者"], publisher: "出版社", publishedDate: "2001" }) as IsbnBookSource;

function quotation(annotationId: string, pageLabel: string, source: IsbnBookSource): ReviewerQuotation {
  return {
    annotationId, captureId: `c-${annotationId}`, pageId: `p-${annotationId}`, sourcePageId: "sp",
    isbn13: source.identifiers.isbn13, title: source.title ?? "", authors: [...source.authors],
    quote: `本文${annotationId}`, pageLabel, comment: "", reviewState: "APPROVED", reviewedAtMs: 1
  };
}

function resolveAll(text: string, items: readonly { id: string; page: string; source: IsbnBookSource; inline?: boolean }[]): ResolvedQuoteRef[] {
  return items.map((item) => {
    const quoteRef = item.inline
      ? { quoteId: item.id, mode: "normal" as const, display: "inline" as const }
      : { quoteId: item.id, mode: "normal" as const };
    const markerText = serializeQuoteRef(quoteRef);
    const offset = text.indexOf(markerText);
    return { occurrence: { offset, marker: markerText, quoteRef }, quoteRef, quotation: quotation(item.id, item.page, item.source), source: item.source };
  });
}

function render(text: string, items: Parameters<typeof resolveAll>[1], notation?: "author-date" | "ibid" | "full") {
  const resolved = resolveAll(text, items).sort((l, r) => l.occurrence.offset - r.occurrence.offset);
  const result = renderResolvedMarkdown(
    { documentId: "d", revision: 1, currentText: text },
    { kind: "resolved", sources: [sourceA, sourceB], resolved, unresolved: [] },
    notation === undefined ? {} : { citationNotation: notation }
  );
  if (result.kind !== "rendered") throw new Error(result.message);
  return result.text;
}

describe("export renderer integration (CNT-01, CNT-05)", () => {
  const m = (id: string, inline = false) => serializeQuoteRef(inline ? { quoteId: id, mode: "normal", display: "inline" } : { quoteId: id, mode: "normal" });

  it("re-derives the notation on every export from the order in the composed text", () => {
    const chapter1 = `## 第一章\n\n本文 ${m("q1", true)} と ${m("q2", true)}。\n\n`;
    const chapter2 = `## 第二章\n\n本文 ${m("q3", true)}。\n\n`;
    const items = [
      { id: "q1", page: "10", source: sourceA, inline: true },
      { id: "q2", page: "11", source: sourceA, inline: true },
      { id: "q3", page: "5", source: sourceB, inline: true }
    ];
    const forward = render(`# 題\n\n${chapter1}${chapter2}`, items, "ibid");
    expect(forward).toContain("「本文q1」（ウンベルト・エーコ『開かれた作品』青土社、1990年、p.10）");
    expect(forward).toContain("「本文q2」（同上、p.11）");
    expect(forward).toContain("「本文q3」（第二著者『第二の本』出版社、2001年、p.5）");

    // 章を並べ替える：第二章が先に来ても、出てきた順に初出が付く。
    const reordered = render(`# 題\n\n${chapter2}${chapter1}`, items, "ibid");
    expect(reordered).toContain("「本文q3」（第二著者『第二の本』出版社、2001年、p.5）");
    expect(reordered).toContain("「本文q1」（ウンベルト・エーコ『開かれた作品』青土社、1990年、p.10）");
    expect(reordered).toContain("「本文q2」（同上、p.11）");
  });

  it("uses the short form after another source, and never writes back to the source text", () => {
    const text = `${m("q1")}\n\n${m("q3")}\n\n${m("q2")}\n`;
    const items = [
      { id: "q1", page: "10", source: sourceA },
      { id: "q3", page: "5", source: sourceB },
      { id: "q2", page: "11", source: sourceA }
    ];
    const before = text;
    expect(render(text, items, "author-date")).toContain("> 本文q2\n\n（ウンベルト・エーコ 1990、p.11）");
    expect(render(text, items, "ibid")).toContain("（ウンベルト・エーコ、前掲書、p.11）");
    expect(render(text, items, "full")).toContain("> 本文q2\n\n（ウンベルト・エーコ『開かれた作品』青土社、1990年、p.11）");
    expect(text).toBe(before);
  });

  it("CNT-01: the reference list is the same whatever the notation", () => {
    const text = `${m("q1")}\n\n${m("q3")}\n\n${m("q2")}\n\n## 参考文献\n\n${REFERENCE_LIST_MARKER_START}\n${REFERENCE_LIST_MARKER_END}\n`;
    const items = [
      { id: "q1", page: "10", source: sourceA },
      { id: "q3", page: "5", source: sourceB },
      { id: "q2", page: "11", source: sourceA }
    ];
    const list = (notation: "author-date" | "ibid" | "full") => render(text, items, notation).split("## 参考文献")[1];
    expect(list("author-date")).toContain("開かれた作品");
    expect(list("ibid")).toBe(list("author-date"));
    expect(list("full")).toBe(list("author-date"));
  });

  it("finds heading lines outside fenced code only", () => {
    const text = "# A\n```\n# not\n```\n## B\n";
    expect(markdownHeadingOffsets(text)).toEqual([0, text.indexOf("## B")]);
  });
});
