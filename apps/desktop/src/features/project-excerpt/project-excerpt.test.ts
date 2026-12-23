import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { PROJECT_EXCERPT_COMMANDS } from "./manifest";
import { bodyStart, checkExcerpt, planStaticExcerpt } from "./shared/excerpt";

const SOURCE = "---\ntitle: 資料\n---\n\n# 資料\n\n写したい𠮷段落。\r\n二行目。\n\n<!-- maginalia:synced-block v1 {\"target\":\"x.md\"} -->\n";

describe("static excerpt (0.2.10, #71 B)", () => {
  it("copies exactly the range, trimming surrounding blank lines and CR", () => {
    const start = SOURCE.indexOf("写したい");
    const end = SOURCE.indexOf("二行目。") + "二行目。".length;
    expect(checkExcerpt(SOURCE, { start: start - 2, end: end + 1 })).toEqual({ kind: "ok", text: "写したい𠮷段落。\n二行目。" });
    expect(checkExcerpt(SOURCE, { start: end, end: start })).toEqual({ kind: "ok", text: "写したい𠮷段落。\n二行目。" });
  });

  it("refuses blank ranges, the front matter and Synced Block markers", () => {
    expect(checkExcerpt(SOURCE, { start: 0, end: 5 })).toMatchObject({ kind: "invalid" });
    expect(bodyStart(SOURCE)).toBe(SOURCE.indexOf("\n# 資料"));
    const blank = SOURCE.indexOf("\n\n# 資料");
    expect(checkExcerpt(SOURCE, { start: blank, end: blank + 2 })).toMatchObject({ kind: "invalid" });
    expect(checkExcerpt(SOURCE, { start: SOURCE.indexOf("二行目"), end: SOURCE.length })).toMatchObject({ kind: "invalid", message: expect.stringContaining("同期ブロック") });
  });

  it("inserts the copy as its own block and places the caret after it", () => {
    const target = "前の段落。\n\n後の段落。\n";
    const at = target.indexOf("\n\n");
    const plan = planStaticExcerpt(target, { start: at, end: at }, "写した文。");
    const next = target.slice(0, plan.range.start) + plan.replacement + target.slice(plan.range.end);
    expect(next).toBe("前の段落。\n\n写した文。\n\n後の段落。\n");
    expect(next.slice(0, plan.selection.start).endsWith("写した文。")).toBe(true);
    const end = planStaticExcerpt("末尾", { start: 2, end: 2 }, "写し");
    expect(`末尾${end.replacement}`).toBe("末尾\n\n写し\n");
    const empty = planStaticExcerpt("", { start: 0, end: 0 }, "写し");
    expect(empty.replacement).toBe("写し\n");
  });
});

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? files(full) : [full];
  }).filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts"));
}

describe("module boundary", () => {
  it("no Electron/Node; shared has no DOM; one registration", () => {
    for (const file of files(__dirname)) {
      const text = readFileSync(file, "utf8");
      expect(text, file).not.toMatch(/from "electron"|from "node:/u);
      if (file.includes(`${path.sep}shared${path.sep}`)) expect(text, file).not.toMatch(/\bdocument\.|\bwindow\./u);
    }
    expect(readFileSync(path.resolve(__dirname, "../../renderer/main.ts"), "utf8").match(/registerProjectExcerpt\(/gu)).toHaveLength(1);
    expect(PROJECT_EXCERPT_COMMANDS[0]).toMatchObject({ id: "maginalia.project.insertExcerpt", when: "editor.hasDocument && project.active" });
  });
});
