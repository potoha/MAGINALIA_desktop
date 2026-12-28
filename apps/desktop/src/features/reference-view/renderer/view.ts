/**
 * The frame beside the manuscript (MPV-02). It is plain rendered text: there is no editor, no document session and no
 * way to save. It stands inside core's editor area, so every screen that shows the manuscript shows it too.
 */
import { failureWords, isWritingKey, NO_SOURCE, NOT_EDITABLE } from "../shared/words";
import type { ReferenceFailureCode } from "../shared/ipc-contract";

export interface ReferenceViewActions {
  readonly choose: () => void;
  readonly reload: () => void;
  readonly switchProject: () => void;
  readonly close: () => void;
  readonly openLink: (target: string) => void;
}

export interface ReferenceFrame {
  readonly element: HTMLElement;
  show(title: { readonly project: string; readonly document: string }, draw: (body: HTMLElement) => void, keepPosition: boolean): void;
  fail(title: { readonly project: string; readonly document: string }, code: ReferenceFailureCode): void;
  notice(message: string): void;
  focus(): void;
}

/** Below this width the frame stands under the manuscript instead of beside it. */
const SIDE_BY_SIDE_MIN = 640;

export function createReferenceFrame(doc: Document, actions: ReferenceViewActions): ReferenceFrame {
  const make = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] => {
    const element = doc.createElement(tag);
    element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  };
  const button = (text: string, run: () => void): HTMLButtonElement => {
    const element = make("button", "reference-view-button", text);
    element.type = "button";
    // Keeps the selection in the document, which コピー needs.
    element.addEventListener("mousedown", (event) => event.preventDefault());
    element.addEventListener("click", run);
    return element;
  };

  const element = make("aside", "reference-view");
  element.setAttribute("aria-label", "別の Project の文書（見るだけ）");
  const badge = make("span", "reference-view-badge", "見るだけ");
  const project = make("span", "reference-view-project");
  const name = make("strong", "reference-view-document");
  const title = make("div", "reference-view-title");
  title.append(badge, project, name);
  const buttons = make("div", "reference-view-buttons");
  buttons.setAttribute("role", "group");
  buttons.setAttribute("aria-label", "横の文書の操作");
  buttons.append(
    button("ほかの文書…", actions.choose), button("読み直す", actions.reload), button("選んだ所をコピー", () => { void copySelection(); }),
    button("この Project に切り替える", actions.switchProject), button("閉じる", actions.close)
  );
  const status = make("p", "reference-view-status");
  status.setAttribute("role", "status");
  const header = make("header", "reference-view-header");
  header.append(title, buttons, status);
  const body = make("div", "reference-view-body");
  body.tabIndex = 0;
  body.setAttribute("role", "document");
  element.append(header, body);

  const notice = (message: string): void => { status.textContent = message; };
  const setTitle = (words: { readonly project: string; readonly document: string }): void => {
    project.textContent = words.project;
    name.textContent = words.document;
    name.title = words.document;
    body.setAttribute("aria-label", `${words.project} の ${words.document}（見るだけ）`);
  };

  /** The selected words, when the selection is in the document. */
  function selected(): string {
    const selection = doc.getSelection();
    if (selection === null || selection.isCollapsed || selection.rangeCount === 0) return "";
    const range = selection.getRangeAt(0);
    if (!body.contains(range.startContainer)) return "";
    if (!body.contains(range.endContainer)) {
      // A triple click on the last paragraph ends just past the document, with no words from outside it.
      const beyond = range.cloneRange();
      beyond.setStart(body, body.childNodes.length);
      if (beyond.toString().trim() !== "") return "";
    }
    return selection.toString().replace(/\n+$/u, "");
  }
  async function copySelection(): Promise<void> {
    const text = selected();
    if (text === "") { notice("コピーする所を選んでから押してください。"); return; }
    await doc.defaultView?.navigator.clipboard.writeText(text);
    notice(`コピーしました。${NO_SOURCE}`);
  }

  const refuse = (event: Event): void => { event.preventDefault(); event.stopPropagation(); notice(NOT_EDITABLE); };
  element.addEventListener("copy", (event) => {
    const text = selected();
    if (text === "" || event.clipboardData === null) return;
    // Only the words: markup would bring this Project's pictures and links along.
    event.clipboardData.setData("text/plain", text);
    event.preventDefault();
    notice(`コピーしました。${NO_SOURCE}`);
  });
  body.addEventListener("keydown", (event) => {
    const link = (event.target as HTMLElement).closest<HTMLElement>("[data-internal-link-target]");
    if (link !== null && event.key === "Enter") { event.preventDefault(); actions.openLink(link.dataset.internalLinkTarget!); return; }
    if (event.target === body && isWritingKey(event)) refuse(event);
  });
  body.addEventListener("click", (event) => {
    const link = (event.target as HTMLElement).closest<HTMLElement>("[data-internal-link-target]");
    if (link !== null) actions.openLink(link.dataset.internalLinkTarget!);
  });
  for (const type of ["paste", "cut", "drop"] as const) element.addEventListener(type, refuse);
  element.addEventListener("dragover", (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (event.dataTransfer !== null) event.dataTransfer.dropEffect = "none";
  });
  // A dragged picture is a file to the manuscript, which would import it into the open Project. Words may be dragged.
  body.addEventListener("dragstart", (event) => {
    const text = selected();
    if (text === "" || event.dataTransfer === null || (event.target instanceof Element && event.target.closest("img, video, a") !== null)) { event.preventDefault(); return; }
    event.dataTransfer.clearData();
    event.dataTransfer.setData("text/plain", text);
    event.dataTransfer.effectAllowed = "copy";
  });

  return {
    element,
    show(words, draw, keepPosition) {
      const top = keepPosition ? body.scrollTop : 0;
      setTitle(words);
      notice("");
      body.replaceChildren();
      draw(body);
      for (const link of body.querySelectorAll<HTMLElement>("[data-internal-link-target]")) {
        link.tabIndex = 0;
        link.setAttribute("role", "link");
        link.title = "この枠で開く";
      }
      body.scrollTop = top;
    },
    fail(words, code) {
      setTitle(words);
      notice("");
      const message = make("p", "reference-view-failure", failureWords(code));
      message.setAttribute("role", "alert");
      body.replaceChildren(message);
    },
    notice,
    focus: () => body.focus({ preventScroll: true })
  };
}

/** Puts the frame into the editor area and keeps room for it. Returns what takes it out again. */
export function placeReferenceFrame(area: HTMLElement, frame: HTMLElement): () => void {
  area.append(frame);
  const fit = (): void => { area.dataset.referenceView = area.offsetWidth >= SIDE_BY_SIDE_MIN || area.offsetWidth === 0 ? "side" : "below"; };
  fit();
  const observer = new ResizeObserver(() => {
    area.style.setProperty("--reference-view-width", `${Math.round(area.offsetWidth * 0.45)}px`);
    area.style.setProperty("--reference-view-height", `${Math.round(area.offsetHeight * 0.45)}px`);
    fit();
  });
  observer.observe(area, { box: "border-box" });
  return () => {
    observer.disconnect();
    frame.remove();
    delete area.dataset.referenceView;
    area.style.removeProperty("--reference-view-width");
    area.style.removeProperty("--reference-view-height");
  };
}
