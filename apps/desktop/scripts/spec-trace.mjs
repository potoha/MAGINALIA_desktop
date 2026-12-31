/**
 * Reads specs/*.md and returns, for every requirement, the code and tests it names.
 * The format is fixed in specs/002-spec-code-traceability/data-model.md.
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const DEFAULT_REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
/** A spec may name a file relative to any of these. Matching two of them is an error. */
export const PATH_ROOTS = ["", "apps/desktop/src/", "apps/desktop/", "sidecars/reviewer/", "sidecars/reviewer/src/marginalia_reviewer/"];

const ID = "[A-Z]{3}[A-Z]?-\\d+";
/** A requirement is a heading (`### ABC-01 …`) or the first cell of a table row (`| ABC-01 | …`). */
const REQUIREMENT = new RegExp(`^(?:#{2,4}\\s+|\\|\\s*)(${ID})(?=[\\s|])`, "u");
const FILE = /(?<![\w./*-])((?:[\w.*-]+\/)*[\w.*-]+\.(?:tsx|ts|mjs|cjs|jsonc|json|js|py|nsh|css|html|md|yml|sh))(?![A-Za-z0-9_])`?(::[A-Za-z_]\w*)?/gu;
const IDENTIFIER = /^[A-Za-z_$][\w$]*$/u;

const read = (repoRoot, relative) => readFileSync(path.join(repoRoot, relative), "utf8").replace(/^\uFEFF/u, "").replace(/\r\n/gu, "\n");

export const specFiles = (repoRoot = DEFAULT_REPO_ROOT) =>
  readdirSync(path.join(repoRoot, "specs")).filter((name) => name.endsWith(".md") && name !== "index.md" && name !== "commands.md").sort();

/** Every existing file a reference can mean. */
export const resolvePath = (reference, repoRoot = DEFAULT_REPO_ROOT) =>
  PATH_ROOTS.map((root) => `${root}${reference}`).filter((candidate) => {
    const absolute = path.join(repoRoot, candidate);
    return existsSync(absolute) && statSync(absolute).isFile();
  });

/** `path`（`symbol`、…） and `path::name`, in the order written. */
export function parseReferences(text) {
  const found = [...text.matchAll(FILE)];
  return found.map((match, index) => {
    const after = text.slice(match.index + match[0].length, found[index + 1]?.index ?? text.length);
    const note = /^`?（((?:[^（）]|（[^（）]*）)*)）/u.exec(after)?.[1] ?? "";
    const symbols = [...note.matchAll(/`([^`]+)`/gu)].map((quoted) => quoted[1]).filter((word) => IDENTIFIER.test(word));
    if (match[2]) symbols.unshift(match[2].slice(2));
    return { path: match[1], symbols };
  });
}

/** The text of a `- label：` item, with its indented continuation lines. */
function item(section, label) {
  const lines = section.split("\n");
  const start = lines.findIndex((line) => line.startsWith(`- ${label}：`) || line.startsWith(`- ${label}:`));
  if (start < 0) return null;
  let end = start + 1;
  while (end < lines.length && /^\s+\S/u.test(lines[end])) end += 1;
  return lines.slice(start, end).join("\n").slice(label.length + 3);
}

function entry(id, spec, code, tests) {
  return {
    id,
    spec,
    code: code === null ? null : parseReferences(code),
    tests: tests === null ? null : parseReferences(tests),
    notVerified: tests !== null && tests.includes("NOT VERIFIED")
  };
}

/** Requirements of one spec file, from its `###` sections and from the `## 対応` table. */
export function parseSpec(spec, text) {
  const requirements = new Map();
  const [body, ...mapping] = text.split(/^## 対応\s*$/mu);
  let id = null;
  let lines = [];
  const flush = () => {
    if (id !== null && !requirements.has(id)) {
      const section = lines.join("\n");
      requirements.set(id, entry(id, spec, item(section, "関連コード"), item(section, "テスト")));
    }
    lines = [];
  };
  for (const line of body.split("\n")) {
    const match = REQUIREMENT.exec(line);
    if (match || /^#{1,3}\s/u.test(line)) flush();
    if (match) id = match[1];
    else if (/^#{1,3}\s/u.test(line)) id = null;
    lines.push(line);
  }
  flush();
  for (const row of mapping.join("\n").matchAll(new RegExp(`^\\|\\s*(${ID})\\s*\\|([^|]*)\\|([^|]*)\\|\\s*$`, "gmu"))) {
    requirements.set(row[1], entry(row[1], spec, row[2].trim() || null, row[3].trim() || null));
  }
  return requirements;
}

export function readRequirements(repoRoot = DEFAULT_REPO_ROOT) {
  return specFiles(repoRoot).flatMap((name) => [...parseSpec(name, read(repoRoot, `specs/${name}`)).values()]);
}
