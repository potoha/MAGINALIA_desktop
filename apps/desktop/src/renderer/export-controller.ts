import type { DocumentState } from "@maginalia/writing-core";
import type {
  ExportFormat,
  ResolveExportRequest,
  ResolveExportResult,
  WriteExportRequest,
  WriteExportResult
} from "../export-ipc";
import {
  createExportPresentationSettings,
  DEFAULT_EXPORT_PRESENTATION_SETTINGS,
  isExportPresentationSettings,
  type ExportPresentationSettings
} from "../export-presentation-settings";
import { planExportQuoteHookItems, renderResolvedMarkdown, type ExportQuoteOverride } from "./export-renderer";
import type { ExportDocumentHookInput, ExportQuoteHookInput } from "../features/mod-manager/shared/mod-contract";
import { inlineNumberedNotes } from "../features/special-syntax/shared/numbered-notes";
import { stripRetreatForExport } from "../features/special-syntax/shared/special-syntax";
import type { ComposedMarkdownProjection } from "./synced-block";

export interface ExportControllerApi {
  resolveExport(request: ResolveExportRequest): Promise<ResolveExportResult>;
  writeExport(request: WriteExportRequest): Promise<WriteExportResult>;
}

export interface ExportWritingPort {
  getDocumentState(): (DocumentState & { readonly revision: number }) | null;
  onDocumentChange(listener: (document: DocumentState | null) => void): () => void;
}

/** 0.2.17: the MOD formatting hooks as the export sees them. A failing hook is skipped, never fatal. */
export interface ExportModHookResult<T> {
  readonly output: T;
  readonly failures: readonly { readonly modId: string; readonly message: string }[];
}

export interface ExportModHooks {
  transformQuotes(input: ExportQuoteHookInput): Promise<ExportModHookResult<ExportQuoteHookInput>>;
  transformDocument(input: ExportDocumentHookInput): Promise<ExportModHookResult<ExportDocumentHookInput>>;
}

export type ExportViewStatus = "empty" | "ready" | "exporting" | "success" | "cancelled" | "error";

export interface ExportViewState {
  readonly status: ExportViewStatus;
  readonly message: string;
  readonly enabled: boolean;
}

export interface ExportControllerView {
  setExportState(state: ExportViewState): void;
}

export interface ExportControllerOptions {
  readonly api: ExportControllerApi;
  readonly writing: ExportWritingPort;
  readonly view: ExportControllerView;
  readonly compose?: (document: ResolveExportRequest) => Promise<ComposedMarkdownProjection>;
  /** Read the current persisted UI selection when a PDF/DOCX export starts. */
  readonly getPresentationSettings?: () => ExportPresentationSettings;
  /** 0.2.17: MOD hooks (export.quote / export.document). Omitted: no MOD runs. */
  readonly modHooks?: ExportModHooks;
}

const EMPTY_STATE: ExportViewState = Object.freeze({
  status: "empty",
  message: "Open a document to export.",
  enabled: false
});

const READY_STATE: ExportViewState = Object.freeze({
  status: "ready",
  message: "Ready to export Markdown.",
  enabled: true
});

const EXPORTING_STATE: ExportViewState = Object.freeze({
  status: "exporting",
  message: "Exporting Markdown…",
  enabled: false
});

const RESOLUTION_FAILED = "Export failed. The authoring document was not changed.";
const RENDER_FAILED = "Export could not render the Markdown. The authoring document was not changed.";
const WRITE_FAILED = "Export failed. The authoring document was not changed.";
const COMPOSITION_STALE = "Synced Block sources changed during export. Start Export Markdown again.";

function copyState(state: ExportViewState): ExportViewState {
  return Object.freeze({ ...state });
}

/**
 * Coordinates the renderer-side export projection without owning editor,
 * dialog, or filesystem state.  The document snapshot is captured before
 * the first asynchronous boundary so tab changes cannot mix documents into
 * an in-flight export.
 */
export class ExportController {
  private readonly api: ExportControllerApi;
  private readonly writing: ExportWritingPort;
  private readonly view: ExportControllerView;
  private readonly compose: ((document: ResolveExportRequest) => Promise<ComposedMarkdownProjection>) | null;
  private readonly getPresentationSettings: () => ExportPresentationSettings;
  private readonly modHooks: ExportModHooks | null;
  private readonly removeDocumentListener: () => void;
  private state: ExportViewState;
  private exporting = false;

  public constructor(options: ExportControllerOptions) {
    this.api = options.api;
    this.writing = options.writing;
    this.view = options.view;
    this.compose = options.compose ?? null;
    this.modHooks = options.modHooks ?? null;
    this.getPresentationSettings = options.getPresentationSettings ?? (() => DEFAULT_EXPORT_PRESENTATION_SETTINGS);
    this.state = this.writing.getDocumentState() === null ? EMPTY_STATE : READY_STATE;
    this.removeDocumentListener = this.writing.onDocumentChange((document) => {
      // The in-flight operation intentionally keeps its original snapshot and
      // status while the user switches tabs or closes another document.
      if (this.exporting) return;
      this.setState(document === null ? EMPTY_STATE : READY_STATE);
    });
    this.view.setExportState(this.state);
  }

  public getState(): ExportViewState {
    return copyState(this.state);
  }

  public async exportMarkdown(): Promise<void> {
    return this.export("markdown");
  }

  public async exportPdf(): Promise<void> {
    return this.export("pdf");
  }

  public async exportDocx(): Promise<void> {
    return this.export("docx");
  }

  private async export(format: ExportFormat): Promise<void> {
    if (this.exporting) return;

    // Snapshot the settings with the document before asynchronous resolution.
    // A UI change during export applies to the next export, not this one.
    const currentSettings = this.readPresentationSettings();
    const presentationSettings = format === "markdown" ? undefined : currentSettings;
    // CNT-01: the citation notation applies to every format, Markdown included.
    const citationNotation = currentSettings.citationNotation;

    const document = this.writing.getDocumentState();
    if (document === null) {
      this.setState(EMPTY_STATE);
      return;
    }

    // Keep this object immutable and detached from the live DocumentSession.
    // The main process validates the same semantic snapshot before resolving.
    const snapshot: ResolveExportRequest = Object.freeze({
      documentId: document.documentId,
      revision: document.revision,
      currentText: document.currentText
    });

    this.exporting = true;
    const formatName = format === "markdown" ? "Markdown" : format.toUpperCase();
    this.setState({ ...EXPORTING_STATE, message: `Exporting ${formatName}…` });

    let composedText = snapshot.currentText;
    let compositionCurrent = (): boolean => true;
    if (this.compose !== null) {
      let projection: ComposedMarkdownProjection;
      try {
        projection = await this.compose(snapshot);
      } catch {
        this.finish({ status: "error", message: RESOLUTION_FAILED, enabled: true });
        return;
      }
      if (projection.kind === "blocked") {
        this.finish({ status: "error", message: projection.message, enabled: true });
        return;
      }
      composedText = projection.text;
      compositionCurrent = projection.isCurrent ?? compositionCurrent;
      if (!compositionCurrent()) {
        this.finish({ status: "error", message: COMPOSITION_STALE, enabled: true });
        return;
      }
    }
    // Retreated paragraphs and memos (#120) never reach any export format, and quotations inside them are
    // neither resolved nor counted.
    composedText = stripRetreatForExport(composedText);
    // Markdown keeps `[^1]` notes as written; PDF and DOCX set them like the inline ones.
    if (format !== "markdown") composedText = inlineNumberedNotes(composedText);
    const composedSnapshot: ResolveExportRequest = Object.freeze({ ...snapshot, currentText: composedText });

    let resolved: ResolveExportResult;
    try {
      resolved = await this.api.resolveExport(composedSnapshot);
    } catch {
      this.finish({
        status: "error",
        message: RESOLUTION_FAILED,
        enabled: true
      });
      return;
    }

    if (resolved.kind === "error") {
      this.finish({
        status: "error",
        message: resolved.message,
        enabled: true
      });
      return;
    }
    if (!compositionCurrent()) {
      this.finish({ status: "error", message: COMPOSITION_STALE, enabled: true });
      return;
    }

    // 0.2.17: MOD export.quote hooks see each quotation as it would be exported and may change its text or
    // citation. Any failure leaves the quotation as the core renders it.
    let modFailures = 0;
    let quoteOverrides: Map<number, ExportQuoteOverride> | undefined;
    if (this.modHooks !== null) {
      const quotes = planExportQuoteHookItems(composedSnapshot, resolved.resolution, { citationNotation });
      if (quotes.length > 0) {
        try {
          const hooked = await this.modHooks.transformQuotes(Object.freeze({ format, quotes }));
          modFailures += hooked.failures.length;
          quoteOverrides = new Map();
          for (const quote of hooked.output.quotes) {
            const original = quotes[quote.index];
            if (original === undefined) continue;
            const override: { text?: string; provenance?: string } = {};
            if (quote.text !== original.text) override.text = quote.text;
            if (quote.provenance !== original.provenance) override.provenance = quote.provenance;
            if (override.text !== undefined || override.provenance !== undefined) quoteOverrides.set(quote.index, override);
          }
        } catch {
          modFailures += 1;
          quoteOverrides = undefined;
        }
        if (!compositionCurrent()) {
          this.finish({ status: "error", message: COMPOSITION_STALE, enabled: true });
          return;
        }
      }
    }

    let rendered;
    try {
      rendered = renderResolvedMarkdown(composedSnapshot, resolved.resolution, { citationNotation, ...(quoteOverrides === undefined ? {} : { quoteOverrides }) });
    } catch {
      this.finish({
        status: "error",
        message: RENDER_FAILED,
        enabled: true
      });
      return;
    }

    if (rendered.kind === "blocked") {
      this.finish({
        status: "error",
        message: rendered.message,
        enabled: true
      });
      return;
    }
    if (!compositionCurrent()) {
      this.finish({ status: "error", message: COMPOSITION_STALE, enabled: true });
      return;
    }

    let exportedText = rendered.text;
    if (this.modHooks !== null) {
      try {
        const hooked = await this.modHooks.transformDocument(Object.freeze({ format, text: exportedText }));
        modFailures += hooked.failures.length;
        exportedText = hooked.output.text;
      } catch {
        modFailures += 1;
      }
      if (!compositionCurrent()) {
        this.finish({ status: "error", message: COMPOSITION_STALE, enabled: true });
        return;
      }
    }

    const writeRequest: WriteExportRequest = Object.freeze({
      exportId: resolved.exportId,
      documentId: snapshot.documentId,
      revision: snapshot.revision,
      text: exportedText,
      ...(format === "markdown" ? {} : {
        format,
        settings: presentationSettings ?? DEFAULT_EXPORT_PRESENTATION_SETTINGS
      })
    });

    let written: WriteExportResult;
    try {
      written = await this.api.writeExport(writeRequest);
    } catch {
      this.finish({
        status: "error",
        message: WRITE_FAILED,
        enabled: true
      });
      return;
    }

    if (written.kind === "exported") {
      this.finish({
        status: "success",
        message: `Exported ${formatName}: ${written.fileName}${modFailures > 0 ? `（MOD の整形 ${modFailures} 件は使えなかったため、元の形で書き出しました）` : ""}`,
        enabled: true
      });
    } else if (written.kind === "cancelled") {
      this.finish({
        status: "cancelled",
        message: "Export canceled.",
        enabled: true
      });
    } else {
      this.finish({
        status: "error",
        message: written.message,
        enabled: true
      });
    }
  }

  public dispose(): void {
    this.removeDocumentListener();
  }

  private readPresentationSettings(): ExportPresentationSettings {
    try {
      const settings: unknown = this.getPresentationSettings();
      return isExportPresentationSettings(settings)
        ? createExportPresentationSettings(settings)
        : DEFAULT_EXPORT_PRESENTATION_SETTINGS;
    } catch {
      return DEFAULT_EXPORT_PRESENTATION_SETTINGS;
    }
  }

  private finish(state: ExportViewState): void {
    this.exporting = false;
    // The operation used its captured snapshot, but availability after it
    // completes follows the current active session rather than the snapshot.
    const current = this.writing.getDocumentState();
    this.setState({
      ...state,
      enabled: current !== null
    });
  }

  private setState(state: ExportViewState): void {
    this.state = copyState(state);
    this.view.setExportState(this.state);
  }
}
