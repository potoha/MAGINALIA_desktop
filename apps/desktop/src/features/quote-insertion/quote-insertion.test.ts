import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createQuoteExcerpt, serializeQuoteRef } from "@maginalia/writing-core";
import { QUOTE_INSERTION_COMMANDS, QUOTE_INSERTION_MENU } from "./manifest";
import { INLINE_QUOTE_LIMIT, displayedQuoteLength, excerptedQuoteRef, findQuoteRefAt, initialRanges, isTooLongForInline, planReplaceQuoteRef, planToggleDisplay, previewExcerptText } from "./shared/plan";
import { renderResolvedQuote } from "../../renderer/export-renderer";
import { createPreviewQuoteMap } from "../../renderer/markdown-renderer";

const srcRoot = path.resolve(__dirname, "../..");
const QUOTE = "思想は時代の子であり、時代は思想の母である。";
const block = serializeQuoteRef({ quoteId: "ann:1", mode: "normal" });
const inline = serializeQuoteRef({ quoteId: "ann:1", mode: "normal", display: "inline" });

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? files(full) : [full];
  }).filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts"));
}

function resolvedItem(marker: string, quoteRef: Parameters<typeof serializeQuoteRef>[0]) {
  return {
    occurrence: { offset: 0, marker, quoteRef },
    quoteRef,
    quotation: { annotationId: "ann:1", captureId: "", pageId: "", sourcePageId: null, isbn13: "9780000000002", title: "近代日本の思想", authors: ["山田太郎"], quote: QUOTE, pageLabel: "42", comment: "", reviewState: "CANONICAL", reviewedAtMs: null },
    source: { id: "book:1", type: "book", authors: ["山田太郎"], title: "近代日本の思想" }
  } as never;
}

describe("quotation insertion module (QIN-06)", () => {
  it("is an independent module registered by one call", () => {
    for (const file of files(__dirname)) {
      const text = readFileSync(file, "utf8");
      expect(text, file).not.toMatch(/from "electron"|from "node:/u);
      if (file.includes(`${path.sep}shared${path.sep}`)) expect(text, file).not.toMatch(/\bdocument\.|from "@codemirror|from "monaco/u);
    }
    const main = readFileSync(path.join(srcRoot, "renderer/main.ts"), "utf8");
    expect(main.match(/registerQuoteInsertion\(/gu)).toHaveLength(1);
  });

  it("command ids are namespaced and menu entries point at them", () => {
    const ids = QUOTE_INSERTION_COMMANDS.map((command) => command.id);
    for (const id of ids) expect(id).toMatch(/^maginalia\.quote\.[a-zA-Z]+$/u);
    for (const entry of QUOTE_INSERTION_MENU) expect(ids).toContain(entry.command);
  });
});

describe("toggle display (QIN-03)", () => {
  it("finds the marker under the cursor", () => {
    const text = `前の段落\n\n${block}\n\n後`;
    expect(findQuoteRefAt(text, text.indexOf(block) + 3)?.quoteRef.quoteId).toBe("ann:1");
    expect(findQuoteRefAt(text, 1)).toBeNull();
  });

  it("block -> inline rewrites only the marker; inline -> block gives it its own paragraph", () => {
    const text = `前の段落\n\n${block}\n\n後`;
    const toInline = planToggleDisplay(text, text.indexOf(block))!;
    expect(toInline.replacement).toBe(inline);
    expect(toInline.range).toEqual({ start: text.indexOf(block), end: text.indexOf(block) + block.length });
    const sentence = `彼は${inline}と言う。`;
    const toBlock = planToggleDisplay(sentence, 3)!;
    expect(toBlock.replacement).toBe(`\n\n${block}\n\n`);
  });

  it("keeps an excerpt when toggling", () => {
    const excerpt = createQuoteExcerpt(QUOTE, [[0, 5]], { lead: false, tail: true })!;
    const marker = serializeQuoteRef({ quoteId: "ann:1", mode: "normal", excerpt });
    const plan = planToggleDisplay(marker, 0)!;
    expect(plan.replacement).toBe(serializeQuoteRef({ quoteId: "ann:1", mode: "normal", display: "inline", excerpt }));
  });
});

describe("showing inline quotations and excerpts (QIN-02, QIN-04)", () => {
  it("previews the excerpt text", () => {
    const excerpt = createQuoteExcerpt(QUOTE, [[0, 5], [11, 16]], { lead: false, tail: true })!;
    expect(previewExcerptText(QUOTE, { quoteId: "a", mode: "normal", excerpt })).toBe("思想は時代（中略）時代は思想（後略）");
  });

  it("exports an inline QuoteRef as 「…」（出典） inside the sentence and an excerpt as a block", () => {
    expect(renderResolvedQuote(resolvedItem(inline, { quoteId: "ann:1", mode: "normal", display: "inline" }))).toBe("「思想は時代の子であり、時代は思想の母である。」（山田太郎『近代日本の思想』、p.42）");
    const excerpt = createQuoteExcerpt(QUOTE, [[0, 5]], { lead: false, tail: true })!;
    const ref = { quoteId: "ann:1", mode: "normal" as const, excerpt };
    expect(renderResolvedQuote(resolvedItem(serializeQuoteRef(ref), ref))).toBe("> 思想は時代（後略）\n\n（山田太郎『近代日本の思想』、p.42）");
  });

  it("names the source as author, title and page (EDT-04, EDT-11)", () => {
    const ref = { quoteId: "ann:1", mode: "normal" as const };
    const marker = serializeQuoteRef(ref);
    expect(createPreviewQuoteMap([resolvedItem(marker, ref)], []).get(marker)?.provenance).toBe("山田太郎、『近代日本の思想』、p.42");
  });

  it("the preview map carries the display and the excerpt text", () => {
    const excerpt = createQuoteExcerpt(QUOTE, [[0, 5]], { lead: true, tail: false })!;
    const ref = { quoteId: "ann:1", mode: "normal" as const, display: "inline" as const, excerpt };
    const marker = serializeQuoteRef(ref);
    const map = createPreviewQuoteMap([resolvedItem(marker, ref)], []);
    expect(map.get(marker)).toMatchObject({ state: "resolved", display: "inline", text: "（前略）思想は時代" });
    const stale = createPreviewQuoteMap([], [{ occurrence: { offset: 0, marker, quoteRef: ref }, quoteRef: ref, code: "excerpt-stale" } as never]);
    expect(stale.get(marker)?.reason).toContain("引用元の文が変わった");
  });
});

describe("length-based inline to block (QIN-07, D-QIN-06)", () => {
  it("counts the text the reader sees, in code points", () => {
    expect(displayedQuoteLength("𠮷野家の文", { quoteId: "a", mode: "normal" })).toBe(5);
  });

  it("keeps short quotations inline and sends long ones to a paragraph", () => {
    const short = "あ".repeat(INLINE_QUOTE_LIMIT);
    const long = "あ".repeat(INLINE_QUOTE_LIMIT + 1);
    expect(isTooLongForInline(short, { quoteId: "a", mode: "normal" })).toBe(false);
    expect(isTooLongForInline(long, { quoteId: "a", mode: "normal" })).toBe(true);
  });

  it("measures an excerpt by its own length, not the whole quotation", () => {
    const quote = "あ".repeat(300);
    const excerpt = createQuoteExcerpt(quote, [[0, 20]], { lead: false, tail: true });
    expect(excerpt).not.toBeNull();
    expect(isTooLongForInline(quote, { quoteId: "a", mode: "normal", display: "inline", excerpt: excerpt! })).toBe(false);
  });

  it("the one-click inline command checks the length before inserting", () => {
    const source = readFileSync(path.resolve(__dirname, "renderer/register.ts"), "utf8");
    expect(source).toContain("isTooLongForInline(quotation.quote");
  });
});

describe("cutting a part out of a quotation already in the manuscript (0.2.15, QIN-08)", () => {
  it("rewrites a whole block quotation to an inline excerpt and back to the plain v1 marker", () => {
    const text = `本文。\n\n${block}\n\n続き。\n`;
    const found = findQuoteRefAt(text, text.indexOf(block) + 3)!;
    const excerpt = createQuoteExcerpt(QUOTE, [[0, 5]], { lead: false, tail: true })!;
    const toInline = planReplaceQuoteRef(text, found, excerptedQuoteRef("ann:1", "inline", excerpt))!;
    const next = text.slice(0, toInline.range.start) + toInline.replacement + text.slice(toInline.range.end);
    const marker = findQuoteRefAt(next, toInline.range.start)!;
    expect(marker.quoteRef).toEqual({ quoteId: "ann:1", mode: "normal", display: "inline", excerpt });
    expect(previewExcerptText(QUOTE, marker.quoteRef)).toBe("思想は時代（後略）");
    const back = planReplaceQuoteRef(next, marker, excerptedQuoteRef("ann:1", "block", undefined))!;
    expect(back.replacement).toContain(block);
  });

  it("never rewrites a different quotation", () => {
    const found = findQuoteRefAt(block, 0)!;
    expect(planReplaceQuoteRef(block, found, excerptedQuoteRef("ann:2", "block", undefined))).toBeNull();
  });

  it("prefills the earlier ranges only while the Shelf text is the same", () => {
    const excerpt = createQuoteExcerpt(QUOTE, [[0, 5], [11, 16]], { lead: false, tail: true })!;
    const ref = excerptedQuoteRef("ann:1", "block", excerpt);
    expect(initialRanges(QUOTE, ref)).toEqual([[0, 5], [11, 16]]);
    expect(initialRanges(`${QUOTE}追記`, ref)).toEqual([]);
    expect(initialRanges(QUOTE, excerptedQuoteRef("ann:1", "block", undefined))).toEqual([]);
  });

  it("is a palette command and a quotation context-menu entry", () => {
    const command = QUOTE_INSERTION_COMMANDS.find((entry) => entry.id === "maginalia.quote.excerptAtCursor")!;
    expect(command.title).toBe("この引用から一部を切り出す…");
    expect(command.keywords).toContain("切り出す");
    expect(command.when).toBe("editor.hasQuoteRef");
    expect(QUOTE_INSERTION_MENU.some((entry) => entry.command === command.id && entry.location === "editor.quote-ref")).toBe(true);
  });
});
