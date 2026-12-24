import { describe, expect, it } from "vitest";
import { orderContextBar } from "./context-bar";

const entries = (...ids: string[]) => ids.map((command) => ({ command }));
const ids = (list: readonly { command: string }[]) => list.map((entry) => entry.command);

describe("the order of the context bar", () => {
  const bar = entries("maginalia.editor.undo", "maginalia.editor.toggleBold", "maginalia.editor.cycleHeading", "maginalia.editor.toggleBlockquote", "maginalia.authoring.toggleRetreat", "mod.x.y");
  const menu = entries("maginalia.authoring.insertHeadNote", "maginalia.authoring.insertNote", "maginalia.editor.undo");

  it("puts what is used most first, a Mod's commands behind it, and undo at the end", () => {
    expect(ids(orderContextBar(menu, bar, false))).toEqual([
      "maginalia.editor.cycleHeading", "maginalia.authoring.insertNote", "maginalia.editor.toggleBold",
      "maginalia.editor.toggleBlockquote", "maginalia.authoring.toggleRetreat", "maginalia.authoring.insertHeadNote",
      "mod.x.y", "maginalia.editor.undo"
    ]);
  });
  it("lets the thing under the caret bring its own actions first, and lists nothing twice", () => {
    const list = ids(orderContextBar(entries("maginalia.link.open", "maginalia.editor.undo"), bar, true));
    expect(list[0]).toBe("maginalia.link.open");
    expect(new Set(list).size).toBe(list.length);
  });
});
