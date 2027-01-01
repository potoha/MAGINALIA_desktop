import { afterEach, describe, expect, it, vi } from "vitest";
import { createRendererExoWindows, focusedExoChild } from "./exo-windows";

class FakeElement {
  readonly attributes = new Map<string, string>();
  children: FakeElement[] = [];
  parentNode: FakeElement | null = null;
  textContent = "";
  constructor(readonly tagName: string, attributes: Record<string, string> = {}, text = "") {
    for (const [name, value] of Object.entries(attributes)) this.attributes.set(name, value);
    this.textContent = text;
  }
  get href() { return `file:///main/${this.attributes.get("href")?.replace("./", "")}`; }
  get nextSibling(): FakeElement | null { return this.parentNode?.children[this.parentNode.children.indexOf(this) + 1] ?? null; }
  getAttributeNames() { return [...this.attributes.keys()]; }
  getAttribute(name: string) { return this.attributes.get(name) ?? null; }
  setAttribute(name: string, value: string) { this.attributes.set(name, value); }
  removeAttribute(name: string) { this.attributes.delete(name); }
  insertBefore(node: FakeElement, reference: FakeElement | null) {
    node.remove();
    node.parentNode = this;
    this.children.splice(reference === null ? this.children.length : this.children.indexOf(reference), 0, node);
    return node;
  }
  appendChild(node: FakeElement) { return this.insertBefore(node, null); }
  remove() {
    if (this.parentNode === null) return;
    this.parentNode.children.splice(this.parentNode.children.indexOf(this), 1);
    this.parentNode = null;
  }
}

function fakeWindow() {
  const listeners = new Map<string, Set<(event: unknown) => void>>();
  const window = {
    closed: false,
    focused: false,
    document: { hasFocus: () => window.focused },
    addEventListener: (type: string, listener: (event: unknown) => void) => { listeners.set(type, (listeners.get(type) ?? new Set()).add(listener)); },
    removeEventListener: (type: string, listener: (event: unknown) => void) => { listeners.get(type)?.delete(listener); },
    emit: (type: string, event: unknown) => { for (const listener of listeners.get(type) ?? []) listener(event); },
    count: () => [...listeners.values()].reduce((total, set) => total + set.size, 0)
  };
  return window;
}

function fakeDocument(headChildren: FakeElement[], rootAttributes: Record<string, string>, view: unknown = null) {
  const head = new FakeElement("HEAD");
  for (const child of headChildren) head.appendChild(child);
  return {
    head,
    documentElement: new FakeElement("HTML", rootAttributes),
    createElement: (tag: string) => new FakeElement(tag.toUpperCase()),
    baseURI: "file:///main/index.html",
    defaultView: view
  };
}

const key = (name: string, extra: Record<string, unknown> = {}) =>
  ({ key: name, code: `Key${name.toUpperCase()}`, defaultPrevented: false, isComposing: false, preventDefault: vi.fn(), stopImmediatePropagation: vi.fn(), ...extra });

function harness() {
  const link = new FakeElement("LINK", { rel: "stylesheet", href: "./assets/index.css" });
  const theme = new FakeElement("STYLE", { id: "theme" }, ":root{--a:1}");
  const main = fakeDocument([new FakeElement("TITLE"), link, theme], { lang: "en", "data-theme": "paper" });
  const childView = fakeWindow();
  const own = new FakeElement("STYLE", {}, "own");
  const child = fakeDocument([new FakeElement("META"), own], { lang: "ja" }, childView);
  const observers: Array<() => void> = [];
  const events: { closed?: (event: { exoId: string; id: string }) => void; bounds?: (event: any) => void } = {};
  const api = {
    prepare: vi.fn(async (_request: unknown): Promise<any> => ({ kind: "granted", bounds: { x: 0, y: 0, width: 1, height: 1 } })),
    close: vi.fn(async () => undefined),
    focus: vi.fn(async () => undefined),
    clamp: vi.fn(async (bounds: any) => bounds),
    setTitleBar: vi.fn(async () => undefined),
    restartScreen: vi.fn(async () => "reload" as const),
    onClosed: (listener: any) => { events.closed = listener; return () => undefined; },
    onBounds: (listener: any) => { events.bounds = listener; return () => undefined; }
  };
  const opened = fakeWindow();
  const view = { open: vi.fn(() => opened as unknown as Window), getComputedStyle: () => ({ getPropertyValue: () => " #101010" }) as unknown as CSSStyleDeclaration };
  let paletteOpen = false;
  const onKeydown = vi.fn((event: KeyboardEvent) => { if (event.key === "k") paletteOpen = true; });
  const claims = vi.fn(() => vi.fn());
  const windows = createRendererExoWindows({
    exoId: "natural",
    api,
    view,
    document: main as unknown as Document,
    onKeydown,
    attachKeyClaims: claims,
    isCloseChord: (event) => event.key === "w",
    isPaletteOpen: () => paletteOpen,
    observe: (_target, _options, callback) => {
      observers.push(callback);
      return () => { observers.splice(observers.indexOf(callback), 1); };
    }
  });
  const changed = () => { for (const callback of observers) callback(); };
  return { windows, api, view, opened, main, child, childView, link, theme, own, onKeydown, claims, events, changed, observers };
}

afterEach(() => vi.useRealTimers());

describe("renderer exo windows: open", () => {
  it("asks for a grant and then opens its own page under the frame name", async () => {
    const h = harness();
    await h.windows.open({ id: "w1", url: "exo/natural/window.html?w=w1" });
    expect(h.api.prepare).toHaveBeenCalledWith({ exoId: "natural", id: "w1", backgroundColor: "#101010" });
    expect(h.view.open).toHaveBeenCalledWith("file:///main/exo/natural/window.html?w=w1", "exo-natural-w1");
    await h.windows.open({ id: "w1", url: "exo/natural/window.html?w=w1" });
    expect(h.api.focus).toHaveBeenCalledWith("w1");
    expect(h.view.open).toHaveBeenCalledTimes(1);
  });

  it.each(["exo/classic/window.html", "index.html", "https://example.com/exo/natural/window.html", "exo/natural/window.html#x"])("rejects %s", async (url) => {
    const h = harness();
    await expect(h.windows.open({ id: "w1", url })).rejects.toThrow();
    expect(h.api.prepare).not.toHaveBeenCalled();
  });

  it("rejects when refused or blocked", async () => {
    const h = harness();
    h.api.prepare.mockResolvedValueOnce({ kind: "refused" });
    await expect(h.windows.open({ id: "w1", url: "exo/natural/window.html" })).rejects.toThrow();
    h.view.open.mockReturnValueOnce(null as unknown as Window);
    await expect(h.windows.open({ id: "w1", url: "exo/natural/window.html" })).rejects.toThrow();
  });

  it("reports only its own exo's events", () => {
    const h = harness();
    const closed = vi.fn();
    const bounds = vi.fn();
    h.windows.onDidClose(closed);
    h.windows.onDidChangeBounds(bounds);
    h.events.closed!({ exoId: "classic", id: "w1" });
    h.events.closed!({ exoId: "natural", id: "w2" });
    h.events.bounds!({ exoId: "natural", id: "w2", bounds: { x: 1, y: 2, width: 3, height: 4 } });
    expect(closed).toHaveBeenCalledExactlyOnceWith("w2");
    expect(bounds).toHaveBeenCalledExactlyOnceWith("w2", { x: 1, y: 2, width: 3, height: 4 });
  });
});

// NWN-10: styles, theme and keys in the child.
describe("renderer exo windows: adopt", () => {
  const styles = (h: ReturnType<typeof harness>) => h.child.head.children
    .filter((node) => node.tagName === "STYLE" || node.tagName === "LINK")
    .map((node) => node.tagName === "LINK" ? node.getAttribute("href") : node.textContent);

  it("copies styles before the child's own and the root attributes, and follows changes", () => {
    const h = harness();
    const dispose = h.windows.adopt(h.child as unknown as Document, { close: vi.fn() });
    expect(styles(h)).toEqual(["file:///main/assets/index.css", ":root{--a:1}", "own"]);
    // The child page keeps its own language; the main page's "en" is not mirrored.
    expect(h.child.documentElement.getAttribute("lang")).toBe("ja");

    h.theme.textContent = ":root{--a:2}";
    h.main.head.appendChild(new FakeElement("STYLE", {}, "late"));
    h.link.remove();
    h.main.documentElement.setAttribute("data-theme", "night");
    h.changed();
    expect(styles(h)).toEqual([":root{--a:2}", "late", "own"]);
    expect(h.child.documentElement.getAttribute("data-theme")).toBe("night");
    expect(h.child.documentElement.getAttribute("lang")).toBe("ja");

    dispose();
    dispose();
    expect(styles(h)).toEqual(["own"]);
    expect(h.childView.count()).toBe(0);
    expect(h.observers).toHaveLength(0);
  });

  it("closes the child on release of the close chord, never passing it to the global handler", () => {
    const h = harness();
    const close = vi.fn();
    h.windows.adopt(h.child as unknown as Document, { close });
    const down = key("w");
    h.childView.emit("keydown", down);
    h.childView.emit("keydown", key("w", { repeat: true }));
    expect(close).not.toHaveBeenCalled();
    h.childView.emit("keyup", key("w"));
    expect(close).toHaveBeenCalledTimes(1);
    expect(down.preventDefault).toHaveBeenCalled();
    expect(h.onKeydown).not.toHaveBeenCalled();
    expect(h.claims).toHaveBeenCalledWith(h.childView);
  });

  it.each([
    ["the window lost the focus", (h: ReturnType<typeof harness>) => h.childView.emit("blur", {})],
    ["another key was pressed", (h: ReturnType<typeof harness>) => h.childView.emit("keydown", key("a"))],
    ["the same key was pressed again without the chord", (h: ReturnType<typeof harness>) => h.childView.emit("keydown", key("w", { key: "x" }))]
  ])("forgets a close chord whose release was lost: %s", (_name, happen) => {
    const h = harness();
    const close = vi.fn();
    h.windows.adopt(h.child as unknown as Document, { close });
    h.childView.emit("keydown", key("w"));
    happen(h);
    h.childView.emit("keyup", key("w"));
    expect(close).not.toHaveBeenCalled();
  });

  it("keeps a plain Escape in the child", () => {
    const h = harness();
    h.windows.adopt(h.child as unknown as Document, { close: vi.fn() });
    h.childView.emit("keydown", key("Escape", { key: "Escape" }));
    expect(h.onKeydown).not.toHaveBeenCalled();
    h.childView.emit("keydown", key("Escape", { key: "Escape", ctrlKey: true }));
    expect(h.onKeydown).toHaveBeenCalledOnce();
  });

  it("does not close the child while the chord is typed inside a dialog", () => {
    const h = harness();
    const close = vi.fn();
    h.windows.adopt(h.child as unknown as Document, { close });
    const down = key("w", { target: { closest: () => ({}) } });
    h.childView.emit("keydown", down);
    h.childView.emit("keyup", key("w"));
    expect(close).not.toHaveBeenCalled();
    expect(down.preventDefault).toHaveBeenCalled();
  });

  it("leaves a recorder's key alone", () => {
    const h = harness();
    const close = vi.fn();
    h.windows.adopt(h.child as unknown as Document, { close });
    h.childView.emit("keydown", key("w", { defaultPrevented: true }));
    h.childView.emit("keyup", key("w"));
    expect(close).not.toHaveBeenCalled();
  });

  it("brings the main window forward when a child key opened the palette", () => {
    vi.useFakeTimers();
    const h = harness();
    h.windows.adopt(h.child as unknown as Document, { close: vi.fn() });
    h.childView.emit("keydown", key("a"));
    vi.runAllTimers();
    expect(h.api.focus).not.toHaveBeenCalled();
    h.childView.emit("keydown", key("k"));
    vi.runAllTimers();
    expect(h.onKeydown).toHaveBeenCalledTimes(2);
    expect(h.api.focus).toHaveBeenCalledExactlyOnceWith("main");
  });

  it("names the focused child for dialogs until it is disposed or closed", () => {
    const h = harness();
    const dispose = h.windows.adopt(h.child as unknown as Document, { close: vi.fn() });
    expect(focusedExoChild()).toBeNull();
    h.childView.focused = true;
    expect(focusedExoChild()).toBe(h.childView);
    h.childView.closed = true;
    expect(focusedExoChild()).toBeNull();
    dispose();
  });
});
