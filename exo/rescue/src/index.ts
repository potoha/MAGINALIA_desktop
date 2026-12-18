import type { ExoDeactivate, ExoDisposer, ExoModule, ExoProtocol } from "@maginalia/exo-protocol";

/** Why core sent us here; core writes it to `root.dataset.exoRescueReason` before activating rescue. */
export type RescueReason = "failed" | "version" | "key" | "unknown";

export const RESCUE_SWITCH_COMMAND_ID = "exo.switch";
export const RESCUE_MODS_COMMAND_ID = "maginalia.mods.manage";

const REASON_TEXT: Readonly<Record<RescueReason, string>> = {
  failed: "選んだ画面の形を起動できなかったため、非常用の画面で開いています。",
  version: "選んだ画面の形がこのアプリの版と合わないため、非常用の画面で開いています。",
  key: "非常用の画面を呼び出す操作（Ctrl+Shift+Alt+R）が押されたため、この画面で開いています。",
  unknown: "非常用の画面で開いています。"
};

export function rescueReasonOf(value: string | undefined): RescueReason {
  return value === "failed" || value === "version" || value === "key" ? value : "unknown";
}

export function rescueReasonText(reason: RescueReason): string {
  return REASON_TEXT[reason];
}

const STYLE = `
.exo-rescue { position: fixed; inset: 0; display: flex; flex-direction: column; background: var(--color-canvas, #f4f1eb); color: var(--color-ink-primary, #24313d); font-family: "Noto Sans JP", system-ui, sans-serif; font-size: 14px; line-height: 1.5; }
.exo-rescue-header { flex: 0 0 auto; padding: 8px 12px; background: var(--color-surface-subtle, #f4f1eb); border-bottom: 1px solid var(--color-border-default, #d5cec3); }
.exo-rescue-title { margin: 0 0 2px; font-size: 15px; font-weight: 700; }
.exo-rescue-reason { margin: 0 0 8px; color: var(--color-ink-secondary, #4e5b65); }
.exo-rescue-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.exo-rescue-actions button { min-height: 32px; padding: 0 14px; border: 1px solid var(--color-border-strong, #75675a); border-radius: 6px; background: var(--color-surface-input, #fff); color: inherit; font: inherit; cursor: pointer; }
.exo-rescue-actions button:focus-visible { outline: 2px solid var(--color-focus, #273f59); outline-offset: 2px; }
.exo-rescue-status { min-height: 1.5em; margin: 6px 0 0; color: var(--color-danger, #8d2929); }
.exo-rescue-editor { flex: 1 1 auto; display: flex; flex-direction: column; min-height: 0; background: var(--color-surface, #fffdf8); }
`;

/**
 * rescue: the smallest screen that still reaches every feature. A command palette button, the document editor, and
 * two doors out: switch the screen form, and manage Mods. It uses no UI library and no theme beyond core's tokens.
 */
export const rescue: ExoModule = {
  activate(exo: ExoProtocol, root: HTMLElement): ExoDeactivate {
    const doc = root.ownerDocument;
    root.classList.add("exo-rescue");
    root.setAttribute("data-exo", "rescue");
    const reason = rescueReasonOf(root.dataset.exoRescueReason);

    const style = doc.createElement("style");
    style.textContent = STYLE;

    const header = doc.createElement("header");
    header.className = "exo-rescue-header";
    const title = doc.createElement("h1");
    title.className = "exo-rescue-title";
    title.textContent = "非常用の画面";
    const reasonLine = doc.createElement("p");
    reasonLine.className = "exo-rescue-reason";
    reasonLine.textContent = rescueReasonText(reason);

    const status = doc.createElement("p");
    status.className = "exo-rescue-status";
    status.setAttribute("role", "status");

    const run = (id: string, label: string): void => {
      status.textContent = "";
      void exo.commands.execute(id).then((result) => {
        if (result.kind === "executed") return;
        status.textContent = result.kind === "failed"
          ? `「${label}」を実行できませんでした。`
          : `「${label}」は今は使えません。`;
      });
    };
    const button = (label: string, action: () => void): HTMLButtonElement => {
      const element = doc.createElement("button");
      element.type = "button";
      element.textContent = label;
      element.addEventListener("click", action);
      return element;
    };

    const actions = doc.createElement("div");
    actions.className = "exo-rescue-actions";
    actions.append(
      button("コマンドパレットを開く", () => exo.toolkit.openPalette()),
      button("画面の形を切り替える…", () => run(RESCUE_SWITCH_COMMAND_ID, "画面の形を切り替える")),
      button("MOD 管理を開く", () => run(RESCUE_MODS_COMMAND_ID, "MOD 管理"))
    );
    header.append(title, reasonLine, actions, status);

    const editorHost = doc.createElement("div");
    editorHost.className = "exo-rescue-editor";
    editorHost.setAttribute("data-exo-editor-host", "");

    root.append(style, header, editorHost);
    let release: ExoDisposer | null = null;
    try {
      release = exo.toolkit.mountEditor(editorHost);
    } catch (error: unknown) {
      // The palette still works; say so instead of leaving a blank screen.
      status.textContent = "原稿の画面を表示できませんでした。コマンドパレットは使えます。";
      void error;
    }

    return () => {
      release?.();
      release = null;
      root.replaceChildren();
      root.classList.remove("exo-rescue");
      root.removeAttribute("data-exo");
    };
  }
};

export const activate: ExoModule["activate"] = (exo, root) => rescue.activate(exo, root);
