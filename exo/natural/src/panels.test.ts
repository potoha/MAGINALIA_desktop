import { describe, expect, it } from "vitest";
import { createPanelView } from "./panels";

class FakeElement {
  children: FakeElement[] = [];
  readonly listeners = new Map<string, () => void>();
  className = "";
  textContent = "";
  value = "";
  type = "";
  placeholder = "";
  isConnected = true;
  constructor(readonly tagName: string) {}
  append(...nodes: FakeElement[]) { this.children.push(...nodes); }
  replaceChildren(...nodes: FakeElement[]) {
    for (const child of this.children) child.isConnected = false;
    this.children = nodes;
  }
  addEventListener(type: string, listener: () => void) { this.listeners.set(type, listener); }
  setAttribute() {}
  querySelector() { return this.children.find((child) => child.tagName === "input") ?? null; }
}

const content = (message: string) => ({ search: { label: "本棚を検索", command: "search", value: "" }, message, rows: [], actions: [] });

describe("a panel redraw during an IME composition", () => {
  function panel() {
    const doc = { createElement: (tag: string) => new FakeElement(tag), activeElement: null };
    const view = createPanelView(doc as unknown as Document, () => undefined);
    const root = view.element as unknown as FakeElement;
    view.update(content("前"), new Set());
    const input = root.children[0]!;
    input.listeners.get("compositionstart")!();
    const shown = () => root.children[1]!.textContent;
    const update = () => view.update(content("後"), new Set());
    return { input, shown, update };
  }

  it.each(["compositionend", "blur"])("waits, then redraws on %s", async (event) => {
    const t = panel();
    t.update();
    expect(t.shown()).toBe("前");
    t.input.listeners.get(event)!();
    await Promise.resolve();
    expect(t.shown()).toBe("後");
  });

  it("does not wait for an input that left the page", () => {
    const t = panel();
    t.input.isConnected = false;
    t.update();
    expect(t.shown()).toBe("後");
  });
});
