import { buildFunctionIndex, type FunctionIndexSource } from "./function-index";

export interface FunctionIndexViewOptions {
  readonly host: HTMLElement;
  readonly source: FunctionIndexSource;
  readonly execute: (id: string) => void | Promise<void>;
  readonly onDidChange?: (listener: () => void) => () => void;
}

export interface FunctionIndexView {
  render(): void;
  dispose(): void;
}

const STYLE = ".exo-function-index details{margin:0 0 .5em}.exo-function-index button{display:block;width:100%;text-align:left}";
let nextHeadingId = 1;

export function mountFunctionIndexView(options: FunctionIndexViewOptions): FunctionIndexView {
  const { host, source, execute, onDidChange } = options;
  const doc = host.ownerDocument;
  const root = doc.createElement("section");
  root.className = "exo-function-index";
  const headingId = `exo-function-index-heading-${nextHeadingId++}`;
  root.setAttribute("aria-labelledby", headingId);
  const style = doc.createElement("style");
  style.textContent = STYLE;
  const heading = doc.createElement("h3");
  heading.id = headingId;
  heading.textContent = "機能一覧";
  const body = doc.createElement("div");
  root.append(style, heading, body);
  let lastSignature: string | null = null;

  const render = (): void => {
    const groups = buildFunctionIndex(source);
    // Same groups/ids/labels/enabled state: leave the DOM (and focus) alone.
    const signature = JSON.stringify(groups.map((g) => [g.label, g.items.map((i) => [i.id, i.label, i.enabled])]));
    if (signature === lastSignature) return;
    lastSignature = signature;
    // Remember the focused command (and group) or summary so focus survives rebuilds.
    let focusedId: string | null = null;
    let focusedGroup: string | null = null;
    for (const old of Array.from(body.querySelectorAll?.("button") ?? [])) {
      if (old === doc.activeElement) {
        focusedId = (old as HTMLElement).dataset.exoCommandId ?? null;
        focusedGroup = (old as HTMLElement).dataset.exoGroup ?? null;
      }
    }
    if (focusedId === null) {
      for (const oldSummary of Array.from(body.querySelectorAll?.("summary") ?? [])) {
        if (oldSummary === doc.activeElement) focusedGroup = (oldSummary as HTMLElement).dataset.exoGroup ?? null;
      }
    }
    // Preserve which groups the user had opened across re-renders.
    const open = new Set<string>();
    for (const details of Array.from(body.querySelectorAll?.("details[open]") ?? [])) {
      const label = (details as HTMLElement).dataset.exoGroup;
      if (label !== undefined) open.add(label);
    }
    const nodes: HTMLElement[] = [];
    for (const group of groups) {
      const details = doc.createElement("details");
      details.dataset.exoGroup = group.label;
      if (open.has(group.label)) details.setAttribute("open", "");
      const summary = doc.createElement("summary");
      summary.dataset.exoGroup = group.label;
      summary.textContent = group.label;
      details.append(summary);
      for (const item of group.items) {
        const button = doc.createElement("button");
        button.type = "button";
        button.dataset.exoCommandId = item.id;
        button.dataset.exoGroup = group.label;
        button.textContent = item.label;
        button.disabled = !item.enabled;
        button.addEventListener("click", () => { void execute(item.id); });
        details.append(button);
      }
      nodes.push(details);
    }
    body.replaceChildren(...nodes);
    if (focusedId !== null) {
      const again = Array.from(body.querySelectorAll?.("button") ?? []).find((b) => (b as HTMLElement).dataset.exoCommandId === focusedId) as HTMLButtonElement | undefined;
      if (again !== undefined && !again.disabled) {
        again.focus();
        return;
      }
    }
    if (focusedGroup !== null) {
      const summary = Array.from(body.querySelectorAll?.("summary") ?? []).find((s) => (s as HTMLElement).dataset.exoGroup === focusedGroup) as HTMLElement | undefined;
      summary?.focus();
    }
  };

  render();
  host.append(root);
  const unsubscribe = onDidChange?.(render);
  return {
    render,
    dispose() {
      unsubscribe?.();
      root.remove();
    }
  };
}
