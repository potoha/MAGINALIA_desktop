/**
 * Project export presets (0.2.4, #127, EXP-06 / EXP-07).
 *
 * `<project>/.maginalia/export-presets.json` holds named sets of export
 * settings for one Project, and optionally the preset that is applied when the
 * Project is opened. The file is portable: it holds setting values only (font
 * *roles*, millimetres, points), never a machine path, so it can travel with
 * the Project (Git, copy, zip). Pure module: no Node, no DOM.
 */
import {
  createExportPresentationSettings,
  isExportPresentationSettings,
  type ExportPresentationSettings
} from "../../../export-presentation-settings";

export const EXPORT_PRESETS_FILE_VERSION = 1;
export const EXPORT_PRESETS_RELATIVE_PATH = ".maginalia/export-presets.json";
export const MAX_EXPORT_PRESETS_FILE_BYTES = 256 * 1024;
export const MAX_EXPORT_PRESETS = 50;
export const MAX_EXPORT_PRESET_NAME_LENGTH = 60;

export interface ExportPreset {
  readonly id: string;
  readonly name: string;
  readonly settings: ExportPresentationSettings;
}

export interface ExportPresetsFile {
  readonly version: typeof EXPORT_PRESETS_FILE_VERSION;
  /** Applied when the Project is opened; null applies nothing. */
  readonly defaultPresetId: string | null;
  readonly presets: readonly ExportPreset[];
}

export const EMPTY_EXPORT_PRESETS_FILE: ExportPresetsFile = Object.freeze({
  version: EXPORT_PRESETS_FILE_VERSION,
  defaultPresetId: null,
  presets: Object.freeze([])
});

const PRESET_ID_PATTERN = /^preset-[a-z0-9-]{1,40}$/u;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Trim and collapse whitespace; control characters are removed. Empty result: null. */
export function normalizePresetName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  // eslint-disable-next-line no-control-regex
  const name = value.replace(/[\u0000-\u001f\u007f]/gu, " ").replace(/\s+/gu, " ").trim();
  if (name.length === 0) return null;
  return Array.from(name).slice(0, MAX_EXPORT_PRESET_NAME_LENGTH).join("");
}

export function isExportPresetId(value: unknown): value is string {
  return typeof value === "string" && PRESET_ID_PATTERN.test(value);
}

export function newExportPresetId(random: () => string = () => Math.random().toString(36).slice(2, 10)): string {
  return `preset-${Date.now().toString(36)}-${random().replace(/[^a-z0-9]/gu, "").slice(0, 12) || "x"}`;
}

function parsePreset(value: unknown): ExportPreset | null {
  if (!isRecord(value) || !isExportPresetId(value.id)) return null;
  const name = normalizePresetName(value.name);
  if (name === null || !isExportPresentationSettings(value.settings)) return null;
  try {
    return Object.freeze({ id: value.id, name, settings: createExportPresentationSettings(value.settings) });
  } catch {
    return null;
  }
}

export type ParsedExportPresetsFile =
  | { readonly kind: "ok"; readonly value: ExportPresetsFile; readonly dropped: number }
  | { readonly kind: "unsupported-version"; readonly version: number }
  | { readonly kind: "corrupt" };

/** Read a file's text. Unreadable presets are dropped (counted), duplicate ids keep the first. */
export function parseExportPresetsFile(text: string): ParsedExportPresetsFile {
  let raw: unknown;
  try {
    raw = JSON.parse(text.replace(/^﻿/u, ""));
  } catch {
    return { kind: "corrupt" };
  }
  if (!isRecord(raw) || typeof raw.version !== "number" || !Number.isInteger(raw.version) || raw.version < 1) return { kind: "corrupt" };
  if (raw.version > EXPORT_PRESETS_FILE_VERSION) return { kind: "unsupported-version", version: raw.version };
  if (!Array.isArray(raw.presets)) return { kind: "corrupt" };
  const presets: ExportPreset[] = [];
  const seen = new Set<string>();
  let dropped = 0;
  for (const entry of raw.presets) {
    const preset = parsePreset(entry);
    if (preset === null || seen.has(preset.id) || presets.length >= MAX_EXPORT_PRESETS) {
      dropped += 1;
      continue;
    }
    seen.add(preset.id);
    presets.push(preset);
  }
  const defaultPresetId = isExportPresetId(raw.defaultPresetId) && seen.has(raw.defaultPresetId) ? raw.defaultPresetId : null;
  return {
    kind: "ok",
    value: Object.freeze({ version: EXPORT_PRESETS_FILE_VERSION, defaultPresetId, presets: Object.freeze(presets) }),
    dropped
  };
}

/** Strict validation of a value about to be written (from the renderer). Null when anything is wrong. */
export function validateExportPresetsFile(value: unknown): ExportPresetsFile | null {
  if (!isRecord(value) || value.version !== EXPORT_PRESETS_FILE_VERSION || !Array.isArray(value.presets)) return null;
  if (value.presets.length > MAX_EXPORT_PRESETS) return null;
  const presets: ExportPreset[] = [];
  const seen = new Set<string>();
  for (const entry of value.presets) {
    const preset = parsePreset(entry);
    if (preset === null || seen.has(preset.id)) return null;
    if (!isRecord(entry) || entry.name !== preset.name) return null;
    seen.add(preset.id);
    presets.push(preset);
  }
  const defaultPresetId = value.defaultPresetId === null ? null : value.defaultPresetId;
  if (defaultPresetId !== null && (!isExportPresetId(defaultPresetId) || !seen.has(defaultPresetId))) return null;
  return Object.freeze({ version: EXPORT_PRESETS_FILE_VERSION, defaultPresetId, presets: Object.freeze(presets) });
}

export function serializeExportPresetsFile(file: ExportPresetsFile): string {
  return `${JSON.stringify({
    version: file.version,
    defaultPresetId: file.defaultPresetId,
    presets: file.presets.map((preset) => ({ id: preset.id, name: preset.name, settings: preset.settings }))
  }, null, 2)}\n`;
}
