import { describe, expect, it } from "vitest";
import { readMainSmokeModes, smokePageQuery } from "./smoke-modes";

const modes = (...args: string[]) => readMainSmokeModes(["electron", "main.js", ...args]);

describe("smoke modes of a start", () => {
  it("asks for nothing on a normal start", () => {
    const normal = modes("C:\\原稿\\序論.md");
    expect(normal).toMatchObject({ smokeMode: false, showsWindow: false });
    expect(smokePageQuery(normal)).toBeUndefined();
  });

  it.each([
    [["--smoke"], false, undefined],
    [["--brand-progress-smoke"], false, undefined],
    [["--first-run-smoke"], true, undefined],
    [["--first-run-restore-smoke"], false, undefined],
    [["--smoke-settings", "--smoke-writing", "a.md"], true, "writing"],
    [["--smoke-writing", "a.md"], true, "writing"],
    [["--smoke-editor", "a.md"], true, "writing"],
    [["--smoke-workspace", "root"], true, "workspace"],
    [["--smoke-project", "root"], true, "project"],
    [["--smoke-project-restore", "root"], true, "project-restore"],
    [["--smoke-quotation", "a", "b"], true, "quotation"],
    [["--smoke-repository", "root"], true, "repository"],
    [["--smoke-shelf", "root"], true, "shelf"],
    [["--smoke-d5", "root"], true, "d5"],
    [["--smoke-d5-restore", "root"], true, "d5-restore"],
    [["--smoke-export", "root"], true, "export"],
    [["--smoke-h5"], true, "h5"],
    [["--smoke-h", "root"], false, "h"],
    [["--smoke-h-restore", "root"], false, "h-restore"],
    [["--smoke-h-acceptance", "a", "b"], false, "h-acceptance"],
    [["--smoke-h-acceptance-restore", "a", "b"], false, "h-acceptance-restore"],
    [["--smoke-g", "root"], true, "g"],
    [["--smoke-g-restore", "root"], true, "g-restore"],
    [["--smoke-workdesk-persistence", "root"], true, undefined],
  ] as const)("%j", (args, showsWindow, smoke) => {
    const requested = modes(...args);
    expect(requested).toMatchObject({ smokeMode: true, showsWindow });
    expect(smokePageQuery(requested)?.smoke).toBe(smoke);
  });
});
