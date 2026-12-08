/**
 * Composition root of the knowledge importer (0.2.4, #48). `registerKnowledge(deps)` is the single call the
 * renderer entry makes: it creates the "資料" dialog and registers the palette commands.
 */
import type { CommandRegistry } from "../../../renderer/command-registry";
import { KNOWLEDGE_COMMANDS, KNOWLEDGE_COMMAND_CATEGORY } from "../manifest";
import type { KnowledgePreloadApi } from "../shared/preload-api";
import { createKnowledgeDialog, type KnowledgeDialog } from "./knowledge-dialog";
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
    "maginalia.knowledge.search": () => dialog.open({ focusSearch: true })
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
