import { describe, expect, it } from "vitest";
import { createTitleBarStrip } from "./title-bar-strip";

function fakeDocument() {
  const classes = new Set<string>();
  const strips: unknown[] = [];
  const doc = {
    documentElement: { classList: { toggle: (name: string, on: boolean) => { if (on) classes.add(name); else classes.delete(name); } } },
    body: { prepend: (node: unknown) => { strips.push(node); } },
    createElement: () => {
      const node = { className: "", textContent: "", remove: () => { strips.splice(strips.indexOf(node), 1); } };
      return node;
    }
  };
  return { doc: doc as unknown as Document, classes, strips };
}

describe("title bar strip", () => {
  it("stands in while a hidden title bar has no natural under it", () => {
    const { doc, classes, strips } = fakeDocument();
    const show = createTitleBarStrip(doc, { visible: true });
    show(false);
    show(false);
    expect(strips).toHaveLength(1);
    expect(classes.has("has-title-strip")).toBe(true);
    show(true);
    expect(strips).toHaveLength(0);
    expect(classes.has("has-title-strip")).toBe(false);
  });

  it("adds nothing to an ordinary frame", () => {
    for (const overlay of [undefined, { visible: false }]) {
      const { doc, strips } = fakeDocument();
      createTitleBarStrip(doc, overlay)(false);
      expect(strips).toHaveLength(0);
    }
  });
});
