import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkRequirement, findLineReferences, parseSpec, requirementsFor, specFiles } from "../../scripts/spec-trace.mjs";
import { buildAccessMap } from "../../../../exo/natural/scripts/build-access-map.mjs";

/**
 * Keeps specs/ and the command layer in step. specs/commands.md says which requirement each command serves; this test
 * fails when a command has no row there, a row outlives its command, or a row names a requirement that is gone.
 */
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const read = (relative: string): string => readFileSync(path.join(REPO_ROOT, relative), "utf8").replace(/\r\n/gu, "\n");

/**
 * Specs whose every requirement names code and tests that hold, and whose tests name it back.
 * Add a file when it has been mapped (specs/002-spec-code-traceability); never remove one.
 */
const TRACED_SPECS = ["basic-editing", "bibliography", "chapter-outline", "citation-notation", "citation-uses", "cm6-editor", "collector", "document-history", "export-output", "export-preview", "export-settings", "files-and-projects", "git-sync", "insertion-ui", "installer", "knowledge-importer", "layout-probe", "library-index", "license", "links-and-synced-blocks", "manuscript-count", "mod-manager", "multi-project", "natural-files", "natural-toolbar", "natural-windows", "number-notation", "ocr-reading-quality", "page-notes", "preflight", "quote-insertion", "reviewer", "reviewer-supplement", "saved-versions", "selection-capture", "settings-panel", "shelf-panel", "special-syntax", "theme", "tutorial", "wizard", "workbench", "writing-stats"];
/** Kept by documents (LICENSE, CONTRIBUTING.md, TRADEMARKS.md), not by code: they have no symbol to name. Add nothing else. */
const DOCUMENT_ONLY = new Set(["LIC-01", "LIC-02", "LIC-03"]);
const SPECS = readdirSync(path.join(REPO_ROOT, "specs")).filter((name) => name.endsWith(".md") && name !== "index.md" && name !== "commands.md");

/** A requirement is a heading (`### ABC-01 …`) or the first cell of a table row (`| ABC-01 | …`). */
const requirementIds = (text: string): string[] =>
  [...text.matchAll(/^(?:#{2,4}\s+|\|\s*)([A-Z]{3}[A-Z]?-\d+)(?=[\s|])/gmu)].map((match) => match[1]!);

interface CommandRow { readonly id: string; readonly title: string; readonly requirements: readonly string[]; readonly chapters: readonly string[] }
const rows: CommandRow[] = [...read("specs/commands.md").matchAll(/^\| `([^`<]+)` \| (.+?) \| (.+?) \| (.+?) \|$/gmu)].map((match) => ({
  id: match[1]!,
  title: match[2]!,
  requirements: match[3]!.split(",").map((id) => id.trim()),
  chapters: match[4] === "—" ? [] : match[4]!.split("、")
}));

const map = buildAccessMap(REPO_ROOT);
const commands = [...map.rows, ...map.classicRows, ...map.internalRows] as readonly { readonly id: string; readonly title: string }[];

describe("specs/commands.md", () => {
  it("has one row for every command, under its present name", () => {
    const listed = rows.map((row) => row.id);
    expect(listed.filter((id, index) => listed.indexOf(id) !== index), "listed twice").toEqual([]);
    expect(commands.map((command) => command.id).filter((id) => !listed.includes(id)), "add these to specs/commands.md, with their requirement").toEqual([]);
    const titles = new Map(commands.map((command) => [command.id, command.title]));
    expect(listed.filter((id) => !titles.has(id)), "no such command any more").toEqual([]);
    expect(rows.filter((row) => titles.get(row.id) !== row.title).map((row) => `${row.id}: ${titles.get(row.id)}`), "renamed").toEqual([]);
  });

  it("names only requirements that exist and are not withdrawn", () => {
    const known = new Set(SPECS.flatMap((name) => requirementIds(read(`specs/${name}`))));
    const withdrawn = new Set([...read("specs/index.md").matchAll(/^\| ([A-Z]+-\d+) \|.*\| 廃止 \|$/gmu)].map((match) => match[1]!));
    const used = [...read("specs/commands.md").matchAll(/\b[A-Z]{3}[A-Z]?-\d+\b/gu)].map((match) => match[0]);
    expect(used.length).toBeGreaterThan(rows.length);
    expect([...new Set(used)].filter((id) => !known.has(id) || withdrawn.has(id))).toEqual([]);
  });

  it("points at manual chapters that name the command", () => {
    const wrong = rows.flatMap((row) => row.chapters
      .filter((chapter) => !existsSync(path.join(REPO_ROOT, "manual", chapter)) || !read(`manual/${chapter}`).includes(row.title.replace(/…$/u, "")))
      .map((chapter) => `${row.id}: ${chapter}`));
    expect(wrong).toEqual([]);
  });
});

describe("requirements", () => {
  it("have an ID of their own, and a row in specs/index.md", () => {
    const index = new Set([...read("specs/index.md").matchAll(/^\| ([A-Z]+-\d+) \|/gmu)].map((match) => match[1]!));
    const seen = new Map<string, string>();
    const problems: string[] = [];
    for (const name of SPECS) {
      // The `## 対応` table at the end repeats the IDs of table-style specs; it declares none.
      for (const id of requirementIds(read(`specs/${name}`).split(/^## 対応\s*$/mu)[0]!)) {
        if (seen.has(id)) problems.push(`${id}: twice (${seen.get(id)}, ${name})`);
        seen.set(id, name);
        // MPJ: the design the PO did not choose; kept in multi-project.md for reference.
        if (!index.has(id) && !id.startsWith("MPJ-")) problems.push(`${id}: not in specs/index.md`);
      }
    }
    expect(problems).toEqual([]);
  });

  it("name code by file and symbol, never by line number", () => {
    expect(specFiles(REPO_ROOT).flatMap((name) => findLineReferences(read(`specs/${name}`)).map((found) => `${name}: ${found}`))).toEqual([]);
  });

  it.each(TRACED_SPECS)("%s: every requirement and its code and tests hold", (name) => {
    const requirements = [...parseSpec(`${name}.md`, read(`specs/${name}.md`)).values()];
    expect(requirements.length).toBeGreaterThan(0);
    const withdrawn = new Set([...read("specs/index.md").matchAll(/^\| ([A-Z]+-\d+) \|.*\| 廃止 \|$/gmu)].map((match) => match[1]!));
    expect(requirements.filter((requirement) => !withdrawn.has(requirement.id) && !requirement.id.startsWith("MPJ-")).flatMap((requirement) => checkRequirement(requirement, REPO_ROOT))).toEqual([]);
  });

  it("name at least one symbol, so that a renamed or removed function is noticed", () => {
    const withdrawn = new Set([...read("specs/index.md").matchAll(/^\| ([A-Z]+-\d+) \|.*\| 廃止 \|$/gmu)].map((match) => match[1]!));
    expect(specFiles(REPO_ROOT)
      .flatMap((name) => [...parseSpec(name, read(`specs/${name}`)).values()])
      .filter(({ id }) => !withdrawn.has(id) && !id.startsWith("MPJ-") && !DOCUMENT_ONLY.has(id))
      .filter(({ code }) => !code?.some((reference) => reference.symbols.length > 0))
      .map(({ id }) => id)).toEqual([]);
  });
});

describe("a broken reference is reported", () => {
  let root = "";
  beforeAll(() => {
    root = mkdtempSync(path.join(tmpdir(), "spec-trace-"));
    const files: Record<string, string> = {
      "apps/desktop/src/foo.ts": "export function doFoo(): void {}\n",
      "apps/desktop/src/foo.test.ts": "// ABC-01\n",
      "sidecars/reviewer/tests/test_foo.py": "def test_foo():\n    pass\n"
    };
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(path.join(root, path.dirname(name)), { recursive: true });
      writeFileSync(path.join(root, name), text);
    }
  });
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  const problems = (code: string, tests: string): string[] =>
    checkRequirement(parseSpec("abc.md", `### ABC-01 x\n- 関連コード：${code}\n- テスト：${tests}\n`).get("ABC-01")!, root);

  it("accepts a reference that holds", () => {
    expect(problems("`foo.ts`（`doFoo`）", "`foo.test.ts`")).toEqual([]);
    expect(problems("`foo.ts`", "NOT VERIFIED（実機の操作）")).toEqual([]);
  });

  it.each([
    ["a symbol that is gone", "`foo.ts`（`doBar`）", "`foo.test.ts`", "doBar"],
    ["a file that is gone", "`bar.ts`", "`foo.test.ts`", "bar.ts"],
    ["a wildcard", "`*.ts`", "`foo.test.ts`", "*.ts"],
    ["a test that does not name the requirement", "`foo.ts`", "`tests/test_foo.py`", "test_foo.py"],
    ["neither a test nor NOT VERIFIED", "`foo.ts`", "未定", "NOT VERIFIED"],
    ["no code", "なし", "`foo.test.ts`", "関連コード"]
  ])("%s", (_name, code, tests, expected) => {
    expect(problems(code, tests).join("\n")).toContain(expected);
  });

  it.each([
    ["a stray backtick inside a path", "`foo.ts`、`features/quote-insertion`/renderer/register.ts`", "`foo.test.ts`"],
    ["a backtick before the extension", "`foo.ts`、`renderer/register`.ts`", "`foo.test.ts`"],
    ["a backtick that cuts off the folder", "features/`foo.ts`", "`foo.test.ts`"],
    ["a broken test path", "`foo.ts`", "`foo.test.ts`、features`/foo.test.ts`"]
  ])("%s", (_name, code, tests) => {
    expect(problems(code, tests).join("\n")).toContain("broken reference");
  });

  it("finds a line number", () => {
    expect(findLineReferences("`foo.ts:12`\n`foo.ts`（:3-9）\nfoo.py:1、:4\n")).toHaveLength(4);
    expect(findLineReferences("`10_MAINTENANCE.md` §3.3 と 1:1 の対応\n")).toEqual([]);
  });
});

describe("looking a requirement up from code", () => {
  let root = "";
  beforeAll(() => {
    root = mkdtempSync(path.join(tmpdir(), "spec-trace-"));
    const files: Record<string, string> = {
      "apps/desktop/src/renderer/foo.ts": "",
      "apps/desktop/src/renderer/foo.test.ts": "",
      "apps/desktop/src/renderer/unnamed.ts": "",
      "specs/abc.md": "### ABC-01 x\n- 関連コード：`renderer/foo.ts`\n- テスト：`renderer/foo.test.ts`\n### ABC-02 y\n- 関連コード：`renderer/foo.ts`\n- テスト：NOT VERIFIED\n### ABC-03 z\n- 関連コード：`renderer/foo.ts`\n- テスト：NOT VERIFIED\n",
      "specs/index.md": "| ABC-01 | x | specs/abc.md | 実装済み |\n| ABC-03 | z | specs/abc.md | 廃止 |\n",
      "specs/commands.md": "| `maginalia.foo.run` | 走る | ABC-02, ABC-01 | — |\n"
    };
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(path.join(root, path.dirname(name)), { recursive: true });
      writeFileSync(path.join(root, name), text);
    }
  });
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  const ids = (query: string): string[] => requirementsFor(query, root).map((found) => found.id);

  it("by file, however the file is written", () => {
    for (const query of ["renderer/foo.ts", "renderer\\foo.ts", "apps/desktop/src/renderer/foo.ts", ".\\apps\\desktop\\src\\renderer\\foo.ts", path.join(root, "apps/desktop/src/renderer/foo.ts")]) {
      expect(ids(query), query).toEqual(["ABC-01", "ABC-02"]);
    }
    expect(ids("renderer/foo.test.ts")).toEqual(["ABC-01"]);
    expect(requirementsFor("renderer/foo.ts", root)[0]).toEqual({ id: "ABC-01", spec: "specs/abc.md" });
  });

  it("by command ID", () => {
    expect(requirementsFor("maginalia.foo.run", root)).toEqual([{ id: "ABC-01", spec: "specs/abc.md" }, { id: "ABC-02", spec: "specs/abc.md" }]);
  });

  it("finds nothing for what no requirement names", () => {
    for (const query of ["renderer/unnamed.ts", "renderer/missing.ts", "maginalia.foo.stop", ""]) expect(ids(query), query).toEqual([]);
  });
});
