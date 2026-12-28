/**
 * Format-neutral presentation state for future PDF/DOCX adapters.
 *
 * These values describe how a resolved ExportDocumentModel is presented. They
 * are not Markdown metadata and are never persisted into an authoring source.
 */
import {
  DEFAULT_CITATION_NOTATION,
  isCitationNotation,
  type CitationNotation
} from "./features/citation-notation/shared/notation";
import { HEADING_NUMBER_SEPARATORS, type HeadingNumberSeparator } from "./features/chapter-outline/shared/numbering";

export type ExportPaperSize =
  | "A3"
  | "A4"
  | "A5"
  | "B3"
  | "B4"
  | "B5"
  | "Letter"
  | "Legal";

export type ExportOrientation = "portrait" | "landscape";

export interface ExportPresentationHeader {
  readonly left: string;
  readonly center: string;
  readonly right: string;
}

/** Page margins in millimetres (0.2.4, EXP-01). */
export interface ExportPresentationMargins {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

/**
 * Font choices for PDF output (0.2.4, EXP-02). Each choice is a portable font
 * *role* mapped to a CSS font stack, never a machine-specific font file path,
 * so a preset copied to another computer still resolves to a sensible face.
 */
export type ExportFontFamily = "mincho" | "gothic" | "biz-ud-mincho" | "biz-ud-gothic" | "sans-serif";

export interface ExportPresentationSettings {
  readonly paperSize: ExportPaperSize;
  readonly orientation: ExportOrientation;
  readonly paragraphIndent: boolean;
  readonly header: ExportPresentationHeader;
  readonly pageNumber: boolean;
  readonly margins: ExportPresentationMargins;
  readonly bodyFont: ExportFontFamily;
  readonly headingFont: ExportFontFamily;
  /** Body text size in points. */
  readonly fontSize: number;
  /** Unitless CSS line-height of body text. */
  readonly lineHeight: number;
  /** 縦書き / 横書き (0.2.4, EXP-10). Vertical pages progress right to left. */
  readonly writingMode: ExportWritingMode;
  /** 段組 (0.2.4, EXP-11): 1 to 3 columns (縦書きでは段は上下に並ぶ). */
  readonly columns: ExportColumnCount;
  /** 引用の出典の表記（#123 §4、CNT-01）。Markdown・PDF・Word の書き出しに共通。 */
  readonly citationNotation: CitationNotation;
  /** 注の書式設定（SYN-12）。PDF・プレビュー・Word に共通。 */
  readonly notePlacement: ExportNotePlacement;
  /** `notePlacement` が "section" のとき、この見出しレベルまでの区切りごとにまとめる。 */
  readonly noteSectionLevel: ExportNoteSectionLevel;
  /** 頭注・脚注の書式（下の 5 つ）を使うか（NTF-01）。false のときは既定の組み方（`effectiveNoteFormat`）。 */
  readonly noteFormat: boolean;
  /** 本文領域の高さのうち、頭注・脚注がそれぞれ使ってよい上限（%）。 */
  readonly headNoteShare: number;
  readonly footNoteShare: number;
  /** 頭注・脚注の文字の大きさ（pt）。 */
  readonly headNoteFontSize: number;
  readonly footNoteFontSize: number;
  /** 頭注・脚注と本文の間に線を引く。 */
  readonly noteRule: boolean;
  /** 見出しの階層から章番号を振る（`#` は題で番号なし、`##` が 1）。画面・PDF・Word に共通。 */
  readonly headingNumbers: boolean;
  /** 章番号の区切り（1-1 / 1,1 / 1.1）。 */
  readonly headingNumberSeparator: HeadingNumberSeparator;
}

/** 注（`^[…]`・`[^id]`）の置き場所（SYN-12）: 文書の最後の「注」、見出しごとの「注」、ページの下（脚注）。 */
export type ExportNotePlacement = "end" | "section" | "page";
export type ExportNoteSectionLevel = 1 | 2 | 3 | 4 | 5 | 6;
export const EXPORT_NOTE_PLACEMENTS: readonly ExportNotePlacement[] = Object.freeze(["end", "section", "page"]);
export const EXPORT_NOTE_SECTION_LEVELS: readonly ExportNoteSectionLevel[] = Object.freeze([1, 2, 3, 4, 5, 6]);

/** 1 ページのうち頭注・脚注のそれぞれが使ってよい割合。両方が上限でも本文に 2 割が残る。 */
export const EXPORT_NOTE_SHARE_RANGE = Object.freeze({ min: 5, max: 40 });
export const EXPORT_NOTE_FONT_SIZE_RANGE_PT = Object.freeze({ min: 5, max: 16 });

export interface EffectiveNoteFormat {
  readonly headShare: number;
  readonly footShare: number;
  readonly headFontSize: number;
  readonly footFontSize: number;
  readonly rule: boolean;
}

/** What the pages are set with: the chosen values, or the usual ones while 注の書式設定 is not in use. */
export function effectiveNoteFormat(settings: ExportPresentationSettings): EffectiveNoteFormat {
  if (settings.noteFormat) {
    return {
      headShare: settings.headNoteShare, footShare: settings.footNoteShare,
      headFontSize: settings.headNoteFontSize, footFontSize: settings.footNoteFontSize, rule: settings.noteRule
    };
  }
  const fontSize = Math.round(settings.fontSize * 8) / 10;
  return { headShare: 30, footShare: 30, headFontSize: fontSize, footFontSize: fontSize, rule: true };
}

export function isExportNotePlacement(value: unknown): value is ExportNotePlacement {
  return (EXPORT_NOTE_PLACEMENTS as readonly unknown[]).includes(value);
}

export function isExportNoteSectionLevel(value: unknown): value is ExportNoteSectionLevel {
  return (EXPORT_NOTE_SECTION_LEVELS as readonly unknown[]).includes(value);
}

export type ExportWritingMode = "horizontal" | "vertical";
export type ExportColumnCount = 1 | 2 | 3;
export const EXPORT_WRITING_MODES: readonly ExportWritingMode[] = Object.freeze(["horizontal", "vertical"]);
export const EXPORT_COLUMN_COUNTS: readonly ExportColumnCount[] = Object.freeze([1, 2, 3]);

export function isExportWritingMode(value: unknown): value is ExportWritingMode {
  return value === "horizontal" || value === "vertical";
}

export function isExportColumnCount(value: unknown): value is ExportColumnCount {
  return value === 1 || value === 2 || value === 3;
}

/** Ordered values are part of the small shared contract (B values are JIS). */
export const EXPORT_PAPER_SIZES: readonly ExportPaperSize[] = Object.freeze([
  "A3", "A4", "A5", "B3", "B4", "B5", "Letter", "Legal"
]);

export const EXPORT_ORIENTATIONS: readonly ExportOrientation[] = Object.freeze([
  "portrait", "landscape"
]);

export const EXPORT_FONT_FAMILIES: readonly ExportFontFamily[] = Object.freeze([
  "mincho", "gothic", "biz-ud-mincho", "biz-ud-gothic", "sans-serif"
]);

/** Japanese labels for the font roles (settings panel and presets). */
export const EXPORT_FONT_FAMILY_LABELS: Readonly<Record<ExportFontFamily, string>> = Object.freeze({
  mincho: "明朝体",
  gothic: "ゴシック体",
  "biz-ud-mincho": "BIZ UD明朝",
  "biz-ud-gothic": "BIZ UDゴシック",
  "sans-serif": "システムの標準（0.2.3 までの書体）"
});

/**
 * CSS font stacks. Windows faces come first (the supported platform), then
 * macOS and the Noto CJK faces, then the generic family. `"sans-serif"` keeps
 * the pre-0.2.4 output for users who want the old look.
 */
export const EXPORT_FONT_STACKS: Readonly<Record<ExportFontFamily, string>> = Object.freeze({
  mincho: '"Yu Mincho", "YuMincho", "BIZ UDPMincho", "MS PMincho", "Hiragino Mincho ProN", "Noto Serif CJK JP", "Noto Serif JP", serif',
  gothic: '"Yu Gothic", "YuGothic", "BIZ UDPGothic", "Meiryo", "Hiragino Sans", "Noto Sans CJK JP", "Noto Sans JP", sans-serif',
  "biz-ud-mincho": '"BIZ UDPMincho", "BIZ UDMincho", "Yu Mincho", "YuMincho", "Noto Serif CJK JP", serif',
  "biz-ud-gothic": '"BIZ UDPGothic", "BIZ UDGothic", "Yu Gothic", "YuGothic", "Noto Sans CJK JP", sans-serif',
  "sans-serif": "sans-serif"
});

/** Inclusive ranges, shared by the runtime guard, the settings rows and presets. */
export const EXPORT_MARGIN_RANGE_MM = Object.freeze({ min: 5, max: 60 });
export const EXPORT_FONT_SIZE_RANGE_PT = Object.freeze({ min: 7, max: 20 });
export const EXPORT_LINE_HEIGHT_RANGE = Object.freeze({ min: 1, max: 3 });

const DEFAULT_HEADER: ExportPresentationHeader = Object.freeze({ left: "", center: "", right: "" });

/**
 * Defaults (0.2.4, EXP-05): a Japanese humanities report reads well with Mincho
 * body text at 10.5pt, Gothic headings, a 1.7 line height and generous margins.
 */
export const DEFAULT_EXPORT_MARGINS: ExportPresentationMargins = Object.freeze({ top: 25, right: 22, bottom: 25, left: 22 });

export const DEFAULT_EXPORT_PRESENTATION_SETTINGS: ExportPresentationSettings = Object.freeze({
  paperSize: "A4",
  orientation: "portrait",
  paragraphIndent: true,
  header: DEFAULT_HEADER,
  pageNumber: true,
  margins: DEFAULT_EXPORT_MARGINS,
  bodyFont: "mincho",
  headingFont: "gothic",
  fontSize: 10.5,
  lineHeight: 1.7,
  writingMode: "horizontal",
  columns: 1,
  citationNotation: DEFAULT_CITATION_NOTATION,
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

export function isExportFontFamily(value: unknown): value is ExportFontFamily {
  return typeof value === "string" && (EXPORT_FONT_FAMILIES as readonly string[]).includes(value);
}

export function isHeadingNumberSeparator(value: unknown): value is HeadingNumberSeparator {
  return (HEADING_NUMBER_SEPARATORS as readonly unknown[]).includes(value);
}

function inRange(value: unknown, range: { readonly min: number; readonly max: number }): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= range.min && value <= range.max;
}

export function isExportMarginMm(value: unknown): value is number {
  return inRange(value, EXPORT_MARGIN_RANGE_MM);
}

export function isExportFontSizePt(value: unknown): value is number {
  return inRange(value, EXPORT_FONT_SIZE_RANGE_PT);
}

export function isExportLineHeight(value: unknown): value is number {
  return inRange(value, EXPORT_LINE_HEIGHT_RANGE);
}

function isMargins(value: unknown): value is ExportPresentationMargins {
  return isPlainRecord(value)
    && isExportMarginMm(value.top)
    && isExportMarginMm(value.right)
    && isExportMarginMm(value.bottom)
    && isExportMarginMm(value.left);
}

export function isExportPaperSize(value: unknown): value is ExportPaperSize {
  return typeof value === "string" && (EXPORT_PAPER_SIZES as readonly string[]).includes(value);
}

export function isExportOrientation(value: unknown): value is ExportOrientation {
  return typeof value === "string" && (EXPORT_ORIENTATIONS as readonly string[]).includes(value);
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  try { return Object.getPrototypeOf(value) === Object.prototype; } catch { return false; }
}

/**
 * Runtime guard for values crossing the renderer/main export boundary and for
 * stored preferences. The 0.2.4 fields are optional so values saved by 0.2.3
 * and earlier stay valid (`createExportPresentationSettings` fills defaults),
 * but when present they must be valid.
 */
export function isExportPresentationSettings(value: unknown): value is ExportPresentationSettings {
  if (!isPlainRecord(value)) return false;
  const header = value.header;
  return isExportPaperSize(value.paperSize)
    && isExportOrientation(value.orientation)
    && typeof value.paragraphIndent === "boolean"
    && typeof value.pageNumber === "boolean"
    && isPlainRecord(header)
    && typeof header.left === "string"
    && typeof header.center === "string"
    && typeof header.right === "string"
    && (value.margins === undefined || isMargins(value.margins))
    && (value.bodyFont === undefined || isExportFontFamily(value.bodyFont))
    && (value.headingFont === undefined || isExportFontFamily(value.headingFont))
    && (value.fontSize === undefined || isExportFontSizePt(value.fontSize))
    && (value.lineHeight === undefined || isExportLineHeight(value.lineHeight))
    && (value.writingMode === undefined || isExportWritingMode(value.writingMode))
    && (value.columns === undefined || isExportColumnCount(value.columns))
    && (value.citationNotation === undefined || isCitationNotation(value.citationNotation))
    && (value.notePlacement === undefined || isExportNotePlacement(value.notePlacement))
    && (value.noteSectionLevel === undefined || isExportNoteSectionLevel(value.noteSectionLevel))
    && (value.noteFormat === undefined || typeof value.noteFormat === "boolean")
    && (value.headNoteShare === undefined || inRange(value.headNoteShare, EXPORT_NOTE_SHARE_RANGE))
    && (value.footNoteShare === undefined || inRange(value.footNoteShare, EXPORT_NOTE_SHARE_RANGE))
    && (value.headNoteFontSize === undefined || inRange(value.headNoteFontSize, EXPORT_NOTE_FONT_SIZE_RANGE_PT))
    && (value.footNoteFontSize === undefined || inRange(value.footNoteFontSize, EXPORT_NOTE_FONT_SIZE_RANGE_PT))
    && (value.noteRule === undefined || typeof value.noteRule === "boolean")
    && (value.headingNumbers === undefined || typeof value.headingNumbers === "boolean")
    && (value.headingNumberSeparator === undefined || isHeadingNumberSeparator(value.headingNumberSeparator));
}

export interface ExportPresentationSettingsInput {
  readonly paperSize?: unknown;
  readonly orientation?: unknown;
  readonly paragraphIndent?: unknown;
  readonly header?: {
    readonly left?: unknown;
    readonly center?: unknown;
    readonly right?: unknown;
  };
  readonly pageNumber?: unknown;
  readonly margins?: {
    readonly top?: unknown;
    readonly right?: unknown;
    readonly bottom?: unknown;
    readonly left?: unknown;
  };
  readonly bodyFont?: unknown;
  readonly headingFont?: unknown;
  readonly fontSize?: unknown;
  readonly lineHeight?: unknown;
  readonly writingMode?: unknown;
  readonly columns?: unknown;
  readonly citationNotation?: unknown;
  readonly notePlacement?: unknown;
  readonly noteSectionLevel?: unknown;
  readonly noteFormat?: unknown;
  readonly headNoteShare?: unknown;
  readonly footNoteShare?: unknown;
  readonly headNoteFontSize?: unknown;
  readonly footNoteFontSize?: unknown;
  readonly noteRule?: unknown;
  readonly headingNumbers?: unknown;
  readonly headingNumberSeparator?: unknown;
}

function text(value: unknown, fallback: string): string {
  return typeof value === "string" ? value : fallback;
}

/** Create a deeply immutable settings value without touching any source text. */
export function createExportPresentationSettings(
  input: ExportPresentationSettingsInput = {}
): ExportPresentationSettings {
  const paperSize = input.paperSize === undefined ? DEFAULT_EXPORT_PRESENTATION_SETTINGS.paperSize : input.paperSize;
  const orientation = input.orientation === undefined ? DEFAULT_EXPORT_PRESENTATION_SETTINGS.orientation : input.orientation;
  const paragraphIndent = input.paragraphIndent === undefined
    ? DEFAULT_EXPORT_PRESENTATION_SETTINGS.paragraphIndent
    : input.paragraphIndent;
  const pageNumber = input.pageNumber === undefined
    ? DEFAULT_EXPORT_PRESENTATION_SETTINGS.pageNumber
    : input.pageNumber;
  if (!isExportPaperSize(paperSize)) throw new RangeError("Unsupported export paper size.");
  if (!isExportOrientation(orientation)) throw new RangeError("Unsupported export orientation.");
  if (typeof paragraphIndent !== "boolean") throw new TypeError("Export paragraphIndent must be boolean.");
  if (typeof pageNumber !== "boolean") throw new TypeError("Export pageNumber must be boolean.");
  const sourceMargins = input.margins ?? {};
  const margins = Object.freeze({
    top: sourceMargins.top ?? DEFAULT_EXPORT_MARGINS.top,
    right: sourceMargins.right ?? DEFAULT_EXPORT_MARGINS.right,
    bottom: sourceMargins.bottom ?? DEFAULT_EXPORT_MARGINS.bottom,
    left: sourceMargins.left ?? DEFAULT_EXPORT_MARGINS.left
  });
  if (!isMargins(margins)) {
    throw new RangeError(`Export margins must be between ${EXPORT_MARGIN_RANGE_MM.min} and ${EXPORT_MARGIN_RANGE_MM.max} mm.`);
  }
  const bodyFont = input.bodyFont ?? DEFAULT_EXPORT_PRESENTATION_SETTINGS.bodyFont;
  const headingFont = input.headingFont ?? DEFAULT_EXPORT_PRESENTATION_SETTINGS.headingFont;
  if (!isExportFontFamily(bodyFont) || !isExportFontFamily(headingFont)) throw new RangeError("Unsupported export font.");
  const fontSize = input.fontSize ?? DEFAULT_EXPORT_PRESENTATION_SETTINGS.fontSize;
  if (!isExportFontSizePt(fontSize)) {
    throw new RangeError(`Export font size must be between ${EXPORT_FONT_SIZE_RANGE_PT.min} and ${EXPORT_FONT_SIZE_RANGE_PT.max} pt.`);
  }
  const lineHeight = input.lineHeight ?? DEFAULT_EXPORT_PRESENTATION_SETTINGS.lineHeight;
  if (!isExportLineHeight(lineHeight)) {
    throw new RangeError(`Export line height must be between ${EXPORT_LINE_HEIGHT_RANGE.min} and ${EXPORT_LINE_HEIGHT_RANGE.max}.`);
  }
  const writingMode = input.writingMode ?? DEFAULT_EXPORT_PRESENTATION_SETTINGS.writingMode;
  if (!isExportWritingMode(writingMode)) throw new RangeError("Unsupported export writing mode.");
  const columns = input.columns ?? DEFAULT_EXPORT_PRESENTATION_SETTINGS.columns;
  if (!isExportColumnCount(columns)) throw new RangeError("Export columns must be 1, 2 or 3.");
  const citationNotation = input.citationNotation ?? DEFAULT_EXPORT_PRESENTATION_SETTINGS.citationNotation;
  if (!isCitationNotation(citationNotation)) throw new RangeError("Unsupported citation notation.");
  const notePlacement = input.notePlacement ?? DEFAULT_EXPORT_PRESENTATION_SETTINGS.notePlacement;
  if (!isExportNotePlacement(notePlacement)) throw new RangeError("Unsupported note placement.");
  const noteSectionLevel = input.noteSectionLevel ?? DEFAULT_EXPORT_PRESENTATION_SETTINGS.noteSectionLevel;
  if (!isExportNoteSectionLevel(noteSectionLevel)) throw new RangeError("The note section level must be 1 to 6.");
  const noteFormat = input.noteFormat ?? DEFAULT_EXPORT_PRESENTATION_SETTINGS.noteFormat;
  const noteRule = input.noteRule ?? DEFAULT_EXPORT_PRESENTATION_SETTINGS.noteRule;
  if (typeof noteFormat !== "boolean" || typeof noteRule !== "boolean") throw new TypeError("Export note switches must be boolean.");
  const headNoteShare = input.headNoteShare ?? DEFAULT_EXPORT_PRESENTATION_SETTINGS.headNoteShare;
  const footNoteShare = input.footNoteShare ?? DEFAULT_EXPORT_PRESENTATION_SETTINGS.footNoteShare;
  if (!inRange(headNoteShare, EXPORT_NOTE_SHARE_RANGE) || !inRange(footNoteShare, EXPORT_NOTE_SHARE_RANGE)) {
    throw new RangeError(`The share of notes must be between ${EXPORT_NOTE_SHARE_RANGE.min} and ${EXPORT_NOTE_SHARE_RANGE.max} %.`);
  }
  const headNoteFontSize = input.headNoteFontSize ?? DEFAULT_EXPORT_PRESENTATION_SETTINGS.headNoteFontSize;
  const footNoteFontSize = input.footNoteFontSize ?? DEFAULT_EXPORT_PRESENTATION_SETTINGS.footNoteFontSize;
  if (!inRange(headNoteFontSize, EXPORT_NOTE_FONT_SIZE_RANGE_PT) || !inRange(footNoteFontSize, EXPORT_NOTE_FONT_SIZE_RANGE_PT)) {
    throw new RangeError(`The font size of notes must be between ${EXPORT_NOTE_FONT_SIZE_RANGE_PT.min} and ${EXPORT_NOTE_FONT_SIZE_RANGE_PT.max} pt.`);
  }

  const headingNumbers = input.headingNumbers ?? DEFAULT_EXPORT_PRESENTATION_SETTINGS.headingNumbers;
  if (typeof headingNumbers !== "boolean") throw new TypeError("Export headingNumbers must be boolean.");
  const headingNumberSeparator = input.headingNumberSeparator ?? DEFAULT_EXPORT_PRESENTATION_SETTINGS.headingNumberSeparator;
  if (!isHeadingNumberSeparator(headingNumberSeparator)) throw new RangeError("The chapter number separator must be -, , or .");

  const sourceHeader = input.header ?? {};
  const header = Object.freeze({
    left: text(sourceHeader.left, ""),
    center: text(sourceHeader.center, ""),
    right: text(sourceHeader.right, "")
  });
  return Object.freeze({
    paperSize,
    orientation,
    paragraphIndent,
    header,
    pageNumber,
    margins,
    bodyFont,
    headingFont,
    fontSize,
    lineHeight,
    writingMode,
    columns,
    citationNotation,
    notePlacement,
    noteSectionLevel,
    noteFormat,
    headNoteShare,
    footNoteShare,
    headNoteFontSize,
    footNoteFontSize,
    noteRule,
    headingNumbers,
    headingNumberSeparator
  });
}
