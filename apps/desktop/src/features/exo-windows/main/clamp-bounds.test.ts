import { describe, expect, it } from "vitest";
import { clampBounds } from "./clamp-bounds";

const primary = { x: 0, y: 0, width: 1920, height: 1040 };
const left = { x: -1280, y: -200, width: 1280, height: 984 };
const min = { width: 280, height: 200 };
const clamp = (x: number, y: number, width: number, height: number) => clampBounds({ x, y, width, height }, [primary, left], primary, min);
const centered = { x: 720, y: 320, width: 480, height: 400 };

// NWN-02: a window is always placed on a display.
describe("clampBounds", () => {
  it("keeps a window that is already on a display, including one with negative coordinates", () => {
    expect(clamp(100, 100, 480, 400)).toEqual({ x: 100, y: 100, width: 480, height: 400 });
    expect(clamp(-1200, -150, 480, 400)).toEqual({ x: -1200, y: -150, width: 480, height: 400 });
  });

  it("moves a partly outside window fully into the work area it overlaps most", () => {
    expect(clamp(1700, 900, 480, 400)).toEqual({ x: 1440, y: 640, width: 480, height: 400 });
    expect(clamp(-400, 100, 480, 400)).toEqual({ x: -480, y: 100, width: 480, height: 400 });
    expect(clamp(100, -100, 480, 400)).toEqual({ x: 100, y: 0, width: 480, height: 400 });
  });

  it("centers on the primary when it is on no display, or only a sliver is", () => {
    expect(clamp(5000, 5000, 480, 400)).toEqual(centered);
    expect(clamp(1900, 100, 480, 400)).toEqual(centered);
    expect(clamp(100, 1030, 480, 400)).toEqual(centered);
  });

  it("shrinks what is too large, grows what is too small, and returns integers", () => {
    expect(clamp(10, 10, 9000, 9000)).toEqual(primary);
    expect(clamp(10.4, 10.6, 10, 10)).toEqual({ x: 10, y: 11, width: 280, height: 200 });
  });
});
