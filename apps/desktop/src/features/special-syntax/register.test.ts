import { describe, expect, it, vi } from "vitest";
import { CommandRegistry } from "../../renderer/command-registry";
import { ContextMenuRegistry } from "../../renderer/context-menu-registry";
import { planSpecialSyntaxEdit, registerSpecialSyntax } from "./renderer/register";

// SYN-06: half-width leaves code, QuoteRefs and link URLs alone.
describe("planSpecialSyntaxEdit toHalfWidth", () => {
  it("converts prose only and leaves code, QuoteRefs, and link URLs untouched", () => {
    const input = '本文Ａ `ＣＯＤＥ１` <!-- maginalia:quote-ref v1 {"id":"１２３"} --> [名](https://example.test/ＡＢ)';
    const plan = planSpecialSyntaxEdit("maginalia.authoring.toHalfWidth", input, { start: 0, end: input.length });
    expect(plan).not.toBeNull();
    const result = input.slice(0, plan!.range.start) + plan!.replacement + input.slice(plan!.range.end);
    expect(result).toBe('本文A `ＣＯＤＥ１` <!-- maginalia:quote-ref v1 {"id":"１２３"} --> [名](https://example.test/ＡＢ)');
  });
});

describe("registerSpecialSyntax IME guard", () => {
  it("blocks special syntax commands while IME is composing", async () => {
    const commands = new CommandRegistry();
    const menus = new ContextMenuRegistry();
    const applyCommandEdit = vi.fn(() => ({ kind: "applied" as const, revision: 2, range: { start: 0, end: 1 } }));
    registerSpecialSyntax({
      commandRegistry: commands,
      contextMenuRegistry: menus,
      writing: {
        getDocumentState: () => ({ currentText: "ＡＢ" }),
        captureInsertionTarget: () => ({ documentId: "doc", revision: 1, range: { start: 0, end: 2 } }),
        isComposing: () => true,
        applyCommandEdit
      } as never
    });
    const context = { "editor.hasDocument": true, "editor.hasSelection": true };
    for (const id of ["maginalia.authoring.toggleBouten", "maginalia.authoring.toHalfWidth"]) {
      await expect(commands.execute(id, context), id).resolves.toMatchObject({
        kind: "failed",
        error: { message: expect.stringContaining("変換を確定") }
      });
    }
    expect(applyCommandEdit).not.toHaveBeenCalled();
  });
});
