/**
 * "資料" dialog (0.2.4, #48, KNW-08): import, list and search the documents imported into the open Project.
 * A feature-owned <dialog>; Escape closes it. Everything it shows comes from main (no paths).
 */
import type { KnowledgeDocumentSummary, KnowledgeImportOutcome, KnowledgeSearchHit } from "../shared/ipc-contract";
import type { KnowledgePreloadApi } from "../shared/preload-api";
import { UNKNOWN, type NormalizedDocument } from "../shared/normalized-document";

const FORMAT_LABELS: Readonly<Record<string, string>> = { markdown: "Markdown", docx: "DOCX", pdf: "PDF", image: "画像" };
const KIND_LABELS: Readonly<Record<string, string>> = { heading: "見出し", paragraph: "本文", "list-item": "箇条書き", quote: "引用", code: "コード", table: "表", figure: "図" };

/** One-line import report. Exported for tests. */
export function describeImportOutcomes(outcomes: readonly KnowledgeImportOutcome[]): string {
  const imported = outcomes.filter((outcome) => outcome.kind === "imported");
  const again = outcomes.filter((outcome) => outcome.kind === "already-imported");
  const failed = outcomes.filter((outcome): outcome is Extract<KnowledgeImportOutcome, { kind: "failed" }> => outcome.kind === "failed");
  const partial = imported.filter((outcome) => outcome.kind === "imported" && outcome.status === "partial");
  const parts: string[] = [];
  if (imported.length > 0) parts.push(`${imported.length} 件を取り込みました${partial.length > 0 ? `（うち ${partial.length} 件は一部だけ）` : ""}`);
  if (again.length > 0) parts.push(`${again.length} 件は取り込み済みでした`);
  if (failed.length > 0) parts.push(`${failed.length} 件は取り込めませんでした（${failed.map((outcome) => `${outcome.fileName}: ${outcome.message}`).join(" / ")}）`);
  return parts.length === 0 ? "取り込むファイルはありませんでした。" : `${parts.join("。")}。`;
}

export function displayTitle(item: { readonly title: string; readonly fileName: string }): string {
  return item.title === UNKNOWN ? item.fileName : item.title;
}

function el<K extends keyof HTMLElementTagNameMap>(doc: Document, tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const element = doc.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

export interface KnowledgeDialogDeps {
  readonly document: Document;
  readonly api: KnowledgePreloadApi | undefined;
  readonly getProjectId: () => string | null;
  readonly reportStatus: (notice: { level: "info" | "warning" | "error"; message: string }) => void;
}

export interface KnowledgeDialog {
  open(options?: { readonly focusSearch?: boolean }): Promise<void>;
  importFiles(): Promise<void>;
  close(): void;
  readonly element: HTMLDialogElement;
}

export function createKnowledgeDialog(deps: KnowledgeDialogDeps): KnowledgeDialog {
  const doc = deps.document;
  const dialog = el(doc, "dialog", "knowledge-dialog");
  dialog.id = "knowledge-dialog";
  dialog.setAttribute("aria-labelledby", "knowledge-dialog-title");
  const header = el(doc, "div", "knowledge-header");
  const title = el(doc, "h2", "knowledge-title", "取り込んだ資料");
  title.id = "knowledge-dialog-title";
  const importButton = el(doc, "button", "knowledge-button knowledge-import", "資料を取り込む…");
  importButton.type = "button";
  const closeButton = el(doc, "button", "knowledge-button knowledge-close", "閉じる");
  closeButton.type = "button";
  header.append(title, importButton, closeButton);
  const intro = el(doc, "p", "knowledge-intro", "Markdown・DOCX・PDF・画像（PNG・JPEG）を、このプロジェクトに取り込んで検索できます。元のファイルは変更せず、写しと読み取った内容をプロジェクトの .maginalia/knowledge に保存します。スキャンした PDF や画像は、文字認識（OCR）の部品があれば文字にし、無ければ画像のまま保存して後から「資料の文字認識をやり直す」で文字にできます。");
  const status = el(doc, "p", "knowledge-status");
  status.setAttribute("role", "status");
  status.setAttribute("aria-live", "polite");
  const searchLabel = el(doc, "label", "knowledge-search-label", "本文を検索");
  const searchInput = el(doc, "input", "knowledge-search");
  searchInput.type = "search";
  searchInput.id = "knowledge-search";
  searchInput.autocomplete = "off";
  searchLabel.htmlFor = searchInput.id;
  const results = el(doc, "ul", "knowledge-results");
  results.setAttribute("aria-label", "検索結果");
  const listHeading = el(doc, "h3", "knowledge-subheading", "資料の一覧");
  const list = el(doc, "ul", "knowledge-documents");
  list.setAttribute("aria-label", "資料の一覧");
  const detail = el(doc, "section", "knowledge-detail");
  detail.setAttribute("aria-label", "資料の詳細");
  detail.hidden = true;
  dialog.append(header, intro, status, searchLabel, searchInput, results, listHeading, list, detail);
  doc.body.append(dialog);

  let searchTimer: ReturnType<typeof setTimeout> | undefined;
  let searchGeneration = 0;

  const setStatus = (message: string, state: "ok" | "error" = "ok"): void => {
    status.textContent = message;
    status.dataset.state = state;
  };

  function projectOrExplain(): string | null {
    const projectId = deps.getProjectId();
    if (deps.api === undefined) {
      setStatus("この画面は、この版では使えません。", "error");
      return null;
    }
    if (projectId === null) {
      setStatus("プロジェクトが開かれていません。資料はプロジェクトごとに取り込みます。", "error");
      return null;
    }
    return projectId;
  }

  async function refreshList(): Promise<void> {
    const projectId = projectOrExplain();
    list.replaceChildren();
    if (projectId === null || deps.api === undefined) return;
    const result = await deps.api.list(projectId);
    if (result.kind !== "ok") {
      setStatus(result.kind === "error" ? result.message : "プロジェクトが開かれていません。", "error");
      return;
    }
    if (result.documents.length === 0) list.append(el(doc, "li", "knowledge-empty", "まだ資料はありません。「資料を取り込む…」から追加できます。"));
    for (const item of result.documents) list.append(documentRow(item));
    if (result.damaged > 0) setStatus(`${result.damaged} 件の資料の記録が壊れているため、一覧に出していません（ファイルは残しています）。`, "error");
  }

  function documentRow(item: KnowledgeDocumentSummary): HTMLLIElement {
    const row = el(doc, "li", "knowledge-document");
    const button = el(doc, "button", "knowledge-document-button");
    button.type = "button";
    button.append(
      el(doc, "span", "knowledge-document-title", displayTitle(item)),
      el(doc, "span", "knowledge-document-meta", `${FORMAT_LABELS[item.format] ?? item.format}・${item.fileName}${item.pageCount === UNKNOWN ? "" : `・${item.pageCount} ページ`}・${item.status === "complete" ? "すべて取り込み済み" : "一部だけ取り込み"}`)
    );
    button.addEventListener("click", () => void showDetail(item.id));
    row.append(button);
    return row;
  }

  async function showDetail(documentId: string): Promise<void> {
    const projectId = projectOrExplain();
    if (projectId === null || deps.api === undefined) return;
    const result = await deps.api.get(projectId, documentId);
    if (result.kind !== "ok") {
      setStatus(result.kind === "error" ? result.message : "資料が見つかりませんでした。", "error");
      return;
    }
    renderDetail(result.document);
  }

  function renderDetail(document: NormalizedDocument, highlightSegment?: string): void {
    detail.replaceChildren();
    detail.hidden = false;
    detail.append(el(doc, "h3", "knowledge-subheading", displayTitle({ title: document.title, fileName: document.source.fileName })));
    detail.append(el(doc, "p", "knowledge-detail-meta",
      `${FORMAT_LABELS[document.source.format]}・${document.source.fileName}・本文 ${document.segments.length} 区画・表 ${document.tables.length}・図 ${document.figures.length}・${document.status === "complete" ? "すべて取り込み済み" : "一部だけ取り込み"}`));
    if (document.issues.length > 0) {
      const issues = el(doc, "ul", "knowledge-issues");
      issues.setAttribute("aria-label", "取り込めなかったもの");
      for (const issue of document.issues) issues.append(el(doc, "li", undefined, issue.message));
      detail.append(issues);
    }
    const body = el(doc, "ol", "knowledge-segments");
    for (const segment of document.segments.slice(0, 400)) {
      const item = el(doc, "li", `knowledge-segment knowledge-segment-${segment.kind}`);
      item.dataset.segmentId = segment.id;
      const label = `${KIND_LABELS[segment.kind] ?? segment.kind}${segment.locator.page === UNKNOWN ? "" : `・p.${segment.locator.page}`}`;
      item.append(el(doc, "span", "knowledge-segment-label", label), el(doc, "span", "knowledge-segment-text", segment.text));
      if (segment.id === highlightSegment) item.classList.add("knowledge-segment-hit");
      body.append(item);
    }
    if (document.segments.length > 400) body.append(el(doc, "li", "knowledge-more", `ほか ${document.segments.length - 400} 区画`));
    detail.append(body);
    if (highlightSegment !== undefined) detail.querySelector(".knowledge-segment-hit")?.scrollIntoView({ block: "center" });
  }

  async function runSearch(): Promise<void> {
    const generation = ++searchGeneration;
    results.replaceChildren();
    const query = searchInput.value.trim();
    if (query.length === 0) return;
    const projectId = projectOrExplain();
    if (projectId === null || deps.api === undefined) return;
    const result = await deps.api.search(projectId, query);
    if (generation !== searchGeneration) return;
    if (result.kind !== "ok") {
      setStatus(result.kind === "error" ? result.message : "プロジェクトが開かれていません。", "error");
      return;
    }
    setStatus(result.total === 0 ? "見つかりませんでした。" : `${result.total} 件見つかりました${result.total > result.hits.length ? `（先頭の ${result.hits.length} 件を表示）` : ""}。`);
    for (const hit of result.hits) results.append(hitRow(hit, projectId));
  }

  function hitRow(hit: KnowledgeSearchHit, projectId: string): HTMLLIElement {
    const row = el(doc, "li", "knowledge-result");
    const button = el(doc, "button", "knowledge-result-button");
    button.type = "button";
    button.append(
      el(doc, "span", "knowledge-result-title", `${displayTitle(hit)}${hit.page === UNKNOWN ? "" : `（p.${hit.page}）`}`),
      el(doc, "span", "knowledge-result-excerpt", hit.excerpt)
    );
    button.addEventListener("click", () => {
      void deps.api?.get(projectId, hit.documentId).then((result) => {
        if (result.kind === "ok") renderDetail(result.document, hit.segmentId);
      });
    });
    row.append(button);
    return row;
  }

  async function importFiles(): Promise<void> {
    const projectId = projectOrExplain();
    if (projectId === null || deps.api === undefined) {
      deps.reportStatus({ level: "error", message: status.textContent ?? "資料を取り込めません。" });
      return;
    }
    importButton.disabled = true;
    setStatus("取り込んでいます…");
    try {
      const result = await deps.api.importFiles(projectId);
      if (result.kind === "cancelled") {
        setStatus("");
        return;
      }
      if (result.kind !== "done") {
        const message = result.kind === "error" ? result.message : "プロジェクトが開かれていません。";
        setStatus(message, "error");
        deps.reportStatus({ level: "error", message });
        return;
      }
      const message = describeImportOutcomes(result.outcomes);
      const failed = result.outcomes.some((outcome) => outcome.kind === "failed");
      setStatus(message, failed ? "error" : "ok");
      deps.reportStatus({ level: failed ? "warning" : "info", message });
      await refreshList();
      if (searchInput.value.trim().length > 0) await runSearch();
    } finally {
      importButton.disabled = false;
    }
  }

  importButton.addEventListener("click", () => void importFiles());
  closeButton.addEventListener("click", () => dialog.close());
  searchInput.addEventListener("input", () => {
    if (searchTimer !== undefined) clearTimeout(searchTimer);
    searchTimer = setTimeout(() => void runSearch(), 200);
  });

  return {
    element: dialog,
    async open(options = {}) {
      if (!dialog.open) dialog.showModal();
      setStatus("");
      detail.hidden = true;
      await refreshList();
      if (options.focusSearch === true) searchInput.focus();
    },
    async importFiles() {
      if (!dialog.open) dialog.showModal();
      await importFiles();
    },
    close() {
      dialog.close();
    }
  };
}
