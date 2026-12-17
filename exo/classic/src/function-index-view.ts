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
  root.setAttribute("aria-label", "機能一覧");

  const render = (): void => {
    const style = doc.createElement("style");
    style.textContent = STYLE;
    const heading = doc.createElement("h2");
    heading.textContent = "機能一覧";
    const nodes: HTMLElement[] = [style, heading];
    // Preserve which groups the user had opened across re-renders.
    const open = new Set<string>();
    for (const details of Array.from(root.querySelectorAll?.("details[open]") ?? [])) {
      const label = (details as HTMLElement).dataset.exoGroup;
      if (label !== undefined) open.add(label);
    }
    for (const group of buildFunctionIndex(source)) {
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
