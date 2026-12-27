import { describe, expect, it } from "vitest";
import { planSpecialSyntaxEdit } from "./renderer/register";

describe("planSpecialSyntaxEdit toHalfWidth", () => {
  it("converts prose only and leaves code, QuoteRefs, and link URLs untouched", () => {
    const input = '本文Ａ `ＣＯＤＥ１` <!-- maginalia:quote-ref v1 {"id":"１２３"} --> [名](https://example.test/ＡＢ)';
    const plan = planSpecialSyntaxEdit("maginalia.authoring.toHalfWidth", input, { start: 0, end: input.length });
    expect(plan).not.toBeNull();
    const result = input.slice(0, plan!.range.start) + plan!.replacement + input.slice(plan!.range.end);
    expect(result).toBe('本文A `ＣＯＤＥ１` <!-- maginalia:quote-ref v1 {"id":"１２３"} --> [名](https://example.test/ＡＢ)');
  });
});
