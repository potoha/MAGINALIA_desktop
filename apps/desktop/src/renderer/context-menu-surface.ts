import type { CommandContext } from "./command-context";
import type { CommandRegistry } from "./command-registry";
import { ContextMenuRegistry, type ResolvedContextMenuContribution } from "./context-menu-registry";

export interface ContextMenuSurfaceOptions {
  readonly menuRegistry: ContextMenuRegistry;
  readonly commandRegistry: CommandRegistry;
  readonly getContext: () => CommandContext;
  readonly onError?: (message: string) => void;
}

/** Minimal focus-safe DOM shell around declarative context-menu contributions. */
export class ContextMenuSurface {
  private readonly root: HTMLDivElement;
  private previousFocus: HTMLElement | null = null;
  private openLocation: string | null = null;

  public constructor(private readonly options: ContextMenuSurfaceOptions) {
    this.root = document.createElement("div");
    this.root.className = "workbench-context-menu";
    this.root.hidden = true;
    this.root.setAttribute("role", "menu");
    this.root.setAttribute("aria-label", "Editor actions");
    this.root.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        this.close();
      }
    });
    document.body.append(this.root);
    document.addEventListener("pointerdown", (event) => {
      if (!this.root.hidden && !this.root.contains(event.target as Node)) this.close();
    }, { capture: true });
    this.options.menuRegistry.onDidChange(() => this.refresh());
    this.options.commandRegistry.onDidChange(() => this.refresh());
  }

  public open(location: string, x: number, y: number, focus?: HTMLElement | null): void {
    this.previousFocus = focus ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    this.openLocation = location;
    this.root.style.left = `${Math.max(8, x)}px`;
    this.root.style.top = `${Math.max(8, y)}px`;
    this.root.hidden = false;
    this.render();
    this.clampToViewport(x, y);
    const first = this.root.querySelector<HTMLButtonElement>("button:not([disabled])");
    queueMicrotask(() => first?.focus());
  }

  private clampToViewport(x: number, y: number): void {
    const view = this.root.ownerDocument.defaultView;
    if (!view) return;
    // A long menu in a small window scrolls inside the window instead of running off its bottom (0.2.8 h3).
    this.root.style.maxHeight = `${Math.max(80, view.innerHeight - 16)}px`;
    this.root.style.overflowY = "auto";
    const rect = this.root.getBoundingClientRect();
    const maxLeft = Math.max(8, view.innerWidth - rect.width - 8);
    const maxTop = Math.max(8, view.innerHeight - rect.height - 8);
    this.root.style.left = `${Math.min(Math.max(8, x), maxLeft)}px`;
    this.root.style.top = `${Math.min(Math.max(8, y), maxTop)}px`;
  }

  public close(): void {
    if (this.root.hidden) return;
    this.root.hidden = true;
    this.openLocation = null;
    this.root.replaceChildren();
    this.previousFocus?.focus();
    this.previousFocus = null;
  }

  public refresh(): void {
    if (!this.root.hidden) this.render();
  }

  private render(): void {
    if (this.openLocation === null) return;
    const items = this.options.menuRegistry.list(this.openLocation, this.options.commandRegistry, this.options.getContext());
    this.root.replaceChildren();
    let previousGroup: string | undefined;
    for (const item of items) {
      if (previousGroup !== undefined && previousGroup !== (item.group ?? "")) {
        const divider = document.createElement("div");
        divider.className = "workbench-context-menu-divider";
        divider.setAttribute("role", "separator");
        this.root.append(divider);
      }
      previousGroup = item.group ?? "";
      this.root.append(this.createButton(item));
    }
    if (items.length === 0) {
      const empty = document.createElement("span");
      empty.className = "workbench-context-menu-empty";
      empty.textContent = "No actions available";
      this.root.append(empty);
    }
  }

  private createButton(item: ResolvedContextMenuContribution): HTMLButtonElement {
    const button = document.createElement("button");
    button.type = "button";
    button.setAttribute("role", "menuitem");
    button.dataset.commandId = item.command;
    button.textContent = item.title;
    button.addEventListener("click", () => {
      // Close before running: a command may open a dialog (ruby, image size) and the menu must not stay over it.
      const context = this.options.getContext();
      this.close();
      void this.options.commandRegistry.execute(item.command, context).then((result) => {
        if (result.kind === "failed") this.options.onError?.(result.error.message);
      });
    });
    return button;
  }
}
