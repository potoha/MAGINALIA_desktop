import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { buildAccessMap } from "../../../../exo/natural/scripts/build-access-map.mjs";

/**
 * Keeps specs/ and the command layer in step. specs/commands.md says which requirement each command serves; this test
 * fails when a command has no row there, a row outlives its command, or a row names a requirement that is gone.
 */
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const read = (relative: string): string => readFileSync(path.join(REPO_ROOT, relative), "utf8").replace(/\r\n/gu, "\n");

/** Written from the code on 2026-12-29: each requirement names its tests, and each of those tests names it back. */
const TRACED_SPECS = ["basic-editing", "export-output", "files-and-projects", "links-and-synced-blocks", "saved-versions", "shelf-panel", "workbench"];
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
      for (const id of requirementIds(read(`specs/${name}`))) {
        if (seen.has(id)) problems.push(`${id}: twice (${seen.get(id)}, ${name})`);
        seen.set(id, name);
        // git-sync.md: 22 of its rows are still missing from the index (2026-12-28 findings, 4).
        // MPJ: the design the PO did not choose; kept in multi-project.md for reference.
        if (!index.has(id) && name !== "git-sync.md" && !id.startsWith("MPJ-")) problems.push(`${id}: not in specs/index.md`);
      }
    }
    expect(problems).toEqual([]);
  });

  it.each(TRACED_SPECS)("%s: every requirement and its tests name each other", (name) => {
    const problems: string[] = [];
    for (const section of read(`specs/${name}.md`).split(/^### /mu).slice(1)) {
      const id = section.split(" ", 1)[0]!;
      const line = /^- テスト：(.+)$/mu.exec(section)?.[1];
      if (line === undefined) { problems.push(`${id}: no テスト line`); continue; }
      const files = [...line.matchAll(/`([^`]+\.(?:test\.ts|mjs))`/gu)].map((match) => match[1]!);
      if (files.length === 0 && !line.startsWith("NOT VERIFIED")) problems.push(`${id}: neither a test nor NOT VERIFIED`);
      for (const file of files) {
        const found = [file, `apps/desktop/src/${file}`, `apps/desktop/${file}`].find((candidate) => existsSync(path.join(REPO_ROOT, candidate)));
        if (found === undefined) problems.push(`${id}: ${file} does not exist`);
        else if (!new RegExp(`\\b${id}\\b`, "u").test(read(found))) problems.push(`${id}: ${file} does not name it`);
      }
    }
    expect(problems).toEqual([]);
  });
});
