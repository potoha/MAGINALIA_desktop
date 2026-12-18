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

export function mountFunctionIndexView(options: FunctionIndexViewOptions): FunctionIndexView {
  const { host, source, execute, onDidChange } = options;
  const doc = host.ownerDocument;
  const root = doc.createElement("section");
  root.className = "exo-function-index";
  const headingId = "exo-function-index-heading";
  root.setAttribute("aria-labelledby", headingId);
  let lastSignature: string | null = null;

  const render = (): void => {
    const groups = buildFunctionIndex(source);
    // Same groups/ids/labels/enabled state: leave the DOM (and focus) alone.
    const signature = JSON.stringify(groups.map((g) => [g.label, g.items.map((i) => [i.id, i.label, i.enabled])]));
    if (signature === lastSignature) return;
    lastSignature = signature;
    // Remember the focused command so it can be restored after the rebuild.
    let focusedId: string | null = null;
    for (const old of Array.from(root.querySelectorAll?.("button") ?? [])) {
      if (old === doc.activeElement) focusedId = (old as HTMLElement).dataset.exoCommandId ?? null;
    }
    const style = doc.createElement("style");
    style.textContent = STYLE;
    const heading = doc.createElement("h3");
    heading.id = headingId;
    heading.textContent = "機能一覧";
    const nodes: HTMLElement[] = [style, heading];
    // Preserve which groups the user had opened across re-renders.
    const open = new Set<string>();
    for (const details of Array.from(root.querySelectorAll?.("details[open]") ?? [])) {
      const label = (details as HTMLElement).dataset.exoGroup;
      if (label !== undefined) open.add(label);
    }
    for (const group of groups) {
      const details = doc.createElement("details");
      details.dataset.exoGroup = group.label;
      if (open.has(group.label)) details.setAttribute("open", "");
      const summary = doc.createElement("summary");
      summary.textContent = group.label;
      details.append(summary);
      for (const item of group.items) {
        const button = doc.createElement("button");
        button.type = "button";
        button.dataset.exoCommandId = item.id;
        button.textContent = item.label;
        button.disabled = !item.enabled;
        button.addEventListener("click", () => { void execute(item.id); });
        details.append(button);
      }
      nodes.push(details);
    }
    root.replaceChildren(...nodes);
    if (focusedId !== null) {
      const again = Array.from(root.querySelectorAll?.("button") ?? []).find((b) => (b as HTMLElement).dataset.exoCommandId === focusedId);
      (again as HTMLElement | undefined)?.focus();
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
