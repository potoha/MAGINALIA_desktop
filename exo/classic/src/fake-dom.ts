/**
 * Minimal hand-made DOM for tests (vitest env is "node"; jsdom is not a dependency).
 * Same approach as apps/desktop panel tests. Real layout/focus are NOT VERIFIED by tests using it.
 */
export class FakeElement {
  public readonly children: FakeElement[] = [];
  public readonly attributes = new Map<string, string>();
  public readonly dataset: Record<string, string> = {};
  public readonly listeners = new Map<string, Array<() => void>>();
  public className = "";
  public id = "";
  public type = "";
  public disabled = false;
  public parent: FakeElement | null = null;
  public textContent = "";

  public constructor(public readonly tagName: string, public readonly ownerDocument: FakeDocument) {}

  public setAttribute(name: string, value: string): void { this.attributes.set(name, value); }
  public getAttribute(name: string): string | null { return this.attributes.get(name) ?? null; }
  public append(...nodes: FakeElement[]): void {
    for (const node of nodes) { node.parent = this; this.children.push(node); }
  }
  public replaceChildren(...nodes: FakeElement[]): void {
    for (const child of this.children) child.parent = null;
    this.children.length = 0;
    this.append(...nodes);
  }
  public focus(): void { this.ownerDocument.activeElement = this; }
  public remove(): void {
    if (!this.parent) return;
    this.parent.children.splice(this.parent.children.indexOf(this), 1);
    this.parent = null;
  }
  public addEventListener(type: string, handler: () => void): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), handler]);
  }
  /** Like a real button: a disabled element does not dispatch click. */
  public click(): void {
    if (this.disabled) return;
    for (const handler of this.listeners.get("click") ?? []) handler();
  }
  public descendants(): FakeElement[] {
    return this.children.flatMap((child) => [child, ...child.descendants()]);
  }
  public findAll(predicate: (element: FakeElement) => boolean): FakeElement[] {
    return this.descendants().filter(predicate);
  }
  /** Supports "details[open]", "button", and "summary". */
  public querySelectorAll(selector: string): FakeElement[] {
    if (selector === "button") return this.findAll((e) => e.tagName === "button");
    if (selector === "summary") return this.findAll((e) => e.tagName === "summary");
    if (selector !== "details[open]") throw new Error(`unsupported selector ${selector}`);
    return this.findAll((e) => e.tagName === "details" && e.attributes.has("open"));
  }
}

export class FakeDocument {
  public activeElement: FakeElement | null = null;
  public createElement(tag: string): FakeElement { return new FakeElement(tag, this); }
}
