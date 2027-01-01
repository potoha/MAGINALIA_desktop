import { describe, expect, it } from "vitest";
import { BUILTIN_THEMES, PAPER_THEME_ID, paperTheme } from "./builtin-themes";
import { checkContrast, contrastRatio } from "./contrast";
import { sanitizeThemeCss } from "./theme-css";
import {
  CORE_COLOR_NAMES,
  MAX_USER_THEMES,
  normalizeThemeName,
  parsePortableTheme,
  parseThemesFile,
  portableThemeFileName,
  serializePortableTheme,
  serializeThemesFile,
  validateThemesFile,
  type ThemeDefinition
} from "./theme-schema";

const userTheme = (id: string, name = "自作"): ThemeDefinition => ({ ...paperTheme(), id, name, css: ".x { color: red; }" });

// THM-04, THM-06, THM-07, THM-08.
describe("themes file (THM-08)", () => {
  it("round-trips through serialize / parse", () => {
    const file = { version: 1 as const, activeThemeId: "user.a1", themes: [userTheme("user.a1"), userTheme("user.b2", "二つ目")] };
    const parsed = parseThemesFile(serializeThemesFile(file));
    expect(parsed).toMatchObject({ kind: "ok", dropped: 0, value: { activeThemeId: "user.a1" } });
    if (parsed.kind === "ok") expect(parsed.value.themes.map((theme) => theme.name)).toEqual(["自作", "二つ目"]);
  });

  it("drops invalid, duplicate and built-in-id entries and counts them; keeps the rest", () => {
    const good = userTheme("user.ok");
    const text = JSON.stringify({ version: 1, activeThemeId: "builtin.night", themes: [
      good, { ...good }, { ...good, id: "builtin.paper" }, { ...good, id: "user.bad", colors: { canvas: "red" } }, { ...good, id: "user.noname", name: "  " }, 5
    ] });
    const parsed = parseThemesFile(text);
    expect(parsed).toMatchObject({ kind: "ok", dropped: 5 });
    if (parsed.kind === "ok") {
      expect(parsed.value.themes.map((theme) => theme.id)).toEqual(["user.ok"]);
      expect(parsed.value.activeThemeId).toBe("builtin.night");
    }
  });

  it("keeps an extra (future) color name out but still loads the theme", () => {
    const parsed = parseThemesFile(JSON.stringify({ version: 1, activeThemeId: "x", themes: [{ ...userTheme("user.f"), colors: { ...paperTheme().colors, future: "#123456" } }] }));
    expect(parsed).toMatchObject({ kind: "ok", dropped: 1, value: { activeThemeId: PAPER_THEME_ID } });
  });

  it("reports corrupt and newer files", () => {
    expect(parseThemesFile("{")).toMatchObject({ kind: "corrupt" });
    expect(parseThemesFile("[]")).toMatchObject({ kind: "corrupt" });
    expect(parseThemesFile(JSON.stringify({ version: 1, themes: {} }))).toMatchObject({ kind: "corrupt" });
    expect(parseThemesFile(JSON.stringify({ version: 2, themes: [] }))).toEqual({ kind: "unsupported-version", version: 2 });
    expect(parseThemesFile("﻿" + JSON.stringify({ version: 1, activeThemeId: PAPER_THEME_ID, themes: [] }))).toMatchObject({ kind: "ok" });
  });

  it("caps the number of user themes", () => {
    const themes = Array.from({ length: MAX_USER_THEMES + 3 }, (_, index) => userTheme(`user.t${index}`));
    const parsed = parseThemesFile(JSON.stringify({ version: 1, activeThemeId: PAPER_THEME_ID, themes }));
    expect(parsed).toMatchObject({ kind: "ok", dropped: 3 });
  });

  it("validateThemesFile accepts only a fully valid value (IPC input)", () => {
    expect(validateThemesFile({ version: 1, activeThemeId: PAPER_THEME_ID, themes: [userTheme("user.v")] })).not.toBeNull();
    expect(validateThemesFile({ version: 1, activeThemeId: PAPER_THEME_ID, themes: [userTheme("bad id")] })).toBeNull();
    expect(validateThemesFile("nope")).toBeNull();
  });

  it("theme names are trimmed and bounded", () => {
    expect(normalizeThemeName("  夜  の 紙 ")).toEqual({ name: "夜 の 紙" });
    expect(normalizeThemeName("")).toHaveProperty("error");
    expect(normalizeThemeName("あ".repeat(41))).toHaveProperty("error");
    expect(normalizeThemeName("a\u0007b")).toHaveProperty("error");
  });
});

describe("portable theme file (THM-09)", () => {
  it("round-trips and has no id or path", () => {
    const text = serializePortableTheme(BUILTIN_THEMES[2]!);
    expect(text).not.toContain("builtin.");
    const parsed = parsePortableTheme(text);
    expect(parsed).toMatchObject({ kind: "ok", value: { name: "夜", scheme: "dark" } });
  });

  it("refuses other files and newer versions", () => {
    expect(parsePortableTheme("{}")).toMatchObject({ kind: "corrupt" });
    expect(parsePortableTheme("not json")).toMatchObject({ kind: "corrupt" });
    expect(parsePortableTheme(JSON.stringify({ format: "maginalia-theme", version: 9, theme: {} }))).toEqual({ kind: "unsupported-version", version: 9 });
    expect(parsePortableTheme(JSON.stringify({ format: "maginalia-theme", version: 1, theme: { name: "x", scheme: "light", colors: {} } }))).toMatchObject({ kind: "corrupt" });
  });

  it("builds a safe file name", () => {
    expect(portableThemeFileName("夜/昼:テーマ?")).toBe("夜_昼_テーマ_.maginalia-theme.json");
    expect(portableThemeFileName("...")).toBe("theme.maginalia-theme.json");
  });
});

describe("bundled presets (THM-04, THM-07)", () => {
  it("have unique ids and every core color", () => {
    expect(new Set(BUILTIN_THEMES.map((theme) => theme.id)).size).toBe(BUILTIN_THEMES.length);
    for (const theme of BUILTIN_THEMES) for (const name of CORE_COLOR_NAMES) expect(theme.colors[name], `${theme.id} ${name}`).toMatch(/^#[0-9a-f]{6}$/u);
  });

  it("pass every contrast pair of the editor report", () => {
    for (const theme of BUILTIN_THEMES) {
      for (const result of checkContrast(theme.colors)) expect(result.pass, `${theme.name}: ${result.label} ${result.ratio.toFixed(2)}`).toBe(true);
    }
  });

  it("contrast ratio matches WCAG reference values", () => {
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrastRatio("#24313d", "#fffdf8")).toBeCloseTo(13.06, 1);
  });
});

describe("theme CSS sanitizer (THM-06)", () => {
  it("removes @import, non-data url() and escapes; keeps ordinary CSS and data URLs", () => {
    const result = sanitizeThemeCss(`@import url("https://x/y.css");\n.a { background: url(https://x/a.png); }\n.b { background: url('data:image/png;base64,AAA'); color: var(--color-link); }\n.c { background: u\\72l(https://x) }`);
    expect(result.css).not.toMatch(/@import|url\(\s*["']?https/u);
    expect(result.css).toContain("url('data:image/png;base64,AAA')");
    expect(result.css).toContain("color: var(--color-link)");
    expect(result.removedImports).toBe(1);
    expect(result.removedUrls).toBeGreaterThanOrEqual(2);
  });

  it("removes image-set with a remote entry but keeps an all-data one", () => {
    expect(sanitizeThemeCss(`.a{background:image-set("data:a" 1x, "https://x" 2x)}`).css).not.toContain("https");
    expect(sanitizeThemeCss(`.a{background:image-set("data:a" 1x, "data:b" 2x)}`).css).toContain("image-set");
  });

  it("truncates very long CSS", () => {
    expect(sanitizeThemeCss("a".repeat(70_000))).toMatchObject({ truncated: true });
  });
});
