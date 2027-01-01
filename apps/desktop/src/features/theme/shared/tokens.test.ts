import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error -- plain ESM script without type declarations
import { TOKEN_OUTPUTS, generateTokens, readTokenSources } from "../../../../scripts/build-tokens.mjs";
import { CORE_COLOR_TOKENS, ROLE_COLOR_TOKENS } from "./tokens.generated";

const appRoot = path.resolve(__dirname, "../../../..");
const read = (relative: string): string => readFileSync(path.join(appRoot, relative), "utf8");

// THM-01, THM-02.
describe("design tokens (THM-01)", () => {
  it("the committed generated files match the token sources (npm run tokens:check)", async () => {
    const { core, roles } = await readTokenSources(appRoot);
    const generated = generateTokens(core, roles);
    expect(read(TOKEN_OUTPUTS.css)).toBe(generated.css);
    expect(read(TOKEN_OUTPUTS.ts)).toBe(generated.ts);
  });

  it("core colors are the Figma Foundations variables (D-04 = B, read 2026-12-05)", () => {
    const figma: Record<string, string> = {
      canvas: "#f4f1eb", surface: "#fffdf8", "surface-input": "#ffffff", "surface-subtle": "#f4f1eb",
      "ink-primary": "#24313d", "ink-secondary": "#4e5b65", "border-default": "#d5cec3", "border-strong": "#75675a",
      selection: "#dceaf7", focus: "#273f59", highlight: "#ffe59a", accent: "#9b4b36", danger: "#8d2929", warning: "#fff8ec"
    };
    const core = Object.fromEntries(CORE_COLOR_TOKENS.map((token) => [token.name, token.light]));
    for (const [name, value] of Object.entries(figma)) expect(core[name], name).toBe(value);
  });

  it("dimensions become rem except px-marked tokens; the derive block exists", () => {
    const css = read(TOKEN_OUTPUTS.css);
    expect(css).toContain("--radius-lg: 0.5rem;");
    expect(css).toContain("--space-4: 1rem;");
    expect(css).toContain("--size-focus-ring: 3px;");
    expect(css).toContain(':root[data-theme-derive="roles"] {');
    expect(css).toContain("--color-ink-muted: color-mix(in srgb, var(--color-ink-secondary) 85%, var(--color-surface));");
  });

  it("every --color-* used by the application stylesheets is defined by the tokens", () => {
    const defined = new Set([...CORE_COLOR_TOKENS, ...ROLE_COLOR_TOKENS].map((token) => token.name));
    for (const file of ["src/renderer/style.css", "src/features/settings-panel/renderer/settings-panel.css", "src/features/theme/renderer/theme.css"]) {
      for (const match of read(file).matchAll(/var\(--color-([a-z0-9-]+)/gu)) expect(defined.has(match[1]!), `${file}: --color-${match[1]}`).toBe(true);
    }
  });

  it("the application stylesheet imports the generated tokens first and keeps no legacy :root color block", () => {
    const css = read("src/renderer/style.css");
    expect(css.startsWith('@import "./tokens.generated.css";')).toBe(true);
    expect(css).not.toMatch(/^\s*--color-canvas:/mu);
  });

  it("the generator refuses malformed sources", () => {
    const core = { color: { a: { $value: "#000000" } }, radius: {}, space: {}, size: {}, font: {}, typography: {} };
    expect(() => generateTokens({ ...core, color: { a: { $value: "red" } } }, { color: {} })).toThrow(/#rrggbb/u);
    expect(() => generateTokens(core, { color: { b: { $value: "#111111" } } })).toThrow(/derive/u);
    expect(() => generateTokens(core, { color: { b: { $value: "#111111", $extensions: { maginalia: { derive: { ref: "zzz" } } } } } })).toThrow(/unknown core color/u);
    expect(() => generateTokens({ ...core, radius: { x: { $value: "1em" } } }, { color: {} })).toThrow(/px/u);
  });
});
