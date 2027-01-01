import { describe, expect, it } from "vitest";
import { panelWindowTitle, workWindowTitle } from "./titles";

// NWN-11: the titles of child windows.
describe("child window titles", () => {
  it("names a panel window after its panels", () => {
    expect(panelWindowTitle(["本棚", "注と引用"])).toBe("本棚・注と引用 — MAGINALIA");
    expect(panelWindowTitle([])).toBe("MAGINALIA");
  });

  it("names the work windows, the export one with the open document", () => {
    expect(workWindowTitle("export", "論文.md")).toBe("書き出し：論文.md — MAGINALIA");
    expect(workWindowTitle("export")).toBe("書き出し — MAGINALIA");
    expect(workWindowTitle("reviewer", "論文.md")).toBe("レビュワー — MAGINALIA");
    expect(workWindowTitle("settings")).toBe("設定 — MAGINALIA");
    expect(workWindowTitle("mods")).toBe("MOD 管理 — MAGINALIA");
  });
});
