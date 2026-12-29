// 仕様: WBN-04
import { describe, expect, it } from "vitest";
import type { ExoCommandDescriptor } from "@maginalia/exo-protocol";
import { MENU_NAMES, functionGroups, isClassicOnly, placeOf } from "./functions";

const place = (id: string, category?: string) => { const found = placeOf({ id, category }); return `${found.menu}/${found.group}`; };
const exoWith = (all: readonly Partial<ExoCommandDescriptor>[], enabled: readonly string[]) => ({
  commands: { list: (options?: { includeDisabled?: boolean }) => (options?.includeDisabled === true ? all : all.filter((entry) => enabled.includes(entry.id!))) as readonly ExoCommandDescriptor[] }
}) as unknown as Parameters<typeof functionGroups>[0];

describe("where a function stands", () => {
  it("finds the menu and the group by the id, the special case before the general one", () => {
    expect(place("maginalia.document.save")).toBe("ファイル/文書");
    expect(place("maginalia.document.exportPdf")).toBe("ファイル/書き出し");
    expect(place("maginalia.editor.toggleBold")).toBe("編集/書式");
    expect(place("maginalia.editor.insertTable")).toBe("挿入/画像・リンク・表");
    expect(place("maginalia.settings.open")).toBe("ファイル/設定");
    expect(place("natural.layout.save")).toBe("表示/配置");
    expect(place("exo.switch")).toBe("表示/画面の形");
  });

  it("does not take a longer word for the same id", () => {
    expect(place("maginalia.exportPreset.open")).toBe("ファイル/書き出し");
    expect(place("maginalia.linker.open", "道具")).toBe("ヘルプ/道具");
  });

  it("puts what it does not know (a Mod) under its own category", () => {
    expect(place("someone.mod.count", "数える")).toBe("ヘルプ/数える");
    expect(place("someone.mod.count", " ")).toBe("ヘルプ/MOD の機能");
  });
});

describe("the list of functions", () => {
  const all = [
    { id: "natural.functions.show", title: "機能の一覧を開く" },
    { id: "maginalia.view.toggleActivityBar", title: "Toggle", when: "screen.classic" },
    { id: "maginalia.project.open", title: "開く" },
    { id: "maginalia.document.save", title: "保存" }
  ];

  it("has every command once, in the order of the menus, and marks what cannot be used now", () => {
    const groups = functionGroups(exoWith(all, ["maginalia.project.open", "natural.functions.show"]));
    expect(groups.map((group) => [group.menu, group.group, group.entries.map((entry) => [entry.id, entry.disabled])])).toEqual([
      ["ファイル", "文書", [["maginalia.document.save", true]]],
      ["ファイル", "Project", [["maginalia.project.open", false]]],
      ["ヘルプ", "使い方", [["natural.functions.show", false]]]
    ]);
    for (const group of groups) expect(MENU_NAMES).toContain(group.menu);
  });

  it("leaves out only what core marks as the classic screen's own", () => {
    expect(isClassicOnly({ when: "screen.classic && project.active" })).toBe(true);
    expect(isClassicOnly({ when: "project.active" })).toBe(false);
    expect(isClassicOnly({ when: "!screen.classic" })).toBe(false);
    expect(isClassicOnly({})).toBe(false);
  });
});
