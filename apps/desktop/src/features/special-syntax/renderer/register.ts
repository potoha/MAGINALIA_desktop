/**
 * Composition root of the special authoring syntax commands (0.2.5, #120). Every surface (palette, shortcut,
 * context menu) dispatches these command ids; the edit goes through WritingController, so it works with any
 * WritingSurface (Monaco or CodeMirror 6) and is undone in one step.
 */
import type { CommandRegistry } from "../../../renderer/command-registry";
import type { ContextMenuRegistry } from "../../../renderer/context-menu-registry";
import type { WritingSourceEditResult, WritingSourceEditTarget, WritingTextRange, CapturedInsertionTarget } from "../../../renderer/controller";
import { SPECIAL_SYNTAX_COMMANDS, SPECIAL_SYNTAX_COMMAND_CATEGORY, SPECIAL_SYNTAX_MENU } from "../manifest";
import { toggleBouten, toHalfWidth, toggleRetreat, type TextEditProposal } from "../shared/special-syntax";

export interface SpecialSyntaxWritingPort {
  getDocumentState(): { readonly currentText: string } | null;
  captureInsertionTarget(): CapturedInsertionTarget | null;
  applyCommandEdit(target: WritingSourceEditTarget, selection: WritingTextRange): WritingSourceEditResult;
  focus?(): void;
}

export interface RegisterSpecialSyntaxDeps {
  readonly commandRegistry: CommandRegistry;
  readonly contextMenuRegistry: ContextMenuRegistry;
  readonly writing: SpecialSyntaxWritingPort;
}

/** Pure command planner, exported for tests. */
export function planSpecialSyntaxEdit(commandId: string, text: string, selection: WritingTextRange): TextEditProposal | null {
  if (commandId === "maginalia.authoring.toggleRetreat") return toggleRetreat(text, selection);
  if (commandId === "maginalia.authoring.toggleBouten") return toggleBouten(text, selection);
  if (commandId === "maginalia.authoring.toHalfWidth") {
    if (selection.start === selection.end) return null;
    const original = text.slice(selection.start, selection.end);
    const converted = toHalfWidth(original);
    if (converted === original) return null;
    return { range: selection, replacement: converted, selection: { start: selection.start, end: selection.start + converted.length } };
  }
  return null;
}

export function registerSpecialSyntax(deps: RegisterSpecialSyntaxDeps): () => void {
  const run = (commandId: string): void => {
    const document = deps.writing.getDocumentState();
    const target = deps.writing.captureInsertionTarget();
    if (document === null || target === null) return;
    const plan = planSpecialSyntaxEdit(commandId, document.currentText, target.range);
    if (plan === null) {
      if (commandId === "maginalia.authoring.toggleBouten") throw new Error("ここには傍点を付けられません。一行の中の、《 》を含まない文字を選んでください。");
      return;
    }
    deps.writing.applyCommandEdit({ ...target, range: plan.range, replacement: plan.replacement }, plan.selection);
  };
  const disposers = [
    ...SPECIAL_SYNTAX_COMMANDS.map((command) => deps.commandRegistry.register({
      id: command.id,
      title: command.title,
      description: command.description,
      category: SPECIAL_SYNTAX_COMMAND_CATEGORY,
      keywords: command.keywords,
      when: command.id !== "maginalia.authoring.toggleRetreat" ? "editor.hasSelection" : "editor.hasDocument"
    }, () => run(command.id))),
    ...SPECIAL_SYNTAX_MENU.map((entry) => deps.contextMenuRegistry.register(entry))
  ];
  return () => { for (const dispose of disposers.splice(0).reverse()) dispose(); };
}
