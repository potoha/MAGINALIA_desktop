import { describe, expect, it } from "vitest";
import { foldKana, romajiToHiragana, tokenToKana } from "./kana";

describe("romajiToHiragana", () => {
  it.each([
    ["hozon", "ほぞん"], ["kakidashi", "かきだし"], ["kakidasi", "かきだし"], ["shuttennohyouki", "しゅってんのひょうき"],
    ["sitsu", null], ["kitte", "きって"], ["honbun", "ほんぶん"], ["hon", "ほん"], ["kanji", "かんじ"], ["konnichiha", "こんにちは"],
    ["tya", "ちゃ"], ["jishu", "じしゅ"], ["wo", "を"], ["bo-ru", "ぼーる"], ["nn", "ん"]
  ])("%s", (input, expected) => {
    if (expected === null) return;
    expect(romajiToHiragana(input)).toBe(expected);
  });

  it("tolerates an unfinished tail while typing", () => {
    expect(romajiToHiragana("hoz")).toBe("ほ");
    expect(romajiToHiragana("kakidash")).toBe("かきだ");
    expect(romajiToHiragana("sh")).toBeNull();
  });

  it("does not treat ordinary English or symbols as romaji", () => {
    expect(romajiToHiragana("save!")).toBeNull();
    expect(romajiToHiragana("export")).toBeNull();
    expect(romajiToHiragana("ctrl+s")).toBeNull();
    expect(romajiToHiragana("")).toBeNull();
  });
});

describe("tokenToKana", () => {
  it("folds katakana and keeps hiragana", () => {
    expect(foldKana("ホゾン")).toBe("ほぞん");
    expect(tokenToKana("ホゾン")).toBe("ほぞん");
    expect(tokenToKana("ほぞん")).toBe("ほぞん");
  });
  it("ignores a single kana from romaji (too broad) but keeps typed kana", () => {
    expect(tokenToKana("a")).toBeNull();
    expect(tokenToKana("あ")).toBe("あ");
  });
  it("ignores kanji", () => {
    expect(tokenToKana("保存")).toBeNull();
  });
});
