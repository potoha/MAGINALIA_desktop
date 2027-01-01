import { describe, expect, it } from "vitest";
import { destination, paneToken, readReturnTo, writeReturnTo, type PanelFrames } from "./return-place";

const frames = (over: Partial<PanelFrames> = {}): PanelFrames => {
  const base = { left: ["l1"], right: ["r1", "r2"], bottom: [], ...over };
  return { ...base, all: over.all ?? [...base.left, ...base.right, ...base.bottom] };
};
const gone = (name: "left" | "right" | "bottom" | "float", section: number) => ({ frame: "old", pane: { name, section }, index: 2 });

// NWN-07: where a panel goes back to.
describe("return place of a panel window", () => {
  it("keeps the frame while it exists and names the pane once it is gone", () => {
    const place = { frame: "r1", pane: { name: "right", section: 0 }, index: 1 } as const;
    expect(writeReturnTo(place, true)).toEqual({ group: "r1", index: 1 });
    expect(writeReturnTo(place, false)).toEqual({ group: "pane.right.0", index: 1 });
    expect(writeReturnTo({ frame: null, pane: null, index: 0 }, false)).toBeUndefined();
    expect(paneToken({ name: "bottom", section: 0 })).toMatch(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/u);
  });

  it("reads both forms back", () => {
    expect(readReturnTo({ group: "pane.float.0", index: 3 })).toEqual({ frame: null, pane: { name: "float", section: 0 }, index: 3 });
    expect(readReturnTo({ group: "bundled-3", index: 1 })).toEqual({ frame: "bundled-3", pane: null, index: 1 });
    expect(readReturnTo(undefined)).toEqual({ frame: null, pane: null, index: 0 });
  });

  it("goes back to the frame and tab index when the frame survives", () => {
    expect(destination({ frame: "r2", pane: null, index: 1 }, frames())).toEqual({ kind: "tab", frame: "r2", index: 1 });
  });

  it("makes a new section at the old place when the pane has room, else a tab there", () => {
    expect(destination(gone("right", 1), frames())).toEqual({ kind: "section", pane: "right", at: 1 });
    expect(destination(gone("right", 5), frames())).toEqual({ kind: "section", pane: "right", at: 2 });
    expect(destination(gone("left", 2), frames({ left: [] }))).toEqual({ kind: "section", pane: "left", at: 0 });
    expect(destination(gone("right", 1), frames({ right: ["a", "b", "c"] }))).toEqual({ kind: "tab", frame: "b", index: 2 });
    expect(destination(gone("right", 9), frames({ right: ["a", "b", "c"] }))).toEqual({ kind: "tab", frame: "c", index: 2 });
  });

  it("keeps a single bottom pane and floats what floated", () => {
    expect(destination(gone("bottom", 0), frames())).toEqual({ kind: "bottom" });
    expect(destination(gone("bottom", 0), frames({ bottom: ["b1"] }))).toEqual({ kind: "tab", frame: "b1", index: 2 });
    expect(destination(gone("float", 0), frames())).toEqual({ kind: "float" });
    expect(destination({ frame: "old", pane: null, index: 0 }, frames())).toEqual({ kind: "default" });
  });
});
