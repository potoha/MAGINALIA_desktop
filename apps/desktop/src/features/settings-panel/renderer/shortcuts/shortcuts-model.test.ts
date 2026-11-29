import { describe, expect, it } from "vitest";
import {
  describeCollisionNotice,
  describeConflict,
  describeRejection,
  filterCommandEntries,
  matchesCommandQuery,
  normalizeSearchText
} from "./shortcuts-model";

const SAVE = { commandId: "maginalia.document.save", title: "保存" };
const OPEN = { commandId: "maginalia.document.openFile", title: "ファイルを開く" };

describe("normalizeSearchText", () => {
  it("lower-cases, trims and applies NFKC", () => {
    expect(normalizeSearchText("  ＳＡｖｅ ")).toBe("save");
  });
  it("folds katakana (full and half width) to hiragana", () => {
    expect(normalizeSearchText("ファイル")).toBe("ふぁいる");
    expect(normalizeSearchText("ﾌｧｲﾙ")).toBe("ふぁいる");
  });
  it("leaves kanji and punctuation alone", () => {
    expect(normalizeSearchText("保存.")).toBe("保存.");
  });
});

describe("matchesCommandQuery / filterCommandEntries (SET-09 b)", () => {
  it("matches a part of the title or of the id", () => {
    expect(matchesCommandQuery(SAVE, "存")).toBe(true);
    expect(matchesCommandQuery(SAVE, "document.sa")).toBe(true);
    expect(matchesCommandQuery(SAVE, "open")).toBe(false);
  });
  it("matches every command for an empty or blank query", () => {
    expect(filterCommandEntries([SAVE, OPEN], "")).toHaveLength(2);
    expect(filterCommandEntries([SAVE, OPEN], "   ")).toHaveLength(2);
  });
  it("finds a katakana title from hiragana input", () => {
    expect(filterCommandEntries([SAVE, OPEN], "ふぁいる")).toEqual([OPEN]);
  });
  it("does not match on the description, category or chord (name and id only)", () => {
    expect(matchesCommandQuery({ ...SAVE, category: "ファイル" } as never, "ファイル")).toBe(false);
  });
});

describe("messages", () => {
  it("explains every rejection reason in Japanese", () => {
    for (const reason of ["reserved-keybinding", "invalid-keybinding", "storage-unavailable", "command-not-found", "command-internal"] as const) {
      expect(describeRejection(reason).length).toBeGreaterThan(5);
    }
  });
  it("names the target and the commands that lose the chord", () => {
    const set = describeConflict({ kind: "set", targetTitle: "A", binding: "Ctrl+S", otherTitles: ["B", "C"] });
    expect(set).toContain("Ctrl+S");
    expect(set).toContain("「A」");
    expect(set).toContain("「B、C」");
    expect(describeConflict({ kind: "reset", targetTitle: "A", binding: "Ctrl+S", otherTitles: ["B"] })).toContain("既定の Ctrl+S");
  });
  it("describes the three collision resolutions", () => {
    const titleOf = (id: string) => `[${id}]`;
    const format = (binding: string) => binding;
    expect(describeCollisionNotice({ kind: "duplicate-override", commandId: "a", keybinding: "Mod+K", keptCommandId: "b" }, titleOf, format)).toContain("[b] と重複");
    expect(describeCollisionNotice({ kind: "reserved-override", commandId: "a", keybinding: "Mod+K" }, titleOf, format)).toContain("予約されている");
    expect(describeCollisionNotice({ kind: "default-shadowed", commandId: "a", keybinding: "Mod+K", keptCommandId: "b" }, titleOf, format)).toContain("無効になっています");
  });
});
