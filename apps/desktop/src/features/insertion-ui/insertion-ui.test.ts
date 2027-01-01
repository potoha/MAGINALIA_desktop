import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { INSERTION_COMMANDS, INSERTION_MENU, TOOLBAR_ENTRIES, TOOLBAR_GROUP_LABELS } from "./manifest";
import { normaliseReading, planEditorialMark, planNote, planRuby, planSupplement, validateRuby } from "./shared/insertion";
import { parseSpecialSyntax } from "../special-syntax/shared/special-syntax";

const srcRoot = path.resolve(__dirname, "../..");
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? files(full) : [full];
  }).filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts"));
}

// IUI-01: ruby and note insertion.
describe("ruby insertion (INS-02)", () => {
  it("wraps the selection as group or mono ruby that the #120 parser reads back", () => {
    const text = "漢字を読む";
    const group = planRuby(text, { start: 0, end: 2 }, "漢字", "かんじ", false)!;
    expect(group.replacement).toBe("(漢字)[かんじ]");
    const mono = planRuby(text, { start: 0, end: 2 }, "漢字", "かん｜じ", true)!;
    expect(mono.replacement).toBe("(漢字)[かん|じ]");
    const next = mono.replacement + text.slice(2);
    expect(parseSpecialSyntax(next)[0]).toMatchObject({ kind: "ruby", base: "漢字", ruby: ["かん", "じ"], mono: true });
  });

  it("inserts typed base at the caret", () => {
    expect(planRuby("あいう", { start: 1, end: 1 }, "吾輩", "わがはい", false)?.replacement).toBe("(吾輩)[わがはい]");
  });

  it("rejects what the parser would not read as ruby", () => {
    expect(validateRuby("", "よみ", false).ok).toBe(false);
    expect(validateRuby("漢(字", "よみ", false).ok).toBe(false);
    expect(validateRuby("漢字", "よ]み", false).ok).toBe(false);
    expect(validateRuby("漢字", "かん|じ|x", true).ok).toBe(false);
    expect(normaliseReading("かん|じ", false)).toBe("かんじ");
    // followed by ( would read as text + link, so the plan refuses
    expect(planRuby("漢字(url)", { start: 0, end: 2 }, "漢字", "かんじ", false)).toBeNull();
  });
});

describe("note insertion (INS-03)", () => {
  it("wraps a selection as a default, head or foot note", () => {
    const text = "本文。補足の説明。続き";
    const range = { start: 3, end: 9 };
    expect(planNote(text, range, "default")?.replacement).toBe("^[補足の説明。]");
    expect(planNote(text, range, "head")?.replacement).toBe("^[\"補足の説明。]");
    expect(planNote(text, range, "foot")?.replacement).toBe("^[_補足の説明。]");
  });

  it("inserts an empty note with the caret inside, and refuses blank lines", () => {
    const empty = planNote("本文", { start: 2, end: 2 }, "foot")!;
    expect(empty.replacement).toBe("^[_]");
    expect(empty.selection).toEqual({ start: 5, end: 5 });
    expect(planNote("一\n\n二", { start: 0, end: 4 }, "default")).toBeNull();
  });
});

// IUI-06: 〔 〕, （ママ） and （傍点引用者）.
describe("editorial marks (0.2.9, #123)", () => {
  it("wraps a supplement in 〔〕 or leaves the caret inside an empty one", () => {
    const text = "彼はそう言った。";
    expect(planSupplement(text, { start: 0, end: 1 })).toEqual({ range: { start: 0, end: 1 }, replacement: "〔彼〕", selection: { start: 3, end: 3 } });
    expect(planSupplement(text, { start: 2, end: 2 })).toEqual({ range: { start: 2, end: 2 }, replacement: "〔〕", selection: { start: 3, end: 3 } });
    expect(planSupplement("a\nb", { start: 0, end: 3 })).toBeNull();
  });
  it("puts （ママ） or （傍点引用者） right after the selection, never twice", () => {
    const text = "誤記の文。";
    expect(planEditorialMark(text, { start: 0, end: 2 }, "sic")).toEqual({ range: { start: 2, end: 2 }, replacement: "（ママ）", selection: { start: 6, end: 6 } });
    expect(planEditorialMark(text, { start: 4, end: 4 }, "emphasis")?.replacement).toBe("（傍点引用者）");
    expect(planEditorialMark("誤記（ママ）", { start: 0, end: 2 }, "sic")).toBeNull();
    expect(planEditorialMark("a\n\nb", { start: 0, end: 4 }, "sic")).toBeNull();
  });
});

// IUI-02, IUI-05: the toolbar entries and the independent module.
describe("insertion UI module (INS-01, INS-05)", () => {
  it("is an independent module registered by one call; the core toolbar list moved into it", () => {
    for (const file of files(__dirname)) {
      const text = readFileSync(file, "utf8");
      expect(text, file).not.toMatch(/from "electron"|from "node:/u);
      if (file.includes(`${path.sep}shared${path.sep}`)) expect(text, file).not.toMatch(/\bdocument\.|from "@codemirror|from "monaco/u);
    }
    const main = readFileSync(path.join(srcRoot, "renderer/main.ts"), "utf8");
    expect(main.match(/registerInsertionUi\(/gu)).toHaveLength(1);
    expect(main).not.toContain('id: "core.utility.undo"');
  });

  it("toolbar entries are unique, grouped with Japanese labels and keep the core ids", () => {
    const ids = TOOLBAR_ENTRIES.map((entry) => entry.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const core of ["core.utility.undo", "core.utility.bold", "core.utility.table", "core.utility.more"]) expect(ids).toContain(core);
    for (const entry of TOOLBAR_ENTRIES) {
      expect(TOOLBAR_GROUP_LABELS[entry.group], entry.id).toBeDefined();
      expect(entry.label).not.toMatch(/^(Undo|Redo|Paragraph|Table|Image|More…)$/u);
    }
    const commandIds = INSERTION_COMMANDS.map((command) => command.id);
    for (const id of commandIds) expect(id).toMatch(/^maginalia\.authoring\.[a-zA-Z]+$/u);
    for (const entry of INSERTION_MENU) expect(entry.command).toMatch(/^maginalia\.(authoring|quote)\./u);
  });
});
