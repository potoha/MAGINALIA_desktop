// PRE-01, PRE-02, PRE-03, PRE-04, PRE-05, PRE-06, PRE-07: what the check lists, its summary and its module.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { PREFLIGHT_COMMANDS } from "./manifest";
import { collectPreflightIssues, maskNonProse, quoteProblemMessage, summarisePreflight } from "./shared/preflight";

describe("pre-export check (0.2.9, #123)", () => {
  it("reports nothing for a clean manuscript", () => {
    const issues = collectPreflightIssues("# 題\n\n本文^[注の中身]。(漢字)[かんじ]\n", []);
    expect(issues).toEqual([]);
    expect(summarisePreflight(issues)).toBe("問題は見つかりませんでした。");
  });

  it("turns resolver problems into errors with their range and line", () => {
    const text = "一行目\n<!-- maginalia:quote-ref v1 {} -->\n";
    const issues = collectPreflightIssues(text, [{ offset: 4, length: 34, code: "excerpt-stale" }]);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ severity: "error", kind: "quote-unresolved", line: 2, range: { start: 4, end: 38 } });
    expect(issues[0]!.message).toBe(quoteProblemMessage("excerpt-stale"));
    expect(summarisePreflight(issues)).toBe("書き出しを止める問題 1 件があります。");
  });

  it("reports a document-wide error when the resolver is unavailable", () => {
    const issues = collectPreflightIssues("本文", "unavailable");
    expect(issues[0]).toMatchObject({ severity: "error", kind: "quote-check-unavailable", range: null, line: 0 });
  });

  it("finds empty and unclosed notes", () => {
    const issues = collectPreflightIssues("空の注^[]。閉じない^[注の途中\n", []);
    expect(issues.map((issue) => issue.kind)).toEqual(["note-empty", "note-unclosed"]);
  });

  // SYN-09: an unwritten note body is warned about.
  it("warns about a prepared note body nobody has written", () => {
    const issues = collectPreflightIssues("本文[^1]。\n\n[^1]: \n", []);
    expect(issues.map((issue) => [issue.kind, issue.line])).toEqual([["note-empty", 3]]);
  });
  it("finds footnote numbers without a body and bodies nobody cites", () => {
    const text = "本文[^1]と[^2]。\n\n[^1]: 一つ目。\n[^3]: 使われない。\n";
    const issues = collectPreflightIssues(text, []);
    expect(issues.map((issue) => [issue.kind, issue.line])).toEqual([["footnote-undefined", 1], ["footnote-unused", 4]]);
  });

  it("finds empty links and images", () => {
    const issues = collectPreflightIssues("[ここ]() と ![図]( )\n", []);
    expect(issues.map((issue) => issue.message)).toEqual(["リンク先が空です。", "画像の場所が空です。"]);
  });

  it("ignores retreated text, code and comments", () => {
    const text = "%% 退避^[] [^9]\n\n`^[` と\n\n```\n[^8] ^[\n```\n\n<!-- [x]() -->\n";
    const issues = collectPreflightIssues(text, [{ offset: 0, length: 4, code: "quote-not-found" }]);
    expect(issues).toEqual([]);
    expect(maskNonProse("a`b`c")).toBe("a   c");
  });

  it("is one palette command in an independent module", () => {
    expect(PREFLIGHT_COMMANDS.map((command) => command.id)).toEqual(["maginalia.document.preflight"]);
    expect(PREFLIGHT_COMMANDS[0]!.keywords).toContain("チェック");
    const main = readFileSync(path.resolve(__dirname, "../../renderer/main.ts"), "utf8");
    expect(main.match(/registerPreflight\(/gu)).toHaveLength(1);
  });

  it("warns about an inline quotation that is too long (QIN-07, D-QIN-06)", () => {
    const text = "本文<!-- maginalia:quote-ref v2 {} -->続き";
    const issues = collectPreflightIssues(text, [], [{ offset: 2, length: 34, characters: 180, limit: 100 }]);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ severity: "warning", kind: "quote-inline-long", range: { start: 2, end: 36 } });
    expect(issues[0]!.message).toContain("180字");
  });
});
