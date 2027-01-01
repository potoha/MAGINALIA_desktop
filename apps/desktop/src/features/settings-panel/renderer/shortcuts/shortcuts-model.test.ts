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

// SET-09.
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
  it("does not match on the description or category", () => {
    expect(matchesCommandQuery({ ...SAVE, category: "ファイル" } as never, "ファイル")).toBe(false);
  });
  it("matches the current chord in the stored and the displayed form, not the default", () => {
    const bound = { ...SAVE, keybinding: "Mod+Shift+F9", defaultKeybinding: "Mod+K" };
    const display = (binding: string) => binding.replace("Mod", "Ctrl");
    expect(matchesCommandQuery(bound, "Mod+Shift+F9")).toBe(true);
    expect(matchesCommandQuery(bound, "mod+shift+f9", display)).toBe(true);
    expect(matchesCommandQuery(bound, "Ctrl+Shift+F9", display)).toBe(true);
    expect(matchesCommandQuery(bound, "Ctrl+Shift+F9")).toBe(false);
    expect(matchesCommandQuery(bound, "Ctrl+K", display)).toBe(false);
    expect(matchesCommandQuery({ ...SAVE, keybinding: null }, "Ctrl", display)).toBe(false);
    expect(filterCommandEntries([bound, OPEN], "Ctrl+Shift+F9", display)).toEqual([bound]);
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
