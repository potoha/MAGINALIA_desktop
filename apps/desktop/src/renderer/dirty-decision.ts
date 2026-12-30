import type {
  DirtySwitchContext,
  DirtySwitchDecision
} from "./workspace-controller";

export type ConfirmDecision = (message: string, confirmLabel: string) => boolean | Promise<boolean>;

/**
 * A deliberately small, host-independent decision helper. The first prompt
 * chooses Save; declining it opens a second, explicit Discard-or-Cancel step.
 */
export async function decideDirtySwitch(
  context: DirtySwitchContext,
  confirm: ConfirmDecision
): Promise<DirtySwitchDecision> {
  const target = context.target.kind === "document"
    ? "別の文書"
    : `「${context.target.displayName}」`;
  if (await confirm(`${target}へ移る前に、「${context.currentDisplayName}」の変更を保存しますか？`, "保存する")) {
    return "save";
  }
  if (await confirm(`「${context.currentDisplayName}」の保存していない変更を捨てて、${target}へ移りますか？`, "変更を捨てる")) {
    return "discard";
  }
  return "cancel";
}
