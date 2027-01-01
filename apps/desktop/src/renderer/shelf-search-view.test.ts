// 仕様: SLF-01
import { describe, expect, it, vi } from "vitest";
import type { CanonicalShelfSearchReference } from "../shelf-ipc";
import {
  createShelfSourceUrlElement,
  DEFAULT_CANONICAL_SHELF_SEARCH_FIELDS,
  filterCanonicalShelfResults,
} from "./shelf-search-view";

const withUrl: CanonicalShelfSearchReference = {
  annotationId: "ann:01ARZ3NDEKTSV4RRFFQ69G5FAV",
  sourceId: "book:01ARZ3NDEKTSV4RRFFQ69G0000",
  quote: "Collector quote text",
  title: "Web source",
  authors: [],
  url: "https://example.com/distinctive-path",
};

const withoutUrl: CanonicalShelfSearchReference = {
  annotationId: "ann:01ARZ3NDEKTSV4RRFFQ69G5FAW",
  sourceId: "isbn:9780306406157",
  quote: "Legacy quote text",
  title: "Print source",
  authors: [],
};

describe("canonical Shelf search presentation", () => {
  it("includes URL in the default field set and filters URL-only, quote-only, and combined searches", () => {
    expect(DEFAULT_CANONICAL_SHELF_SEARCH_FIELDS).toContain("url");

    expect(filterCanonicalShelfResults([withUrl, withoutUrl], "distinctive-path", new Set(["url"])))
      .toEqual([withUrl]);
    expect(filterCanonicalShelfResults([withUrl, withoutUrl], "Collector quote", new Set(["quote"])))
      .toEqual([withUrl]);
    expect(filterCanonicalShelfResults([withUrl, withoutUrl], "distinctive-path", new Set(["url", "quote"])))
      .toEqual([withUrl]);
    expect(filterCanonicalShelfResults([withUrl, withoutUrl], "distinctive-path", new Set(["quote"])))
      .toEqual([]);
    expect(filterCanonicalShelfResults([withUrl, withoutUrl], "", new Set(["url"])))
      .toEqual([withUrl, withoutUrl]);
  });

  it("keeps what the main process matched: NFKC like main, and annotation or source ids (#116, FIX-01)", () => {
    // Full-width Latin typed through an IME matches the half-width quote (main normalises with NFKC too).
    expect(filterCanonicalShelfResults([withUrl, withoutUrl], "ＣＯＬＬＥＣＴＯＲ", new Set(["quote"]))).toEqual([withUrl]);
    // Half-width kana matches full-width kana.
    const kana: CanonicalShelfSearchReference = { ...withoutUrl, annotationId: "ann:kana", quote: "カタカナの引用" };
    expect(filterCanonicalShelfResults([kana], "ｶﾀｶﾅ", new Set(["quote"]))).toEqual([kana]);
    // An id match is kept whatever fields are chosen.
    expect(filterCanonicalShelfResults([withUrl, withoutUrl], "9780306406157", new Set(["quote"]))).toEqual([withoutUrl]);
    expect(filterCanonicalShelfResults([withUrl, withoutUrl], "5FAV", new Set(["title"]))).toEqual([withUrl]);
  });

  it("narrows to each chosen field alone (SLF-01)", () => {
    const record: CanonicalShelfSearchReference = {
      ...withoutUrl, annotationId: "ann:fields", sourceId: "src", quote: "alpha", privateMemo: "bravo",
      title: "charlie", authors: ["delta"], page: 77, url: "https://example.com/echo",
    };
    const terms = { quote: "alpha", privateMemo: "bravo", title: "charlie", authors: "delta", page: "77", url: "echo" } as const;
    for (const field of DEFAULT_CANONICAL_SHELF_SEARCH_FIELDS) {
      const others = new Set(DEFAULT_CANONICAL_SHELF_SEARCH_FIELDS.filter((other) => other !== field));
      expect(filterCanonicalShelfResults([record], terms[field], new Set([field]))).toEqual([record]);
      expect(filterCanonicalShelfResults([record], terms[field], others)).toEqual([]);
    }
  });

  it("renders an optional URL as text and omits it for records without provenance", () => {
    const span = { className: "", textContent: "" };
    const document = { createElement: vi.fn(() => span) } as unknown as Document;

    const rendered = createShelfSourceUrlElement(withUrl.url, document);
    expect(rendered).toBe(span);
    expect(rendered).toMatchObject({ className: "shelf-source-url", textContent: `URL: ${withUrl.url}` });
    expect(document.createElement).toHaveBeenCalledWith("span");
    expect(createShelfSourceUrlElement(withoutUrl.url, document)).toBeNull();
    expect(document.createElement).toHaveBeenCalledTimes(1);
  });
});
