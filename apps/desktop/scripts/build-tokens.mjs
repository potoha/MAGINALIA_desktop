#!/usr/bin/env node
/**
 * Design token generator (THM-01). Zero dependencies, zero network.
 *
 *   design/tokens/core.tokens.json   core tokens (Figma Variables, W3C Design Tokens format)
 *   design/tokens/roles.tokens.json  role colors: exact 0.2.2 CSS values + a derive rule per role
 *        |
 *        v  npm run tokens:build
 *   src/renderer/tokens.generated.css              CSS custom properties (paper theme values + derive block)
 *   src/features/theme/shared/tokens.generated.ts  the same token list for the theme engine and editor
 *
 * `--check` regenerates in memory and exits 1 when a committed output is stale.
 * Unit rule (docs/ui-refresh/phase0/04-design-points.md §1): dimensions are px in the source and become rem
 * (divided by 16), except tokens marked `$extensions.maginalia.unit = "px"` (hairlines, focus ring).
 */
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export const TOKEN_SOURCES = Object.freeze({
  core: "design/tokens/core.tokens.json",
  roles: "design/tokens/roles.tokens.json"
});
export const TOKEN_OUTPUTS = Object.freeze({
  css: "src/renderer/tokens.generated.css",
  ts: "src/features/theme/shared/tokens.generated.ts"
});

const NAME = /^[a-z0-9][a-z0-9-]*$/u;
const HEX = /^#[0-9a-f]{6}$/u;
const RGB_ALPHA = /^rgb\(\d{1,3} \d{1,3} \d{1,3} \/ \d{1,3}%\)$/u;

function fail(message) {
  throw new Error(`tokens: ${message}`);
}

function entries(group, label) {
  if (typeof group !== "object" || group === null) fail(`${label} is missing`);
  return Object.entries(group).filter(([key]) => !key.startsWith("$")).map(([key, token]) => {
    if (!NAME.test(key)) fail(`${label}.${key}: invalid name`);
    if (typeof token !== "object" || token === null || !("$value" in token)) fail(`${label}.${key}: no $value`);
    return [key, token];
  });
}

function dimension(token, label) {
  const match = /^(\d+(?:\.\d+)?)px$/u.exec(String(token.$value));
  if (!match) fail(`${label}: dimension must be in px`);
  if (token.$extensions?.maginalia?.unit === "px") return `${match[1]}px`;
  const rem = Number(match[1]) / 16;
  return `${Number(rem.toFixed(4))}rem`;
}

function fontFamily(value, label) {
  if (!Array.isArray(value) || value.length === 0) fail(`${label}: fontFamily must be a non-empty list`);
  return value.map((name) => (/^[a-z-]+$/u.test(name) ? name : JSON.stringify(name))).join(", ");
}

function deriveCss(rule, coreNames, label) {
  if (rule === null) return null;
  const ref = (name) => {
    if (!coreNames.has(name)) fail(`${label}: derive refers to unknown core color "${name}"`);
    return `var(--color-${name})`;
  };
  const percent = (value) => {
    if (!Number.isInteger(value) || value < 0 || value > 100) fail(`${label}: derive percentage must be 0..100`);
    return `${value}%`;
  };
  if (typeof rule !== "object") fail(`${label}: derive must be an object or null`);
  if ("ref" in rule) return ref(rule.ref);
  if ("mix" in rule) {
    const [a, p, b] = rule.mix;
    return `color-mix(in srgb, ${ref(a)} ${percent(p)}, ${ref(b)})`;
  }
  if ("alpha" in rule) {
    const [a, p] = rule.alpha;
    return `color-mix(in srgb, ${ref(a)} ${percent(p)}, transparent)`;
  }
  return fail(`${label}: unknown derive rule`);
}

/** Pure: token JSON objects in, generated file texts out. */
export function generateTokens(core, roles) {
  const coreColors = entries(core.color, "core.color").map(([name, token]) => {
    const value = String(token.$value).toLowerCase();
    if (!HEX.test(value)) fail(`core.color.${name}: core colors must be #rrggbb`);
    return { name, light: value, description: String(token.$description ?? "") };
  });
  const coreNames = new Set(coreColors.map((token) => token.name));
  const roleColors = entries(roles.color, "roles.color").map(([name, token]) => {
    if (coreNames.has(name)) fail(`roles.color.${name}: duplicates a core color`);
    const value = String(token.$value).toLowerCase();
    if (!HEX.test(value) && !RGB_ALPHA.test(value)) fail(`roles.color.${name}: value must be #rrggbb or rgb(r g b / a%)`);
    const rule = token.$extensions?.maginalia?.derive;
    if (rule === undefined) fail(`roles.color.${name}: missing $extensions.maginalia.derive`);
    return { name, light: value, derive: deriveCss(rule, coreNames, `roles.color.${name}`) };
  });

  const lines = [];
  for (const token of coreColors) lines.push(`  --color-${token.name}: ${token.light};`);
  for (const token of roleColors) lines.push(`  --color-${token.name}: ${token.light};`);
  for (const [name, token] of entries(core.radius, "core.radius")) lines.push(`  --radius-${name}: ${dimension(token, `radius.${name}`)};`);
  for (const [name, token] of entries(core.space, "core.space")) lines.push(`  --space-${name}: ${dimension(token, `space.${name}`)};`);
  for (const [name, token] of entries(core.size, "core.size")) lines.push(`  --size-${name}: ${dimension(token, `size.${name}`)};`);
  for (const [name, token] of entries(core.font, "core.font")) lines.push(`  --font-${name}: ${fontFamily(token.$value, `font.${name}`)};`);
  for (const [name, token] of entries(core.typography, "core.typography")) {
    const value = token.$value;
    lines.push(`  --font-size-${name}: ${dimension({ $value: value.fontSize }, `typography.${name}`)};`);
    lines.push(`  --font-weight-${name}: ${Number(value.fontWeight)};`);
    lines.push(`  --line-height-${name}: ${Number(value.lineHeight)};`);
  }
  const derived = roleColors.filter((token) => token.derive !== null)
    .map((token) => `  --color-${token.name}: ${token.derive};`);

  const css = [
    "/* Generated by scripts/build-tokens.mjs from design/tokens/*.tokens.json. Do not edit; run `npm run tokens:build`. */",
    "/* Paper theme (default): every value below is the 0.2.2 value, so the default look is unchanged. */",
    ":root {",
    ...lines,
    "}",
    "",
    "/* Any other theme sets the core colors and this attribute; role colors then follow the core colors. */",
    ":root[data-theme-derive=\"roles\"] {",
    ...derived,
    "}",
    ""
  ].join("\n");

  const ts = [
    "// Generated by scripts/build-tokens.mjs from design/tokens/*.tokens.json. Do not edit; run `npm run tokens:build`.",
    "",
    "export interface CoreColorToken { readonly name: string; readonly light: string; readonly description: string }",
    "export interface RoleColorToken { readonly name: string; readonly light: string; readonly derive: string | null }",
    "",
    `export const CORE_COLOR_TOKENS: readonly CoreColorToken[] = Object.freeze(${JSON.stringify(coreColors, null, 2)});`,
    "",
    `export const ROLE_COLOR_TOKENS: readonly RoleColorToken[] = Object.freeze(${JSON.stringify(roleColors, null, 2)});`,
    ""
  ].join("\n");

  return { css, ts };
}

export async function readTokenSources(root = appRoot) {
  const read = async (relative) => JSON.parse(await readFile(path.join(root, relative), "utf8"));
  return { core: await read(TOKEN_SOURCES.core), roles: await read(TOKEN_SOURCES.roles) };
}

async function main() {
  const check = process.argv.includes("--check");
  const { core, roles } = await readTokenSources();
  const generated = generateTokens(core, roles);
  const stale = [];
  for (const [key, relative] of Object.entries(TOKEN_OUTPUTS)) {
    const target = path.join(appRoot, relative);
    const current = await readFile(target, "utf8").catch(() => null);
    if (current === generated[key]) continue;
    if (check) stale.push(relative);
    else await writeFile(target, generated[key], "utf8");
  }
  if (check && stale.length > 0) {
    console.error(`tokens: stale generated files (run npm run tokens:build): ${stale.join(", ")}`);
    process.exit(1);
  }
  if (!check) console.log("tokens: generated", Object.values(TOKEN_OUTPUTS).join(", "));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
