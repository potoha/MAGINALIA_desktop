import { describe, expect, it } from "vitest";
import { canGo, follow, type Place, type Seen } from "./steps";

const seen = (active: string | null, viewMode: Seen["viewMode"] = "edit", project = "p"): Seen => ({
  viewMode,
  project,
  documents: ["a", "b"].map((id) => ({ id, title: id, dirty: false, active: id === active }))
});
const at = (step: Place["step"], page: Place["page"] = null): Place => ({ step, page });

describe("the steps", () => {
  it("only choosing works before a document is open", () => {
    expect(canGo("choose", seen(null))).toBe(true);
    for (const step of ["write", "check", "submit"] as const) {
      expect(canGo(step, seen(null))).toBe(false);
      expect(canGo(step, seen("a"))).toBe(true);
    }
  });

  it("starts at writing when a document is open already, else at choosing", () => {
    expect(follow(at("choose"), null, seen("a"))).toEqual(at("write"));
    expect(follow(at("choose"), null, seen(null))).toEqual(at("choose"));
  });

  it("goes to the document when another one opens, and to choosing when the last one closes", () => {
    expect(follow(at("choose"), seen("a"), seen("b"))).toEqual(at("write"));
    expect(follow(at("submit", "functions"), seen("a"), seen("b"))).toEqual(at("write"));
    expect(follow(at("submit"), seen("a"), seen(null))).toEqual(at("choose"));
  });

  it("shows the documents of a Project that was just opened, although core has opened one", () => {
    expect(follow(at("choose"), seen(null, "edit", "p"), seen("a", "edit", "q"))).toEqual(at("choose"));
    expect(follow(at("write"), seen("a", "edit", "p"), seen("b", "edit", "q"))).toEqual(at("choose"));
  });

  it("follows a change of view made by a command or a shortcut", () => {
    expect(follow(at("write"), seen("a"), seen("a", "print"))).toEqual(at("check"));
    expect(follow(at("check"), seen("a", "preview"), seen("a", "source"))).toEqual(at("write"));
    // Leaving the finished look for another step switches the view too: the step stays.
    expect(follow(at("submit"), seen("a", "print"), seen("a"))).toEqual(at("submit"));
  });

  it("stays where it is when nothing it shows changed", () => {
    const place = at("choose", "settings");
    expect(follow(place, seen("a"), seen("a"))).toBe(place);
  });
});
