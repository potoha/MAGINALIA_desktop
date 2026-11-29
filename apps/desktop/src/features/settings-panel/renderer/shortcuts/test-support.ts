/**
 * Test fixtures for the shortcuts categories (U7a). The DOM is the hand-made
 * fake of the U5 host tests (no jsdom in this package): real key events, IME
 * composition, native focus and layout are NOT VERIFIED by tests that use it.
 */
import { CommandRegistry, type CommandDescriptor } from "../../../../renderer/command-registry";
import { KeybindingService, type KeybindingStorage } from "../../../../renderer/keybinding-service";
import { HostFakeDocument, type HostFakeElement } from "../host/host-fake-dom";
import type { FakeElement } from "../panel/fake-dom";

/** A recorder input as the fake models it (the fake element has no typed `readOnly` / `placeholder`). */
export type FakeInput = HostFakeElement & { readOnly: boolean; placeholder: string };

export class MemoryStorage implements KeybindingStorage {
  public readonly values = new Map<string, string>();
  public failWrites = false;
  public getItem(key: string): string | null { return this.values.get(key) ?? null; }
  public setItem(key: string, value: string): void {
    if (this.failWrites) throw new Error("quota");
    this.values.set(key, value);
  }
}

export const STORAGE_KEY = "maginalia.keybindings.v1";

/** Commands (Windows defaults: save Ctrl+S, bold Ctrl+B, palette Ctrl+Shift+P; the test commands have no default). */
export const TEST_COMMANDS: readonly CommandDescriptor[] = [
  { id: "maginalia.document.save", title: "保存", category: "ファイル" },
  { id: "maginalia.editor.toggleBold", title: "太字を切り替え", category: "編集" },
  { id: "maginalia.workbench.showCommandPalette", title: "コマンドパレットを開く", category: "表示" },
  { id: "maginalia.test.alpha", title: "テスト用コマンド", category: "テスト" },
  { id: "maginalia.test.disabled", title: "文書があるときだけ", category: "テスト", when: "editor.hasDocument" },
  { id: "maginalia.test.hidden", title: "内部コマンド", visibility: "internal" }
];

export interface KeyInit {
  readonly key: string;
  readonly ctrlKey?: boolean;
  readonly altKey?: boolean;
  readonly metaKey?: boolean;
  readonly shiftKey?: boolean;
  readonly isComposing?: boolean;
}

export interface EventLog {
  prevented: boolean;
  stopped: boolean;
  stoppedImmediately: boolean;
}

/** Delivers an event to the element's own listeners (no bubbling) and reports how the handlers treated it. */
export function fire(element: FakeElement, type: string, init: Record<string, unknown> = {}): EventLog {
  const log: EventLog = { prevented: false, stopped: false, stoppedImmediately: false };
  const event = {
    type,
    target: element,
    currentTarget: element,
    ...init,
    preventDefault: () => { log.prevented = true; },
    stopPropagation: () => { log.stopped = true; },
    stopImmediatePropagation: () => { log.stopped = true; log.stoppedImmediately = true; }
  };
  for (const handler of element.listeners.get(type) ?? []) handler(event);
  return log;
}

export function press(element: FakeElement, key: string, init: Omit<KeyInit, "key"> = {}): EventLog {
  return fire(element, "keydown", { key, ...init });
}

export function createShortcutsDocument(options: { storage?: KeybindingStorage | null; commands?: readonly CommandDescriptor[] } = {}) {
  const doc = new HostFakeDocument();
  const commands = new CommandRegistry();
  for (const command of options.commands ?? TEST_COMMANDS) commands.register(command, () => undefined);
  const keybindings = new KeybindingService(commands, { platform: "windows", storage: options.storage === undefined ? null : options.storage });
  const container = doc.createElement("div");
  doc.body.append(container);
  const asDocument = doc as unknown as Document;
  const asContainer = container as unknown as HTMLElement;

  /** Moves focus like a browser would: the old element blurs, the new one focuses. */
  function focus(element: HostFakeElement): void {
    const previous = doc.activeElement as HostFakeElement | null;
    if (previous !== null && previous !== element) {
      for (const handler of previous.listeners.get("blur") ?? []) handler({ type: "blur", target: previous, currentTarget: previous });
    }
    element.focus();
  }

  const all = (predicate: (element: HostFakeElement) => boolean): HostFakeElement[] => container.findAll((e) => predicate(e as HostFakeElement)) as HostFakeElement[];
  const one = (predicate: (element: HostFakeElement) => boolean): HostFakeElement | undefined => container.find((e) => predicate(e as HostFakeElement)) as HostFakeElement | undefined;

  return {
    doc, commands, keybindings, container, asDocument, asContainer, focus, all, one,
    context: { value: {} as Record<string, boolean | string> },
    row: (commandId: string) => one((e) => e.tagName === "article" && e.dataset.commandId === commandId),
    rowIds: () => all((e) => e.tagName === "article").map((e) => e.dataset.commandId as string),
    recorder: (commandId: string) => one((e) => e.tagName === "input" && e.dataset.commandId === commandId && e.getAttribute("data-shortcut-recorder") !== null)! as FakeInput,
    button: (action: string, commandId: string) => one((e) => e.tagName === "button" && e.dataset.action === action && e.dataset.commandId === commandId),
    status: () => one((e) => e.className === "shortcuts-status")!,
    search: () => one((e) => e.tagName === "input" && e.type === "search")!
  };
}
