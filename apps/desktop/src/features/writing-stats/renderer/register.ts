/**
 * Composition root of the writing record (0.2.14, #76). The editor reports a person's edits (`onUserEdit`);
 * Markdown creation and successful exports are reported by the caller after they succeed. Everything goes to
 * small daily counters on this PC. The manuscript is never read or written here.
 */
import type { CommandRegistry } from "../../../renderer/command-registry";
import { WRITING_STATS_CATEGORY, WRITING_STATS_COMMANDS } from "../manifest";
import { localDay, recordCreated, recordEdit, recordExported } from "../shared/stats";
import { confirmClear, openWritingStatsDialog } from "./stats-dialog";
import type { WritingStatsStore } from "./stats-store";
import "./writing-stats.css";

export interface RegisterWritingStatsDeps {
  readonly document: Document;
  readonly commandRegistry: CommandRegistry;
  readonly store: WritingStatsStore;
  readonly onUserEdit?: (listener: (edit: { readonly inserted: string; readonly deleted: string }) => void) => () => void;
  readonly reportStatus: (notice: { readonly level: "info" | "warning" | "error"; readonly message: string }) => void;
  readonly now?: () => Date;
}

export interface WritingStatsRegistration {
  readonly fileCreated: () => void;
  readonly exported: () => void;
  readonly dispose: () => void;
}

export function registerWritingStats(deps: RegisterWritingStatsDeps): WritingStatsRegistration {
  const now = deps.now ?? (() => new Date());
  const today = (): string => localDay(now());
  const unsubscribe = deps.onUserEdit?.((edit) => deps.store.update((stats) => recordEdit(stats, today(), edit))) ?? (() => undefined);
  const flush = (): void => deps.store.flush();
  deps.document.addEventListener("visibilitychange", flush);
  deps.document.defaultView?.addEventListener("beforeunload", flush);
  if (deps.store.recovered) deps.reportStatus({ level: "warning", message: "執筆の記録が壊れていたため、退避して記録をやり直しました（原稿は無事です）。" });
  const handlers: Record<string, () => Promise<void>> = {
    "maginalia.writingStats.open": async () => {
      deps.store.flush();
      const prefs = deps.store.prefs();
      await openWritingStatsDialog(deps.document, deps.store.get(), today(), prefs);
    },
    "maginalia.writingStats.toggle": async () => {
      const prefs = deps.store.prefs();
      deps.store.flush();
      deps.store.setPrefs({ ...prefs, enabled: !prefs.enabled });
      deps.reportStatus({ level: "info", message: prefs.enabled ? "執筆の記録を止めました（これまでの記録は残っています）。" : "執筆の記録を始めました。" });
    },
    "maginalia.writingStats.toggleTitles": async () => {
      const prefs = deps.store.prefs();
      deps.store.setPrefs({ ...prefs, titles: !prefs.titles });
      deps.reportStatus({ level: "info", message: prefs.titles ? "称号を表示しないようにしました。" : "称号を表示するようにしました。" });
    },
    "maginalia.writingStats.clear": async () => {
      if (!(await confirmClear(deps.document))) return;
      deps.store.clear();
      deps.reportStatus({ level: "info", message: "執筆の記録を消しました。" });
    }
  };
  const disposers = WRITING_STATS_COMMANDS.map((command) => deps.commandRegistry.register({
    id: command.id,
    title: command.title,
    description: command.description,
    category: WRITING_STATS_CATEGORY,
    keywords: command.keywords
  }, handlers[command.id]!));
  return {
    fileCreated: () => deps.store.update((stats) => recordCreated(stats, today())),
    exported: () => deps.store.update((stats) => recordExported(stats, today())),
    dispose: () => {
      unsubscribe();
      deps.document.removeEventListener("visibilitychange", flush);
      for (const dispose of disposers.splice(0).reverse()) dispose();
    }
  };
}
