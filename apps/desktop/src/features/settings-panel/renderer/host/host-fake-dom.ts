/**
 * Fake DOM for the tab host tests (U5). It extends the U4 fake (panel/fake-dom.ts)
 * with what a tab strip needs: parent links, removal, classList, `hidden`,
 * bubbling clicks, focus that follows removal and hidden ancestors, document
 * level focusin, and a microtask-delivered childList MutationObserver.
 *
 * It is a model, not a browser. Layout, painting, CSS, native focus rings and
 * the real MutationObserver timing are NOT VERIFIED by tests that use it.
 */
import { FakeDocument, FakeElement } from "../panel/fake-dom";

export class FakeMutationObserver {
  public deliveries = 0;
  private readonly targets = new Set<HostFakeElement>();
  private scheduled = false;

  public constructor(private readonly callback: () => void) {}

  public observe(target: unknown, _options?: unknown): void {
    const element = target as HostFakeElement;
    this.targets.add(element);
    element.observers.add(this);
  }

  public disconnect(): void {
    for (const target of this.targets) target.observers.delete(this);
    this.targets.clear();
  }

  /** Called by a mutation; delivery is a microtask, like the platform observer. */
  public queue(): void {
    if (this.scheduled) return;
    this.scheduled = true;
    queueMicrotask(() => {
      this.scheduled = false;
      if (this.targets.size === 0) return;
      this.deliveries += 1;
      this.callback();
    });
  }
}

export interface FakeClassList {
  add(...names: string[]): void;
  remove(...names: string[]): void;
  contains(name: string): boolean;
  toggle(name: string, force?: boolean): boolean;
}

export class HostFakeElement extends FakeElement {
  public hidden = false;
  public readonly observers = new Set<FakeMutationObserver>();
  public readonly classList: FakeClassList;

  public constructor(tagName: string, private readonly hostDoc: HostFakeDocument) {
    super(tagName, hostDoc);
    const names = (): string[] => this.className.split(/\s+/u).filter((name) => name.length > 0);
    const write = (next: string[]): void => { this.className = next.join(" "); };
    this.classList = {
      add: (...added) => write([...new Set([...names(), ...added])]),
      remove: (...removed) => write(names().filter((name) => !removed.includes(name))),
      contains: (name) => names().includes(name),
      toggle: (name, force) => {
        const next = force ?? !names().includes(name);
        write(next ? [...new Set([...names(), name])] : names().filter((entry) => entry !== name));
        return next;
      }
    };
  }

  public get parentElement(): HostFakeElement | null {
    return this.parent as HostFakeElement | null;
  }

  public get isConnected(): boolean {
    let node: HostFakeElement | null = this;
    while (node.parentElement !== null) node = node.parentElement;
    return node === this.hostDoc.documentElement;
  }

  public contains(other: HostFakeElement | null): boolean {
    for (let node = other; node !== null; node = node.parentElement) if (node === this) return true;
    return false;
  }

  public hasAttribute(name: string): boolean {
    return this.attributes.has(name);
  }

  public removeEventListener(type: string, handler: (event: unknown) => void): void {
    this.listeners.set(type, (this.listeners.get(type) ?? []).filter((entry) => entry !== handler));
  }

  public notify(): void {
    for (const observer of this.observers) observer.queue();
  }

  public override append(...nodes: FakeElement[]): void {
    for (const node of nodes) (node as HostFakeElement).detach(false);
    super.append(...nodes);
    this.notify();
  }

  public override replaceChildren(...nodes: FakeElement[]): void {
    for (const child of this.children) this.hostDoc.dropFocusWithin(child as HostFakeElement);
    for (const node of nodes) (node as HostFakeElement).detach(false);
    super.replaceChildren(...nodes);
    this.notify();
  }

  public remove(): void {
    this.detach(true);
  }

  private detach(notifyParent: boolean): void {
    const parent = this.parentElement;
    if (parent === null) return;
    this.hostDoc.dropFocusWithin(this);
    parent.children.splice(parent.children.indexOf(this), 1);
    this.parent = null;
    if (notifyParent) parent.notify();
  }

  /** Dispatches to this node and its ancestors, like a bubbling DOM event. */
  public fire(type: string, target: HostFakeElement = this): void {
    let stopped = false;
    const event = { type, target, currentTarget: this as HostFakeElement, stopPropagation: () => { stopped = true; } };
    for (let node: HostFakeElement | null = this; node !== null && !stopped; node = node.parentElement) {
      event.currentTarget = node;
      for (const handler of node.listeners.get(type) ?? []) handler(event);
    }
  }

  public override click(): void {
    if (this.disabled) return;
    this.fire("click");
  }

  /** Like a browser, focus is refused for disabled elements and for anything inside a hidden ancestor. */
  public override focus(): void {
    if (this.disabled) return;
    for (let node: HostFakeElement | null = this; node !== null; node = node.parentElement) if (node.hidden) return;
    if (!this.isConnected) return;
    super.focus();
    for (const handler of this.listeners.get("focus") ?? []) handler({ type: "focus", target: this, currentTarget: this });
    this.hostDoc.emit("focusin", this);
  }
}

export class HostFakeDocument extends FakeDocument {
  public readonly body: HostFakeElement;
  public readonly head: HostFakeElement;
  public readonly documentElement: HostFakeElement;
  private readonly handlers = new Map<string, Array<(event: unknown) => void>>();

  public constructor() {
    super();
    this.documentElement = new HostFakeElement("html", this);
    this.head = new HostFakeElement("head", this);
    this.body = new HostFakeElement("body", this);
    this.documentElement.append(this.head, this.body);
  }

  public override createElement(tag: string): HostFakeElement {
    return new HostFakeElement(tag, this);
  }

  public getElementById(id: string): HostFakeElement | null {
    return (this.body.find((element) => element.id === id) as HostFakeElement | undefined) ?? null;
  }

  public addEventListener(type: string, handler: (event: unknown) => void): void {
    this.handlers.set(type, [...(this.handlers.get(type) ?? []), handler]);
  }

  public removeEventListener(type: string, handler: (event: unknown) => void): void {
    this.handlers.set(type, (this.handlers.get(type) ?? []).filter((entry) => entry !== handler));
  }

  public listenerCount(type: string): number {
    return (this.handlers.get(type) ?? []).length;
  }

  public emit(type: string, target: HostFakeElement): void {
    for (const handler of this.handlers.get(type) ?? []) handler({ type, target });
  }

  /** Removing the focused node leaves the document without a focused element (the platform moves it to the body). */
  public dropFocusWithin(root: HostFakeElement): void {
    if (this.activeElement !== null && root.contains(this.activeElement as HostFakeElement)) this.activeElement = null;
  }
}
