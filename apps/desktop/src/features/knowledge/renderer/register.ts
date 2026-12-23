/**
 * Composition root of the knowledge importer (0.2.4, #48). `registerKnowledge(deps)` is the single call the
 * renderer entry makes: it creates the "資料" dialog and registers the palette commands.
 */
import type { CommandRegistry } from "../../../renderer/command-registry";
import { KNOWLEDGE_COMMANDS, KNOWLEDGE_COMMAND_CATEGORY } from "../manifest";
import type { KnowledgePreloadApi } from "../shared/preload-api";
import { createKnowledgeDialog, type KnowledgeDialog } from "./knowledge-dialog";
import type { KnowledgeOcrResult } from "../shared/ipc-contract";
import "./knowledge.css";

export interface RegisterKnowledgeDeps {
  readonly document: Document;
  readonly commandRegistry: CommandRegistry;
  readonly api: KnowledgePreloadApi | undefined;
  readonly getProjectId: () => string | null;
  readonly reportStatus: (notice: { level: "info" | "warning" | "error"; message: string }) => void;
}

export interface KnowledgeRegistration {
  readonly dialog: KnowledgeDialog;
  dispose(): void;
}

export function registerKnowledge(deps: RegisterKnowledgeDeps): KnowledgeRegistration {
  const dialog = createKnowledgeDialog(deps);
  const handlers: Record<string, () => Promise<void>> = {
    "maginalia.knowledge.open": () => dialog.open(),
    "maginalia.knowledge.import": () => dialog.importFiles(),
    "maginalia.knowledge.search": () => dialog.open({ focusSearch: true }),
    "maginalia.knowledge.ocr": async () => {
      const projectId = deps.getProjectId();
      if (deps.api === undefined) { deps.reportStatus({ level: "error", message: "この環境では資料を扱えません。" }); return; }
      if (projectId === null) { deps.reportStatus({ level: "warning", message: "プロジェクトを開いてから実行してください。" }); return; }
      deps.reportStatus({ level: "info", message: "資料の文字認識をしています…" });
      const result = await deps.api.runOcr(projectId).catch(() => ({ kind: "error" as const, message: "文字認識を実行できませんでした。" }));
      deps.reportStatus(describeOcrRun(result));
      if (dialog.element.open) await dialog.open();
    }
  };
  const disposers = KNOWLEDGE_COMMANDS.map((command) => deps.commandRegistry.register({
    id: command.id,
    title: command.title,
    description: command.description,
    category: KNOWLEDGE_COMMAND_CATEGORY,
    keywords: command.keywords
  }, handlers[command.id]!));
  return {
    dialog,
    dispose(): void {
      for (const dispose of disposers.splice(0).reverse()) dispose();
      dialog.element.remove();
    }
  };
}

/** One status line for 「資料の文字認識をやり直す」 (0.2.11, #49). */
export function describeOcrRun(result: KnowledgeOcrResult): { level: "info" | "warning" | "error"; message: string } {
  if (result.kind === "no-project") return { level: "warning", message: "プロジェクトを開いてから実行してください。" };
  if (result.kind === "error") return { level: "error", message: result.message };
  if (result.outcomes.length === 0) return { level: "info", message: "文字認識を待っている資料はありません。" };
  const recognised = result.outcomes.filter((outcome) => outcome.kind === "recognised");
  const failed = result.outcomes.filter((outcome) => outcome.kind === "failed");
  const unchanged = result.outcomes.filter((outcome) => outcome.kind === "unchanged");
  const parts = [
    recognised.length > 0 ? `${recognised.length} 件の資料を文字にしました` : "",
    unchanged.length > 0 ? `${unchanged.length} 件は変わりませんでした（${unchanged[0]!.kind === "unchanged" ? unchanged[0]!.message : ""}）` : "",
    failed.length > 0 ? `${failed.length} 件は失敗しました（${failed[0]!.kind === "failed" ? failed[0]!.message : ""}）` : ""
  ].filter(Boolean);
  return { level: failed.length > 0 ? "error" : recognised.length > 0 ? "info" : "warning", message: `${parts.join("。")}。` };
}
