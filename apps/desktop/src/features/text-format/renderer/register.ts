/** Registers the text formats. Every edit goes through WritingController as one step of undo. */
import type { CommandRegistry } from "../../../renderer/command-registry";
import { IME_COMPOSING_MESSAGE } from "../../../renderer/controller";
import type { SpecialSyntaxWritingPort } from "../../special-syntax/renderer/register";
import type { TextEditProposal } from "../../special-syntax/shared/special-syntax";
import { TEXT_FORMAT_COMMAND_CATEGORY, TEXT_FORMAT_COMMANDS } from "../manifest";
import { clearFormatting, insertHorizontalRule, toggleChecklist, toggleTextMark, type TextRange } from "../shared/format";

import { collapseSpaces, joinLines, removeBlankLines, removeSpaces, toFullWidth } from "../shared/toolbox";

type Plan = (text: string, selection: TextRange) => TextEditProposal | null;
const MARK_REFUSED = "ここには付けられません。表は 1 つのマスの中だけを、コードやリンクは外して選んでください。";

/** What each command does, and what it says when it cannot; without words it quietly does nothing. */
export const TEXT_FORMAT_PLANS: Readonly<Record<(typeof TEXT_FORMAT_COMMANDS)[number]["id"], { readonly plan: Plan; readonly refused?: string }>> = {
  "maginalia.editor.clearFormatting": { plan: clearFormatting },
  "maginalia.editor.toggleStrikethrough": { plan: (text, selection) => toggleTextMark(text, selection, "strike"), refused: MARK_REFUSED },
  "maginalia.editor.toggleUnderline": { plan: (text, selection) => toggleTextMark(text, selection, "underline"), refused: MARK_REFUSED },
  "maginalia.editor.toggleHighlight": { plan: (text, selection) => toggleTextMark(text, selection, "highlight"), refused: MARK_REFUSED },
  "maginalia.editor.toggleChecklist": { plan: toggleChecklist, refused: "ここはチェックリストにできません。本文の行を選んでください。" },
  "maginalia.editor.insertHorizontalRule": { plan: insertHorizontalRule, refused: "ここには区切り線を入れられません。表やコードの外にカーソルを置いてください。" },
  "maginalia.authoring.toFullWidth": { plan: toFullWidth },
  "maginalia.authoring.removeBlankLines": { plan: removeBlankLines },
  "maginalia.authoring.collapseSpaces": { plan: collapseSpaces },
  "maginalia.authoring.joinLines": { plan: joinLines },
  "maginalia.authoring.removeSpaces": { plan: removeSpaces }
};

export function registerTextFormat(deps: { readonly commandRegistry: CommandRegistry; readonly writing: SpecialSyntaxWritingPort }): void {
  for (const { id, title, description, keywords, selection } of TEXT_FORMAT_COMMANDS) {
    deps.commandRegistry.register({ id, title, description, keywords, category: TEXT_FORMAT_COMMAND_CATEGORY, when: selection ? "editor.hasSelection" : "editor.hasDocument" }, () => {
      if (deps.writing.isComposing?.() === true) throw new Error(IME_COMPOSING_MESSAGE);
      const document = deps.writing.getDocumentState();
      const target = deps.writing.captureInsertionTarget();
      if (document === null || target === null) return;
      const { plan, refused } = TEXT_FORMAT_PLANS[id];
      const made = plan(document.currentText, target.range);
      if (made === null) { if (refused !== undefined) throw new Error(refused); return; }
      const applied = deps.writing.applyCommandEdit({ ...target, range: made.range, replacement: made.replacement }, made.selection);
      if (applied.kind !== "applied") throw new Error("文書が変更されたため実行できませんでした。もう一度お試しください。");
    });
  }
}
