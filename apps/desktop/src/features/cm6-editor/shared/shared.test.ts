import { Text } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { createEditorPreferenceStore, DEFAULT_EDITOR_PREFERENCES, restoreEditorPreferences } from "./editor-preferences";
import { decideCommitPair } from "./japanese-pairs";
import { detectLineEnding, posToText, textToPos } from "./offsets";
import { outlineDepths } from "./outline-indent";

describe("outline depths (EDT-06)", () => {
  it("indents headings by level - 1 and their body by level", () => {
    expect(outlineDepths(["前置き", "# 一", "本文", "## 一・一", "本文", "### 深い", "本文", "## 一・二", "本文", "# 二", "本文"]))
      .toEqual([0, 0, 1, 1, 2, 2, 3, 1, 2, 0, 1]);
  });

  it("ignores # inside fenced code and front matter", () => {
    expect(outlineDepths(["---", "title: x", "---", "# 見出し", "```", "# コメント", "```", "本文"]))
      .toEqual([0, 0, 0, 0, 1, 1, 1, 1]);
    expect(outlineDepths(["#タグ", "#### 四", "本文"])).toEqual([0, 3, 4]);
  });
});

describe("Japanese pair decisions (EDT-05)", () => {
  it("inserts the closer after a committed opener", () => {
    expect(decideCommitPair("「", "", false)).toEqual({ kind: "insert-closer", closer: "」" });
    expect(decideCommitPair("「あいう", "", false)).toEqual({ kind: "insert-closer", closer: "」" });
    expect(decideCommitPair("『", "", false)).toEqual({ kind: "insert-closer", closer: "』" });
  });

  it("does nothing when the closer is already committed or the text is ordinary", () => {
    expect(decideCommitPair("「あ」", "", false)).toEqual({ kind: "none" });
    expect(decideCommitPair("漢字", "", false)).toEqual({ kind: "none" });
    expect(decideCommitPair("", "", false)).toEqual({ kind: "none" });
  });

  it("drops a typed closer that duplicates an auto-inserted one", () => {
    expect(decideCommitPair("」", "」", true)).toEqual({ kind: "skip-closer" });
    expect(decideCommitPair("」", "」", false)).toEqual({ kind: "none" });
  });
});

describe("offset mapping (EDT-01)", () => {
  const table = (text: string) => {
    const doc = Text.of(text.replace(/\r\n|\r/gu, "\n").split("\n"));
    const starts: number[] = [];
    for (let line = 1; line <= doc.lines; line += 1) starts.push(doc.line(line).from);
    return { doc, starts };
  };

  it("detects the majority line ending", () => {
    expect(detectLineEnding("a\r\nb\r\nc\n")).toBe("\r\n");
    expect(detectLineEnding("a\nb")).toBe("\n");
    expect(detectLineEnding("abc")).toBe("\n");
    expect(detectLineEnding("a\rb\rc")).toBe("\r");
  });

  it("round-trips offsets in a CRLF document with a BOM", () => {
    const file = "﻿あい\r\nう\r\n\r\nえお";
    const { doc, starts } = table(file.slice(1));
    for (let pos = 0; pos <= doc.length; pos += 1) {
      const offset = posToText(pos, doc.lineAt(pos).number - 1, 2, true);
      expect(textToPos(offset, { starts }, 2, true)).toBe(pos);
      // The character at the mapped offset is the same character.
      if (pos < doc.length && doc.sliceString(pos, pos + 1) !== "\n") expect(file[offset]).toBe(doc.sliceString(pos, pos + 1));
    }
    expect(posToText(doc.length, doc.lines - 1, 2, true)).toBe(file.length);
  });

  it("is the identity for LF documents", () => {
    const { starts } = table("a\nb");
    expect(textToPos(2, { starts }, 1, false)).toBe(2);
    expect(posToText(2, 1, 1, false)).toBe(2);
  });
});

describe("editor preferences (EDT-09)", () => {
  it("drops the engine choice of older versions (Monaco was removed, #72), keeps the rest and survives corrupt data", () => {
    expect(restoreEditorPreferences(null)).toEqual(DEFAULT_EDITOR_PREFERENCES);
    expect(restoreEditorPreferences({ version: 1, engine: "monaco", livePreview: false, outlineIndent: true }))
      .toEqual({ version: 1, livePreview: false, outlineIndent: true });
    expect(restoreEditorPreferences({ version: 2, livePreview: false })).toEqual(DEFAULT_EDITOR_PREFERENCES);
    expect(restoreEditorPreferences({ version: 1, livePreview: false, outlineIndent: "x" }))
      .toEqual({ version: 1, livePreview: false, outlineIndent: true });
  });

  it("stores and loads through the storage", () => {
    const values = new Map<string, string>();
    const store = createEditorPreferenceStore({ getItem: (key) => values.get(key) ?? null, setItem: (key, value) => { values.set(key, value); } });
    expect(store.save({ ...DEFAULT_EDITOR_PREFERENCES, livePreview: false })).toBe(true);
    expect(store.load().livePreview).toBe(false);
    expect(createEditorPreferenceStore(undefined).save(DEFAULT_EDITOR_PREFERENCES)).toBe(false);
  });
});
