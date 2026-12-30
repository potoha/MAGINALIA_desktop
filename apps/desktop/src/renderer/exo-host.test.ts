// 仕様: WBN-01
import { describe, expect, it, vi } from "vitest";
import { EXO_PROTOCOL_VERSION, ExoUnsupportedError, type ExoThemeInfo } from "@maginalia/exo-protocol";
import { buildFunctionIndex, type FunctionIndexSource } from "../../../../exo/classic/src/function-index";
import { ContextKeyService } from "./command-context";
import { CommandRegistry } from "./command-registry";
import {
  createExoFlushRegistry,
  createExoHost,
  createExoStorage,
  createUnsupportedWindows,
  moveEditorInto,
  panelsFromViews,
  readThemeFromElement,
  type ExoHostDeps,
  type ExoStorageBacking
} from "./exo-host";

class MemoryBacking implements ExoStorageBacking {
  public readonly map = new Map<string, string>();
  public getItem(key: string): string | null { return this.map.get(key) ?? null; }
  public setItem(key: string, value: string): void { this.map.set(key, value); }
  public removeItem(key: string): void { this.map.delete(key); }
}

function setup(overrides: Partial<ExoHostDeps> = {}) {
  const commandRegistry = new CommandRegistry();
  const contextKeys = new ContextKeyService();
  const backing = new MemoryBacking();
  const themeListeners = new Set<(theme: ExoThemeInfo) => void>();
  const deps: ExoHostDeps = {
    exoId: "natural",
    commandRegistry,
    contextKeys,
    getShortcut: (id) => (id === "maginalia.test.save" ? "Ctrl+S" : null),
    openPalette: vi.fn(),
    mountEditor: vi.fn(() => () => undefined),
    listPanels: () => [],
    storage: backing,
    getTheme: () => ({ id: "paper", scheme: "light" }),
    onDidChangeTheme: (listener) => { themeListeners.add(listener); return () => { themeListeners.delete(listener); }; },
    confirm: () => true,
    ...overrides
  };
  return { host: createExoHost(deps), deps, commandRegistry, contextKeys, backing, themeListeners };
}

const noop = (): void => undefined;

describe("exo host: identity", () => {
  it("reports the protocol version and the exo it was built for", () => {
    const { host } = setup();
    expect(host.version).toBe(EXO_PROTOCOL_VERSION);
    expect(host.exoId).toBe("natural");
  });
});

describe("exo host: commands", () => {
  it("lists enabled public commands, and widens with includeDisabled / includeInternal", () => {
    const { host, commandRegistry, contextKeys } = setup();
    commandRegistry.register({ id: "maginalia.test.open", title: "A open" }, noop);
    commandRegistry.register({ id: "maginalia.test.needsDoc", title: "B needs", when: "editor.hasDocument" }, noop);
    commandRegistry.register({ id: "maginalia.test.hidden", title: "C hidden", visibility: "internal" }, noop);
    expect(host.commands.list().map((c) => c.id)).toEqual(["maginalia.test.open"]);
    expect(host.commands.list({ includeDisabled: true }).map((c) => c.id)).toEqual(["maginalia.test.open", "maginalia.test.needsDoc"]);
    expect(host.commands.list({ includeInternal: true }).map((c) => c.id)).toEqual(["maginalia.test.open", "maginalia.test.hidden"]);
    contextKeys.set("editor.hasDocument", true);
    expect(host.commands.list().map((c) => c.id)).toEqual(["maginalia.test.open", "maginalia.test.needsDoc"]);
  });

  it("searches like the registry (title, Japanese, romaji reading, internal opt-in)", () => {
    const { host, commandRegistry } = setup();
    commandRegistry.register({ id: "maginalia.test.save", title: "保存" }, noop);
    commandRegistry.register({ id: "maginalia.test.hidden", title: "保存の内部", visibility: "internal" }, noop);
    commandRegistry.addReadings("maginalia.test.save", ["ほぞん"]);
    expect(host.commands.search("hozon").map((r) => r.descriptor.id)).toEqual(["maginalia.test.save"]);
    expect(host.commands.search("保存").map((r) => r.descriptor.id)).toEqual(["maginalia.test.save"]);
    expect(host.commands.search("保存", { includeInternal: true }).map((r) => r.descriptor.id).sort())
      .toEqual(["maginalia.test.hidden", "maginalia.test.save"]);
  });

  it("executes and reports all four result kinds", async () => {
    const { host, commandRegistry } = setup();
    const handler = vi.fn();
    commandRegistry.register({ id: "maginalia.test.ok", title: "ok" }, handler);
    commandRegistry.register({ id: "maginalia.test.off", title: "off", when: "editor.hasDocument" }, handler);
    commandRegistry.register({ id: "maginalia.test.boom", title: "boom" }, () => { throw new Error("boom"); });
    expect(await host.commands.execute("maginalia.test.ok", { fileId: "f1" })).toEqual({ kind: "executed" });
    expect(handler).toHaveBeenCalledWith({ fileId: "f1" });
    expect(await host.commands.execute("maginalia.test.off")).toEqual({ kind: "disabled" });
    expect(await host.commands.execute("maginalia.test.nope")).toEqual({ kind: "missing" });
    const failed = await host.commands.execute("maginalia.test.boom");
    expect(failed.kind).toBe("failed");
    if (failed.kind === "failed") expect(failed.error.message).toBe("boom");
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("coalesces bursts of registry changes into one call per microtask and stops after dispose", async () => {
    const { host, commandRegistry } = setup();
    const listener = vi.fn();
    const off = host.commands.onDidChange(listener);
    commandRegistry.register({ id: "maginalia.test.a", title: "a" }, noop);
    commandRegistry.register({ id: "maginalia.test.b", title: "b" }, noop);
    commandRegistry.unregister("maginalia.test.a");
    expect(listener).not.toHaveBeenCalled();
    await Promise.resolve();
    expect(listener).toHaveBeenCalledTimes(1);
    commandRegistry.register({ id: "maginalia.test.c", title: "c" }, noop);
    off();
    await Promise.resolve();
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("returns the shortcut text from the injected resolver", () => {
    const { host } = setup();
    expect(host.commands.keybindingFor("maginalia.test.save")).toBe("Ctrl+S");
    expect(host.commands.keybindingFor("maginalia.test.none")).toBeNull();
  });
});

describe("exo host: state.context", () => {
  it("reads values and a snapshot, and calls back once immediately then on change", () => {
    const { host, contextKeys } = setup();
    contextKeys.set("editor.blockType", "heading");
    expect(host.state.context.get("editor.blockType")).toBe("heading");
    expect(host.state.context.get("editor.hasSelection")).toBeUndefined();
    expect(host.state.context.snapshot()).toEqual({ "editor.blockType": "heading" });
    const seen: unknown[] = [];
    const off = host.state.context.onDidChange((context) => seen.push(context));
    expect(seen).toEqual([{ "editor.blockType": "heading" }]);
    contextKeys.set("editor.hasSelection", true);
    expect(seen).toHaveLength(2);
    expect(seen[1]).toEqual({ "editor.blockType": "heading", "editor.hasSelection": true });
    off();
    contextKeys.set("editor.hasSelection", false);
    expect(seen).toHaveLength(2);
  });
});

describe("exo host: slots and panels", () => {
  it("serves panel and center, and reports injected panels", () => {
    const { host } = setup({
      listPanels: () => panelsFromViews([
        { id: "workspace", title: "Project", defaultRegion: "primary-sidebar" },
        { id: "library", title: "Shelf", defaultRegion: "secondary-sidebar" }
      ])
    });
    expect(host.slots.supported).toEqual(expect.arrayContaining(["panel", "center"]));
    expect(host.slots.panels()).toEqual([
      { id: "workspace", title: "Project", defaultRegion: "primary" },
      { id: "library", title: "Shelf", defaultRegion: "secondary" }
    ]);
  });

  it("forwards panel change subscriptions, or gives a no-op disposer when the list is static", () => {
    const calls: string[] = [];
    const { host } = setup({ onDidChangePanels: (listener) => { listener(); calls.push("sub"); return () => calls.push("off"); } });
    const listener = vi.fn();
    const off = host.slots.onDidChangePanels(listener);
    expect(listener).toHaveBeenCalledTimes(1);
    off();
    expect(calls).toEqual(["sub", "off"]);
    const { host: staticHost } = setup();
    expect(() => staticHost.slots.onDidChangePanels(vi.fn())()).not.toThrow();
  });
});

describe("exo host: toolkit", () => {
  it("delegates mountEditor and openPalette", () => {
    const dispose = vi.fn();
    const mountEditor = vi.fn(() => dispose);
    const openPalette = vi.fn();
    const { host } = setup({ mountEditor, openPalette });
    const el = {} as HTMLElement;
    host.toolkit.mountEditor(el)();
    expect(mountEditor).toHaveBeenCalledWith(el);
    expect(dispose).toHaveBeenCalledTimes(1);
    host.toolkit.openPalette();
    expect(openPalette).toHaveBeenCalledTimes(1);
  });

  it("throws ExoUnsupportedError for preview and service views", () => {
    const { host } = setup();
    const el = {} as HTMLElement;
    expect(() => host.toolkit.mountPreview(el)).toThrow(ExoUnsupportedError);
    expect(() => host.toolkit.mountServiceView("reviewer", el)).toThrow(ExoUnsupportedError);
  });

  it("serves service views and a presenter only when core provides them", () => {
    const disposer = vi.fn();
    const mountServiceView = vi.fn(() => disposer);
    const setServiceViewPresenter = vi.fn(() => disposer);
    const { host } = setup({ mountServiceView, setServiceViewPresenter });
    const el = {} as HTMLElement;
    const presenter = { open: async () => true, close: async () => undefined };
    expect(host.toolkit.mountServiceView("settings", el)).toBe(disposer);
    expect(mountServiceView).toHaveBeenCalledWith("settings", el);
    expect(host.toolkit.setServiceViewPresenter(presenter)).toBe(disposer);
    expect(setServiceViewPresenter).toHaveBeenCalledWith(presenter);
    expect(() => setup().host.toolkit.setServiceViewPresenter(presenter)()).not.toThrow();
  });

  it("showDialog confirm resolves with the answer and puts the title before the message", async () => {
    const confirm = vi.fn().mockReturnValueOnce(true).mockReturnValueOnce(false);
    const { host } = setup({ confirm });
    const declaration = { kind: "confirm", title: "確認", message: "読み直します。" } as const;
    expect(await host.toolkit.showDialog(declaration)).toEqual({ kind: "confirm", confirmed: true });
    expect(confirm).toHaveBeenCalledWith("確認\n\n読み直します。");
    expect(await host.toolkit.showDialog(declaration)).toEqual({ kind: "confirm", confirmed: false });
  });

  it("showDialog treats a throwing confirm as not confirmed", async () => {
    const { host } = setup({ confirm: () => { throw new Error("blocked"); } });
    expect(await host.toolkit.showDialog({ kind: "confirm", title: "", message: "m" })).toEqual({ kind: "confirm", confirmed: false });
  });
});

describe("exo host: storage", () => {
  it("namespaces keys per exo and round-trips JSON", () => {
    const { host, backing } = setup();
    expect(host.storage.set("layout", { a: [1, "二"], b: true })).toBe(true);
    expect(backing.map.has("maginalia.exo.natural.storage.v1.layout")).toBe(true);
    expect(host.storage.get("layout")).toEqual({ a: [1, "二"], b: true });
    expect(host.storage.get("absent")).toBeUndefined();
    host.storage.remove("layout");
    expect(host.storage.get("layout")).toBeUndefined();
    const classic = createExoStorage("classic", backing);
    classic.set("layout", 1);
    expect(backing.map.has("maginalia.exo.classic.storage.v1.layout")).toBe(true);
    expect(host.storage.get("layout")).toBeUndefined();
  });

  it("never throws: failures return false or undefined", () => {
    const throwing: ExoStorageBacking = {
      getItem: () => { throw new Error("denied"); },
      setItem: () => { throw new Error("quota"); },
      removeItem: () => { throw new Error("denied"); }
    };
    const storage = createExoStorage("natural", throwing);
    expect(storage.set("k", 1)).toBe(false);
    expect(storage.get("k")).toBeUndefined();
    expect(() => storage.remove("k")).not.toThrow();
    expect(createExoStorage("natural", null).set("k", 1)).toBe(false);
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    expect(createExoStorage("natural", new MemoryBacking()).set("k", circular)).toBe(false);
    expect(createExoStorage("natural", new MemoryBacking()).set("k", undefined)).toBe(false);
  });

  it("ignores corrupt stored JSON", () => {
    const backing = new MemoryBacking();
    backing.setItem("maginalia.exo.natural.storage.v1.k", "{not json");
    expect(createExoStorage("natural", backing).get("k")).toBeUndefined();
  });
});

describe("exo host: theme and windows", () => {
  it("reports the injected theme and forwards changes", () => {
    const { host, themeListeners } = setup();
    expect(host.theme.get()).toEqual({ id: "paper", scheme: "light" });
    const listener = vi.fn();
    const off = host.theme.onDidChange(listener);
    for (const emit of themeListeners) emit({ id: "night", scheme: "dark" });
    expect(listener).toHaveBeenCalledWith({ id: "night", scheme: "dark" });
    off();
    expect(themeListeners.size).toBe(0);
  });

  it("reads the theme engine's data attributes", () => {
    expect(readThemeFromElement({ dataset: { theme: "night", themeScheme: "dark" } })).toEqual({ id: "night", scheme: "dark" });
    expect(readThemeFromElement({ dataset: {} })).toEqual({ id: "paper", scheme: "light" });
  });

  it("windows are unsupported: every method rejects with ExoUnsupportedError naming it", async () => {
    const { host } = setup();
    expect(host.windows.supported).toBe(false);
    const bounds = { x: 0, y: 0, width: 1, height: 1 };
    for (const [name, call] of [
      ["open", () => host.windows.open({ id: "w", url: "x" })],
      ["close", () => host.windows.close("w")],
      ["focus", () => host.windows.focus("w")],
      ["clampBounds", () => host.windows.clampBounds(bounds)]
    ] as const) {
      const error = await call().then(() => null, (reason: unknown) => reason);
      expect(error).toBeInstanceOf(ExoUnsupportedError);
      expect((error as ExoUnsupportedError).feature).toBe(`windows.${name}`);
    }
    expect(() => host.windows.onDidClose(vi.fn())()).not.toThrow();
    expect(createUnsupportedWindows().supported).toBe(false);
  });
});

describe("exo host: classic function index through the host", () => {
  it("builds the same index from host.commands as directly from the registry (disabled, internal, visibility)", () => {
    const { host, commandRegistry, contextKeys } = setup({ exoId: "classic" });
    commandRegistry.register({ id: "maginalia.document.save", title: "保存" }, noop);
    commandRegistry.register({ id: "maginalia.document.close", title: "閉じる", when: "editor.hasDocument" }, noop);
    commandRegistry.register({ id: "maginalia.settings.open", title: "設定を開く", category: "設定" }, noop);
    commandRegistry.register({ id: "maginalia.hidden.thing", title: "内部", visibility: "internal" }, noop);
    commandRegistry.register({ id: "exo.switch", title: "画面の形を切り替える…" }, noop);

    const viaHost: FunctionIndexSource = {
      listAll: () => host.commands.list({ includeDisabled: true }),
      listEnabled: () => host.commands.list()
    };
    const direct: FunctionIndexSource = {
      listAll: () => commandRegistry.list(contextKeys.snapshot(), true),
      listEnabled: () => commandRegistry.list(contextKeys.snapshot(), false)
    };
    const built = buildFunctionIndex(viaHost);
    expect(built).toEqual(buildFunctionIndex(direct));

    const items = built.flatMap((group) => group.items);
    expect(items.find((item) => item.id === "maginalia.document.close")?.enabled).toBe(false);
    expect(items.find((item) => item.id === "maginalia.document.save")?.enabled).toBe(true);
    expect(items.some((item) => item.id === "maginalia.hidden.thing")).toBe(false);
    // visibility survives the protocol boundary: the internal command is visible to the exo only when asked for.
    const internal = host.commands.list({ includeInternal: true }).find((command) => command.id === "maginalia.hidden.thing");
    expect(internal?.visibility).toBe("internal");
    // Even if a surface asks for internal commands, buildFunctionIndex still drops them via `visibility`.
    const withInternal = buildFunctionIndex({
      listAll: () => host.commands.list({ includeDisabled: true, includeInternal: true }),
      listEnabled: () => host.commands.list({ includeInternal: true })
    });
    expect(withInternal).toEqual(built);
  });
});

// A hand-written node: the project has no DOM test environment.
class FakeNode {
  public parentNode: FakeNode | null = null;
  public children: FakeNode[] = [];
  public constructor(public readonly name: string) {}
  public get nextSibling(): FakeNode | null {
    const siblings = this.parentNode?.children ?? [];
    return siblings[siblings.indexOf(this) + 1] ?? null;
  }
  public appendChild(node: FakeNode): void {
    node.parentNode?.children.splice(node.parentNode.children.indexOf(node), 1);
    this.children.push(node);
    node.parentNode = this;
  }
  public insertBefore(node: FakeNode, reference: FakeNode): void {
    node.parentNode?.children.splice(node.parentNode.children.indexOf(node), 1);
    this.children.splice(this.children.indexOf(reference), 0, node);
    node.parentNode = this;
  }
}

describe("moveEditorInto", () => {
  function layout() {
    const parent = new FakeNode("parent");
    const before = new FakeNode("before");
    const editor = new FakeNode("editor");
    const after = new FakeNode("after");
    for (const node of [before, editor, after]) parent.appendChild(node);
    return { parent, before, editor, after, host: new FakeNode("host") };
  }
  const names = (node: FakeNode): string[] => node.children.map((child) => child.name);

  it("moves the editor into the host and restores it at the original position", () => {
    const { parent, editor, host } = layout();
    const onMoved = vi.fn();
    const restore = moveEditorInto(editor, host, onMoved);
    expect(names(host)).toEqual(["editor"]);
    expect(names(parent)).toEqual(["before", "after"]);
    expect(onMoved).toHaveBeenCalledTimes(1);
    restore();
    expect(names(parent)).toEqual(["before", "editor", "after"]);
    expect(names(host)).toEqual([]);
    expect(onMoved).toHaveBeenCalledTimes(2);
  });

  it("restoring twice is a no-op", () => {
    const { parent, editor, host } = layout();
    const restore = moveEditorInto(editor, host);
    restore();
    restore();
    expect(names(parent)).toEqual(["before", "editor", "after"]);
  });

  it("appends when the remembered next sibling has left the parent, and handles a last-child editor", () => {
    const first = layout();
    const restoreFirst = moveEditorInto(first.editor, first.host);
    first.parent.children.splice(first.parent.children.indexOf(first.after), 1);
    first.after.parentNode = null;
    restoreFirst();
    expect(names(first.parent)).toEqual(["before", "editor"]);

    const last = new FakeNode("parent");
    const a = new FakeNode("a");
    const editor = new FakeNode("editor");
    last.appendChild(a);
    last.appendChild(editor);
    moveEditorInto(editor, new FakeNode("host"))();
    expect(names(last)).toEqual(["a", "editor"]);
  });
});

describe("exo host: files and the open Project", () => {
  it("adds the exo id, reports a change only when the Project changes, and never throws", async () => {
    const calls: unknown[] = [];
    let current: string | null = "a";
    const listeners = new Set<() => void>();
    const { host } = setup({
      files: {
        read: async (request) => { calls.push(request); return { kind: "missing" }; },
        write: async () => { throw new Error("ipc"); },
        quarantine: async () => ({ ok: true }),
        exportFile: async () => { throw new Error("ipc"); },
        importFile: async () => ({ kind: "cancelled" })
      },
      project: { current: () => current, onDidChange: (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; } }
    });
    const seen: (string | null)[] = [];
    host.storage.onDidChangeProject((id) => seen.push(id));
    for (const next of ["a", "b", "b", null]) { current = next; for (const listener of listeners) listener(); }
    expect(seen).toEqual(["b", null]);
    expect(await host.storage.readFile({ scope: "app" }, "layout.json")).toEqual({ kind: "missing" });
    expect(calls).toEqual([{ exoId: "natural", location: { scope: "app" }, name: "layout.json" }]);
    expect(await host.storage.writeFile({ scope: "app" }, "layout.json", "x")).toBe(false);
    expect(await host.storage.quarantineFile({ scope: "app" }, "layout.json")).toBe(true);
    expect(await host.storage.exportFile({ title: "t", extension: "json", fileName: "x", text: "{}" })).toBe("failed");
    expect(await host.storage.importFile({ title: "t", extension: "json" })).toEqual({ kind: "cancelled" });
  });

  it("finishes the exo's delayed saves before closing, without ever blocking it", async () => {
    const flushes = createExoFlushRegistry();
    const { host } = setup({ flushes });
    const done: string[] = [];
    host.storage.onFlushRequest(async () => { done.push("saved"); });
    host.storage.onFlushRequest(async () => { throw new Error("disk full"); });
    const off = host.storage.onFlushRequest(async () => { done.push("removed"); });
    off();
    await flushes.run();
    expect(done).toEqual(["saved"]);
    host.storage.onFlushRequest(() => new Promise<void>(() => undefined));
    await flushes.run(5);
  });

  it("without files or a Project source", async () => {
    const { host } = setup();
    expect(host.storage.currentProject()).toBeNull();
    expect((await host.storage.readFile({ scope: "app" }, "layout.json")).kind).toBe("error");
    expect(await host.storage.writeFile({ scope: "app" }, "layout.json", "x")).toBe(false);
  });
});
