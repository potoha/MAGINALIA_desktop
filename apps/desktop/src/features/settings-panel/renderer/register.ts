/**
 * Composition root of the settings-panel module (U9, SET-12). `registerSettingsPanel(deps)` is the single
 * call the application's renderer entry makes: it builds the sync layer, the central-pane tab, the panel,
 * the dialogs, the shortcuts categories and the commands, registers the commands with the
 * CommandRegistry, starts the startup hydrate, and returns the few handles the entry needs
 * (the KeybindingService, the modal state for the native menu, the Ctrl+W hook).
 *
 * It replaces the 0.2.0 SettingsCenter block of renderer/main.ts (the legacy settings-center.ts and its
 * stylesheet rules have been removed).
 *
 * Wiring rules this file enforces (from the U3 / U7 / U8 reports):
 * - the KeybindingService is built with `storage: null` (the user file is the only store of overrides);
 *   the 0.2.0 localStorage keybinding data is only READ (a snapshot of the raw string taken before the
 *   service exists) and is offered through the SET-16 question after hydrate;
 * - hydrate runs after the synchronous command registration of the entry (its first step is an IPC round
 *   trip, which completes in a later task); commands registered later (Mods) are adopted by the sync layer;
 * - `dismissServiceView` goes to `createSettingsCommands` only, never to the tab host: the Reviewer is
 *   closed after a confirmation, by the existing `maginalia.shelf.closeReviewer` command. The confirmation is a
 *   DOM dialog, which the Reviewer's native view would cover, so `suspendServiceView` / `resumeServiceView`
 *   park and restore that view around it;
 * - Ctrl+W with the settings tab in front is claimed here (`claimCloseChord`), not left to the native
 *   Window > Close role, which would quit the application;
 * - while a shortcut recorder is armed (or a settings dialog is open) the native menu and the global key
 *   handler must not run commands: `isModalOpen()` feeds the menu snapshot, and a window capture keydown
 *   listener registered HERE (before the entry's own, so it runs first) marks the recorder's key events as
 *   handled (`preventDefault`), which the entry's handler honours with its `event.defaultPrevented` return.
 *   The order is pinned by boundary.test.ts.
 */
import { EXPORT_SETTINGS_CATEGORY, NOTE_FORMAT_CATEGORY } from "../../../renderer/export-settings-registration";
import type { CommandContext } from "../../../renderer/command-context";
import type { CommandRegistry } from "../../../renderer/command-registry";
import { APPLICATION_MENU_ROLE_KEYBINDINGS } from "../../../application-menu-contract";
import { parseKeyboardEvent, type KeybindingPlatform, type KeybindingService, type KeybindingStorage } from "../../../renderer/keybinding-service";
import type { SettingsRegistry } from "../../../renderer/settings-registry";
import { SETTINGS_PANEL_COMMAND_CATEGORY, SETTINGS_PANEL_COMMANDS } from "../manifest";
import type { SettingsPanelPreloadApi } from "../shared/preload-api";
import { createConfirmDialog, type ConfirmDialog } from "./commands/confirm-dialog";
import { createFocusedSettingTracker, isInside } from "./commands/focused-setting";
import { createSettingsCommands, type SettingsCommands, type SettingsNotice } from "./commands/settings-commands";
import { createDomCentralTabHost, type CentralTabHost } from "./host/central-tab-host";
import { createSettingsTabHost, type OpenSettingsTabOptions, type SettingsTabHost } from "./host/settings-tab-host";
import { LEGACY_KEYBINDINGS_STORAGE_KEY, detectLegacyKeybindings, runLegacyKeybindingPrompt } from "./keybind-io/legacy-keybindings";
import { createKeybindIo, type KeybindFilePort, type KeybindPersistConfirmation } from "./keybind-io/keybind-io";
import { createKeybindReviewDialog, type KeybindReviewDialog } from "./keybind-io/keybind-review-dialog";
import { createSettingsPanelKeybindingService } from "./keybinding-service-factory";
import { createActionsBar, type ActionsBar } from "./panel/actions-bar";
import type { PanelCategoryProvider } from "./panel/category-provider";
import { createSettingsPanelView, type SettingsPanelView } from "./panel/panel-view";
import { createProjectSettingsAdapter } from "./project-settings-adapter";
import { createNoticeLog, describeProjectSyncNotices, describeUserSyncNotices, type PanelNotice } from "./settings-notices";
import type { SettingsPanelPort } from "./settings-port";
import { createCheatsheetCategory } from "./shortcuts/cheatsheet-category";
import { createShortcutsCategory, isRecorderPassThroughKey } from "./shortcuts/shortcuts-category";
import { CHEATSHEET_CATEGORY_ID, SHORTCUTS_CATEGORY_ID } from "./shortcuts/shortcuts-model";
import { createUserSettingsSync } from "./user-settings-sync";
import "./settings-panel.css";

export interface RegisterSettingsPanelDeps {
  readonly document: Document;
  readonly commandRegistry: CommandRegistry;
  readonly settingsRegistry: SettingsRegistry;
  /** `window.maginalia.settingsPanel`. Undefined (an older preload): settings run on defaults and nothing is saved. */
  readonly api: SettingsPanelPreloadApi | undefined;
  readonly getContext: () => CommandContext;
  /** Calls `listener` whenever the command context changes (and once at subscription); used to follow the open project. */
  readonly subscribeContext: (listener: () => void) => () => void;
  /** `projectController.getState().project?.projectId`, or null when no project is open. */
  readonly getProjectId: () => string | null;
  /** The application's command dispatcher (resolves false when the command failed). */
  readonly executeCommand: (commandId: string) => Promise<boolean>;
  /** True while the Reviewer service view (a native view over the editor area) is open. */
  readonly isServiceViewOpen: () => boolean;
  /**
   * Moves the Reviewer's native view out of sight (without closing it) so the Reviewer warning dialog, a DOM element
   * that a native view always covers, can be seen and answered. Resolves when the view is out of the way.
   */
  readonly suspendServiceView: () => void | Promise<void>;
  /** Undoes `suspendServiceView` (the warning was cancelled, or closing the Reviewer failed). */
  readonly resumeServiceView: () => void | Promise<void>;
  /** Surfaces a notice outside the panel (the application's status line). */
  readonly reportStatus: (notice: SettingsNotice) => void;
  /** The modal state (`isModalOpen()`) changed: the native menu snapshot must be rebuilt. */
  readonly onModalStateChange: () => void;
  /** Holds the 0.2.0 keybinding data and the SET-16 marker. Defaults to `localStorage` (null when it is unusable). */
  readonly storage?: KeybindingStorage | null;
  /** Defaults to the global window. */
  readonly window?: Pick<Window, "addEventListener" | "removeEventListener"> | null;
  /** Only for tests; defaults to the platform detected from `navigator.platform`. */
  readonly platform?: KeybindingPlatform;
  /**
   * Categories contributed by other feature modules (0.2.3: the theme category, features/theme). They are placed
   * before the shortcuts categories. A provider with id "theme" replaces the disabled theme placeholder (SET-13).
   */
  readonly extraCategories?: readonly PanelCategoryProvider[];
  /**
   * Windows of their own for the settings and the export settings (exo protocol 1.3 presenter). `open` resolves
   * false when there is none, and the settings open as a tab as before. The content arrives through
   * `mountPanel` / `mountExportPanel`.
   */
  readonly windows?: {
    open(view: "settings" | "export"): Promise<boolean>;
    close(view: "settings" | "export"): Promise<void>;
  };
  /** Category provider of the export window (its 「書き出し設定を開く」 stays in that window). */
  readonly exportCategory?: (openExportSettings: () => void) => PanelCategoryProvider;
}

export interface SettingsPanelRegistration {
  /** The application's KeybindingService (storage: null; persistence is the settings file's job). */
  readonly keybindingService: KeybindingService;
  /** A shortcut is being recorded or a settings dialog is open: native menu commands must wait. */
  isModalOpen(): boolean;
  /** Gives the shortcut recorder first claim on another window's keys (an exo child window). */
  attachWindow(target: Pick<Window, "addEventListener" | "removeEventListener">): () => void;
  /** Commands the native menu may still run while `isModalOpen()`. */
  readonly commandsAllowedWhileModal: ReadonlySet<string>;
  /**
   * Ctrl+W hook for `maginalia.document.closeView`: closes the settings tab and returns true when it is in front
   * (the document behind it is not touched); false when the command should close the active document as usual.
   */
  closeIfSelected(): boolean;
  /** Resolves when the startup hydrate (and the legacy-keybinding question) has finished. */
  readonly ready: Promise<void>;
  /** Resolves when every user-settings write queued so far has settled (true = the last write did not fail). Used before a reload. */
  flushUserSettings(): Promise<boolean>;
  /** Opens the settings tab at a category (a registered category name or a provider id), like `maginalia.settings.open`. */
  openCategory(category: string): Promise<void>;
  /** Shows a category of the export settings: in the export window when there is one, else like `openCategory`. */
  openExportCategory(category: string): Promise<void>;
  /** Puts the settings panel into a window's element (made in its document). Returns the disposer. */
  mountPanel(host: HTMLElement): () => void;
  /** The 「書き出し」 and 「注の書式設定」 rows and the export presets only. */
  mountExportPanel(host: HTMLElement): () => void;
  dispose(): void;
}

/** The command whose Ctrl+W hook lives in the entry (`closeIfSelected`); its current chord (default Mod+W) is read here. */
const CLOSE_VIEW_COMMAND_ID = "maginalia.document.closeView";

type CommandDetails = { readonly description: string; readonly keywords: readonly string[] };

const COMMAND_DETAILS: Readonly<Record<string, CommandDetails>> = Object.freeze({
  "maginalia.settings.open": { description: "表示と書き出しの設定を開きます。", keywords: ["settings", "preferences", "configuration", "設定"] },
  "maginalia.settings.shortcuts": { description: "登録済みコマンドのショートカットを編集します。", keywords: ["keyboard", "shortcut", "keybinding", "settings", "キーボード", "ショートカット"] },
  "maginalia.help.cheatSheet": { description: "現在利用できるコマンドとショートカットを表示します。", keywords: ["help", "cheat sheet", "shortcut", "keyboard", "一覧", "ショートカット"] },
  "maginalia.settings.close": { description: "設定のタブを閉じます。", keywords: ["settings", "close", "設定", "閉じる"] },
  "maginalia.settings.focusSearch": { description: "設定の検索ボックスへ移動します。", keywords: ["settings", "search", "find", "設定", "検索"] },
  "maginalia.settings.resetCurrentSetting": { description: "フォーカス中の設定を既定値に戻します。", keywords: ["settings", "reset", "default", "設定", "既定値", "リセット"] },
  "maginalia.settings.resetCurrentCategory": { description: "選択中のカテゴリの設定をすべて既定値に戻します（確認あり）。", keywords: ["settings", "reset", "category", "設定", "カテゴリ", "リセット"] },
  "maginalia.settings.resetUser": { description: "ユーザー範囲のすべての設定を既定値に戻します（確認あり）。ショートカットは変わりません。", keywords: ["settings", "reset", "user", "設定", "ユーザー", "リセット", "初期化"] },
  "maginalia.settings.resetProject": { description: "現在のプロジェクトのプロジェクト範囲の設定を既定値に戻します（確認あり）。", keywords: ["settings", "reset", "project", "設定", "プロジェクト", "リセット", "初期化"] },
  "maginalia.settings.createProjectTemplate": { description: "現在のプロジェクトに、プロジェクト範囲の設定テンプレートを作成します。", keywords: ["settings", "template", "project", "設定", "テンプレート", "プロジェクト"] },
  "maginalia.settings.exportKeybindings": { description: "ショートカットの変更を keybind.json に書き出します。", keywords: ["shortcut", "keybinding", "export", "keybind.json", "ショートカット", "書き出し"] },
  "maginalia.settings.importKeybindings": { description: "keybind.json からショートカットを読み込みます（差分を確認してから適用）。", keywords: ["shortcut", "keybinding", "import", "keybind.json", "ショートカット", "読み込み"] }
});

function detectPlatform(): KeybindingPlatform {
  const platform = typeof navigator === "undefined" ? "" : navigator.platform;
  if (/mac|iphone|ipad/iu.test(platform)) return "mac";
  if (/linux/iu.test(platform)) return "linux";
  return "windows";
}

function defaultStorage(): KeybindingStorage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function defaultWindow(): Pick<Window, "addEventListener" | "removeEventListener"> | null {
  return typeof window === "undefined" ? null : window;
}

/** Stands in for a missing preload API: every call fails, which the sync layer reports as "unavailable". */
function createUnavailableApi(): SettingsPanelPreloadApi {
  const fail = (): Promise<never> => Promise.reject(new Error("The settings service is unavailable."));
  return { load: fail, update: fail, createProjectTemplate: fail, migrateUser: fail, pickKeybindFile: fail, saveKeybindFile: fail };
}

/** The keybind.json dialogs over the preload API. A refusal from main becomes an Error with its (path-free) message. */
export function createKeybindFilePort(api: SettingsPanelPreloadApi): KeybindFilePort {
  const malformed = (): Error => new Error("設定サービスから想定外の応答がありました。");
  return {
    async pickKeybindFile() {
      const result = await api.pickKeybindFile();
      if (typeof result !== "object" || result === null) throw malformed();
      if (result.kind === "cancelled") return null;
      if (result.kind === "picked" && typeof result.name === "string" && typeof result.text === "string") {
        return { name: result.name, text: result.text };
      }
      if (result.kind === "error" && typeof result.message === "string") throw new Error(result.message);
      throw malformed();
    },
    async saveKeybindFile(suggestedName, text) {
      const result = await api.saveKeybindFile({ suggestedName, text });
      if (typeof result !== "object" || result === null) throw malformed();
      if (result.kind === "saved") return "saved";
      if (result.kind === "cancelled") return "cancelled";
      if (result.kind === "error" && typeof result.message === "string") return { error: result.message };
      throw malformed();
    }
  };
}

function createLazyCentralTabHost(doc: Document): CentralTabHost {
  // Created on first use: the strip is looked up only when a tab is really added.
  let real: CentralTabHost | null = null;
  return {
    addTab(spec, callbacks) {
      real ??= createDomCentralTabHost({ document: doc });
      return real.addTab(spec, callbacks);
    },
    dispose(): void {
      real?.dispose();
    }
  };
}

export function registerSettingsPanel(deps: RegisterSettingsPanelDeps): SettingsPanelRegistration {
  const doc = deps.document;
  const platform = deps.platform ?? detectPlatform();
  const storage = deps.storage === undefined ? defaultStorage() : deps.storage;
  const targetWindow = deps.window === undefined ? defaultWindow() : deps.window;
  const api = deps.api ?? createUnavailableApi();
  const disposers: Array<() => void> = [];

  // 1. The 0.2.0 keybinding data, captured BEFORE the service exists (SET-16). Only the raw string is kept here;
  //    it is parsed after hydrate, when every command is registered and unknown ids can be told apart.
  let legacyRaw: string | null = null;
  try {
    legacyRaw = storage === null ? null : storage.getItem(LEGACY_KEYBINDINGS_STORAGE_KEY);
  } catch {
    legacyRaw = null;
  }
  const legacySnapshot = {
    getItem: (key: string): string | null => (key === LEGACY_KEYBINDINGS_STORAGE_KEY ? legacyRaw : null)
  };

  const keybindingService = createSettingsPanelKeybindingService(deps.commandRegistry, { platform });

  // 2. Persistence (file -> registry one way; changes mirrored back).
  const port: SettingsPanelPort = api;
  const userSync = createUserSettingsSync({ port, registry: deps.settingsRegistry, keybindings: keybindingService });
  const projectSync = createProjectSettingsAdapter({ port, registry: deps.settingsRegistry });
  disposers.push(() => userSync.dispose(), () => projectSync.dispose());

  // Follow the open project (project-scope settings are loaded per project). The context key can stay the same
  // across a direct A -> B switch, so this compares ids itself and is also called at every project command /
  // availability entry point (not only from the context subscription).
  let lastProjectId: string | null | undefined;
  let projectSyncPending: Promise<void> = Promise.resolve();
  const syncProject = (): Promise<void> => {
    const next = deps.getProjectId();
    if (next !== lastProjectId) {
      lastProjectId = next;
      projectSyncPending = projectSync.setProject(next).then(() => undefined, () => undefined);
    }
    return projectSyncPending;
  };

  // 3. Notices: command notices go to the panel's log and the status line; state notices are derived.
  const log = createNoticeLog();
  const notify = (notice: SettingsNotice): void => {
    log.add(notice.level, notice.message);
    deps.reportStatus(notice);
  };
  const persistentNotices = (): readonly PanelNotice[] => [
    ...describeUserSyncNotices(userSync.getState()),
    ...describeProjectSyncNotices(projectSync.getState())
  ];
  const reportedPersistent = new Set<string>();
  const reportNewPersistentNotices = (): void => {
    for (const notice of persistentNotices()) {
      if (reportedPersistent.has(notice.id)) continue;
      reportedPersistent.add(notice.id);
      deps.reportStatus({ level: notice.level, message: notice.message });
    }
  };

  // 4. Modal state for the native menu: a recorder is armed, or one of this module's dialogs is open.
  const shortcuts = createShortcutsCategory({
    keybindings: keybindingService,
    getContext: deps.getContext,
    platform,
    executeCommand: (commandId) => deps.executeCommand(commandId)
  });
  let modalDepth = 0;
  let lastModal = false;
  const isModalOpen = (): boolean => modalDepth > 0 || shortcuts.isRecording();
  const emitModal = (): void => {
    const now = isModalOpen();
    if (now === lastModal) return;
    lastModal = now;
    try { deps.onModalStateChange(); } catch { /* the menu refresh cannot break a dialog */ }
  };
  async function tracked<T>(run: () => Promise<T>): Promise<T> {
    modalDepth += 1;
    emitModal();
    try {
      return await run();
    } finally {
      modalDepth -= 1;
      emitModal();
    }
  }
  // Panels mounted in other windows, and the document a dialog belongs to: the one of those that has the focus.
  const windowDocuments = new Set<Document>();
  const actingDocument = (): Document => [...windowDocuments].find((candidate) => candidate.hasFocus()) ?? doc;
  const innerConfirm = createConfirmDialog({ document: actingDocument });
  const confirmDialog: ConfirmDialog = {
    confirm: (request) => tracked(() => innerConfirm.confirm(request)),
    isOpen: () => innerConfirm.isOpen(),
    dispose: () => innerConfirm.dispose()
  };
  const innerReview = createKeybindReviewDialog({ document: actingDocument, platform });
  const reviewDialog: KeybindReviewDialog = {
    review: (request) => tracked(() => innerReview.review(request)),
    isOpen: () => innerReview.isOpen(),
    dispose: () => innerReview.dispose()
  };
  disposers.push(() => confirmDialog.dispose(), () => reviewDialog.dispose());

  // 5. keybind.json export / import, and the startup question about the 0.2.0 shortcuts.
  const confirmPersisted = async (): Promise<KeybindPersistConfirmation> => {
    await userSync.flush();
    const writes = userSync.getState().writes;
    if (writes.kind === "failed") return { ok: false, reason: "設定ファイルへの保存に失敗しました" };
    if (writes.kind === "refused") return { ok: false, reason: "設定ファイルに保存できない状態です" };
    return { ok: true };
  };
  const keybindIo = createKeybindIo({
    keybindings: keybindingService,
    filePort: createKeybindFilePort(api),
    reviewDialog,
    notify,
    confirmPersisted,
    platform
  });

  // 6. Panel, categories, tab host.
  const cheatsheet = createCheatsheetCategory({ keybindings: keybindingService, getContext: deps.getContext, platform });
  disposers.push(shortcuts.onRecordingChange(() => emitModal()));

  // Declared before use: the panel's callbacks run after construction.
  // eslint-disable-next-line prefer-const
  let commands: SettingsCommands;
  const activeBars = new Set<ActionsBar>();
  const refreshBars = (): void => {
    for (const bar of activeBars) bar.refresh();
  };

  function createPanel(panelDocument: Document = doc): SettingsPanelView {
    const bar = createActionsBar({
      document: panelDocument,
      executeCommand: (commandId) => deps.executeCommand(commandId),
      getAvailability: () => {
        void syncProject();
        return commands.getProjectActionAvailability();
      },
      getNotices: () => [...persistentNotices(), ...log.list()],
      clearNotices: () => log.clear()
    });
    activeBars.add(bar);
    let view: SettingsPanelView;
    try {
      view = createSettingsPanelView({
        document: panelDocument,
        registry: deps.settingsRegistry,
        onResetSetting: (settingId) => { void commands.resetSetting(settingId); },
        onResetCategory: (category) => { void commands.resetCategory(category); },
        categoryProviders: [...(deps.extraCategories ?? []), shortcuts.provider, cheatsheet],
        toolbar: bar.element
      });
    } catch (error) {
      activeBars.delete(bar);
      bar.dispose();
      throw error;
    }
    return {
      ...view,
      dispose(): void {
        activeBars.delete(bar);
        bar.dispose();
        view.dispose();
      }
    };
  }

  const host: SettingsTabHost = createSettingsTabHost({
    centralTabHost: createLazyCentralTabHost(doc),
    createPanel: () => createPanel()
    // No `dismissServiceView` here: the Reviewer is closed by createSettingsCommands, after the confirmation.
  });
  disposers.push(() => host.dispose());

  const focusTracker = createFocusedSettingTracker({
    document: doc,
    getPanelElement: () => host.getPanel()?.element ?? null,
    isKnownSetting: (settingId) => deps.settingsRegistry.get(settingId) !== null
  });
  disposers.push(() => focusTracker.dispose());

  /** The settings panel in its own window (never together with the tab), and the export window's panel. */
  type LivePanel = { readonly view: SettingsPanelView; readonly focused: () => string | null };
  let windowPanel: LivePanel | null = null;
  let exportPanel: LivePanel | null = null;
  /** The panel the person was last in: the reset commands act on it (the palette takes the focus before they run). */
  let lastUsed: SettingsPanelView | null = null;
  const activePanel = (): LivePanel | null => {
    const tab = host.getPanel();
    const live = [windowPanel, tab === null ? null : { view: tab, focused: () => focusTracker.getFocusedSettingId() }, exportPanel]
      .filter((entry): entry is LivePanel => entry !== null);
    return live.find((entry) => entry.view === lastUsed) ?? live[0] ?? null;
  };
  const USE_EVENTS = ["focusin", "pointerdown"] as const;
  const onTabUse = (event: Event): void => {
    const tab = host.getPanel();
    if (tab !== null && isInside(tab.element, event.target as Node | null)) lastUsed = tab;
  };
  for (const type of USE_EVENTS) doc.addEventListener(type, onTabUse);
  disposers.push(() => { for (const type of USE_EVENTS) doc.removeEventListener(type, onTabUse); });

  function mountIn(target: HTMLElement, view: SettingsPanelView): { readonly focused: () => string | null; readonly dispose: () => void } {
    const targetDocument = target.ownerDocument;
    windowDocuments.add(targetDocument);
    const tracker = createFocusedSettingTracker({
      document: targetDocument,
      getPanelElement: () => view.element,
      isKnownSetting: (settingId) => deps.settingsRegistry.get(settingId) !== null
    });
    target.append(view.element);
    const onUse = (): void => { lastUsed = view; };
    for (const type of USE_EVENTS) targetDocument.addEventListener(type, onUse);
    onUse();
    let done = false;
    return {
      focused: () => tracker.getFocusedSettingId(),
      dispose(): void {
        if (done) return;
        done = true;
        windowDocuments.delete(targetDocument);
        // A question asked in that window can no longer be answered.
        innerConfirm.dismissIn(targetDocument);
        innerReview.dismissIn(targetDocument);
        for (const type of USE_EVENTS) targetDocument.removeEventListener(type, onUse);
        tracker.dispose();
        view.dispose();
        view.element.remove();
      }
    };
  }

  function mountPanel(target: HTMLElement): () => void {
    host.closeSettingsTab();
    const view = createPanel(target.ownerDocument);
    const mounted = mountIn(target, view);
    const entry = { view, focused: mounted.focused };
    windowPanel = entry;
    return () => {
      if (windowPanel === entry) windowPanel = null;
      mounted.dispose();
    };
  }

  function mountExportPanel(target: HTMLElement): () => void {
    const registry = deps.settingsRegistry;
    const view: SettingsPanelView = createSettingsPanelView({
      document: target.ownerDocument,
      registry: {
        list: () => registry.list().filter((setting) => setting.category === EXPORT_SETTINGS_CATEGORY || setting.category === NOTE_FORMAT_CATEGORY),
        getValue: (id) => registry.getValue(id),
        setValue: (id, value) => registry.setValue(id, value),
        onDidChange: (listener) => registry.onDidChange(listener)
      },
      onResetSetting: (settingId) => { void commands.resetSetting(settingId); },
      onResetCategory: (category) => { void commands.resetCategory(category); },
      categoryProviders: deps.exportCategory === undefined ? [] : [deps.exportCategory(() => view.selectCategory(EXPORT_SETTINGS_CATEGORY))],
      title: "書き出し",
      themePlaceholder: false
    });
    const mounted = mountIn(target, view);
    const entry = { view, focused: mounted.focused };
    exportPanel = entry;
    return () => {
      if (exportPanel === entry) exportPanel = null;
      mounted.dispose();
    };
  }

  async function openSurface(options?: OpenSettingsTabOptions): Promise<void> {
    if (deps.windows !== undefined && await deps.windows.open("settings") && windowPanel !== null) {
      const view = windowPanel.view;
      lastUsed = view;
      if (options?.query !== undefined) view.setQuery(options.query);
      if (options?.category !== undefined) view.selectCategory(options.category);
      if (options?.focus === "search") view.focusSearch();
      return;
    }
    host.openSettingsTab(options);
    lastUsed = host.getPanel();
  }

  commands = createSettingsCommands({
    registry: deps.settingsRegistry,
    userSync,
    project: projectSync,
    getPanel: () => activePanel()?.view ?? null,
    getFocusedSettingId: () => activePanel()?.focused() ?? null,
    confirmDialog,
    keybindIo,
    notify,
    openSettingsTab: openSurface,
    isServiceViewOpen: deps.isServiceViewOpen,
    suspendServiceView: deps.suspendServiceView,
    resumeServiceView: deps.resumeServiceView,
    dismissServiceView: async () => {
      if (!(await deps.executeCommand("maginalia.shelf.closeReviewer"))) throw new Error("Reviewer を閉じる操作が失敗しました。");
    }
  });

  // 7. Commands (SET-10). Buttons, the palette, menus and shortcuts all dispatch these ids.
  const handlers: Readonly<Record<string, () => Promise<unknown>>> = {
    "maginalia.settings.open": () => commands.openSettings(),
    "maginalia.settings.shortcuts": () => commands.openSettings({ category: SHORTCUTS_CATEGORY_ID }),
    "maginalia.help.cheatSheet": () => commands.openSettings({ category: CHEATSHEET_CATEGORY_ID }),
    "maginalia.settings.close": async () => {
      if (windowPanel === null) host.closeSettingsTab();
      else await deps.windows?.close("settings");
    },
    "maginalia.settings.focusSearch": async () => {
      // In front: just move focus. Otherwise open (with the Reviewer warning when needed) and focus the search box.
      if (windowPanel === null && host.isSelected()) host.getPanel()?.focusSearch();
      else await commands.openSettings({ focus: "search" });
    },
    "maginalia.settings.resetCurrentSetting": commands.handlers["maginalia.settings.resetCurrentSetting"],
    "maginalia.settings.resetCurrentCategory": commands.handlers["maginalia.settings.resetCurrentCategory"],
    "maginalia.settings.resetUser": commands.handlers["maginalia.settings.resetUser"],
    // Project commands first settle which project is open, so a direct A -> B switch is never acted on as A.
    "maginalia.settings.resetProject": async () => { await syncProject(); return commands.handlers["maginalia.settings.resetProject"](); },
    "maginalia.settings.createProjectTemplate": async () => { await syncProject(); return commands.handlers["maginalia.settings.createProjectTemplate"](); },
    "maginalia.settings.exportKeybindings": commands.handlers["maginalia.settings.exportKeybindings"],
    "maginalia.settings.importKeybindings": commands.handlers["maginalia.settings.importKeybindings"]
  };
  for (const command of SETTINGS_PANEL_COMMANDS) {
    const handler = handlers[command.id];
    const details = COMMAND_DETAILS[command.id];
    if (handler === undefined || details === undefined) throw new Error(`Settings command without a handler: ${command.id}`);
    disposers.push(deps.commandRegistry.register({
      id: command.id,
      title: command.title,
      description: details.description,
      category: SETTINGS_PANEL_COMMAND_CATEGORY,
      keywords: details.keywords
    }, async () => {
      // The handlers report their own outcome through `notify`; a command result is not an error.
      await handler();
    }));
  }

  // 8. Follow the open project (see syncProject above).
  disposers.push(deps.subscribeContext(() => { void syncProject(); }));
  disposers.push(
    userSync.onDidChange(() => { reportNewPersistentNotices(); refreshBars(); }),
    projectSync.onDidChange(() => { reportNewPersistentNotices(); refreshBars(); }),
    log.onDidChange(refreshBars),
    deps.settingsRegistry.onDidChange(refreshBars),
    deps.subscribeContext(refreshBars)
  );

  // 9. A recorded chord is the recorder's, not a command's: mark the event handled before the entry's global handler sees it.
  const claimRecorderKey = (event: KeyboardEvent): void => {
    if (isRecorderPassThroughKey(event)) return;
    if (shortcuts.isRecordingTarget(event.target)) event.preventDefault();
  };
  if (targetWindow !== null) {
    targetWindow.addEventListener("keydown", claimRecorderKey, { capture: true });
    disposers.push(() => targetWindow.removeEventListener("keydown", claimRecorderKey, { capture: true }));

    // The close-tab chord while the settings tab is in front closes the settings tab (SET-01), not the document behind
    // it. Marking the keydown handled also keeps a native accelerator (macOS keeps Cmd+W on Window > Close) from
    // closing the window, which would quit the application. While a settings dialog is open the key is swallowed
    // (nothing closes under the dialog); an armed recorder has already claimed it above (`defaultPrevented`).
    // Like the entry's global handler, it leaves the key alone inside another dialog or the command palette.
    // A held key: once the tab is closed, the auto-repeats of that same press are swallowed too, so they do not go on
    // to close the document that is now in front. A new (non-repeat) keydown ends the hold.
    let closeChordHeld = false;
    const claimCloseChord = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || event.isComposing) return;
      if (event.repeat !== true) closeChordHeld = false;
      const chord = parseKeyboardEvent(event, platform);
      if (chord === null) return;
      // macOS keeps Cmd+W on the native Window > Close role; elsewhere only closeView's current assignment counts.
      const closeChords = platform === "mac"
        ? [APPLICATION_MENU_ROLE_KEYBINDINGS.close, keybindingService.getBinding(CLOSE_VIEW_COMMAND_ID)]
        : [keybindingService.getBinding(CLOSE_VIEW_COMMAND_ID)];
      if (!closeChords.includes(chord)) return;
      if (closeChordHeld) {
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }
      if (!host.isSelected()) return;
      const target = event.target as { closest?: (selector: string) => unknown } | null;
      const inOverlay = typeof target?.closest === "function" && Boolean(target.closest("dialog, .command-palette"));
      if (inOverlay && !isModalOpen()) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!isModalOpen()) {
        closeChordHeld = true;
        void deps.executeCommand("maginalia.settings.close");
      }
    };
    targetWindow.addEventListener("keydown", claimCloseChord, { capture: true });
    disposers.push(() => targetWindow.removeEventListener("keydown", claimCloseChord, { capture: true }));
  }

  // 10. Startup: hydrate from the file, say what went wrong, then ask about the 0.2.0 shortcuts.
  const ready = (async (): Promise<void> => {
    await userSync.hydrate();
    reportNewPersistentNotices();
    refreshBars();
    const detection = detectLegacyKeybindings(legacySnapshot, platform, {
      isKnownCommand: (commandId) => deps.commandRegistry.get(commandId) !== null
    });
    await runLegacyKeybindingPrompt({
      detection,
      markerStorage: storage,
      keybindIo,
      reviewDialog,
      confirmDialog,
      notify
    });
  })().catch((error: unknown) => {
    // Startup problems must never stop the application; the sync layer already reports file problems.
    notify({ level: "error", message: `設定の読み込み中に問題が起きました。${error instanceof Error ? error.message : ""}`.trim() });
  });

  return {
    keybindingService,
    isModalOpen,
    commandsAllowedWhileModal: new Set<string>(),
    attachWindow(target) {
      target.addEventListener("keydown", claimRecorderKey, { capture: true });
      return () => target.removeEventListener("keydown", claimRecorderKey, { capture: true });
    },
    closeIfSelected(): boolean {
      if (!host.isOpen() || !host.isSelected()) return false;
      host.closeSettingsTab();
      return true;
    },
    ready,
    async flushUserSettings(): Promise<boolean> {
      await userSync.flush();
      return userSync.getState().writes.kind !== "failed";
    },
    async openCategory(category: string): Promise<void> {
      await commands.openSettings({ category });
    },
    async openExportCategory(category: string): Promise<void> {
      if (deps.windows !== undefined && await deps.windows.open("export") && exportPanel !== null) {
        lastUsed = exportPanel.view;
        exportPanel.view.selectCategory(category);
        return;
      }
      await commands.openSettings({ category });
    },
    mountPanel,
    mountExportPanel,
    dispose(): void {
      for (const dispose of disposers.splice(0).reverse()) {
        try { dispose(); } catch { /* disposal is best effort */ }
      }
    }
  };
}
