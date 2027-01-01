import { describe, expect, it } from "vitest";
import { DEFAULT_EXPORT_PRESENTATION_SETTINGS } from "../../../export-presentation-settings";
import {
  EMPTY_EXPORT_PRESETS_FILE,
  MAX_EXPORT_PRESETS,
  normalizePresetName,
  parseExportPresetsFile,
  serializeExportPresetsFile,
  validateExportPresetsFile
} from "./preset-schema";

const preset = (id: string, name: string, settings: object = DEFAULT_EXPORT_PRESENTATION_SETTINGS) => ({ id, name, settings });

describe("export presets file (EXP-06, EXP-02, EXP-05)", () => {
  it("round-trips a file and keeps it portable (no machine paths)", () => {
    const file = validateExportPresetsFile({
      version: 1,
      defaultPresetId: "preset-a",
      presets: [preset("preset-a", "卒論", { ...DEFAULT_EXPORT_PRESENTATION_SETTINGS, fontSize: 12 })]
    });
    expect(file).not.toBeNull();
    const text = serializeExportPresetsFile(file!);
    expect(text).not.toMatch(/[A-Z]:\\\\|\/home\/|\/Users\//u);
    const parsed = parseExportPresetsFile(text);
    expect(parsed).toMatchObject({ kind: "ok", dropped: 0 });
    if (parsed.kind !== "ok") throw new Error("unreachable");
    expect(parsed.value.defaultPresetId).toBe("preset-a");
    expect(parsed.value.presets[0]!.settings.fontSize).toBe(12);
  });

  it("drops unreadable presets, fills pre-0.2.4 settings, and clears a dangling default", () => {
    const legacySettings = { paperSize: "B5", orientation: "portrait", paragraphIndent: true, header: { left: "", center: "", right: "" }, pageNumber: true };
    const parsed = parseExportPresetsFile(JSON.stringify({
      version: 1,
      defaultPresetId: "preset-gone",
      presets: [
        preset("preset-ok", "旧形式", legacySettings),
        preset("bad id", "x"),
        preset("preset-ok", "重複"),
        preset("preset-font", "書体", { ...DEFAULT_EXPORT_PRESENTATION_SETTINGS, bodyFont: "C:/fonts/x.ttf" }),
        { id: "preset-noname", name: "   ", settings: DEFAULT_EXPORT_PRESENTATION_SETTINGS }
      ]
    }));
    expect(parsed).toMatchObject({ kind: "ok", dropped: 4 });
    if (parsed.kind !== "ok") throw new Error("unreachable");
    expect(parsed.value.defaultPresetId).toBeNull();
    expect(parsed.value.presets.map((entry) => entry.id)).toEqual(["preset-ok"]);
    expect(parsed.value.presets[0]!.settings.paperSize).toBe("B5");
    expect(parsed.value.presets[0]!.settings.bodyFont).toBe("mincho");
  });

  it("reports corrupt files and files from newer builds", () => {
    expect(parseExportPresetsFile("{not json")).toEqual({ kind: "corrupt" });
    expect(parseExportPresetsFile(JSON.stringify({ version: 1 }))).toEqual({ kind: "corrupt" });
    expect(parseExportPresetsFile(JSON.stringify({ version: 2, presets: [] }))).toEqual({ kind: "unsupported-version", version: 2 });
    expect(parseExportPresetsFile(`\uFEFF${serializeExportPresetsFile(EMPTY_EXPORT_PRESETS_FILE)}`)).toMatchObject({ kind: "ok" });
  });

  it("validates strictly before a save", () => {
    expect(validateExportPresetsFile({ version: 1, defaultPresetId: null, presets: [preset("preset-a", "A"), preset("preset-a", "B")] })).toBeNull();
    expect(validateExportPresetsFile({ version: 1, defaultPresetId: "preset-x", presets: [preset("preset-a", "A")] })).toBeNull();
    expect(validateExportPresetsFile({ version: 1, defaultPresetId: null, presets: [preset("preset-a", "  A  ")] })).toBeNull();
    expect(validateExportPresetsFile({ version: 1, defaultPresetId: null, presets: Array.from({ length: MAX_EXPORT_PRESETS + 1 }, (_, i) => preset(`preset-${i}`, `P${i}`)) })).toBeNull();
    expect(validateExportPresetsFile({ version: 1, defaultPresetId: null, presets: [preset("preset-a", "A", { ...DEFAULT_EXPORT_PRESENTATION_SETTINGS, lineHeight: 9 })] })).toBeNull();
  });

  it("normalises names", () => {
    expect(normalizePresetName("  卒論\n  提出用 ")).toBe("卒論 提出用");
    expect(normalizePresetName("\u0000")).toBeNull();
    expect(normalizePresetName("あ".repeat(80))).toHaveLength(60);
  });
});
