import {
  DEFAULT_EXPORT_PRESENTATION_SETTINGS,
  EXPORT_FONT_FAMILIES,
  EXPORT_FONT_SIZE_RANGE_PT,
  EXPORT_LINE_HEIGHT_RANGE,
  EXPORT_MARGIN_RANGE_MM,
  EXPORT_NOTE_FONT_SIZE_RANGE_PT,
  EXPORT_NOTE_PLACEMENTS,
  EXPORT_NOTE_SECTION_LEVELS,
  EXPORT_NOTE_SHARE_RANGE,
  EXPORT_WRITING_MODES,
  EXPORT_PAPER_SIZES,
  type ExportPresentationMargins,
  type ExportPresentationSettings
} from "../export-presentation-settings";
import { HEADING_NUMBER_SEPARATORS } from "../features/chapter-outline/shared/numbering";
import { CITATION_NOTATIONS } from "../features/citation-notation/shared/notation";
import type { SettingValue, SettingWriteResult, SettingsRegistry } from "./settings-registry";

export const EXPORT_SETTING_IDS = Object.freeze({
  paperSize: "maginalia.export.paper-size",
  orientation: "maginalia.export.orientation",
  paragraphIndent: "maginalia.export.paragraph-indent",
  headerLeft: "maginalia.export.header-left",
  headerCenter: "maginalia.export.header-center",
  headerRight: "maginalia.export.header-right",
  pageNumber: "maginalia.export.page-number",
  marginTop: "maginalia.export.margin-top",
  marginRight: "maginalia.export.margin-right",
  marginBottom: "maginalia.export.margin-bottom",
  marginLeft: "maginalia.export.margin-left",
  bodyFont: "maginalia.export.body-font",
  headingFont: "maginalia.export.heading-font",
  fontSize: "maginalia.export.font-size",
  lineHeight: "maginalia.export.line-height",
  writingMode: "maginalia.export.writing-mode",
  columns: "maginalia.export.columns",
  citationNotation: "maginalia.export.citation-notation",
  notePlacement: "maginalia.export.note-placement",
  noteSectionLevel: "maginalia.export.note-section-level",
  noteFormat: "maginalia.export.note-format",
  headNoteShare: "maginalia.export.head-note-share",
  footNoteShare: "maginalia.export.foot-note-share",
  headNoteFontSize: "maginalia.export.head-note-font-size",
  footNoteFontSize: "maginalia.export.foot-note-font-size",
  noteRule: "maginalia.export.note-rule",
  headingNumbers: "maginalia.export.heading-numbers",
  headingNumberSeparator: "maginalia.export.heading-number-separator"
} as const);

/** Setting categories: the rows of the two tabs 「書き出し」「注の書式設定」. */
export const EXPORT_SETTINGS_CATEGORY = "書き出し";
export const NOTE_FORMAT_CATEGORY = "注の書式設定";

export type ExportSettingId = typeof EXPORT_SETTING_IDS[keyof typeof EXPORT_SETTING_IDS];

export interface ExportPresentationPatch {
  readonly paperSize?: string;
  readonly orientation?: string;
  readonly paragraphIndent?: boolean;
  readonly header?: { readonly left?: string; readonly center?: string; readonly right?: string };
  readonly pageNumber?: boolean;
  readonly margins?: Partial<ExportPresentationMargins>;
  readonly bodyFont?: string;
  readonly headingFont?: string;
  readonly fontSize?: number;
  readonly lineHeight?: number;
  readonly writingMode?: string;
  readonly columns?: number;
  readonly citationNotation?: string;
  readonly notePlacement?: string;
  readonly noteSectionLevel?: number;
  readonly noteFormat?: boolean;
  readonly headNoteShare?: number;
  readonly footNoteShare?: number;
  readonly headNoteFontSize?: number;
  readonly footNoteFontSize?: number;
  readonly noteRule?: boolean;
  readonly headingNumbers?: boolean;
  readonly headingNumberSeparator?: string;
}

export interface ExportPresentationSettingsStore {
  readonly get: () => ExportPresentationSettings;
  /** Validate, persist, then publish. Throws a user-facing message when persistence fails. */
  readonly update: (patch: ExportPresentationPatch) => void;
}

/**
 * Register the export presentation settings once. The Settings Center and the
 * Menu view's export panel both write through these registry entries, so there
 * is a single writer and both surfaces see the same persistence failures.
 */
export function registerExportPresentationSettings(registry: SettingsRegistry, store: ExportPresentationSettingsStore): void {
  const common = { category: EXPORT_SETTINGS_CATEGORY, scope: "user", owner: "maginalia.core.export" } as const;
  registry.register({
    id: EXPORT_SETTING_IDS.paperSize,
    title: "用紙サイズ",
    description: "書き出し時に使う用紙サイズを選びます。",
    type: "enum",
    options: EXPORT_PAPER_SIZES,
    defaultValue: DEFAULT_EXPORT_PRESENTATION_SETTINGS.paperSize,
    ...common
  }, {
    getValue: () => store.get().paperSize,
    setValue: (value: string) => store.update({ paperSize: value })
  });
  registry.register({
    id: EXPORT_SETTING_IDS.orientation,
    title: "ページの向き",
    description: "書き出し時の縦向きまたは横向きを選びます。",
    type: "enum",
    options: ["portrait", "landscape"] as const,
    defaultValue: DEFAULT_EXPORT_PRESENTATION_SETTINGS.orientation,
    ...common
  }, {
    getValue: () => store.get().orientation,
    setValue: (value: string) => store.update({ orientation: value })
  });
  registry.register({
    id: EXPORT_SETTING_IDS.paragraphIndent,
    title: "段落の字下げ",
    description: "書き出す段落の先頭を字下げします。",
    type: "boolean",
    defaultValue: DEFAULT_EXPORT_PRESENTATION_SETTINGS.paragraphIndent,
    ...common
  }, {
    getValue: () => store.get().paragraphIndent,
    setValue: (value: boolean) => store.update({ paragraphIndent: value })
  });
  for (const [side, id] of [
    ["left", EXPORT_SETTING_IDS.headerLeft],
    ["center", EXPORT_SETTING_IDS.headerCenter],
    ["right", EXPORT_SETTING_IDS.headerRight]
  ] as const) {
    const label = side === "left" ? "左" : side === "right" ? "右" : "中央";
    registry.register({
      id,
      title: `ヘッダー ${label}`,
      description: `書き出しヘッダーの${label}に表示する文字列です。`,
      type: "string",
      defaultValue: DEFAULT_EXPORT_PRESENTATION_SETTINGS.header[side],
      ...common
    }, {
      getValue: () => store.get().header[side],
      setValue: (value: string) => store.update({ header: { ...store.get().header, [side]: value } })
    });
  }
  registry.register({
    id: EXPORT_SETTING_IDS.pageNumber,
    title: "ページ番号",
    description: "書き出しフッターの中央にページ番号を表示します。",
    type: "boolean",
    defaultValue: DEFAULT_EXPORT_PRESENTATION_SETTINGS.pageNumber,
    ...common
  }, {
    getValue: () => store.get().pageNumber,
    setValue: (value: boolean) => store.update({ pageNumber: value })
  });
  registerExtendedExportSettings(registry, store, common);
}

function rangeValidator(range: { readonly min: number; readonly max: number }, unit: string): (value: number) => string | null {
  return (value) => value >= range.min && value <= range.max ? null : `${range.min}〜${range.max}${unit}の範囲で入力してください。`;
}

/** 0.2.4 (#127, EXP-01..03): margins, font roles, body size and line height. Rows appear in the 書き出し category. */
function registerExtendedExportSettings(
  registry: SettingsRegistry,
  store: ExportPresentationSettingsStore,
  common: { readonly category: string; readonly scope: "user"; readonly owner: string }
): void {
  const marginValidator = rangeValidator(EXPORT_MARGIN_RANGE_MM, "mm");
  for (const [side, id, label] of [
    ["top", EXPORT_SETTING_IDS.marginTop, "上"],
    ["bottom", EXPORT_SETTING_IDS.marginBottom, "下"],
    ["left", EXPORT_SETTING_IDS.marginLeft, "左"],
    ["right", EXPORT_SETTING_IDS.marginRight, "右"]
  ] as const) {
    registry.register({
      id,
      title: `余白（${label}）`,
      description: `PDF のページの${label}の余白を mm で指定します（${EXPORT_MARGIN_RANGE_MM.min}〜${EXPORT_MARGIN_RANGE_MM.max}）。`,
      type: "number",
      defaultValue: DEFAULT_EXPORT_PRESENTATION_SETTINGS.margins[side],
      validate: marginValidator,
      ...common
    }, {
      getValue: () => store.get().margins[side],
      setValue: (value: number) => store.update({ margins: { [side]: value } })
    });
  }
  registry.register({
    id: EXPORT_SETTING_IDS.bodyFont,
    title: "本文の書体",
    description: "PDF の本文に使う書体です。日本語の書体を選べます。",
    type: "enum",
    options: EXPORT_FONT_FAMILIES,
    defaultValue: DEFAULT_EXPORT_PRESENTATION_SETTINGS.bodyFont,
    ...common
  }, {
    getValue: () => store.get().bodyFont,
    setValue: (value: string) => store.update({ bodyFont: value })
  });
  registry.register({
    id: EXPORT_SETTING_IDS.headingFont,
    title: "見出しの書体",
    description: "PDF の見出しに使う書体です。",
    type: "enum",
    options: EXPORT_FONT_FAMILIES,
    defaultValue: DEFAULT_EXPORT_PRESENTATION_SETTINGS.headingFont,
    ...common
  }, {
    getValue: () => store.get().headingFont,
    setValue: (value: string) => store.update({ headingFont: value })
  });
  registry.register({
    id: EXPORT_SETTING_IDS.fontSize,
    title: "文字サイズ",
    description: `PDF の本文の文字サイズをポイントで指定します（${EXPORT_FONT_SIZE_RANGE_PT.min}〜${EXPORT_FONT_SIZE_RANGE_PT.max}）。見出しは本文に比例します。`,
    type: "number",
    defaultValue: DEFAULT_EXPORT_PRESENTATION_SETTINGS.fontSize,
    validate: rangeValidator(EXPORT_FONT_SIZE_RANGE_PT, "pt"),
    ...common
  }, {
    getValue: () => store.get().fontSize,
    setValue: (value: number) => store.update({ fontSize: value })
  });
  registry.register({
    id: EXPORT_SETTING_IDS.lineHeight,
    title: "行間",
    description: `PDF の本文の行の高さを、文字サイズの倍率で指定します（${EXPORT_LINE_HEIGHT_RANGE.min}〜${EXPORT_LINE_HEIGHT_RANGE.max}）。`,
    type: "number",
    defaultValue: DEFAULT_EXPORT_PRESENTATION_SETTINGS.lineHeight,
    validate: rangeValidator(EXPORT_LINE_HEIGHT_RANGE, ""),
    ...common
  }, {
    getValue: () => store.get().lineHeight,
    setValue: (value: number) => store.update({ lineHeight: value })
  });
  registry.register({
    id: EXPORT_SETTING_IDS.writingMode,
    title: "組み方向",
    description: "PDF を横書きで組むか、縦書き（右から左へ読み進める）で組むかを選びます。",
    type: "enum",
    options: EXPORT_WRITING_MODES,
    defaultValue: DEFAULT_EXPORT_PRESENTATION_SETTINGS.writingMode,
    ...common
  }, {
    getValue: () => store.get().writingMode,
    setValue: (value: string) => store.update({ writingMode: value })
  });
  registry.register({
    id: EXPORT_SETTING_IDS.columns,
    title: "段組",
    description: "PDF の本文を何段に組むかを指定します（1〜3）。縦書きでは段が上下に並びます。",
    type: "number",
    defaultValue: DEFAULT_EXPORT_PRESENTATION_SETTINGS.columns,
    validate: (value) => value === 1 || value === 2 || value === 3 ? null : "1、2、3 のいずれかを入力してください。",
    ...common
  }, {
    getValue: () => store.get().columns,
    setValue: (value: number) => store.update({ columns: value })
  });
  registry.register({
    id: EXPORT_SETTING_IDS.citationNotation,
    title: "引用の出典の表記",
    description: "初出は完全な形、2回目からは短い形（前掲方式では直前と同じ出典を「同上」）。書き出しのたびに本文の順で付け直します。",
    type: "enum",
    options: CITATION_NOTATIONS,
    defaultValue: DEFAULT_EXPORT_PRESENTATION_SETTINGS.citationNotation,
    ...common
  }, {
    getValue: () => store.get().citationNotation,
    setValue: (value: string) => store.update({ citationNotation: value })
  });
  registry.register({
    id: EXPORT_SETTING_IDS.headingNumbers,
    title: "章番号を付ける",
    description: "見出しの階層から章番号を振ります（# は題で番号なし、## が 1、### が 1-1）。「## >> はじめに」のように >> を付けた見出しには付きません。画面と書き出しに出て、原稿の文字は変わりません。",
    type: "boolean",
    defaultValue: DEFAULT_EXPORT_PRESENTATION_SETTINGS.headingNumbers,
    ...common
  }, {
    getValue: () => store.get().headingNumbers,
    setValue: (value: boolean) => store.update({ headingNumbers: value })
  });
  registry.register({
    id: EXPORT_SETTING_IDS.headingNumberSeparator,
    title: "章番号の区切り",
    description: "章番号の数字の間の記号です（1-1、1,1、1.1）。",
    type: "enum",
    options: HEADING_NUMBER_SEPARATORS,
    defaultValue: DEFAULT_EXPORT_PRESENTATION_SETTINGS.headingNumberSeparator,
    ...common
  }, {
    getValue: () => store.get().headingNumberSeparator,
    setValue: (value: string) => store.update({ headingNumberSeparator: value })
  });
  registerNoteFormatSettings(registry, store, { ...common, category: NOTE_FORMAT_CATEGORY });
}

/** 注の書式設定（SYN-12、NTF）. The rows after the switch have an effect only while it is on; off is the default. */
function registerNoteFormatSettings(
  registry: SettingsRegistry,
  store: ExportPresentationSettingsStore,
  common: { readonly category: string; readonly scope: "user"; readonly owner: string }
): void {
  registry.register({
    id: EXPORT_SETTING_IDS.notePlacement,
    title: "注の置き場所",
    description: "書いた注を仕上がりのどこに置くかを選びます。「注」の見出しは自動で作ります。頭注はページの上、脚注はページの下に置きます。",
    type: "enum",
    options: EXPORT_NOTE_PLACEMENTS,
    defaultValue: DEFAULT_EXPORT_PRESENTATION_SETTINGS.notePlacement,
    ...common
  }, {
    getValue: () => store.get().notePlacement,
    setValue: (value: string) => store.update({ notePlacement: value })
  });
  registry.register({
    id: EXPORT_SETTING_IDS.noteSectionLevel,
    title: "まとめる見出しレベル",
    description: "「セクションごとにまとめる」のとき、どの見出しの区切りごとに「注」を作るかを選びます。",
    type: "enum",
    options: EXPORT_NOTE_SECTION_LEVELS.map(String),
    defaultValue: String(DEFAULT_EXPORT_PRESENTATION_SETTINGS.noteSectionLevel),
    ...common
  }, {
    getValue: () => String(store.get().noteSectionLevel),
    setValue: (value: string) => store.update({ noteSectionLevel: Number(value) })
  });
  registry.register({
    id: EXPORT_SETTING_IDS.noteFormat,
    title: "頭注・脚注の書式を自分で決める",
    description: "オンにすると、下の割合・文字サイズ・線の設定を PDF と印刷ビューに使います。オフのあいだは、標準の組み方です。",
    type: "boolean",
    defaultValue: DEFAULT_EXPORT_PRESENTATION_SETTINGS.noteFormat,
    ...common
  }, {
    getValue: () => store.get().noteFormat,
    setValue: (value: boolean) => store.update({ noteFormat: value })
  });
  for (const [key, name, place] of [["headNoteShare", "頭注", "上"], ["footNoteShare", "脚注", "下"]] as const) {
    registry.register({
      id: EXPORT_SETTING_IDS[key],
      title: `${name}の割合（%）`,
      description: `1 ページの本文領域（余白の内側）のうち、${place}の${name}に使ってよい高さの上限です（${EXPORT_NOTE_SHARE_RANGE.min}〜${EXPORT_NOTE_SHARE_RANGE.max}）。入りきらない分は次のページに続きます。`,
      type: "number",
      defaultValue: DEFAULT_EXPORT_PRESENTATION_SETTINGS[key],
      validate: rangeValidator(EXPORT_NOTE_SHARE_RANGE, "%"),
      ...common
    }, {
      getValue: () => store.get()[key],
      setValue: (value: number) => store.update({ [key]: value })
    });
  }
  for (const [key, name] of [["headNoteFontSize", "頭注"], ["footNoteFontSize", "脚注"]] as const) {
    registry.register({
      id: EXPORT_SETTING_IDS[key],
      title: `${name}の文字サイズ`,
      description: `${name}の文字サイズをポイントで指定します（${EXPORT_NOTE_FONT_SIZE_RANGE_PT.min}〜${EXPORT_NOTE_FONT_SIZE_RANGE_PT.max}）。`,
      type: "number",
      defaultValue: DEFAULT_EXPORT_PRESENTATION_SETTINGS[key],
      validate: rangeValidator(EXPORT_NOTE_FONT_SIZE_RANGE_PT, "pt"),
      ...common
    }, {
      getValue: () => store.get()[key],
      setValue: (value: number) => store.update({ [key]: value })
    });
  }
  registry.register({
    id: EXPORT_SETTING_IDS.noteRule,
    title: "注と本文の間に線を引く",
    description: "頭注と本文の間、本文と脚注の間に細い線を引きます。",
    type: "boolean",
    defaultValue: DEFAULT_EXPORT_PRESENTATION_SETTINGS.noteRule,
    ...common
  }, {
    getValue: () => store.get().noteRule,
    setValue: (value: boolean) => store.update({ noteRule: value })
  });
}

/** A form control in the export panel, reduced to what the binding needs. */
export interface ExportSettingControl {
  readonly settingId: ExportSettingId;
  readonly event: "change" | "input";
  readonly read: () => SettingValue;
  readonly addEventListener: (type: "change" | "input", listener: () => void) => void;
}

/**
 * Bind export panel controls to the Settings Registry. Every control change is
 * a `setValue` on the registry entry; a rejected or failed write is reported and
 * the panel is restored from the authoritative store.
 */
export function bindExportSettingControls(
  registry: Pick<SettingsRegistry, "setValue">,
  controls: readonly ExportSettingControl[],
  onFailure: (message: string, result: SettingWriteResult) => void
): void {
  for (const control of controls) {
    control.addEventListener(control.event, () => {
      const result = registry.setValue(control.settingId, control.read());
      if (result.kind === "updated") return;
      const message = result.kind === "failed"
        ? result.message
        : result.kind === "invalid"
          ? result.failure.message
          : "書き出し設定を変更できませんでした。";
      onFailure(message, result);
    });
  }
}
