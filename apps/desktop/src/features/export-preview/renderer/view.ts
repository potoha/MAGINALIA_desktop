/**
 * Read-only view of the export preview (プレビュー = 流す表示, 印刷ビュー = ページ表示).
 *
 * Nothing in here is editable: the document is shown inside iframes and the only controls are the two
 * buttons on the bar. プレビュー は流す表示の HTML をそのまま入れた iframe（スクリプトなし）、
 * 印刷ビュー は Vivliostyle のページを読み込んだ sandbox iframe（allow-same-origin なし）で、HTML は postMessage で渡す。
 */
import type { ExportPresentationSettings } from "../../../export-presentation-settings";
import { flowDocumentHtml, summarizeExportSettings, type BuiltPreview } from "../shared/build-preview";
import type { ExportPreviewViewPort, PreviewLayout } from "./controller";

export interface ExportPreviewViewOptions {
  readonly root: HTMLElement;
  /** URL of export-preview-frame.html (next to vivliostyle-page.js). */
  readonly frameUrl: string;
  readonly onOpenSettings: () => void;
  readonly onExportPdf: () => void;
}

interface FrameStatus {
  readonly type: "maginalia-preview-status";
  readonly id: number;
  readonly state: "loading" | "complete" | "error";
  readonly pages?: number;
  readonly message?: string;
}

const LAYOUT_LABEL: Readonly<Record<PreviewLayout, string>> = { flow: "プレビュー", pages: "印刷ビュー" };

export class ExportPreviewView implements ExportPreviewViewPort {
  private readonly options: ExportPreviewViewOptions;
  private readonly summary: HTMLElement;
  private readonly status: HTMLElement;
  private readonly notice: HTMLElement;
  private readonly stage: HTMLElement;
  private frame: HTMLIFrameElement | null = null;
  private frameLayout: PreviewLayout | null = null;
  private frameReady = false;
  private pendingHtml: string | null = null;
  /** The document last given to the page frame; it is laid out again if the first try cannot be trusted. */
  private lastHtml: string | null = null;
  private stageShown = true;
  private readonly stageObserver: ResizeObserver | null;
  private renderId = 0;
  private busy = false;
  private pageStatus = "";
  private layout: PreviewLayout = "flow";
  private readonly onMessage = (event: MessageEvent): void => this.receive(event);

  public constructor(options: ExportPreviewViewOptions) {
    this.options = options;
    const root = options.root;
    root.classList.add("export-preview");
    root.replaceChildren();
    const bar = document.createElement("div");
    bar.className = "export-preview-bar";
    this.summary = document.createElement("span");
    this.summary.className = "export-preview-summary";
    this.status = document.createElement("span");
    this.status.className = "export-preview-status";
    this.status.setAttribute("role", "status");
    const settings = this.button("書き出し設定を開く", options.onOpenSettings);
    const pdf = this.button("PDF に書き出す", options.onExportPdf);
    bar.append(this.summary, this.status, settings, pdf);
    this.notice = document.createElement("div");
    this.notice.className = "export-preview-notice";
    this.notice.hidden = true;
    this.notice.setAttribute("role", "status");
    this.stage = document.createElement("div");
    this.stage.className = "export-preview-stage";
    root.append(bar, this.notice, this.stage);
    window.addEventListener("message", this.onMessage);
    this.stageObserver = typeof ResizeObserver === "function" ? new ResizeObserver(() => this.onStageSize()) : null;
    this.stageObserver?.observe(this.stage);
  }

  public dispose(): void {
    window.removeEventListener("message", this.onMessage);
    this.stageObserver?.disconnect();
  }

  public show(built: BuiltPreview, layout: PreviewLayout, settings: ExportPresentationSettings): void {
    this.layout = layout;
    this.summary.textContent = `${LAYOUT_LABEL[layout]}（読み取り専用）: ${summarizeExportSettings(settings)}`;
    if (built.issues.length > 0) {
      this.notice.hidden = false;
      this.notice.textContent = `このままでは書き出せません: ${built.issues.join("、")}`;
    } else {
      this.notice.hidden = true;
      this.notice.textContent = "";
    }
    if (layout === "flow") this.showFlow(flowDocumentHtml(built, settings));
    else this.showPages(built.html);
    this.renderStatus();
  }

  public showEmpty(message: string): void {
    this.dropFrame();
    this.notice.hidden = true;
    this.summary.textContent = "";
    const empty = document.createElement("p");
    empty.className = "export-preview-empty";
    empty.textContent = message;
    this.stage.replaceChildren(empty);
    this.busy = false;
    this.renderStatus();
  }

  public setBusy(busy: boolean): void {
    this.busy = busy;
    this.renderStatus();
  }

  private button(label: string, onClick: () => void): HTMLButtonElement {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.addEventListener("click", onClick);
    return button;
  }

  private renderStatus(): void {
    this.status.textContent = this.busy ? "更新中…" : this.layout === "pages" ? this.pageStatus : "";
  }

  private dropFrame(): void {
    this.frame?.remove();
    this.frame = null;
    this.frameLayout = null;
    this.frameReady = false;
    this.pendingHtml = null;
    this.lastHtml = null;
  }

  /** False while the view is hidden (for example behind the 設定 tab): a page frame without a size cannot lay pages out. */
  private isStageShown(): boolean {
    return this.stage.offsetWidth > 0 && this.stage.offsetHeight > 0;
  }

  private onStageSize(): void {
    const shown = this.isStageShown();
    const wasShown = this.stageShown;
    this.stageShown = shown;
    const frame = this.frame;
    if (frame === null || this.frameLayout !== "pages") return;
    if (shown && !wasShown) {
      if (this.frameReady) this.flushPages(frame);
    } else if (!shown && wasShown && this.pageStatus === "組版中…" && this.lastHtml !== null) {
      // The size went away in the middle of a layout: that layout cannot be trusted, so lay it out again once shown.
      this.pendingHtml = this.lastHtml;
    }
  }

  private ensureFrame(layout: PreviewLayout): HTMLIFrameElement {
    if (this.frame !== null && this.frameLayout === layout && this.frame.isConnected) return this.frame;
    this.dropFrame();
    const frame = document.createElement("iframe");
    frame.className = "export-preview-frame";
    frame.title = LAYOUT_LABEL[layout];
    if (layout === "flow") {
      // No script can run in it; same-origin is only so this window can keep the scroll position.
      frame.setAttribute("sandbox", "allow-same-origin");
    } else {
      frame.setAttribute("sandbox", "allow-scripts");
      frame.src = this.options.frameUrl;
    }
    this.frame = frame;
    this.frameLayout = layout;
    this.stage.replaceChildren(frame);
    return frame;
  }

  private showFlow(html: string): void {
    const hadFrame = this.frame !== null && this.frameLayout === "flow";
    const frame = this.ensureFrame("flow");
    let left = 0;
    let top = 0;
    if (hadFrame) {
      try { left = frame.contentWindow?.scrollX ?? 0; top = frame.contentWindow?.scrollY ?? 0; } catch { /* keep 0 */ }
    }
    frame.addEventListener("load", () => {
      try { frame.contentWindow?.scrollTo(left, top); } catch { /* ignore */ }
    }, { once: true });
    frame.srcdoc = html;
  }

  private showPages(html: string): void {
    const frame = this.ensureFrame("pages");
    this.pendingHtml = html;
    this.lastHtml = html;
    this.pageStatus = "組版中…";
    if (this.frameReady) this.flushPages(frame);
  }

  private flushPages(frame: HTMLIFrameElement): void {
    if (this.pendingHtml === null) return;
    // Not while hidden: a layout done without a size is wrong (extra pages, shifted text). It starts when the view is shown.
    if (!this.isStageShown()) {
      this.stageShown = false;
      return;
    }
    this.stageShown = true;
    this.renderId += 1;
    frame.contentWindow?.postMessage({ type: "maginalia-preview-render", id: this.renderId, html: this.pendingHtml }, "*");
    this.pendingHtml = null;
  }

  private receive(event: MessageEvent): void {
    const frame = this.frame;
    if (frame === null || this.frameLayout !== "pages" || event.source !== frame.contentWindow) return;
    const data = event.data as Partial<FrameStatus> | null;
    if (data === null || typeof data !== "object" || data.type !== "maginalia-preview-status") return;
    if (data.id === 0) {
      this.frameReady = true;
      this.flushPages(frame);
      return;
    }
    if (data.id !== this.renderId) return;
    if (data.state === "complete" && !this.isStageShown() && this.lastHtml !== null) {
      // It finished while hidden: lay it out again when shown.
      this.pendingHtml = this.lastHtml;
      this.pageStatus = "組版中…";
    } else if (data.state === "complete") this.pageStatus = `${data.pages ?? 0} ページ`;
    else if (data.state === "error") this.pageStatus = `組版できませんでした${data.message ? `（${data.message}）` : ""}`;
    else this.pageStatus = "組版中…";
    this.renderStatus();
  }
}
