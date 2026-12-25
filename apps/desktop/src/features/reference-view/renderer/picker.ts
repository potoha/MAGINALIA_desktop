/** The question of 「別の Project の文書を見る…」: a Project, then one of its documents (MPV-01). It only asks. */
import type { ReferenceDocument, ReferenceDocumentsResult, ReferenceProject } from "../shared/ipc-contract";
import { documentsMatching, failureWords } from "../shared/words";

export interface ReferenceChoice { readonly project: ReferenceProject; readonly document: ReferenceDocument }

export function openReferencePicker(doc: Document, request: {
  readonly projects: readonly ReferenceProject[];
  /** The Project to start with. */
  readonly initial?: string;
  readonly documents: (projectIdentityId: string) => Promise<ReferenceDocumentsResult>;
}): Promise<ReferenceChoice | null> {
  const make = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] => {
    const element = doc.createElement(tag);
    element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  };
  const returnFocusTo = doc.activeElement as HTMLElement | null;
  const dialog = make("dialog", "reference-picker");
  dialog.setAttribute("aria-labelledby", "reference-picker-title");
  const heading = make("h2", "reference-picker-title", "別の Project の文書を見る");
  heading.id = "reference-picker-title";
  const note = make("p", "reference-picker-note", "選んだ文書を原稿の横に、見るだけで開きます。今の原稿はそのままです。");
  const projectRow = make("label", "reference-picker-field", "Project");
  const projects = make("select", "reference-picker-project");
  for (const project of request.projects) {
    const option = make("option", "", project.available ? project.title : `${project.title}（この PC では見つかりません）`);
    option.value = project.projectIdentityId;
    option.disabled = !project.available;
    projects.append(option);
  }
  projectRow.append(projects);
  const filterRow = make("label", "reference-picker-field", "文書の名前でしぼる");
  const filter = make("input", "reference-picker-filter");
  filter.type = "search";
  filter.autocomplete = "off";
  filterRow.append(filter);
  const message = make("p", "reference-picker-message");
  message.setAttribute("role", "status");
  const list = make("ul", "reference-picker-list");
  list.setAttribute("aria-label", "文書");
  const cancel = make("button", "reference-picker-cancel", "やめる");
  cancel.type = "button";
  dialog.append(heading, note, projectRow, filterRow, message, list, cancel);

  return new Promise((resolve) => {
    let documents: readonly ReferenceDocument[] = [];
    let serial = 0;
    let settled = false;
    const finish = (choice: ReferenceChoice | null): void => {
      if (settled) return;
      settled = true;
      if (dialog.open) dialog.close();
      dialog.remove();
      if (choice === null && returnFocusTo?.isConnected === true) returnFocusTo.focus();
      resolve(choice);
    };
    const rows = (): HTMLButtonElement[] => [...list.querySelectorAll("button")];
    const draw = (): void => {
      const project = request.projects.find((entry) => entry.projectIdentityId === projects.value);
      const shown = documentsMatching(documents, filter.value);
      message.textContent = shown.length > 0 ? `${shown.length} 件` : documents.length === 0 ? "この Project に文書はありません。" : "その名前の文書はありません。";
      list.replaceChildren(...shown.map((document) => {
        const item = make("li", "");
        const row = make("button", "reference-picker-document", document.displayName);
        row.type = "button";
        row.addEventListener("click", () => { if (project !== undefined) finish({ project, document }); });
        item.append(row);
        return item;
      }));
    };
    const load = async (): Promise<void> => {
      const mine = (serial += 1);
      documents = [];
      list.replaceChildren();
      message.textContent = "読み込んでいます…";
      const result = await request.documents(projects.value).catch(() => ({ kind: "error", code: "project-unavailable" }) as const);
      if (mine !== serial || settled) return;
      if (result.kind === "error") { message.textContent = failureWords(result.code); return; }
      documents = result.documents;
      draw();
    };
    projects.addEventListener("change", () => { filter.value = ""; void load(); });
    filter.addEventListener("input", () => { if (documents.length > 0) draw(); });
    dialog.addEventListener("keydown", (event) => {
      if (event.isComposing) return;
      if (event.key === "Enter" && event.target === filter) { event.preventDefault(); if (rows().length === 1) rows()[0]!.click(); return; }
      if ((event.key !== "ArrowDown" && event.key !== "ArrowUp") || event.target === projects) return;
      const all = rows();
      if (all.length === 0) return;
      event.preventDefault();
      const next = all.indexOf(event.target as HTMLButtonElement) + (event.key === "ArrowDown" ? 1 : -1);
      if (next < 0) filter.focus();
      else all[Math.min(next, all.length - 1)]!.focus();
    });
    cancel.addEventListener("click", () => finish(null));
    dialog.addEventListener("close", () => finish(null));
    doc.body.append(dialog);
    const start = request.projects.find((entry) => entry.available && entry.projectIdentityId === request.initial) ?? request.projects.find((entry) => entry.available);
    if (start !== undefined) projects.value = start.projectIdentityId;
    dialog.showModal();
    filter.focus();
    void load();
  });
}
