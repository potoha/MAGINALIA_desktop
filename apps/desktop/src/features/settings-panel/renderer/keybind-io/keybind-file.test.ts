import { describe, expect, it } from "vitest";
import {
  KEYBIND_FILE_MAX_CHARS,
  describeIgnored,
  summarizeIgnored,
  truncateForDisplay,
  parseKeybindFile,
  serializeKeybindFile,
  type KeybindParseResult
} from "./keybind-file";

function ok(result: KeybindParseResult) {
  if (result.kind !== "ok") throw new Error(`expected ok, got ${result.problem}`);
  return result;
}

// SET-15.
describe("keybind.json serialization (SET-15 format)", () => {
  it("writes version 1 and sorted overrides, UTF-8 text with a trailing newline", () => {
    const text = serializeKeybindFile({ "maginalia.b.cmd": "Mod+B", "maginalia.a.cmd": "Mod+Shift+P" });
    expect(text.endsWith("\n")).toBe(true);
    expect(JSON.parse(text)).toEqual({ version: 1, overrides: { "maginalia.a.cmd": "Mod+Shift+P", "maginalia.b.cmd": "Mod+B" } });
    expect(text.indexOf("maginalia.a.cmd")).toBeLessThan(text.indexOf("maginalia.b.cmd"));
  });

  it("round-trips through the parser and keeps non-ASCII keys unescaped", () => {
    const text = serializeKeybindFile({ "maginalia.a.cmd": "Mod+あ" });
    expect(text).toContain("あ");
    expect(ok(parseKeybindFile(text, "windows")).entries).toEqual([{ commandId: "maginalia.a.cmd", binding: "Mod+あ" }]);
  });

  it("an empty override set is a valid file", () => {
    expect(ok(parseKeybindFile(serializeKeybindFile({}), "windows")).entries).toEqual([]);
  });
});

describe("keybind.json parsing", () => {
  const platform = "windows" as const;

  it("normalizes chords like the user settings file (Ctrl -> Mod, canonical order and case)", () => {
    const result = ok(parseKeybindFile(JSON.stringify({ version: 1, overrides: { "maginalia.a.cmd": "ctrl+shift+p", "maginalia.b.cmd": "Shift+Alt+k" } }), platform));
    expect(result.entries).toEqual([
      { commandId: "maginalia.a.cmd", binding: "Mod+Shift+P" },
      { commandId: "maginalia.b.cmd", binding: "Alt+Shift+K" }
    ]);
  });

  it("accepts a UTF-8 BOM", () => {
    expect(ok(parseKeybindFile(`﻿${JSON.stringify({ version: 1, overrides: {} })}`, platform)).entries).toEqual([]);
  });

  it.each([
    ["", "empty"],
    ["   \n", "empty"],
    ["{not json", "not-json"],
    ["[]", "not-object"],
    ["null", "not-object"],
    ["{\"overrides\":{}}", "missing-version"],
    ["{\"version\":\"1\",\"overrides\":{}}", "missing-version"],
    ["{\"version\":0,\"overrides\":{}}", "missing-version"],
    ["{\"version\":1}", "bad-overrides"],
    ["{\"version\":1,\"overrides\":[]}", "bad-overrides"],
    ["{\"version\":1,\"overrides\":\"x\"}", "bad-overrides"]
  ])("rejects %j as %s without throwing", (text, problem) => {
    const result = parseKeybindFile(text, platform);
    expect(result.kind).toBe("invalid");
    if (result.kind === "invalid") {
      expect(result.problem).toBe(problem);
      expect(result.message.length).toBeGreaterThan(0);
    }
  });

  it("rejects a newer version and names it", () => {
    const result = parseKeybindFile("{\"version\":2,\"overrides\":{}}", platform);
    expect(result).toMatchObject({ kind: "invalid", problem: "unsupported-version", version: 2 });
    if (result.kind === "invalid") expect(result.message).toContain("version 2");
  });

  it("rejects a file that is far too large", () => {
    expect(parseKeybindFile("x".repeat(KEYBIND_FILE_MAX_CHARS + 1), platform)).toMatchObject({ kind: "invalid", problem: "too-large" });
  });

  it("ignores bad entries with a reason and keeps the good ones", () => {
    const result = ok(parseKeybindFile(JSON.stringify({
      version: 1,
      overrides: {
        "maginalia.good.cmd": "Mod+G",
        "not a command id": "Mod+H",
        "maginalia.bad.key": "Mod+",
        "maginalia.number.key": 5,
        "maginalia.null.key": null,
        "maginalia.empty.key": ""
      }
    }), platform));
    expect(result.entries).toEqual([{ commandId: "maginalia.good.cmd", binding: "Mod+G" }]);
    const reasons = Object.fromEntries(result.ignored.map((entry) => [entry.commandId, entry.reason]));
    expect(reasons).toEqual({
      "not a command id": "invalid-command-id",
      "maginalia.bad.key": "invalid-key",
      "maginalia.number.key": "invalid-key",
      "maginalia.null.key": "invalid-key",
      "maginalia.empty.key": "invalid-key"
    });
  });

  it("an own __proto__ entry is ignored, not applied", () => {
    const result = ok(parseKeybindFile("{\"version\":1,\"overrides\":{\"__proto__\":\"Mod+G\"}}", platform));
    expect(result.entries).toEqual([]);
    expect(result.ignored).toEqual([{ commandId: "__proto__", reason: "invalid-command-id" }]);
  });

  it("a chord used twice in the file is kept by the first command id only, whatever the key order", () => {
    const text = JSON.stringify({ version: 1, overrides: { "maginalia.z.cmd": "Mod+G", "maginalia.a.cmd": "ctrl+g" } });
    const result = ok(parseKeybindFile(text, platform));
    expect(result.entries).toEqual([{ commandId: "maginalia.a.cmd", binding: "Mod+G" }]);
    expect(result.ignored).toEqual([{ commandId: "maginalia.z.cmd", reason: "duplicate-key", raw: "Mod+G", keptCommandId: "maginalia.a.cmd" }]);
    expect(describeIgnored(result.ignored[0]!)).toContain("maginalia.a.cmd");
  });

  it("with a known-command check, an unknown command never takes a chord from a valid entry (R8a)", () => {
    // "maginalia.a.unknown" sorts before "maginalia.z.cmd" and used to keep Mod+G for itself.
    const text = JSON.stringify({ version: 1, overrides: { "maginalia.a.unknown": "Mod+G", "maginalia.z.cmd": "Mod+G" } });
    const known = (id: string): boolean => id === "maginalia.z.cmd";
    const result = ok(parseKeybindFile(text, platform, { isKnownCommand: known }));
    expect(result.entries).toEqual([{ commandId: "maginalia.z.cmd", binding: "Mod+G" }]);
    expect(result.ignored).toEqual([{ commandId: "maginalia.a.unknown", reason: "unknown-command" }]);
  });

  it("without a known-command check the behaviour is unchanged", () => {
    const text = JSON.stringify({ version: 1, overrides: { "maginalia.a.unknown": "Mod+G", "maginalia.z.cmd": "Mod+G" } });
    expect(ok(parseKeybindFile(text, platform)).entries).toEqual([{ commandId: "maginalia.a.unknown", binding: "Mod+G" }]);
  });
});

describe("display truncation (R8c)", () => {
  it("shortens long text with an ellipsis and keeps short text and surrogate pairs intact", () => {
    expect(truncateForDisplay("abc", 5)).toBe("abc");
    expect(truncateForDisplay("a".repeat(100), 10)).toBe(`${"a".repeat(9)}…`);
    const emoji = "😀".repeat(20);
    const cut = truncateForDisplay(emoji, 5);
    expect(Array.from(cut)).toHaveLength(5);
    expect(cut.endsWith("…")).toBe(true);
  });

  it("describeIgnored truncates the raw key and the command id", () => {
    const text = describeIgnored({ commandId: `maginalia.${"x".repeat(500)}`, reason: "invalid-key", raw: "k".repeat(500) });
    expect(text.length).toBeLessThan(300);
    expect(text).toContain("…");
  });
});

describe("summarizeIgnored (R8d)", () => {
  it("counts by actual reason", () => {
    expect(summarizeIgnored([
      { commandId: "a", reason: "invalid-command-id" },
      { commandId: "maginalia.b.c", reason: "unknown-command" },
      { commandId: "maginalia.d.e", reason: "unknown-command" }
    ])).toBe("コマンド ID の形式が正しくない 1 件、このアプリに存在しないコマンド 2 件");
  });
});
