/**
 * Renderer side of the Library Index (0.2.15, #45): two palette commands and a minimal search dialog.
 * The look is deliberately plain (PO 2026-12-07: features first, UI renewal later).
 */
import type { CommandRegistry } from "../../../renderer/command-registry";
import { LIBRARY_INDEX_CATEGORY, LIBRARY_INDEX_COMMANDS } from "../manifest";
import type { LibraryIndexSummary } from "../shared/ipc-contract";
import { KIND_LABELS, type IndexEntry } from "../shared/model";
import type { LibraryIndexPreloadApi } from "../shared/preload-api";
import "./library-index.css";

export interface RegisterLibraryIndexDeps {
  readonly document: Document;
  readonly commandRegistry: CommandRegistry;
  readonly api: () => LibraryIndexPreloadApi | null;
  readonly getProjectId: () => string | null;
  /** Open a document of the open Project by its Project-relative path; true when it opened. */
  readonly openDocument: (relativePath: string, line?: number) => Promise<boolean>;
  readonly reportStatus: (status: { readonly level: "info" | "error"; readonly message: string }) => void;
}

function el<K extends keyof HTMLElementTagNameMap>(doc: Document, tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const element = doc.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

export function describeSummary(summary: LibraryIndexSummary): string {
  const built = new Date(summary.builtAt);
  const when = Number.isNaN(built.getTime()) ? summary.builtAt : built.toLocaleString("ja-JP");
  const unavailable = summary.sources.filter((source) => source.status === "unavailable");
  const ok = summary.sources.filter((source) => source.status === "ok");
  const parts = [`${when} に作った索引（${summary.entries} 件、${ok.map((source) => source.title).join("・") || "読めた元なし"}）`];
  if (summary.origin === "rebuilt-after-corruption") parts.push("索引のファイルが壊れていたため、退避して作り直しました");
  if (unavailable.length > 0) parts.push(`読めなかったもの：${unavailable.map((source) => `${source.title}（${source.message ?? "理由不明"}）`).join("、")}`);
  return `${parts.join("。")}。`;
}

function detailOf(entry: IndexEntry): string {
  const f = entry.fields;
  const bits = [
    f.author, f.publisher, f.year, f.isbn === undefined ? undefined : `ISBN ${f.isbn}`, f.locator,
    entry.kind === "quote" || entry.kind === "citation" ? (f.quote === undefined ? undefined : `「${f.quote.slice(0, 60)}${f.quote.length > 60 ? "…" : ""}」`) : undefined,
    f.memo === undefined ? undefined : `メモ：${f.memo.slice(0, 40)}`,
    f.url,
    f.project === undefined ? undefined : `Project：${f.project}`,
    entry.relativePath === undefined || entry.kind === "material" ? undefined : `${entry.relativePath}${entry.line === undefined ? "" : `（${entry.line} 行目）`}`
  ];
  return bits.filter((bit): bit is string => typeof bit === "string" && bit.length > 0).join("　");
}

export function registerLibraryIndex(deps: RegisterLibraryIndexDeps): () => void {
  const doc = deps.document;
  const requireApi = (): LibraryIndexPreloadApi => {
    const api = deps.api();
    if (api === null) throw new Error("この画面ではライブラリ索引を使えません。");
    return api;
  };

  function openSearch(): void {
    const api = requireApi();
    doc.querySelector(".library-index-dialog")?.remove();
    const dialog = el(doc, "dialog", "library-index-dialog");
    dialog.setAttribute("aria-labelledby", "library-index-title");
    const title = el(doc, "h2", "library-index-title", "ライブラリ索引で探す");
    title.id = "library-index-title";
    const help = el(doc, "p", "library-index-help", "言葉で探します（スペースで区切るとすべてを含むもの）。欄で絞るには title: author: publisher: year: isbn: url: quote: memo: page: project: kind:（本・引用・文書・使用箇所・参考文献・資料）。例：author:山田 \"時代の子\"");
    const input = el(doc, "input", "library-index-query");
    input.type = "search";
    input.setAttribute("aria-label", "探す言葉");
    const summary = el(doc, "p", "library-index-summary");
    summary.setAttribute("aria-live", "polite");
    const count = el(doc, "p", "library-index-count");
    const list = el(doc, "ol", "library-index-results");
    list.setAttribute("aria-label", "見つかったもの");
    const close = el(doc, "button", "library-index-close", "閉じる");
    close.type = "button";
    dialog.append(title, help, input, summary, count, list, close);

    let serial = 0;
    let timer = 0;
    const run = async (): Promise<void> => {
      const mine = ++serial;
      const query = input.value.trim();
      const result = await api.search(query, deps.getProjectId());
      if (mine !== serial) return;
      if (result.kind === "error") { summary.textContent = result.message; list.replaceChildren(); count.textContent = ""; return; }
      summary.textContent = describeSummary(result.summary);
      count.textContent = query.length === 0 ? "言葉を入れてください。" : result.total === 0 ? "見つかりませんでした。" : `${result.total} 件${result.total > result.results.length ? `（先頭の ${result.results.length} 件を表示）` : ""}`;
      list.replaceChildren(...result.results.map((entry) => {
        const item = el(doc, "li", `library-index-result library-index-kind-${entry.kind}`);
        item.dataset.kind = entry.kind;
        item.append(el(doc, "span", "library-index-kind", KIND_LABELS[entry.kind]), el(doc, "span", "library-index-name", entry.fields.title ?? entry.fields.quote?.slice(0, 40) ?? entry.relativePath ?? ""));
        item.append(el(doc, "span", "library-index-detail", detailOf(entry)));
        const openable = result.summary.openProjectKey !== undefined && entry.projectKey === result.summary.openProjectKey
          && entry.relativePath !== undefined && /\.(md|markdown)$/iu.test(entry.relativePath);
        if (openable) {
          const open = el(doc, "button", "library-index-open", "開く");
          open.type = "button";
          open.addEventListener("click", () => {
            void deps.openDocument(entry.relativePath!, entry.line).then((opened) => {
              if (opened) { dialog.close(); dialog.remove(); }
              else deps.reportStatus({ level: "error", message: `${entry.relativePath} を開けませんでした。` });
            });
          });
          item.append(open);
        }
        return item;
      }));
    };
    input.addEventListener("input", () => {
      const view = doc.defaultView;
      if (timer > 0) view?.clearTimeout(timer);
      timer = view?.setTimeout(() => { timer = 0; void run(); }, 250) ?? 0;
    });
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") { event.preventDefault(); void run(); }
    });
    close.addEventListener("click", () => { dialog.close(); dialog.remove(); });
    dialog.addEventListener("close", () => dialog.remove());
    doc.body.append(dialog);
    dialog.showModal();
    input.focus();
    void run();
  }

  async function rebuild(): Promise<void> {
    const result = await requireApi().rebuild(deps.getProjectId());
    if (result.kind === "error") throw new Error(result.message);
    deps.reportStatus({ level: result.summary.sources.some((source) => source.status === "unavailable") ? "error" : "info", message: `ライブラリ索引を作り直しました。${describeSummary(result.summary)}` });
    const open = doc.querySelector(".library-index-dialog .library-index-summary");
    if (open !== null) open.textContent = describeSummary(result.summary);
  }

  const handlers: Record<string, () => void | Promise<void>> = {
    "maginalia.libraryIndex.search": openSearch,
    "maginalia.libraryIndex.rebuild": rebuild
  };
  const disposers = LIBRARY_INDEX_COMMANDS.map((command) => deps.commandRegistry.register({
    id: command.id,
    title: command.title,
    description: command.description,
    category: LIBRARY_INDEX_CATEGORY,
    keywords: command.keywords,
    when: command.when
  }, () => handlers[command.id]!()));
  return () => { for (const dispose of disposers.splice(0).reverse()) dispose(); };
}
