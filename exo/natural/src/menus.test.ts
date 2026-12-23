import { describe, expect, it } from "vitest";
import { MENU_NAMES, menuFor } from "./menus";

describe("natural menu bar", () => {
  it("puts every category under one of the five menus", () => {
    expect(menuFor("Document")).toBe("ファイル");
    expect(menuFor("Editor")).toBe("編集");
    expect(menuFor("挿入")).toBe("挿入");
    expect(menuFor("画面")).toBe("表示");
    expect(menuFor("設定")).toBe("ヘルプ");
    expect(menuFor(undefined)).toBe("ヘルプ");
    for (const category of ["Project", "Shelf", "View", "Mods"]) expect(MENU_NAMES).toContain(menuFor(category));
  });
});
