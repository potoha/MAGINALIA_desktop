// 仕様: WBN-06
import { describe, expect, it } from "vitest";
import {
  EXO_SCALE_ATTRIBUTE,
  EXO_SCALE_STORAGE_KEY,
  applyExoScale,
  normalizeExoScale,
  readExoScale,
  toggleExoScale,
  writeExoScale,
  type ExoScaleStorage
} from "./exo-scale";

function memory(initial?: string): ExoScaleStorage & { value: string | null } {
  const store = { value: initial ?? null } as ExoScaleStorage & { value: string | null };
  store.getItem = (key) => (key === EXO_SCALE_STORAGE_KEY ? store.value : null);
  store.setItem = (key, value) => { if (key === EXO_SCALE_STORAGE_KEY) store.value = value; };
  return store;
}

describe("exo scale", () => {
  it("uses the documented key", () => {
    expect(EXO_SCALE_STORAGE_KEY).toBe("maginalia.exo.scale.v1");
  });

  it("validates: only large is large, everything else is medium", () => {
    expect(normalizeExoScale("large")).toBe("large");
    expect(normalizeExoScale("medium")).toBe("medium");
    for (const bad of [undefined, null, "", "Large", "huge", 1, {}]) expect(normalizeExoScale(bad)).toBe("medium");
  });

  it("toggles between medium and large", () => {
    expect(toggleExoScale("medium")).toBe("large");
    expect(toggleExoScale("large")).toBe("medium");
  });

  it("persists and reads back; bad or missing storage reads medium", () => {
    const store = memory();
    expect(readExoScale(store)).toBe("medium");
    expect(writeExoScale(store, "large")).toBe(true);
    expect(store.value).toBe("large");
    expect(readExoScale(store)).toBe("large");
    expect(readExoScale(memory("nonsense"))).toBe("medium");
    expect(readExoScale(null)).toBe("medium");
    expect(writeExoScale(null, "large")).toBe(false);
    const throwing: ExoScaleStorage = { getItem: () => { throw new Error("denied"); }, setItem: () => { throw new Error("denied"); } };
    expect(readExoScale(throwing)).toBe("medium");
    expect(writeExoScale(throwing, "large")).toBe(false);
  });

  it("writes data-exo-scale on <html>, falling back to medium for an invalid value", () => {
    const attributes = new Map<string, string>();
    const doc = { documentElement: { setAttribute: (k: string, v: string) => { attributes.set(k, v); } } } as unknown as Document;
    expect(applyExoScale(doc, "large")).toBe("large");
    expect(attributes.get(EXO_SCALE_ATTRIBUTE)).toBe("large");
    expect(applyExoScale(doc, "bogus")).toBe("medium");
    expect(attributes.get(EXO_SCALE_ATTRIBUTE)).toBe("medium");
  });
});
