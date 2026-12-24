import { describe, expect, it } from "vitest";
import { COMMAND_READINGS } from "./command-readings";
import type { CommandContext } from "./command-context";
import { CommandRegistry, searchCommandText } from "./command-registry";
import { isKanaOnly } from "./kana";

const context = {} as CommandContext;

function registry(): CommandRegistry {
  const r = new CommandRegistry();
  const noop = (): void => undefined;
  r.register({ id: "maginalia.document.save", title: "保存" }, noop);
  r.register({ id: "maginalia.document.export", title: "Export Markdown" }, noop);
  r.register({ id: "maginalia.editor.toggleBold", title: "太字を切り替え" }, noop);
  r.register({ id: "maginalia.knowledge.import", title: "資料を取り込む…" }, noop);
  r.register({ id: "maginalia.test.kata", title: "テーマを開く" }, noop);
  for (const id of ["maginalia.document.save", "maginalia.document.export", "maginalia.editor.toggleBold", "maginalia.knowledge.import"]) {
    r.addReadings(id, COMMAND_READINGS[id] ?? []);
  }
  return r;
}

describe("romaji and kana reach commands", () => {
  const top = (query: string): string | undefined => registry().search(query, context)[0]?.descriptor.id;

  it("finds 保存 by romaji, hiragana and katakana", () => {
    expect(top("hozon")).toBe("maginalia.document.save");
    expect(top("ほぞん")).toBe("maginalia.document.save");
    expect(top("ホゾン")).toBe("maginalia.document.save");
    expect(top("hoz")).toBe("maginalia.document.save");
  });

  it("accepts Hepburn and Kunrei spellings", () => {
    expect(top("futoji")).toBe("maginalia.editor.toggleBold");
    expect(top("shiryou")).toBe("maginalia.knowledge.import");
    expect(top("siryou")).toBe("maginalia.knowledge.import");
  });

  it("matches katakana titles from romaji without a reading", () => {
    expect(top("te-ma")).toBe("maginalia.test.kata");
  });

  it("keeps English search working and does not turn it into kana", () => {
    expect(top("export")).toBe("maginalia.document.export");
    expect(registry().search("bold", context).map((entry) => entry.descriptor.id)).toContain("maginalia.editor.toggleBold");
  });

  it("highlights kana in a kana title", () => {
    const hit = registry().search("tema", context).find((entry) => entry.descriptor.id === "maginalia.test.kata");
    expect(hit?.titleMatches.length).toBeGreaterThan(0);
  });

  it("searchCommandText accepts romaji for kana file names", () => {
    expect(searchCommandText("ほんだな.md", "hondana")).not.toBeNull();
    expect(searchCommandText("ほんだな.md", "zzzz")).toBeNull();
  });

  it("every reading is hiragana", () => {
    for (const [id, readings] of Object.entries(COMMAND_READINGS)) {
      for (const reading of readings) expect(isKanaOnly(reading.replace(/[・（）()]/gu, "")), `${id}: ${reading}`).toBe(true);
    }
  });

  it("highlights kana matches in category and description", () => {
    const r = new CommandRegistry();
    r.register({ id: "maginalia.test.cat", title: "Sample", category: "テーマ", description: "ほぞんする" }, () => undefined);
    const catHit = r.search("te-ma", context)[0];
    expect(catHit?.categoryMatches.length).toBeGreaterThan(0);
    const descHit = r.search("hozon", context)[0];
    expect(descHit?.descriptionMatches.length).toBeGreaterThan(0);
  });
});
