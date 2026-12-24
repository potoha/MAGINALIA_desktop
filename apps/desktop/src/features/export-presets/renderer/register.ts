/**
 * Composition root of the export presets feature (0.2.4, #127, EXP-06 / EXP-07). `registerExportPresets(deps)`
 * is the single call the renderer entry makes. It
 * 1. builds the presets service over `window.maginalia.exportPresets` and the registry-backed settings port;
 * 2. follows the open Project: loads its presets, and applies the Project default when a Project is opened;
 * 3. registers the commands (every action is reachable from the Command Palette);
 * 4. returns the settings-panel category ("書き出しプリセット").
 */
import type { CommandRegistry } from "../../../renderer/command-registry";
import type { SettingsRegistry } from "../../../renderer/settings-registry";
import type { PanelCategoryProvider } from "../../settings-panel/renderer/panel/category-provider";
import { EXPORT_PRESETS_COMMANDS, EXPORT_PRESETS_COMMAND_CATEGORY } from "../manifest";
import type { ExportPresetsPreloadApi } from "../shared/preload-api";
import { EXPORT_PRESETS_CATEGORY_ID, createExportPresetsCategory } from "./export-presets-category";
import { createExportPresetsService, suggestPresetName, type ExportPresetsNotice, type ExportPresetsResult, type ExportPresetsService } from "./export-presets-service";
import { createRegistryExportSettingsPort } from "./export-settings-port";
import "./export-presets.css";

/** The registered category the export setting rows live in (renderer/export-settings-registration.ts). */
export const EXPORT_SETTINGS_CATEGORY = "書き出し";

export interface RegisterExportPresetsDeps {
  readonly commandRegistry: CommandRegistry;
  readonly settingsRegistry: Pick<SettingsRegistry, "getValue" | "setValue">;
  /** `window.maginalia.exportPresets`. Undefined (an older preload): presets are unavailable. */
  readonly api: ExportPresetsPreloadApi | undefined;
  /** `projectController.getState().project?.projectId`, or null. */
  readonly getProjectId: () => string | null;
  /** Called when the command context changes (a Project opened or closed among others). */
  readonly subscribeContext: (listener: () => void) => () => void;
  /** Opens the settings tab at a category. Resolved lazily (the panel is created after this feature). */
  readonly openSettingsCategory: (categoryId: string) => void | Promise<unknown>;
  /** What the commands open (the export window where the exo has one). Defaults to `openSettingsCategory`. */
  readonly openExportCategory?: (categoryId: string) => void | Promise<unknown>;
  readonly reportStatus: (notice: ExportPresetsNotice) => void;
}

export interface ExportPresetsRegistration {
  readonly service: ExportPresetsService;
  readonly category: PanelCategoryProvider;
  /** The same category for another panel, with its own way to the export rows. */
  createCategory(openExportSettings: () => void): PanelCategoryProvider;
  dispose(): void;
}

export function registerExportPresets(deps: RegisterExportPresetsDeps): ExportPresetsRegistration {
  const service = createExportPresetsService({
    api: deps.api,
    settings: createRegistryExportSettingsPort(deps.settingsRegistry),
    notify: deps.reportStatus
  });
  const openExportSettings = (): void => { void deps.openSettingsCategory(EXPORT_SETTINGS_CATEGORY); };
  const category = createExportPresetsCategory({ service, openExportSettings });
  const openFromCommand = deps.openExportCategory ?? deps.openSettingsCategory;
  const disposers: Array<() => void> = [];
  let lastApplied: string | null = null;

  const report = (result: ExportPresetsResult): void => {
    deps.reportStatus({ level: result.ok ? "info" : "error", message: result.message });
  };

  const handlers: Record<string, () => Promise<void>> = {
    "maginalia.export.openSettings": async () => { await openFromCommand(EXPORT_SETTINGS_CATEGORY); },
    "maginalia.exportPreset.open": async () => { await openFromCommand(EXPORT_PRESETS_CATEGORY_ID); },
    "maginalia.exportPreset.saveCurrent": async () => report(await service.saveCurrentAs(suggestPresetName(service.list()))),
    "maginalia.exportPreset.applyDefault": async () => {
      const id = service.defaultPresetId();
      report(id === null && service.availability() === "ready"
        ? { ok: false, message: "このプロジェクトには既定の書き出しプリセットがありません。" }
        : service.apply(id ?? ""));
    },
    "maginalia.exportPreset.next": async () => {
      const presets = service.list();
      if (service.availability() === "ready" && presets.length === 0) {
        report({ ok: false, message: "このプロジェクトには書き出しプリセットがありません。" });
        return;
      }
      const next = presets[(presets.findIndex((preset) => preset.id === lastApplied) + 1) % Math.max(presets.length, 1)];
      const result = service.apply(next?.id ?? "");
      if (result.ok) lastApplied = next!.id;
      report(result);
    }
  };

  for (const command of EXPORT_PRESETS_COMMANDS) {
    const handler = handlers[command.id];
    if (handler === undefined) throw new Error(`Export presets command without a handler: ${command.id}`);
    disposers.push(deps.commandRegistry.register({
      id: command.id,
      title: command.title,
      description: command.description,
      category: EXPORT_PRESETS_COMMAND_CATEGORY,
      keywords: command.keywords
    }, handler));
  }

  // Follow the open Project. A Project that becomes open applies its default preset once.
  let currentProjectId: string | null | undefined;
  const follow = (): void => {
    let projectId: string | null;
    try {
      projectId = deps.getProjectId();
    } catch {
      projectId = null;
    }
    if (projectId === currentProjectId) return;
    currentProjectId = projectId;
    lastApplied = null;
    void service.setProject(projectId, { applyDefault: projectId !== null });
  };
  disposers.push(deps.subscribeContext(follow));
  follow();

  return {
    service,
    category,
    createCategory: (openExportSettings) => createExportPresetsCategory({ service, openExportSettings }),
    dispose(): void {
      for (const dispose of disposers.splice(0).reverse()) {
        try { dispose(); } catch { /* best effort */ }
      }
    }
  };
}
