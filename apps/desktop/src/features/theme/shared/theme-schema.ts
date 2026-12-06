/**
 * Theme data model and the durable file formats of the theme feature (THM-03, THM-06, THM-08).
 *
 * Pure and environment-neutral: no DOM, Electron or Node imports, so the main process and the renderer
 * share it. A theme is a set of core colors (the Figma Variables, tokens.generated.ts) plus an optional
 * user CSS block. Role colors are not stored: every theme except the paper theme derives them from the
 * core colors (tokens.generated.css, `:root[data-theme-derive="roles"]`).
 */
import { CORE_COLOR_TOKENS } from "./tokens.generated";

export type ThemeScheme = "light" | "dark";

export interface ThemeDefinition {
  /** Built-in: `builtin.<name>`. User: `user.<uuid-like>`. */
  readonly id: string;
  readonly name: string;
  readonly scheme: ThemeScheme;
  /** Every core color name, as #rrggbb. */
  readonly colors: Readonly<Record<string, string>>;
  /** User CSS appended after the application styles (sanitized before use). Empty for none. */
  readonly css: string;
}

/** `userData/themes/themes.json`. Paths never appear in it. */
export interface ThemesFile {
  readonly version: typeof THEMES_FILE_VERSION;
  /** A built-in or user theme id. An unknown id falls back to the paper theme when applied. */
  readonly activeThemeId: string;
  readonly themes: readonly ThemeDefinition[];
}

/** A shared theme file (`*.maginalia-theme.json`), written by export and read by import. */
export interface PortableThemeFile {
  readonly format: typeof PORTABLE_THEME_FORMAT;
  readonly version: typeof PORTABLE_THEME_VERSION;
  readonly theme: { readonly name: string; readonly scheme: ThemeScheme; readonly colors: Readonly<Record<string, string>>; readonly css: string };
}

export const THEMES_FILE_VERSION = 1 as const;
export const THEMES_RELATIVE_PATH = "themes/themes.json";
export const PORTABLE_THEME_FORMAT = "maginalia-theme" as const;
export const PORTABLE_THEME_VERSION = 1 as const;
export const PORTABLE_THEME_EXTENSION = ".maginalia-theme.json";

export const MAX_THEME_NAME_LENGTH = 40;
export const MAX_THEME_CSS_LENGTH = 64 * 1024;
export const MAX_USER_THEMES = 50;
/** Upper bound of a themes file or a portable theme file read from disk. */
export const MAX_THEME_FILE_BYTES = 4 * 1024 * 1024;

export const CORE_COLOR_NAMES: readonly string[] = Object.freeze(CORE_COLOR_TOKENS.map((token) => token.name));

const HEX = /^#[0-9a-f]{6}$/u;
const USER_ID = /^user\.[a-z0-9][a-z0-9-]{0,63}$/u;
const BUILTIN_ID = /^builtin\.[a-z0-9][a-z0-9-]{0,63}$/u;

export type ThemeParseResult<T> =
  | { readonly kind: "ok"; readonly value: T; readonly dropped: number }
  | { readonly kind: "corrupt"; readonly reason: string }
  | { readonly kind: "unsupported-version"; readonly version: number };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isUserThemeId(id: string): boolean {
  return USER_ID.test(id);
}

export function isThemeId(id: unknown): id is string {
  return typeof id === "string" && (USER_ID.test(id) || BUILTIN_ID.test(id));
}

/** Trims and checks a theme name. Returns the normalized name, or an error message (Japanese, user-facing). */
export function normalizeThemeName(raw: unknown): { readonly name: string } | { readonly error: string } {
  if (typeof raw !== "string") return { error: "テーマ名を入力してください。" };
  const name = raw.replace(/\s+/gu, " ").trim();
  if (name.length === 0) return { error: "テーマ名を入力してください。" };
  if ([...name].length > MAX_THEME_NAME_LENGTH) return { error: `テーマ名は ${MAX_THEME_NAME_LENGTH} 文字以内にしてください。` };
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/u.test(name)) return { error: "テーマ名に制御文字は使えません。" };
  return { name };
}

export function normalizeHexColor(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  let value = raw.trim().toLowerCase();
  if (/^#[0-9a-f]{3}$/u.test(value)) value = `#${[...value.slice(1)].map((c) => c + c).join("")}`;
  return HEX.test(value) ? value : null;
}

/**
 * Reads a color map. Every core color is required; unknown names are dropped (counted), so a theme written
 * by a newer build with more core colors still loads.
 */
export function readColors(raw: unknown): { readonly colors: Record<string, string>; readonly dropped: number } | string {
  if (!isRecord(raw)) return "colors is not an object.";
  const colors: Record<string, string> = {};
  for (const name of CORE_COLOR_NAMES) {
    const value = normalizeHexColor(raw[name]);
    if (value === null) return `colors.${name} is missing or not a #rrggbb color.`;
    colors[name] = value;
  }
  const dropped = Object.keys(raw).filter((key) => !CORE_COLOR_NAMES.includes(key)).length;
  return { colors, dropped };
}

function readThemeBody(raw: Record<string, unknown>): { name: string; scheme: ThemeScheme; colors: Record<string, string>; css: string; dropped: number } | string {
  const name = normalizeThemeName(raw.name);
  if ("error" in name) return "name is invalid.";
  if (raw.scheme !== "light" && raw.scheme !== "dark") return "scheme must be light or dark.";
  const colors = readColors(raw.colors);
  if (typeof colors === "string") return colors;
  const css = raw.css === undefined ? "" : raw.css;
  if (typeof css !== "string" || css.length > MAX_THEME_CSS_LENGTH) return "css is not a string or is too long.";
  return { name: name.name, scheme: raw.scheme, colors: colors.colors, css, dropped: colors.dropped };
}

function parseJson(text: string): unknown {
  return JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
}

/** Parses `themes.json`. Invalid user themes are dropped (counted); a bad envelope is `corrupt`. */
export function parseThemesFile(text: string): ThemeParseResult<ThemesFile> {
  let raw: unknown;
  try {
    raw = parseJson(text);
  } catch {
    return { kind: "corrupt", reason: "The file is not valid JSON." };
  }
  if (!isRecord(raw)) return { kind: "corrupt", reason: "The file does not contain a JSON object." };
  if (typeof raw.version !== "number" || !Number.isInteger(raw.version) || raw.version < 1) {
    return { kind: "corrupt", reason: "The version is missing or invalid." };
  }
  if (raw.version > THEMES_FILE_VERSION) return { kind: "unsupported-version", version: raw.version };
  if (!Array.isArray(raw.themes)) return { kind: "corrupt", reason: "themes is not a list." };
  const themes: ThemeDefinition[] = [];
  const seen = new Set<string>();
  let dropped = 0;
  for (const entry of raw.themes) {
    if (!isRecord(entry) || typeof entry.id !== "string" || !isUserThemeId(entry.id) || seen.has(entry.id) || themes.length >= MAX_USER_THEMES) {
      dropped += 1;
      continue;
    }
    const body = readThemeBody(entry);
    if (typeof body === "string") {
      dropped += 1;
      continue;
    }
    seen.add(entry.id);
    dropped += body.dropped;
    themes.push(Object.freeze({ id: entry.id, name: body.name, scheme: body.scheme, colors: Object.freeze(body.colors), css: body.css }));
  }
  const activeThemeId = isThemeId(raw.activeThemeId) ? raw.activeThemeId : "builtin.paper";
  return { kind: "ok", value: Object.freeze({ version: THEMES_FILE_VERSION, activeThemeId, themes: Object.freeze(themes) }), dropped };
}

export function serializeThemesFile(file: ThemesFile): string {
  return `${JSON.stringify({
    version: THEMES_FILE_VERSION,
    activeThemeId: file.activeThemeId,
    themes: file.themes.map((theme) => ({ id: theme.id, name: theme.name, scheme: theme.scheme, colors: theme.colors, css: theme.css }))
  }, null, 2)}\n`;
}

/** Checks a whole `ThemesFile` value received over IPC (the renderer is not trusted to send a valid one). */
export function validateThemesFile(value: unknown): ThemesFile | null {
  if (!isRecord(value)) return null;
  const parsed = parseThemesFile(JSON.stringify(value));
  if (parsed.kind !== "ok" || parsed.dropped > 0) return null;
  return parsed.value;
}

export function parsePortableTheme(text: string): ThemeParseResult<PortableThemeFile["theme"]> {
  let raw: unknown;
  try {
    raw = parseJson(text);
  } catch {
    return { kind: "corrupt", reason: "テーマのファイルが JSON ではありません。" };
  }
  if (!isRecord(raw) || raw.format !== PORTABLE_THEME_FORMAT) return { kind: "corrupt", reason: "MAGINALIA のテーマのファイルではありません。" };
  if (typeof raw.version !== "number" || !Number.isInteger(raw.version) || raw.version < 1) return { kind: "corrupt", reason: "テーマのファイルの版が正しくありません。" };
  if (raw.version > PORTABLE_THEME_VERSION) return { kind: "unsupported-version", version: raw.version };
  if (!isRecord(raw.theme)) return { kind: "corrupt", reason: "テーマの内容がありません。" };
  const body = readThemeBody(raw.theme);
  if (typeof body === "string") return { kind: "corrupt", reason: `テーマの内容が正しくありません（${body}）` };
  return { kind: "ok", value: Object.freeze({ name: body.name, scheme: body.scheme, colors: Object.freeze(body.colors), css: body.css }), dropped: body.dropped };
}

export function serializePortableTheme(theme: ThemeDefinition): string {
  const file: PortableThemeFile = {
    format: PORTABLE_THEME_FORMAT,
    version: PORTABLE_THEME_VERSION,
    theme: { name: theme.name, scheme: theme.scheme, colors: theme.colors, css: theme.css }
  };
  return `${JSON.stringify(file, null, 2)}\n`;
}

/** A file name for export: the theme name with characters Windows forbids replaced. */
export function portableThemeFileName(name: string): string {
  // eslint-disable-next-line no-control-regex
  const safe = name.replace(/[\\/:*?"<>|\u0000-\u001f]/gu, "_").replace(/[. ]+$/u, "").trim();
  return `${safe.length > 0 ? safe : "theme"}${PORTABLE_THEME_EXTENSION}`;
}
