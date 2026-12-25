import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { ICON_NAMES, iconElement, iconForCommand, iconForGroup, iconForView } from "./icons";

const HERE = path.dirname(fileURLToPath(import.meta.url));

describe("the icon list", () => {
  it("loads exactly the pictures it names", () => {
    const loaded = [...readFileSync(path.join(HERE, "icon-elements.ts"), "utf8").matchAll(/sp-icon-([a-z0-9-]+)\.js/gu)].map((match) => match[1]!).sort();
    expect(loaded).toEqual([...ICON_NAMES]);
  });

  it("names no picture that Spectrum 2 lacks, which would be drawn as a plain ring", () => {
    const elements = path.join(HERE, "../../../node_modules/@spectrum-web-components/icons-workflow/src/elements");
    const source = (name: string) => readFileSync(path.join(elements, `Icon${name.replace(/(?:^|-)([a-z0-9])/gu, (_, letter: string) => letter.toUpperCase())}.js`), "utf8");
    expect(ICON_NAMES.filter((name) => !source(name).includes("icons-s2/"))).toEqual([]);
  });

  it("gives nothing for what it does not list, so that is shown in words only", () => {
    expect(iconForCommand("maginalia.document.save")).toBe("save-floppy");
    expect(iconForCommand("someone.mod.count")).toBeUndefined();
    expect(iconForGroup("数える")).toBeUndefined();
    expect(iconForView("mod-view")).toBeUndefined();
  });

  it("is decoration: hidden from screen readers", () => {
    const attributes = new Map<string, string>();
    const doc = { createElement: (tag: string) => ({ tag, classList: { add: () => undefined }, setAttribute: (name: string, value: string) => attributes.set(name, value) }) };
    expect(iconElement(doc as unknown as Document, "close")).toMatchObject({ tag: "sp-icon-close" });
    expect(attributes.get("aria-hidden")).toBe("true");
  });
});
