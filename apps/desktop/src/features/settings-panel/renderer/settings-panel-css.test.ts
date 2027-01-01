import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * U8: keeps settings-panel.css and the DOM builders in step. Every class the stylesheet targets must
 * be created by a non-test source file under this module, and the hooks the task names must exist.
 * Real rendering is NOT VERIFIED here (text-level check only).
 */
const rendererRoot = __dirname;
const css = readFileSync(path.join(rendererRoot, "settings-panel.css"), "utf8");

function sources(directory: string): string[] {
  return readdirSync(directory).flatMap((name) => {
    const full = path.join(directory, name);
    if (statSync(full).isDirectory()) return sources(full);
    return full.endsWith(".ts") && !full.endsWith(".test.ts") ? [full] : [];
  });
}

const domSource = sources(rendererRoot).map((file) => readFileSync(file, "utf8")).join("\n");
const PREFIX = /^(?:settings-panel|settings-confirm|keybind-review|shortcuts|cheatsheet)(?:-|$)/u;

function stylesheetClasses(): string[] {
  const withoutComments = css.replace(/\/\*[\s\S]*?\*\//gu, "");
  return [...new Set([...withoutComments.matchAll(/\.([a-z][a-z0-9-]*)/gu)].map((match) => match[1] as string))].filter((name) => PREFIX.test(name));
}

// SET-11.
describe("settings-panel.css", () => {
  it("only targets classes that a DOM builder creates", () => {
    const missing = stylesheetClasses().filter((name) => !new RegExp(`["'\`\s]${name}["'\`\s]`, "u").test(domSource));
    expect(missing).toEqual([]);
  });

  it("styles the classes the DOM builders create for the panel, dialogs and toolbar", () => {
    const required = [
      "settings-panel", "settings-panel-switch", "settings-panel-reset", "settings-confirm-dialog", "settings-confirm-accept",
      "keybind-review-dialog", "keybind-review-apply", "shortcuts-toolbar", "shortcuts-toolbar-button",
      "settings-panel-tools", "settings-panel-actions", "settings-panel-action", "settings-panel-actions-reason",
      "settings-panel-notices", "settings-panel-notice", "settings-panel-notices-clear"
    ];
    const classes = stylesheetClasses();
    for (const name of required) expect(classes).toContain(name);
    expect(css).toContain('[data-destructive="true"]');
    expect(css).toContain('[aria-disabled="true"]');
    expect(css).toContain('[aria-checked="true"]');
  });

  it("uses a 3px focus outline and no external resources", () => {
    expect(css).toMatch(/:focus-visible\s*\{[^}]*outline:\s*3px solid/u);
    expect(css).not.toMatch(/url\(|@import|https?:\/\//u);
  });
});

describe("settings panel host and panel share one surface (U9)", () => {
  it("the injected host CSS paints the same surface token as the panel, not a second colour", () => {
    const host = readFileSync(path.join(rendererRoot, "host", "central-tab-host.ts"), "utf8");
    expect(host).toContain("background: var(--color-surface, #fffdf8)");
    expect(host).not.toMatch(/panel-host \{[^}]*background: #fff;/u);
    expect(css).toContain("--sp-surface: var(--color-surface);");
  });

  it("the stylesheet is imported by the module's registration, so no entry file has to load it", () => {
    expect(readFileSync(path.join(rendererRoot, "register.ts"), "utf8")).toContain('import "./settings-panel.css";');
  });
});
