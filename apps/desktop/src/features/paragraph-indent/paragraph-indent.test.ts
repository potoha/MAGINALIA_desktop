import { describe, expect, it } from "vitest";
import { NO_INDENT_MARKER, isBodyParagraphLine, paragraphStartAt, startsWithNoIndent, stripNoIndent, toggleNoIndentAt } from "./shared/no-indent";
import { createExportDocumentModel } from "../../renderer/export-document-model";
import { renderExportDocumentHtml } from "../export-pdf/shared/export-html";
import { createExportPresentationSettings } from "../../export-presentation-settings";
import { noIndentDocxParagraph } from "../../export-docx";
import { NO_INDENT_COMMAND, NO_INDENT_MENU } from "./manifest";
import { COMMAND_READINGS } from "../../renderer/command-readings";

const apply = (text: string, caret: number): string => {
  const edit = toggleNoIndentAt(text, caret);
  if (edit === null) return text;
  return text.slice(0, edit.start) + edit.replacement + text.slice(edit.end);
};

describe("この段落は字下げしない (EDT-15)", () => {
  it("toggles the marker at the start of the paragraph that holds the caret", () => {
    const text = "一段落目。\n\n二段落目の一行目\n二行目。\r\n\r\n三段落目。";
    const caret = text.indexOf("二行目") + 1;
    expect(paragraphStartAt(text, caret)).toBe(text.indexOf("二段落目"));
    const once = apply(text, caret);
    expect(once).toBe(text.replace("二段落目", `${NO_INDENT_MARKER}二段落目`));
    expect(apply(once, once.indexOf("二行目"))).toBe(text);
    expect(apply("\uFEFF本文", 2)).toBe("\uFEFF<<本文");
    expect(apply("<< 本文", 4)).toBe("本文"); // the one space after a hand-typed << is part of the mark
  });

  it("refuses headings, lists, quotations, tables, blank lines and marker-only lines", () => {
    for (const line of ["# 見出し", "- 項目", "1. 項目", "> 引用", "| a | b |", "```", "", '<!-- maginalia:quote-ref v1 {"quoteId":"q"} -->']) {
      expect(isBodyParagraphLine(line), line).toBe(false);
    }
    expect(isBodyParagraphLine('<!-- maginalia:quote-ref v2 {"quoteId":"q","display":"inline"} -->と述べている。')).toBe(true);
    expect(toggleNoIndentAt("# 見出し\n", 1)).toBeNull();
    expect(toggleNoIndentAt("本文\n\n\n", 5)).toBeNull();
  });

  it("is `<<` at the paragraph start, typed by hand or by the command, and removed without touching the rest", () => {
    expect(NO_INDENT_MARKER).toBe("<<");
    expect(startsWithNoIndent("<<本文")).toBe(true);
    expect(startsWithNoIndent("<< 本文")).toBe(true);
    expect(startsWithNoIndent("<<<矢印")).toBe(false);
    expect(startsWithNoIndent("本文<<")).toBe(false);
    expect(stripNoIndent("<< 本文\n")).toBe("本文\n");
    expect(stripNoIndent("<<本文 << 続き\n")).toBe("本文 << 続き\n");
  });

  it("keeps that paragraph flush in the PDF/preview HTML and never prints the marker", () => {
    const html = renderExportDocumentHtml(createExportDocumentModel("一段落目。\n\n<<と述べている。\n\n文中の << はそのまま。\n"), createExportPresentationSettings({ paragraphIndent: true }));
    expect(html).toContain('<p class="body-paragraph">一段落目。</p>');
    expect(html).toContain('<p class="body-paragraph no-indent">と述べている。</p>');
    expect(html).toContain('<p class="body-paragraph">文中の &lt;&lt; はそのまま。</p>');
    expect(html).toContain(".body-paragraph.no-indent { text-indent: 0; }");
  });

  it("wraps that paragraph in a No Indent fenced div for DOCX", () => {
    expect(noIndentDocxParagraph("と述べている。\n")).toBe('::: {custom-style="No Indent"}\nと述べている。\n:::\n');
    expect(noIndentDocxParagraph("一行目\r\n二行目\r\n")).toBe('::: {custom-style="No Indent"}\r\n一行目\r\n二行目\r\n:::\r\n');
  });

  it("is on the caret and selection menus and reachable by reading", () => {
    expect(NO_INDENT_MENU.map((entry) => entry.location)).toEqual(["editor.caret", "editor.selection"]);
    expect(COMMAND_READINGS[NO_INDENT_COMMAND.id]).toContain("じさげしない");
  });
});
