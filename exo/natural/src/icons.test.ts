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
