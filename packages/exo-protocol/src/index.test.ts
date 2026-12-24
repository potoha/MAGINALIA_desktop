import { describe, expect, expectTypeOf, it } from "vitest";
import {
  EXO_IDS,
  EXO_PROTOCOL_VERSION,
  EXO_SLOT_IDS,
  ExoUnsupportedError,
  isExoProtocolCompatible,
  isSelectableExoId,
  parseExoProtocolVersion,
  type ExoCommandDescriptor,
  type ExoModule,
  type ExoProtocol,
  type ExoWindows
} from "./index";

describe("exo protocol version", () => {
  it("is 1.5 and parses as major.minor", () => {
    expect(EXO_PROTOCOL_VERSION).toBe("1.6");
    expect(parseExoProtocolVersion(EXO_PROTOCOL_VERSION)).toEqual({ major: 1, minor: 6 });
    expect(parseExoProtocolVersion("1")).toBeNull();
    expect(parseExoProtocolVersion("1.0.0")).toBeNull();
    expect(parseExoProtocolVersion("x.y")).toBeNull();
  });

  it("accepts caret and exact ranges, and rejects the rest", () => {
    expect(isExoProtocolCompatible("^1.0")).toBe(true);
    expect(isExoProtocolCompatible("^1.0", "1.4")).toBe(true);
    expect(isExoProtocolCompatible("^1.2", "1.1")).toBe(false);
    expect(isExoProtocolCompatible("^2.0")).toBe(false);
    expect(isExoProtocolCompatible("1.6")).toBe(true);
    expect(isExoProtocolCompatible("1.0", "1.1")).toBe(false);
    expect(isExoProtocolCompatible("latest")).toBe(false);
    expect(isExoProtocolCompatible("^1.0", "broken")).toBe(false);
  });
});

describe("exo protocol shape", () => {
  it("names the shipped exo and the slot vocabulary", () => {
    expect([...EXO_IDS]).toEqual(["classic", "natural", "simple", "rescue"]);
    expect(EXO_SLOT_IDS).toContain("context-bar");
    expect(isSelectableExoId("natural")).toBe(true);
    expect(isSelectableExoId("classic")).toBe(true);
    expect(isSelectableExoId("rescue")).toBe(false);
    expect(isSelectableExoId(undefined)).toBe(false);
  });

  it("exposes the seven windows (commands, state, slots, toolkit, storage, theme, windows)", () => {
    expectTypeOf<ExoProtocol>().toHaveProperty("commands");
    expectTypeOf<ExoProtocol>().toHaveProperty("state");
    expectTypeOf<ExoProtocol>().toHaveProperty("slots");
    expectTypeOf<ExoProtocol>().toHaveProperty("toolkit");
    expectTypeOf<ExoProtocol>().toHaveProperty("storage");
    expectTypeOf<ExoProtocol>().toHaveProperty("theme");
    expectTypeOf<ExoProtocol>().toHaveProperty("windows");
    expectTypeOf<ExoProtocol["commands"]["execute"]>().returns.toMatchTypeOf<Promise<unknown>>();
    expectTypeOf<ExoProtocol["commands"]["keybindingFor"]>().returns.toEqualTypeOf<string | null>();
    expectTypeOf<ExoModule["activate"]>().parameter(0).toEqualTypeOf<ExoProtocol>();
  });

  it("is structurally satisfied by a core command descriptor that carries extra fields", () => {
    const core = { id: "maginalia.document.save", title: "保存", extra: 1 } as const;
    const exoSide: ExoCommandDescriptor = core;
    expect(exoSide.id).toBe("maginalia.document.save");
  });

  it("describes an unsupported windows window without throwing at construction", async () => {
    const unsupported: ExoWindows = {
      supported: false,
      open: () => Promise.reject(new ExoUnsupportedError("windows.open")),
      close: () => Promise.reject(new ExoUnsupportedError("windows.close")),
      focus: () => Promise.reject(new ExoUnsupportedError("windows.focus")),
      clampBounds: () => Promise.reject(new ExoUnsupportedError("windows.clampBounds")),
      onDidClose: () => () => undefined,
      onDidChangeBounds: () => () => undefined,
      adopt: () => () => undefined,
      setTitleBar: () => undefined
    };
    await expect(unsupported.open({ id: "w1", url: "x" })).rejects.toBeInstanceOf(ExoUnsupportedError);
    await expect(unsupported.focus("w1")).rejects.toMatchObject({ name: "ExoUnsupportedError", feature: "windows.focus" });
  });
});
