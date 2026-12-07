/**
 * Bundled theme presets (THM-04). The paper theme is the 0.2.2 look: its core colors are the Figma
 * Variables and it keeps the exact 0.2.2 role colors (it never sets `data-theme-derive`). The other
 * presets set the core colors and let the role colors follow them.
 */
import type { ThemeDefinition } from "./theme-schema";
import { CORE_COLOR_TOKENS } from "./tokens.generated";

export const PAPER_THEME_ID = "builtin.paper";

const paperColors: Record<string, string> = Object.fromEntries(CORE_COLOR_TOKENS.map((token) => [token.name, token.light]));

function theme(id: string, name: string, scheme: "light" | "dark", colors: Record<string, string>): ThemeDefinition {
  return Object.freeze({ id, name, scheme, colors: Object.freeze({ ...paperColors, ...colors }), css: "" });
}

export const BUILTIN_THEMES: readonly ThemeDefinition[] = Object.freeze([
  theme(PAPER_THEME_ID, "紙（既定）", "light", {}),
  theme("builtin.old-book", "古書", "light", {
    canvas: "#e9dcc3",
    surface: "#f6ecd8",
    "surface-input": "#fbf5e9",
    "surface-subtle": "#ede1c9",
    "ink-primary": "#3b2f22",
    "ink-secondary": "#5c4b38",
    "border-default": "#d2bf9b",
    "border-strong": "#7a6346",
    selection: "#e6d3a6",
    focus: "#4f3418",
    highlight: "#f2d47a",
    accent: "#8a3a1e",
    danger: "#8d2929",
    warning: "#f7ebcb",
    success: "#3b6b38",
    "on-emphasis": "#ffffff",
    shadow: "#3b2f22"
  }),
  theme("builtin.night", "夜", "dark", {
    canvas: "#15181c",
    surface: "#1d2126",
    "surface-input": "#252a30",
    "surface-subtle": "#191c21",
    "ink-primary": "#e7e2d9",
    "ink-secondary": "#b6aea2",
    "border-default": "#3a4048",
    "border-strong": "#8e8579",
    selection: "#2b4560",
    focus: "#9cc4ee",
    highlight: "#6e5c1c",
    accent: "#e4997f",
    danger: "#f19494",
    warning: "#2c2717",
    success: "#86d0a0",
    "on-emphasis": "#15181c",
    shadow: "#000000"
  }),
  theme("builtin.ink", "墨（高コントラスト）", "light", {
    canvas: "#ffffff",
    surface: "#ffffff",
    "surface-input": "#ffffff",
    "surface-subtle": "#f0f0f0",
    "ink-primary": "#000000",
    "ink-secondary": "#262626",
    "border-default": "#8c8c8c",
    "border-strong": "#000000",
    selection: "#b8d6ff",
    focus: "#0033cc",
    highlight: "#ffe14d",
    accent: "#7a2810",
    danger: "#a00000",
    warning: "#fff3cf",
    success: "#0f5a2a",
    "on-emphasis": "#ffffff",
    shadow: "#000000"
  })
]);

export function findBuiltinTheme(id: string): ThemeDefinition | undefined {
  return BUILTIN_THEMES.find((entry) => entry.id === id);
}

export function paperTheme(): ThemeDefinition {
  return BUILTIN_THEMES[0]!;
}
