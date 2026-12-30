/**
 * Composition root of the MOD manager (0.2.17). `registerModManager(deps)` is the single call the renderer
 * entry makes: it creates the dialogs, registers the palette commands, and returns the two ports other
 * renderer parts need — the dialog port for ModController and the export hooks for ExportController.
 */
import type { CommandRegistry } from "../../../renderer/command-registry";
import type { ExportModHooks } from "../../../renderer/export-controller";
import type { ModUiPort } from "../../../renderer/mod-controller";
import { MOD_MANAGER_COMMANDS, MOD_MANAGER_COMMAND_CATEGORY } from "../manifest";
import type { ExportDocumentHookInput, ExportQuoteHookInput, ModTransformStage } from "../shared/mod-contract";
import type { ModManagerPreloadApi } from "../shared/preload-api";
import { createModManagerDialog, createPromptDialogs, type ModManagerDialog } from "./mod-dialogs";
import "./mod-manager.css";

export interface RegisterModManagerDeps {
  readonly document: Document;
  readonly commandRegistry: CommandRegistry;
  readonly api: ModManagerPreloadApi | undefined;
  /** Refresh the MOD snapshot the palette shows (ModController.load). */
  readonly refresh: () => Promise<void>;
  readonly openFolder: () => Promise<void>;
  readonly reload: () => Promise<void>;
  /** Whether any active MOD registered a hook for the stage (skips the round trip when none did). */
  readonly hasTransforms: (stage: ModTransformStage) => boolean;
  readonly reportStatus: (notice: { level: "info" | "error"; message: string }) => void;
  /** Opens the manager in a window of its own; false (or omitted) keeps the dialog. */
  readonly openWindow?: () => Promise<boolean>;
}

export interface ModManagerRegistration {
  readonly dialog: ModManagerDialog | null;
  readonly ui: ModUiPort;
  readonly exportHooks: ExportModHooks | undefined;
  dispose(): void;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function createExportModHooks(
  api: Pick<ModManagerPreloadApi, "runTransforms">,
  hasTransforms: (stage: ModTransformStage) => boolean
): ExportModHooks {
  const run = async <T extends ExportQuoteHookInput | ExportDocumentHookInput>(stage: ModTransformStage, input: T, check: (value: unknown) => boolean) => {
    if (!hasTransforms(stage)) return { output: input, failures: [] };
    const result = await api.runTransforms(stage, input);
    if (result.kind === "error") throw new Error(result.message);
    if (!check(result.output)) throw new Error("The MOD hook output was invalid.");
    return { output: result.output as T, failures: result.failures };
  };
  return {
    transformQuotes: (input) => run("export.quote", input, (value) => isRecord(value) && Array.isArray(value.quotes)
      && value.quotes.length === input.quotes.length
      && value.quotes.every((quote, index) => isRecord(quote) && quote.index === index && typeof quote.text === "string" && typeof quote.provenance === "string")),
    transformDocument: (input) => run("export.document", input, (value) => isRecord(value) && typeof value.text === "string")
  };
}

export function registerModManager(deps: RegisterModManagerDeps): ModManagerRegistration {
  const prompts = createPromptDialogs(deps.document);
  const ui: ModUiPort = {
    pick: (modId, request) => prompts.pick({ ...request, detail: `MOD（${modId}）からの質問` }),
    input: (modId, request) => prompts.input({ ...request, detail: `MOD（${modId}）からの質問` }),
    notify: (modId, message) => prompts.notify(`${message}（${modId}）`)
  };
  const api = deps.api;
  if (api === undefined) {
    return { dialog: null, ui, exportHooks: undefined, dispose: () => { prompts.element.remove(); } };
  }
  const dialog = createModManagerDialog({
    document: deps.document,
    api,
    prompts,
    refresh: deps.refresh,
    openFolder: deps.openFolder,
    reload: deps.reload,
    reportStatus: deps.reportStatus
  });
  const handlers: Record<string, () => Promise<void>> = {
    "maginalia.mods.manage": async () => {
      if (deps.openWindow !== undefined && await deps.openWindow()) await dialog.refreshViews();
      else await dialog.open();
    },
    "maginalia.mods.installFolder": () => dialog.install("folder"),
    "maginalia.mods.installZip": () => dialog.install("zip"),
    "maginalia.mods.toggle": () => dialog.toggle(),
    "maginalia.mods.remove": () => dialog.remove()
  };
  const disposers = MOD_MANAGER_COMMANDS.map((command) => deps.commandRegistry.register({
    id: command.id,
    title: command.title,
    description: command.description,
    category: MOD_MANAGER_COMMAND_CATEGORY,
    keywords: command.keywords
  }, handlers[command.id]!));
  return {
    dialog,
    ui,
    exportHooks: createExportModHooks(api, deps.hasTransforms),
    dispose(): void {
      for (const dispose of disposers.splice(0).reverse()) dispose();
      dialog.element.remove();
      prompts.element.remove();
    }
  };
}
