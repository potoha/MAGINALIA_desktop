/**
 * 「Notion から引用を取り込む」dialog. Three steps in one window, each reachable with the mouse alone:
 *   1. 合鍵 (only when none is stored): how to make one in Notion, a password field, 登録.
 *   2. データベース: the databases shared with the key; コトバコ-like ones first.
 *   3. 列の対応 + 見本: one drop-down per field (guessed), a preview of the first rows, 取り込む.
 * Minimal on purpose (the UI is renewed with the 0.3.0 redesign); theme tokens only. The dialog never sees the
 * stored secret.
 */
import {
  NOTION_TARGET_FIELDS,
  type NotionColumnChoice,
  type NotionColumnMapping,
  type NotionImportReport,
  type NotionPreview,
  type NotionSourceSummary,
  type NotionTargetField
} from "../shared/ipc-contract";
import type { NotionPreloadApi } from "../shared/preload-api";

const FIELD_LABELS: Readonly<Record<NotionTargetField, string>> = Object.freeze({
  quote: "引用（必須）",
  title: "本の題",
  authors: "著者",
  url: "出典の URL",
  memo: "メモ",
  location: "位置・ページ"
});

export const NOTION_INTEGRATIONS_URL = "https://www.notion.so/profile/integrations";

function el<K extends keyof HTMLElementTagNameMap>(doc: Document, tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const element = doc.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function button(doc: Document, label: string, primary = false): HTMLButtonElement {
  const element = el(doc, "button", `notion-link-button${primary ? " notion-link-button-primary" : ""}`, label);
  element.type = "button";
  return element;
}

export function reportMessage(report: NotionImportReport): string {
  const parts = [`${report.added} 件を Shelf に取り込みました。`];
  if (report.alreadyImported > 0) parts.push(`${report.alreadyImported} 件は取り込み済みなので飛ばしました。`);
  if (report.changedSinceImport > 0) parts.push(`${report.changedSinceImport} 件は取り込んだ後に Notion で書き換えられています（Shelf の方は変えていません）。`);
  if (report.skippedEmpty > 0) parts.push(`${report.skippedEmpty} 件は引用が空なので飛ばしました。`);
  if (report.failed > 0) parts.push(`${report.failed} 件は書き込めませんでした。もう一度実行すると、その分だけやり直します。`);
  if (report.incomplete) parts.push("件数が多いため途中で止めました。もう一度実行すると続きから取り込みます。");
  return parts.join("");
}

function choiceValue(choice: NotionColumnChoice): string {
  return choice.kind === "property" ? `p:${choice.name}` : choice.kind;
}

function choiceFrom(value: string): NotionColumnChoice {
  if (value.startsWith("p:")) return { kind: "property", name: value.slice(2) };
  if (value === "page-body") return { kind: "page-body" };
  return { kind: "none" };
}

export interface NotionDialogDeps {
  readonly document: Document;
  readonly api: NotionPreloadApi;
  /** Called after rows were added, to refresh the Shelf list. */
  readonly onImported?: () => void;
  /** Start at the key step even if a key is stored (「Notion の合鍵を設定…」). */
  readonly keyOnly?: boolean;
}

/** Opens the dialog; resolves when it closes. */
export async function openNotionDialog(deps: NotionDialogDeps): Promise<void> {
  const doc = deps.document;
  const dialog = el(doc, "dialog", "notion-link-dialog");
  dialog.setAttribute("aria-labelledby", "notion-link-title");
  const heading = el(doc, "h2", "notion-link-title", deps.keyOnly ? "Notion の合鍵を設定" : "Notion から引用を取り込む");
  heading.id = "notion-link-title";
  const body = el(doc, "div", "notion-link-body");
  const message = el(doc, "p", "notion-link-message");
  message.setAttribute("role", "status");
  message.setAttribute("aria-live", "polite");
  const actions = el(doc, "div", "notion-link-actions");
  const close = button(doc, "閉じる");
  actions.append(close);
  dialog.append(heading, body, message, actions);
  doc.body.append(dialog);

  const say = (text: string, state: "info" | "error" | "ok" = "info"): void => {
    message.textContent = text;
    message.dataset.state = state;
  };
  const busy = (on: boolean): void => {
    dialog.toggleAttribute("aria-busy", on);
    for (const control of Array.from(dialog.querySelectorAll<HTMLButtonElement | HTMLSelectElement | HTMLInputElement>("button, select, input"))) {
      if (control !== close) control.disabled = on;
    }
  };

  const showKeyStep = (): void => {
    body.replaceChildren();
    const help = el(doc, "ol", "notion-link-steps");
    for (const step of [
      `Notion のインテグレーション画面（${NOTION_INTEGRATIONS_URL}）を開き、「新しいインテグレーション」を作ります。種類は「内部」、名前は「MAGINALIA」などで構いません。`,
      "作ったインテグレーションの「シークレット」をコピーして、下の欄に貼り付けます。",
      "取り込みたいデータベース（コトバコが作ったものなど）のページを Notion で開き、右上の「…」→「接続」から、いま作ったインテグレーションを選びます。"
    ]) help.append(el(doc, "li", undefined, step));
    const label = el(doc, "label", "notion-link-label", "合鍵（シークレット）");
    const input = el(doc, "input", "notion-link-input");
    input.type = "password";
    input.id = "notion-link-token";
    input.autocomplete = "off";
    input.spellcheck = false;
    input.placeholder = "ntn_ で始まる文字列";
    label.htmlFor = input.id;
    const note = el(doc, "p", "notion-link-help", "合鍵はこのパソコンの暗号化機能でしまいます。画面やログには出しません。読むだけで、Notion 側を書き換えることはありません。");
    const save = button(doc, "登録する", true);
    save.addEventListener("click", () => { void (async () => {
      const token = input.value.trim();
      if (token === "") { say("合鍵を貼り付けてください。", "error"); return; }
      busy(true);
      say("Notion に確かめています…");
      const result = await deps.api.setToken(token).catch(() => null);
      input.value = "";
      busy(false);
      if (result === null) { say("登録できませんでした。", "error"); return; }
      if (result.kind === "error") { say(result.message, "error"); return; }
      say(result.workspaceName === undefined ? "合鍵を登録しました。" : `合鍵を登録しました（${result.workspaceName}）。`, "ok");
      if (!deps.keyOnly) await showSourceStep();
    })(); });
    input.addEventListener("keydown", (event) => { if (event.key === "Enter" && !event.isComposing) save.click(); });
    body.append(help, label, input, note, save);
    input.focus();
  };

  const showSourceStep = async (): Promise<void> => {
    body.replaceChildren(el(doc, "p", "notion-link-help", "データベースを探しています…"));
    busy(true);
    const result = await deps.api.listSources().catch(() => null);
    busy(false);
    body.replaceChildren();
    if (result === null || result.kind === "error") {
      say(result?.message ?? "Notion から読み込めませんでした。", "error");
      if (result?.code === "no-token" || result?.code === "token-invalid") showKeyStep();
      return;
    }
    if (result.sources.length === 0) {
      body.append(el(doc, "p", "notion-link-help", "合鍵に共有されたデータベースがありません。Notion でデータベースのページを開き、右上の「…」→「接続」から MAGINALIA 用のインテグレーションを追加してから、「もう一度探す」を押してください。"));
      const retry = button(doc, "もう一度探す", true);
      retry.addEventListener("click", () => { void showSourceStep(); });
      body.append(retry);
      return;
    }
    body.append(el(doc, "p", "notion-link-help", "取り込むデータベースを選んでください。"));
    const list = el(doc, "ul", "notion-link-sources");
    for (const source of result.sources) {
      const item = el(doc, "li");
      const choose = button(doc, source.title);
      choose.classList.add("notion-link-source");
      if (source.looksLikeKotobako) choose.append(el(doc, "span", "notion-link-badge", "コトバコらしい"));
      choose.addEventListener("click", () => { void showMappingStep(source); });
      item.append(choose);
      list.append(item);
    }
    body.append(list);
    say("");
    list.querySelector<HTMLButtonElement>("button")?.focus();
  };

  const showMappingStep = async (source: NotionSourceSummary, mapping?: NotionColumnMapping): Promise<void> => {
    busy(true);
    say("見本を読み込んでいます…");
    const result = await deps.api.preview(source.id, mapping).catch(() => null);
    busy(false);
    if (result === null || result.kind === "error") { say(result?.message ?? "Notion から読み込めませんでした。", "error"); return; }
    say("");
    renderMapping(source, result.preview);
  };

  const renderMapping = (source: NotionSourceSummary, preview: NotionPreview): void => {
    body.replaceChildren();
    body.append(el(doc, "p", "notion-link-help", `「${preview.sourceTitle}」の列と、MAGINALIA の項目の対応です。違っていれば選び直してください。下の見本がすぐに変わります。`));
    const grid = el(doc, "div", "notion-link-grid");
    const current: Record<NotionTargetField, NotionColumnChoice> = { ...preview.mapping };
    for (const field of NOTION_TARGET_FIELDS) {
      const label = el(doc, "label", "notion-link-label", FIELD_LABELS[field]);
      const select = el(doc, "select", "notion-link-select");
      select.id = `notion-link-field-${field}`;
      label.htmlFor = select.id;
      if (field !== "quote") select.append(new Option("（使わない）", "none"));
      for (const property of preview.properties) select.append(new Option(property.name, `p:${property.name}`));
      if (field === "quote") select.append(new Option("ページの本文", "page-body"));
      select.value = choiceValue(current[field]);
      select.addEventListener("change", () => {
        current[field] = choiceFrom(select.value);
        void showMappingStep(source, { ...current });
      });
      grid.append(label, select);
    }
    const table = el(doc, "table", "notion-link-preview");
    const head = el(doc, "tr");
    for (const name of ["引用", "本の題", "著者", "メモ", ""]) head.append(el(doc, "th", undefined, name));
    table.append(head);
    for (const row of preview.rows) {
      const tr = el(doc, "tr");
      const memo = [row.memo, row.location === undefined ? undefined : `位置: ${row.location}`].filter(Boolean).join(" / ");
      tr.append(
        el(doc, "td", "notion-link-quote", row.quote),
        el(doc, "td", undefined, row.title ?? ""),
        el(doc, "td", undefined, (row.authors ?? []).join("、")),
        el(doc, "td", undefined, memo),
        el(doc, "td", undefined, row.alreadyImported ? "取り込み済み" : "")
      );
      table.append(tr);
    }
    if (preview.rows.length === 0) {
      const tr = el(doc, "tr");
      const td = el(doc, "td", undefined, "引用の入った行が見つかりません。「引用」の列を選び直してください。");
      td.colSpan = 5;
      tr.append(td);
      table.append(tr);
    }
    const back = button(doc, "データベースを選び直す");
    back.addEventListener("click", () => { void showSourceStep(); });
    const run = button(doc, "取り込む", true);
    run.addEventListener("click", () => { void (async () => {
      busy(true);
      say("取り込んでいます…（件数が多いと少し時間がかかります）");
      const result = await deps.api.importRows(source.id, { ...current }).catch(() => null);
      busy(false);
      if (result === null) { say("取り込めませんでした。", "error"); return; }
      if (result.kind === "error") { say(result.message, "error"); return; }
      say(reportMessage(result.report), result.report.failed > 0 ? "error" : "ok");
      if (result.report.added > 0) { try { deps.onImported?.(); } catch { /* refresh only */ } }
    })(); });
    const buttons = el(doc, "div", "notion-link-row");
    buttons.append(back, run);
    body.append(grid, el(doc, "p", "notion-link-label", "見本（最初の数件）"), table, buttons);
    run.focus();
  };

  const closed = new Promise<void>((resolve) => {
    dialog.addEventListener("close", () => { dialog.remove(); resolve(); });
  });
  close.addEventListener("click", () => dialog.close());
  dialog.showModal();

  if (deps.keyOnly) {
    showKeyStep();
  } else {
    const status = await deps.api.status().catch(() => null);
    if (status !== null && status.kind === "status" && !status.secureStorage) {
      say("このパソコンでは合鍵を安全にしまえないため、Notion 連携は使えません。", "error");
    } else if (status !== null && status.kind === "status" && status.hasToken) {
      await showSourceStep();
    } else {
      showKeyStep();
    }
  }
  return closed;
}
