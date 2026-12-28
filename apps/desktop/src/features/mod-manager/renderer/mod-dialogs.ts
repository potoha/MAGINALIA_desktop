/**
 * MOD manager dialog and the small dialogs MODs may ask for (0.2.17). Feature-owned <dialog> elements;
 * Escape closes them. Nothing here touches a MOD's code: the list comes from main, and MOD questions arrive
 * already validated through ModController.
 */
import type { ModStatus } from "../../../mod-host";
import type { ModManagerActionResult } from "../shared/ipc-contract";
import { MOD_PERMISSION_LABELS, isModPermission } from "../shared/mod-contract";
import type { ModManagerPreloadApi } from "../shared/preload-api";

const STATE_LABELS: Readonly<Record<ModStatus["state"], string>> = { active: "有効", disabled: "無効", error: "エラー" };

function el<K extends keyof HTMLElementTagNameMap>(doc: Document, tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const element = doc.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function button(doc: Document, label: string, className = "mod-manager-button"): HTMLButtonElement {
  const element = el(doc, "button", className, label);
  element.type = "button";
  return element;
}

/** One-line state of a MOD for lists and pickers. Exported for tests. */
export function describeMod(mod: ModStatus): string {
  const name = mod.name ?? mod.directoryName;
  const version = mod.version === null ? "" : ` ${mod.version}`;
  return `${name}${version}（${STATE_LABELS[mod.state]}）`;
}

/** Japanese labels of the declared permissions. Exported for tests. */
export function describePermissions(mod: Pick<ModStatus, "permissions">): string {
  const permissions = (mod.permissions ?? []).filter(isModPermission);
  return permissions.length === 0 ? "権限: なし" : `権限: ${permissions.map((permission) => MOD_PERMISSION_LABELS[permission]).join("・")}`;
}

/** A modal "choose one" or "type a value" dialog, shared by MOD questions and the manager's pickers. */
export interface PromptDialogs {
  pick(request: { readonly title: string; readonly detail?: string; readonly items: readonly { readonly id: string; readonly label: string; readonly detail?: string }[] }): Promise<string | null>;
  input(request: { readonly title: string; readonly detail?: string; readonly value?: string; readonly placeholder?: string }): Promise<string | null>;
  notify(message: string): void;
  readonly element: HTMLDialogElement;
}

export function createPromptDialogs(doc: Document): PromptDialogs {
  const dialog = el(doc, "dialog", "mod-prompt-dialog");
  dialog.id = "mod-prompt-dialog";
  dialog.setAttribute("aria-labelledby", "mod-prompt-title");
  doc.body.append(dialog);
  let settle: ((value: string | null) => void) | null = null;
  const finish = (value: string | null): void => {
    const current = settle;
    settle = null;
    if (dialog.open) dialog.close();
    current?.(value);
  };
  dialog.addEventListener("close", () => finish(null));
  dialog.addEventListener("cancel", (event) => { event.preventDefault(); finish(null); });

  const show = (title: string, detail: string | undefined, body: HTMLElement[], actions: HTMLElement[]): Promise<string | null> => {
    finish(null); // a newer question replaces an unanswered one
    dialog.replaceChildren();
    const heading = el(doc, "h2", "mod-prompt-title", title);
    heading.id = "mod-prompt-title";
    dialog.append(heading);
    if (detail !== undefined) dialog.append(el(doc, "p", "mod-prompt-detail", detail));
    dialog.append(...body);
    const row = el(doc, "div", "mod-prompt-actions");
    row.append(...actions);
    dialog.append(row);
    return new Promise((resolve) => {
      settle = resolve;
      if (!dialog.open) dialog.showModal();
      (dialog.querySelector<HTMLElement>("input, .mod-prompt-items button") ?? actions[0])?.focus();
    });
  };

  const notice = el(doc, "div", "mod-notice");
  notice.setAttribute("role", "status");
  notice.setAttribute("aria-live", "polite");
  notice.hidden = true;
  doc.body.append(notice);
  let noticeTimer = 0;

  return {
    element: dialog,
    pick(request) {
      const list = el(doc, "ul", "mod-prompt-items");
      list.setAttribute("aria-label", request.title);
      for (const item of request.items) {
        const entry = el(doc, "li");
        const choose = button(doc, item.detail === undefined ? item.label : `${item.label} — ${item.detail}`, "mod-prompt-item");
        choose.dataset.itemId = item.id;
        choose.addEventListener("click", () => finish(item.id));
        entry.append(choose);
        list.append(entry);
      }
      const cancel = button(doc, "やめる");
      cancel.addEventListener("click", () => finish(null));
      return show(request.title, request.detail, [list], [cancel]);
    },
    input(request) {
      const field = el(doc, "input", "mod-prompt-input");
      field.type = "text";
      field.value = request.value ?? "";
      field.setAttribute("aria-label", request.title);
      if (request.placeholder !== undefined) field.placeholder = request.placeholder;
      const ok = button(doc, "OK");
      const cancel = button(doc, "やめる");
      ok.addEventListener("click", () => finish(field.value));
      cancel.addEventListener("click", () => finish(null));
      field.addEventListener("keydown", (event) => {
        if (event.key === "Enter" && !event.isComposing) { event.preventDefault(); finish(field.value); }
      });
      return show(request.title, request.detail, [field], [ok, cancel]);
    },
    notify(message) {
      notice.textContent = message;
      notice.hidden = false;
      const view = doc.defaultView;
      if (noticeTimer > 0) view?.clearTimeout(noticeTimer);
      noticeTimer = view?.setTimeout(() => { notice.hidden = true; noticeTimer = 0; }, 6000) ?? 0;
    }
  };
}

export interface ModManagerDialogDeps {
  readonly document: Document;
  readonly api: ModManagerPreloadApi;
  readonly prompts: PromptDialogs;
  /** Refresh the renderer's MOD snapshot (palette commands) after a change in main. */
  readonly refresh: () => Promise<void>;
  readonly openFolder: () => Promise<void>;
  readonly reload: () => Promise<void>;
  readonly reportStatus: (notice: { level: "info" | "error"; message: string }) => void;
}

export interface ModManagerDialog {
  open(): Promise<void>;
  install(source: "folder" | "zip"): Promise<void>;
  toggle(): Promise<void>;
  remove(): Promise<void>;
  /** The manager without a dialog, made in `host.ownerDocument` (a window of its own). */
  mount(host: HTMLElement): () => void;
  /** Reads the list again for the mounted managers. */
  refreshViews(): Promise<void>;
  readonly element: HTMLDialogElement;
}

/** The manager's content in one document. `list` is read by `load`; `show` draws a list another action returned. */
function createModManagerView(deps: ModManagerDialogDeps, doc: Document) {
  const root = el(doc, "div", "mod-manager-view");
  const header = el(doc, "div", "mod-manager-header");
  const title = el(doc, "h2", "mod-manager-title", "MOD");
  title.id = "mod-manager-title";
  header.append(title);
  const intro = el(doc, "p", "mod-manager-intro", "MOD は MAGINALIA にコマンドや書き出しの整形を足すプログラムです。信頼できる MOD だけを導入してください。無効にした MOD は動きません。削除するとフォルダをごみ箱へ移します。");
  const actions = el(doc, "div", "mod-manager-actions");
  const installFolder = button(doc, "フォルダから導入…");
  const installZip = button(doc, "ZIP から導入…");
  const openFolder = button(doc, "Mods フォルダを開く");
  const reload = button(doc, "再読み込み");
  actions.append(installFolder, installZip, openFolder, reload);
  const status = el(doc, "p", "mod-manager-status");
  status.setAttribute("role", "status");
  status.setAttribute("aria-live", "polite");
  const list = el(doc, "ul", "mod-manager-list");
  list.setAttribute("aria-label", "導入した MOD");
  root.append(header, intro, actions, status, list);

  let mods: readonly ModStatus[] = [];

  const render = (): void => {
    list.replaceChildren();
    if (mods.length === 0) {
      list.append(el(doc, "li", "mod-manager-empty", "MOD はまだありません。"));
      return;
    }
    for (const mod of mods) {
      const row = el(doc, "li", "mod-manager-row");
      row.dataset.state = mod.state;
      if (mod.id !== null) row.dataset.modId = mod.id;
      const name = el(doc, "div", "mod-manager-name", mod.name ?? mod.directoryName);
      const meta = el(doc, "div", "mod-manager-meta",
        [mod.version === null ? null : `版 ${mod.version}`, `状態: ${STATE_LABELS[mod.state]}`, mod.id ?? `フォルダ ${mod.directoryName}`, describePermissions(mod)]
          .filter((part): part is string => part !== null).join(" ・ "));
      row.append(name, meta);
      if (mod.description !== undefined) row.append(el(doc, "div", "mod-manager-meta", mod.description));
      if (mod.error !== undefined) row.append(el(doc, "div", "mod-manager-error", `エラー: ${mod.error}`));
      if (mod.id !== null) {
        const rowActions = el(doc, "div", "mod-manager-row-actions");
        const toggle = button(doc, mod.state === "disabled" ? "有効にする" : "無効にする");
        toggle.dataset.action = "toggle";
        const modId = mod.id;
        toggle.addEventListener("click", () => void act(deps.api.setEnabled(modId, mod.state === "disabled")));
        const remove = button(doc, "削除…");
        remove.dataset.action = "remove";
        remove.addEventListener("click", () => void act(deps.api.remove(modId)));
        rowActions.append(toggle, remove);
        row.append(rowActions);
      }
      list.append(row);
    }
  };

  const load = async (): Promise<void> => {
    const result = await deps.api.list();
    if (result.kind === "error") {
      status.textContent = result.message;
      return;
    }
    mods = result.mods;
    if (result.error !== undefined) status.textContent = result.error;
    render();
  };

  const setBusy = (busy: boolean): void => {
    for (const control of root.querySelectorAll<HTMLButtonElement>("button")) control.disabled = busy;
  };

  const act = async (pending: Promise<ModManagerActionResult>): Promise<void> => {
    setBusy(true);
    try {
      const result = await pending;
      if (result.kind === "cancelled") return;
      if (result.kind === "error") {
        status.textContent = result.message;
        deps.reportStatus({ level: "error", message: result.message });
        return;
      }
      mods = result.mods;
      status.textContent = result.message;
      deps.reportStatus({ level: "info", message: result.message });
      render();
      await deps.refresh();
    } catch {
      status.textContent = "MOD の操作を完了できませんでした。";
    } finally {
      setBusy(false);
    }
  };

  installFolder.addEventListener("click", () => void act(deps.api.install("folder")));
  installZip.addEventListener("click", () => void act(deps.api.install("zip")));
  openFolder.addEventListener("click", () => void deps.openFolder());
  reload.addEventListener("click", () => void (async () => { await deps.reload(); await load(); })());

  return {
    root,
    header,
    load,
    clearStatus(): void { status.textContent = ""; },
    show(next: readonly ModStatus[]): void {
      mods = next;
      render();
    }
  };
}

export function createModManagerDialog(deps: ModManagerDialogDeps): ModManagerDialog {
  const doc = deps.document;
  const dialog = el(doc, "dialog", "mod-manager-dialog");
  dialog.id = "mod-manager-dialog";
  dialog.setAttribute("aria-labelledby", "mod-manager-title");
  const own = createModManagerView(deps, doc);
  const close = button(doc, "閉じる");
  own.header.append(close);
  dialog.append(own.root);
  doc.body.append(dialog);
  close.addEventListener("click", () => dialog.close());
  const mounted = new Set<ReturnType<typeof createModManagerView>>();

  const pickMod = async (titleText: string, filter: (mod: ModStatus) => boolean): Promise<string | null> => {
    const result = await deps.api.list();
    if (result.kind === "error") {
      deps.reportStatus({ level: "error", message: result.message });
      return null;
    }
    const candidates = result.mods.filter((mod) => mod.id !== null && filter(mod));
    if (candidates.length === 0) {
      deps.reportStatus({ level: "info", message: "対象になる MOD がありません。" });
      return null;
    }
    return deps.prompts.pick({
      title: titleText,
      items: candidates.map((mod) => ({ id: mod.id!, label: describeMod(mod), ...(mod.description === undefined ? {} : { detail: mod.description }) }))
    });
  };

  const runStandalone = async (pending: Promise<ModManagerActionResult>): Promise<void> => {
    const result = await pending;
    if (result.kind === "cancelled") return;
    deps.reportStatus(result.kind === "error" ? { level: "error", message: result.message } : { level: "info", message: result.message });
    if (result.kind === "done") {
      for (const view of [own, ...mounted]) view.show(result.mods);
      await deps.refresh();
    }
  };

  return {
    element: dialog,
    async open() {
      own.clearStatus();
      if (!dialog.open) dialog.showModal();
      await own.load();
    },
    mount(host) {
      const view = createModManagerView(deps, host.ownerDocument);
      mounted.add(view);
      host.append(view.root);
      void view.load().catch(() => undefined);
      return () => {
        mounted.delete(view);
        view.root.remove();
      };
    },
    async refreshViews() {
      for (const view of mounted) await view.load();
    },
    install: (source) => runStandalone(deps.api.install(source)),
    async toggle() {
      const modId = await pickMod("有効・無効を切り替える MOD", () => true);
      if (modId === null) return;
      const listed = await deps.api.list();
      const mod = listed.kind === "ok" ? listed.mods.find((entry) => entry.id === modId) : undefined;
      if (mod === undefined) return;
      await runStandalone(deps.api.setEnabled(modId, mod.state === "disabled"));
    },
    async remove() {
      const modId = await pickMod("削除する MOD", () => true);
      if (modId === null) return;
      await runStandalone(deps.api.remove(modId));
    }
  };
}
