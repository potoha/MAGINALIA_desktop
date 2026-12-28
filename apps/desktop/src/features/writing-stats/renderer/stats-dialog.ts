/**
 * The writing record view (0.2.14, #76; dashboard and titles added later): 概要 (figures and a 53-week calendar),
 * グラフ (characters by day or month, and by hour), 表 (every figure as text) and 称号 (titles with exact rules).
 * Nothing nudges or blames: no goals, no comparison with others, nothing when a day is empty.
 */
import { displayedTitle, evaluateAchievements, type AchievementState } from "../shared/achievements";
import {
  addDays, buckets, busiestHour, byHand, heatLevel, hourTotals, longestStreak, rangeStart, streak, summarize,
  type StatsRange, type Summary, type WritingStats
} from "../shared/stats";
import { el, formatNumber as number, sealElement, tierLabel } from "./dom";
import type { WritingStatsPrefs } from "./stats-store";

export type StatsTab = "overview" | "charts" | "table" | "titles";

export interface StatsDialogModel {
  readonly stats: () => WritingStats;
  readonly prefs: () => WritingStatsPrefs;
  readonly today: () => string;
  /** Runs one of the feature's own commands; the view is drawn again afterwards. */
  readonly run: (commandId: string) => Promise<void>;
  readonly setShowcase: (id: string | null) => void;
}

const TABS: readonly { readonly id: StatsTab; readonly label: string }[] = [
  { id: "overview", label: "概要" }, { id: "charts", label: "グラフ" }, { id: "table", label: "表" }, { id: "titles", label: "称号" }
];
const RANGES: readonly { readonly id: StatsRange; readonly label: string }[] = [
  { id: "7", label: "7 日間" }, { id: "30", label: "30 日間" }, { id: "all", label: "全期間" }
];
const SHEET = 400;
const kilobytes = (bytes: number): string => `${(bytes / 1000).toLocaleString("ja-JP", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} kB`;
const dayLabel = (day: string): string => { const [year, month, date] = day.split("-").map(Number); return `${year}年${month}月${date}日`; };

function button(doc: Document, className: string, text: string, key: string, onClick: () => void): HTMLButtonElement {
  const element = el(doc, "button", className, text);
  element.type = "button";
  element.dataset.key = key;
  element.addEventListener("click", onClick);
  return element;
}

function overviewPanel(doc: Document, stats: WritingStats, today: string, range: StatsRange): HTMLElement[] {
  const start = rangeStart(range, today);
  const total = summarize(stats, start, start === null ? null : today);
  const hour = busiestHour(hourTotals(stats, start, start === null ? null : today));
  const sheets = total.typed / SHEET;
  const tiles = el(doc, "dl", "writing-stats-tiles");
  const tile = (label: string, value: string, detail = ""): void => {
    const box = el(doc, "div", "writing-stats-tile");
    box.append(el(doc, "dt", undefined, label), el(doc, "dd", "writing-stats-tile-value", value));
    if (detail !== "") box.append(el(doc, "dd", "writing-stats-tile-detail", detail));
    tiles.append(box);
  };
  tile("書いた字数", number(total.typed), total.typed === 0 ? "" : `原稿用紙 ${sheets < 1 ? "1 枚未満" : `約 ${number(Math.floor(sheets))} 枚分`}`);
  tile("手で書いた字数", number(byHand(total)), "貼り付けを除く");
  tile("貼り付けた字数", number(total.pasted), kilobytes(total.pastedBytes));
  tile("消した字数", number(total.deleted));
  tile("書いた日", `${number(Object.entries(stats.days).filter(([day, value]) => value.typed > 0 && (start === null || (day >= start && day <= today))).length)} 日`);
  tile("続けて書いている日数", `${number(streak(stats, today))} 日`, `いちばん長いとき ${number(longestStreak(stats))} 日`);
  tile("よく書く時間", hour === null ? "—" : `${hour} 時台`);
  tile("作った原稿・書き出し", `${number(total.created)} 個・${number(total.exported)} 回`);
  return [tiles, el(doc, "h3", "writing-stats-subtitle", "この 1 年"), ...calendar(doc, stats, today)];
}

/** 53 weeks, columns = weeks (Sunday first), rows = weekdays. */
function calendar(doc: Document, stats: WritingStats, today: string): HTMLElement[] {
  const grid = el(doc, "div", "writing-stats-calendar");
  grid.setAttribute("role", "img");
  const [year, month, date] = today.split("-").map(Number) as [number, number, number];
  const start = addDays(today, -(52 * 7 + new Date(year, month - 1, date).getDay()));
  for (const [row, label] of [[3, "月"], [5, "水"], [7, "金"]] as const) {
    const weekday = el(doc, "span", "writing-stats-calendar-label", label);
    weekday.style.gridRow = String(row);
    weekday.style.gridColumn = "1";
    grid.append(weekday);
  }
  let activeDays = 0;
  let labelledColumn = -3;
  for (let offset = 0; ; offset += 1) {
    const day = addDays(start, offset);
    if (day > today) break;
    const typed = stats.days[day]?.typed ?? 0;
    if (typed > 0) activeDays += 1;
    const column = Math.floor(offset / 7) + 2;
    if (day.endsWith("-01") && column - labelledColumn >= 3 && column <= 52) {
      const label = el(doc, "span", "writing-stats-calendar-label", `${Number(day.slice(5, 7))}月`);
      label.style.gridRow = "1";
      label.style.gridColumn = `${column} / span 3`;
      grid.append(label);
      labelledColumn = column;
    }
    const cell = el(doc, "span", "writing-stats-day");
    cell.style.gridRow = String((offset % 7) + 2);
    cell.style.gridColumn = String(column);
    cell.dataset.level = String(heatLevel(typed));
    cell.dataset.day = day;
    cell.dataset.tip = `${dayLabel(day)}　${typed === 0 ? "記録なし" : `${number(typed)} 字`}`;
    grid.append(cell);
  }
  grid.setAttribute("aria-label", `過去 1 年のカレンダー。書いた日 ${activeDays} 日。`);
  const legend = el(doc, "p", "writing-stats-legend");
  legend.append(el(doc, "span", undefined, "少ない"));
  for (const [level, tip] of ["0 字", "1〜399 字", "400〜1,199 字", "1,200〜2,999 字", "3,000 字以上"].entries()) {
    const key = el(doc, "span", "writing-stats-day");
    key.dataset.level = String(level);
    key.dataset.tip = tip;
    legend.append(key);
  }
  legend.append(el(doc, "span", undefined, "多い（1 日 400 字・1,200 字・3,000 字で濃くなります）"));
  return [grid, legend];
}

/** A round axis top at or above the largest value. */
export function axisTop(value: number): number {
  if (value <= 10) return 10;
  const power = 10 ** Math.floor(Math.log10(value));
  return ([1, 2, 4, 5, 10].find((step) => step * power >= value) ?? 10) * power;
}

function columns(doc: Document, label: string, bars: readonly { readonly label: string; readonly tip: string; readonly value: number }[], labelEvery: number): HTMLElement {
  const top = axisTop(Math.max(0, ...bars.map((bar) => bar.value)));
  const chart = el(doc, "div", "writing-stats-chart");
  chart.setAttribute("role", "img");
  const best = bars.reduce((left, right) => (right.value > left.value ? right : left), bars[0]!);
  chart.setAttribute("aria-label", `${label}。いちばん多いのは ${best.label}、${number(best.value)} 字。`);
  const axis = el(doc, "div", "writing-stats-axis");
  for (const value of [top, top / 2, 0]) axis.append(el(doc, "span", undefined, number(value)));
  const plot = el(doc, "div", "writing-stats-plot");
  bars.forEach((bar, index) => {
    const slot = el(doc, "div", "writing-stats-slot");
    slot.dataset.tip = `${bar.tip}　${number(bar.value)} 字`;
    const mark = el(doc, "span", "writing-stats-bar");
    mark.style.height = `${(bar.value / top) * 100}%`;
    if (bar.value > 0) mark.dataset.filled = "true";
    slot.append(mark);
    if (index % labelEvery === 0) slot.append(el(doc, "span", "writing-stats-slot-label", bar.label));
    plot.append(slot);
  });
  chart.append(axis, plot);
  return chart;
}

function chartsPanel(doc: Document, stats: WritingStats, today: string, range: StatsRange): HTMLElement[] {
  const start = rangeStart(range, today);
  const series = buckets(stats, range, today);
  const hours = hourTotals(stats, start, start === null ? null : today);
  const typedTitle = range !== "all" ? "日ごとの書いた字数" : series.some((bucket) => bucket.key.length > 4) ? "月ごとの書いた字数" : "年ごとの書いた字数";
  const out: HTMLElement[] = [el(doc, "h3", "writing-stats-subtitle", typedTitle)];
  out.push(series.some((bucket) => bucket.typed > 0)
    ? columns(doc, typedTitle, series.map((bucket) => ({ label: bucket.label, tip: bucket.key.length === 10 ? dayLabel(bucket.key) : bucket.label, value: bucket.typed })), Math.ceil(series.length / 10))
    : el(doc, "p", "writing-stats-note", "この期間の記録はありません。"));
  out.push(el(doc, "h3", "writing-stats-subtitle", "時間帯ごとの字数（貼り付けを除く）"));
  out.push(busiestHour(hours) !== null
    ? columns(doc, "時間帯ごとの字数", hours.map((value, hour) => ({ label: `${hour}時`, tip: `${hour} 時台`, value })), 3)
    : el(doc, "p", "writing-stats-note", "この期間の時間帯の記録はありません。時間帯は、この版から数えています。"));
  return out;
}

function tablePanel(doc: Document, stats: WritingStats, today: string): HTMLElement[] {
  const table = el(doc, "table", "writing-stats-table");
  const head = el(doc, "tr");
  for (const label of ["", "書いた字数", "消した字数", "作った Markdown", "書き出し", "貼り付け", "手で書いた分"]) {
    const cell = el(doc, "th", undefined, label);
    if (label !== "") cell.scope = "col";
    head.append(cell);
  }
  table.append(head);
  const append = (label: string, summary: Summary): void => {
    const row = el(doc, "tr");
    row.dataset.period = label;
    const name = el(doc, "th", undefined, label);
    name.scope = "row";
    row.append(name);
    for (const value of [summary.typed, summary.deleted, summary.created, summary.exported, summary.pasted, byHand(summary)]) row.append(el(doc, "td", undefined, number(value)));
    table.append(row);
  };
  append("今日", summarize(stats, today, today));
  append("7 日間", summarize(stats, addDays(today, -6), today));
  append("30 日間", summarize(stats, addDays(today, -29), today));
  append("記録を始めてから", summarize(stats, null, null));
  // The latest days as text, for everything the calendar and the bars show by picture.
  for (const day of Object.keys(stats.days).sort().reverse().slice(0, 31)) append(dayLabel(day), summarize(stats, day, day));
  const scroll = el(doc, "div", "writing-stats-table-scroll");
  scroll.append(table);
  return [scroll, el(doc, "p", "writing-stats-note", "下の行は、記録のある新しい日から 31 日分です。貼り付けた字数と時間帯は、この版から分けて数えています。それより前の貼り付けは「手で書いた字数」に入っています。")];
}

function titlesPanel(doc: Document, states: readonly AchievementState[], prefs: WritingStatsPrefs, revealed: Set<string>, model: StatsDialogModel, redraw: () => void): HTMLElement[] {
  const reached = states.filter((state) => state.reachedOn !== null).sort((left, right) => (left.reachedOn! < right.reachedOn! ? 1 : left.reachedOn! > right.reachedOn! ? -1 : 0));
  const open = states.filter((state) => state.reachedOn === null);
  const summary = el(doc, "div", "writing-stats-title-summary");
  const percent = Math.floor((reached.length / states.length) * 100);
  summary.append(el(doc, "p", undefined, `${states.length} 個のうち ${reached.length} 個を得ました（${percent}%）`), meter(doc, reached.length, states.length, "得た称号"));
  const list = (entries: readonly AchievementState[]): HTMLElement => {
    const element = el(doc, "ul", "writing-stats-titles");
    for (const state of entries) element.append(card(state));
    return element;
  };
  const card = (state: AchievementState): HTMLElement => {
    const { achievement } = state;
    const isReached = state.reachedOn !== null;
    const covered = achievement.hidden === true && !isReached && !revealed.has(achievement.id);
    const item = el(doc, "li", "writing-stats-title-card");
    item.dataset.reached = String(isReached);
    item.dataset.id = achievement.id;
    const text = el(doc, "div", "writing-stats-title-text");
    text.append(
      el(doc, "strong", undefined, covered ? "かくれた称号" : achievement.title),
      el(doc, "span", "writing-stats-title-rule", covered ? "得るまで名前と条件をかくしています。" : achievement.rule)
    );
    if (covered) {
      const show = button(doc, "writing-stats-link", "条件を見る", `reveal-${achievement.id}`, () => { revealed.add(achievement.id); redraw(); });
      text.append(show);
    } else if (isReached) {
      const line = el(doc, "span", "writing-stats-title-meta", `${tierLabel(achievement)}・${dayLabel(state.reachedOn!)}`);
      const shown = prefs.showcase === achievement.id;
      const display = button(doc, "writing-stats-link", shown ? "掲げるのをやめる" : "掲げる", `showcase-${achievement.id}`, () => { model.setShowcase(shown ? null : achievement.id); redraw(); });
      display.setAttribute("aria-label", `${achievement.title}を${shown ? "掲げるのをやめる" : "掲げる"}`);
      line.append(display);
      text.append(line);
    } else {
      const value = Math.min(state.value, achievement.target);
      if (achievement.target > 1) text.append(meter(doc, value, achievement.target, achievement.title));
      text.append(el(doc, "span", "writing-stats-title-meta", `${tierLabel(achievement)}・${number(value)} / ${number(achievement.target)} ${achievement.unit}`));
    }
    item.append(sealElement(doc, covered ? null : achievement, isReached), text);
    return item;
  };
  const out: HTMLElement[] = [summary];
  if (reached.length > 0) out.push(el(doc, "h3", "writing-stats-subtitle", "得た称号"), list(reached));
  if (open.length > 0) out.push(el(doc, "h3", "writing-stats-subtitle", "これからの称号"), list(open));
  return out;
}

function meter(doc: Document, value: number, target: number, label: string): HTMLElement {
  const track = el(doc, "div", "writing-stats-meter");
  track.setAttribute("role", "progressbar");
  track.setAttribute("aria-label", label);
  track.setAttribute("aria-valuemin", "0");
  track.setAttribute("aria-valuemax", String(target));
  track.setAttribute("aria-valuenow", String(value));
  const fill = el(doc, "span");
  fill.style.width = `${(value / target) * 100}%`;
  track.append(fill);
  return track;
}

/** One small label that follows the pointer over anything with data-tip. */
function attachTips(doc: Document, dialog: HTMLElement): void {
  const tip = el(doc, "div", "writing-stats-tip");
  tip.hidden = true;
  tip.setAttribute("aria-hidden", "true");
  dialog.append(tip);
  dialog.addEventListener("pointerover", (event) => {
    const target = (event.target as Element).closest<HTMLElement>("[data-tip]");
    tip.hidden = target === null;
    if (target === null) return;
    tip.textContent = target.dataset.tip!;
    const box = target.getBoundingClientRect();
    const frame = dialog.getBoundingClientRect();
    const half = tip.offsetWidth / 2;
    const center = Math.min(Math.max(box.left + box.width / 2, frame.left + half + 8), frame.right - half - 8);
    const above = box.top - tip.offsetHeight - 6;
    tip.style.left = `${center - half}px`;
    tip.style.top = `${above < frame.top ? box.bottom + 6 : above}px`;
  });
  dialog.addEventListener("pointerleave", () => { tip.hidden = true; });
}

export function openWritingStatsDialog(doc: Document, model: StatsDialogModel, initialTab: StatsTab = "overview"): Promise<void> {
  const dialog = el(doc, "dialog", "writing-stats-dialog");
  dialog.setAttribute("aria-labelledby", "writing-stats-title");
  const content = el(doc, "div", "writing-stats-content");
  dialog.append(content);
  attachTips(doc, dialog);
  let tab = initialTab;
  let range: StatsRange = "30";
  const revealed = new Set<string>();

  const run = (commandId: string): void => { void model.run(commandId).then(redraw); };
  const select = (next: StatsTab): void => { tab = next; redraw(); };

  function header(states: readonly AchievementState[], prefs: WritingStatsPrefs): HTMLElement {
    const head = el(doc, "div", "writing-stats-head");
    const title = el(doc, "h2", "writing-stats-title", "執筆の記録");
    title.id = "writing-stats-title";
    head.append(title);
    const displayed = prefs.titles ? displayedTitle(states, prefs.showcase) : null;
    if (displayed !== null) {
      const shown = el(doc, "span", "writing-stats-showcase");
      shown.append(sealElement(doc, displayed, true), el(doc, "span", undefined, displayed.title));
      head.append(shown);
    }
    const close = button(doc, "writing-stats-button writing-stats-close", "閉じる", "close", () => dialog.close());
    head.append(close);
    return head;
  }

  function tabBar(titles: boolean): HTMLElement {
    const bar = el(doc, "div", "writing-stats-tabs");
    bar.setAttribute("role", "tablist");
    bar.setAttribute("aria-label", "執筆の記録の見方");
    const shown = TABS.filter((entry) => titles || entry.id !== "titles");
    for (const entry of shown) {
      const item = button(doc, "writing-stats-tab", entry.label, `tab-${entry.id}`, () => select(entry.id));
      item.id = `writing-stats-tab-${entry.id}`;
      item.setAttribute("role", "tab");
      item.setAttribute("aria-selected", String(entry.id === tab));
      item.setAttribute("aria-controls", "writing-stats-panel");
      item.tabIndex = entry.id === tab ? 0 : -1;
      bar.append(item);
    }
    bar.addEventListener("keydown", (event) => {
      const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
      if (step === 0) return;
      event.preventDefault();
      const index = shown.findIndex((entry) => entry.id === tab);
      select(shown[(index + step + shown.length) % shown.length]!.id);
      content.querySelector<HTMLElement>(`[data-key="tab-${tab}"]`)?.focus();
    });
    return bar;
  }

  function rangeBar(): HTMLElement {
    const bar = el(doc, "div", "writing-stats-ranges");
    bar.setAttribute("role", "group");
    bar.setAttribute("aria-label", "期間");
    for (const entry of RANGES) {
      const item = button(doc, "writing-stats-range", entry.label, `range-${entry.id}`, () => { range = entry.id; redraw(); });
      item.setAttribute("aria-pressed", String(entry.id === range));
      bar.append(item);
    }
    return bar;
  }

  function footer(prefs: WritingStatsPrefs): HTMLElement {
    const foot = el(doc, "div", "writing-stats-foot");
    const action = (label: string, commandId: string): void => { foot.append(button(doc, "writing-stats-button", label, commandId, () => run(commandId))); };
    action(prefs.enabled ? "記録を止める" : "記録を始める", "maginalia.writingStats.toggle");
    action(prefs.titles ? "称号を使わない" : "称号を使う", "maginalia.writingStats.toggleTitles");
    if (prefs.titles) action(prefs.notices ? "称号の知らせを止める" : "称号の知らせを出す", "maginalia.writingStats.toggleNotices");
    action("記録を消す…", "maginalia.writingStats.clear");
    return foot;
  }

  function redraw(): void {
    const stats = model.stats();
    const prefs = model.prefs();
    const today = model.today();
    if (!prefs.titles && tab === "titles") tab = "overview";
    const states = prefs.titles ? evaluateAchievements(stats) : [];
    const focused = (doc.activeElement as HTMLElement | null)?.dataset?.key;
    const scroll = content.querySelector(".writing-stats-panel")?.scrollTop ?? 0;
    const sameTab = content.dataset.tab === tab;
    const panel = el(doc, "div", "writing-stats-panel");
    panel.id = "writing-stats-panel";
    panel.tabIndex = 0;
    panel.setAttribute("role", "tabpanel");
    panel.setAttribute("aria-labelledby", `writing-stats-tab-${tab}`);
    if (tab === "overview" || tab === "charts") panel.append(rangeBar());
    panel.append(...(tab === "overview" ? overviewPanel(doc, stats, today, range)
      : tab === "charts" ? chartsPanel(doc, stats, today, range)
        : tab === "table" ? tablePanel(doc, stats, today)
          : titlesPanel(doc, states, prefs, revealed, model, redraw)));
    if (tab !== "titles") {
      panel.append(el(doc, "p", "writing-stats-note", `${stats.since === null ? "まだ記録はありません。" : `${dayLabel(stats.since)}から記録しています（それより前の分は数えていません）。`}${prefs.enabled ? "" : "いまは記録を止めています。"}書いた字数は入力した量で、原稿に残っている字数とは違います。記録はこの PC の中だけにあります。`));
    }
    content.dataset.tab = tab;
    content.replaceChildren(header(states, prefs), tabBar(prefs.titles), panel, footer(prefs));
    if (sameTab) panel.scrollTop = scroll;
    if (focused !== undefined) (content.querySelector<HTMLElement>(`[data-key="${focused}"]`) ?? panel).focus({ preventScroll: true });
  }

  redraw();
  return new Promise((resolve) => {
    dialog.addEventListener("close", () => { dialog.remove(); resolve(); }, { once: true });
    doc.body.append(dialog);
    dialog.showModal();
    content.querySelector<HTMLElement>(`[data-key="tab-${tab}"]`)?.focus();
  });
}

export function confirmClear(doc: Document): Promise<boolean> {
  const dialog = el(doc, "dialog", "writing-stats-dialog writing-stats-confirm");
  const title = el(doc, "h2", "writing-stats-title", "執筆の記録を消しますか？");
  title.id = "writing-stats-confirm-title";
  dialog.setAttribute("aria-labelledby", title.id);
  const text = el(doc, "p", "writing-stats-note", "これまでの数字（書いた字数・消した字数・貼り付け・時間帯・作った Markdown・書き出し）を消します。得た称号も、もう一度はじめからになります。原稿は変わりません。元に戻せません。");
  const yes = el(doc, "button", "writing-stats-button writing-stats-clear-yes", "消す");
  yes.type = "button";
  const no = el(doc, "button", "writing-stats-button writing-stats-close", "やめる");
  no.type = "button";
  let answer = false;
  yes.addEventListener("click", () => { answer = true; dialog.close(); });
  no.addEventListener("click", () => dialog.close());
  const actions = el(doc, "div", "writing-stats-foot");
  actions.append(yes, no);
  dialog.append(title, text, actions);
  return new Promise((resolve) => {
    dialog.addEventListener("close", () => { dialog.remove(); resolve(answer); }, { once: true });
    doc.body.append(dialog);
    dialog.showModal();
    no.focus();
  });
}
