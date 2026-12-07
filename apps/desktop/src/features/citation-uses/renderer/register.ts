/**
 * Composition root of 「この引用を使っている文書を探す」 and 「Project の引用一覧（出典ごと）」 (0.2.12, #46).
 * Reads the open Project's Markdown documents through the caller's reader (the same one as Synced Blocks: an open,
 * unsaved session wins over the file on disk), finds QuoteRef markers, and opens a picked place through the
 * standard Project navigation (`openFile`) before moving the cursor there. Never edits a document or a citation.
 */
import type { CommandRegistry } from "../../../renderer/command-registry";
import type { ContextMenuRegistry } from "../../../renderer/context-menu-registry";
import { findQuoteRefAt } from "../../quote-insertion/shared/plan";
import { CITATION_USES_CATEGORY, CITATION_USES_COMMANDS, CITATION_USES_MENU } from "../manifest";
import { groupBySource, scanCitations, usesOf, type CitationDocument, type CitationUse, type QuotationInfo } from "../shared/scan";
import { openCitationDialog, type CitationRow } from "./citation-dialog";
import "./citation-uses.css";

export interface CitationProjectPort {
  /** Markdown documents of the open Project. */
  documents(): readonly { readonly fileId: string; readonly displayName: string }[];
  read(document: { readonly fileId: string; readonly displayName: string }): Promise<{ readonly kind: "ok"; readonly text: string } | { readonly kind: "error" }>;
  /** Open (or activate) the document; resolves true when it is the active document afterwards. */
  open(fileId: string): Promise<boolean>;
}

export interface CitationWritingPort {
  getDocumentState(): { readonly currentText: string } | null;
  getSelection(): { readonly start: number; readonly end: number };
  revealRange(range: { readonly start: number; readonly end: number }): boolean;
}

export type QuotationResolver = (text: string) => Promise<ReadonlyMap<string, QuotationInfo> | "unavailable">;

export interface RegisterCitationUsesDeps {
  readonly document: Document;
  readonly commandRegistry: CommandRegistry;
  readonly contextMenuRegistry: ContextMenuRegistry;
  readonly writing: CitationWritingPort;
  readonly project: () => CitationProjectPort | null;
  readonly resolve?: QuotationResolver;
  readonly reportStatus: (notice: { readonly level: "info" | "warning" | "error"; readonly message: string }) => void;
}

interface Collected { readonly documents: CitationDocument[]; readonly unreadable: string[] }

async function collect(project: CitationProjectPort): Promise<Collected> {
  const documents: CitationDocument[] = [];
  const unreadable: string[] = [];
  for (const document of project.documents()) {
    const read = await project.read(document).catch(() => ({ kind: "error" as const }));
    if (read.kind === "ok") documents.push({ ...document, text: read.text });
    else unreadable.push(document.displayName);
  }
  return { documents, unreadable };
}

function unreadableProblems(unreadable: readonly string[]): string[] {
  return unreadable.map((name) => `「${name}」を読めませんでした（移動・削除されたか、Project の外です）。この文書の引用は数えていません。`);
}

function place(use: CitationUse): CitationRow<CitationUse> {
  const kind = `${use.display === "inline" ? "文中" : "段落"}${use.partial ? "・一部" : ""}`;
  return { label: `${use.displayName}　${use.line} 行目（${kind}）`, detail: use.context, value: use };
}

export function registerCitationUses(deps: RegisterCitationUsesDeps): () => void {
  let running = false;

  async function reveal(project: CitationProjectPort, use: CitationUse): Promise<void> {
    const opened = await project.open(use.fileId).catch(() => false);
    if (!opened) {
      deps.reportStatus({ level: "error", message: `「${use.displayName}」を開けませんでした。引用の記録はそのままです。` });
      return;
    }
    const text = deps.writing.getDocumentState()?.currentText ?? "";
    // The document may have changed since it was read: find the same marker again, nearest to where it was.
    const marker = (await project.read({ fileId: use.fileId, displayName: use.displayName }).catch(() => ({ kind: "error" as const })));
    const original = marker.kind === "ok" ? marker.text.slice(use.offset, use.offset + use.length) : "";
    let offset = original.length > 0 && text.slice(use.offset, use.offset + use.length) === original ? use.offset : -1;
    if (offset < 0 && original.length > 0) {
      let best = -1;
      for (let index = text.indexOf(original); index >= 0; index = text.indexOf(original, index + 1)) {
        if (best < 0 || Math.abs(index - use.offset) < Math.abs(best - use.offset)) best = index;
      }
      offset = best;
    }
    if (offset < 0 || !deps.writing.revealRange({ start: offset, end: offset + use.length })) {
      deps.reportStatus({ level: "warning", message: `「${use.displayName}」を開きましたが、引用の場所が変わっていて見つかりませんでした。` });
    }
  }

  async function guarded(task: () => Promise<void>): Promise<void> {
    if (running) return;
    running = true;
    try { await task(); } finally { running = false; }
  }

  const findUses = () => guarded(async () => {
    const project = deps.project();
    if (project === null) throw new Error("Project を開いてから実行してください。");
    const state = deps.writing.getDocumentState();
    if (state === null) throw new Error("引用のある文書を開いてから実行してください。");
    const at = findQuoteRefAt(state.currentText, deps.writing.getSelection().start);
    if (at === null) throw new Error("カーソルの行に引用（QuoteRef）がありません。引用の上で実行してください。");
    deps.reportStatus({ level: "info", message: "Project の文書から引用を探しています…" });
    const { documents, unreadable } = await collect(project);
    const uses = usesOf(scanCitations(documents), at.quoteRef.quoteId);
    const info = deps.resolve === undefined ? "unavailable" : await deps.resolve(state.currentText.slice(at.range.start, at.range.end)).catch(() => "unavailable" as const);
    const known = info === "unavailable" ? undefined : info.get(at.quoteRef.quoteId);
    const files = new Set(uses.map((use) => use.fileId)).size;
    const heading = known === undefined ? `引用 ${at.quoteRef.quoteId}` : `${known.sourceTitle}${known.page === undefined ? "" : `（${known.page}）`}`;
    const problems = unreadableProblems(unreadable);
    if (info === "unavailable") problems.push("Shelf を確かめられなかったため、出典の題名は出していません。");
    else if (known === undefined) problems.push("この引用は Shelf に見つかりません（引用の記録は消していません）。");
    deps.reportStatus({ level: "info", message: `この引用は ${files} 件の文書の ${uses.length} か所で使われています。` });
    const picked = await openCitationDialog(deps.document, {
      title: "この引用を使っている文書",
      summary: `${files} 件の文書・${uses.length} か所${known === undefined ? "" : `　「${Array.from(known.quote).slice(0, 40).join("")}${Array.from(known.quote).length > 40 ? "…" : ""}」`}`,
      sections: [{ heading, rows: uses.map(place) }],
      problems
    });
    if (picked !== null) await reveal(project, picked);
  });

  const list = () => guarded(async () => {
    const project = deps.project();
    if (project === null) throw new Error("Project を開いてから実行してください。");
    deps.reportStatus({ level: "info", message: "Project の引用を集めています…" });
    const { documents, unreadable } = await collect(project);
    const uses = scanCitations(documents);
    const problems = unreadableProblems(unreadable);
    let info: ReadonlyMap<string, QuotationInfo> = new Map();
    let unresolvedTitle: string | undefined;
    if (uses.length > 0) {
      const markers = documents.map((document) => [...document.text.matchAll(/<!-- maginalia:quote-ref v\d+ [^\n]*?-->/gu)].map((match) => match[0]).join("\n")).join("\n");
      const resolved = deps.resolve === undefined ? "unavailable" : await deps.resolve(markers).catch(() => "unavailable" as const);
      if (resolved === "unavailable") {
        problems.push("Shelf を確かめられなかったため、出典ごとにはまとめていません。");
        unresolvedTitle = "出典を確かめられなかった引用";
      } else {
        info = resolved;
      }
    }
    const groups = groupBySource(uses, info, unresolvedTitle);
    const sources = groups.filter((group) => group.sourceKey !== null).length;
    deps.reportStatus({ level: "info", message: `この Project には ${uses.length} か所の引用があります（出典 ${sources} 件）。` });
    const picked = await openCitationDialog(deps.document, {
      title: "Project の引用一覧（出典ごと）",
      summary: uses.length === 0 ? "この Project の文書には引用がありません。" : `${documents.length} 件の文書・${uses.length} か所・出典 ${sources} 件`,
      sections: groups.map((group) => ({
        heading: `${group.title}（${group.items.length} か所）`,
        ...(group.authors.length > 0 ? { note: group.authors.join("・") } : {}),
        rows: group.items.map(({ use, info: quotation }) => {
          const row = place(use);
          return quotation === undefined ? row : { ...row, detail: `「${Array.from(quotation.quote).slice(0, 30).join("")}${Array.from(quotation.quote).length > 30 ? "…" : ""}」${quotation.page === undefined ? "" : ` ${quotation.page}`}　${use.context}` };
        })
      })),
      problems
    });
    if (picked !== null) await reveal(project, picked);
  });

  const handlers: Record<string, () => Promise<void>> = { "maginalia.citations.findUses": findUses, "maginalia.citations.list": list };
  const disposers = [
    ...CITATION_USES_COMMANDS.map((command) => deps.commandRegistry.register({
      id: command.id,
      title: command.title,
      description: command.description,
      category: CITATION_USES_CATEGORY,
      keywords: command.keywords,
      when: command.when
    }, handlers[command.id]!)),
    ...CITATION_USES_MENU.map((entry) => deps.contextMenuRegistry.register(entry))
  ];
  return () => { for (const dispose of disposers.splice(0).reverse()) dispose(); };
}
