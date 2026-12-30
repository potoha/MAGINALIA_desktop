/**
 * Composition root of the insertion UI (0.2.8, #160). Registers the ruby/note insertion commands, the grouped
 * editor toolbar (core entries keep their ids, labels become Japanese), the context menu entries and Japanese
 * palette keywords for core editor commands. Every surface dispatches the same command id.
 */
import type { CommandRegistry } from "../../../renderer/command-registry";
import type { ContextMenuRegistry } from "../../../renderer/context-menu-registry";
import { IME_COMPOSING_MESSAGE, type CapturedInsertionTarget, type WritingSourceEditResult, type WritingSourceEditTarget, type WritingTextRange } from "../../../renderer/controller";
import type { UtilityBar } from "../../../renderer/utility-bar";
import { CORE_COMMAND_KEYWORDS, INSERTION_COMMANDS, INSERTION_MENU, INSERTION_UI_CATEGORY, TOOLBAR_ENTRIES, TOOLBAR_GROUP_LABELS } from "../manifest";
import { planEditorialMark, planNote, planRuby, planSupplement, type EditorialMark, type InsertionPlan, type NotePlacement } from "../shared/insertion";
import { planNumberedNote } from "../../special-syntax/shared/numbered-notes";
import { openRubyDialog } from "./ruby-dialog";
import "./insertion-ui.css";

export interface InsertionWritingPort {
  getDocumentState(): { readonly currentText: string } | null;
  captureInsertionTarget(): CapturedInsertionTarget | null;
  isInsertionTargetCurrent?(target: CapturedInsertionTarget | null): boolean;
  isComposing?(): boolean;
  applyCommandEdit(target: WritingSourceEditTarget, selection: WritingTextRange): WritingSourceEditResult;
  focus?(): void;
}

export interface RegisterInsertionUiDeps {
  readonly document: Document;
  readonly commandRegistry: CommandRegistry;
  readonly contextMenuRegistry: ContextMenuRegistry;
  readonly utilityBar: UtilityBar;
  readonly writing: InsertionWritingPort;
}

const STALE = "書いている文書が変わったため、挿入しませんでした。もう一度実行してください。";

export function registerInsertionUi(deps: RegisterInsertionUiDeps): () => void {
  const assertNotComposing = (): void => {
    if (deps.writing.isComposing?.() === true) throw new Error(IME_COMPOSING_MESSAGE);
  };
  const apply = (target: CapturedInsertionTarget, plan: InsertionPlan): void => {
    const result = deps.writing.applyCommandEdit({ ...target, range: plan.range, replacement: plan.replacement }, plan.selection);
    if (result.kind !== "applied") throw new Error(result.code === "stale-target" ? STALE : result.message);
  };
  const note = (placement: NotePlacement): void => {
    assertNotComposing();
    const state = deps.writing.getDocumentState();
    const target = deps.writing.captureInsertionTarget();
    if (state === null || target === null) return;
    const plan = planNote(state.currentText, target.range, placement);
    if (plan === null) throw new Error("空行をまたぐ範囲は注にできません。一つの段落の中で選んでください。");
    apply(target, plan);
  };
  const editorial = (mark: EditorialMark | "supplement"): void => {
    assertNotComposing();
    const state = deps.writing.getDocumentState();
    const target = deps.writing.captureInsertionTarget();
    if (state === null || target === null) return;
    const plan = mark === "supplement" ? planSupplement(state.currentText, target.range) : planEditorialMark(state.currentText, target.range, mark);
    if (plan === null) {
      throw new Error(mark === "supplement" ? "〔 〕は一行の中で選んでください。" : "ここにはもう付いているか、空行をまたいでいます。");
    }
    apply(target, plan);
  };
  const handlers: Record<string, () => void | Promise<void>> = {
    "maginalia.authoring.insertSupplement": () => editorial("supplement"),
    "maginalia.authoring.insertSic": () => editorial("sic"),
    "maginalia.authoring.insertEmphasisNote": () => editorial("emphasis"),
    "maginalia.authoring.insertRuby": async () => {
      assertNotComposing();
      const state = deps.writing.getDocumentState();
      const target = deps.writing.captureInsertionTarget();
      if (state === null || target === null) return;
      const selected = state.currentText.slice(target.range.start, target.range.end);
      const result = await openRubyDialog(deps.document, /[()\[\]\r\n]/u.test(selected) ? "" : selected);
      deps.writing.focus?.();
      if (result === null) return;
      assertNotComposing();
      // The target was captured before the dialog: an edit meanwhile makes it stale and nothing is written.
      if (deps.writing.isInsertionTargetCurrent !== undefined && !deps.writing.isInsertionTargetCurrent(target)) throw new Error(STALE);
      const plan = planRuby(state.currentText, target.range, result.base, result.reading, result.mono);
      if (plan === null) throw new Error("この位置にはルビを付けられません（前後の文字と記法がぶつかります）。");
      apply(target, plan);
    },
    "maginalia.authoring.insertNote": () => note("default"),
    "maginalia.authoring.insertNumberedNote": () => {
      assertNotComposing();
      const state = deps.writing.getDocumentState();
      const target = deps.writing.captureInsertionTarget();
      if (state === null || target === null) return;
      const plan = planNumberedNote(state.currentText, target.range);
      if (plan === null) throw new Error("ここには注番号を入れられません（コードや、ほかの注の本文の中など）。");
      apply(target, plan);
      deps.writing.focus?.();
    },
    "maginalia.authoring.insertHeadNote": () => note("head"),
    "maginalia.authoring.insertFootNote": () => note("foot")
  };
  const disposers: (() => void)[] = [];
  for (const command of INSERTION_COMMANDS) {
    disposers.push(deps.commandRegistry.register({
      id: command.id, title: command.title, description: command.description,
      category: INSERTION_UI_CATEGORY, keywords: command.keywords, when: command.when
    }, () => handlers[command.id]!()));
  }
  for (const [id, keywords] of Object.entries(CORE_COMMAND_KEYWORDS)) disposers.push(deps.commandRegistry.addKeywords(id, keywords));
  for (const entry of TOOLBAR_ENTRIES) disposers.push(deps.utilityBar.register(entry));
  disposers.push(deps.utilityBar.setGroupLabeler((group) => TOOLBAR_GROUP_LABELS[group]));
  deps.utilityBar.setAccessibleName("書式と挿入");
  for (const entry of INSERTION_MENU) disposers.push(deps.contextMenuRegistry.register(entry));
  return () => { for (const dispose of disposers.splice(0).reverse()) dispose(); };
}
