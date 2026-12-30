import { describe, expect, it } from "vitest";
import {
  createQuoteExcerpt,
  insertQuoteRef,
  openDocument,
  parseQuoteRef,
  quoteBasis,
  quoteTextFor,
  serializeQuoteRef,
  type QuoteRef
} from "./index";

// QIN-01..03 (0.2.7, #126): inline display and excerpts in the QuoteRef marker.
const QUOTE = "思想は時代の子であり、時代は思想の母である。しかし両者は等しくない。";

describe("QuoteRef v2 (QIN-01)", () => {
  it("keeps the exact v1 marker for a whole block quotation", () => {
    const marker = serializeQuoteRef({ quoteId: "ann:1", mode: "normal" });
    expect(marker).toBe('<!-- maginalia:quote-ref v1 {"quoteId":"ann:1","mode":"normal"} -->');
    expect(serializeQuoteRef({ quoteId: "ann:1", mode: "normal", display: "block" })).toBe(marker);
  });

  it("round-trips inline display and an excerpt through a v2 marker", () => {
    const excerpt = createQuoteExcerpt(QUOTE, [[0, 8], [23, 31]], { lead: false, tail: true })!;
    const ref: QuoteRef = { quoteId: "ann:1", mode: "normal", display: "inline", excerpt };
    const marker = serializeQuoteRef(ref);
    expect(marker.startsWith("<!-- maginalia:quote-ref v2 ")).toBe(true);
    expect(marker).not.toContain("思想");
    expect(parseQuoteRef(marker)).toEqual(ref);
  });

  it("rejects non-canonical, unknown or invalid v2 payloads", () => {
    const basis = quoteBasis(QUOTE);
    const v2 = (payload: unknown): string => `<!-- maginalia:quote-ref v2 ${JSON.stringify(payload)} -->`;
    expect(parseQuoteRef(v2({ quoteId: "a", mode: "normal" }))).toBeNull();
    expect(parseQuoteRef(v2({ quoteId: "a", mode: "normal", display: "block", excerpt: { ranges: [[0, 1]], lead: false, tail: false, basis } }))).toBeNull();
    expect(parseQuoteRef(v2({ quoteId: "a", mode: "normal", display: "inline", extra: 1 }))).toBeNull();
    expect(parseQuoteRef(v2({ quoteId: "a", mode: "normal", excerpt: { ranges: [[3, 2]], lead: false, tail: false, basis } }))).toBeNull();
    expect(parseQuoteRef(v2({ quoteId: "a", mode: "normal", excerpt: { ranges: [[0, 2], [2, 4]], lead: false, tail: false, basis } }))).toBeNull();
    expect(parseQuoteRef(v2({ quoteId: "a", mode: "normal", excerpt: { ranges: [[0, 999]], lead: false, tail: false, basis } }))).toBeNull();
    expect(parseQuoteRef(v2({ quoteId: "a", mode: "normal", excerpt: { ranges: [[0, 2]], lead: false, tail: false, basis: "x" } }))).toBeNull();
    expect(parseQuoteRef('<!-- maginalia:quote-ref v1 {"quoteId":"a","mode":"normal","display":"inline"} -->')).toBeNull();
    expect(parseQuoteRef('<!-- maginalia:quote-ref v3 {"quoteId":"a","mode":"normal"} -->')).toBeNull();
  });

  it("escapes comment-sensitive characters in the id", () => {
    const marker = serializeQuoteRef({ quoteId: "a-->b", mode: "normal", display: "inline" });
    expect(marker.indexOf("-->")).toBe(marker.length - 3);
    expect(parseQuoteRef(marker)?.quoteId).toBe("a-->b");
  });
});

describe("excerpt text (QIN-02)", () => {
  it("joins ranges with （中略） and adds （前略）（後略）", () => {
    const second = QUOTE.indexOf("しかし");
    const excerpt = createQuoteExcerpt(QUOTE, [[second, second + 7], [0, 7]], { lead: true, tail: true })!;
    expect(quoteTextFor(QUOTE, { quoteId: "a", mode: "normal", excerpt })).toEqual({ kind: "text", text: "（前略）思想は時代の子（中略）しかし両者は等（後略）" });
  });

  it("merges touching or overlapping ranges so no elision is hidden", () => {
    const excerpt = createQuoteExcerpt(QUOTE, [[0, 4], [4, 8], [6, 10]], { lead: false, tail: false })!;
    expect(excerpt.ranges).toEqual([[0, 10]]);
  });

  it("returns null for nothing or the whole quotation without lead/tail", () => {
    expect(createQuoteExcerpt(QUOTE, [], { lead: false, tail: false })).toBeNull();
    expect(createQuoteExcerpt(QUOTE, [[5, 5]], { lead: false, tail: false })).toBeNull();
    expect(createQuoteExcerpt(QUOTE, [[0, QUOTE.length]], { lead: false, tail: false })).toBeNull();
  });

  it("reports a stale excerpt when the Shelf text changed instead of guessing", () => {
    const excerpt = createQuoteExcerpt(QUOTE, [[0, 8]], { lead: false, tail: true })!;
    const result = quoteTextFor(`${QUOTE}追記`, { quoteId: "a", mode: "normal", excerpt });
    expect(result.kind).toBe("stale");
    expect(quoteTextFor(QUOTE, { quoteId: "a", mode: "normal" })).toEqual({ kind: "text", text: QUOTE });
  });
});

describe("inline insertion (QIN-03)", () => {
  it("puts an inline QuoteRef exactly at the cursor, a block one in its own paragraph", () => {
    const state = openDocument({ documentId: "d", displayName: "d.md", text: "彼は言う。と書いた。" });
    const inline = insertQuoteRef(state, { documentId: "d", start: 5, end: 5 }, { quoteId: "a", mode: "normal", display: "inline" });
    expect(inline.kind).toBe("inserted");
    if (inline.kind !== "inserted") return;
    expect(inline.state.currentText).toBe(`彼は言う。${serializeQuoteRef({ quoteId: "a", mode: "normal", display: "inline" })}と書いた。`);
    const block = insertQuoteRef(state, { documentId: "d", start: 5, end: 5 }, { quoteId: "a", mode: "normal" });
    expect(block.kind === "inserted" && block.state.currentText.includes("\n\n<!-- maginalia:quote-ref v1")).toBe(true);
  });
});
