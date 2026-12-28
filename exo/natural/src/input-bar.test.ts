import { describe, expect, it } from "vitest";
import { FALLBACK_PALETTE_SHORTCUT, INPUT_BAR_ARIA_LABEL, INPUT_BAR_LABEL, PALETTE_COMMAND_ID, paletteShortcutText } from "./input-bar";

describe("exo/natural input bar", () => {
  it("shows the effective shortcut, or the documented default when unbound", () => {
    expect(paletteShortcutText("Ctrl+Shift+P")).toBe("Ctrl+Shift+P");
    expect(paletteShortcutText(null)).toBe(FALLBACK_PALETTE_SHORTCUT);
    expect(paletteShortcutText(undefined)).toBe(FALLBACK_PALETTE_SHORTCUT);
    expect(paletteShortcutText("   ")).toBe(FALLBACK_PALETTE_SHORTCUT);
  });

  it("is labelled in Japanese with an accessible name (no icon-only control)", () => {
    expect(INPUT_BAR_LABEL).toMatch(/[ぁ-んァ-ン一-龥]/u);
    expect(INPUT_BAR_ARIA_LABEL).toBe("コマンドパレットを開く");
    expect(PALETTE_COMMAND_ID).toBe("maginalia.workbench.showCommandPalette");
  });
});
