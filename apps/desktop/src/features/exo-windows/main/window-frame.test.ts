import { describe, expect, it, vi } from "vitest";
import {
  createFrameRestarter, mainFrameKind, mainFrameOptions, readMainFrameKind,
  type MainFrameKind, type ReplaceableWindow
} from "./window-frame";

const settings = (value: unknown) => JSON.stringify({ version: 1, values: { "maginalia.exo.active": value }, keybindings: { overrides: {} } });

// NWN-12: the main window frame.
describe("main window frame", () => {
  it("hides the title bar unless a screen without its own band is stored", () => {
    for (const id of ["classic", "simple"]) expect(mainFrameKind(settings(id))).toBe("ordinary");
    for (const text of [settings("natural"), settings("other"), "{", "[]", "{\"version\":9,\"values\":{}}", "{\"version\":1,\"values\":{}}"]) {
      expect(mainFrameKind(text)).toBe("title-bar-overlay");
    }
  });

  it("reads the user settings file and tolerates its absence", () => {
    const read = vi.fn(() => settings("natural"));
    expect(readMainFrameKind("data", read)).toBe("title-bar-overlay");
    expect(read.mock.calls[0]![0 as never]).toMatch(/data.settings.user-settings\.json$/u);
    expect(readMainFrameKind("data", () => { throw new Error("ENOENT"); })).toBe("title-bar-overlay");
  });

  it("adds no option to an ordinary frame", () => {
    expect(mainFrameOptions("ordinary")).toEqual({});
    expect(mainFrameOptions("title-bar-overlay")).toMatchObject({ titleBarStyle: "hidden", titleBarOverlay: { height: 43 } });
  });
});

function fakeWindow(log: string[], name: string, maximized = false): ReplaceableWindow & { destroyed: boolean } {
  const window = {
    destroyed: false,
    webContents: { reload: () => { log.push(`${name}.reload`); } },
    getNormalBounds: () => ({ x: 10, y: 20, width: 1000, height: 700 }),
    isDestroyed: () => window.destroyed,
    isMaximized: () => maximized,
    isFullScreen: () => false,
    setEnabled: (value: boolean) => { log.push(`${name}.enabled=${value}`); },
    setBounds: () => { log.push(`${name}.setBounds`); },
    setFullScreen: () => { log.push(`${name}.fullScreen`); },
    maximize: () => { log.push(`${name}.maximize`); },
    show: () => { log.push(`${name}.show`); },
    focus: () => { log.push(`${name}.focus`); },
    destroy: () => { window.destroyed = true; log.push(`${name}.destroy`); }
  };
  return window;
}

const settled = () => new Promise((resolve) => setTimeout(resolve, 20));

function setup(options: { wanted?: MainFrameKind; ready?: () => Promise<void>; maximized?: boolean; throws?: boolean } = {}) {
  const log: string[] = [];
  const old = fakeWindow(log, "old", options.maximized);
  const next = fakeWindow(log, "next");
  const restarter = createFrameRestarter({
    current: () => old,
    currentKind: () => "ordinary",
    wantedKind: () => options.wanted ?? "title-bar-overlay",
    release: () => { log.push("release"); },
    create: (kind, bounds) => {
      if (options.throws) throw new Error("no window");
      log.push(`create ${kind} ${bounds.x},${bounds.width}`);
      return { window: next, ready: (options.ready ?? (() => Promise.resolve()))(), keepOld: () => { log.push("keepOld"); } };
    },
    timeoutMs: 5
  });
  return { log, restarter };
}

describe("replacing the main window", () => {
  it("asks for a plain reload when the frame stays", async () => {
    const { log, restarter } = setup({ wanted: "ordinary" });
    expect(restarter.restart()).toBe("reload");
    await settled();
    expect(log).toEqual([]);
  });

  it("shows the new window before the old one is destroyed, keeping bounds and the maximized state", async () => {
    const { log, restarter } = setup({ maximized: true });
    expect(restarter.restart()).toBe("recreating");
    expect(restarter.restart()).toBe("recreating");
    expect(restarter.busy()).toBe(true);
    await settled();
    expect(log).toEqual(["release", "old.enabled=false", "create title-bar-overlay 10,1000", "next.setBounds", "next.show", "next.maximize", "old.destroy", "next.focus"]);
    expect(restarter.busy()).toBe(false);
  });

  it.each([
    ["fails to load", { ready: () => Promise.reject(new Error("load")) }, ["next.destroy"]],
    ["never loads", { ready: () => new Promise<void>(() => undefined) }, ["next.destroy"]],
    ["cannot be made", { throws: true }, []]
  ])("keeps the old window and reloads it when the new one %s", async (_name, options, discarded) => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { log, restarter } = setup(options);
    restarter.restart();
    await settled();
    expect(log).not.toContain("old.destroy");
    for (const entry of discarded) expect(log).toContain(entry);
    expect(log.slice(-2)).toEqual(["old.enabled=true", "old.reload"]);
    spy.mockRestore();
  });
});
