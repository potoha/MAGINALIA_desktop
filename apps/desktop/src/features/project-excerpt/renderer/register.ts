/**
 * Composition root of 「Project の文書の一部を挿入」 (0.2.10, #71 B). The insertion target is captured before the
 * dialog opens; the copy is applied only if that target is still current (same document and revision), so a
 * switch of document while the dialog is open never inserts into the wrong place. One undo removes it.
 */
import type { CommandRegistry } from "../../../renderer/command-registry";
import { IME_COMPOSING_MESSAGE, type CapturedInsertionTarget, type WritingSourceEditResult, type WritingSourceEditTarget, type WritingTextRange } from "../../../renderer/controller";
import { PROJECT_EXCERPT_CATEGORY, PROJECT_EXCERPT_COMMANDS } from "../manifest";
import { planStaticExcerpt } from "../shared/excerpt";
import { openExcerptDialog, type ExcerptReader, type ExcerptSource } from "./excerpt-dialog";
import "./project-excerpt.css";

export interface ProjectExcerptWritingPort {
  getDocumentState(): { readonly currentText: string } | null;
  captureInsertionTarget(): CapturedInsertionTarget | null;
  isInsertionTargetCurrent(target: CapturedInsertionTarget | null): boolean;
  isComposing?(): boolean;
  applyCommandEdit(target: WritingSourceEditTarget, selection: WritingTextRange): WritingSourceEditResult;
  focus?(): void;
}

export interface ProjectExcerptProjectPort {
  /** Markdown documents of the open Project other than the active one. */
  sources(): readonly ExcerptSource[];
  read: ExcerptReader;
}

export interface RegisterProjectExcerptDeps {
  readonly document: Document;
  readonly commandRegistry: CommandRegistry;
  readonly writing: ProjectExcerptWritingPort;
  readonly project: () => ProjectExcerptProjectPort | null;
}

export function registerProjectExcerpt(deps: RegisterProjectExcerptDeps): () => void {
  let running = false;
  const run = async (): Promise<void> => {
    if (running) return;
    if (deps.writing.isComposing?.() === true) throw new Error(IME_COMPOSING_MESSAGE);
    const project = deps.project();
    if (project === null) throw new Error("Project を開いてから実行してください。");
    const sources = project.sources();
    if (sources.length === 0) throw new Error("この Project には、ほかに写せる文書がありません。");
    const target = deps.writing.captureInsertionTarget();
    if (target === null) throw new Error("挿入する場所（エディタのカーソル）がありません。");
    running = true;
    try {
      const chosen = await openExcerptDialog(deps.document, sources, project.read);
      deps.writing.focus?.();
      if (chosen === null) return;
      if (deps.writing.isComposing?.() === true) throw new Error(IME_COMPOSING_MESSAGE);
      const state = deps.writing.getDocumentState();
      if (state === null || !deps.writing.isInsertionTargetCurrent(target)) {
        throw new Error("ダイアログを開いている間に原稿が変わったため、挿入しませんでした。もう一度実行してください。");
      }
      const plan = planStaticExcerpt(state.currentText, target.range, chosen.text);
      const result = deps.writing.applyCommandEdit({ ...target, range: plan.range, replacement: plan.replacement }, plan.selection);
      if (result.kind === "error") throw new Error("挿入できませんでした。原稿は変えていません。");
    } finally {
      running = false;
    }
  };
  const disposers = PROJECT_EXCERPT_COMMANDS.map((command) => deps.commandRegistry.register({
    id: command.id,
    title: command.title,
    description: command.description,
    category: PROJECT_EXCERPT_CATEGORY,
    keywords: command.keywords,
    when: command.when
  }, run));
  return () => { for (const dispose of disposers.splice(0).reverse()) dispose(); };
}
