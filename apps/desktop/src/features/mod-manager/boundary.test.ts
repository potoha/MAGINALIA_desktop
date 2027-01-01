import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { MOD_MANAGER_COMMANDS } from "./manifest";
import { MOD_PERMISSIONS, MOD_PERMISSION_LABELS, validateTransformOutput } from "./shared/mod-contract";
import { describeMod, describePermissions } from "./renderer/mod-dialogs";

const moduleRoot = __dirname;
const srcRoot = path.resolve(moduleRoot, "../..");

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? files(full) : [full];
  }).filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts"));
}

// MOD-05, MOD-07: searchable command ids, permission labels and the hook output.
describe("MOD manager module boundary", () => {
  it("never imports Electron; shared code imports no DOM/Node; renderer imports no Node or main", () => {
    for (const file of files(moduleRoot)) {
      const text = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//gu, "").replace(/^\s*\/\/.*$/gmu, "");
      expect(text, file).not.toMatch(/from "electron"/u);
      if (file.includes(`${path.sep}shared${path.sep}`)) {
        expect(text, file).not.toMatch(/from "node:|\bwindow\.|\bdocument\.(?:createElement|body|querySelector)/u);
        // shared code may refer to the Mod host only for types
        expect(text, file).not.toMatch(/^import \{[^}]*\} from "\.\.\/\.\.\/\.\.\/mod-host"/mu);
      }
      if (file.includes(`${path.sep}renderer${path.sep}`)) expect(text, file).not.toMatch(/from "node:|from "\.\.\/main|^import \{[^}]*\} from "\.\.\/\.\.\/\.\.\/mod-host"/mu);
    }
  });

  it("the application files gain only the registration calls", () => {
    const renderer = readFileSync(path.join(srcRoot, "renderer/main.ts"), "utf8");
    expect(renderer.match(/registerModManager\(/gu)).toHaveLength(1);
    const main = readFileSync(path.join(srcRoot, "main.ts"), "utf8");
    expect(main.match(/registerModManagerMain\(/gu)).toHaveLength(1);
    const preload = readFileSync(path.join(srcRoot, "preload-api.ts"), "utf8");
    expect(preload).toContain("modManager: createModManagerPreloadApi(invoke),");
  });

  it("command ids are namespaced, unique and searchable in Japanese", () => {
    const ids = MOD_MANAGER_COMMANDS.map((command) => command.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const command of MOD_MANAGER_COMMANDS) {
      expect(command.id).toMatch(/^maginalia\.mods\.[a-zA-Z]+$/u);
      expect(command.keywords.some((keyword) => /[ぁ-んァ-ン一-龠]/u.test(keyword))).toBe(true);
    }
  });

  it("every permission has a Japanese label", () => {
    for (const permission of MOD_PERMISSIONS) expect(MOD_PERMISSION_LABELS[permission]).toMatch(/[ぁ-ん]/u);
  });

  it("describes MODs in one line", () => {
    expect(describeMod({ directoryName: "x", id: "dev.x", name: "詩歌", version: "0.1.0", state: "disabled" })).toBe("詩歌 0.1.0（無効）");
    expect(describeMod({ directoryName: "broken", id: null, name: null, version: null, state: "error" })).toBe("broken（エラー）");
    expect(describePermissions({})).toBe("権限: なし");
    expect(describePermissions({ permissions: ["export.transform"] })).toBe("権限: 書き出すときに引用や本文の形を整える");
  });
});

describe("validateTransformOutput", () => {
  const citation = { authors: [], title: "", publisher: "", publishedDate: "", pageLabel: "" };
  const input = { format: "markdown", quotes: [
    { index: 0, display: "block", text: "a", provenance: "（A）", citation },
    { index: 1, display: "inline", text: "b", provenance: "（B）", citation }
  ] };

  it("merges only the listed quotations", () => {
    const result = validateTransformOutput("export.quote", input, { quotes: [{ index: 1, provenance: "（B より孫引き）" }] });
    expect(result.kind).toBe("valid");
    const value = (result as { value: typeof input }).value;
    expect(value.quotes.map((quote) => [quote.text, quote.provenance])).toEqual([["a", "（A）"], ["b", "（B より孫引き）"]]);
    expect(input.quotes[1]?.provenance).toBe("（B）"); // the input is not mutated
  });

  it("refuses unknown keys, out-of-range or repeated indexes and non-strings", () => {
    expect(validateTransformOutput("export.quote", input, { quotes: [{ index: 2, text: "x" }] }).kind).toBe("invalid");
    expect(validateTransformOutput("export.quote", input, { quotes: [{ index: 0, text: "x" }, { index: 0, text: "y" }] }).kind).toBe("invalid");
    expect(validateTransformOutput("export.quote", input, { quotes: [{ index: 0, text: 1 }] }).kind).toBe("invalid");
    expect(validateTransformOutput("export.quote", input, { quotes: [{ index: 0, citation: {} }] }).kind).toBe("invalid");
    expect(validateTransformOutput("export.quote", input, "text").kind).toBe("invalid");
  });

  it("export.document returns { text } only", () => {
    expect(validateTransformOutput("export.document", { format: "pdf", text: "a" }, { text: "b" })).toEqual({ kind: "valid", value: { format: "pdf", text: "b" } });
    expect(validateTransformOutput("export.document", { format: "pdf", text: "a" }, { text: "b", format: "docx" }).kind).toBe("invalid");
  });
});
