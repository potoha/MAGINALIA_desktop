/**
 * Settings panel view model (U4, SET-02 / SET-03 / SET-13).
 *
 * Pure functions: registry metadata + current values + transient edit state in,
 * a plain description of what to draw out. No DOM, no storage. The DOM adapter
 * (panel-view.ts) only turns this into elements and routes events back.
 */
import { CITATION_NOTATION_LABELS } from "../../../citation-notation/shared/notation";
import {
  EXPORT_FONT_FAMILY_LABELS,
  EXPORT_FONT_SIZE_RANGE_PT,
  EXPORT_LINE_HEIGHT_RANGE,
  EXPORT_MARGIN_RANGE_MM, EXPORT_NOTE_FONT_SIZE_RANGE_PT, EXPORT_NOTE_SHARE_RANGE
} from "../../../../export-presentation-settings";
import type {
  SettingMetadata,
  SettingReadResult,
  SettingValidationFailure,
  SettingValue,
  SettingWriteResult
} from "../../../../renderer/settings-registry";

/** Id prefix reserved for category-nav items; the placeholder id can never collide with a real category index. */
export const THEME_PLACEHOLDER_ID = "theme-placeholder";
export const THEME_PLACEHOLDER_LABEL = "テーマ（0.2.2予定）";
/** Id of the theme category provider (features/theme, 0.2.3). When it is given, the placeholder is not shown. */
export const THEME_CATEGORY_PROVIDER_ID = "theme";
export const EMPTY_SEARCH_TEXT = "一致する設定はありません。";

/** Read access the view model needs; satisfied by SettingsRegistry. */
export interface SettingsReader {
  list(): readonly SettingMetadata[];
  getValue(id: string): SettingReadResult;
}

export interface NumberConstraints {
  readonly min?: number;
  readonly max?: number;
  readonly step?: number;
}

export interface PanelViewInput {
  /** False leaves out the theme placeholder (a panel that only shows some categories). */
  readonly themePlaceholder?: boolean;
  readonly settings: SettingsReader;
  readonly query: string;
  /** Currently selected category (a registered category name); null selects the first one. */
  readonly selectedCategory: string | null;
  /** Per-setting error text produced by a rejected edit (not stored anywhere else). */
  readonly errors: ReadonlyMap<string, string>;
  /** Raw text of a rejected edit, so the input keeps what the user typed. */
  readonly drafts: ReadonlyMap<string, string>;
  /** Number input bounds. The registry definition has no options for numbers, so callers inject them. */
  readonly numberConstraints?: (setting: SettingMetadata) => NumberConstraints | undefined;
  readonly valueLabel?: (setting: SettingMetadata, value: SettingValue) => string | undefined;
  /** Provider categories (category-provider.ts) that get a nav item after the registered categories. */
  readonly providers?: readonly ProviderCategoryInput[];
}

/** The part of a category provider the view model needs. */
export interface ProviderCategoryInput {
  readonly id: string;
  readonly label: string;
}

export type RowControl =
  | { readonly kind: "switch"; readonly checked: boolean }
  | {
    readonly kind: "select";
    readonly value: string;
    readonly options: readonly { readonly value: string; readonly label: string }[];
  }
  | ({ readonly kind: "number"; readonly value: string } & NumberConstraints)
  | { readonly kind: "text"; readonly value: string };

export interface SettingRowView {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly scope: SettingMetadata["scope"];
  readonly scopeLabel: string;
  readonly defaultLabel: string;
  readonly control: RowControl;
  readonly changed: boolean;
  readonly error: string | null;
}

export interface SectionView {
  readonly category: string;
  readonly anchorId: string;
  readonly rows: readonly SettingRowView[];
}

export type NavDisabledReason = "placeholder" | "no-match";

export interface CategoryNavView {
  /** Registered category name, or THEME_PLACEHOLDER_ID. */
  readonly id: string;
  readonly label: string;
  readonly anchorId: string | null;
  readonly selected: boolean;
  readonly disabled: boolean;
  readonly disabledReason: NavDisabledReason | null;
  readonly count: number;
}

export interface PanelView {
  readonly nav: readonly CategoryNavView[];
  readonly sections: readonly SectionView[];
  /** Provider categories that made it into the nav (ids that collided with a registered category are absent). */
  readonly providers: readonly { readonly id: string; readonly anchorId: string }[];
  readonly selectedCategory: string | null;
  readonly emptyText: string | null;
}

const VALUE_LABELS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  "maginalia.renderer.default-writing-direction": { horizontal: "横書き", vertical: "縦書き" },
  "maginalia.export.orientation": { portrait: "縦向き", landscape: "横向き" },
  "maginalia.export.body-font": EXPORT_FONT_FAMILY_LABELS,
  "maginalia.export.heading-font": EXPORT_FONT_FAMILY_LABELS,
  "maginalia.export.writing-mode": { horizontal: "横書き", vertical: "縦書き" },
  "maginalia.export.citation-notation": CITATION_NOTATION_LABELS,
  "maginalia.export.heading-number-separator": { "-": "ハイフン（1-1）", ",": "カンマ（1,1）", ".": "ピリオド（1.1）" },
  "maginalia.export.note-placement": { end: "文書の最後にまとめる", section: "セクションごとにまとめる", page: "ページの下（脚注）" },
  "maginalia.export.note-section-level": Object.fromEntries([1, 2, 3, 4, 5, 6].map((level) => [level, `見出し${level}ごと`])),
  "maginalia.exo.scale": { medium: "ふつう", large: "大きめ" }
};

const MARGIN_CONSTRAINTS: NumberConstraints = { min: EXPORT_MARGIN_RANGE_MM.min, max: EXPORT_MARGIN_RANGE_MM.max, step: 1 };

const SHARE_CONSTRAINTS: NumberConstraints = { min: EXPORT_NOTE_SHARE_RANGE.min, max: EXPORT_NOTE_SHARE_RANGE.max, step: 5 };
const NOTE_FONT_CONSTRAINTS: NumberConstraints = { min: EXPORT_NOTE_FONT_SIZE_RANGE_PT.min, max: EXPORT_NOTE_FONT_SIZE_RANGE_PT.max, step: 0.5 };

/** Bounds of the registered number settings (0.2.4 export settings), used when the caller injects none. */
const NUMBER_CONSTRAINTS: Readonly<Record<string, NumberConstraints>> = {
  "maginalia.export.margin-top": MARGIN_CONSTRAINTS,
  "maginalia.export.margin-right": MARGIN_CONSTRAINTS,
  "maginalia.export.margin-bottom": MARGIN_CONSTRAINTS,
  "maginalia.export.margin-left": MARGIN_CONSTRAINTS,
  "maginalia.export.font-size": { min: EXPORT_FONT_SIZE_RANGE_PT.min, max: EXPORT_FONT_SIZE_RANGE_PT.max, step: 0.5 },
  "maginalia.export.line-height": { min: EXPORT_LINE_HEIGHT_RANGE.min, max: EXPORT_LINE_HEIGHT_RANGE.max, step: 0.05 },
  "maginalia.export.head-note-share": SHARE_CONSTRAINTS,
  "maginalia.export.foot-note-share": SHARE_CONSTRAINTS,
  "maginalia.export.head-note-font-size": NOTE_FONT_CONSTRAINTS,
  "maginalia.export.foot-note-font-size": NOTE_FONT_CONSTRAINTS,
  "maginalia.export.columns": { min: 1, max: 3, step: 1 }
};

export function defaultNumberConstraints(setting: SettingMetadata): NumberConstraints | undefined {
  return NUMBER_CONSTRAINTS[setting.id];
}

export function defaultValueLabel(setting: SettingMetadata, value: SettingValue): string | undefined {
  return VALUE_LABELS[setting.id]?.[String(value)];
}

export function scopeLabel(scope: SettingMetadata["scope"]): string {
  return scope === "user" ? "ユーザー" : "プロジェクト";
}

/** Stable DOM-safe fragment; the index keeps two categories that sanitize alike distinct. */
export function sectionAnchorId(index: number): string {
  return `settings-panel-section-${index}`;
}

/** Anchor of a provider section; indexed like sectionAnchorId so it cannot clash with a registered category. */
export function providerAnchorId(index: number): string {
  return `settings-panel-provider-${index}`;
}

export function safeDomId(id: string): string {
  return id.replace(/[^A-Za-z0-9_-]/gu, "-");
}

/** Title, description and id substring match (SET-02); deliberately not the registry's looser fuzzy search. */
export function matchesQuery(setting: SettingMetadata, query: string): boolean {
  const needle = query.trim().toLocaleLowerCase();
  if (needle.length === 0) return true;
  return [setting.title, setting.description, setting.id].some((field) => field.toLocaleLowerCase().includes(needle));
}

function failureText(failure: SettingValidationFailure): string {
  switch (failure.code) {
    case "type": return "この設定に使えない形式の値です。";
    case "number": return "有限の数値を入力してください。";
    case "enum-option": return "選択肢から選んでください。";
    case "validator-error": return "値を検証できませんでした。";
    case "custom": return failure.message;
  }
}

/** Japanese message for a read/write outcome that is not a success; null when there is nothing to show. */
export function describeOutcome(result: SettingReadResult | SettingWriteResult): string | null {
  switch (result.kind) {
    case "invalid": return failureText(result.failure);
    case "failed": return result.message;
    case "disabled": return "この設定は現在使用できません。";
    case "missing": return "この設定は登録されていません。";
    default: return null;
  }
}

function valueText(setting: SettingMetadata, value: SettingValue, labeler: PanelViewInput["valueLabel"]): string {
  if (setting.type === "boolean") return value === true ? "オン" : "オフ";
  return (labeler ?? defaultValueLabel)(setting, value) ?? String(value);
}

function buildControl(
  setting: SettingMetadata,
  current: SettingValue,
  draft: string | undefined,
  input: PanelViewInput
): RowControl {
  switch (setting.type) {
    case "boolean":
      return { kind: "switch", checked: current === true };
    case "enum":
      return {
        kind: "select",
        value: String(current),
        options: setting.options.map((value) => ({ value, label: valueText(setting, value, input.valueLabel) }))
      };
    case "number":
      return { kind: "number", value: draft ?? String(current), ...((input.numberConstraints ?? defaultNumberConstraints)(setting) ?? {}) };
    case "string":
      return { kind: "text", value: draft ?? String(current) };
  }
}

function buildRow(setting: SettingMetadata, input: PanelViewInput): SettingRowView {
  const read = input.settings.getValue(setting.id);
  // An unreadable value shows the default in the control, with the failure beside it (as the legacy modal did).
  const current = read.kind === "value" ? read.value : setting.defaultValue;
  const error = input.errors.get(setting.id) ?? describeOutcome(read);
  return {
    id: setting.id,
    title: setting.title,
    description: setting.description,
    scope: setting.scope,
    scopeLabel: scopeLabel(setting.scope),
    defaultLabel: valueText(setting, setting.defaultValue, input.valueLabel),
    control: buildControl(setting, current, input.drafts.get(setting.id), input),
    changed: read.kind === "value" && read.value !== setting.defaultValue,
    error
  };
}

export function buildPanelView(input: PanelViewInput): PanelView {
  const all = input.settings.list();
  const categories = [...new Set(all.map((setting) => setting.category))];
  const matched = all.filter((setting) => matchesQuery(setting, input.query));

  const sections: SectionView[] = [];
  const nav: CategoryNavView[] = [];
  const selectable = categories.filter((category) => matched.some((setting) => setting.category === category));
  // A provider id that equals a registered category (or the placeholder) would be ambiguous: the registered one wins.
  const providers = (input.providers ?? []).filter((provider) => provider.id !== THEME_PLACEHOLDER_ID && !categories.includes(provider.id));
  const selected = input.selectedCategory !== null && (selectable.includes(input.selectedCategory) || providers.some((provider) => provider.id === input.selectedCategory))
    ? input.selectedCategory
    : selectable[0] ?? null;

  categories.forEach((category, index) => {
    const rows = matched.filter((setting) => setting.category === category).map((setting) => buildRow(setting, input));
    const anchorId = sectionAnchorId(index);
    if (rows.length > 0) sections.push({ category, anchorId, rows });
    nav.push({
      id: category,
      label: category,
      anchorId: rows.length > 0 ? anchorId : null,
      selected: category === selected,
      disabled: rows.length === 0,
      disabledReason: rows.length === 0 ? "no-match" : null,
      count: rows.length
    });
  });

  providers.forEach((provider, index) => {
    nav.push({
      id: provider.id,
      label: provider.label,
      anchorId: providerAnchorId(index),
      selected: provider.id === selected,
      disabled: false,
      disabledReason: null,
      count: 0
    });
  });

  // SET-13: always last, never selectable, never focusable (the DOM adapter renders it as a disabled button).
  // THM-05 (0.2.3): a provider with id THEME_CATEGORY_PROVIDER_ID is the real theme category and replaces it.
  if (input.themePlaceholder !== false && !providers.some((provider) => provider.id === THEME_CATEGORY_PROVIDER_ID)) nav.push({
    id: THEME_PLACEHOLDER_ID,
    label: THEME_PLACEHOLDER_LABEL,
    anchorId: null,
    selected: false,
    disabled: true,
    disabledReason: "placeholder",
    count: 0
  });

  return {
    nav,
    sections,
    providers: providers.map((provider, index) => ({ id: provider.id, anchorId: providerAnchorId(index) })),
    selectedCategory: selected,
    emptyText: matched.length === 0 ? EMPTY_SEARCH_TEXT : null
  };
}

/**
 * Parse the raw text of a number input. Returns the number, or an error text
 * (the empty string and non-numeric text are rejected before reaching the registry).
 */
export function parseNumberInput(raw: string): { readonly ok: true; readonly value: number } | { readonly ok: false; readonly error: string } {
  const text = raw.trim();
  if (text.length === 0) return { ok: false, error: "数値を入力してください。" };
  const value = Number(text);
  return Number.isFinite(value) ? { ok: true, value } : { ok: false, error: "有限の数値を入力してください。" };
}
