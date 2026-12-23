import { matchesWhen, type CommandContext } from "./command-context";
import type { CommandRegistry } from "./command-registry";

export interface UtilityBarContribution {
  readonly id: string;
  readonly command: string;
  readonly group: string;
  readonly label: string;
  readonly title?: string;
  readonly when?: string;
  readonly order?: number;
}

export interface UtilityBarOptions {
  readonly root: HTMLElement;
  readonly commandRegistry: CommandRegistry;
  readonly getContext: () => CommandContext;
  readonly onError?: (message: string) => void;
}

/** 0.2.8 (#160): accessible names for toolbar groups, contributed by the insertion UI. */
export type UtilityGroupLabeler = (group: string) => string | undefined;

/**
 * Compact, contribution-ID based command surface.  It owns no editing logic:
 * every click routes through CommandRegistry.execute().
 */
export class UtilityBar {
  private readonly contributions = new Map<string, UtilityBarContribution>();
  private readonly groups = new Map<string, HTMLSpanElement>();
  private groupLabeler: UtilityGroupLabeler = () => undefined;

  public constructor(private readonly options: UtilityBarOptions) {
    this.options.root.classList.add("editor-utility-bar");
    this.options.root.setAttribute("aria-label", "Editor commands");
    // 0.2.8: one Tab stop; arrow keys move between commands (WAI-ARIA toolbar pattern).
    this.options.root.setAttribute("role", "toolbar");
    this.options.root.addEventListener("keydown", (event) => this.onKeyDown(event));
    this.options.commandRegistry.onDidChange(() => this.render());
  }

  public setAccessibleName(name: string): void { this.options.root.setAttribute("aria-label", name); }

  public setGroupLabeler(labeler: UtilityGroupLabeler): () => void {
    this.groupLabeler = labeler;
    this.render();
    return () => { if (this.groupLabeler === labeler) { this.groupLabeler = () => undefined; this.render(); } };
  }

  private buttons(): HTMLButtonElement[] {
    return [...this.options.root.querySelectorAll<HTMLButtonElement>("button.editor-utility-command")];
  }

  private onKeyDown(event: KeyboardEvent): void {
    const buttons = this.buttons();
    const index = buttons.indexOf(event.target as HTMLButtonElement);
    if (index < 0) return;
    const next = event.key === "ArrowRight" ? index + 1 : event.key === "ArrowLeft" ? index - 1
      : event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : null;
    if (next === null) return;
    event.preventDefault();
    const target = buttons[(next + buttons.length) % buttons.length]!;
    for (const button of buttons) button.tabIndex = button === target ? 0 : -1;
    target.focus();
  }

  public register(contribution: UtilityBarContribution): () => void {
    if (!/^[-a-z0-9.]+$/iu.test(contribution.id) || !/^[-a-z0-9.]+$/iu.test(contribution.command)) {
      throw new Error("Invalid utility bar contribution.");
    }
    if (this.contributions.has(contribution.id)) throw new Error(`Utility bar contribution already registered: ${contribution.id}`);
    this.contributions.set(contribution.id, Object.freeze({ ...contribution }));
    this.render();
    return () => {
      if (this.contributions.delete(contribution.id)) this.render();
    };
  }

  public refresh(): void { this.render(); }

  /** The entries usable right now, in display order (also what an exo's context bar offers). */
  public visibleEntries(): readonly UtilityBarContribution[] {
    const context = this.options.getContext();
    return [...this.contributions.values()]
      .filter((entry) => matchesWhen(context, entry.when))
      .filter((entry) => {
        const command = this.options.commandRegistry.get(entry.command);
        return command !== null && matchesWhen(context, command.when);
      })
      .sort((left, right) => left.group.localeCompare(right.group)
        || (left.order ?? 0) - (right.order ?? 0)
        || left.id.localeCompare(right.id));
  }

  private render(): void {
    const entries = this.visibleEntries();
    const focused = (this.options.root.ownerDocument.activeElement as HTMLElement | null)?.dataset?.utilityContribution;
    this.options.root.replaceChildren();
    this.groups.clear();
    for (const entry of entries) {
      let group = this.groups.get(entry.group);
      if (group === undefined) {
        group = document.createElement("span");
        group.className = "editor-utility-group";
        group.dataset.utilityGroup = entry.group;
        group.setAttribute("role", "group");
        const groupName = this.groupLabeler(entry.group);
        if (groupName !== undefined) group.setAttribute("aria-label", groupName);
        this.groups.set(entry.group, group);
        this.options.root.append(group);
      }
      const button = document.createElement("button");
      button.type = "button";
      button.className = "editor-utility-command";
      button.dataset.utilityContribution = entry.id;
      button.dataset.commandId = entry.command;
      button.textContent = entry.label;
      button.setAttribute("aria-label", entry.title ?? entry.label);
      button.title = entry.title ?? entry.label;
      button.addEventListener("click", () => {
        void this.options.commandRegistry.execute(entry.command, this.options.getContext()).then((result) => {
          if (result.kind === "failed") this.options.onError?.(result.error.message);
        });
      });
      group.append(button);
    }
    const buttons = this.buttons();
    const keep = buttons.find((button) => button.dataset.utilityContribution === focused);
    buttons.forEach((button, index) => { button.tabIndex = (keep === undefined ? index === 0 : button === keep) ? 0 : -1; });
    keep?.focus();
  }
}
