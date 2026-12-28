/** The 配置 screen, shown both in the settings and as a dialog. Plain elements: it also lives in core's settings panel. */
import type { ExoDisposer } from "@maginalia/exo-protocol";
import { button, el } from "../ui";
import type { LayoutController } from "./controller";

const plain = (doc: Document, label: string, run: () => void, title?: string): HTMLButtonElement => {
  const item = button(doc, label, run, { tag: "button", className: "exo-natural-layout-button", ...(title === undefined ? {} : { title }) }) as HTMLButtonElement;
  item.type = "button";
  return item;
};

/** Asks for one line of text in a modal dialog; null when it was given up. */
export function askText(doc: Document, host: HTMLElement, title: string, label: string, value: string, confirmLabel: string): Promise<string | null> {
  return new Promise((resolve) => {
    const dialog = el(doc, "dialog", "exo-natural-dialog");
    dialog.setAttribute("aria-label", title);
    const form = el(doc, "form");
    form.method = "dialog";
    const field = el(doc, "label", "exo-natural-dialog-field", label);
    const input = el(doc, "input", "exo-natural-search");
    input.type = "text";
    input.maxLength = 80;
    input.required = true;
    input.value = value;
    field.append(input);
    const ok = el(doc, "button", "exo-natural-layout-button", confirmLabel);
    ok.type = "submit";
    const row = el(doc, "div", "exo-natural-dialog-actions");
    row.append(plain(doc, "やめる", () => dialog.close()), ok);
    form.append(el(doc, "h2", "exo-natural-dialog-title", title), field, row);
    let answer: string | null = null;
    form.addEventListener("submit", () => { answer = input.value; });
    dialog.addEventListener("close", () => { dialog.remove(); resolve(answer); });
    dialog.append(form);
    host.append(dialog);
    dialog.showModal();
    input.select();
  });
}

export interface LayoutManagerActions {
  /** Asks for a name and saves. */
  save(): void;
  rename(name: string): void;
}

export function mountLayoutManager(doc: Document, host: HTMLElement, layouts: LayoutController, actions: LayoutManagerActions): ExoDisposer {
  const root = el(doc, "div", "exo-natural-layouts");
  const now = el(doc, "p", "exo-natural-layouts-now");
  const list = el(doc, "ul", "exo-natural-layouts-list");
  const group = (...items: HTMLElement[]): HTMLElement => {
    const row = el(doc, "div", "exo-natural-layouts-actions");
    row.append(...items);
    return row;
  };
  // The footer is in the main window: what happens here is said here too.
  const status = el(doc, "div", "exo-natural-layouts-status");
  status.setAttribute("role", "status");
  status.hidden = true;
  root.append(
    el(doc, "p", "exo-natural-panel-message", "パネルの並べ方です。変えると Project ごとに自動で保存されます。原稿や書き出しは変わりません。"),
    now,
    group(
      plain(doc, "今の配置を保存…", actions.save),
      plain(doc, "今の配置を既定にする", () => { void layouts.makeDefault(); }, "今の配置を既定にする（配置のない Project が、この並びで開きます）"),
      plain(doc, "配置を初期に戻す", () => { void layouts.reset(); })
    ),
    group(
      plain(doc, "JSON で書き出す…", () => { void layouts.exportLayout(); }),
      plain(doc, "JSON から読み込む…", () => { void layouts.importLayout("screen"); }),
      plain(doc, "JSON を一覧に追加…", () => { void layouts.importLayout("list"); })
    ),
    status,
    list
  );
  const offNotice = layouts.onDidNotify((message, action) => {
    status.replaceChildren(el(doc, "span", "exo-natural-layouts-status-text", message),
      ...(action === undefined ? [] : [plain(doc, action.label, () => { status.hidden = true; action.run(); })]));
    status.hidden = false;
  });
  let signature = "";
  function update(): void {
    const entries = layouts.list();
    const next = JSON.stringify([entries, layouts.currentName()]);
    if (next === signature) return;
    signature = next;
    now.textContent = `今の配置: ${layouts.currentName() === "" ? "名前なし" : layouts.currentName()}`;
    list.replaceChildren(...entries.map((entry) => {
      const item = el(doc, "li", "exo-natural-layouts-row");
      item.dataset.layout = entry.name;
      if (entry.current) item.setAttribute("aria-current", "true");
      item.append(el(doc, "span", "exo-natural-layouts-name", `${entry.current ? "✓ " : ""}${entry.name}${entry.bundled ? "（同梱）" : ""}`));
      const named = (label: string, said: string, run: () => void): HTMLButtonElement => plain(doc, label, run, `「${entry.name}」${said}`);
      item.append(named("切り替える", "に切り替える", () => { void layouts.switchTo(entry.name); }));
      if (!entry.bundled) {
        item.append(
          named("名前を変える…", "の名前を変える", () => actions.rename(entry.name)),
          named("書き出す…", "を書き出す", () => { void layouts.exportLayout(entry.name); }),
          named("削除…", "を削除する", () => { void layouts.remove(entry.name); })
        );
      }
      return item;
    }));
  }
  update();
  host.append(root);
  const off = layouts.onDidChange(update);
  return () => { off(); offNotice(); root.remove(); };
}

export function openLayoutManager(doc: Document, host: HTMLElement, layouts: LayoutController, actions: LayoutManagerActions): void {
  if (host.querySelector(".exo-natural-layout-dialog") !== null) return;
  const dialog = el(doc, "dialog", "exo-natural-dialog exo-natural-layout-dialog");
  dialog.setAttribute("aria-label", "配置を管理");
  dialog.append(el(doc, "h2", "exo-natural-dialog-title", "配置を管理"));
  const dispose = mountLayoutManager(doc, dialog, layouts, actions);
  const row = el(doc, "div", "exo-natural-dialog-actions");
  row.append(plain(doc, "閉じる", () => dialog.close()));
  dialog.append(row);
  dialog.addEventListener("close", () => { dispose(); dialog.remove(); });
  host.append(dialog);
  dialog.showModal();
}
