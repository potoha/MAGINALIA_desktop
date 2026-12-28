import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { SCALE_ATTRIBUTE, colorForScheme, parseScale, readScale } from "./scale";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const read = (...parts: string[]): string => readFileSync(path.resolve(HERE, ...parts), "utf8");
const stripComments = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//gu, "");

const BRIDGE = read("styles/bridge-spectrum.css");
const TOKENS = read("styles/tokens.css");
const SPECTRUM_TS = read("spectrum.ts");
const INDEX_TS = read("index.ts");
// The keyword is built from parts so boundary.test.ts's import scanner does not read these patterns as imports.
const KW = ["im", "port"].join("");
const FROM = ["fr", "om"].join("");

describe("exo/natural scale and color (read from core)", () => {
  it("scale is medium unless <html data-exo-scale> is exactly large", () => {
    expect(parseScale("large")).toBe("large");
    expect(parseScale("medium")).toBe("medium");
    for (const other of [null, undefined, "", "Large", "huge", "40px"]) expect(parseScale(other)).toBe("medium");
  });

  it("reads the attribute from the document element", () => {
    const doc = (value: string | null) => ({ documentElement: { getAttribute: (name: string) => (name === SCALE_ATTRIBUTE ? value : "wrong") } }) as unknown as Document;
    expect(SCALE_ATTRIBUTE).toBe("data-exo-scale");
    expect(readScale(doc("large"))).toBe("large");
    expect(readScale(doc(null))).toBe("medium");
  });

  it("sp-theme color is dark only for the dark scheme", () => {
    expect(colorForScheme("dark")).toBe("dark");
    expect(colorForScheme("light")).toBe("light");
    expect(colorForScheme(undefined)).toBe("light");
  });
});

describe("exo/natural Spectrum bridge (bridge-spectrum.css)", () => {
  const css = stripComments(BRIDGE);

  it("sits on the sp-theme natural creates, not :root", () => {
    const selectors = [...css.matchAll(/([^{}]+)\{/gu)].map((m) => m[1]!.trim());
    expect(selectors.length).toBeGreaterThan(0);
    for (const selector of selectors) expect(selector).toMatch(/^\.exo-natural-sp-theme\b/u);
    expect(css).not.toMatch(/:root/u);
    expect(SPECTRUM_TS).toContain('className = "exo-natural-sp-theme"');
    expect(INDEX_TS).toContain("exo-natural-sp-theme");
  });

  it("points both font stacks at --exo-font-ui (Adobe Clean is neither bundled nor licensed)", () => {
    expect(css).toMatch(/--spectrum-sans-font-family-stack:\s*var\(--exo-font-ui\)\s*;/u);
    expect(css).toMatch(/--spectrum-cjk-font-family-stack:\s*var\(--exo-font-ui\)\s*;/u);
  });

  it("takes every color from --exo-* / --color-* (no raw hex, rgb or hsl)", () => {
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/u);
    expect(css).not.toMatch(/\brgba?\(|\bhsla?\(/u);
    const values = [...css.matchAll(/--(?:spectrum|mod)-[a-z0-9-]+:\s*([^;]+);/gu)].map((m) => m[1]!);
    expect(values.length).toBeGreaterThan(0);
    for (const value of values) expect(value).toMatch(/var\(--(exo|color)-|color-mix\(/u);
  });

  it("declares only --spectrum-* and --mod-* custom properties", () => {
    const names = [...css.matchAll(/^\s*(--[a-z0-9-]+)\s*:/gmu)].map((m) => m[1]!);
    expect(names.length).toBeGreaterThan(0);
    for (const name of names) expect(name).toMatch(/^--(spectrum|mod)-/u);
  });

  it("is not read by the export path (no --spectrum-/--mod- in export-renderer.ts)", () => {
    try {
      expect(read("../../../apps/desktop/src/renderer/export-renderer.ts")).not.toMatch(/--(spectrum|mod)-/u);
    } catch (error: unknown) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  });
});

describe("exo/natural size setting (tokens.css)", () => {
  it("raises the targets to 40px and grows the heights when core writes data-exo-scale=large", () => {
    const css = stripComments(TOKENS);
    const block = css.match(/\[data-exo-scale="large"\]\s*\.exo-natural,\s*\[data-exo-scale="large"\]\s*\.exo-natural-theme\s*\{([^}]*)\}/u);
    expect(block).not.toBeNull();
    const body = block![1]!;
    expect(body).toMatch(/--exo-target-min:\s*40px/u);
    for (const name of ["--exo-topbar-height", "--exo-panel-header-height", "--exo-tab-height", "--exo-statusbar-height"]) {
      const large = Number.parseInt(body.match(new RegExp(`${name}:\\s*(\\d+)px`, "u"))?.[1] ?? "0", 10);
      const medium = Number.parseInt(css.match(new RegExp(`${name}:\\s*(\\d+)px`, "u"))?.[1] ?? "0", 10);
      expect(large).toBeGreaterThan(medium);
    }
  });
});

describe("exo/natural Spectrum imports (spectrum.ts)", () => {
  const imports = [...SPECTRUM_TS.matchAll(new RegExp(`^${KW} "(@spectrum-web-components/[^"]+)";$`, "gmu"))].map((m) => m[1]!);

  it("loads only the Spectrum 2 light / dark themes and the medium / large sizes", () => {
    const themeImports = imports.filter((spec) => spec.startsWith("@spectrum-web-components/theme/"));
    expect([...themeImports].sort()).toEqual(
      [
        "@spectrum-web-components/theme/sp-theme.js",
        "@spectrum-web-components/theme/spectrum-two/scale-large.js",
        "@spectrum-web-components/theme/spectrum-two/scale-medium.js",
        "@spectrum-web-components/theme/spectrum-two/theme-dark.js",
        "@spectrum-web-components/theme/spectrum-two/theme-light.js"
      ].sort()
    );
  });

  it("lists every imported part in SPECTRUM_ELEMENTS (what registerSpectrum() checks)", () => {
    const parts = imports.map((spec) => spec.split("/").pop()!.replace(/\.js$/u, "")).filter((name) => name.startsWith("sp-"));
    const listed = [...SPECTRUM_TS.matchAll(/^\s*"(sp-[a-z-]+)",?$/gmu)].map((m) => m[1]!);
    expect([...listed].sort()).toEqual([...parts].sort());
  });

  it("is loaded lazily by index.ts, so a classic start does not pay for Spectrum", () => {
    expect(INDEX_TS).toMatch(new RegExp(`await ${KW}\\("\\./spectrum"\\)`, "u"));
    expect(INDEX_TS).not.toMatch(new RegExp(`^${KW} (?!type )[^;]*${FROM} "\\./spectrum";`, "mu"));
  });

  it("does not import other Spectrum systems (only spectrum-two)", () => {
    for (const spec of imports) expect(spec).not.toMatch(/\/express\//u);
  });
});
