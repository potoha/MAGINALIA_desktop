import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { KNOWLEDGE_COMMANDS } from "./manifest";
import { describeImportOutcomes, displayTitle } from "./renderer/knowledge-dialog";

const moduleRoot = __dirname;
const srcRoot = path.resolve(moduleRoot, "../..");

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? files(full) : [full];
  }).filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts") && !file.endsWith(".test-helper.ts"));
}

// KNW-08, OCR-08
describe("knowledge module boundary", () => {
  it("never imports Electron; shared code imports no DOM/Node modules; renderer imports no Node", () => {
    for (const file of files(moduleRoot)) {
      const text = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//gu, "").replace(/^\s*\/\/.*$/gmu, "");
      expect(text, file).not.toMatch(/from "electron"/u);
      if (file.includes(`${path.sep}shared${path.sep}`)) expect(text, file).not.toMatch(/from "node:|\bwindow\.|\bdocument\.(?:createElement|body|querySelector|getElementById|addEventListener)/u);
      if (file.includes(`${path.sep}renderer${path.sep}`)) expect(text, file).not.toMatch(/from "node:|from "\.\.\/main/u);
    }
  });

  it("the application files gain only the registration calls", () => {
    const renderer = readFileSync(path.join(srcRoot, "renderer/main.ts"), "utf8");
    expect(renderer.match(/registerKnowledge\(/gu)).toHaveLength(1);
    const main = readFileSync(path.join(srcRoot, "main.ts"), "utf8");
    expect(main.match(/registerKnowledgeMain\(/gu)).toHaveLength(1);
    const preload = readFileSync(path.join(srcRoot, "preload-api.ts"), "utf8");
    expect(preload).toContain("knowledge: createKnowledgePreloadApi(invoke),");
  });

  it("unpdf ships with the packaged app", () => {
    const stage = readFileSync(path.join(srcRoot, "../scripts/stage-windows-app.mjs"), "utf8");
    expect(stage).toMatch(/"unpdf"/u);
  });

  it("command ids are namespaced and unique", () => {
    const ids = KNOWLEDGE_COMMANDS.map((command) => command.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^maginalia\.knowledge\.[a-z]+$/u);
  });

  it("describes import outcomes in one line", () => {
    expect(describeImportOutcomes([])).toBe("取り込むファイルはありませんでした。");
    expect(describeImportOutcomes([
      { fileName: "a.pdf", kind: "imported", id: "doc-1", status: "partial", issueCount: 1, title: "A" },
      { fileName: "b.md", kind: "already-imported", id: "doc-2", status: "complete", issueCount: 0, title: "B" },
      { fileName: "c.docx", kind: "failed", message: "壊れています。" }
    ])).toBe("1 件を取り込みました（うち 1 件は一部だけ）。1 件は取り込み済みでした。1 件は取り込めませんでした（c.docx: 壊れています。）。");
    expect(displayTitle({ title: "unknown", fileName: "a.pdf" })).toBe("a.pdf");
  });
});
