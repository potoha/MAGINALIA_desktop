/**
 * In-app confirmation dialog (U6, SET-05 / SET-06 / SET-01 Reviewer warning).
 * `window.confirm` is not used. The dialog is a `<dialog role="alertdialog">`:
 *
 * - initial focus is the cancel button (the safe choice);
 * - Tab / Shift+Tab cycle between the two buttons (focus trap);
 * - Esc dismisses (not an explicit cancel), and the event is stopped so it never reaches the tab strip,
 *   the panel or a shortcut recorder underneath;
 * - on close the dialog is removed and focus returns to where it was.
 *
 * Only one dialog is open at a time. A request made while another is open
 * resolves "dismissed" without showing anything, so a repeated command cannot
 * stack dialogs. Commands open this themselves, so the Command Palette cannot
 * bypass the confirmation.
 *
 * Real rendering, `showModal()` inertness and native focus behaviour are NOT
 * VERIFIED by unit tests (fake DOM only).
 */
export interface ConfirmDialogRequest {
  readonly title: string;
  readonly message: string;
  /** Explicit action label, e.g. "ユーザー設定をすべてリセット". Never a bare "OK". */
  readonly confirmLabel: string;
  readonly cancelLabel?: string;
  /** Marks the confirm button as a destructive action (data attribute for styling). */
  readonly destructive?: boolean;
  /** Where focus returns afterwards. Defaults to the element focused when the dialog opened. */
  readonly returnFocusTo?: HTMLElement | null;
}

/**
 * - `confirmed`: the confirm button.
 * - `cancelled`: the explicit cancel button (a deliberate "no").
 * - `dismissed`: Esc, the platform cancel event, `dispose()`, or a request made
 *   while another dialog was open. No choice was made; callers that need to tell
 *   "no" from "closed" (the legacy shortcut prompt) must not treat it as "no".
 *   Callers that only act on `confirmed` treat both the same.
 */
export type ConfirmDialogResult = "confirmed" | "cancelled" | "dismissed";

export interface ConfirmDialog {
  confirm(request: ConfirmDialogRequest): Promise<ConfirmDialogResult>;
  isOpen(): boolean;
  /** Cancels a pending dialog and removes it. */
  dispose(): void;
}

export interface ConfirmDialogOptions {
  /** A function is asked for each dialog: the window the person is acting in. */
  readonly document: Document | (() => Document);
  /** Where the dialog is appended. Defaults to `document.body`. */
  readonly mount?: HTMLElement;
}

export const DEFAULT_CANCEL_LABEL = "キャンセル";

interface KeyLike {
  readonly key?: string;
  readonly shiftKey?: boolean;
  preventDefault?(): void;
  stopPropagation?(): void;
}

let dialogSequence = 0;

/** `dismissIn`: the window of `doc` is going away, so a dialog open in it has to settle. */
export function createConfirmDialog(options: ConfirmDialogOptions): ConfirmDialog & { dismissIn(doc: Document): void } {
  let active: { readonly doc: Document; readonly close: (result: ConfirmDialogResult) => void } | null = null;

  function confirm(request: ConfirmDialogRequest): Promise<ConfirmDialogResult> {
    if (active !== null) return Promise.resolve("dismissed");
    const doc = typeof options.document === "function" ? options.document() : options.document;
    const mount = options.mount ?? doc.body;
    const previousFocus = request.returnFocusTo !== undefined ? request.returnFocusTo : (doc.activeElement as HTMLElement | null);
    dialogSequence += 1;
    const idBase = `settings-confirm-${dialogSequence}`;

    const dialog = doc.createElement("dialog");
    dialog.className = "settings-confirm-dialog";
    dialog.setAttribute("role", "alertdialog");
    dialog.setAttribute("aria-modal", "true");
    dialog.setAttribute("aria-labelledby", `${idBase}-title`);
    dialog.setAttribute("aria-describedby", `${idBase}-message`);

    const title = doc.createElement("h2");
    title.id = `${idBase}-title`;
    title.className = "settings-confirm-title";
    title.textContent = request.title;
    const message = doc.createElement("p");
    message.id = `${idBase}-message`;
    message.className = "settings-confirm-message";
    message.textContent = request.message;

    const actions = doc.createElement("div");
    actions.className = "settings-confirm-actions";
    const cancel = doc.createElement("button");
    cancel.type = "button";
    cancel.className = "settings-confirm-cancel";
    cancel.dataset.action = "cancel";
    cancel.textContent = request.cancelLabel ?? DEFAULT_CANCEL_LABEL;
    const accept = doc.createElement("button");
    accept.type = "button";
    accept.className = "settings-confirm-accept";
    accept.dataset.action = "confirm";
    if (request.destructive === true) accept.dataset.destructive = "true";
    accept.textContent = request.confirmLabel;
    actions.append(cancel, accept);
    dialog.append(title, message, actions);

    return new Promise<ConfirmDialogResult>((resolve) => {
      let finished = false;

      function close(result: ConfirmDialogResult): void {
        if (finished) return;
        finished = true;
        active = null;
        try {
          (dialog as HTMLDialogElement).close?.();
        } catch {
          // A dialog that was never opened modally has nothing to close.
        }
        dialog.remove();
        if (previousFocus !== null && previousFocus !== undefined && previousFocus.isConnected !== false) previousFocus.focus();
        resolve(result);
      }
      active = { doc, close };

      cancel.addEventListener("click", () => close("cancelled"));
      accept.addEventListener("click", () => close("confirmed"));
      // The platform fires `cancel` for Esc on a modal dialog; keep it from closing without our cleanup.
      dialog.addEventListener("cancel", (event: Event) => {
        (event as KeyLike).preventDefault?.();
        close("dismissed");
      });
      dialog.addEventListener("keydown", (raw: Event) => {
        const event = raw as unknown as KeyLike;
        if (event.key === "Escape") {
          event.preventDefault?.();
          event.stopPropagation?.();
          close("dismissed");
          return;
        }
        if (event.key !== "Tab") return;
        const order = [cancel, accept];
        const index = order.findIndex((button) => button === (doc.activeElement as unknown));
        const next = event.shiftKey === true
          ? order[index <= 0 ? order.length - 1 : index - 1]
          : order[index < 0 || index === order.length - 1 ? 0 : index + 1];
        event.preventDefault?.();
        event.stopPropagation?.();
        next?.focus();
      });

      mount.append(dialog);
      const modal = dialog as HTMLDialogElement;
      if (typeof modal.showModal === "function") modal.showModal();
      else dialog.setAttribute("open", "");
      cancel.focus();
    });
  }

  return {
    confirm,
    isOpen: () => active !== null,
    dismissIn(doc): void {
      if (active?.doc === doc) active.close("dismissed");
    },
    dispose(): void {
      active?.close("dismissed");
    }
  };
}
