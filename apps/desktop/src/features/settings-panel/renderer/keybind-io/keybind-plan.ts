/**
 * Import plan (U7b, SET-15 / SET-16): the difference between the current
 * bindings and the entries of a parsed keybind file, and its application.
 * Pure apart from the KeybindingService call in `applyImportPlan`.
 *
 * Application uses the same replacement rule as the shortcuts category
 * (U7a "置き換える"): `setBinding(id, chord, "replace")`, so a command that
 * currently holds the chord loses it. Items are applied in command-id order.
 * Only the items the user approved are applied.
 *
 * A chord that the service refuses (reserved or unsafe) cannot be known in
 * advance because the service has no dry run; it is reported per item after
 * the attempt and nothing else is affected.
 */
import type { KeybindingChangeResult, KeybindingEntry, KeybindingService } from "../../../../renderer/keybinding-service";
import { describeRejection } from "../shortcuts/shortcuts-model";
import type { KeybindIgnoredEntry, KeybindParsedFile } from "./keybind-file";

export interface ImportPlanConflict {
  readonly commandId: string;
  readonly title: string;
}

export interface ImportPlanItem {
  readonly commandId: string;
  readonly title: string;
  /** Current chord; null when unassigned. */
  readonly current: string | null;
  /** Chord to load (canonical). */
  readonly next: string;
  /** Other commands that currently hold `next`; they lose it when this item is applied. */
  readonly conflicts: readonly ImportPlanConflict[];
}

export interface ImportPlan {
  readonly items: readonly ImportPlanItem[];
  /** File entries that cannot be used (invalid, duplicate, unknown command). */
  readonly ignored: readonly KeybindIgnoredEntry[];
  /** File entries equal to the current binding: nothing to do. */
  readonly unchanged: number;
  /** 0.2.0 unbound entries that are not carried over (SET-08). */
  readonly unbound: number;
}

export function buildImportPlan(parsed: KeybindParsedFile, entries: readonly KeybindingEntry[]): ImportPlan {
  const byId = new Map(entries.map((entry) => [entry.commandId, entry] as const));
  const items: ImportPlanItem[] = [];
  const ignored: KeybindIgnoredEntry[] = [...parsed.ignored];
  let unchanged = 0;
  for (const wanted of parsed.entries) {
    const entry = byId.get(wanted.commandId);
    if (entry === undefined) {
      ignored.push({ commandId: wanted.commandId, reason: "unknown-command" });
      continue;
    }
    if (entry.keybinding === wanted.binding) {
      unchanged += 1;
      continue;
    }
    items.push({
      commandId: entry.commandId,
      title: entry.title,
      current: entry.keybinding,
      next: wanted.binding,
      conflicts: entries
        .filter((other) => other.commandId !== entry.commandId && other.keybinding === wanted.binding)
        .map((other) => ({ commandId: other.commandId, title: other.title }))
    });
  }
  return Object.freeze({ items, ignored, unchanged, unbound: parsed.unbound });
}

export interface ImportItemOutcome {
  readonly commandId: string;
  readonly title: string;
  readonly outcome: "applied" | "rejected";
  /** Japanese reason when rejected. */
  readonly reason?: string;
}

export type ImportApplyKeybindings = Pick<KeybindingService, "setBinding">;

export function applyImportPlan(
  keybindings: ImportApplyKeybindings,
  plan: ImportPlan,
  approvedIds: readonly string[]
): readonly ImportItemOutcome[] {
  const approved = new Set(approvedIds);
  const chosen = plan.items
    .filter((item) => approved.has(item.commandId))
    .sort((left, right) => left.commandId.localeCompare(right.commandId));
  return chosen.map((item): ImportItemOutcome => {
    let result: KeybindingChangeResult;
    try {
      result = keybindings.setBinding(item.commandId, item.next, "replace");
    } catch {
      return { commandId: item.commandId, title: item.title, outcome: "rejected", reason: "適用中にエラーが発生しました。" };
    }
    if (result.kind === "updated") return { commandId: item.commandId, title: item.title, outcome: "applied" };
    return {
      commandId: item.commandId,
      title: item.title,
      outcome: "rejected",
      reason: result.kind === "rejected" ? describeRejection(result.reason) : "ほかのコマンドとの衝突を解決できませんでした。"
    };
  });
}
