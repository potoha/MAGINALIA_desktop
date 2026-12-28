/**
 * Renderer side of the Library Index (0.2.15, #45): two palette commands and the search screen.
 *
 * The screen (PO 2026-12-08, after the Windows run: "検索結果の UI をきちんと作る、詳細検索をつける"):
 * a search box that always shows the query, an advanced-search form that writes that query, tabs per kind with counts,
 * a sort order, result cards with the hits marked, and an action on every result that can be acted on (open the
 * document or the line, open another Project of the Workdesk and go there, open the materials or the reference list,
 * copy a quotation or a book's details). A result that cannot be opened says why.
 */
import type { CommandRegistry } from "../../../renderer/command-registry";
import { LIBRARY_INDEX_CATEGORY, LIBRARY_INDEX_COMMANDS } from "../manifest";
import type { LibraryIndexSearchResult, LibraryIndexSummary } from "../shared/ipc-contract";
import { KIND_LABELS, KIND_SEQUENCE, type IndexEntry, type IndexEntryKind } from "../shared/model";
import type { LibraryIndexPreloadApi } from "../shared/preload-api";
import {
  actionsOf, EMPTY_FORM, FORM_FIELDS, formFromQuery, highlight, queryFromForm, SORT_LABELS, sortResults, viewOf,
  type AdvancedForm, type ResultAction, type SortOrder
} from "../shared/presentation";
import "./library-index.css";

export interface RegisterLibraryIndexDeps {
  readonly document: Document;
  readonly commandRegistry: CommandRegistry;
  readonly api: () => LibraryIndexPreloadApi | null;
  readonly getProjectId: () => string | null;
  /** Open a document of the open Project by its Project-relative path; true when it opened. */
  readonly openDocument: (relativePath: string, line?: number) => Promise<boolean>;
  /** True when the Project with this index key can be opened from the active Workdesk now. */
  readonly canOpenProject?: (projectKey: string) => boolean;
  /** Open the Project with this index key from the Workdesk; true when it is the open Project afterwards. */
  readonly openProject?: (projectKey: string) => Promise<boolean>;
  /** Show a document of another registered Project beside the manuscript, only to look at; true when it is shown. */
  readonly viewDocument?: (projectKey: string, relativePath: string) => Promise<boolean>;
  /** Run another public command (the materials, the reference list); true when it ran. */
  readonly runCommand?: (id: string) => Promise<boolean>;
  readonly copyText?: (text: string) => Promise<void>;
  readonly reportStatus: (status: { readonly level: "info" | "error"; readonly message: string }) => void;
}

function el<K extends keyof HTMLElementTagNameMap>(doc: Document, tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const element = doc.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function button(doc: Document, className: string, text: string): HTMLButtonElement {
  const element = el(doc, "button", className, text);
  element.type = "button";
  return element;
}

export function describeSummary(summary: LibraryIndexSummary): string {
  const built = new Date(summary.builtAt);
  const when = Number.isNaN(built.getTime()) ? summary.builtAt : built.toLocaleString("ja-JP");
  const unavailable = summary.sources.filter((source) => source.status === "unavailable");
  const ok = summary.sources.filter((source) => source.status === "ok");
  const parts = [`${when} に作った索引（${summary.entries} 件、${ok.map((source) => source.title).join("・") || "読めた元なし"}）`];
  if (summary.origin === "rebuilt-after-corruption") parts.push("索引のファイルが壊れていたため、退避して作り直しました");
  if (summary.origin === "refreshed") parts.push("ファイルや本棚の変化を見つけたので作り直しました");
  if (unavailable.length > 0) parts.push(`読めなかったもの：${unavailable.map((source) => `${source.title}（${source.message ?? "理由不明"}）`).join("、")}`);
  return `${parts.join("。")}。`;
}

function marked(doc: Document, className: string, text: string, query: string): HTMLElement {
  const container = el(doc, "span", className);
  for (const segment of highlight(text, query)) {
    if (segment.hit) container.append(el(doc, "mark", "library-index-hit", segment.text));
    else container.append(doc.createTextNode(segment.text));
  }
  return container;
}

const SYNTAX_HELP: readonly [string, string][] = [
  ["山田 時代", "両方の語を含むもの（スペースで区切る）"],
  ["「時代の子」", "語句をそのまま（\"…\" でも可）"],
  ["-未読", "その語を含まないもの"],
  ["author:山田", "欄で絞る：title・author・publisher・isbn・quote・memo・page・project・path・text・url（日本語でも：著者・書名・メモ…）"],
  ["year:1950..1970", "発行年の範囲（1950.. や ..1970 も可）"],
  ["kind:本,引用", "種類で絞る：本・引用・使用箇所・文書・参考文献・資料"]
];

export function registerLibraryIndex(deps: RegisterLibraryIndexDeps): () => void {
  const doc = deps.document;
  const requireApi = (): LibraryIndexPreloadApi => {
    const api = deps.api();
    if (api === null) throw new Error("この画面ではライブラリ索引を使えません。");
    return api;
  };

  function openSearch(initialQuery = ""): void {
    const api = requireApi();
    doc.querySelector(".library-index-dialog")?.remove();
    const dialog = el(doc, "dialog", "library-index-dialog");
    dialog.setAttribute("aria-labelledby", "library-index-title");

    // Header
    const header = el(doc, "header", "library-index-header");
    const title = el(doc, "h2", "library-index-title", "ライブラリ索引で探す");
    title.id = "library-index-title";
    const close = button(doc, "library-index-close", "閉じる");
    header.append(title, close);

    // Search row
    const searchRow = el(doc, "div", "library-index-search-row");
    const input = el(doc, "input", "library-index-query");
    input.type = "search";
    input.placeholder = "書名・著者・引用の文・メモ・本文など（例：author:山田 「時代の子」 -未読）";
    input.setAttribute("aria-label", "探す言葉");
    input.value = initialQuery;
    const go = button(doc, "library-index-go", "検索");
    const toggle = button(doc, "library-index-advanced-toggle", "詳細検索");
    toggle.setAttribute("aria-expanded", "false");
    toggle.setAttribute("aria-controls", "library-index-advanced");
    searchRow.append(input, go, toggle);

    // Advanced search
    const advanced = el(doc, "form", "library-index-advanced");
    advanced.id = "library-index-advanced";
    advanced.hidden = true;
    advanced.setAttribute("aria-label", "詳細検索");
    const controls = new Map<string, HTMLInputElement>();
    const grid = el(doc, "div", "library-index-advanced-grid");
    const addField = (key: string, label: string, hint?: string): void => {
      const wrap = el(doc, "label", "library-index-field");
      wrap.append(el(doc, "span", "library-index-field-label", label));
      const control = el(doc, "input", "library-index-field-input");
      control.type = "text";
      control.name = key;
      if (hint !== undefined) control.placeholder = hint;
      wrap.append(control);
      grid.append(wrap);
      controls.set(key, control);
    };
    addField("words", "すべての語を含む", "スペースで区切る");
    addField("phrase", "語句をそのまま含む");
    addField("exclude", "含まない語", "スペースで区切る");
    for (const field of FORM_FIELDS) addField(field.key, field.label, field.hint);
    const years = el(doc, "div", "library-index-field library-index-years");
    years.append(el(doc, "span", "library-index-field-label", "発行年"));
    const yearFrom = el(doc, "input", "library-index-field-input library-index-year-from");
    yearFrom.inputMode = "numeric"; yearFrom.name = "yearFrom"; yearFrom.placeholder = "から"; yearFrom.setAttribute("aria-label", "発行年（から）");
    const yearTo = el(doc, "input", "library-index-field-input library-index-year-to");
    yearTo.inputMode = "numeric"; yearTo.name = "yearTo"; yearTo.placeholder = "まで"; yearTo.setAttribute("aria-label", "発行年（まで）");
    years.append(yearFrom, el(doc, "span", "library-index-years-dash", "〜"), yearTo);
    grid.append(years);
    controls.set("yearFrom", yearFrom); controls.set("yearTo", yearTo);
    const kindsBox = el(doc, "fieldset", "library-index-kinds");
    kindsBox.append(el(doc, "legend", undefined, "種類（選ばなければすべて）"));
    const kindChecks = new Map<IndexEntryKind, HTMLInputElement>();
    for (const kind of KIND_SEQUENCE) {
      const wrap = el(doc, "label", "library-index-kind-choice");
      const check = el(doc, "input");
      check.type = "checkbox"; check.value = kind;
      wrap.append(check, doc.createTextNode(KIND_LABELS[kind]));
      kindsBox.append(wrap);
      kindChecks.set(kind, check);
    }
    const advancedActions = el(doc, "div", "library-index-advanced-actions");
    const apply = button(doc, "library-index-apply", "この条件で検索");
    apply.type = "submit";
    const clear = button(doc, "library-index-clear", "条件をクリア");
    advancedActions.append(apply, clear);
    advanced.append(grid, kindsBox, advancedActions);

    const help = el(doc, "details", "library-index-help");
    help.append(el(doc, "summary", undefined, "検索の書き方"));
    const helpList = el(doc, "dl", "library-index-help-list");
    for (const [example, meaning] of SYNTAX_HELP) helpList.append(el(doc, "dt", undefined, example), el(doc, "dd", undefined, meaning));
    help.append(helpList);

    // Tabs, sort, status
    const toolbar = el(doc, "div", "library-index-toolbar");
    const tabs = el(doc, "div", "library-index-tabs");
    tabs.setAttribute("role", "tablist");
    tabs.setAttribute("aria-label", "種類");
    const sort = el(doc, "select", "library-index-sort");
    sort.setAttribute("aria-label", "並べ替え");
    for (const [value, label] of Object.entries(SORT_LABELS)) {
      const option = el(doc, "option", undefined, label);
      option.value = value;
      sort.append(option);
    }
    toolbar.append(tabs, sort);
    const statusRow = el(doc, "div", "library-index-status");
    const summary = el(doc, "p", "library-index-summary");
    summary.setAttribute("aria-live", "polite");
    const refresh = button(doc, "library-index-refresh", "索引を作り直す");
    statusRow.append(summary, refresh);
    const count = el(doc, "p", "library-index-count");
    count.setAttribute("aria-live", "polite");
    const list = el(doc, "ol", "library-index-results");
    list.setAttribute("aria-label", "見つかったもの");

    dialog.append(header, searchRow, advanced, help, toolbar, statusRow, count, list);

    let serial = 0;
    let timer = 0;
    let selectedKind: IndexEntryKind | null = null;
    let lastResult: Extract<LibraryIndexSearchResult, { kind: "ok" }> | null = null;
    let lastQuery = "";

    const formNow = (): AdvancedForm => ({
      ...EMPTY_FORM,
      ...Object.fromEntries([...controls].map(([key, control]) => [key, control.value])),
      kinds: KIND_SEQUENCE.filter((kind) => kindChecks.get(kind)!.checked)
    } as AdvancedForm);
    const fillForm = (form: AdvancedForm): void => {
      for (const [key, control] of controls) control.value = String((form as unknown as Record<string, unknown>)[key] ?? "");
      for (const [kind, check] of kindChecks) check.checked = form.kinds.includes(kind);
    };

    const renderTabs = (): void => {
      const counts = lastResult?.counts ?? {};
      const all = Object.values(counts).reduce((sum, value) => sum + (value ?? 0), 0);
      const make = (kind: IndexEntryKind | null, label: string, value: number): HTMLButtonElement => {
        const tab = button(doc, "library-index-tab", `${label} ${value}`);
        tab.setAttribute("role", "tab");
        tab.dataset.kind = kind ?? "all";
        tab.setAttribute("aria-selected", String(selectedKind === kind));
        tab.disabled = kind !== null && value === 0 && selectedKind !== kind;
        tab.addEventListener("click", () => { selectedKind = kind; void run(); });
        return tab;
      };
      tabs.replaceChildren(make(null, "すべて", all), ...KIND_SEQUENCE.map((kind) => make(kind, KIND_LABELS[kind], counts[kind] ?? 0)));
    };

    const runAction = async (entry: IndexEntry, action: ResultAction): Promise<void> => {
      const done = (): void => { dialog.close(); dialog.remove(); };
      try {
        switch (action.kind) {
          case "open-document":
            if (await deps.openDocument(action.relativePath, action.line)) done();
            else deps.reportStatus({ level: "error", message: `${action.relativePath} を開けませんでした。Project の一覧を更新してから、もう一度試してください。` });
            return;
          case "open-in-project": {
            if (deps.openProject === undefined || !await deps.openProject(action.projectKey)) {
              deps.reportStatus({ level: "error", message: `${entry.fields.project ?? "Project"} を開けませんでした。` });
              return;
            }
            if (await deps.openDocument(action.relativePath, action.line)) done();
            else deps.reportStatus({ level: "error", message: `${entry.fields.project ?? "Project"} は開きましたが、${action.relativePath} を開けませんでした。` });
            return;
          }
          case "view-document":
            if (await deps.viewDocument?.(action.projectKey, action.relativePath) === true) done();
            else deps.reportStatus({ level: "error", message: `${action.relativePath} を見つけられませんでした。索引を作り直してから、もう一度試してください。` });
            return;
          case "run-command":
            if (action.projectKey !== undefined && (deps.openProject === undefined || !await deps.openProject(action.projectKey))) {
              deps.reportStatus({ level: "error", message: `${entry.fields.project ?? "Project"} を開けませんでした。` });
              return;
            }
            done();
            if (deps.runCommand === undefined || !await deps.runCommand(action.command)) deps.reportStatus({ level: "error", message: "開けませんでした。" });
            return;
          case "copy":
            if (deps.copyText === undefined) throw new Error("copy");
            await deps.copyText(action.text);
            deps.reportStatus({ level: "info", message: "コピーしました。" });
            count.textContent = `${count.textContent?.replace(/　コピーしました。$/u, "") ?? ""}　コピーしました。`;
            return;
        }
      } catch {
        deps.reportStatus({ level: "error", message: "この操作はできませんでした。" });
      }
    };

    const renderResults = (): void => {
      if (lastResult === null) return;
      const query = lastQuery;
      const order = sort.value as SortOrder;
      const context = { openProjectKey: lastResult.summary.openProjectKey, canOpenProject: (key: string) => deps.canOpenProject?.(key) === true, canViewDocuments: deps.viewDocument !== undefined };
      list.replaceChildren(...sortResults(lastResult.results, order).map((entry, index) => {
        const view = viewOf(entry, query);
        const { actions, note } = actionsOf(entry, context);
        const item = el(doc, "li", `library-index-result library-index-kind-${entry.kind}`);
        item.dataset.kind = entry.kind;
        item.tabIndex = index === 0 ? 0 : -1;
        const head = el(doc, "div", "library-index-result-head");
        head.append(el(doc, "span", "library-index-kind", view.kindLabel), marked(doc, "library-index-name", view.heading, query));
        item.append(head);
        if (view.byline.length > 0) item.append(marked(doc, "library-index-byline", view.byline, query));
        if (view.excerpt.length > 0) item.append(marked(doc, "library-index-excerpt", view.excerpt, query));
        if (view.place.length > 0) item.append(marked(doc, "library-index-place", view.place, query));
        // Kept for older checks: one line with everything (hidden from view, read by tests and screen readers).
        const detail = el(doc, "span", "library-index-detail", [view.byline, view.excerpt, view.place].filter((part) => part.length > 0).join("　"));
        detail.hidden = true;
        item.append(detail);
        const row = el(doc, "div", "library-index-actions");
        for (const action of actions) {
          const control = button(doc, `library-index-action${action.kind === "open-document" ? " library-index-open" : ""}${action.kind === "open-in-project" ? " library-index-open-project" : ""}${action.kind === "copy" ? " library-index-copy" : ""}`, action.label);
          control.addEventListener("click", () => { void runAction(entry, action); });
          row.append(control);
        }
        if (note !== undefined) row.append(el(doc, "span", "library-index-note", note));
        if (row.childNodes.length > 0) item.append(row);
        item.addEventListener("keydown", (event) => {
          if (event.target !== item) return;
          if (event.key === "Enter" && actions[0] !== undefined) { event.preventDefault(); void runAction(entry, actions[0]); }
        });
        item.addEventListener("dblclick", () => { if (actions[0] !== undefined && actions[0].kind !== "copy") void runAction(entry, actions[0]); });
        return item;
      }));
    };

    const run = async (): Promise<void> => {
      const mine = ++serial;
      const query = input.value.trim();
      const result = await api.search(query, deps.getProjectId(), selectedKind === null ? undefined : [selectedKind]);
      if (mine !== serial) return;
      if (result.kind === "error") { summary.textContent = result.message; list.replaceChildren(); count.textContent = ""; lastResult = null; renderTabs(); return; }
      lastResult = result;
      lastQuery = query;
      summary.textContent = describeSummary(result.summary);
      const scope = selectedKind === null ? "" : `（${KIND_LABELS[selectedKind]}だけ）`;
      count.textContent = query.length === 0
        ? "言葉を入れてください。詳細検索で欄ごとに指定することもできます。"
        : result.total === 0 ? `見つかりませんでした${scope}。` : `${result.total} 件${scope}${result.total > result.results.length ? `（先頭の ${result.results.length} 件を表示）` : ""}`;
      renderTabs();
      renderResults();
    };

    const schedule = (): void => {
      const view = doc.defaultView;
      if (timer > 0) view?.clearTimeout(timer);
      timer = view?.setTimeout(() => { timer = 0; void run(); }, 250) ?? 0;
    };

    const results = (): HTMLElement[] => [...list.querySelectorAll<HTMLElement>(".library-index-result")];
    const moveFocus = (from: HTMLElement | null, step: number): void => {
      const all = results();
      if (all.length === 0) return;
      const index = from === null ? -1 : all.indexOf(from);
      const next = index + step;
      if (next < 0) { input.focus(); return; }
      const target = all[Math.min(next, all.length - 1)]!;
      for (const item of all) item.tabIndex = item === target ? 0 : -1;
      target.focus();
      target.scrollIntoView({ block: "nearest" });
    };

    input.addEventListener("input", () => { if (!advanced.hidden) fillForm(formFromQuery(input.value)); schedule(); });
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") { event.preventDefault(); void run(); }
      if (event.key === "ArrowDown") { event.preventDefault(); moveFocus(null, 1); }
    });
    list.addEventListener("keydown", (event) => {
      const current = (event.target as HTMLElement).closest?.(".library-index-result") as HTMLElement | null;
      if (event.key === "ArrowDown") { event.preventDefault(); moveFocus(current, 1); }
      if (event.key === "ArrowUp") { event.preventDefault(); moveFocus(current, -1); }
    });
    go.addEventListener("click", () => { void run(); });
    toggle.addEventListener("click", () => {
      advanced.hidden = !advanced.hidden;
      toggle.setAttribute("aria-expanded", String(!advanced.hidden));
      if (!advanced.hidden) { fillForm(formFromQuery(input.value)); controls.get("words")?.focus(); }
    });
    advanced.addEventListener("input", () => { input.value = queryFromForm(formNow()); schedule(); });
    advanced.addEventListener("submit", (event) => { event.preventDefault(); input.value = queryFromForm(formNow()); void run(); });
    clear.addEventListener("click", () => { fillForm(EMPTY_FORM); input.value = ""; selectedKind = null; void run(); });
    sort.addEventListener("change", renderResults);
    refresh.addEventListener("click", () => { void rebuild().then(run); });
    close.addEventListener("click", () => { dialog.close(); dialog.remove(); });
    dialog.addEventListener("close", () => dialog.remove());
    doc.body.append(dialog);
    dialog.showModal();
    input.focus();
    renderTabs();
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
    "maginalia.libraryIndex.search": () => openSearch(),
    "maginalia.libraryIndex.rebuild": rebuild
  };
  const disposers = LIBRARY_INDEX_COMMANDS.map((command) => deps.commandRegistry.register({
    id: command.id,
    title: command.title,
    description: command.description,
    category: LIBRARY_INDEX_CATEGORY,
    keywords: command.keywords,
  }, () => handlers[command.id]!()));
  return () => { for (const dispose of disposers.splice(0).reverse()) dispose(); };
}
