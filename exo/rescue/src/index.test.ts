import { describe, expect, it } from "vitest";
import { RESCUE_MODS_COMMAND_ID, RESCUE_SWITCH_COMMAND_ID, rescueReasonOf, rescueReasonText } from "./index";

describe("exo/rescue", () => {
  it("maps the reason core hands over, and falls back to a generic line", () => {
    expect(rescueReasonOf("failed")).toBe("failed");
    expect(rescueReasonOf("version")).toBe("version");
    expect(rescueReasonOf("key")).toBe("key");
    expect(rescueReasonOf(undefined)).toBe("unknown");
    expect(rescueReasonOf("anything-else")).toBe("unknown");
    for (const reason of ["failed", "version", "key", "unknown"] as const) {
      expect(rescueReasonText(reason).length).toBeGreaterThan(0);
    }
    expect(rescueReasonText("key")).toContain("Ctrl+Shift+Alt+R");
  });

  it("reaches the screen switcher and Mod management through commands only", () => {
    expect(RESCUE_SWITCH_COMMAND_ID).toBe("exo.switch");
    expect(RESCUE_MODS_COMMAND_ID).toBe("maginalia.mods.manage");
  });
});
