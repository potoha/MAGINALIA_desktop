/**
 * natural's main color pairs in each bundled theme (docs/design/exo-natural.md 4.2/4.3): text 4.5 or more, parts 3 or
 * more. The pairs are written with the names natural uses (--exo-* from exo/natural/src/styles/tokens.css, or a plain
 * --color-*); each name is resolved through that CSS down to the core color of the theme (theme.colors).
 * Pairs that need a derived role color (tokens.generated.css) are not checked here.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { BUILTIN_THEMES } from "./builtin-themes";
import { contrastRatio } from "./contrast";

const TOKENS_CSS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../../../exo/natural/src/styles/tokens.css");

/** `--exo-x: var(--color-y);` entries of tokens.css, as { "exo-x": "color-y" }. */
function exoMappings(): Record<string, string> {
  const css = readFileSync(TOKENS_CSS, "utf8").replace(/\/\*[\s\S]*?\*\//gu, "");
  const map: Record<string, string> = {};
  for (const match of css.matchAll(/--(exo-[a-z0-9-]+)\s*:\s*var\(--color-([a-z0-9-]+)\)\s*;/gu)) map[match[1]!] = match[2]!;
  return map;
}

interface Pair { id: string; label: string; fg: string; bg: string; minimum: number }
/** fg / bg are `exo-*` (resolved through tokens.css) or `color-*` names. */
const PAIRS: readonly Pair[] = [
  { id: "ink-on-panel", label: "文字 / パネル中 (surface)", fg: "color-ink-primary", bg: "exo-panel-bg", minimum: 4.5 },
  { id: "ink-on-band", label: "文字 / 帯・ドック (surface-subtle)", fg: "color-ink-primary", bg: "exo-dock-bg", minimum: 4.5 },
  { id: "ink-on-frame", label: "文字 / 枠 (canvas)", fg: "color-ink-primary", bg: "exo-frame-bg", minimum: 4.5 },
  { id: "sub-on-panel", label: "補足 / パネル中", fg: "color-ink-secondary", bg: "exo-panel-bg", minimum: 4.5 },
  { id: "sub-on-band", label: "補足 / 帯・ドック", fg: "color-ink-secondary", bg: "exo-dock-bg", minimum: 4.5 },
  { id: "sub-on-frame", label: "補足 / 枠", fg: "color-ink-secondary", bg: "exo-frame-bg", minimum: 4.5 },
  { id: "tab-text", label: "選択中のタブの文字", fg: "exo-chrome-text", bg: "exo-panel-tab-active-bg", minimum: 4.5 },
  { id: "tab-underline", label: "選択中のタブの下線 (accent) / surface", fg: "exo-accent", bg: "exo-panel-tab-active-bg", minimum: 3 },
  { id: "button", label: "主なボタン (on-emphasis / accent)", fg: "color-on-emphasis", bg: "exo-accent", minimum: 4.5 },
  { id: "drop-target", label: "ドロップ先 (focus) / surface", fg: "exo-drop-target", bg: "exo-panel-bg", minimum: 3 },
  { id: "border-strong", label: "強い枠・つまみ (border-strong) / surface", fg: "exo-grip", bg: "exo-panel-bg", minimum: 3 }
];

function resolve(name: string, colors: Readonly<Record<string, string>>, map: Record<string, string>): string {
  const colorName = name.startsWith("exo-") ? map[name] : name.slice("color-".length);
  if (colorName === undefined) throw new Error(`tokens.css has no color mapping for --${name}`);
  const value = colors[colorName];
  if (value === undefined) throw new Error(`theme has no color ${colorName}`);
  return value;
}

// THM-04.
describe("natural contrast in the bundled themes", () => {
  const map = exoMappings();

  it("tokens.css maps the exo names used by the pairs (not an empty sweep)", () => {
    expect(BUILTIN_THEMES.length).toBe(4);
    for (const pair of PAIRS) for (const name of [pair.fg, pair.bg]) if (name.startsWith("exo-")) expect(map[name], name).toBeDefined();
  });

  for (const theme of BUILTIN_THEMES) {
    it(`${theme.name} (${theme.id})`, () => {
      const rows = PAIRS.map((pair) => {
        const fg = resolve(pair.fg, theme.colors, map);
        const bg = resolve(pair.bg, theme.colors, map);
        return { ...pair, fgHex: fg, bgHex: bg, ratio: contrastRatio(fg, bg) };
      });
      if (process.env.NATURAL_CONTRAST_TABLE) {
        for (const row of rows) console.log(`${theme.id}\t${row.id}\t${row.fgHex}\t${row.bgHex}\t${row.ratio.toFixed(2)}\t>=${row.minimum}\t${row.ratio >= row.minimum ? "ok" : "BELOW"}`);
      }
      const below = rows.filter((row) => row.ratio < row.minimum).map((row) => `${row.id} ${row.ratio.toFixed(2)} < ${row.minimum} (${row.fgHex} on ${row.bgHex})`);
      expect(below).toEqual([]);
    });
  }
});
