/**
 * keybind.json contract and parser (U7b, SET-15). Pure: no DOM, no service.
 *
 *   { "version": 1, "overrides": { "<command id>": "<key string>" } }
 *
 * The shape and the key normalization are the same as the user settings file's
 * `keybindings.overrides` (U1): strings only, canonical chords such as
 * `Mod+Shift+P`. An unbound override has no representation (SET-08 decision).
 * Only overrides that differ from the default are written (see keybind-io.ts).
 *
 * Parsing never throws and never touches a service. Entries that cannot be
 * used are returned in `ignored` with a reason so the review screen can show
 * why; a broken file is returned as `invalid` so nothing is changed.
 */
import { normalizeKeybinding, type KeybindingPlatform } from "../../../../renderer/keybinding-service";

export const KEYBIND_FILE_VERSION = 1 as const;
export const KEYBIND_FILE_NAME = "keybind.json";
/** Upper bound on the text accepted from a picked file (a real file is a few KiB). */
export const KEYBIND_FILE_MAX_CHARS = 256 * 1024;

export const KEYBIND_IO_COMMAND_IDS = Object.freeze({
  exportKeybindings: "maginalia.settings.exportKeybindings",
  importKeybindings: "maginalia.settings.importKeybindings"
} as const);

/** Same shape as KeybindingService's own command id check (it is not exported). */
const COMMAND_ID_PATTERN = /^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)+$/iu;

export interface KeybindFile {
  readonly version: typeof KEYBIND_FILE_VERSION;
  readonly overrides: Readonly<Record<string, string>>;
}

/** Stable text: sorted ids, two-space indent, trailing newline, non-ASCII kept as is. */
export function serializeKeybindFile(overrides: Readonly<Record<string, string>>): string {
  const sorted = Object.fromEntries(Object.entries(overrides).sort(([left], [right]) => left.localeCompare(right)));
  const file: KeybindFile = { version: KEYBIND_FILE_VERSION, overrides: sorted };
  return `${JSON.stringify(file, null, 2)}\n`;
}

export type KeybindIgnoredReason =
  | "invalid-command-id"
  | "invalid-key"
  | "duplicate-key"
  | "unknown-command";

export interface KeybindIgnoredEntry {
  readonly commandId: string;
  readonly reason: KeybindIgnoredReason;
  /** The key text as found in the file when it was a string (for the explanation). */
  readonly raw?: string;
  /** For `duplicate-key`: the command that keeps the chord. */
  readonly keptCommandId?: string;
}

export interface KeybindParsedEntry {
  readonly commandId: string;
  /** Canonical chord (normalizeKeybinding). */
  readonly binding: string;
}

export interface KeybindParsedFile {
  readonly entries: readonly KeybindParsedEntry[];
  readonly ignored: readonly KeybindIgnoredEntry[];
  /** `null` values (a 0.2.0 "unbound"): not carried over. Only counted when allowed. */
  readonly unbound: number;
}

export type KeybindFileProblem =
  | "empty"
  | "too-large"
  | "not-json"
  | "not-object"
  | "missing-version"
  | "unsupported-version"
  | "bad-overrides";

export type KeybindParseResult =
  | ({ readonly kind: "ok" } & KeybindParsedFile)
  | { readonly kind: "invalid"; readonly problem: KeybindFileProblem; readonly message: string; readonly version?: number };

const PROBLEM_MESSAGES: Readonly<Record<KeybindFileProblem, string>> = {
  empty: "ファイルが空です。",
  "too-large": "ファイルが大きすぎます。キーバインドのファイルではない可能性があります。",
  "not-json": "JSON として読めません。ファイルが壊れているか、別の種類のファイルです。",
  "not-object": "キーバインドのファイルの形式ではありません（オブジェクトではありません）。",
  "missing-version": "version がないか、不正です。",
  "unsupported-version": "新しい版のアプリで書き出されたファイルのため、読み込めません。",
  "bad-overrides": "overrides がないか、不正です（コマンド ID とキーの対応表が必要です）。"
};

export function describeKeybindProblem(problem: KeybindFileProblem, version?: number): string {
  return problem === "unsupported-version" && version !== undefined
    ? `${PROBLEM_MESSAGES[problem]}（version ${version}）`
    : PROBLEM_MESSAGES[problem];
}

const IGNORED_MESSAGES: Readonly<Record<KeybindIgnoredReason, string>> = {
  "invalid-command-id": "コマンド ID の形式が正しくありません",
  "invalid-key": "キーの文字列が正しくありません",
  "duplicate-key": "ファイル内で同じキーが重複しています",
  "unknown-command": "このアプリに存在しないコマンドです"
};

/** Short noun phrases for counting (summarizeIgnored). */
const IGNORED_COUNT_LABELS: Readonly<Record<KeybindIgnoredReason, string>> = {
  "invalid-command-id": "コマンド ID の形式が正しくない",
  "invalid-key": "キーの文字列が正しくない",
  "duplicate-key": "キーが重複している",
  "unknown-command": "このアプリに存在しないコマンド"
};

export const MAX_DISPLAY_RAW_CHARS = 40;
export const MAX_DISPLAY_COMMAND_ID_CHARS = 80;

/** Shortens untrusted text for display (by code points, so a surrogate pair is never split). */
export function truncateForDisplay(text: string, max: number): string {
  const chars = Array.from(text);
  return chars.length <= max ? text : `${chars.slice(0, Math.max(0, max - 1)).join("")}…`;
}

export function describeIgnored(entry: KeybindIgnoredEntry): string {
  const base = IGNORED_MESSAGES[entry.reason];
  const raw = entry.raw === undefined ? "" : `（${truncateForDisplay(entry.raw, MAX_DISPLAY_RAW_CHARS)}）`;
  const kept = entry.reason === "duplicate-key" && entry.keptCommandId !== undefined
    ? `（${truncateForDisplay(entry.keptCommandId, MAX_DISPLAY_COMMAND_ID_CHARS)} が優先）`
    : "";
  return `${truncateForDisplay(entry.commandId, MAX_DISPLAY_COMMAND_ID_CHARS)}: ${base}${raw}${kept}`;
}

/** "reason N 件、reason N 件" for the reasons that actually occur. */
export function summarizeIgnored(ignored: readonly KeybindIgnoredEntry[]): string {
  const counts = new Map<KeybindIgnoredReason, number>();
  for (const entry of ignored) counts.set(entry.reason, (counts.get(entry.reason) ?? 0) + 1);
  return (Object.keys(IGNORED_COUNT_LABELS) as KeybindIgnoredReason[])
    .filter((reason) => counts.has(reason))
    .map((reason) => `${IGNORED_COUNT_LABELS[reason]} ${counts.get(reason)} 件`)
    .join("、");
}

function invalid(problem: KeybindFileProblem, version?: number): KeybindParseResult {
  return {
    kind: "invalid",
    problem,
    message: describeKeybindProblem(problem, version),
    ...(version === undefined ? {} : { version })
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export interface KeybindReadOptions {
  readonly allowNull?: boolean;
  /**
   * When given, only known commands take part in duplicate detection: an
   * unknown command is ignored ("unknown-command") before it can take a chord
   * from a valid entry. Without it every well-formed entry is kept here and the
   * import plan reports unknown commands later.
   */
  readonly isKnownCommand?: (commandId: string) => boolean;
}

/**
 * Normalizes an `overrides` object. Entries are visited in command-id order
 * and the first owner of a chord keeps it (the same rule KeybindingService
 * uses when it reads its own storage), so the result does not depend on the
 * key order of the file.
 */
export function readOverrideEntries(
  raw: Record<string, unknown>,
  platform: KeybindingPlatform,
  options: KeybindReadOptions = {}
): KeybindParsedFile {
  const entries: KeybindParsedEntry[] = [];
  const ignored: KeybindIgnoredEntry[] = [];
  const owners = new Map<string, string>();
  let unbound = 0;
  for (const [commandId, value] of Object.entries(raw).sort(([left], [right]) => left.localeCompare(right))) {
    if (commandId === "__proto__" || !COMMAND_ID_PATTERN.test(commandId)) {
      ignored.push({ commandId, reason: "invalid-command-id" });
      continue;
    }
    if (value === null && options.allowNull === true) {
      unbound += 1;
      continue;
    }
    const normalized = typeof value === "string" ? normalizeKeybinding(value, platform) : null;
    if (normalized === null) {
      ignored.push({ commandId, reason: "invalid-key", ...(typeof value === "string" ? { raw: value } : {}) });
      continue;
    }
    if (options.isKnownCommand !== undefined && !options.isKnownCommand(commandId)) {
      ignored.push({ commandId, reason: "unknown-command" });
      continue;
    }
    const kept = owners.get(normalized);
    if (kept !== undefined) {
      ignored.push({ commandId, reason: "duplicate-key", raw: normalized, keptCommandId: kept });
      continue;
    }
    owners.set(normalized, commandId);
    entries.push({ commandId, binding: normalized });
  }
  return { entries, ignored, unbound };
}

export function parseKeybindFile(
  text: string,
  platform: KeybindingPlatform,
  options: Pick<KeybindReadOptions, "isKnownCommand"> = {}
): KeybindParseResult {
  if (text.length > KEYBIND_FILE_MAX_CHARS) return invalid("too-large");
  const body = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  if (body.trim().length === 0) return invalid("empty");
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return invalid("not-json");
  }
  if (!isRecord(parsed)) return invalid("not-object");
  const { version } = parsed;
  if (typeof version !== "number" || !Number.isInteger(version) || version < 1) return invalid("missing-version");
  if (version > KEYBIND_FILE_VERSION) return invalid("unsupported-version", version);
  if (!isRecord(parsed.overrides)) return invalid("bad-overrides");
  return { kind: "ok", ...readOverrideEntries(parsed.overrides, platform, options) };
}
