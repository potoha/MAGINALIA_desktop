// NUM-01, NUM-02, NUM-03, NUM-04, NUM-05, NUM-06: the planners, the era conversion and the dictionary.
import { describe, expect, it } from "vitest";
import { effectiveDictionary, parseDictionaryLines, restoreUserDictionary } from "./shared/dictionary";
import { eraByName, eraToWestern, findEraConversion, westernToEra } from "./shared/era";
import { formatArabic, formatNamed, formatPositional, parseArabicNumber, parseKanjiNumber } from "./shared/kanji-number";
import { maskMarkup } from "./shared/mask";
import { planArabicToKanji, planKanjiToArabic, planUnifyKanji, planWidth, toFullWidth, toHalfWidth } from "./shared/candidates";

const pick = (plan: { candidates: readonly { original: string; options: readonly { replacement: string }[]; verdict: string }[] }) =>
  plan.candidates.map((c) => `${c.original}→${c.options[0]!.replacement}${c.verdict === "ask" ? "?" : ""}`);

describe("kanji numerals (0.2.18)", () => {
  it("parses positional and named forms", () => {
    expect(parseKanjiNumber("二九八〇")).toEqual({ value: 2980n, style: "positional", hasLargeUnit: false });
    expect(parseKanjiNumber("二千九百八十")).toEqual({ value: 2980n, style: "named", hasLargeUnit: false });
    expect(parseKanjiNumber("千九百四十五")?.value).toBe(1945n);
    expect(parseKanjiNumber("二万五千")).toEqual({ value: 25000n, style: "named", hasLargeUnit: true });
    expect(parseKanjiNumber("二万五〇〇〇")).toEqual({ value: 25000n, style: "positional", hasLargeUnit: true });
    expect(parseKanjiNumber("一")).toEqual({ value: 1n, style: "positional", hasLargeUnit: false });
    expect(parseKanjiNumber("十")?.value).toBe(10n);
    expect(parseKanjiNumber("二〇二四〇一〇一")?.value).toBe(20240101n);
    expect(parseKanjiNumber("二千九百八〇")).toBeNull();
    expect(parseKanjiNumber("万五千")).toBeNull();
    expect(parseKanjiNumber("五千万三億")).toBeNull();
  });
  it("formats in each style", () => {
    expect(formatPositional(2980n)).toBe("二九八〇");
    expect(formatNamed(2980n)).toBe("二千九百八十");
    expect(formatNamed(1945n)).toBe("千九百四十五");
    expect(formatNamed(10005n)).toBe("一万五");
    expect(formatPositional(25000n, true)).toBe("二万五〇〇〇");
    expect(formatArabic(25000n, true)).toBe("2万5000");
    expect(formatArabic(25000n, false)).toBe("25000");
  });
  it("parses arabic tokens", () => {
    expect(parseArabicNumber("1,980")).toEqual({ value: 1980n, fraction: "", hasLargeUnit: false });
    expect(parseArabicNumber("２９８０")?.value).toBe(2980n);
    expect(parseArabicNumber("3.14")).toEqual({ value: 3n, fraction: "14", hasLargeUnit: false });
    expect(parseArabicNumber("2万5000")).toEqual({ value: 25000n, fraction: "", hasLargeUnit: true });
    expect(parseArabicNumber("1,2")).toBeNull();
  });
});

describe("kanji → arabic, reviewed one by one", () => {
  it("replaces numbers with units, asks about bare or ambiguous ones, excludes idioms", () => {
    const text = "第一章で一般に言われる統一の話。一九四五年八月、三人が来た。一番よい案と一番目の案。二万五千円。";
    const plan = planKanjiToArabic(text, { keepLargeUnits: true });
    expect(pick(plan)).toEqual(["一→1", "一九四五→1945", "八→8", "三→3", "一→1?", "一→1", "二万五千→2万5000"]);
    expect(plan.excluded).toBe(2);
    expect(plan.candidates[4]!.word).toContain("一番");
  });
  it("asks when no unit follows and keeps 第一 (firstly) for the user", () => {
    const plan = planKanjiToArabic("第一に、七五三と四六時中。十二支。", { keepLargeUnits: false });
    expect(pick(plan)).toEqual(["一→1?"]);
    expect(plan.excluded).toBe(3);
  });
  it("never touches markup", () => {
    const text = "<!-- maginalia:quote-ref v1 {\"n\":\"一年\"} -->\n`三人`\n[一冊](https://e.x/三人)\n五人。";
    expect(pick(planKanjiToArabic(text, { keepLargeUnits: false }))).toEqual(["一→1", "五→5"]);
  });
  it("uses the user dictionary, including removing a built-in entry", () => {
    const user = restoreUserDictionary({ exclude: ["三人組"], ask: ["-一番"] });
    const plan = planKanjiToArabic("三人組と一番よい。", { keepLargeUnits: false, dictionary: effectiveDictionary(user) });
    expect(pick(plan)).toEqual(["一→1"]);
    expect(plan.excluded).toBe(1);
  });
  it("limits to the selection", () => {
    expect(pick(planKanjiToArabic("三人と五人", { keepLargeUnits: false, range: { start: 3, end: 5 } }))).toEqual(["五→5"]);
  });
});

describe("arabic → kanji", () => {
  it("writes positional or named, leaves identifiers, asks about joined numbers", () => {
    const text = "1945年に3人。A4とCOVID-19。2024/01/01。3.5倍。";
    expect(pick(planArabicToKanji(text, { style: "positional" }))).toEqual(["1945→一九四五", "3→三", "2024→二〇二四?", "01→〇一?", "01→〇一?", "3.5→三・五"]);
    expect(pick(planArabicToKanji("1945年、2万5000円", { style: "named" }))).toEqual(["1945→千九百四十五", "2万5000→二万五千"]);
  });
  it("leaves ordered-list markers and footnote labels", () => {
    expect(pick(planArabicToKanji("1. 本文[^2]と3冊\n\n[^2]: 注", { style: "named" }))).toEqual(["3→三"]);
  });
});

describe("unify kanji notation", () => {
  it("converts between 位取り and 命数", () => {
    expect(pick(planUnifyKanji("二九八〇円と二千九百八十円、一人。", { style: "named" }))).toEqual(["二九八〇→二千九百八十"]);
    expect(pick(planUnifyKanji("二九八〇円と二千九百八十円、二十人。", { style: "positional" }))).toEqual(["二千九百八十→二九八〇", "二十→二〇"]);
    expect(planUnifyKanji("十二分に。", { style: "positional" }).excluded).toBe(1);
  });
});

describe("era conversion at the cursor", () => {
  it("knows era ranges", () => {
    expect(eraToWestern(eraByName("昭和")!, 20)).toBe(1945);
    expect(eraToWestern(eraByName("昭和")!, 65)).toBeNull();
    expect(westernToEra(1989).map((e) => `${e.era.name}${e.year}`)).toEqual(["平成1", "昭和64"]);
    expect(westernToEra(1989, 1, 5).map((e) => e.era.name)).toEqual(["昭和"]);
    expect(westernToEra(1989, 1, 8).map((e) => e.era.name)).toEqual(["平成"]);
    expect(westernToEra(2019, 6).map((e) => e.era.name)).toEqual(["令和"]);
    expect(westernToEra(1841).map((e) => e.era.name)).toEqual(["天保"]);
  });
  it("converts 和暦 to 西暦 in three forms", () => {
    const text = "それは昭和20年のこと。";
    const found = findEraConversion(text, { start: 5, end: 5 })!;
    expect(found).toMatchObject({ start: 3, end: 8, original: "昭和20年", direction: "to-western" });
    expect(found.options.map((o) => o.replacement)).toEqual(["1945年", "1945年（昭和20年）", "昭和20年（1945年）"]);
    expect(findEraConversion("昭和二十年", { start: 1, end: 1 })!.options[0]!.replacement).toBe("一九四五年");
    expect(findEraConversion("令和元年", { start: 0, end: 0 })!.options[0]!.replacement).toBe("2019年");
    expect(findEraConversion("昭和20", { start: 0, end: 0 })!.options[0]!.replacement).toBe("1945");
  });
  it("converts 西暦 to 和暦, offering both eras in a boundary year", () => {
    const found = findEraConversion("1989年に", { start: 2, end: 2 })!;
    expect(found.direction).toBe("to-era");
    expect(found.options.map((o) => o.replacement).filter((_, i) => i % 3 === 0)).toEqual(["平成元年", "昭和64年"]);
    expect(found.note).toContain("改元");
    expect(findEraConversion("1989年1月5日", { start: 0, end: 0 })!.options[0]!.replacement).toBe("昭和64年");
    expect(findEraConversion("一九四五年", { start: 0, end: 0 })!.options[0]!.replacement).toBe("昭和二十年");
    expect(findEraConversion("西暦1945年", { start: 0, end: 0 })!.options.map((o) => o.replacement)).toEqual(["昭和20年", "昭和20年（西暦1945年）", "西暦1945年（昭和20年）"]);
  });
  it("needs 年 after pre-modern era names and returns null away from a year", () => {
    expect(findEraConversion("文化2の話", { start: 0, end: 0 })).toBeNull();
    expect(findEraConversion("文化2年の話", { start: 0, end: 0 })!.options[0]!.replacement).toBe("1805年");
    expect(findEraConversion("ただの文", { start: 1, end: 1 })).toBeNull();
  });
});

describe("half-width / full-width", () => {
  it("converts both ways", () => {
    expect(toFullWidth("COVID-19")).toBe("ＣＯＶＩＤ－１９");
    expect(toHalfWidth("ＣＯＶＩＤ－１９")).toBe("COVID-19");
  });
  it("applies the four modes with n", () => {
    const text = "Ａ案とKantとＫａｎｔと2024年と３人";
    const run = (mode: "half" | "half-up-to-n" | "full-up-to-n" | "full", scope: "letters-and-digits" | "letters" = "letters-and-digits") =>
      pick(planWidth(text, { mode, n: 2, scope }));
    expect(run("half")).toEqual(["Ａ→A", "Ｋａｎｔ→Kant", "３→3"]);
    expect(run("full")).toEqual(["Kant→Ｋａｎｔ", "2024→２０２４"]);
    expect(run("full-up-to-n")).toEqual(["Ｋａｎｔ→Kant"]);
    expect(run("half-up-to-n")).toEqual(["Ａ→A", "Kant→Ｋａｎｔ", "2024→２０２４", "３→3"]);
    expect(run("half", "letters")).toEqual(["Ａ→A", "Ｋａｎｔ→Kant"]);
  });
  it("leaves URLs and tags", () => {
    expect(pick(planWidth("<br>https://ex.am/ple Ｗｅｂ", { mode: "half", n: 2, scope: "letters" }))).toEqual(["Ｗｅｂ→Web"]);
  });
});

describe("dictionary", () => {
  it("parses lines", () => {
    expect(parseDictionaryLines("一般\n\n# コメント\n 統一 \n一般")).toEqual(["一般", "統一"]);
  });
  it("masks markup to the same length", () => {
    const text = "a`b`c<!-- x -->d";
    expect(maskMarkup(text)).toHaveLength(text.length);
  });
});
