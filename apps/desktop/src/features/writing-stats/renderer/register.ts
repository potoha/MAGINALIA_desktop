/**
 * Composition root of the writing record (0.2.14, #76). The editor reports a person's edits (`onUserEdit`);
 * Markdown creation and successful exports are reported by the caller after they succeed. Everything goes to
 * small daily counters on this PC. The manuscript is never read or written here.
 */
import type { CommandRegistry } from "../../../renderer/command-registry";
import { WRITING_STATS_CATEGORY, WRITING_STATS_COMMANDS } from "../manifest";
import { ACHIEVEMENTS, reachedIds } from "../shared/achievements";
import { localDay, recordCreated, recordEdit, recordExported, type RecordedEdit } from "../shared/stats";
import { confirmClear, openWritingStatsDialog, type StatsTab } from "./stats-dialog";
import type { WritingStatsStore } from "./stats-store";
import { createTitleNotices } from "./title-notice";
import "./writing-stats.css";

export interface RegisterWritingStatsDeps {
  readonly document: Document;
  readonly commandRegistry: CommandRegistry;
  readonly store: WritingStatsStore;
  readonly onUserEdit?: (listener: (edit: RecordedEdit) => void) => () => void;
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
  const unsubscribe = deps.onUserEdit?.((edit) => {
    const at = now();
    deps.store.update((stats) => recordEdit(stats, localDay(at), edit, at.getHours()));
  }) ?? (() => undefined);
  const flush = (): void => deps.store.flush();
  deps.document.addEventListener("visibilitychange", flush);
  deps.document.defaultView?.addEventListener("beforeunload", flush);
  if (deps.store.recovered) deps.reportStatus({ level: "warning", message: "執筆の記録が壊れていたため、退避して記録をやり直しました（原稿は無事です）。" });
  // Titles reached before this session are not announced again.
  let known = reachedIds(deps.store.get());
  const notices = createTitleNotices(deps.document, () => { void open("titles"); });
  const stopSettled = deps.store.onSettled(() => {
    const reached = reachedIds(deps.store.get());
    const fresh = ACHIEVEMENTS.filter((achievement) => reached.has(achievement.id) && !known.has(achievement.id));
    known = reached;
    const prefs = deps.store.prefs();
    if (prefs.titles && prefs.notices) notices.announce(fresh);
  });
  let opened = false;
  async function open(tab: StatsTab): Promise<void> {
    if (opened) return;
    opened = true;
    deps.store.flush();
    notices.clear();
    try {
      await openWritingStatsDialog(deps.document, {
        stats: () => deps.store.get(),
        prefs: () => deps.store.prefs(),
        today,
        run: async (commandId) => { await handlers[commandId]?.(); },
        setShowcase: (showcase) => deps.store.setPrefs({ ...deps.store.prefs(), showcase })
      }, tab);
    } finally { opened = false; }
  }
  const handlers: Record<string, () => Promise<void>> = {
    "maginalia.writingStats.open": () => open("overview"),
    "maginalia.writingStats.openTitles": async () => {
      if (!deps.store.prefs().titles) {
        deps.reportStatus({ level: "info", message: "称号は使わない設定です。「執筆の記録の称号を表示・非表示」で戻せます。" });
        return;
      }
      await open("titles");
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
      if (prefs.titles) notices.clear();
      deps.reportStatus({ level: "info", message: prefs.titles ? "称号を表示しないようにしました。" : "称号を表示するようにしました。" });
    },
    "maginalia.writingStats.toggleNotices": async () => {
      const prefs = deps.store.prefs();
      deps.store.setPrefs({ ...prefs, notices: !prefs.notices });
      if (prefs.notices) notices.clear();
      deps.reportStatus({ level: "info", message: prefs.notices ? "称号を得たときの知らせを止めました。" : "称号を得たときに知らせるようにしました。" });
    },
    "maginalia.writingStats.clear": async () => {
      if (!(await confirmClear(deps.document))) return;
      deps.store.clear();
      deps.store.setPrefs({ ...deps.store.prefs(), showcase: null });
      known = new Set();
      notices.clear();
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
      stopSettled();
      notices.dispose();
      deps.document.removeEventListener("visibilitychange", flush);
      for (const dispose of disposers.splice(0).reverse()) dispose();
    }
  };
}
