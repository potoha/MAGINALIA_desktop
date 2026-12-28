/**
 * 「この文書の前の状態」 dialog (#64): times on the left, the text at that time on the right. It never writes; it
 * returns the state to go back to, or null when closed.
 */
import type { DocumentHistoryEntry, DocumentHistoryReadResult } from "../shared/ipc-contract";
import { comparedLines, historyDays } from "../shared/view";
import "./document-history.css";

export interface HistoryDialogInput {
  readonly displayName: string;
  readonly currentText: string;
  readonly entries: readonly DocumentHistoryEntry[];
  readonly failing: boolean;
  readonly read: (entryId: string) => Promise<DocumentHistoryReadResult>;
}

export interface HistoryChoice { readonly text: string; readonly label: string }

export function openHistoryDialog(doc: Document, input: HistoryDialogInput): Promise<HistoryChoice | null> {
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text = ""): HTMLElementTagNameMap[K] => {
    const element = doc.createElement(tag);
    element.className = className;
    element.textContent = text;
    return element;
  };
  const dialog = el("dialog", "document-history-dialog");
  dialog.setAttribute("aria-labelledby", "document-history-title");
  const title = el("h2", "document-history-title", `「${input.displayName}」の前の状態`);
  title.id = "document-history-title";
  const help = el("p", "document-history-help", "書いている間、約 3 分ごとと、大きく消す前に、この PC の中だけに自動で残しています。1 日より前は 1 時間ごと、30 日より前は 1 日ごとにまとめます。全体で 200 MB を超えると、古いものから消えます。");
  dialog.append(title, help);
  if (input.failing) {
    const warning = el("p", "document-history-error", "直近の状態を残せませんでした。ディスクの空きを確かめてください。原稿の保存は続いています。");
    warning.setAttribute("role", "alert");
    dialog.append(warning);
  }

  const list = el("nav", "document-history-list");
  list.setAttribute("aria-label", "残っている時刻");
  const side = el("div", "document-history-side");
  const summary = el("p", "document-history-summary");
  summary.setAttribute("role", "status");
  const preview = el("div", "document-history-preview");
  preview.tabIndex = 0;
  preview.setAttribute("role", "region");
  preview.setAttribute("aria-label", "選んだ時刻の本文");
  side.append(summary, preview);
  const body = el("div", "document-history-body");
  body.append(list, side);

  const actions = el("div", "document-history-actions");
  const close = el("button", "document-history-button", "閉じる");
  close.type = "button";
  const restore = el("button", "document-history-button document-history-restore", "この状態に戻す");
  restore.type = "button";
  restore.disabled = true;
  actions.append(close, restore);

  const buttons: HTMLButtonElement[] = [];
  let choice: HistoryChoice | null = null;
  let asked = 0;

  async function select(button: HTMLButtonElement, entryId: string, label: string): Promise<void> {
    const request = asked += 1;
    choice = null;
    restore.disabled = true;
    for (const other of buttons) other.setAttribute("aria-pressed", String(other === button));
    summary.textContent = "読み込んでいます…";
    const result = await input.read(entryId).catch((): DocumentHistoryReadResult => ({ kind: "error", message: "この状態は読み込めませんでした。" }));
    if (request !== asked) return;
    if (result.kind !== "read") {
      preview.replaceChildren();
      summary.textContent = result.message;
      return;
    }
    const lines = comparedLines(result.text, input.currentText);
    preview.replaceChildren(...lines.map((line) => el(line.missing ? "mark" : "div", "document-history-line", line.text)));
    preview.scrollTop = 0;
    preview.querySelector("mark")?.scrollIntoView({ block: "center" });
    const same = result.text === input.currentText;
    summary.textContent = same ? "今の文書と同じです。" : lines.some((line) => line.missing)
      ? "色の付いた行は、今の文書に無い行です。必要な所だけ選んでコピーもできます。"
      : "今の文書に無い行はありません（このあとで書き足しています）。";
    if (same) return;
    choice = { text: result.text, label };
    restore.disabled = false;
  }

  for (const day of historyDays(input.entries)) {
    const section = el("section", "document-history-day");
    section.append(el("h3", "document-history-day-title", day.title));
    for (const row of day.rows) {
      const button = el("button", "document-history-entry");
      button.type = "button";
      button.setAttribute("aria-pressed", "false");
      button.append(el("span", "document-history-time", row.time), el("span", "document-history-detail", row.detail));
      button.addEventListener("click", () => { void select(button, row.id, `${day.title} ${row.time}`); });
      buttons.push(button);
      section.append(button);
    }
    list.append(section);
  }
  dialog.append(input.entries.length === 0
    ? el("p", "document-history-empty", "まだ残っている状態はありません。この文書を書きかえると、書きかえる前の状態から残ります。")
    : body, actions);
  restore.hidden = input.entries.length === 0;
  doc.body.append(dialog);

  return new Promise((resolve) => {
    const finish = (value: HistoryChoice | null): void => {
      asked += 1;
      dialog.close();
      dialog.remove();
      resolve(value);
    };
    close.addEventListener("click", () => finish(null));
    restore.addEventListener("click", () => finish(choice));
    dialog.addEventListener("cancel", (event) => { event.preventDefault(); finish(null); });
    dialog.showModal();
    if (buttons[0] === undefined) close.focus();
    else {
      buttons[0].focus();
      buttons[0].click();
    }
  });
}
