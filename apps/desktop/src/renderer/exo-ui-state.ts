/**
 * exo ui state (protocol 1.1): turns what core already knows (documents, Project files, Shelf, references, Mods ...)
 * into the read-only lists an exo draws. No feature lives here: every row and button carries a command id.
 * All sources are injected, so this is testable without a DOM.
 */
import type {
  ExoAction,
  ExoDisposer,
  ExoPanelContent,
  ExoPanelInfo,
  ExoPanelRow,
  ExoUiSnapshot,
  ExoUiState
} from "@maginalia/exo-protocol";
import { EXO_SCALE_TOGGLE_COMMAND_ID } from "./exo-scale";

export interface ExoUiSources {
  readonly documents: () => readonly { readonly id: string; readonly title: string; readonly dirty: boolean; readonly text: string; readonly active: boolean }[];
  readonly workdeskName: () => string | null;
  readonly projectName: () => string | null;
  readonly files: () => readonly { readonly id: string; readonly name: string; readonly active: boolean }[];
  readonly shelf: () => { readonly query: string; readonly error: string | null; readonly results: readonly { readonly id: string; readonly quote: string; readonly title: string; readonly page?: number; readonly selected: boolean }[] } | null;
  readonly references: () => { readonly message: string; readonly unresolvedCount: number };
  readonly properties: () => readonly { readonly label: string; readonly value: string }[] | null;
  readonly writingRecord: () => readonly { readonly label: string; readonly value: string }[] | null;
  readonly mods: () => readonly { readonly viewId: string; readonly title: string; readonly commands: readonly ExoAction[] }[];
  readonly history: () => { readonly canUndo: boolean; readonly canRedo: boolean };
  readonly viewMode: () => ExoUiSnapshot["viewMode"];
  readonly saveStatus: () => string;
  readonly shelfName: () => string;
  readonly contextBar: () => readonly ExoAction[];
  readonly contextMenu: () => readonly ExoAction[];
}

const act = (label: string, command: string, args?: Record<string, string>): ExoAction =>
  args === undefined ? { label, command } : { label, command, args };

const BUILT_IN_PANELS: readonly ExoPanelInfo[] = Object.freeze([
  { id: "workspace", title: "ファイル" },
  { id: "outline", title: "見出し" },
  { id: "library", title: "本棚" },
  { id: "references", title: "注と引用" },
  { id: "properties", title: "文書の情報" },
  { id: "record", title: "執筆の記録" },
  { id: "intake", title: "取り込み・確認" },
  { id: "preflight", title: "書き出し前のチェック" },
  { id: "screen", title: "画面の設定" }
]);

/** ATX headings outside fenced code, with the 1-based line number. */
export function headingsOf(text: string): { readonly level: number; readonly title: string; readonly line: number }[] {
  const headings: { level: number; title: string; line: number }[] = [];
  let fence: string | null = null;
  text.split("\n").forEach((raw, index) => {
    const line = raw.replace(/\r$/u, "");
    const mark = /^\s{0,3}(`{3,}|~{3,})/u.exec(line)?.[1];
    if (mark !== undefined) {
      if (fence === null) fence = mark[0]!;
      else if (mark[0] === fence) fence = null;
      return;
    }
    if (fence !== null) return;
    const match = /^ {0,3}(#{1,6})\s+(.*?)\s*#*$/u.exec(line);
    if (match !== null) headings.push({ level: match[1]!.length, title: match[2]!, line: index + 1 });
  });
  return headings;
}

export function panelContent(sources: ExoUiSources, id: string): ExoPanelContent {
  const active = sources.documents().find((document) => document.active);
  const pairs = (entries: readonly { readonly label: string; readonly value: string }[]): ExoPanelRow[] =>
    entries.map((entry, index) => ({ id: `pair-${index}`, label: entry.label, detail: entry.value }));
  switch (id) {
    case "workspace": {
      const files = sources.files();
      return {
        ...(sources.projectName() === null ? { message: "Project を開くと、ここに原稿が並びます。" } : {}),
        rows: files.map((file) => ({ id: file.id, label: file.name, current: file.active, action: act("開く", "maginalia.project.openFile", { fileId: file.id }) })),
        actions: [act("Project を開く", "maginalia.project.open"), act("Workdesk へ戻る", "maginalia.workdesk.return")]
      };
    }
    case "outline": {
      const headings = active === undefined ? [] : headingsOf(active.text);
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
        actions: [act("くわしく見る", "maginalia.writingStats.open")]
      };
    }
    case "intake":
      return {
        message: "取り込み・確認の画面は、N5 で別のウィンドウになります。それまでは classic の画面で使います。",
        rows: [],
        actions: [act("画面の形を切り替える", "exo.switch")]
      };
    case "preflight":
      return { message: "書き出す前に、引用と注の抜けを調べます。", rows: [], actions: [act("チェックする", "maginalia.document.preflight")] };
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
      if (workdesk !== null) location.push({ label: workdesk, action: act("Workdesk へ戻る", "maginalia.workdesk.return") });
      if (project !== null) location.push({ label: project, action: act("Project の一覧", "natural.panel.show", { panel: "workspace" }) });
      if (active !== undefined) location.push({ label: active.title });
      const history = sources.history();
      return {
        documents: documents.map(({ id, title, dirty, active: isActive }) => ({ id, title, dirty, active: isActive })),
        location,
        canUndo: history.canUndo,
        canRedo: history.canRedo,
        viewMode: sources.viewMode(),
        saveStatus: sources.saveStatus(),
        shelfName: sources.shelfName(),
        attentionCount: sources.references().unresolvedCount
      };
    },
    panels: () => [...BUILT_IN_PANELS, ...sources.mods().map((mod) => ({ id: mod.viewId, title: mod.title }))],
    panel: (id) => panelContent(sources, id),
    documentText: (id) => sources.documents().find((document) => document.id === id)?.text ?? null,
    contextBar: () => sources.contextBar(),
    contextMenu: () => sources.contextMenu(),
    onDidChange(listener): ExoDisposer {
      listeners.add(listener);
      return () => listeners.delete(listener);
    }
  };
}
