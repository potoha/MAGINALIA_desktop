// 仕様: WBN-04
import { describe, expect, it } from "vitest";
import { buildFunctionIndex, type FunctionIndexSource, type IndexCommand } from "./function-index";

function source(all: IndexCommand[], disabledIds: string[] = []): FunctionIndexSource {
  return { listAll: () => all, listEnabled: () => all.filter((c) => !disabledIds.includes(c.id)) };
}

const ALL: IndexCommand[] = [
  { id: "maginalia.editor.bold", title: "太字" },
  { id: "maginalia.editor.italic", title: "斜体" },
  { id: "maginalia.document.save", title: "保存" },
  { id: "maginalia.document.close", title: "閉じる" },
  { id: "maginalia.settings.open", title: "設定を開く", category: "設定" },
  { id: "maginalia.hidden.thing", title: "内部", visibility: "internal" },
  { id: "maginalia.zzz.unknown", title: "未知" },
  { id: "maginalia.document.untitled", title: "" }
];

describe("buildFunctionIndex", () => {
  const groups = buildFunctionIndex(source(ALL, ["maginalia.document.close"]));
  const items = groups.flatMap((g) => g.items);

  it("lists every public command and omits internal ones", () => {
    const publicIds = ALL.filter((c) => c.visibility !== "internal").map((c) => c.id).sort();
    expect(items.map((i) => i.id).sort()).toEqual(publicIds);
    expect(items.some((i) => i.id === "maginalia.hidden.thing")).toBe(false);
  });

  it("marks commands whose when is false as disabled", () => {
    expect(items.find((i) => i.id === "maginalia.document.close")?.enabled).toBe(false);
    expect(items.find((i) => i.id === "maginalia.document.save")?.enabled).toBe(true);
  });

  it("has no duplicate ids even if the source repeats one", () => {
    const dup = buildFunctionIndex(source([...ALL, ALL[0]!]));
    const ids = dup.flatMap((g) => g.items.map((i) => i.id));
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("groups by category, else by segment label, else その他", () => {
    const byLabel = new Map(groups.map((g) => [g.label, g.items.map((i) => i.id)]));
    expect(byLabel.get("編集")).toEqual(expect.arrayContaining(["maginalia.editor.bold", "maginalia.editor.italic"]));
    expect(byLabel.get("設定")).toEqual(["maginalia.settings.open"]);
    expect(byLabel.get("その他")).toEqual(["maginalia.zzz.unknown"]);
  });

  it("puts the groups, and the commands in each, in the order of their Japanese names, not of the menus (WBN-04)", () => {
    const mixed = buildFunctionIndex(source([
      { id: "maginalia.a.one", title: "さがす", category: "うえ" },
      { id: "maginalia.a.two", title: "かえる", category: "うえ" },
      { id: "maginalia.a.three", title: "ひらく", category: "あいだ" }
    ]));
    expect(mixed.map((group) => [group.label, ...group.items.map((item) => item.label)])).toEqual([["あいだ", "ひらく"], ["うえ", "かえる", "さがす"]]);
  });

  it("falls back to the id when the title is empty and sorts stably", () => {
    expect(items.find((i) => i.id === "maginalia.document.untitled")?.label).toBe("maginalia.document.untitled");
    expect(buildFunctionIndex(source([...ALL].reverse(), ["maginalia.document.close"]))).toEqual(groups);
  });
});
