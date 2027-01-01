import { describe, expect, it } from "vitest";

import {
  DEFAULT_EXPORT_PRESENTATION_SETTINGS,
  EXPORT_ORIENTATIONS,
  EXPORT_PAPER_SIZES,
  EXPORT_FONT_FAMILIES,
  createExportPresentationSettings,
  effectiveNoteFormat,
  isExportPresentationSettings,
  isExportOrientation,
  isExportPaperSize
} from "./export-presentation-settings";

describe("ExportPresentationSettings", () => {
  it("provides the 0.2.4 defaults (EXP-05, CNT-06)", () => {
    expect(DEFAULT_EXPORT_PRESENTATION_SETTINGS).toEqual({
      paperSize: "A4",
      orientation: "portrait",
      paragraphIndent: true,
      header: { left: "", center: "", right: "" },
      pageNumber: true,
      margins: { top: 25, right: 22, bottom: 25, left: 22 },
      bodyFont: "mincho",
      headingFont: "gothic",
      fontSize: 10.5,
      lineHeight: 1.7,
      writingMode: "horizontal",
      columns: 1,
      citationNotation: "author-date",
      notePlacement: "end",
      noteSectionLevel: 2,
      noteFormat: false,
      headNoteShare: 20,
      footNoteShare: 20,
      headNoteFontSize: 8,
      footNoteFontSize: 8,
      noteRule: true,
      headingNumbers: true,
      headingNumberSeparator: "-"
    });
  });

  // NTF-02: the switch and the ranges.
  it("keeps the note format apart until it is switched on (NTF)", () => {
    const own = { headNoteShare: 10, footNoteShare: 35, headNoteFontSize: 7, footNoteFontSize: 9, noteRule: false };
    expect(effectiveNoteFormat(createExportPresentationSettings(own))).toEqual(effectiveNoteFormat(DEFAULT_EXPORT_PRESENTATION_SETTINGS));
    expect(effectiveNoteFormat(createExportPresentationSettings({ ...own, noteFormat: true }))).toMatchObject({ headShare: 10, footShare: 35, headFontSize: 7, footFontSize: 9, rule: false });
    for (const wrong of [{ headNoteShare: 4 }, { footNoteShare: 41 }, { headNoteFontSize: 4 }, { footNoteFontSize: 17 }]) {
      expect(() => createExportPresentationSettings(wrong)).toThrow(RangeError);
    }
    expect(() => createExportPresentationSettings({ noteFormat: "true" })).toThrow(TypeError);
  });

  // SYN-12: the accepted places and heading levels.
  it("accepts the three places of the notes and heading levels 1 to 6 (SYN-12)", () => {
    expect(createExportPresentationSettings({ notePlacement: "section", noteSectionLevel: 6 })).toMatchObject({ notePlacement: "section", noteSectionLevel: 6 });
    expect(() => createExportPresentationSettings({ notePlacement: "margin" })).toThrow(RangeError);
    for (const noteSectionLevel of [0, 7, "2"]) expect(() => createExportPresentationSettings({ noteSectionLevel })).toThrow(RangeError);
    expect(isExportPresentationSettings({ ...DEFAULT_EXPORT_PRESENTATION_SETTINGS, notePlacement: undefined, noteSectionLevel: undefined })).toBe(true);
    expect(isExportPresentationSettings({ ...DEFAULT_EXPORT_PRESENTATION_SETTINGS, noteSectionLevel: 7 })).toBe(false);
  });

  it("accepts vertical writing and 1 to 3 columns only (EXP-10, EXP-11)", () => {
    expect(createExportPresentationSettings({ writingMode: "vertical", columns: 2 })).toMatchObject({ writingMode: "vertical", columns: 2 });
    expect(() => createExportPresentationSettings({ writingMode: "tategaki" })).toThrow(RangeError);
    expect(() => createExportPresentationSettings({ columns: 4 })).toThrow(RangeError);
    expect(() => createExportPresentationSettings({ columns: 1.5 })).toThrow(RangeError);
  });

  it("accepts settings saved before 0.2.4 and fills the new fields with defaults", () => {
    const legacy = {
      paperSize: "B5",
      orientation: "portrait",
      paragraphIndent: false,
      header: { left: "旧", center: "", right: "" },
      pageNumber: true
    };
    expect(isExportPresentationSettings(legacy)).toBe(true);
    const settings = createExportPresentationSettings(legacy);
    expect(settings.paperSize).toBe("B5");
    expect(settings.margins).toEqual(DEFAULT_EXPORT_PRESENTATION_SETTINGS.margins);
    expect(settings.bodyFont).toBe("mincho");
    expect(settings.fontSize).toBe(10.5);
  });

  it("validates margins, fonts, size and line height (EXP-01, EXP-02, EXP-03)", () => {
    const settings = createExportPresentationSettings({
      margins: { top: 30, left: 35 },
      bodyFont: "biz-ud-mincho",
      headingFont: "biz-ud-gothic",
      fontSize: 12,
      lineHeight: 2
    });
    expect(settings.margins).toEqual({ top: 30, right: 22, bottom: 25, left: 35 });
    expect(Object.isFrozen(settings.margins)).toBe(true);
    expect(settings.bodyFont).toBe("biz-ud-mincho");
    expect(EXPORT_FONT_FAMILIES).toContain(settings.headingFont);
    expect(() => createExportPresentationSettings({ margins: { top: 4 } })).toThrow(RangeError);
    expect(() => createExportPresentationSettings({ margins: { right: 61 } })).toThrow(RangeError);
    expect(() => createExportPresentationSettings({ margins: { left: Number.NaN } })).toThrow(RangeError);
    expect(() => createExportPresentationSettings({ bodyFont: "C:/Windows/Fonts/yumin.ttf" })).toThrow(RangeError);
    expect(() => createExportPresentationSettings({ fontSize: 6.5 })).toThrow(RangeError);
    expect(() => createExportPresentationSettings({ fontSize: "12" })).toThrow(RangeError);
    expect(() => createExportPresentationSettings({ lineHeight: 3.5 })).toThrow(RangeError);
    expect(isExportPresentationSettings({ ...DEFAULT_EXPORT_PRESENTATION_SETTINGS, fontSize: 99 })).toBe(false);
    expect(isExportPresentationSettings({ ...DEFAULT_EXPORT_PRESENTATION_SETTINGS, bodyFont: "comic" })).toBe(false);
  });

  it("accepts only the shared paper sizes and orientations", () => {
    expect(EXPORT_PAPER_SIZES).toEqual(["A3", "A4", "A5", "B3", "B4", "B5", "Letter", "Legal"]);
    expect(EXPORT_ORIENTATIONS).toEqual(["portrait", "landscape"]);
    expect(isExportPaperSize("B3")).toBe(true);
    expect(isExportPaperSize("ISO-B3")).toBe(false);
    expect(isExportOrientation("landscape")).toBe(true);
    expect(isExportOrientation("square")).toBe(false);
  });

  it("keeps JIS B-series names distinct from ISO or ad-hoc values", () => {
    expect(isExportPaperSize("B3")).toBe(true);
    expect(isExportPaperSize("B4")).toBe(true);
    expect(isExportPaperSize("B5")).toBe(true);
    expect(isExportPaperSize("JIS B3")).toBe(false);
    expect(isExportPaperSize("ISO B3")).toBe(false);
  });

  it("returns deeply immutable settings and applies only presentation input", () => {
    const source = "# Title\n\n本文\n";
    const settings = createExportPresentationSettings({
      paperSize: "B5",
      orientation: "landscape",
      paragraphIndent: false,
      header: { left: "MAGINALIA", center: "", right: "研究" },
      pageNumber: false
    });

    expect(settings.paperSize).toBe("B5");
    expect(settings.orientation).toBe("landscape");
    expect(settings.header.left).toBe("MAGINALIA");
    expect(Object.isFrozen(settings)).toBe(true);
    expect(Object.isFrozen(settings.header)).toBe(true);
    expect(source).toBe("# Title\n\n本文\n");
  });

  it("rejects unsupported values without normalizing them into another format", () => {
    expect(() => createExportPresentationSettings({ paperSize: "ISO-B3" })).toThrow(RangeError);
    expect(() => createExportPresentationSettings({ orientation: "square" })).toThrow(RangeError);
    expect(() => createExportPresentationSettings({ paragraphIndent: "yes" })).toThrow(TypeError);
  });
});
