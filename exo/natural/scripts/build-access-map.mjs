#!/usr/bin/env node
// exo/natural: generates docs/design/exo-natural-access-map.md (a generated file): how to reach every function with
// the mouse alone, starting from natural's screen, and in how many clicks.
//
// Usage (Node 22.18 or later, which reads functions.ts and words.ts as they are):
//   node exo/natural/scripts/build-access-map.mjs           regenerate the file
//   node exo/natural/scripts/build-access-map.mjs --check   exit 1 when the file differs, or something is unreachable
//
// Method: the commands are collected from the sources as text (the same scan as the classic map). Their place in the menus is
// not guessed: it comes from packages/toolkit/src/functions.ts, the table the menus and the 機能の一覧 panel are drawn from. Shorter ways
// are read from the panel contents core declares (exo-ui-state.ts) and from the buttons of natural's own frame.
// Whether each one also has a visible effect is a matter for the running app: apps/desktop/test/exo-natural-reach-smoke.mjs.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { collectCommands, readSources } from "../../classic/scripts/build-access-map.mjs";
import { functionGroups, isClassicOnly, placeOf } from "../../../packages/toolkit/src/functions.ts";
import { wordsForCommand } from "../../../packages/toolkit/src/words.ts";

export const DEFAULT_REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
export const OUTPUT_RELATIVE_PATH = "docs/design/exo-natural-access-map.md";
const UI_STATE = "apps/desktop/src/renderer/exo-ui-state.ts";
/** Every command of this file is registered with `when: "screen.classic"` in a loop, which a text scan cannot see. */
const CLASSIC_COMMANDS_FILE = "apps/desktop/src/renderer/workbench-commands.ts";
/** natural's own files that draw buttons and menus. An entry with a `label:` is in a menu opened by a click. */
const FRAME = [
  ["exo/natural/src/chrome.ts", "上と下の帯"],
  ["exo/natural/src/dock.ts", "見出し（タブ）と文書の枠"],
  ["exo/natural/src/toolbar-items.ts", "原稿のツールバー"]
];
/** The scan takes these settings for commands (they have an id and a title), and misses this id's shape. */
const SETTINGS = new Set(["maginalia.exo.active", "maginalia.exo.scale"]);
const SWITCH = { id: "exo.switch", title: "画面の形を切り替える…", internal: false, category: null, when: null, declaredIn: new Set(["apps/desktop/src/renderer/exo-selection.ts"]) };
/** What a person uses in natural where a classic-only command stands in classic. */
const COUNTERPARTS = [
  [/^maginalia\.view\.togglePrimarySidebar$/, "表示 → 左ペイン"],
  [/^maginalia\.view\.toggleSecondarySidebar$/, "表示 → 右ペイン"],
  [/^maginalia\.view\.toggle/, "表示 → 各ペイン"],
  [/^maginalia\.view\.show\./, "表示 → 各パネル"],
  [/^maginalia\.editor\.insertProjectSearchSelection$/, "「Project 内を探す」→ 文書の一部を挿入…"],
  [/^maginalia\.document\.(apply|reload)Properties$/, "「文書の情報」→ ソースコードで直す"],
  [/^maginalia\.project\.create$/, "ファイル → Workdesk → New Project"],
  [/^maginalia\.explorer\.createFile$/, "「ファイル」→ 新しい本文… など"],
  [/^maginalia\.exo\.openFunctionIndex$/, "ヘルプ → 機能の一覧を開く"]
];

const readText = (repoRoot, file) => readFileSync(path.join(repoRoot, file), "utf8").replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");

/** Buttons, rows and right-click menus of the panels: `act("label", "command"[, args])` inside `case "<panel>":`. */
function panelEntrances(repoRoot) {
  const text = readText(repoRoot, UI_STATE);
  const titles = new Map([...text.matchAll(/\{\s*id:\s*"([a-z]+)",\s*title:\s*"([^"]+)"/g)].map((match) => [match[1], match[2]]));
  const found = [];
  const body = text.slice(text.indexOf("export function panelContent("), text.indexOf("export interface ExoUiController"));
  for (const part of body.split(/\n {4}case "/).slice(1)) {
    const panel = part.slice(0, part.indexOf("\""));
    for (const match of part.matchAll(/act\(([^,]+),\s*"([a-z][A-Za-z.]+)"\s*([,)])/g)) {
      const line = part.lastIndexOf("menu: [", match.index);
      const inMenu = line >= 0 && !/\n\s*\],?\s*\n|\n\s*\]\n/.test(part.slice(line, match.index));
      found.push({ id: match[2], where: `「${titles.get(panel) ?? panel}」の${inMenu ? "行を右クリック" : match[3] === "," ? "行" : "ボタン"}`, clicks: inMenu ? 2 : 1 });
    }
    for (const match of part.matchAll(/search:\s*\{[^}]*command:\s*"([^"]+)"/g)) found.push({ id: match[1], where: `「${titles.get(panel) ?? panel}」の検索欄`, clicks: 1 });
  }
  return found;
}

function frameEntrances(repoRoot) {
  return FRAME.flatMap(([file, where]) => {
    const text = readText(repoRoot, file);
    const runs = text.split("\n").flatMap((line) => [...line.matchAll(/\brun\("([a-z][A-Za-z.]+)"/g)].flatMap((match) => {
      const inMenu = /\blabel\b/.test(line);
      // The entries of the menu bar are counted from the table, not here.
      if (inMenu && file.endsWith("chrome.ts")) return [];
      return [{ id: match[1], where: inMenu ? `${where}のメニュー` : where, clicks: inMenu ? 2 : 1 }];
    }));
    const exports = [...text.matchAll(/\["[^"]+",\s*"(maginalia\.[A-Za-z.]+)"\]/g)].map((match) => ({ id: match[1], where: "「書き出す」メニュー", clicks: 2 }));
    const modes = [...text.matchAll(/\{ mode: "[a-z]+",[^}]*command: "([^"]+)"/g)].map((match) => ({ id: match[1], where: "文書の枠の切り替えボタン", clicks: 1 }));
    const tools = [...text.matchAll(/\b(tool|entry)\("[^"]+",\s*"(maginalia\.[A-Za-z.0-9]+)"/g)].map((match) => ({ id: match[2], where: match[1] === "tool" ? where : `${where}の一覧`, clicks: match[1] === "tool" ? 1 : 2 }));
    return [...runs, ...exports, ...modes, ...tools];
  });
}

export function buildAccessMap(repoRoot = DEFAULT_REPO_ROOT) {
  const sources = [...readSources(repoRoot), { path: "exo/natural/src/commands.ts", text: readText(repoRoot, "exo/natural/src/commands.ts") }];
  const { commands, patterns } = collectCommands(sources);
  const all = [...commands.values(), SWITCH].filter((command) => command.declaredIn.size > 0 && !SETTINGS.has(command.id)).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const undeclared = [...commands.values()].filter((command) => command.declaredIn.size === 0).map((command) => command.id).sort();
  const classicOnly = (command) => isClassicOnly({ when: command.when ?? undefined })
    || [...command.declaredIn].some((where) => where.startsWith(`${CLASSIC_COMMANDS_FILE}:`));
  const shorter = [...panelEntrances(repoRoot), ...frameEntrances(repoRoot)];
  const waysTo = (id) => [...new Map(shorter.filter((entry) => entry.id === id).map((entry) => [entry.where, entry])).values()].sort((a, b) => a.clicks - b.clicks);

  const shown = all.filter((command) => !command.internal && !classicOnly(command));
  const descriptors = shown.map((command) => ({ id: command.id, title: command.title ?? "", category: command.category ?? undefined }));
  const groups = functionGroups({ commands: { list: () => descriptors } }, wordsForCommand);
  const firstGroups = new Map();
  for (const group of groups) if (!firstGroups.has(group.menu)) firstGroups.set(group.menu, group.group);
  const rows = groups.flatMap((group) => group.entries.map((entry) => {
    // 表示 begins with the panels and panes; elsewhere the first group is in the menu itself.
    const direct = group.menu !== "表示" && firstGroups.get(group.menu) === group.group;
    return {
      id: entry.id, title: titleOf(entry.title), menu: group.menu, group: group.group,
      menuPath: direct ? group.menu : `${group.menu} → ${group.group}`, menuClicks: direct ? 2 : 3, ways: waysTo(entry.id)
    };
  }));
  const reached = new Set(rows.map((row) => row.id));
  const classicRows = all.filter((command) => !command.internal && classicOnly(command)).map((command) => ({
    id: command.id, title: command.title ?? "", counterpart: COUNTERPARTS.find(([pattern]) => pattern.test(command.id))?.[1] ?? null
  }));
  return {
    rows,
    classicRows,
    internalRows: all.filter((command) => command.internal).map((command) => ({ id: command.id, title: command.title ?? "", ways: waysTo(command.id) })),
    patternRows: [...patterns.values()].filter((entry) => !entry.internal && ![...entry.files].some((where) => where.startsWith(`${CLASSIC_COMMANDS_FILE}:`)))
      .sort((a, b) => (a.pattern < b.pattern ? -1 : 1)).map((entry) => ({ pattern: entry.pattern, place: placeOf({ id: entry.pattern.replace(/\$\{[^}]*\}+/g, "x") }) })),
    // Not on the screen, or hidden with nothing in its place.
    unreachable: [
      ...shown.filter((command) => !reached.has(command.id)).map((command) => command.id),
      ...classicRows.filter((row) => row.counterpart === null).map((row) => row.id)
    ],
    // Offered by a button although nothing registers it.
    undeclared: undeclared.filter((id) => shorter.some((entry) => entry.id === id))
  };
}

/** Titles made in a loop are not in the text. */
const titleOf = (title) => (title === "" || title === "（動的生成）" ? "—" : title.replace("${WORKDESK_DISPLAY_NAME}", "Research Table"));

const cell = (value) => String(value).replace(/\|/g, "\\|").replace(/\n/g, " ");
const ways = (list) => (list.length === 0 ? "" : list.map((entry) => `${entry.where}（${entry.clicks}）`).join("<br>"));

export function renderAccessMap(map) {
  const { rows, classicRows, internalRows, patternRows, unreachable, undeclared } = map;
  const short = rows.filter((row) => row.ways.length > 0).length;
  return `${[
    "# natural の到達マップ",
    "",
    "<!-- このファイルは生成物です。直接編集しないでください。再生成: node exo/natural/scripts/build-access-map.mjs -->",
    "",
    `natural の画面から、マウスだけで各機能に何回押せば届くか。**届かない機能: ${unreachable.length} 件**（対象 ${rows.length + classicRows.length} 件）。`,
    "",
    "- 「メニュー」の置き場所は、画面のメニューと「機能の一覧」パネルを作っている表（`packages/toolkit/src/functions.ts`）そのもの。推定ではない。",
    "- 回数は、メニュー名を押すところから数える。横に開く組は、組を押すのを 1 回と数える。",
    "- どの機能も「機能の一覧」パネル（ヘルプ → 機能の一覧を開く）からも届く。パネルを出してからは、組を開く、機能を押す、の 2 回。",
    "- 「近道」は、パネルのボタンや行、上と下の帯。そのパネルが出ているときの回数。",
    "- コマンドの一覧はソースを文字として読んで集めている。実行時の一覧との一致と、押した結果が見えることは `apps/desktop/test/exo-natural-reach-smoke.mjs` で確かめる。",
    "",
    "| 数えたもの | 件数 |",
    "| --- | --- |",
    `| メニューと「機能の一覧」から届く | ${rows.length} |`,
    `| うち近道もある | ${short} |`,
    `| classic の画面だけのもの（natural では出さず、代わりがある） | ${classicRows.length} |`,
    `| 引数が要る内部用（対象外） | ${internalRows.length} |`,
    `| 届かない | ${unreachable.length} |`,
    "",
    "## 1. 機能ごとの行き方",
    "",
    "| 機能 | id | メニュー（回数） | 近道（回数） |",
    "| --- | --- | --- | --- |",
    ...rows.map((row) => `| ${cell(row.title)} | \`${row.id}\` | ${row.menuPath}（${row.menuClicks}） | ${ways(row.ways)} |`),
    "",
    "## 2. classic の画面だけの機能",
    "",
    "classic の部品を動かすだけなので、natural では何も起きない。メニューにも出さない（`when` に `screen.classic`）。",
    "",
    "| id | natural での代わり |",
    "| --- | --- |",
    ...classicRows.map((row) => `| \`${row.id}\` | ${row.counterpart ?? "**なし**"} |`),
    "",
    "## 3. 実行時に増える機能",
    "",
    "テーマや MOD は、入れた分だけ増える。登録されれば、次の組に自動で並ぶ。知らない id の機能（MOD）は、ヘルプの、登録した分類の組に入る。",
    "",
    "| id の形 | 組 |",
    "| --- | --- |",
    ...patternRows.map((row) => `| \`${row.pattern}\` | ${row.place.menu} → ${row.place.group} |`),
    "| `maginalia.theme.use-<名前>` | 表示 → テーマと大きさ |",
    "",
    "## 4. 引数が要る内部用",
    "",
    "| id | 使っている所 |",
    "| --- | --- |",
    ...internalRows.map((row) => `| \`${row.id}\` | ${ways(row.ways) || "core の中、または natural のマウス操作"} |`),
    "",
    "## 5. 届かない機能",
    "",
    ...(unreachable.length === 0 ? ["0 件。"] : unreachable.map((id) => `- \`${id}\``)),
    ...(undeclared.length === 0 ? [] : ["", "ボタンはあるが、登録が見つからないもの:", "", ...undeclared.map((id) => `- \`${id}\``)])
  ].join("\n")}\n`;
}

export function generate(repoRoot = DEFAULT_REPO_ROOT) {
  const map = buildAccessMap(repoRoot);
  return { map, markdown: renderAccessMap(map) };
}

/** Compares a fresh result with the file on disk (line endings normalised). */
export function checkAccessMap(repoRoot = DEFAULT_REPO_ROOT) {
  const { map, markdown } = generate(repoRoot);
  return { upToDate: existsSync(path.join(repoRoot, OUTPUT_RELATIVE_PATH)) && readText(repoRoot, OUTPUT_RELATIVE_PATH) === markdown, map, markdown };
}

function main(argv) {
  if (argv.includes("--check")) {
    const { upToDate, map } = checkAccessMap();
    if (!upToDate) console.error(`${OUTPUT_RELATIVE_PATH} is out of date. Run: node exo/natural/scripts/build-access-map.mjs`);
    else console.log(`${OUTPUT_RELATIVE_PATH} is up to date (${map.rows.length} functions, unreachable ${map.unreachable.length}).`);
    return upToDate && map.unreachable.length === 0 ? 0 : 1;
  }
  const { map, markdown } = generate();
  const target = path.join(DEFAULT_REPO_ROOT, OUTPUT_RELATIVE_PATH);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, markdown, "utf8");
  console.log(`wrote ${OUTPUT_RELATIVE_PATH}: ${map.rows.length} functions, unreachable ${map.unreachable.length}`);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
