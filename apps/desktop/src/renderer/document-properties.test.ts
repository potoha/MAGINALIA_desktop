// 仕様: BED-07
import { describe, expect, it } from "vitest";

import {
  applyDocumentProperties,
  findFrontMatterBoundary,
  projectMarkdownBody,
  readDocumentProperties,
  scanFrontMatter,
  type ApplyDocumentPropertiesResult,
  type DocumentProperties,
} from "./document-properties";

const defaultProperties: DocumentProperties = { title: "New title", type: "draft", author: "未田3字", tags: ["俳句", "受容美学"], created: "2026-10-04" };

function apply(source: string, result: ApplyDocumentPropertiesResult): string {
  expect(result.kind).toBe("applied");
  if (result.kind !== "applied") return source;
  return `${source.slice(0, result.edit.start)}${result.edit.replacement}${source.slice(result.edit.end)}`;
}

describe("front matter source boundary", () => {
  it("retains original BOM and CRLF offsets for the body projection", () => {
    const source = "\uFEFF---\r\ntitle: Test\r\n---\r\n\r\n# Test\r\n本文\r\n";
    const boundary = findFrontMatterBoundary(source);
    expect(boundary?.bodyStart).toBe(source.indexOf("# Test") - 2);
    expect(boundary?.lineEnding).toBe("\r\n");
    expect(projectMarkdownBody(source)).toEqual({ body: "\r\n# Test\r\n本文\r\n", start: source.indexOf("# Test") - 2 });
  });

  it("accepts an ellipsis closing marker", () => {
    expect(projectMarkdownBody("---\ntitle: Test\n...\n# Test\n")).toEqual({ body: "# Test\n", start: 20 });
  });

  it("distinguishes an unterminated opener from no front matter without hiding source", () => {
    const source = "---\ntype: draft\ntitle: [\n# Heading\n本文\n";
    expect(scanFrontMatter(source)).toEqual({ kind: "unterminated", openingStart: 0 });
    expect(projectMarkdownBody(source)).toEqual({ body: source, start: 0 });
    expect(readDocumentProperties(source, "notes.md")).toMatchObject({
      kind: "invalid",
      boundary: undefined,
      message: "Metadata front matter is not closed. Open raw source to repair it."
    });
    expect(applyDocumentProperties(source, "notes.md", defaultProperties, { allowBody: true })).toMatchObject({ kind: "invalid" });
    expect(scanFrontMatter("# Notes\ntext\n")).toEqual({ kind: "none" });
  });

  it("fails closed for an unterminated BOM and CRLF front matter opener", () => {
    const source = "\uFEFF---\r\ntitle: Test\r\n\r\n本文\r\n";
    expect(scanFrontMatter(source)).toEqual({ kind: "unterminated", openingStart: 1 });
    expect(readDocumentProperties(source, "notes.md")).toMatchObject({ kind: "invalid", boundary: undefined });
    expect(projectMarkdownBody(source)).toEqual({ body: source, start: 0 });
  });
});

describe("document properties", () => {
  it("reads supported values without altering unknown metadata", () => {
    const source = "---\n# retained comment\ntype: draft\ntitle: Old\ncustom-field: keep-me\nnested:\n  hello: world\n---\n\n# Old\n本文\n";
    const state = readDocumentProperties(source, "old.md");
    expect(state.kind).toBe("ready");
    if (state.kind === "ready") expect(state.properties).toMatchObject({ title: "Old", type: "draft" });
    const result = applyDocumentProperties(source, "old.md", { ...defaultProperties, title: "New" }, { allowBody: true });
    const next = apply(source, result);
    expect(next).toContain("custom-field: keep-me");
    expect(next).toContain("nested:\n  hello: world");
    expect(next).toContain("# retained comment");
    expect(next).toContain("author: 未田3字");
    expect(next).toContain("created: 2026-10-04");
    expect(next).toContain("# New\n本文\n");
  });

  it("creates front matter only when a no-front-matter document is applied", () => {
    const source = "# Notes\ntext\n";
    expect(readDocumentProperties(source, "Notes.md")).toMatchObject({ kind: "ready", boundary: undefined });
    const next = apply(source, applyDocumentProperties(source, "Notes.md", { ...defaultProperties, title: "Notes", author: "", tags: [], created: "" }, { allowBody: true }));
    expect(next).toBe("---\ntype: draft\ntitle: Notes\n---\n\n# Notes\ntext\n");
  });

  it("fails closed for malformed YAML and complex supported values", () => {
    expect(readDocumentProperties("---\ntitle: [\ntype: draft\n---\n# Test\n", "test.md").kind).toBe("invalid");
    expect(readDocumentProperties("---\ntitle: Old\ncopy: *missing\n---\n# Test\n", "test.md").kind).toBe("invalid");
    expect(readDocumentProperties("---\nauthor:\n  name: Someone\n---\n# Test\n", "test.md").kind).toBe("raw-only");
    expect(readDocumentProperties("---\ntags:\n  research:\n    - one\n---\n# Test\n", "test.md").kind).toBe("raw-only");
    expect(readDocumentProperties(`---\ntitle: ${"x".repeat(241)}\n---\n# Test\n`, "test.md").kind).toBe("raw-only");
  });

  it("preserves BOM, CRLF, and body bytes while changing supported fields", () => {
    const source = "\uFEFF---\r\ntype: draft\r\ntitle: Old\r\n---\r\n\r\n# Different heading\r\n表 | 値\r\n";
    const next = apply(source, applyDocumentProperties(source, "old.md", { ...defaultProperties, title: "New" }, { allowBody: true }));
    expect(next.startsWith("\uFEFF---\r\n")).toBe(true);
    expect(next.replace(/\r\n/gu, "")).not.toContain("\n");
    expect(next.endsWith("# Different heading\r\n表 | 値\r\n")).toBe(true);
  });

  it("synchronizes only a first H1 exactly matching the prior metadata title", () => {
    const matching = "---\ntype: draft\ntitle: Old\n---\n\n# Old\ntext\n";
    const different = "---\ntype: draft\ntitle: Old\n---\n\n# Deliberately different\ntext\n";
    const matchingNext = apply(matching, applyDocumentProperties(matching, "x.md", defaultProperties, { allowBody: true }));
    const differentNext = apply(different, applyDocumentProperties(different, "x.md", defaultProperties, { allowBody: true }));
    expect(matchingNext).toContain("# New title\n");
    expect(differentNext).toContain("# Deliberately different\n");
  });

  it("never mistakes a fenced-code comment for the first H1", () => {
    const source = "---\ntype: draft\ntitle: Old\n---\n\n```markdown\n# Old\n```\n\n# Old\n";
    const next = apply(source, applyDocumentProperties(source, "x.md", defaultProperties, { allowBody: true }));
    expect(next).toContain("```markdown\n# Old\n```");
    expect(next.endsWith("# New title\n")).toBe(true);
  });

  it("trims empty tags but preserves their order and Unicode", () => {
    const source = "---\ntype: other\ntitle: Test\n---\n\n# Test\n";
    const next = apply(source, applyDocumentProperties(source, "x.md", { ...defaultProperties, tags: ["  一  ", "", "二", "一"] }, { allowBody: true }));
    expect(next).toContain("tags:\n  - 一\n  - 二\n  - 一\n");
  });

  it("does not allow a loose Workdesk document to become body", () => {
    const source = "---\ntype: memo\ntitle: Test\n---\n\n# Test\n";
    expect(applyDocumentProperties(source, "x.md", { ...defaultProperties, type: "body" }, { allowBody: false })).toMatchObject({ kind: "invalid" });
  });

  it("preserves pipe, QuoteRef, and table body content exactly", () => {
    const source = "---\ntype: draft\ntitle: Old\n---\n\n# Different\n[@ann:01H]\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n";
    const next = apply(source, applyDocumentProperties(source, "x.md", defaultProperties, { allowBody: true }));
    expect(next.slice(next.indexOf("# Different"))).toBe(source.slice(source.indexOf("# Different")));
  });

  const RICH = [
    "# 先頭のメモ",
    "title:   Old  # 題名のメモ",
    "type: draft",
    "aliases: [a,  b]",
    "items:",
    "- 一",
    "-   二",
    "",
    "tags: [古い, 印]",
    "custom:    'x'      # 離れたメモ",
    "long: >-",
    "  たたむ",
    "  文",
    "nested: {a: 1,b: 2}",
    "created: 2026-10-04"
  ];
  const old: DocumentProperties = { title: "Old", type: "draft", author: "", tags: ["古い", "印"], created: "2026-10-04" };

  it.each([["LF", "\n", ""], ["CRLF and a BOM", "\r\n", "\uFEFF"]])("changes only the lines of the properties that change, with %s (BED-07)", (_name, eol, bom) => {
    const file = (lines: readonly string[]): string => `${bom}---${eol}${lines.join(eol)}${eol}---${eol}${eol}# 別の見出し${eol}本文${eol}`;
    const source = file(RICH);
    const edited = (change: Partial<DocumentProperties>): string => apply(source, applyDocumentProperties(source, "old.md", { ...old, ...change }, { allowBody: true }));
    const replaced = (from: string, to: string): string => file(RICH.map((line) => (line === from ? to : line)));

    expect(applyDocumentProperties(source, "old.md", old, { allowBody: true }).kind).toBe("unchanged");
    expect(edited({ title: "新しい: 題" })).toBe(replaced("title:   Old  # 題名のメモ", 'title: "新しい: 題"  # 題名のメモ'));
    expect(edited({ type: "memo" })).toBe(replaced("type: draft", "type: memo"));
    expect(edited({ tags: ["新しい"] })).toBe(replaced("tags: [古い, 印]", "tags: [新しい]"));
    expect(edited({ tags: [] })).toBe(file(RICH.filter((line) => !line.startsWith("tags"))));
    expect(edited({ created: "" })).toBe(file(RICH.filter((line) => !line.startsWith("created"))));
    expect(edited({ author: "私" })).toBe(file([...RICH, "author: 私"]));
  });

  it("keeps quotes, block lists, empty values and comments around what it changes (BED-07)", () => {
    const source = "---\ntitle: \"Old\"\nauthor: # だれ\ntags:\n- a\n- b\n# 次の項目のメモ\nx: 1\n...\n本文\n";
    const result = applyDocumentProperties(source, "old.md", { title: "New", type: "other", author: "私", tags: ["c"], created: "" }, { allowBody: true });
    expect(apply(source, result)).toBe("---\ntitle: \"New\"\nauthor: 私 # だれ\ntags:\n  - c\n# 次の項目のメモ\nx: 1\ntype: other\n...\n本文\n");
  });

  it.each([
    ["an empty tag", 'tags:\n  - ""\n'],
    ["a tag with outer spaces", 'tags: ["春 ", 秋]\n'],
    ["a quoted tag above a comment", 'tags:\n  - "春 "\n  # 季語\n  - 秋\n'],
    ["a tag ending in a full-width space", "tags:\n  - 春\u3000\n"]
  ])("leaves the tags alone when only the title changes, with %s (BED-07)", (_name, tags) => {
    const source = `---\ntitle: Old\ntype: draft\n${tags}---\n本文\n`;
    const state = readDocumentProperties(source, "old.md");
    if (state.kind !== "ready") throw new Error(state.kind);
    const result = applyDocumentProperties(source, "old.md", { ...state.properties, title: "New" }, { allowBody: true });
    expect(apply(source, result)).toBe(source.replace("title: Old", "title: New"));
  });

  it("keeps a full-width space outside the value it replaces out of the result (BED-07)", () => {
    const source = "---\ntitle: Old\u3000\ntype: draft\n---\n本文\n";
    const result = applyDocumentProperties(source, "old.md", { ...old, title: "New", tags: [], created: "" }, { allowBody: true });
    expect(apply(source, result)).toBe("---\ntitle: New\ntype: draft\n---\n本文\n");
  });

  it.each([
    ["an alias to the value that changes", "title: &t Old\ncopy: *t\n", { title: "New" }],
    ["a document written as {…}", "{title: Old, x: 1}\n", { title: "New" }],
    ["a comment between a key and its list", "title: Old\ntype: draft\ntags: # 一覧\n  - a\n", { tags: ["b"] }],
    ["a comment between a key and its value", "title: Old\ntype: draft\nauthor: # だれ\n  山田\n", { author: "私" }],
    ["a comment on a block text header", "title: >- # メモ\n  Old\ntype: draft\n", { title: "New" }],
    ["a comment on an empty list that gets items", "title: Old\ntype: draft\ntags: # メモ\n", { tags: ["x", "y"] }],
    ["a tag written before the key that is removed", "x: 1\n!!str author: y\nz: 2\n", { author: "" }]
  ])("changes nothing and says so for %s (BED-07)", (_name, yaml, change) => {
    const source = `---\n${yaml}---\n本文\n`;
    const state = readDocumentProperties(source, "old.md");
    if (state.kind !== "ready") throw new Error(state.kind);
    expect(applyDocumentProperties(source, "old.md", { ...state.properties, ...change }, { allowBody: true })).toEqual({ kind: "invalid", message: expect.stringContaining("ソースコード") });
  });
});
