/**
 * exo ui state (protocol 1.1): turns what core already knows (documents, Project files, Shelf, references, Mods ...)
 * into the read-only lists an exo draws. No feature lives here: every row and button carries a command id.
 * All sources are injected, so this is testable without a DOM.
 */
import type {
  ExoAction,
  ExoDisposer,
  ExoFileDrag,
  ExoFileRow,
  ExoNaming,
  ExoPanelContent,
  ExoPanelField,
  ExoPanelInfo,
  ExoPanelRow,
  ExoStatusPart,
  ExoUiSnapshot,
  ExoUiState
} from "@maginalia/exo-protocol";
import { headingLines, headingNumbers, parseHeadingMark, type HeadingNumberOptions } from "../features/chapter-outline/shared/numbering";
import { EXO_SCALE_TOGGLE_COMMAND_ID } from "./exo-scale";
import { EXPLORER_KEYS } from "./explorer-tree-model";
import { HISTORY_TREE_JUMP_COMMAND_ID, HISTORY_TREE_MORE_COMMAND_ID, HISTORY_TREE_TOGGLE_COMMAND_ID } from "../features/document-history/manifest";
import type { TreeKeeper } from "../features/document-history/renderer/tree-keeper";

export interface ExoUiSources {
  readonly headingNumbers?: () => HeadingNumberOptions;
  /** The history tree of the document in the editor (#74); null without a document. */
  readonly historyTree: () => ReturnType<TreeKeeper["rows"]>;
  readonly documents: () => readonly { readonly id: string; readonly title: string; readonly dirty: boolean; readonly text: string; readonly active: boolean }[];
  readonly workdeskName: () => string | null;
  readonly projectName: () => string | null;
  /** The visible rows of the file tree; `depth` counts from 0. */
  readonly files: () => readonly { readonly id: string; readonly name: string; readonly path: string; readonly active: boolean; readonly kind: ExoFileRow["kind"]; readonly depth: number; readonly expanded: boolean; readonly documentType?: string }[];
  readonly fileList: () => {
    readonly showAll: boolean;
    /** There are files, but none of the kinds shown without `showAll`. */
    readonly onlyHidden: boolean;
    readonly projectsExpanded: boolean;
    readonly filesExpanded: boolean;
    /** Name of the Research Table one can go back to from here. */
    readonly home: string | null;
    readonly naming: Pick<ExoNaming, "mode" | "rowId" | "value"> | null;
  };
  readonly fileDrag: ExoFileDrag;
  /** What the file commands (rename, trash) act on. */
  readonly selectedFileId: () => string | null;
  /** Projects registered on the open Workdesk; null anywhere else. */
  readonly registeredProjects: () => readonly { readonly id: string; readonly title: string; readonly available: boolean }[] | null;
  readonly projectSearch: () => { readonly query: string; readonly message: string; readonly results: readonly { readonly fileId: string; readonly name: string; readonly excerpt: string }[] };
  readonly repository: () => { readonly name: string; readonly error: string | null; readonly ready: boolean; readonly versions: readonly { readonly id: string; readonly label: string; readonly selected: boolean }[] } | null;
  /** The last problem or result core reported beside its lists ("" when none). */
  readonly notice: () => string;
  readonly shelf: () => { readonly query: string; readonly error: string | null; readonly results: readonly { readonly id: string; readonly quote: string; readonly title: string; readonly page?: number; readonly selected: boolean }[] } | null;
  readonly references: () => { readonly message: string; readonly unresolvedCount: number };
  /** The export settings, and those for the notes. */
  readonly exportFields: (tab: "export" | "noteFormat") => readonly ExoPanelField[];
  readonly properties: () => readonly { readonly label: string; readonly value: string }[] | null;
  readonly writingRecord: () => readonly { readonly label: string; readonly value: string }[] | null;
  readonly mods: () => readonly { readonly viewId: string; readonly title: string; readonly commands: readonly ExoAction[] }[];
  readonly history: () => { readonly canUndo: boolean; readonly canRedo: boolean };
  readonly viewMode: () => ExoUiSnapshot["viewMode"];
  readonly saveStatus: () => string;
  readonly shelfName: () => string;
  /** The manuscript counter; no line without a document. */
  readonly manuscriptCount: () => { readonly line: string | undefined; readonly parts: readonly ExoStatusPart[] };
  readonly contextBar: () => readonly ExoAction[];
  readonly contextMenu: () => readonly ExoAction[];
}

const act = (label: string, command: string, args?: Record<string, string>): ExoAction =>
  args === undefined ? { label, command } : { label, command, args };
const DOCUMENT_TYPES: Readonly<Record<string, string>> = { body: "本文", memo: "メモ", draft: "下書き", other: "その他" };
const asksName = (action: ExoAction): ExoAction => ({ ...action, asksName: true });
/** The time today, and the day too before that. */
function clock(at: number): string {
  const when = new Date(at);
  const time = when.toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit" });
  return when.toDateString() === new Date().toDateString() ? time : `${when.getMonth() + 1}/${when.getDate()} ${time}`;
}

const BUILT_IN_PANELS: readonly ExoPanelInfo[] = Object.freeze([
  { id: "workspace", title: "ファイル" },
  { id: "outline", title: "見出し" },
  { id: "library", title: "本棚" },
  { id: "search", title: "Project 内を探す" },
  { id: "references", title: "注と引用" },
  { id: "properties", title: "文書の情報" },
  { id: "record", title: "執筆の記録" },
  { id: "intake", title: "取り込み・確認" },
  { id: "preflight", title: "書き出し前のチェック" },
  { id: "export", title: "書き出し" },
  { id: "noteFormat", title: "注の書式設定" },
  { id: "history", title: "保存した版" },
  { id: "historyTree", title: "履歴ツリー" },
  { id: "screen", title: "画面の設定" }
]);

/** The headings of a document with their 1-based line number and, when numbers are on, their chapter number. */
export function headingsOf(text: string, numbers: HeadingNumberOptions = { enabled: false, separator: "-" }): { readonly level: number; readonly title: string; readonly line: number }[] {
  const headings = headingLines(text.split("\n"));
  const numbered = headingNumbers(headings, numbers);
  return headings.map((heading, index) => {
    const title = parseHeadingMark(heading.content).title.replace(/\s*#*$/u, "");
    return { level: heading.level, title: numbered[index] === null ? title : `${numbered[index]}\u3000${title}`, line: heading.line + 1 };
  });
}

export function panelContent(sources: ExoUiSources, id: string): ExoPanelContent {
  const active = sources.documents().find((document) => document.active);
  const pairs = (entries: readonly { readonly label: string; readonly value: string }[]): ExoPanelRow[] =>
    entries.map((entry, index) => ({ id: `pair-${index}`, label: entry.label, detail: entry.value }));
  switch (id) {
    case "workspace": {
      const selected = sources.selectedFileId();
      const projects = sources.registeredProjects();
      const home = projects !== null;
      const project = sources.projectName();
      const list = sources.fileList();
      const files = sources.files().map((file): ExoPanelRow => {
        const target = { entryId: file.id };
        const folder = file.kind === "folder";
        return {
          id: file.id,
          label: folder ? `${file.expanded ? "▾" : "▸"} ${file.name}` : file.name,
          depth: file.depth,
          current: file.active || file.id === selected,
          file: {
            name: file.name, kind: file.kind, path: file.path, selected: file.id === selected, active: file.active,
            ...(folder ? { expanded: file.expanded } : {}),
            ...(file.documentType === undefined ? {} : { documentType: DOCUMENT_TYPES[file.documentType] ?? file.documentType })
          },
          ...(home ? { section: "files" } : {}),
          action: folder ? act(file.expanded ? "たたむ" : "中を見る", "maginalia.explorer.select", { ...target, toggle: "true" })
            : file.kind === "markdown" ? act("開く", "maginalia.project.openFile", { fileId: file.id })
              : act("選ぶ", "maginalia.explorer.select", target),
          select: act("選ぶ", "maginalia.explorer.select", target),
          menu: [
            ...(file.kind === "markdown" ? [act("開く", "maginalia.explorer.open"), act("同期ブロックとして挿入", "maginalia.explorer.insertSyncedBlock")] : []),
            act("新しいメモ…", "maginalia.explorer.newMemo"),
            asksName(act("新しいフォルダー…", "maginalia.explorer.newFolder")),
            asksName(act("名前を変更…", "maginalia.explorer.rename")),
            act("ごみ箱へ移動…", "maginalia.explorer.delete")
          ]
        };
      });
      const message = project === null ? "Project を開くと、ここに原稿が並びます。"
        : list.onlyHidden ? "文書・画像はまだありません。ほかのファイルは「すべてのファイルを表示」で見られます。"
          : files.length === 0 && !home ? "ファイルはまだありません。" : null;
      return {
        ...(message === null ? {} : { message }),
        ...(project === null ? {} : {
          tree: {
            label: "ファイルとフォルダー",
            location: { label: home ? sources.workdeskName() ?? project : project, ...(list.home === null ? {} : { back: act(list.home, "maginalia.workdesk.return") }) },
            showAll: {
              checked: list.showAll,
              title: "通常は文書・画像・フォルダーだけを表示します。隠しファイルはどちらでも表示しません。",
              action: act("すべてのファイルを表示", "maginalia.explorer.toggleShowAll")
            },
            sections: !home ? [] : [
              { id: "projects", label: "Project", expanded: list.projectsExpanded, toggle: act("Project の一覧を開く・たたむ", "maginalia.explorer.toggleSection", { section: "projects" }) },
              { id: "files", label: "ファイル", expanded: list.filesExpanded, toggle: act("ファイルの一覧を開く・たたむ", "maginalia.explorer.toggleSection", { section: "files" }) }
            ],
            ...(list.naming === null ? {} : {
              naming: {
                ...list.naming,
                label: list.naming.mode === "rename" ? `${list.naming.value} の新しい名前` : "新しいフォルダーの名前",
                commit: "maginalia.explorer.commitName",
                cancel: "maginalia.explorer.cancelName"
              }
            }),
            keyCommand: "maginalia.explorer.key",
            keys: EXPLORER_KEYS
          }
        }),
        rows: [
          ...(projects ?? []).map((project): ExoPanelRow => ({
            id: `project:${project.id}`,
            section: "projects",
            label: project.title,
            detail: project.available ? "Project" : "Project（この PC では見つかりません）",
            action: act("この Project を開く", "maginalia.workdesk.openProject", { projectIdentityId: project.id }),
            menu: [
              act("この Project を開く", "maginalia.workdesk.openProject", { projectIdentityId: project.id }),
              act("一覧から外す…（ファイルは残ります）", "maginalia.workdesk.removeProject", { projectIdentityId: project.id })
            ]
          })),
          ...files
        ],
        actions: [
          ...(project === null ? [] : [
            ...(home ? [act("新しい Project…", "maginalia.workdesk.createProject"), act("今ある Project を加える…", "maginalia.workdesk.registerProject")]
              : [act("新しい本文…", "maginalia.explorer.newBody")]),
            act("新しいメモ…", "maginalia.explorer.newMemo"),
            asksName(act("新しいフォルダー…", "maginalia.explorer.newFolder")),
            asksName(act("名前を変更…", "maginalia.explorer.rename")),
            act("ごみ箱へ移動…", "maginalia.explorer.delete")
          ]),
          act("別の Project の文書を見る…", "maginalia.referenceView.open"),
          act("Project を開く", "maginalia.project.open"),
          act("Research Table に戻る", "maginalia.workdesk.return")
        ]
      };
    }
    case "outline": {
      const headings = active === undefined ? [] : headingsOf(active.text, sources.headingNumbers?.());
      return {
        ...(headings.length === 0 ? { message: "見出しはまだありません。" } : {}),
        rows: headings.map((heading) => ({
          id: `h${heading.line}`, label: heading.title, depth: heading.level - 1,
          action: act("この見出しへ移動", "maginalia.editor.revealLine", { line: String(heading.line) })
        })),
        actions: []
      };
    }
    case "library": {
      const shelf = sources.shelf();
      if (shelf === null) return { message: "Private Shelf はこの環境では使えません。", rows: [], actions: [] };
      return {
        ...(shelf.error !== null ? { message: shelf.error } : shelf.results.length === 0 ? { message: "言葉を入れて本棚を探します。" } : {}),
        search: { label: "本棚を検索", command: "maginalia.shelf.search", value: shelf.query },
        rows: shelf.results.map((result) => ({
          id: result.id,
          label: result.quote,
          detail: result.page === undefined ? result.title : `${result.title}・${result.page}ページ`,
          current: result.selected,
          action: act("この引用を選ぶ", "maginalia.shelf.selectResult", { annotationId: result.id })
        })),
        actions: [act("選んだ引用を挿入", "maginalia.shelf.insertSelectedQuote"), act("本棚を更新", "maginalia.shelf.refresh")]
      };
    }
    case "search": {
      const search = sources.projectSearch();
      return {
        message: search.message,
        search: { label: "Project 内を検索", command: "maginalia.search.projectMarkdown", value: search.query },
        rows: search.results.map((result) => ({ id: result.fileId, label: result.name, detail: result.excerpt, action: act("開く", "maginalia.project.openFile", { fileId: result.fileId }) })),
        actions: [act("文書の一部を挿入…", "maginalia.project.insertExcerpt")]
      };
    }
    case "historyTree": {
      const history = sources.historyTree();
      if (history === null) return { message: "文書を開くと、ここに履歴が出ます。", rows: [], actions: [] };
      return {
        ...(history.loading ? { message: "読み込んでいます…" } : history.steps === 0 ? { message: "書くと、ここに 1 手ずつ残ります。" } : {}),
        rows: history.rows.map((row): ExoPanelRow => {
          if (row.kind === "more") return { id: "more", label: "さらに前を表示", action: act("さらに前を表示", HISTORY_TREE_MORE_COMMAND_ID) };
          const node = { node: String(row.node) };
          if (row.kind === "branch") {
            return {
              id: `b${row.node}`, label: `${row.expanded ? "▼" : "▶"} 別の分岐（${row.steps} 手）`, detail: clock(row.at), depth: row.depth,
              action: act(row.expanded ? "分岐をたたむ" : "分岐を開く", HISTORY_TREE_TOGGLE_COMMAND_ID, node)
            };
          }
          return {
            id: `n${row.node}`, label: row.current ? `● ${row.label}` : row.label, detail: clock(row.at), depth: row.depth, current: row.current,
            action: act("この状態にする", HISTORY_TREE_JUMP_COMMAND_ID, node)
          };
        }),
        actions: active === undefined ? [] : [act("この文書の前の状態を見る…", "maginalia.documentHistory.open")]
      };
    }
    case "history": {
      const repository = sources.repository();
      const earlier = active === undefined ? [] : [act("この文書の前の状態を見る…", "maginalia.documentHistory.open")];
      if (repository === null) return { message: "保存した版は、この環境では使えません。", rows: [], actions: earlier };
      return {
        message: repository.error ?? (repository.ready
          ? repository.versions.length === 0 ? "版はまだありません。「今の状態を版として残す」で作れます。" : `「${repository.name}」の版です。選んで、写しとして開けます。`
          : "版を残すには、先に保管場所（リポジトリ）を開きます。"),
        rows: repository.versions.map((version) => ({
          id: version.id, label: version.label, current: version.selected,
          action: act("この版を選ぶ", "maginalia.repository.history.select", { historyId: version.id })
        })),
        actions: [
          ...earlier,
          act("今の状態を版として残す", "maginalia.repository.history.record"),
          act("選んだ版の写しを開く", "maginalia.repository.history.openCopy"),
          act("一覧を読み直す", "maginalia.repository.history.refresh"),
          act("保管場所を開く…", "maginalia.repository.open"),
          act("保管場所を作る…", "maginalia.repository.create"),
          act("開いた保管場所を使う", "maginalia.repository.activate")
        ]
      };
    }
    case "references": {
      const references = sources.references();
      return {
        message: references.message,
        rows: [{ id: "unresolved", label: "解決できない引用", detail: `${references.unresolvedCount} 件` }],
        actions: [act("注と引用を読み直す", "maginalia.references.refresh")]
      };
    }
    case "properties": {
      const properties = sources.properties();
      return {
        ...(properties === null ? { message: "文書を開くと、ここに情報が出ます。" } : {}),
        rows: pairs(properties ?? []),
        actions: [act("ソースコードで直す", "maginalia.renderer.showSource")]
      };
    }
    case "record": {
      const record = sources.writingRecord();
      return {
        ...(record === null ? { message: "執筆の記録は使えません。" } : {}),
        rows: pairs(record ?? []),
        actions: [act("くわしく見る", "maginalia.writingStats.open"), act("称号を見る", "maginalia.writingStats.openTitles")]
      };
    }
    case "intake":
      return {
        message: "写真や PDF から引用を取り込み、確認する画面を、別のウィンドウで開きます。",
        rows: [],
        actions: [act("取り込む・確認する", "maginalia.shelf.openReviewer"), act("資料を取り込む…", "maginalia.knowledge.import"), act("取り込んだ資料を開く", "maginalia.knowledge.open")]
      };
    case "preflight":
      return { message: "書き出す前に、引用と注の抜けを調べます。", rows: [], actions: [act("チェックする", "maginalia.document.preflight")] };
    case "export":
      return {
        message: "PDF・Word・印刷ビューに使う設定です。",
        rows: [],
        fields: sources.exportFields("export"),
        actions: [
          act("印刷ビューで見る", "maginalia.renderer.showPrintView"),
          act("PDF に書き出す…", "maginalia.document.exportPdf"),
          act("Word に書き出す…", "maginalia.document.exportDocx"),
          act("Markdown に書き出す…", "maginalia.document.export"),
          act("書き出し前のチェック", "maginalia.document.preflight"),
          act("プリセット…", "maginalia.exportPreset.open")
        ]
      };
    case "noteFormat":
      return {
        message: "頭注はページの上、脚注はページの下に入ります。割合・文字サイズ・線は、「自分で決める」をオンにすると PDF と印刷ビューに使われます。",
        rows: [],
        fields: sources.exportFields("noteFormat"),
        actions: [act("印刷ビューで見る", "maginalia.renderer.showPrintView")]
      };
    case "screen":
      return {
        message: "色はテーマで、大きさはここで変えます。原稿の書式は変わりません。",
        rows: [],
        actions: [act("文字とボタンの大きさを切り替える", EXO_SCALE_TOGGLE_COMMAND_ID), act("配置を初期に戻す", "natural.layout.reset"), act("設定を開く", "maginalia.settings.open")]
      };
    default: {
      const mod = sources.mods().find((entry) => entry.viewId === id);
      if (mod === undefined) return { message: "この内容はもうありません。", rows: [], actions: [] };
      return { message: mod.commands.length === 0 ? "この MOD の操作はありません。" : "", rows: [], actions: mod.commands };
    }
  }
}

export interface ExoUiController extends ExoUiState {
  /** Core calls this whenever something an exo shows may have changed. */
  readonly changed: () => void;
}

export function createExoUiState(sources: ExoUiSources, schedule: (run: () => void) => void = (run) => queueMicrotask(run)): ExoUiController {
  const listeners = new Set<() => void>();
  let scheduled = false;
  const changed = (): void => {
    if (scheduled || listeners.size === 0) return;
    scheduled = true;
    schedule(() => {
      scheduled = false;
      for (const listener of [...listeners]) {
        try { listener(); } catch { /* one exo cannot break core */ }
      }
    });
  };
  return {
    changed,
    snapshot(): ExoUiSnapshot {
      const documents = sources.documents();
      const active = documents.find((document) => document.active);
      const location: ExoUiSnapshot["location"][number][] = [];
      const workdesk = sources.workdeskName();
      const project = sources.projectName();
      if (workdesk !== null) location.push({ label: workdesk, action: act("Research Table に戻る", "maginalia.workdesk.return") });
      if (project !== null) location.push({ label: project, action: act("Project の一覧", "natural.panel.show", { panel: "workspace" }) });
      if (active !== undefined) location.push({ label: active.title });
      const history = sources.history();
      const count = sources.manuscriptCount();
      return {
        documents: documents.map(({ id, title, dirty, active: isActive }) => ({ id, title, dirty, active: isActive })),
        location,
        canUndo: history.canUndo,
        canRedo: history.canRedo,
        viewMode: sources.viewMode(),
        saveStatus: sources.saveStatus(),
        shelfName: sources.shelfName(),
        attentionCount: sources.references().unresolvedCount,
        notice: sources.notice(),
        ...(count.line === undefined ? {} : { manuscriptCount: count.line, manuscriptCountParts: count.parts })
      };
    },
    panels: () => [...BUILT_IN_PANELS, ...sources.mods().map((mod) => ({ id: mod.viewId, title: mod.title }))],
    panel: (id) => panelContent(sources, id),
    fileDrag: sources.fileDrag,
    documentText: (id) => sources.documents().find((document) => document.id === id)?.text ?? null,
    contextBar: () => sources.contextBar(),
    contextMenu: () => sources.contextMenu(),
    onDidChange(listener): ExoDisposer {
      listeners.add(listener);
      return () => listeners.delete(listener);
    }
  };
}
