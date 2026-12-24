import { describe, expect, it } from "vitest";
import { cssColorToHex } from "./title-bar";

const painted = (data: readonly number[]) => () => ({
  fillStyle: "", fillRect: () => undefined, clearRect: () => undefined, getImageData: () => ({ data }) as unknown as ImageData
});

describe("cssColorToHex", () => {
  it("reads hex and rgb() without a canvas", () => {
    const none = () => null;
    expect(cssColorToHex("#F4F1EB", none)).toBe("#f4f1eb");
    expect(cssColorToHex("rgb(244, 241, 235)", none)).toBe("#f4f1eb");
    expect(cssColorToHex("rgba(36 49 61 / 50%)", none)).toBe("#24313d");
    expect(cssColorToHex("rgba(0, 0, 0, 0)", none)).toBeNull();
    expect(cssColorToHex("", none)).toBeNull();
  });

  it("paints any other colour and reads it back", () => {
    expect(cssColorToHex("color-mix(in srgb, red 50%, blue)", painted([128, 0, 128, 255]))).toBe("#800080");
    expect(cssColorToHex("oklch(0.5 0.1 20)", painted([0, 0, 0, 0]))).toBeNull();
  });
});
