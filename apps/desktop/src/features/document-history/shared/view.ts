/** What the dialog says about kept states. Pure. */
import type { DocumentHistoryEntry, DocumentHistoryReason } from "./ipc-contract";

const REASON_LABELS: Readonly<Record<DocumentHistoryReason, string>> = Object.freeze({
  auto: "",
  cut: "大きく消す前",
  outside: "ほかのアプリで変わる前",
  restore: "前の状態に戻す前",
  branch: "取り消して書き直す前"
});

export interface HistoryRow { readonly id: string; readonly time: string; readonly detail: string }
export interface HistoryDay { readonly title: string; readonly rows: readonly HistoryRow[] }

export function historyDays(entries: readonly DocumentHistoryEntry[]): readonly HistoryDay[] {
  const days: { title: string; rows: HistoryRow[] }[] = [];
  for (const entry of entries) {
    const at = new Date(entry.at);
    const title = at.toLocaleDateString("ja-JP", { year: "numeric", month: "long", day: "numeric", weekday: "short" });
    if (days.at(-1)?.title !== title) days.push({ title, rows: [] });
    const characters = `${entry.characters.toLocaleString("ja-JP")} 字`;
    const reason = REASON_LABELS[entry.reason];
    days.at(-1)!.rows.push({
      id: entry.id,
      time: at.toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit" }),
      detail: reason === "" ? characters : `${characters}・${reason}`
    });
  }
  return days;
}

/** The lines of a kept state, and whether the current text no longer has them. */
export function comparedLines(kept: string, current: string): readonly { readonly text: string; readonly missing: boolean }[] {
  const split = (text: string): string[] => text.replace(/^\uFEFF/u, "").split(/\r\n|\r|\n/u);
  const present = new Set(split(current));
  return split(kept).map((text) => ({ text, missing: text.trim() !== "" && !present.has(text) }));
}
