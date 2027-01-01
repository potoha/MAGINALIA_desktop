import { afterEach, describe, expect, it, vi } from "vitest";
import type { ExoProtocol } from "@maginalia/exo-protocol";
import { createLayoutFile, parseLayout, serializeLayout } from "../layout/format";
import { BUNDLED_LAYOUTS, bundledDock } from "../layout/bundled";
import type { NaturalPanelDefinition } from "../panels";
import { createWindowManager, type ExoChildHostGlobal, type PanelWindowSession } from "./manager";
import { MESSAGE_CANNOT_WINDOW, MESSAGE_WINDOW_FAILED, createPanelWindows, type DockForWindows } from "./panel-windows";
import type { Destination } from "./return-place";

type Frames = Record<"left" | "right" | "bottom", { id: string; panels: string[] }[]>;

const PANELS = ["workspace", "outline", "library", "references", "properties", "record"];

/** A dock that is only lists of panel ids per frame. */
function fakeDock() {
  const frames: Frames = {
    left: [{ id: "l1", panels: ["workspace"] }, { id: "l2", panels: ["outline"] }],
    right: [{ id: "r1", panels: ["library", "references", "properties"] }, { id: "r2", panels: ["record"] }],
    bottom: []
  };
  let made = 0;
  const panes = ["left", "right", "bottom"] as const;
  const where = (test: (frame: { id: string; panels: string[] }) => boolean) => {
    for (const name of panes) {
      const section = frames[name].findIndex(test);
      if (section >= 0) return { name, section, frame: frames[name][section]! };
    }
    return null;
  };
  const dock: DockForWindows = {
    definitions: () => PANELS.map((id) => ({ id, title: id.toUpperCase(), canWindow: true, defaultArea: "right" }) as NaturalPanelDefinition),
    docked: (id) => where((frame) => frame.panels.includes(id)) !== null,
    frameOf(id) {
      const at = where((frame) => frame.panels.includes(id));
      if (at === null) return null;
      return { frame: at.frame.id, panels: [...at.frame.panels], index: at.frame.panels.indexOf(id), active: at.frame.panels[0]!, pane: { name: at.name, section: at.section } };
    },
    paneOfFrame(id) {
      const at = where((frame) => frame.id === id);
      return at === null ? null : { name: at.name, section: at.section };
    },
    panelFrames: () => ({
      left: frames.left.map((frame) => frame.id), right: frames.right.map((frame) => frame.id), bottom: frames.bottom.map((frame) => frame.id),
      all: panes.flatMap((name) => frames[name].map((frame) => frame.id))
    }),
    detach(ids) {
      for (const name of panes) {
        for (const frame of frames[name]) frame.panels = frame.panels.filter((id) => !ids.includes(id));
        frames[name] = frames[name].filter((frame) => frame.panels.length > 0);
      }
    },
    attach(ids, _active, to: Destination, order) {
      let frame: { id: string; panels: string[] };
      if (to.kind === "tab") {
        frame = where((entry) => entry.id === to.frame)!.frame;
        frame.panels.splice(to.index, 0, ...ids);
      } else {
        const name = to.kind === "section" ? to.pane : to.kind === "bottom" ? "bottom" : "right";
        frame = { id: `new${made += 1}`, panels: [...ids] };
        frames[name].splice(to.kind === "section" ? to.at : frames[name].length, 0, frame);
      }
      if (order !== undefined && frame.panels.every((id) => order.includes(id))) frame.panels.sort((a, b) => order.indexOf(a) - order.indexOf(b));
    }
  };
  return { dock, frames };
}

function setup() {
  const events: { closed?: (id: string) => void; bounds?: (id: string, bounds: unknown) => void } = {};
  const windows = {
    supported: true,
    open: vi.fn(async (_request: unknown) => undefined),
    close: vi.fn(async (_id: string) => undefined),
    focus: vi.fn(async (_id: string) => undefined),
    onDidClose: (listener: (id: string) => void) => { events.closed = listener; return () => undefined; },
    onDidChangeBounds: (listener: (id: string, bounds: unknown) => void) => { events.bounds = listener; return () => undefined; }
  };
  const exo = { exoId: "natural", windows, storage: { get: () => undefined, set: () => true } } as unknown as ExoProtocol;
  const global: ExoChildHostGlobal = {};
  const manager = createWindowManager(exo, global, 1000);
  const fake = fakeDock();
  const notices: string[] = [];
  const panels = createPanelWindows(manager, fake.dock, (message) => notices.push(message));
  const attach = (id: string): PanelWindowSession => {
    const session = global.__maginaliaExoHost!.attach(id, { closed: false } as Window) as PanelWindowSession;
    session.mounted();
    return session;
  };
  const right = () => fake.frames.right.map((frame) => frame.panels);
  return { manager, panels, windows, events, notices, attach, right, ...fake };
}

afterEach(() => { vi.useRealTimers(); });

// NWN-07, NWN-09: panels out and back, and the layout's windows.
describe("panel windows", () => {
  it("takes one panel out and gives it back to its frame and tab index when the window is closed", () => {
    const t = setup();
    t.panels.openInWindow("references", false);
    expect(t.right()[0]).toEqual(["library", "properties"]);
    expect(t.panels.has("references")).toBe(true);
    expect(t.windows.open).toHaveBeenCalledWith({ id: "w1", url: "exo/natural/window.html?w=w1" });
    t.attach("w1");
    t.events.closed!("w1");
    expect(t.right()[0]).toEqual(["library", "references", "properties"]);
    expect(t.panels.has("references")).toBe(false);
  });

  it("returns a whole frame as a new section where it was, and records the pane once the frame is gone", () => {
    const t = setup();
    t.panels.openInWindow("library", true);
    expect(t.panels.capture()).toEqual([{ id: "w1", panels: ["library", "references", "properties"], active: "library", returnTo: { group: "pane.right.0", index: 0 } }]);
    t.panels.returnWindow("w1");
    expect(t.right()).toEqual([["library", "references", "properties"], ["record"]]);
    expect(t.windows.close).toHaveBeenCalledWith("w1");
  });

  it("sends the rest of a window to where its first panel landed", () => {
    const t = setup();
    t.panels.openInWindow("library", true);
    const session = t.attach("w1");
    session.returnPanel("references");
    expect(t.right()[0]).toEqual(["references"]);
    session.returnWindow();
    expect(t.right()[1]).toEqual(["record"]);
    expect(t.right()[0]).toEqual(["library", "references", "properties"]);
  });

  it("returns every window, and two windows from one frame get their order back", () => {
    const t = setup();
    t.panels.openInWindow("library", false);
    t.panels.openInWindow("references", false);
    expect(t.panels.capture().map((entry) => entry.returnTo?.group)).toEqual(["r1", "r1"]);
    t.panels.returnAll();
    expect(t.right()[0]).toEqual(["library", "references", "properties"]);
  });

  it.each([[["w1", "w2"]], [["w2", "w1"]]])("keeps the order of two panels taken one by one from a frame, closed %j", (closing) => {
    const t = setup();
    t.frames.right[0]!.panels = ["library", "references"];
    t.panels.openInWindow("library", false);
    t.panels.openInWindow("references", false);
    for (const id of closing) { t.attach(id); }
    for (const id of closing) t.events.closed!(id);
    expect(t.right()[0]).toEqual(["library", "references"]);
  });

  it.each([["r1 first", ["library", "record"]], ["r2 first", ["record", "library"]]])("numbers the sections of a pane apart while their frames are away (%s)", (_name, order) => {
    const t = setup();
    for (const panel of order) t.panels.openInWindow(panel, true);
    const saved = t.panels.capture();
    expect(Object.fromEntries(saved.map((entry) => [entry.panels[0], entry.returnTo!.group]))).toEqual({ library: "pane.right.0", record: "pane.right.1" });

    // After a restart only those numbers are left.
    const after = setup();
    after.dock.detach(["library", "references", "properties", "record"]);
    after.panels.apply(saved);
    expect(after.panels.capture().map((entry) => entry.returnTo)).toEqual(saved.map((entry) => entry.returnTo));
    for (const restart of [t, after]) {
      restart.panels.returnAll();
      expect(restart.right()).toEqual([["library", "references", "properties"], ["record"]]);
    }
  });

  it("puts a section back above the frame that stayed, whichever away section returns first", () => {
    for (const first of [0, 1]) {
      const t = setup();
      t.frames.right.push({ id: "r3", panels: ["outline2"] });
      t.panels.openInWindow("library", true);
      t.panels.openInWindow("record", true);
      expect(t.panels.capture().map((entry) => entry.returnTo!.group)).toEqual(["pane.right.0", "pane.right.1"]);
      t.panels.returnWindow(`w${first + 1}`);
      t.panels.returnWindow(`w${2 - first}`);
      expect(t.right()).toEqual([["library", "references", "properties"], ["record"], ["outline2"]]);
    }
  });

  it("never reuses an id before core has reported the old window gone", () => {
    const t = setup();
    t.panels.openInWindow("library", false);
    t.panels.returnAll();
    t.panels.openInWindow("library", false);
    expect(t.panels.capture()[0]!.id).toBe("w2");
    t.events.closed!("w1");
    expect(t.panels.has("library")).toBe(true);
    t.panels.openInWindow("record", false);
    expect(t.panels.capture().map((entry) => entry.id)).toEqual(["w2", "w1"]);
  });

  it("gives the panels back with a notice when the window cannot be opened", async () => {
    vi.useFakeTimers();
    const t = setup();
    t.windows.open.mockRejectedValueOnce(new Error("denied"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    t.panels.openInWindow("library", false);
    await vi.advanceTimersByTimeAsync(0);
    expect(t.right()[0]).toContain("library");
    t.panels.openInWindow("record", false);
    await vi.advanceTimersByTimeAsync(1000);
    expect(t.right()).toContainEqual(["record"]);
    expect(t.notices).toEqual([MESSAGE_WINDOW_FAILED, MESSAGE_WINDOW_FAILED]);
    warn.mockRestore();
  });

  it("refuses documents", () => {
    const t = setup();
    t.panels.openInWindow("doc:abc", false);
    expect(t.windows.open).not.toHaveBeenCalled();
    expect(t.notices).toEqual([MESSAGE_CANNOT_WINDOW]);
  });

  it("follows the child: tab order, the front tab, closing and returning one panel; a torn-down child keeps the record", () => {
    const t = setup();
    t.panels.openInWindow("library", true);
    const session = t.attach("w1");
    const updates = vi.fn();
    session.onDidChange(updates);
    session.arrange(["references", "library", "properties"], "references");
    session.arrange(["references"], "references");
    expect(session.state()).toEqual({ panels: ["references", "library", "properties"], active: "references" });
    t.panels.focus("library");
    expect(session.state().active).toBe("library");
    expect(t.windows.focus).toHaveBeenCalledWith("w1");
    session.closePanel("library");
    expect(session.state().panels).toEqual(["references", "properties"]);
    const seen = updates.mock.calls.length;
    session.dispose();
    expect(t.panels.has("references")).toBe(true);
    t.panels.focus("properties");
    expect(updates).toHaveBeenCalledTimes(seen);
    session.returnPanel("properties");
    session.closePanel("references");
    expect(t.windows.close).toHaveBeenCalledWith("w1");
    expect(t.panels.capture()).toEqual([]);
  });

  it("restores a layout's windows: no duplicates, unknown panels reported, corrected bounds not taken as a move", () => {
    const t = setup();
    t.dock.detach(["library", "properties"]);
    const bounds = { x: 9000, y: 0, width: 500, height: 400 };
    const { missing } = t.panels.apply([
      { id: "w3", panels: ["library", "record", "mod.gone.view"], active: "library", bounds, returnTo: { group: "r1", index: 0 } },
      { id: "w3", panels: ["library", "properties"] },
      { id: "w4", panels: ["library"] }
    ]);
    expect(missing).toEqual([{ id: "mod.gone.view", title: "mod.gone.view" }]);
    expect(t.panels.capture().map((entry) => [entry.id, entry.panels])).toEqual([["w3", ["library"]], ["w1", ["properties"]]]);
    t.events.bounds!("w3", { x: 100, y: 0, width: 500, height: 400 });
    expect(t.panels.capture()[0]!.bounds).toEqual(bounds);
    t.events.bounds!("w3", { x: 120, y: 0, width: 500, height: 400 });
    expect(t.panels.capture()[0]!.bounds).toMatchObject({ x: 120 });
    t.panels.apply([]);
    expect(t.panels.capture()).toEqual([]);
  });

  it("writes windows that a layout file reads back, without listing their panels as closed", () => {
    const t = setup();
    t.panels.openInWindow("library", true);
    const windows = t.panels.capture();
    const dock = bundledDock(BUNDLED_LAYOUTS.manuscript, 1200, 800);
    const parsed = parseLayout(serializeLayout(createLayoutFile(dock, { scope: "project", windows, panelIds: PANELS })));
    expect(parsed.kind === "ok" && parsed.layout.windows).toEqual(windows);
    expect(parsed.kind === "ok" && parsed.layout.closed).toEqual(["workspace", "outline", "record"]);
  });
});
