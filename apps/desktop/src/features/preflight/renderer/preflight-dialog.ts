/**
 * 「書き出し前のチェック」dialog (0.2.9, #123). Minimal on purpose (the UI is refreshed once every feature
 * exists): a summary, then one button per issue. Choosing an issue closes the dialog and moves the cursor.
 */
import { summarisePreflight, type PreflightIssue } from "../shared/preflight";

function el<K extends keyof HTMLElementTagNameMap>(doc: Document, tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const element = doc.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

/** Resolves with the chosen issue, or null when closed. */
export function openPreflightDialog(doc: Document, issues: readonly PreflightIssue[]): Promise<PreflightIssue | null> {
  const dialog = el(doc, "dialog", "preflight-dialog");
  dialog.setAttribute("aria-labelledby", "preflight-title");
  const title = el(doc, "h2", "preflight-title", "書き出し前のチェック");
  title.id = "preflight-title";
  const summary = el(doc, "p", "preflight-summary", summarisePreflight(issues));
  summary.setAttribute("role", "status");
  const list = el(doc, "ul", "preflight-list");
  list.setAttribute("aria-label", "見つかった項目");
  const close = el(doc, "button", "preflight-button preflight-close", "閉じる");
  close.type = "button";
  const actions = el(doc, "div", "preflight-actions");
  actions.append(close);
  dialog.append(title, summary, list, actions);
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value: PreflightIssue | null): void => {
      if (settled) return;
      settled = true;
      if (dialog.open) dialog.close();
      dialog.remove();
      resolve(value);
    };
    for (const issue of issues) {
      const item = el(doc, "li", `preflight-item preflight-${issue.severity}`);
      const button = el(doc, "button", "preflight-button preflight-issue");
      button.type = "button";
      button.dataset.kind = issue.kind;
      button.dataset.severity = issue.severity;
      const badge = el(doc, "span", "preflight-badge", issue.severity === "error" ? "止まる" : "確認");
      const where = el(doc, "span", "preflight-line", issue.line > 0 ? `${issue.line} 行` : "全体");
      const message = el(doc, "span", "preflight-message", issue.message);
      button.append(badge, where, message);
      button.disabled = issue.range === null;
      button.addEventListener("click", () => finish(issue));
      item.append(button);
      list.append(item);
    }
    close.addEventListener("click", () => finish(null));
    dialog.addEventListener("cancel", (event) => { event.preventDefault(); finish(null); });
    dialog.addEventListener("close", () => finish(null));
    doc.body.append(dialog);
    dialog.showModal();
    (list.querySelector<HTMLButtonElement>("button:not([disabled])") ?? close).focus();
  });
}
