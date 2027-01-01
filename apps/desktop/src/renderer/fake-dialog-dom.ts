/**
 * Minimal hand-made DOM for the small feature dialogs (the vitest environment is "node"). It implements only what
 * those dialogs touch: rendering, CSS, native focus and the browser's own Escape to `cancel` are NOT VERIFIED.
 */
export class FakeDialogElement {
  className = ""; textContent = ""; value = ""; id = ""; type = ""; htmlFor = ""; name = ""; placeholder = ""; inputMode = "";
  rows = 0; selectionStart = 0; selectionEnd = 0;
  checked = false; readOnly = false; disabled = false; hidden = false; open = false;
  readonly dataset: Record<string, string> = {};
  readonly attributes: Record<string, string> = {};
  children: FakeDialogElement[] = [];
  parent: FakeDialogElement | null = null;
  private readonly listeners = new Map<string, ((event: unknown) => void)[]>();

  constructor(readonly tag: string, private readonly doc: FakeDialogDocument) {}

  setAttribute(name: string, value: string): void { this.attributes[name] = value; }
  removeAttribute(name: string): void { delete this.attributes[name]; }
  append(...children: FakeDialogElement[]): void { for (const child of children) { child.parent = this; this.children.push(child); } }
  remove(): void { if (this.parent) this.parent.children = this.parent.children.filter((child) => child !== this); }
  addEventListener(name: string, listener: (event: unknown) => void): void { this.listeners.set(name, [...this.listeners.get(name) ?? [], listener]); }
  fire(name: string, event: object = {}): void { for (const listener of this.listeners.get(name) ?? []) listener({ preventDefault: () => undefined, ...event }); }
  click(): void { if (!this.disabled) this.fire("click"); }
  focus(): void { this.doc.activeElement = this; }
  setSelectionRange(start: number, end: number): void { this.selectionStart = start; this.selectionEnd = end; }
  showModal(): void { this.open = true; }
  close(): void { this.open = false; }
  all(): FakeDialogElement[] { return [this, ...this.children.flatMap((child) => child.all())]; }
}

export class FakeDialogInput extends FakeDialogElement {}
export class FakeDialogTextarea extends FakeDialogElement {}

export class FakeDialogDocument {
  readonly body = new FakeDialogElement("body", this);
  readonly defaultView = null;
  activeElement: FakeDialogElement | null = null;

  createElement(tag: string): FakeDialogElement {
    if (tag === "input") return new FakeDialogInput(tag, this);
    if (tag === "textarea") return new FakeDialogTextarea(tag, this);
    return new FakeDialogElement(tag, this);
  }
  createTextNode(text: string): FakeDialogElement {
    const node = new FakeDialogElement("#text", this);
    node.textContent = text;
    return node;
  }
  addEventListener(): void {}
  removeEventListener(): void {}
  querySelector(selector: string): FakeDialogElement | null { return this.byClass(selector.slice(1)) ?? null; }

  byClass(name: string): FakeDialogElement | undefined { return this.body.all().find((element) => element.className.split(" ").includes(name)); }
  byId(id: string): FakeDialogElement { return this.body.all().find((element) => element.id === id)!; }
  byText(text: string): FakeDialogElement { return this.body.all().find((element) => element.textContent === text)!; }
  dialog(): FakeDialogElement | undefined { return this.body.all().find((element) => element.tag === "dialog"); }
}
