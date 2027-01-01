import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CM6_EDITOR_COMMANDS } from "./manifest";
import { SPECIAL_SYNTAX_COMMANDS, SPECIAL_SYNTAX_DEFAULT_KEYBINDINGS } from "../special-syntax/manifest";
import { DEFAULT_KEYBINDINGS } from "../../renderer/keybinding-service";

const srcRoot = path.resolve(__dirname, "../..");

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? files(full) : [full];
  }).filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts"));
}

describe("0.2.5 editor modules boundary (EDT-08)", () => {
  it("never import Electron or Node; shared code has no DOM or editor dependency", () => {
    for (const root of [__dirname, path.join(srcRoot, "features/special-syntax")]) {
      for (const file of files(root)) {
        const text = readFileSync(file, "utf8");
        expect(text, file).not.toMatch(/from "electron"|from "node:/u);
        if (file.includes(`${path.sep}shared${path.sep}`)) expect(text, file).not.toMatch(/from "@codemirror\/(?:view|commands|search|autocomplete)"|from "monaco|\bdocument\./u);
      }
    }
  });

  it("the renderer entry gains only the registration calls", () => {
    const main = readFileSync(path.join(srcRoot, "renderer/main.ts"), "utf8");
    expect(main.match(/createEditorSurface\(/gu)).toHaveLength(1);
    expect(main.match(/registerCm6Editor\(/gu)).toHaveLength(1);
    expect(main.match(/registerSpecialSyntax\(/gu)).toHaveLength(1);
    // Keys pressed inside the editor are recognised by its class.
    expect(main).toContain('target.closest(".maginalia-cm6")');
  });

  // SYN-05: the default key of the retreat command.
  it("command ids are namespaced and unique; the retreat default key is in the central table", () => {
    const ids = [...CM6_EDITOR_COMMANDS, ...SPECIAL_SYNTAX_COMMANDS].map((command) => command.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^maginalia\.(?:editor|authoring)\.[a-zA-Z]+$/u);
    for (const [id, key] of Object.entries(SPECIAL_SYNTAX_DEFAULT_KEYBINDINGS)) expect(DEFAULT_KEYBINDINGS[id]).toBe(key);
  });
});
