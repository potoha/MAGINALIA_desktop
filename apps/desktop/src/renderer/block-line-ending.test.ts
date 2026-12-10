import { describe, expect, it } from "vitest";
import { insertMarkdownTable } from "./markdown-table-commands";
import { insertSyncedBlockMarker } from "./synced-block";

describe("block insertion keeps the document's line ending (review #10)", () => {
  it("inserts a table into a CRLF document with CRLF only and no extra blank line", () => {
    const text = "first\r\n\r\nsecond\r\n";
    const at = "first\r\n\r\n".length;
    const { replacement } = insertMarkdownTable(text, at, at);
    expect(replacement).not.toMatch(/(^|[^\r])\n/u);
    expect(replacement.startsWith("|")).toBe(true);
    expect(replacement.endsWith("|  |\r\n\r\n")).toBe(true);
  });

  it("pads a synced block with CRLF in a CRLF document", () => {
    const text = "first\r\nsecond";
    const at = "first\r\n".length;
    const { replacement } = insertSyncedBlockMarker(text, at, at, "notes/a.md");
    expect(replacement.startsWith("\r\n<!--")).toBe(true);
    expect(replacement.endsWith("-->\r\n\r\n")).toBe(true);
  });

  it("still uses LF in an LF document", () => {
    const text = "first\n\nsecond\n";
    const at = "first\n\n".length;
    expect(insertMarkdownTable(text, at, at).replacement).toBe("| Column 1 | Column 2 |\n| --- | --- |\n|  |  |\n\n");
  });
});
