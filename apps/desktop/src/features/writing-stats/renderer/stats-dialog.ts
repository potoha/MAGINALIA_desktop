/**
 * The writing record view (0.2.14, #76). Minimal on purpose (UI/UX is renewed later): totals for today, 7 days,
 * 30 days and since recording started; a 53-week calendar of characters typed; titles with their exact rules.
 * Nothing nudges or blames: no goals, no comparison, nothing when a day is empty.
 */
import { addDays, heatLevel, longestStreak, MILESTONES, streak, summarize, type Summary, type WritingStats } from "../shared/stats";

function el<K extends keyof HTMLElementTagNameMap>(doc: Document, tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const element = doc.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

const number = (value: number): string => value.toLocaleString("ja-JP");

export function openWritingStatsDialog(doc: Document, stats: WritingStats, today: string, options: { readonly enabled: boolean; readonly titles: boolean }): Promise<void> {
  const dialog = el(doc, "dialog", "writing-stats-dialog");
  const title = el(doc, "h2", "writing-stats-title", "執筆の記録");
  title.id = "writing-stats-title";
  dialog.setAttribute("aria-labelledby", title.id);
  const note = el(doc, "p", "writing-stats-note", `${stats.since === null ? "まだ記録はありません。" : `${stats.since} から記録しています（それより前の分は数えていません）。`}${options.enabled ? "" : "いまは記録を止めています。"}書いた字数は入力した量で、原稿に残っている字数とは違います。`);
  const table = el(doc, "table", "writing-stats-table");
  const head = el(doc, "tr");
  for (const label of ["", "書いた字数", "消した字数", "作った Markdown", "書き出し"]) head.append(el(doc, "th", undefined, label));
  table.append(head);
  const rows: [string, Summary][] = [
    ["今日", summarize(stats, today, today)],
    ["7 日間", summarize(stats, addDays(today, -6), today)],
    ["30 日間", summarize(stats, addDays(today, -29), today)],
    ["記録を始めてから", summarize(stats, null, null)]
  ];
  for (const [label, summary] of rows) {
    const row = el(doc, "tr");
    row.dataset.period = label;
    row.append(el(doc, "th", undefined, label));
    for (const value of [summary.typed, summary.deleted, summary.created, summary.exported]) row.append(el(doc, "td", undefined, number(value)));
    table.append(row);
  }
  const run = streak(stats, today);
  const streakLine = el(doc, "p", "writing-stats-streak", run > 0 ? `${run} 日続けて書いています。` : "");
  // 53 weeks, columns = weeks (Sunday first), rows = weekdays.
  const calendar = el(doc, "div", "writing-stats-calendar");
  calendar.setAttribute("role", "img");
  const [year, month, date] = today.split("-").map(Number) as [number, number, number];
  const todayDate = new Date(year, month - 1, date);
  const start = addDays(today, -(52 * 7 + todayDate.getDay()));
  let activeDays = 0;
  for (let offset = 0; ; offset += 1) {
    const day = addDays(start, offset);
    if (day > today) break;
    const typed = stats.days[day]?.typed ?? 0;
    if (typed > 0) activeDays += 1;
    const cell = el(doc, "span", "writing-stats-day");
    cell.dataset.level = String(heatLevel(typed));
    cell.dataset.day = day;
    cell.title = `${day}：${number(typed)} 字`;
    calendar.append(cell);
  }
  calendar.setAttribute("aria-label", `過去 1 年のカレンダー。書いた日 ${activeDays} 日。`);
  const legend = el(doc, "p", "writing-stats-legend", "濃さ：書いた字数（なし／400 字未満／1,200 字未満／3,000 字未満／3,000 字以上）");
  dialog.append(title, note, table, streakLine, calendar, legend);
  if (options.titles) {
    const total = summarize(stats, null, null);
    const longest = longestStreak(stats);
    const list = el(doc, "ul", "writing-stats-titles");
    for (const milestone of MILESTONES) {
      const reached = milestone.reached(total, longest);
      const item = el(doc, "li", reached ? "writing-stats-title-reached" : "writing-stats-title-locked", `${reached ? "★" : "☆"} ${milestone.title}（${milestone.rule}）`);
      item.dataset.reached = String(reached);
      list.append(item);
    }
    dialog.append(el(doc, "h3", "writing-stats-subtitle", "称号"), list);
  }
  const close = el(doc, "button", "writing-stats-close", "閉じる");
  close.type = "button";
  close.addEventListener("click", () => dialog.close());
  dialog.append(close);
  return new Promise((resolve) => {
    dialog.addEventListener("close", () => { dialog.remove(); resolve(); }, { once: true });
    doc.body.append(dialog);
    dialog.showModal();
    close.focus();
  });
}

export function confirmClear(doc: Document): Promise<boolean> {
  const dialog = el(doc, "dialog", "writing-stats-dialog writing-stats-confirm");
  const title = el(doc, "h2", "writing-stats-title", "執筆の記録を消しますか？");
  title.id = "writing-stats-confirm-title";
  dialog.setAttribute("aria-labelledby", title.id);
  const text = el(doc, "p", "writing-stats-note", "これまでの数字（書いた字数・消した字数・作った Markdown・書き出し）を消します。原稿は変わりません。元に戻せません。");
  const yes = el(doc, "button", "writing-stats-clear-yes", "消す");
  yes.type = "button";
  const no = el(doc, "button", "writing-stats-close", "やめる");
  no.type = "button";
  let answer = false;
  yes.addEventListener("click", () => { answer = true; dialog.close(); });
  no.addEventListener("click", () => dialog.close());
  dialog.append(title, text, yes, no);
  return new Promise((resolve) => {
    dialog.addEventListener("close", () => { dialog.remove(); resolve(answer); }, { once: true });
    doc.body.append(dialog);
    dialog.showModal();
    no.focus();
  });
}
