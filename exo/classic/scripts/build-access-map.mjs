#!/usr/bin/env node
// exo/classic: generates docs/design/exo-access-map.md (a generated file) by static analysis.
//
// Boundary: this script only READS files under apps/desktop/src as text. It never imports anything
// from apps/ (see src/boundary.test.ts, which scans this directory as well).
//
// Usage:
//   node exo/classic/scripts/build-access-map.mjs           regenerate docs/design/exo-access-map.md
//   node exo/classic/scripts/build-access-map.mjs --check   exit 1 when the file on disk differs from a fresh result
//
// Method (heuristic, text based; no hand-written command list):
//   registered ids  = descriptor objects `{ id: <literal|CONST|template>, title: ..., visibility: ... }`,
//                     core-commands style `register("id", "title", ...)`, `[ID, "title", ...]` rows,
//                     `*_COMMAND_ID = "maginalia...."` constants, and every id that appears in an
//                     application menu / context menu / utility bar / button declaration.
//   entrances       = application-menu-contract.ts, `location:`+`command:` objects (context menus),
//                     `command:`+`group:`+`label:` objects (utility bar), data-command-id /
//                     data-workbench-command buttons, `click` handlers bound to executeCommand("...").
//   function index  = Menu view -> group -> button (3 clicks), generated from the registry for every
//                     public command (exo/classic/src/function-index-view.ts).

import { existsSync, readFileSync, readdirSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_REPO_ROOT = path.resolve(HERE, "../../..");
export const OUTPUT_RELATIVE_PATH = "docs/design/exo-access-map.md";
const SRC_RELATIVE = "apps/desktop/src";
const FUNCTION_INDEX_RELATIVE = "exo/classic/src/function-index.ts";
const MENU_CONTRACT_RELATIVE = `${SRC_RELATIVE}/application-menu-contract.ts`;

export const STATE_EXISTING = "届く（既存）";
export const STATE_INDEX_ONLY = "届く（機能一覧のみ）";
export const STATE_UNREACHABLE = "届かない";
const INDEX_CLICKS = 3;
const ID_RE = /maginalia\.[a-z][A-Za-z0-9]*(?:\.[A-Za-z0-9-]+)+/;

/* ------------------------------------------------------------------ file access */

function readText(file) {
  return readFileSync(file, "utf8").replace(/^﻿/, "").replace(/\r\n?/g, "\n");
}

function walk(dir, out) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) { if (entry.name !== "node_modules") walk(full, out); continue; }
    if (!/\.(ts|tsx|mts)$/.test(entry.name)) continue;
    // Tests, type declarations, smoke drivers and test support are not product code.
    if (/\.test\.(ts|tsx|mts)$|\.d\.ts$|-smoke\.ts$|test-support\.ts$/.test(entry.name)) continue;
    out.push(full);
  }
}

/** Reads every product source file under apps/desktop/src. Returns [{ path (repo relative, "/"), text }]. */
export function readSources(repoRoot = DEFAULT_REPO_ROOT) {
  const files = [];
  walk(path.join(repoRoot, SRC_RELATIVE), files);
  return files
    .map((file) => ({ path: path.relative(repoRoot, file).split(path.sep).join("/"), text: readText(file) }))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

/* ------------------------------------------------------------------ small text tools */

/** Reads a JS string literal starting at `index` (quote char at index). Returns { value, end } or null. */
function readString(text, index) {
  const quote = text[index];
  if (quote !== "\"" && quote !== "'" && quote !== "`") return null;
  let value = "";
  for (let i = index + 1; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === "\\") { value += text[i + 1] ?? ""; i += 1; continue; }
    if (ch === quote) return { value, end: i + 1 };
    value += ch;
  }
  return null;
}

/** Finds the end (exclusive) of the balanced bracket group that opens at `open`. String aware. */
function matchBracket(text, open) {
  const pairs = { "{": "}", "[": "]", "(": ")" };
  const stack = [pairs[text[open]]];
  for (let i = open + 1; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === "\"" || ch === "'" || ch === "`") {
      const str = readString(text, i);
      if (str === null) return -1;
      i = str.end - 1;
      continue;
    }
    if (ch === "/" && text[i + 1] === "/") { const nl = text.indexOf("\n", i); if (nl < 0) return -1; i = nl; continue; }
    if (ch === "/" && text[i + 1] === "*") { const close = text.indexOf("*/", i + 2); if (close < 0) return -1; i = close + 1; continue; }
    if (ch === "{" || ch === "[" || ch === "(") stack.push(pairs[ch]);
    else if (ch === "}" || ch === "]" || ch === ")") {
      if (stack.pop() !== ch) return -1;
      if (stack.length === 0) return i + 1;
    }
  }
  return -1;
}

/** Replaces the inside of nested brackets with spaces so only depth-1 properties stay searchable. */
function flatten(objectText) {
  let out = "";
  let depth = 0;
  for (let i = 0; i < objectText.length; i += 1) {
    const ch = objectText[i];
    if (ch === "\"" || ch === "'" || ch === "`") {
      const str = readString(objectText, i);
      if (str === null) { out += ch; continue; }
      out += depth <= 1 ? objectText.slice(i, str.end) : " ".repeat(str.end - i);
      i = str.end - 1;
      continue;
    }
    if (ch === "{" || ch === "[" || ch === "(") { depth += 1; out += depth <= 1 ? ch : " "; continue; }
    if (ch === "}" || ch === "]" || ch === ")") { out += depth <= 1 ? ch : " "; depth -= 1; continue; }
    out += depth <= 1 ? ch : (ch === "\n" ? "\n" : " ");
  }
  return out;
}

/** Depth-1 property value of an object text: { literal } for a string, { name } for an identifier, or null. */
function property(flatObject, key) {
  const match = new RegExp(`(?:^|[\\s,{])${key}\\s*:\\s*`).exec(flatObject);
  if (match === null) return null;
  const start = match.index + match[0].length;
  const str = readString(flatObject, start);
  if (str !== null) return { literal: str.value };
  const ident = /^[A-Za-z_$][\w$.]*/.exec(flatObject.slice(start));
  return ident === null ? null : { name: ident[0] };
}

/** Object literal that encloses `index` and starts with `id:` early (descriptor-like). */
function enclosingObject(text, index) {
  const open = text.lastIndexOf("{", index);
  if (open < 0) return null;
  const between = text.slice(open + 1, index);
  if (!/^[\s\w:"',.\-$]*$/.test(between) || between.length > 160) return null;
  const end = matchBracket(text, open);
  if (end < 0) return null;
  return text.slice(open, end);
}

function lineOf(text, index) {
  let line = 1;
  for (let i = 0; i < index; i += 1) if (text.charCodeAt(i) === 10) line += 1;
  return line;
}

/* ------------------------------------------------------------------ collection */

/** `const NAME = "string"` across all files (first definition wins). */
function collectStringConstants(sources) {
  const constants = new Map();
  for (const file of sources) {
    for (const match of file.text.matchAll(/\b(?:export\s+)?const\s+([A-Za-z_$][\w$]*)(?:\s*:\s*string)?\s*=\s*(["'])((?:\\.|(?!\2)[^\\\n])*)\2/g)) {
      if (!constants.has(match[1])) constants.set(match[1], match[3]);
    }
    // `const X_COMMAND_IDS = Object.freeze({ key: "maginalia...." })`: ids used as `X_COMMAND_IDS.key`.
    for (const match of file.text.matchAll(/\bconst\s+([A-Z][A-Z0-9_]*_COMMAND_IDS)\s*=\s*(?:Object\.freeze\(\s*)?\{/g)) {
      const open = match.index + match[0].length - 1;
      const end = matchBracket(file.text, open);
      if (end < 0) continue;
      for (const entry of flatten(file.text.slice(open, end)).matchAll(/(?<![\w$.])([A-Za-z_$][\w$]*)\s*:\s*(["'])(maginalia\.[A-Za-z0-9.-]+)\2/g)) {
        const key = `${match[1]}.${entry[1]}`;
        if (!constants.has(key)) constants.set(key, entry[3]);
      }
    }
  }
  return constants;
}

function resolve(value, constants) {
  if (value === null || value === undefined) return null;
  if (value.literal !== undefined) return value.literal;
  const name = value.name.split(".").at(-1);
  return constants.get(value.name) ?? constants.get(name) ?? null;
}

/** An `id` that is a literal command id, a template (dynamic) or unknown. */
function classifyId(raw) {
  if (raw === null) return { kind: "unknown" };
  if (raw.includes("${")) return { kind: "dynamic", pattern: raw };
  // natural.* are the screen's own commands that core registers (the text size switch).
  return (ID_RE.test(raw) && raw.startsWith("maginalia.")) || /^natural\.[a-z][A-Za-z0-9.]*$/.test(raw) ? { kind: "static", id: raw } : { kind: "unknown" };
}

function newCommand(id) {
  return { id, title: null, internal: false, category: null, when: null, declaredIn: new Set(), entrances: [] };
}

/**
 * Collects registered commands, dynamic patterns and mouse entrances from the given sources.
 * `sources` is [{ path, text }] (use readSources()).
 */
export function collectCommands(sources) {
  const constants = collectStringConstants(sources);
  const commands = new Map();
  const patterns = new Map();
  const get = (id) => { let c = commands.get(id); if (c === undefined) { c = newCommand(id); commands.set(id, c); } return c; };

  const declare = (file, text, index, id, info) => {
    const command = get(id);
    command.declaredIn.add(`${file.path}:${lineOf(text, index)}`);
    if (info.title !== undefined && info.title !== null && command.title === null) command.title = info.title;
    if (info.internal) command.internal = true;
    if (info.category !== undefined && info.category !== null && command.category === null) command.category = info.category;
    if (info.when !== undefined && info.when !== null && command.when === null) command.when = info.when;
  };

  for (const file of sources) {
    const { text } = file;
    const isMenuContract = file.path === MENU_CONTRACT_RELATIVE;

    // (1) descriptor objects: { id: ..., title: ..., visibility: ... }
    for (const match of text.matchAll(/(?<![\w$.])id\s*:\s*/g)) {
      const valueStart = match.index + match[0].length;
      const object = enclosingObject(text, match.index);
      if (object === null) continue;
      const flat = flatten(object);
      if (isMenuContract && /\bkind\s*:/.test(flat)) continue; // menu entries are entrances, handled below
      const idValue = property(flat, "id");
      if (idValue === null) continue;
      let raw = idValue.literal ?? null;
      if (raw === null) {
        // `id: \`template\`` is read as a literal by readString; identifiers resolve through constants.
        const resolved = resolve(idValue, constants);
        raw = resolved;
      }
      const classified = classifyId(raw);
      if (classified.kind === "unknown" && (idValue.literal ?? "").length === 0 && raw === null) continue;
      if (flat.search(/\btitle\s*:/) < 0) continue; // a command descriptor always has a title
      const titleValue = property(flat, "title");
      const title = titleValue === null ? null : (resolve(titleValue, constants) ?? null);
      const visibility = property(flat, "visibility");
      const internal = visibility !== null && visibility.literal === "internal";
      const categoryValue = property(flat, "category");
      const category = categoryValue === null ? null : (resolve(categoryValue, constants) ?? null);
      const when = property(flat, "when")?.literal ?? null;
      void valueStart;
      if (classified.kind === "static") declare(file, text, match.index, classified.id, { title, internal, category, when });
      else if (classified.kind === "dynamic") {
        const entry = patterns.get(classified.pattern) ?? { pattern: classified.pattern, title, internal, files: new Set() };
        entry.files.add(`${file.path}:${lineOf(text, match.index)}`);
        patterns.set(classified.pattern, entry);
      }
    }

    // (1b) keyed descriptors: "maginalia.x.y": { title: ..., ... }
    for (const match of text.matchAll(/["'](maginalia\.[A-Za-z0-9.-]+)["']\s*:\s*\{/g)) {
      const open = match.index + match[0].length - 1;
      const end = matchBracket(text, open);
      if (end < 0) continue;
      const flat = flatten(text.slice(open, end));
      const titleValue = property(flat, "title");
      if (titleValue === null) continue;
      declare(file, text, match.index, match[1], { title: resolve(titleValue, constants), internal: false, category: null });
    }

    // (2) core-commands style: register("id", "title", ...)
    for (const match of text.matchAll(/\bregister\(\s*(["'`])(maginalia\.[^"'`]+)\1\s*,\s*(["'`])((?:\\.|(?!\3)[^\\\n])*)\3/g)) {
      const id = match[2];
      if (id.includes("${")) {
        const entry = patterns.get(id) ?? { pattern: id, title: match[4], internal: false, files: new Set() };
        entry.files.add(`${file.path}:${lineOf(text, match.index)}`);
        patterns.set(id, entry);
      } else declare(file, text, match.index, id, { title: match[4], internal: false });
    }

    // (3) rows `[ID_OR_CONST, "title", ...]` (loops that register several commands)
    // A list of ids is not an id with its title.
    for (const match of text.matchAll(/\[\s*(?:(["'])(maginalia\.[A-Za-z0-9.-]+)\1|([A-Z][A-Z0-9_]*_COMMAND_ID))\s*,\s*(["'])(?!maginalia\.)((?:\\.|(?!\4)[^\\\n])*)\4/g)) {
      const id = match[2] ?? constants.get(match[3]);
      if (id !== undefined && ID_RE.test(id)) declare(file, text, match.index, id, { title: match[5], internal: false });
    }
  }

  // (4) `*_COMMAND_ID`-style constants are command ids by naming rule.
  for (const file of sources) {
    for (const match of file.text.matchAll(/\bconst\s+[A-Z][A-Z0-9_]*_COMMAND(?:_ID)?\s*=\s*(["'])(maginalia\.[A-Za-z0-9.-]+)\1/g)) {
      get(match[2]); // known id; counts as declared only when a descriptor (or dynamic pattern) is found
    }
  }

  // Dynamic patterns: ids that match a `${...}` template declare themselves through it.
  const patternRegexes = [...patterns.values()].map((entry) => {
    let source = "";
    for (let i = 0; i < entry.pattern.length; i += 1) {
      if (entry.pattern[i] === "$" && entry.pattern[i + 1] === "{") {
        const end = matchBracket(entry.pattern, i + 1);
        if (end < 0) break;
        source += "[A-Za-z0-9-]+";
        i = end - 1;
      } else source += entry.pattern[i].replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    }
    return { entry, regex: new RegExp(`^${source}$`) };
  });
  const matchPattern = (id) => patternRegexes.find(({ regex }) => regex.test(id))?.entry ?? null;

  const addEntrance = (id, entrance) => {
    const command = get(id);
    command.entrances.push(entrance);
  };
  const refId = (token) => {
    if (token === null || token === undefined) return null;
    if (/^["']/.test(token)) { const str = readString(token, 0); return str !== null && ID_RE.test(str.value) ? str.value : null; }
    const resolved = constants.get(token);
    return resolved !== undefined && ID_RE.test(resolved) ? resolved : null;
  };

  for (const file of sources) {
    const { text } = file;

    // (5) application menu
    if (file.path === MENU_CONTRACT_RELATIVE) {
      let topLabel = "";
      for (const match of text.matchAll(/\blabel\s*:\s*(["'])((?:\\.|(?!\1)[^\\\n])*)\1\s*,\s*(?:title\s*:[^\n]*\n\s*)?items\s*:|\{\s*kind\s*:\s*"command"\s*,\s*id\s*:\s*(["'])([^"']+)\3\s*,\s*label\s*:\s*(["'])((?:\\.|(?!\5)[^\\\n])*)\5/g)) {
        if (match[2] !== undefined) { topLabel = match[2]; continue; }
        addEntrance(match[4], { kind: "menu", where: `アプリケーションメニュー「${topLabel}」>「${match[6]}」`, clicks: 2, source: `${file.path}:${lineOf(text, match.index)}` });
      }
      continue;
    }

    // (6) context menus: { id, location, command }
    for (const match of text.matchAll(/\blocation\s*:\s*(["'])([^"']+)\1\s*,\s*command\s*:\s*(["'][^"']+["']|[A-Za-z_$][\w$]*)/g)) {
      const id = refId(match[3]);
      if (id === null) continue;
      addEntrance(id, { kind: "context", where: `右クリックメニュー（${match[2]}）`, clicks: 2, source: `${file.path}:${lineOf(text, match.index)}` });
    }
    // explorer rows: `for (const [order, command] of [ "id", ... ].entries()) contextMenuRegistry.register({ ... location: "x" ...})`
    for (const match of text.matchAll(/\bof\s*\[([^\]]*)\](?:\.entries\(\))?\s*\)\s*\{?[\s\S]{0,400}?contextMenuRegistry\.register\(\{[\s\S]{0,200}?location\s*:\s*(["'])([^"']+)\2/g)) {
      for (const idMatch of match[1].matchAll(/["'](maginalia\.[A-Za-z0-9.-]+)["']/g)) {
        addEntrance(idMatch[1], { kind: "context", where: `右クリックメニュー（${match[3]}）`, clicks: 2, source: `${file.path}:${lineOf(text, match.index)}` });
      }
    }

    // (7) utility bar entries: { id, command, group, order, label }
    for (const match of text.matchAll(/\bcommand\s*:\s*(["'][^"']+["']|[A-Za-z_$][\w$]*)\s*,\s*group\s*:\s*(["'])([^"']+)\2\s*,\s*order\s*:\s*[^,]+,\s*label\s*:\s*(["'])((?:\\.|(?!\4)[^\\\n])*)\4/g)) {
      const id = refId(match[1]);
      if (id === null) continue;
      addEntrance(id, { kind: "utility", where: `ユーティリティバー「${match[5]}」`, clicks: 1, source: `${file.path}:${lineOf(text, match.index)}` });
    }

    // (8) buttons declared in markup
    for (const match of text.matchAll(/<button\b[^>]*?\bdata-(?:command-id|workbench-command)="(maginalia\.[A-Za-z0-9.-]+)"[^>]*>([^<]*)/g)) {
      const label = match[2].trim() || "（ボタン）";
      addEntrance(match[1], { kind: "button", where: `画面のボタン「${label}」`, clicks: 1, source: `${file.path}:${lineOf(text, match.index)}` });
    }

    // (9) click handlers bound to executeCommand("id") (same line, or a click handler within the 8 lines before)
    const lines = text.split("\n");
    lines.forEach((line, i) => {
      for (const match of line.matchAll(/executeCommand\(\s*"(maginalia\.[A-Za-z0-9.-]+)"\s*[,)]/g)) {
        const near = lines.slice(Math.max(0, i - 8), i + 1).join("\n");
        if (!/addEventListener\(\s*"click"|\.onclick\b|onClick\b|on[A-Z][A-Za-z]*\s*:\s*\(/.test(near)) continue;
        // Commands that need arguments (a target row etc.) are driven by their own surface; still a mouse entrance.
        addEntrance(match[1], { kind: "button", where: "画面のボタン／行の操作", clicks: 1, source: `${file.path}:${i + 1}` });
      }
    });
  }
  for (const command of commands.values()) {
    if (command.declaredIn.size > 0) continue;
    const entry = matchPattern(command.id);
    if (entry === null) continue;
    for (const where of entry.files) command.declaredIn.add(where);
    command.dynamic = entry.pattern;
    if (command.title === null && entry.title) command.title = "（動的生成）";
  }
  return { commands, patterns, constants };
}

/** Parses SEGMENT_LABELS out of function-index.ts as text (no import). */
function readSegmentLabels(repoRoot) {
  const file = path.join(repoRoot, FUNCTION_INDEX_RELATIVE);
  const labels = new Map();
  let other = "その他";
  if (!existsSync(file)) return { labels, other };
  const text = readText(file);
  const otherMatch = /OTHER_GROUP_LABEL\s*=\s*"([^"]+)"/.exec(text);
  if (otherMatch !== null) other = otherMatch[1];
  const start = text.indexOf("SEGMENT_LABELS");
  const open = start < 0 ? -1 : text.indexOf("{", text.indexOf("=", start));
  const end = open < 0 ? -1 : matchBracket(text, open);
  if (end > 0) for (const match of text.slice(open, end).matchAll(/([A-Za-z0-9_]+)\s*:\s*"([^"]+)"/g)) labels.set(match[1], match[2]);
  return { labels, other };
}

/** Category fallback: feature-level register.ts files set the category for their manifest commands. */
function featureCategories(sources, constants) {
  const byFeature = new Map();
  for (const file of sources) {
    const match = /^apps\/desktop\/src\/features\/([^/]+)\/renderer\/register\.ts$/.exec(file.path);
    if (match === null) continue;
    const category = /\bcategory\s*:\s*(["'][^"']+["']|[A-Za-z_$][\w$.]*)/.exec(file.text);
    if (category === null) continue;
    const token = category[1];
    const value = /^["']/.test(token) ? token.slice(1, -1) : (constants.get(token.split(".").at(-1)) ?? null);
    if (value !== null) byFeature.set(match[1], value);
  }
  return byFeature;
}

/* ------------------------------------------------------------------ model */

export function buildAccessMap(repoRoot = DEFAULT_REPO_ROOT) {
  const sources = readSources(repoRoot);
  const { commands, patterns, constants } = collectCommands(sources);
  const { labels, other } = readSegmentLabels(repoRoot);
  const featureCategory = featureCategories(sources, constants);

  const groupOf = (command) => {
    let category = command.category;
    if (category === null) {
      for (const where of command.declaredIn) {
        const feature = /^apps\/desktop\/src\/features\/([^/]+)\//.exec(where);
        if (feature !== null && featureCategory.has(feature[1])) { category = featureCategory.get(feature[1]); break; }
      }
    }
    if (category !== null && category.trim().length > 0) return category.trim();
    const segment = command.id.split(".")[1];
    return (segment !== undefined ? labels.get(segment) : undefined) ?? other;
  };

  const rows = [];
  const internalRows = [];
  for (const command of [...commands.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
    if (command.internal) { internalRows.push(command); continue; }
    const mouse = [...new Map(command.entrances.map((e) => [`${e.kind}|${e.where}`, e])).values()];
    const declared = command.declaredIn.size > 0;
    let state;
    let note = "";
    if (mouse.length > 0) state = STATE_EXISTING;
    else if (declared) state = STATE_INDEX_ONLY;
    else { state = STATE_UNREACHABLE; note = "登録宣言を検出できない（registry の外で登録される可能性。人の確認が必要）"; }
    // A command seen only through an entrance but with no descriptor is still listed by the registry at run time
    // if it is registered; we cannot prove it statically, so it is reported separately.
    const undeclared = !declared;
    rows.push({
      id: command.id,
      title: command.title ?? "（タイトル未検出）",
      group: groupOf(command),
      mouse: mouse.slice().sort((a, b) => a.clicks - b.clicks || (a.where < b.where ? -1 : 1)),
      state,
      undeclared,
      note
    });
  }
  const patternRows = [...patterns.values()]
    .filter((p) => !p.internal)
    .sort((a, b) => (a.pattern < b.pattern ? -1 : 1))
    .map((p) => ({ pattern: p.pattern, title: p.title ?? "", files: [...p.files].sort() }));

  // Detection aid: id-shaped string literals that no declaration, entrance, dynamic pattern or command-readings entry accounted for.
  const readingsText = sources.filter((f) => f.path.endsWith("/command-readings.ts")).map((f) => f.text).join("\n");
  const classifiedIds = new Set(commands.keys());
  for (const match of readingsText.matchAll(LITERAL_ID_RE)) classifiedIds.add(match[1]);
  const unclassified = new Map();
  for (const file of sources) {
    for (const match of file.text.matchAll(LITERAL_ID_RE)) {
      const id = match[1];
      if (classifiedIds.has(id) || patternMatches(patterns, id)) continue;
      if (!unclassified.has(id)) unclassified.set(id, `${file.path}:${lineOf(file.text, match.index)}`);
    }
  }
  const unclassifiedRows = [...unclassified.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([id, where]) => ({ id, where }));

  const count = (state) => rows.filter((row) => row.state === state).length;
  const counts = {
    total: rows.length,
    existing: count(STATE_EXISTING),
    indexOnly: count(STATE_INDEX_ONLY),
    unreachable: count(STATE_UNREACHABLE),
    undeclared: rows.filter((row) => row.undeclared).length,
    internal: internalRows.length,
    patterns: patternRows.length,
    unclassified: unclassifiedRows.length
  };
  return { unclassifiedRows, rows, internalRows: internalRows.map((c) => ({ id: c.id, title: c.title ?? "", where: [...c.declaredIn].sort()[0] ?? "" })), patternRows, counts };
}

const LITERAL_ID_RE = /["'`](maginalia\.[a-z][A-Za-z0-9]*\.[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*)["'`]/g;

function patternMatches(patterns, id) {
  for (const entry of patterns.values()) {
    let source = "";
    for (let i = 0; i < entry.pattern.length; i += 1) {
      if (entry.pattern[i] === "$" && entry.pattern[i + 1] === "{") {
        const end = matchBracket(entry.pattern, i + 1);
        if (end < 0) break;
        source += "[A-Za-z0-9-]+";
        i = end - 1;
      } else source += entry.pattern[i].replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    }
    if (new RegExp(`^${source}$`).test(id)) return true;
  }
  return false;
}

/* ------------------------------------------------------------------ rendering */

const cell = (value) => String(value).replace(/\|/g, "\\|").replace(/\n/g, " ");

export function renderAccessMap(map) {
  const { rows, internalRows, patternRows, counts, unclassifiedRows } = map;
  const out = [];
  out.push("# 機能一覧（exo/classic）への到達マップ");
  out.push("");
  out.push("<!-- このファイルは生成物です。直接編集しないでください。再生成: node exo/classic/scripts/build-access-map.mjs -->");
  out.push("");
  out.push("## 1. 凡例と生成方法");
  out.push("");
  out.push("- このファイルは `exo/classic/scripts/build-access-map.mjs` が `apps/desktop/src` を静的に読んで生成する（手書きの一覧は持たない）。");
  out.push("- 再生成: `node exo/classic/scripts/build-access-map.mjs` ／ 最新かどうかの確認: `node exo/classic/scripts/build-access-map.mjs --check`（差があれば終了コード 1）。");
  out.push("- 対象は、registry に登録される public コマンド。`visibility: \"internal\"` の宣言は対象外（末尾に列挙）。");
  out.push("- 「既存のマウス入口」は、アプリケーションメニュー、右クリックメニュー、ユーティリティバー、画面のボタン（`data-command-id` / `data-workbench-command` と、クリックに結ばれた `executeCommand(\"…\")`）から静的に拾った入口。括弧内は到達までの目安クリック数。");
  out.push("- コマンドパレットは全コマンドを持つが、キーボード専用の入口として扱い、マウス入口には数えない。");
  out.push("- 「機能一覧での経路」は、Menu ビューを開く（1）→ グループを開く（2）→ ボタン（3）の 3 クリック。機能一覧は `CommandRegistry.list(ctx, true)` の public コマンドをすべて出す。グループ名は、宣言の `category`、なければ機能ごとの登録側の `category`、なければ `maginalia.<区分>` の対応表（`function-index.ts` の `SEGMENT_LABELS`）からの静的推定で、実機の表示と違うことがある。");
  out.push("- タイトルは登録時の文字列のまま（英語のものは未翻訳）。");
  out.push("- 状態: 「届く（既存）」= 既存のマウス入口がある／「届く（機能一覧のみ）」= 機能一覧が初めて届かせる／「届かない」= 登録宣言も入口も検出できない（要確認）。");
  out.push("- 静的解析であり、実行時の registry との一致は実機で確認する（コマンドパレットの件数と機能一覧の件数を見比べる）。");
  out.push("- 静的解析の限界: `when` が常に偽のコマンドは検出できない（機能一覧はその場合もボタンを無効表示で出す）。");
  out.push("");
  out.push("## 2. 到達表");
  out.push("");
  out.push("| id | タイトル | 既存のマウス入口（クリック数） | 機能一覧での経路 | 状態 |");
  out.push("| --- | --- | --- | --- | --- |");
  for (const row of rows) {
    const mouse = row.mouse.length === 0 ? "なし" : row.mouse.map((e) => `${e.where}（${e.clicks}）`).join("<br>");
    const route = `Menu →「${row.group}」→ ボタン（${INDEX_CLICKS}）`;
    out.push(`| \`${row.id}\` | ${cell(row.title)} | ${cell(mouse)} | ${cell(route)} | ${row.state}${row.note ? `：${cell(row.note)}` : ""} |`);
  }
  out.push("");
  out.push("## 3. 集計");
  out.push("");
  out.push("| 項目 | 件数 |");
  out.push("| --- | --- |");
  out.push(`| 総数（public コマンド、静的 id） | ${counts.total} |`);
  out.push(`| 既存のマウス入口で届く | ${counts.existing} |`);
  out.push(`| 機能一覧で初めて届く | ${counts.indexOnly} |`);
  out.push(`| 届かない | ${counts.unreachable} |`);
  out.push(`| （参考）登録宣言を検出できず入口のみで拾った id | ${counts.undeclared} |`);
  out.push(`| （参考）internal で対象外 | ${counts.internal} |`);
  out.push(`| （参考）動的 id のパターン行 | ${counts.patterns} |`);
  out.push("");
  out.push("## 4. 動的登録（パターン行・MOD・テーマ）");
  out.push("");
  out.push("次の id は実行時に生成されるため、静的な表の行にできない。機能一覧は registry から出すので、登録されれば 3 クリックで届く。");
  out.push("");
  out.push("| パターン | タイトルの形 | 宣言位置 |");
  out.push("| --- | --- | --- |");
  for (const p of patternRows) out.push(`| \`${p.pattern}\` | ${cell(p.title || "（動的）")} | ${cell(p.files.join("<br>"))} |`);
  out.push("| `maginalia.theme.use-<name>` | テーマごとに動的生成 | `apps/desktop/src/features/theme/manifest.ts`（`builtinThemeCommandId`） |");
  out.push("| MOD が登録するコマンド | MOD の宣言による | `apps/desktop/src/renderer/mod-contribution-bridge.ts`（origin `mod`） |");
  out.push("");
  out.push("MOD の登録コマンドは、MOD を読み込むたびに registry へ出入りする。機能一覧は registry の変更通知で再描画するため、読み込み後に同じ 3 クリックで届く。");
  out.push("");
  out.push("## 5. internal（対象外）");
  out.push("");
  out.push("`visibility: \"internal\"` の宣言。引数が必要など、人が直接押す前提でないもの。");
  out.push("");
  out.push("| id | タイトル | 宣言位置 |");
  out.push("| --- | --- | --- |");
  for (const row of internalRows) out.push(`| \`${row.id}\` | ${cell(row.title)} | \`${row.where}\` |`);
  out.push("");
  const unreachable = rows.filter((row) => row.state === STATE_UNREACHABLE);
  out.push("## 6. 届かない機能");
  out.push("");
  if (unreachable.length === 0) out.push("0 件。");
  else for (const row of unreachable) out.push(`- \`${row.id}\`：${row.note}`);
  out.push("");
  const undeclared = rows.filter((row) => row.undeclared && row.state !== STATE_UNREACHABLE);
  out.push("## 7. 要確認（入口だけで拾った id）");
  out.push("");
  if (undeclared.length === 0) out.push("なし。");
  else {
    out.push("登録宣言を静的に見つけられず、入口の宣言だけで拾った id。registry への登録が実在するかは実機（機能一覧に出るか）で確認する。");
    out.push("");
    for (const row of undeclared) out.push(`- \`${row.id}\``);
  }
  out.push("");
  out.push("## 8. 未分類の id 候補");
  out.push("");
  out.push(`\`apps/desktop/src\` の \`maginalia.<区分>.<名前>\` 形式の文字列リテラルのうち、registry 宣言・入口・動的パターン・command-readings のいずれにも分類されなかったもの: **${counts.unclassified} 件**。検出の目安であり、0 でなくても異常とは限らない（コマンド以外の識別子を含む）。`);
  out.push("");
  for (const row of unclassifiedRows) out.push(`- \`${row.id}\`（\`${row.where}\`）`);
  out.push("");
  return out.join("\n");
}

export function generate(repoRoot = DEFAULT_REPO_ROOT) {
  const map = buildAccessMap(repoRoot);
  return { map, markdown: renderAccessMap(map) };
}

/** Compares a fresh result with the file on disk (line endings normalised). */
export function checkAccessMap(repoRoot = DEFAULT_REPO_ROOT) {
  const { map, markdown } = generate(repoRoot);
  const target = path.join(repoRoot, OUTPUT_RELATIVE_PATH);
  const current = existsSync(target) ? readText(target) : null;
  return { upToDate: current === markdown, map, markdown, target };
}

function main(argv) {
  const check = argv.includes("--check");
  const result = check ? checkAccessMap() : { ...generate(), target: path.join(DEFAULT_REPO_ROOT, OUTPUT_RELATIVE_PATH) };
  const { counts } = result.map;
  if (check) {
    if (!result.upToDate) {
      console.error(`${OUTPUT_RELATIVE_PATH} is out of date. Run: node exo/classic/scripts/build-access-map.mjs`);
      return 1;
    }
    console.log(`${OUTPUT_RELATIVE_PATH} is up to date (total ${counts.total}, unreachable ${counts.unreachable}).`);
    return counts.unreachable === 0 ? 0 : 1;
  }
  mkdirSync(path.dirname(result.target), { recursive: true });
  writeFileSync(result.target, result.markdown, { encoding: "utf8" });
  console.log(`wrote ${OUTPUT_RELATIVE_PATH}: total ${counts.total}, existing ${counts.existing}, index-only ${counts.indexOnly}, unreachable ${counts.unreachable}, internal ${counts.internal}, patterns ${counts.patterns}`);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
