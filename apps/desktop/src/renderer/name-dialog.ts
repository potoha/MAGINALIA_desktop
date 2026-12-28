/**
 * A small modal form asked by core when the classic shell, whose inline fields a command would use, is not on screen
 * (natural, rescue), and wherever a command needs an answer: `window.prompt` does nothing in Electron.
 * It only ASKS: resolves with the answers, or null when cancelled. The caller does the work and reports.
 * DOM only, so it is covered by the Electron smoke rather than the node unit tests.
 */
export type NameDialogField =
  | { readonly id: string; readonly label: string; readonly value?: string; readonly maxLength?: number }
  | { readonly id: string; readonly label: string; readonly value?: string; readonly choices: readonly { readonly id: string; readonly label: string }[] };

export interface NameDialogRequest {
  readonly title: string;
  readonly note?: string;
  readonly fields: readonly NameDialogField[];
  readonly confirmLabel: string;
}

let dialogNumber = 0;

export function openNameDialog(doc: Document, request: NameDialogRequest): Promise<Readonly<Record<string, string>> | null> {
  const make = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] => {
    const element = doc.createElement(tag);
    element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  };
  const returnFocusTo = doc.activeElement as HTMLElement | null;
  const headingId = `core-name-dialog-${(dialogNumber += 1)}`;
  const dialog = make("dialog", "exo-switch-dialog core-name-dialog");
  dialog.setAttribute("aria-labelledby", headingId);
  const heading = make("h2", "exo-switch-dialog-title", request.title);
  heading.id = headingId;
  const form = make("form", "exo-switch-dialog-form");
  const inputs = request.fields.map((field) => {
    const row = make("label", "core-name-dialog-field", field.label);
    const input = "choices" in field ? make("select", "core-name-dialog-input") : make("input", "core-name-dialog-input");
    if ("choices" in field) {
      for (const choice of field.choices) {
        const option = make("option", "", choice.label);
        option.value = choice.id;
        input.append(option);
      }
    } else {
      input.setAttribute("type", "text");
      input.setAttribute("autocomplete", "off");
      input.setAttribute("maxlength", String(field.maxLength ?? 240));
      input.setAttribute("required", "");
    }
    if (field.value !== undefined) input.value = field.value;
    input.dataset.field = field.id;
    row.append(input);
    form.append(row);
    return input;
  });
  const ok = make("button", "exo-switch-dialog-button exo-switch-dialog-ok", request.confirmLabel);
  ok.type = "submit";
  const cancel = make("button", "exo-switch-dialog-button", "やめる");
  cancel.type = "button";
  const actions = make("div", "exo-switch-dialog-actions");
  actions.append(cancel, ok);
  form.append(actions);
  dialog.append(heading, ...(request.note === undefined ? [] : [make("p", "exo-switch-dialog-note", request.note)]), form);

  return new Promise((resolve) => {
    let settled = false;
    const finish = (answers: Readonly<Record<string, string>> | null): void => {
      if (settled) return;
      settled = true;
      if (dialog.open) dialog.close();
      dialog.remove();
      if (returnFocusTo?.isConnected === true) returnFocusTo.focus();
      resolve(answers);
    };
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const empty = inputs.find((input) => input.value.trim().length === 0);
      if (empty !== undefined) { empty.focus(); return; }
      finish(Object.fromEntries(inputs.map((input) => [input.dataset.field!, input.value.trim()])));
    });
    cancel.addEventListener("click", () => finish(null));
    dialog.addEventListener("close", () => finish(null));
    // Its window (one of natural's) was closed with the question open: the caller must not wait for ever.
    doc.defaultView?.addEventListener("pagehide", () => finish(null), { once: true });
    doc.body.append(dialog);
    dialog.showModal();
    const first = inputs[0];
    (first ?? ok).focus();
    if (first !== undefined && first.tagName === "INPUT") (first as HTMLInputElement).select();
  });
}

/**
 * A yes/no question in the page. Never `window.confirm`: on Windows, after its native box closes, text fields take no
 * keys until another window has had the focus (electron/electron#41603). The first line of the message is the heading.
 */
export async function askYesNo(doc: Document, message: string, confirmLabel = "OK"): Promise<boolean> {
  const [title = "", ...rest] = message.split("\n");
  const note = rest.join("\n").trim();
  return await openNameDialog(doc, { title, ...(note === "" ? {} : { note }), fields: [], confirmLabel }) !== null;
}
