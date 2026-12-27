/** Chapter numbers and outline moves as commands: the palette, the menus and the context menu all run these. */
import type { CommandRegistry } from "../../../renderer/command-registry";
import type { ContextMenuRegistry } from "../../../renderer/context-menu-registry";
import type { CapturedInsertionTarget, WritingSourceEditResult, WritingSourceEditTarget, WritingTextRange } from "../../../renderer/controller";
import { EXPORT_SETTING_IDS } from "../../../renderer/export-settings-registration";
import type { SettingsRegistry } from "../../../renderer/settings-registry";
import { CHAPTER_OUTLINE_CATEGORY, CHAPTER_OUTLINE_COMMANDS, CHAPTER_OUTLINE_MENU } from "../manifest";
import type { HeadingNumberSeparator } from "../shared/numbering";
import { nextSeparator, toggleUnnumbered } from "../shared/text-edit";

export interface OutlineWritingPort {
  getDocumentState(): { readonly currentText: string } | null;
  captureInsertionTarget(): CapturedInsertionTarget | null;
  applyCommandEdit(target: WritingSourceEditTarget, selection: WritingTextRange): WritingSourceEditResult;
}

export interface RegisterChapterOutlineDeps {
  readonly commandRegistry: CommandRegistry;
  readonly contextMenuRegistry: ContextMenuRegistry;
  readonly settingsRegistry: SettingsRegistry;
  readonly writing: OutlineWritingPort;
  /** The editor's own outline actions (tables move with their section, so these do not go through the text port). */
  readonly editor: {
    /** Selects the section, list item or paragraph at the caret with everything under it; false when there is none. */
    selectOutlineUnit(): boolean;
    /** Moves it past its neighbour; false when there is none. */
    moveOutlineUnit(step: -1 | 1): boolean;
  };
}

export function registerChapterOutline(deps: RegisterChapterOutlineDeps): () => void {
  const unnumber = (): void => {
    const state = deps.writing.getDocumentState();
    const target = deps.writing.captureInsertionTarget();
    if (state === null || target === null) return;
    const change = toggleUnnumbered(state.currentText, target.range.start);
    if (change === null) throw new Error("見出しの行にカーソルを置いてから実行してください。");
    const result = deps.writing.applyCommandEdit(
      { ...target, range: { start: change.start, end: change.end }, replacement: change.replacement },
      change.selection
    );
    if (result.kind !== "applied") throw new Error(result.code === "stale-target" ? "書いている文書が変わったため、変えませんでした。もう一度実行してください。" : result.message);
  };
  const move = (step: -1 | 1): void => {
    if (!deps.editor.moveOutlineUnit(step)) throw new Error(`これより${step < 0 ? "上" : "下"}に、入れ替えられるまとまりがありません。`);
  };
  const setting = (id: string): unknown => {
    const result = deps.settingsRegistry.getValue(id);
    return result.kind === "value" ? result.value : undefined;
  };
  const write = (id: string, value: boolean | string): void => {
    const result = deps.settingsRegistry.setValue(id, value);
    if (result.kind !== "updated") throw new Error(result.kind === "failed" ? result.message : "章番号の設定を変更できませんでした。");
  };
  const run: Record<typeof CHAPTER_OUTLINE_COMMANDS[number]["id"], () => void> = {
    "maginalia.editor.toggleHeadingNumbers": () => write(EXPORT_SETTING_IDS.headingNumbers, setting(EXPORT_SETTING_IDS.headingNumbers) !== true),
    "maginalia.editor.cycleHeadingNumberSeparator": () => write(EXPORT_SETTING_IDS.headingNumberSeparator, nextSeparator(setting(EXPORT_SETTING_IDS.headingNumberSeparator) as HeadingNumberSeparator)),
    "maginalia.editor.toggleHeadingUnnumbered": unnumber,
    "maginalia.editor.selectOutlineUnit": () => {
      if (!deps.editor.selectOutlineUnit()) throw new Error("見出し・箇条書き・段落の中にカーソルを置いてから実行してください。");
    },
    "maginalia.editor.moveOutlineUnitUp": () => move(-1),
    "maginalia.editor.moveOutlineUnitDown": () => move(1)
  };
  const disposers: (() => void)[] = [];
  for (const command of CHAPTER_OUTLINE_COMMANDS) {
    disposers.push(deps.commandRegistry.register({
      id: command.id, title: command.title, description: command.description, category: CHAPTER_OUTLINE_CATEGORY,
      keywords: command.keywords, ...(command.when === "" ? {} : { when: command.when })
    }, run[command.id]));
  }
  for (const entry of CHAPTER_OUTLINE_MENU) disposers.push(deps.contextMenuRegistry.register(entry));
  return () => { for (const dispose of disposers.splice(0).reverse()) dispose(); };
}
