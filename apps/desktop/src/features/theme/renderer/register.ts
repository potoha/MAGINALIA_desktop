/**
 * Composition root of the theme feature (0.2.3, THM-10). `registerTheme(deps)` is the single call the renderer
 * entry makes. It
 * 1. paints the theme cached by the previous run (before the themes file is read, to avoid a flash);
 * 2. builds the ThemeService over `window.maginalia.theme` and starts loading the themes file;
 * 3. registers the theme commands (every action is reachable from the Command Palette);
 * 4. returns the settings-panel category ("テーマ"), which the entry hands to `registerSettingsPanel`.
 */
import type { CommandRegistry } from "../../../renderer/command-registry";
import type { PanelCategoryProvider } from "../../settings-panel/renderer/panel/category-provider";
import { BUILTIN_THEMES } from "../shared/builtin-themes";
import type { ThemePreloadApi } from "../shared/preload-api";
import { THEME_COMMANDS, THEME_COMMAND_CATEGORY, builtinThemeCommandId } from "../manifest";
import { THEME_CATEGORY_ID, createThemeCategory } from "./theme-category";
import { createThemeEngine, type EditorThemeColors, type EditorThemePort, type ThemeCacheStorage } from "./theme-engine";
import { createThemeService, type ThemeNotice, type ThemeService } from "./theme-service";
import "./theme.css";

export interface RegisterThemeDeps {
  readonly document: Document;
  readonly commandRegistry: CommandRegistry;
  /** `window.maginalia.theme`. Undefined (an older preload): the paper theme, nothing is saved. */
  readonly api: ThemePreloadApi | undefined;
  /** Opens the settings tab at a category (the settings panel's `openCategory`). Resolved lazily. */
  readonly openSettingsCategory: (categoryId: string) => void | Promise<unknown>;
  /** Surfaces a notice outside the panel (the application's status line). */
  readonly reportStatus: (notice: ThemeNotice) => void;
  /** Defaults to the Monaco adapter, loaded lazily. */
  readonly editor?: EditorThemePort | null;
  /** When provided and returning false, defers loading the Monaco theme adapter until syncEditorTheme(). */
  readonly shouldApplyEditorTheme?: () => boolean;
  /** Defaults to localStorage (null when unusable). */
  readonly storage?: ThemeCacheStorage | null;
}

export interface ThemeRegistration {
  readonly service: ThemeService;
  readonly category: PanelCategoryProvider;
  readonly ready: Promise<void>;
  syncEditorTheme(): void;
  dispose(): void;
}

function defaultStorage(): ThemeCacheStorage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/** Monaco is already part of the renderer bundle; the adapter is imported lazily so node tests and CM6 startup never load it. */
function lazyMonacoPort(shouldApply?: () => boolean): EditorThemePort & { sync(): void } {
  let pending: EditorThemeColors | null = null;
  let port: EditorThemePort | null = null;
  let loading = false;
  const loadAndApply = (): void => {
    if (port !== null) {
      if (pending !== null) port.apply(pending);
      return;
    }
    if (loading || shouldApply?.() === false) return;
    loading = true;
    void import("./monaco-theme").then(({ createMonacoThemePort }) => {
      port = createMonacoThemePort();
      if (pending !== null) port.apply(pending);
    }).catch(() => undefined);
  };
  return {
    apply(colors) {
      pending = colors;
      loadAndApply();
    },
    sync() {
      loadAndApply();
    }
  };
}

const COMMAND_DETAILS: Readonly<Record<string, { description: string; keywords: readonly string[] }>> = Object.freeze({
  "maginalia.theme.open": { description: "設定のテーマ（プリセットとテーマエディタ）を開きます。", keywords: ["theme", "appearance", "color", "dark", "テーマ", "配色", "外観", "ダーク"] },
  "maginalia.theme.next": { description: "次のテーマに切り替えます（同梱と自作のテーマを順に）。", keywords: ["theme", "switch", "toggle", "テーマ", "切り替え"] },
  "maginalia.theme.export": { description: "現在のテーマをファイルに書き出します。", keywords: ["theme", "export", "share", "テーマ", "書き出し", "共有"] },
  "maginalia.theme.import": { description: "テーマのファイルを読み込み、自作のテーマとして追加して適用します。", keywords: ["theme", "import", "テーマ", "読み込み"] }
});

export function registerTheme(deps: RegisterThemeDeps): ThemeRegistration {
  const lazyPort = deps.editor === undefined ? lazyMonacoPort(deps.shouldApplyEditorTheme) : null;
  const engine = createThemeEngine({
    document: deps.document,
    editor: lazyPort ?? deps.editor,
    storage: deps.storage === undefined ? defaultStorage() : deps.storage
  });
  engine.applyCached();
  const service = createThemeService({ engine, api: deps.api, notify: deps.reportStatus });
  const category = createThemeCategory({ service });
  const disposers: Array<() => void> = [];

  const report = (result: { ok: boolean; message?: string }): void => {
    if (!result.ok) deps.reportStatus({ level: "error", message: result.message ?? "テーマの操作に失敗しました。" });
  };

  const handlers: Record<string, () => Promise<void>> = {
    "maginalia.theme.open": async () => { await deps.openSettingsCategory(THEME_CATEGORY_ID); },
    "maginalia.theme.next": async () => {
      const themes = service.list();
      const index = themes.findIndex((theme) => theme.id === service.activeId());
      const next = themes[(index + 1) % themes.length]!;
      const result = await service.select(next.id);
      report(result);
      if (result.ok) deps.reportStatus({ level: "info", message: `テーマ「${next.name}」に切り替えました。` });
    },
    "maginalia.theme.export": async () => report(await service.exportTheme(service.activeId())),
    "maginalia.theme.import": async () => report(await service.importTheme())
  };
  for (const theme of BUILTIN_THEMES) {
    handlers[builtinThemeCommandId(theme.id)] = async () => {
      const result = await service.select(theme.id);
      report(result);
      if (result.ok) deps.reportStatus({ level: "info", message: `テーマ「${theme.name}」を適用しました。` });
    };
  }

  for (const command of THEME_COMMANDS) {
    const handler = handlers[command.id];
    if (handler === undefined) throw new Error(`Theme command without a handler: ${command.id}`);
    const details = COMMAND_DETAILS[command.id] ?? { description: command.description, keywords: ["theme", "テーマ", ...command.keywords] };
    disposers.push(deps.commandRegistry.register({
      id: command.id,
      title: command.title,
      description: details.description,
      category: THEME_COMMAND_CATEGORY,
      keywords: details.keywords
    }, handler));
  }

  const ready = service.load();
  return {
    service,
    category,
    ready,
    syncEditorTheme(): void {
      lazyPort?.sync();
    },
    dispose(): void {
      for (const dispose of disposers.splice(0).reverse()) dispose();
    }
  };
}
