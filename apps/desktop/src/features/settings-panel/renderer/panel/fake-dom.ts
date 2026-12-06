/**
 * Minimal hand-made DOM for panel tests. The vitest environment is "node" and
 * jsdom is not a dependency (same approach as renderer/collector-wizard-panel.test.ts).
 * It implements only what panel-view.ts touches; real layout, focus rings and
 * scrolling are NOT VERIFIED by tests that use it.
 */
export class FakeElement {
  public readonly children: FakeElement[] = [];
  public readonly attributes = new Map<string, string>();
  public readonly dataset: Record<string, string> = {};
  public readonly listeners = new Map<string, Array<(event: unknown) => void>>();
  public className = "";
  public id = "";
  public type = "";
  public value = "";
  public min = "";
  public max = "";
  public step = "";
  public htmlFor = "";
  public disabled = false;
  public parent: FakeElement | null = null;
  public scrolledIntoView = 0;
  private ownText = "";

  public constructor(public readonly tagName: string, private readonly doc: FakeDocument) {}

  public get textContent(): string {
    return this.ownText + this.children.map((child) => child.textContent).join("");
  }
  public set textContent(value: string) {
    this.children.length = 0;
    this.ownText = value;
  }
  public setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }
  public getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }
  /** Names passed to removeAttribute, so tests can tell "removed" from "set to empty". */
  public readonly removedAttributes: string[] = [];
  public removeAttribute(name: string): void {
    this.removedAttributes.push(name);
    this.attributes.delete(name);
    if (name === "id") this.id = "";
  }
  public append(...nodes: FakeElement[]): void {
    for (const node of nodes) {
      node.parent = this;
      this.children.push(node);
    }
  }
  public replaceChildren(...nodes: FakeElement[]): void {
    for (const child of this.children) child.parent = null;
    this.children.length = 0;
    this.ownText = "";
    this.append(...nodes);
  }
  public addEventListener(type: string, handler: (event: unknown) => void): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), handler]);
  }
  public dispatch(type: string): void {
    if (this.disabled) return;
    for (const handler of this.listeners.get(type) ?? []) handler({ type, currentTarget: this });
  }
  public click(): void {
    this.dispatch("click");
  }
  /** Sets the value then fires `change`, like a committed edit. */
  public edit(value: string): void {
    this.value = value;
    this.dispatch("change");
  }
  public focus(): void {
    if (!this.disabled) this.doc.activeElement = this;
  }
  public scrollIntoView(): void {
    this.scrolledIntoView += 1;
  }
  public descendants(): FakeElement[] {
    return this.children.flatMap((child) => [child, ...child.descendants()]);
  }
  public find(predicate: (element: FakeElement) => boolean): FakeElement | undefined {
    return this.descendants().find(predicate);
  }
  public findAll(predicate: (element: FakeElement) => boolean): FakeElement[] {
    return this.descendants().filter(predicate);
  }
}

export class FakeDocument {
  public activeElement: FakeElement | null = null;
  public createElement(tag: string): FakeElement {
    return new FakeElement(tag, this);
  }
}
