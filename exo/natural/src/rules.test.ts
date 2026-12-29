// 仕様: WBN-08
import { describe, expect, it } from "vitest";
import { canDrop, maxBottomHeight, regionOf, splitTree, type DropPosition, type DropQuestion, type Region } from "./rules";

const ask = (over: Partial<DropQuestion> & { region?: Region | "float"; tabStrip?: boolean }): boolean => canDrop({
  kind: over.kind ?? "panel",
  target: over.target ?? { type: "group", region: over.region ?? "left", tabStrip: over.tabStrip ?? false },
  position: over.position ?? "center",
  sections: over.sections ?? 1,
  occupied: over.occupied ?? new Set<Region>(["left", "center", "right", "bottom"])
}).ok;

describe("natural dock rules", () => {
  it("a side pane takes up to three sections and no fourth", () => {
    for (const region of ["left", "right"] as const) {
      for (const position of ["top", "bottom"] as DropPosition[]) {
        expect(ask({ region, position, sections: 2 })).toBe(true);
        expect(ask({ region, position, sections: 3 })).toBe(false);
      }
      expect(ask({ region, position: "center", sections: 3 })).toBe(true);
      expect(ask({ region, position: "left", sections: 1 })).toBe(false);
    }
  });

  it("the bottom pane is never split; tabs are fine", () => {
    for (const position of ["top", "bottom", "left", "right"] as DropPosition[]) expect(ask({ region: "bottom", position })).toBe(false);
    expect(ask({ region: "bottom", position: "center" })).toBe(true);
    expect(ask({ region: "bottom", position: "left", tabStrip: true })).toBe(true);
    expect(ask({ target: { type: "edge" }, position: "bottom" })).toBe(false);
  });

  it("panels never enter the document area and documents never leave it", () => {
    for (const position of ["top", "bottom", "left", "right", "center"] as DropPosition[]) {
      expect(ask({ region: "center", position })).toBe(false);
      for (const region of ["left", "right", "bottom", "float"] as const) expect(ask({ kind: "document", region, position })).toBe(false);
      expect(ask({ kind: "document", region: "center", position })).toBe(true);
      expect(ask({ kind: "document", target: { type: "edge" }, position })).toBe(false);
    }
  });

  it("the outer edge only opens a pane that does not exist yet", () => {
    const occupied = new Set<Region>(["center"]);
    for (const position of ["left", "right"] as const) expect(ask({ target: { type: "edge" }, position, occupied })).toBe(true);
    // The outer bottom edge spans the side panes too, so it is refused even without a bottom pane.
    for (const position of ["top", "bottom"] as const) expect(ask({ target: { type: "edge" }, position, occupied })).toBe(false);
  });

  it("reads nested document splits back from their boxes", () => {
    const at = (id: string, left: number, top: number, right: number, bottom: number) => ({ id, box: { left, top, right, bottom } });
    expect(splitTree([at("a", 0, 0, 10, 10)])).toEqual({ leaf: "a" });
    expect(splitTree([at("c", 100, 100, 200, 200), at("a", 0, 0, 100, 200), at("b", 100, 0, 200, 100)])).toEqual({
      direction: "right",
      children: [{ leaf: "a" }, { direction: "below", children: [{ leaf: "b" }, { leaf: "c" }] }]
    });
  });

  it("classifies frames around the documents and caps the bottom pane", () => {
    const center = { left: 200, top: 40, right: 800, bottom: 500 };
    expect(regionOf({ left: 0, top: 40, right: 200, bottom: 600 }, center)).toBe("left");
    expect(regionOf({ left: 800, top: 40, right: 1000, bottom: 600 }, center)).toBe("right");
    expect(regionOf({ left: 200, top: 500, right: 800, bottom: 600 }, center)).toBe("bottom");
    expect(regionOf(center, center)).toBe("center");
    expect(maxBottomHeight(600, 200)).toBe(200);
    expect(maxBottomHeight(300, 300) * 3).toBeLessThanOrEqual(600 - maxBottomHeight(300, 300));
  });
});
