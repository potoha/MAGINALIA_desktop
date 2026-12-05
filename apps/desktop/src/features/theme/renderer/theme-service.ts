/**
 * Theme state of the renderer (THM-03, THM-05, THM-08, THM-09): the bundled presets, the user's presets,
 * and the active theme. The themes file in userData is the only durable store; this service keeps a copy,
 * applies changes through the ThemeEngine, and writes the file after every change.
 *
 * - A failed write is reported and the in-memory state is kept (the user sees the theme they picked);
 *   the next successful write saves it.
 * - A file from a newer build (`unsupported-version`) makes the service read-only for this run: themes can be
 *   previewed, but nothing is written, so the newer file is never damaged.
 */
import { BUILTIN_THEMES, PAPER_THEME_ID, findBuiltinTheme, paperTheme } from "../shared/builtin-themes";
import type { ThemePreloadApi } from "../shared/preload-api";
import {
  MAX_USER_THEMES,
  THEMES_FILE_VERSION,
  isUserThemeId,
  normalizeThemeName,
  parsePortableTheme,
  serializePortableTheme,
  type ThemeDefinition,
  type ThemeScheme,
  type ThemesFile
} from "../shared/theme-schema";
import type { ThemeEngine } from "./theme-engine";

export interface ThemeDraft {
  readonly name: string;
  readonly scheme: ThemeScheme;
  readonly colors: Readonly<Record<string, string>>;
  readonly css: string;
}

export type ThemeNoticeLevel = "info" | "warning" | "error";
export interface ThemeNotice {
  readonly level: ThemeNoticeLevel;
  readonly message: string;
}

export type ThemeOperationResult = { readonly ok: true; readonly themeId?: string } | { readonly ok: false; readonly message: string };

export interface ThemeService {
  /** Reads the themes file and applies the active theme. */
  load(): Promise<void>;
  list(): readonly ThemeDefinition[];
  get(id: string): ThemeDefinition | undefined;
  activeId(): string;
  active(): ThemeDefinition;
  readOnly(): boolean;
  select(id: string): Promise<ThemeOperationResult>;
  /** Applies a draft without saving it (live preview in the editor). `null` restores the active theme. */
  preview(draft: ThemeDraft | null): void;
  saveAsNew(draft: ThemeDraft): Promise<ThemeOperationResult>;
  update(id: string, draft: ThemeDraft): Promise<ThemeOperationResult>;
  remove(id: string): Promise<ThemeOperationResult>;
  exportTheme(id: string): Promise<ThemeOperationResult>;
  importTheme(): Promise<ThemeOperationResult>;
  onDidChange(listener: () => void): () => void;
}

export interface ThemeServiceDeps {
  readonly engine: ThemeEngine;
  /** `window.maginalia.theme`; undefined (an older preload) leaves the paper theme and saves nothing. */
  readonly api: ThemePreloadApi | undefined;
  readonly notify: (notice: ThemeNotice) => void;
  /** Only for tests. */
  readonly newId?: () => string;
}

function randomId(): string {
  const bytes = new Uint8Array(8);
  globalThis.crypto.getRandomValues(bytes);
  return `user.${Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

function uniqueName(name: string, taken: readonly string[]): string {
  if (!taken.includes(name)) return name;
  for (let index = 2; index < 1000; index += 1) {
    const candidate = `${name} (${index})`;
    if (!taken.includes(candidate)) return candidate;
  }
  return name;
}

export function createThemeService(deps: ThemeServiceDeps): ThemeService {
  let userThemes: readonly ThemeDefinition[] = [];
  let activeThemeId = PAPER_THEME_ID;
  let readOnly = deps.api === undefined;
  let previewing = false;
  const listeners = new Set<() => void>();
  const newId = deps.newId ?? randomId;

  const emit = (): void => {
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch {
        // A broken listener must not stop the others.
      }
    }
  };

  const get = (id: string): ThemeDefinition | undefined => findBuiltinTheme(id) ?? userThemes.find((theme) => theme.id === id);
  const active = (): ThemeDefinition => get(activeThemeId) ?? paperTheme();

  function applyActive(): void {
    previewing = false;
    deps.engine.apply(active());
  }

  async function persist(): Promise<boolean> {
    if (readOnly || deps.api === undefined) {
      if (deps.api !== undefined) deps.notify({ level: "warning", message: "新しい版の MAGINALIA のテーマ設定があるため、この変更は保存されません。" });
      return deps.api === undefined;
    }
    const file: ThemesFile = { version: THEMES_FILE_VERSION, activeThemeId, themes: userThemes };
    try {
      const result = await deps.api.save(file);
      if (result?.kind === "saved") return true;
      deps.notify({ level: "error", message: result?.kind === "error" ? result.message : "テーマの設定を保存できませんでした。" });
    } catch {
      deps.notify({ level: "error", message: "テーマの設定を保存できませんでした。" });
    }
    return false;
  }

  function buildTheme(id: string, draft: ThemeDraft): ThemeDefinition | string {
    const name = normalizeThemeName(draft.name);
    if ("error" in name) return name.error;
    return Object.freeze({ id, name: name.name, scheme: draft.scheme, colors: Object.freeze({ ...draft.colors }), css: draft.css });
  }

  function reportCss(theme: ThemeDefinition): void {
    const applied = deps.engine.current();
    if (applied === null || applied.themeId !== theme.id) return;
    const { removedImports, removedUrls, truncated } = applied.css;
    if (removedImports + removedUrls > 0 || truncated) {
      deps.notify({ level: "warning", message: "テーマの CSS のうち、外部の読み込み（@import、data: 以外の url()、エスケープ）は無効にしました。" });
    }
  }

  return {
    async load() {
      if (deps.api === undefined) {
        applyActive();
        emit();
        return;
      }
      try {
        const result = await deps.api.load();
        if (result?.kind === "ok") {
          userThemes = result.file.themes;
          activeThemeId = get(result.file.activeThemeId) ? result.file.activeThemeId : PAPER_THEME_ID;
          if (result.notice === "quarantined") deps.notify({ level: "warning", message: "テーマの設定ファイルが壊れていたため退避し、既定のテーマで起動しました。" });
          if (result.notice === "dropped") deps.notify({ level: "warning", message: "読み込めないテーマがあったため、一部を除いて読み込みました。" });
        } else if (result?.kind === "unsupported-version") {
          readOnly = true;
          deps.notify({ level: "warning", message: "新しい版の MAGINALIA のテーマ設定があるため、テーマは既定のまま、変更は保存しません。" });
        } else {
          deps.notify({ level: "error", message: result?.kind === "error" ? result.message : "テーマの設定を読み込めませんでした。" });
        }
      } catch {
        deps.notify({ level: "error", message: "テーマの設定を読み込めませんでした。" });
      }
      applyActive();
      reportCss(active());
      emit();
    },
    list: () => [...BUILTIN_THEMES, ...userThemes],
    get,
    activeId: () => activeThemeId,
    active,
    readOnly: () => readOnly,
    async select(id) {
      const theme = get(id);
      if (theme === undefined) return { ok: false, message: "そのテーマは見つかりません。" };
      activeThemeId = id;
      applyActive();
      reportCss(theme);
      emit();
      await persist();
      return { ok: true, themeId: id };
    },
    preview(draft) {
      if (draft === null) {
        if (previewing) applyActive();
        return;
      }
      const theme = buildTheme("user.preview", { ...draft, name: draft.name.trim().length > 0 ? draft.name : "プレビュー" });
      if (typeof theme === "string") return;
      previewing = true;
      deps.engine.apply(theme);
    },
    async saveAsNew(draft) {
      if (userThemes.length >= MAX_USER_THEMES) return { ok: false, message: `保存できるテーマは ${MAX_USER_THEMES} 件までです。` };
      const named = { ...draft, name: uniqueName(draft.name.trim(), [...BUILTIN_THEMES, ...userThemes].map((theme) => theme.name)) };
      const theme = buildTheme(newId(), named);
      if (typeof theme === "string") return { ok: false, message: theme };
      userThemes = [...userThemes, theme];
      activeThemeId = theme.id;
      applyActive();
      reportCss(theme);
      emit();
      await persist();
      return { ok: true, themeId: theme.id };
    },
    async update(id, draft) {
      if (!isUserThemeId(id) || !userThemes.some((theme) => theme.id === id)) return { ok: false, message: "同梱のテーマは上書きできません。新しいテーマとして保存してください。" };
      const theme = buildTheme(id, draft);
      if (typeof theme === "string") return { ok: false, message: theme };
      userThemes = userThemes.map((entry) => (entry.id === id ? theme : entry));
      activeThemeId = id;
      applyActive();
      reportCss(theme);
      emit();
      await persist();
      return { ok: true, themeId: id };
    },
    async remove(id) {
      if (!isUserThemeId(id) || !userThemes.some((theme) => theme.id === id)) return { ok: false, message: "同梱のテーマは削除できません。" };
      userThemes = userThemes.filter((theme) => theme.id !== id);
      if (activeThemeId === id) activeThemeId = PAPER_THEME_ID;
      applyActive();
      emit();
      await persist();
      return { ok: true };
    },
    async exportTheme(id) {
      const theme = get(id);
      if (theme === undefined) return { ok: false, message: "そのテーマは見つかりません。" };
      if (deps.api === undefined) return { ok: false, message: "テーマの書き出しは利用できません。" };
      try {
        const result = await deps.api.exportTheme({ suggestedName: theme.name, text: serializePortableTheme(theme) });
        if (result?.kind === "saved") {
          deps.notify({ level: "info", message: `テーマ「${theme.name}」を書き出しました。` });
          return { ok: true, themeId: id };
        }
        if (result?.kind === "cancelled") return { ok: true };
        return { ok: false, message: result?.kind === "error" ? result.message : "テーマを書き出せませんでした。" };
      } catch {
        return { ok: false, message: "テーマを書き出せませんでした。" };
      }
    },
    async importTheme() {
      if (deps.api === undefined) return { ok: false, message: "テーマの読み込みは利用できません。" };
      let picked;
      try {
        picked = await deps.api.importTheme();
      } catch {
        return { ok: false, message: "テーマのファイルを読めませんでした。" };
      }
      if (picked?.kind === "cancelled") return { ok: true };
      if (picked?.kind !== "picked") return { ok: false, message: picked?.kind === "error" ? picked.message : "テーマのファイルを読めませんでした。" };
      const parsed = parsePortableTheme(picked.text);
      if (parsed.kind === "unsupported-version") return { ok: false, message: "新しい版の MAGINALIA で作られたテーマのため、読み込めません。" };
      if (parsed.kind === "corrupt") return { ok: false, message: parsed.reason };
      const result = await this.saveAsNew(parsed.value);
      if (result.ok) deps.notify({ level: "info", message: `テーマ「${get(result.themeId!)?.name ?? parsed.value.name}」を読み込んで適用しました。` });
      return result;
    },
    onDidChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    }
  };
}
