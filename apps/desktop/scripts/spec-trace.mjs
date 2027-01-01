/**
 * Reads specs/*.md and returns, for every requirement, the code and tests it names.
 * The format is fixed in specs/002-spec-code-traceability/data-model.md.
 *
 * Run it to look requirements up before changing something:
 *   node apps/desktop/scripts/spec-trace.mjs <file or command ID>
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

/** A slash cut from its path by a backtick. */
const SPLIT_PATH = /[\w.*-]+(?:`\/|\/`)[\w.*-]+/gu;
const EXTENSION = /\.(?:tsx|ts|mjs|cjs|jsonc|json|js|py|nsh|css|html|md|yml|sh)(?![A-Za-z0-9_])/gu;

/** File names that `parseReferences` would skip or cut short, so that they are never checked. */
function brokenReferences(text) {
  const read = [...text.matchAll(FILE)].map((match) => [match.index, match.index + match[0].length]);
  const unread = [...text.matchAll(EXTENSION)].filter((match) => !read.some(([from, to]) => match.index >= from && match.index < to));
  return [
    ...[...text.matchAll(SPLIT_PATH)].map((match) => match[0]),
    ...unread.map((match) => /[^\s、（）]*$/u.exec(text.slice(0, match.index))[0] + match[0])
  ];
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
    notVerified: tests !== null && tests.includes("NOT VERIFIED"),
    broken: [code, tests].flatMap((text) => (text === null ? [] : brokenReferences(text)))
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

/** A file that can carry a test: only these have to name the requirement. */
const TEST_FILE = /(?:\.test\.ts|\.mjs|(?:^|\/)test_\w+\.py)$/u;
const CODE_EXTENSION = "(?:tsx|ts|mjs|cjs|jsonc|json|js|py|nsh|css|html|md|yml|sh)";
const LINE_REFERENCE = new RegExp(`\\.${CODE_EXTENSION}\`?(?:（\`?)?:\\d+(?:-\\d+)?|、\\s?:\\d+(?:-\\d+)?`, "gu");

/** References that point at a line number. Line numbers move when code changes, so none are allowed. */
export const findLineReferences = (text) => [...text.matchAll(LINE_REFERENCE)].map((match) => match[0]);

const hasWord = (text, word) => new RegExp(`(?<![\\w$])${word.replace(/\$/gu, "\\$")}(?![\\w$])`, "u").test(text);

/** What is wrong with one requirement's 関連コード and テスト. Empty when both hold. */
export function checkRequirement(requirement, repoRoot = DEFAULT_REPO_ROOT) {
  const { id } = requirement;
  const problems = requirement.broken.map((found) => `${id}: broken reference ${found}`);
  const open = (reference) => {
    if (reference.path.includes("*")) return void problems.push(`${id}: ${reference.path} is a wildcard`);
    const hits = resolvePath(reference.path, repoRoot);
    if (hits.length !== 1) return void problems.push(`${id}: ${reference.path} ${hits.length === 0 ? "does not exist" : `is ambiguous (${hits.join(", ")})`}`);
    const text = read(repoRoot, hits[0]);
    for (const symbol of reference.symbols) {
      if (!hasWord(text, symbol)) problems.push(`${id}: ${reference.path} has no ${symbol}`);
    }
    return { file: hits[0], text };
  };
  if (!requirement.code?.length) problems.push(`${id}: no file in 関連コード`);
  else requirement.code.forEach(open);
  if (requirement.tests === null) return [...problems, `${id}: no テスト line`];
  let tests = 0;
  for (const reference of requirement.tests) {
    const opened = open(reference);
    if (opened === undefined || !TEST_FILE.test(opened.file)) continue;
    tests += 1;
    if (!hasWord(opened.text, id)) problems.push(`${id}: ${reference.path} does not name it`);
  }
  if (tests === 0 && !requirement.notVerified) problems.push(`${id}: neither a test nor NOT VERIFIED`);
  return problems;
}

/**
 * The requirements that name a file (in 関連コード or テスト), or that specs/commands.md gives for a command ID.
 * Withdrawn requirements and MPJ are left out, as they are from the checks.
 */
export function requirementsFor(query, repoRoot = DEFAULT_REPO_ROOT) {
  const requirements = readRequirements(repoRoot);
  const withdrawn = new Set([...read(repoRoot, "specs/index.md").matchAll(new RegExp(`^\\|\\s*(${ID})\\s*\\|.*\\|\\s*廃止\\s*\\|$`, "gmu"))].map((match) => match[1]));
  const row = read(repoRoot, "specs/commands.md").split("\n").find((line) => line.startsWith(`| \`${query}\` |`));
  let matches;
  if (row) {
    const ids = new Set(row.split("|")[3].split(",").map((id) => id.trim()));
    matches = (requirement) => ids.has(requirement.id);
  } else {
    const slashed = query.replaceAll("\\", "/");
    const relative = path.isAbsolute(slashed) ? path.relative(repoRoot, slashed).replaceAll("\\", "/") : slashed.replace(/^(?:\.\/)+/u, "");
    const files = new Set(resolvePath(relative, repoRoot));
    matches = (requirement) =>
      [...(requirement.code ?? []), ...(requirement.tests ?? [])].some((reference) => resolvePath(reference.path, repoRoot).some((file) => files.has(file)));
  }
  return requirements
    .filter((requirement) => !withdrawn.has(requirement.id) && !requirement.id.startsWith("MPJ-") && matches(requirement))
    .map(({ id, spec }) => ({ id, spec: `specs/${spec}` }))
    .sort((a, b) => a.id.localeCompare(b.id, "en"));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const query = process.argv[2];
  const found = query ? requirementsFor(query) : [];
  for (const { id, spec } of found) console.log(`${id}\t${spec}`);
  if (!found.length) {
    console.error(query ? `No requirement names ${query}` : "Usage: node apps/desktop/scripts/spec-trace.mjs <file or command ID>");
    process.exitCode = 1;
  }
}
