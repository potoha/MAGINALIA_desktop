import { readFileSync } from "node:fs";
import path from "node:path";
import { SearchQuery } from "@codemirror/search";
import { EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { COUNT_LIMIT, countMatches, statusOf } from "./search-count";

const state = EditorState.create({ doc: "先生は言った。\nKokoro の先生。kokoro と先生" });
const NOWHERE = { from: 0, to: 0 };
const status = (config: ConstructorParameters<typeof SearchQuery>[0], selection = NOWHERE, of = state) => {
  const query = new SearchQuery(config);
  return statusOf(query, countMatches(query, of, COUNT_LIMIT), selection);
};

describe("the number of matches in the search panel (EDT-17)", () => {
  it("says how many there are, and which one is selected", () => {
    expect(status({ search: "先生" })).toEqual({ text: "3 件", problem: false });
    expect(status({ search: "先生" }, { from: 0, to: 2 })).toEqual({ text: "1 / 3", problem: false });
    expect(status({ search: "先生" }, { from: 0, to: 1 }).text).toBe("3 件");
  });

  it("follows the options of the search", () => {
    expect(status({ search: "kokoro" }).text).toBe("2 件");
    expect(status({ search: "kokoro", caseSensitive: true }).text).toBe("1 件");
    expect(status({ search: "k.k", regexp: true }).text).toBe("2 件");
  });

  it("says why nothing is found, and nothing for an empty field", () => {
    expect(status({ search: "" })).toEqual({ text: "", problem: false });
    expect(status({ search: "鴎外" })).toEqual({ text: "見つかりません", problem: true });
    expect(status({ search: "(", regexp: true })).toEqual({ text: "書き方の誤り", problem: true });
  });

  it("stops counting at the limit", () => {
    expect(status({ search: "あ" }, NOWHERE, EditorState.create({ doc: "あ".repeat(COUNT_LIMIT * 3) })).text).toBe("1000 件以上");
  });
});

describe("the colours of the search panel (EDT-17)", () => {
  it("are the theme's only", () => {
    const rules = readFileSync(path.join(__dirname, "cm6-editor.css"), "utf8").split("\n").filter((line) => /search/iu.test(line.split("{")[0]!));
    expect(rules.length).toBeGreaterThan(3);
    expect(rules.filter((line) => /#[0-9a-f]{3,8}\b|\brgba?\(|\bhsla?\(/iu.test(line))).toEqual([]);
  });
});
