/** Wires the counter: its commands, the breakdown, and the line in the classic screen. */
import type { CommandRegistry } from "../../../renderer/command-registry";
import { MANUSCRIPT_COUNT_CATEGORY, MANUSCRIPT_COUNT_COMMANDS, MANUSCRIPT_COUNT_OPEN, MANUSCRIPT_COUNT_PAGES } from "../manifest";
import { countLine, countParts } from "../shared/snapshot";
import { openCountDialog } from "./count-dialog";
import { createManuscriptCountService, type ManuscriptCountDeps, type ManuscriptCountService } from "./service";
import "./manuscript-count.css";

export interface RegisterManuscriptCountDeps extends ManuscriptCountDeps {
  readonly document: Document;
  readonly commandRegistry: CommandRegistry;
  /** Where the classic screen shows the line. */
  readonly line: HTMLElement;
  readonly execute: (command: string) => void;
  readonly onDidChange: () => void;
}

export function registerManuscriptCount(deps: RegisterManuscriptCountDeps): ManuscriptCountService {
  const service = createManuscriptCountService(deps);
  let opened = false;
  const handlers: Record<string, () => Promise<void>> = {
    [MANUSCRIPT_COUNT_OPEN]: async () => {
      if (opened) return;
      opened = true;
      try {
        await openCountDialog(deps.document, {
          get: service.get,
          onDidChange: service.onDidChange,
          countPages: () => deps.execute(MANUSCRIPT_COUNT_PAGES),
          checkQuotes: () => deps.execute("maginalia.document.preflight")
        });
      } finally { opened = false; }
    },
    [MANUSCRIPT_COUNT_PAGES]: () => service.countPages()
  };
  for (const command of MANUSCRIPT_COUNT_COMMANDS) {
    deps.commandRegistry.register({ ...command, category: MANUSCRIPT_COUNT_CATEGORY, when: "editor.hasDocument" }, handlers[command.id]!);
  }
  const draw = (): void => {
    const parts = countParts(service.get());
    deps.line.hidden = parts.length === 0;
    deps.line.setAttribute("aria-label", countLine(service.get()) ?? "");
    // Kept in place, so that a press or the focus is not lost while the numbers change.
    while (deps.line.children.length > parts.length) deps.line.lastElementChild!.remove();
    parts.forEach((part, index) => {
      let button = deps.line.children[index] as HTMLButtonElement | undefined;
      if (button === undefined) {
        button = deps.document.createElement("button");
        button.type = "button";
        button.addEventListener("click", (event) => deps.execute((event.currentTarget as HTMLElement).dataset.commandId!));
        deps.line.append(button);
      }
      button.dataset.commandId = part.action.command;
      button.textContent = part.label;
      button.title = part.title ?? "";
      button.toggleAttribute("data-dim", part.dim === true);
    });
  };
  service.onDidChange(() => { draw(); deps.onDidChange(); });
  draw();
  deps.document.defaultView?.addEventListener("focus", service.refreshProject);
  return service;
}
