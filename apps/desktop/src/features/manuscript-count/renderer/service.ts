/**
 * The counter of the open document and its Project (PO 2026-12-18). It listens, waits until typing pauses, counts, and
 * offers one read-only snapshot. Everything outside is injected.
 *
 * - The text is counted 300 ms after the last change; quotations are looked up only when their markers or the Shelf change.
 * - Project files are counted by main; files that are open here are replaced by what is on screen.
 * - Pages come only from the export engine: the print view, a PDF export, or `countPages()`. Nothing is laid out by itself.
 */
import type { QuoteRef } from "@maginalia/writing-core";
import type { ExportPresentationSettings } from "../../../export-presentation-settings";
import type { ProjectDocumentType } from "../../../project-metadata";
import type { ReviewerResolutionResult } from "../../../reviewer-resolution";
import { addQuotes, countManuscriptText, genkoSheets, type ManuscriptFileCount, type ManuscriptTextCount } from "../shared/count";
import type { CountProjectManuscriptsResult, ProjectManuscriptCount } from "../shared/ipc-contract";
import { markersOnly, shownQuotes } from "../shared/quote-text";
import type { ManuscriptCountSnapshot, PageCount, ProjectCount } from "../shared/snapshot";

const TEXT_DELAY = 300;
const QUOTE_DELAY = 1_000;
const PROJECT_DELAY = 2_000;
const SYNCED_BLOCK = "<!-- maginalia:synced-block ";

export interface CountedDocument { readonly documentId: string; readonly currentText: string }
export interface OpenProjectFile extends CountedDocument { readonly fileId: string; readonly savedText: string }

export interface ManuscriptCountDeps {
  readonly getDocument: () => CountedDocument | null;
  /** The text with its synced blocks filled in; null when they cannot be. */
  readonly expand: (text: string, documentId: string) => Promise<string | null>;
  readonly resolveQuotes: (markers: string) => Promise<ReviewerResolutionResult>;
  readonly quoteTextFor: (quote: string, ref: QuoteRef) => { readonly kind: string; readonly text?: string };
  /** The open Project; null for none and for the Research Table's own files. */
  readonly getProject: () => { readonly projectId: string; readonly fileIds: readonly string[] } | null;
  readonly openFiles: () => readonly OpenProjectFile[];
  readonly countProject: (projectId: string) => Promise<CountProjectManuscriptsResult>;
  readonly getSettings: () => ExportPresentationSettings;
  readonly describeSettings: (settings: ExportPresentationSettings) => string;
  /** Lays the document out once with the export engine. */
  readonly measurePages: (document: CountedDocument, settings: ExportPresentationSettings) => Promise<number>;
}

export interface ManuscriptCountService {
  get(): ManuscriptCountSnapshot;
  onDidChange(listener: (snapshot: ManuscriptCountSnapshot) => void): () => void;
  countPages(): Promise<void>;
  /** The export engine laid this out for another reason (print view, PDF). */
  pagesKnown(document: CountedDocument, settings: ExportPresentationSettings, pages: number): void;
  /** Text, tabs, synced children or export settings changed. */
  invalidate(): void;
  shelfChanged(): void;
  projectChanged(): void;
  /** Files may have changed outside the app. */
  refreshProject(): void;
  dispose(): void;
}

interface Pages {
  readonly state: "measuring" | "ready" | "error";
  readonly text: string;
  readonly settings: string;
  readonly settingsLabel: string;
  readonly count: number | null;
  readonly message?: string;
  /** What the reader saw then: expanded text and quotations. Filled in once known for the same text. */
  signature?: string;
}

const EMPTY_TYPES: ProjectCount["byType"] = {
  body: { files: 0, main: 0 }, draft: { files: 0, main: 0 }, other: { files: 0, main: 0 }, memo: { files: 0, main: 0 }
};

export function createManuscriptCountService(deps: ManuscriptCountDeps): ManuscriptCountService {
  const listeners = new Set<(snapshot: ManuscriptCountSnapshot) => void>();
  /** What each open text comes to (the same one is asked for again and again). */
  const texts = new Map<string, ManuscriptTextCount>();
  /** null: looked up and not found. */
  let answers = new Map<string, string | null>();
  let current: { readonly documentId: string; readonly raw: string; readonly expanded: string } | null = null;
  const pages = new Map<string, Pages>();
  const savedTexts = new Map<string, string>();
  let project: { readonly projectId: string; readonly files: readonly ProjectManuscriptCount[] | null; readonly partial: boolean; readonly updating: boolean } | null = null;
  let projectFiles = "";
  let run = 0;
  let quoteRun = 0;
  let projectRun = 0;
  let disposed = false;
  const timers = new Map<string, ReturnType<typeof setTimeout>>();

  function later(name: string, ms: number, work: () => void): void {
    clearTimeout(timers.get(name));
    timers.set(name, setTimeout(() => { timers.delete(name); work(); }, ms));
  }
  const countText = (text: string): ManuscriptTextCount => {
    const count = texts.get(text) ?? countManuscriptText(text);
    texts.set(text, count);
    return count;
  };
  /** A marker not looked up yet shows nothing, but is not called missing. */
  function withQuotes(count: ManuscriptTextCount): ManuscriptFileCount {
    const result = addQuotes(count, (marker) => answers.get(marker) ?? null);
    return { ...result, unresolvedQuotes: count.quoteRefs.filter((ref) => answers.get(ref.marker) === null).length };
  }
  const settingsKey = (settings: ExportPresentationSettings): string => JSON.stringify(settings);

  function signature(): string | undefined {
    if (current === null) return undefined;
    const markers = countText(current.expanded).quoteRefs.map((ref) => ref.marker);
    return markers.every((marker) => answers.has(marker))
      ? JSON.stringify([current.expanded, markers.map((marker) => answers.get(marker))]) : undefined;
  }

  function pageCount(document: CountedDocument): PageCount {
    const settings = deps.getSettings();
    const known = pages.get(document.documentId);
    if (known === undefined) return { state: "none", count: null, stale: false, settingsLabel: deps.describeSettings(settings) };
    const now = current?.documentId === document.documentId && current.raw === document.currentText ? signature() : undefined;
    const stale = known.state === "ready" && (known.text !== document.currentText || known.settings !== settingsKey(settings)
      || (known.signature !== undefined && now !== undefined && known.signature !== now));
    return { state: known.state, count: known.count, stale, settingsLabel: known.settingsLabel, ...(known.message === undefined ? {} : { message: known.message }) };
  }

  function projectCount(): ProjectCount | null {
    if (project === null || deps.getProject()?.projectId !== project.projectId) return null;
    // Nothing to say before the first answer.
    if (project.files === null) return null;
    const open = new Map(deps.openFiles().map((file) => [file.fileId, file]));
    const byType: Record<ProjectDocumentType, { files: number; main: number }> = structuredClone(EMPTY_TYPES);
    for (const file of project.files) {
      const session = open.get(file.fileId);
      const live = session === undefined ? null : withQuotes(countText(session.currentText));
      byType[file.documentType].files += 1;
      byType[file.documentType].main += live === null ? file.body + file.quotes : live.body + live.quotes;
    }
    return { main: byType.body.main + byType.draft.main + byType.other.main, byType, updating: project.updating, partial: project.partial };
  }

  let shown: ManuscriptCountSnapshot = { file: null, project: null };
  function build(): ManuscriptCountSnapshot {
    const document = deps.getDocument();
    if (document === null || current === null || current.documentId !== document.documentId) return { file: null, project: projectCount() };
    const count = withQuotes(countText(current.expanded));
    return {
      file: {
        body: count.body, quotes: count.quotes, notes: count.notes,
        main: count.body + count.quotes, total: count.body + count.quotes + count.notes,
        quoteCount: count.quoteCount, unresolvedQuotes: count.unresolvedQuotes,
        genko: genkoSheets(count), pages: pageCount(document)
      },
      project: projectCount()
    };
  }
  function publish(): void {
    if (disposed) return;
    // A layout made for exactly this text learns what the text showed.
    if (current !== null) {
      const known = pages.get(current.documentId);
      if (known !== undefined && known.signature === undefined && known.text === current.raw) known.signature = signature();
    }
    const next = build();
    if (JSON.stringify(next) === JSON.stringify(shown)) return;
    shown = next;
    for (const listener of [...listeners]) listener(next);
  }

  function wantedMarkers(): string[] {
    const open = deps.getProject() === null ? [] : deps.openFiles().map((file) => countText(file.currentText));
    const counts = current === null ? open : [countText(current.expanded), ...open];
    return [...new Set(counts.flatMap((count) => count.quoteRefs.map((ref) => ref.marker)))];
  }
  async function lookUp(): Promise<void> {
    const markers = wantedMarkers();
    const id = ++quoteRun;
    let found: ReadonlyMap<string, string> | null = null;
    if (markers.length > 0) {
      try { found = shownQuotes(await deps.resolveQuotes(markersOnly(markers)), deps.quoteTextFor); } catch { found = null; }
    }
    if (id !== quoteRun || disposed) return;
    answers = new Map(markers.map((marker) => [marker, found?.get(marker) ?? null]));
    publish();
  }

  async function recount(): Promise<void> {
    const id = ++run;
    const document = deps.getDocument();
    if (document === null) current = null;
    else {
      const { documentId, currentText } = document;
      let expanded = currentText;
      if (currentText.includes(SYNCED_BLOCK)) {
        try { expanded = await deps.expand(currentText, documentId) ?? currentText; } catch { /* counted without the blocks */ }
        if (id !== run || disposed) return;
      }
      const fresh = current?.documentId !== documentId;
      current = { documentId, raw: currentText, expanded };
      if (wantedMarkers().some((marker) => !answers.has(marker))) later("quotes", fresh ? 0 : QUOTE_DELAY, () => void lookUp());
    }
    forgetClosed();
    publish();
  }
  function forgetClosed(): void {
    const files = deps.openFiles();
    const open = new Set(files.map((file) => file.documentId));
    const inUse = new Set([...files.map((file) => file.currentText), ...(current === null ? [] : [current.expanded])]);
    for (const text of [...texts.keys()]) if (!inUse.has(text)) texts.delete(text);
    // Saving is seen as a changed saved text.
    let saved = false;
    for (const file of files) {
      const before = savedTexts.get(file.documentId);
      if (before !== undefined && before !== file.savedText) saved = true;
      savedTexts.set(file.documentId, file.savedText);
    }
    for (const id of [...savedTexts.keys()]) if (!open.has(id)) savedTexts.delete(id);
    if (saved) refreshProject();
  }

  async function countProject(): Promise<void> {
    const wanted = deps.getProject();
    const id = ++projectRun;
    if (wanted === null) { project = null; publish(); return; }
    const before = project?.projectId === wanted.projectId ? project : null;
    project = { projectId: wanted.projectId, files: before?.files ?? null, partial: before?.partial ?? false, updating: true };
    publish();
    let result: CountProjectManuscriptsResult;
    try { result = await deps.countProject(wanted.projectId); } catch { result = { kind: "error", message: "" }; }
    if (id !== projectRun || disposed) return;
    project = result.kind === "counted"
      ? { projectId: wanted.projectId, files: result.files, partial: result.partial, updating: false }
      : { ...project, updating: false };
    publish();
  }
  function refreshProject(): void {
    if (deps.getProject() !== null) later("project", PROJECT_DELAY, () => void countProject());
  }
  function projectChanged(): void {
    const next = deps.getProject();
    const files = next === null ? "" : JSON.stringify([next.projectId, next.fileIds]);
    if (files === projectFiles) return;
    projectFiles = files;
    if (next?.projectId !== project?.projectId) later("project", 0, () => void countProject());
    else refreshProject();
  }

  return {
    get: () => shown,
    onDidChange(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    invalidate() {
      // Another document shows its number at once; typing waits for a pause.
      later("text", deps.getDocument()?.documentId === current?.documentId ? TEXT_DELAY : 0, () => void recount());
    },
    shelfChanged() {
      later("quotes", QUOTE_DELAY, () => void lookUp());
      refreshProject();
    },
    projectChanged,
    refreshProject,
    pagesKnown(document, settings, count) {
      // A layout asked for by hand is on its way and will answer for the newer text.
      if (pages.get(document.documentId)?.state === "measuring") return;
      pages.set(document.documentId, { state: "ready", count, text: document.currentText, settings: settingsKey(settings), settingsLabel: deps.describeSettings(settings) });
      publish();
    },
    async countPages() {
      const document = deps.getDocument();
      if (document === null) return;
      const settings = deps.getSettings();
      const asked: Pages = { state: "measuring", count: null, text: document.currentText, settings: settingsKey(settings), settingsLabel: deps.describeSettings(settings) };
      pages.set(document.documentId, asked);
      publish();
      let outcome: Pick<Pages, "state" | "count" | "message">;
      try {
        outcome = { state: "ready", count: await deps.measurePages(document, settings) };
      } catch (error) {
        outcome = { state: "error", count: null, message: error instanceof Error ? error.message : "組版できませんでした" };
      }
      // A newer request replaced this one.
      if (pages.get(document.documentId) !== asked) return;
      pages.set(document.documentId, { ...asked, ...outcome });
      publish();
    },
    dispose() {
      disposed = true;
      for (const timer of timers.values()) clearTimeout(timer);
      listeners.clear();
    }
  };
}
