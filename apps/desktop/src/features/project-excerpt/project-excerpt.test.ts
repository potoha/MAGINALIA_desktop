import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { CommandRegistry } from "../../renderer/command-registry";
import { WritingController } from "../../renderer/controller";
import { FakeDialogDocument } from "../../renderer/fake-dialog-dom";
import { PROJECT_EXCERPT_COMMANDS } from "./manifest";
import { registerProjectExcerpt } from "./renderer/register";
import { bodyStart, checkExcerpt, planStaticExcerpt } from "./shared/excerpt";

const SOURCE = "---\ntitle: 資料\n---\n\n# 資料\n\n写したい𠮷段落。\r\n二行目。\n\n<!-- maginalia:synced-block v1 {\"target\":\"x.md\"} -->\n";

describe("static excerpt (0.2.10, #71 B; PEX-03)", () => {
  it("copies exactly the range, trimming surrounding blank lines and CR", () => {
    const start = SOURCE.indexOf("写したい");
    const end = SOURCE.indexOf("二行目。") + "二行目。".length;
    expect(checkExcerpt(SOURCE, { start: start - 2, end: end + 1 })).toEqual({ kind: "ok", text: "写したい𠮷段落。\n二行目。" });
    expect(checkExcerpt(SOURCE, { start: end, end: start })).toEqual({ kind: "ok", text: "写したい𠮷段落。\n二行目。" });
  });

  it("refuses blank ranges, the front matter and Synced Block markers", () => {
    expect(checkExcerpt(SOURCE, { start: 0, end: 5 })).toMatchObject({ kind: "invalid" });
    expect(bodyStart(SOURCE)).toBe(SOURCE.indexOf("\n# 資料"));
    const blank = SOURCE.indexOf("\n\n# 資料");
    expect(checkExcerpt(SOURCE, { start: blank, end: blank + 2 })).toMatchObject({ kind: "invalid" });
    expect(checkExcerpt(SOURCE, { start: SOURCE.indexOf("二行目"), end: SOURCE.length })).toMatchObject({ kind: "invalid", message: expect.stringContaining("同期ブロック") });
  });

  it("inserts the copy as its own block and places the caret after it", () => {
    const target = "前の段落。\n\n後の段落。\n";
    const at = target.indexOf("\n\n");
    const plan = planStaticExcerpt(target, { start: at, end: at }, "写した文。");
    const next = target.slice(0, plan.range.start) + plan.replacement + target.slice(plan.range.end);
    expect(next).toBe("前の段落。\n\n写した文。\n\n後の段落。\n");
    expect(next.slice(0, plan.selection.start).endsWith("写した文。")).toBe(true);
    const end = planStaticExcerpt("末尾", { start: 2, end: 2 }, "写し");
    expect(`末尾${end.replacement}`).toBe("末尾\n\n写し\n");
    const empty = planStaticExcerpt("", { start: 0, end: 0 }, "写し");
    expect(empty.replacement).toBe("写し\n");
    // A selection is replaced, and the copy still stands on its own.
    const replaced = planStaticExcerpt("前。置き換える。後。", { start: 2, end: 8 }, "写し");
    expect(replaced.replacement).toBe("\n\n写し\n\n");
    expect(replaced.range).toEqual({ start: 2, end: 8 });
  });
});

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? files(full) : [full];
  }).filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts"));
}

const TARGET = "# 本稿\n\n書き出しの段落。\n\n結びの段落。\n";
const AT = TARGET.indexOf("\n\n結び");

async function excerpt(options: { sources?: readonly { target: string; label: string }[]; read?: string | null } = {}) {
  const doc = new FakeDialogDocument();
  const registry = new CommandRegistry();
  let listener: (text: string) => void = () => undefined;
  const surface = {
    text: "",
    applied: 0,
    replaceDocument(text: string) { this.text = text; },
    getText() { return this.text; },
    getSelection: () => ({ start: AT, end: AT }),
    applyEdit(range: { start: number; end: number }, text: string) { this.applied += 1; this.edit(this.text.slice(0, range.start) + text + this.text.slice(range.end)); },
    edit(text: string) { this.text = text; listener(text); },
    onTextChange(next: (text: string) => void) { listener = next; return () => undefined; },
    focus: vi.fn()
  };
  const controller = new WritingController({
    api: {
      openMarkdown: async () => ({ kind: "opened", sessionId: "s1", displayName: "本稿.md", text: TARGET }),
      saveMarkdown: async () => { throw new Error("must not save"); }
    },
    surface,
    view: { setDocumentName: () => undefined, setStatus: () => undefined, setSaveEnabled: () => undefined },
    confirmReplace: () => true
  });
  await controller.open();
  const read = vi.fn(async (_target: string) => options.read === null
    ? { kind: "error" as const, message: "文書を読めませんでした。" }
    : { kind: "ok" as const, text: options.read ?? SOURCE });
  const sources = options.sources ?? [{ target: "資料.md", label: "資料.md" }];
  registerProjectExcerpt({ document: doc as never, commandRegistry: registry, writing: controller, project: () => ({ sources: () => sources, read }) });
  const context = { "editor.hasDocument": true, "project.active": true } as never;
  const run = async (): Promise<void> => {
    const executed = await registry.execute("maginalia.project.insertExcerpt", context);
    if (executed.kind === "failed") throw executed.error;
  };
  const load = async (): Promise<void> => {
    const pick = doc.byId("project-excerpt-source-picker");
    pick.value = "資料.md";
    pick.fire("change");
    await vi.waitFor(() => { expect(doc.byClass("project-excerpt-error")!.textContent).not.toBe("読み込み中…"); });
  };
  const select = (needle: string): void => {
    const area = doc.byId("project-excerpt-text");
    area.setSelectionRange(area.value.indexOf(needle), area.value.indexOf(needle) + needle.length);
    area.fire("select");
  };
  const enter = (): void => doc.dialog()!.fire("keydown", { key: "Enter", ctrlKey: true });
  return { doc, registry, context, surface, controller, read, run, load, select, enter };
}

describe("command, dialog and insertion", () => {
  it("PEX-01 is in the palette only while a Project document is edited", async () => {
    const h = await excerpt();
    for (const query of ["一部", "抜粋", "文書", "写す"]) {
      expect(h.registry.search(query, h.context).map(({ descriptor }) => descriptor.id), query).toContain("maginalia.project.insertExcerpt");
    }
    expect(h.registry.search("抜粋", { "editor.hasDocument": true } as never)).toHaveLength(0);
    expect(h.registry.search("抜粋", { "project.active": true } as never)).toHaveLength(0);
  });

  it("PEX-02 lists the given documents, shows the source read-only with a preview, and offers only Static", async () => {
    const h = await excerpt();
    const done = h.run();
    expect(h.doc.byId("project-excerpt-source-picker").children.map((option) => option.textContent)).toEqual(["（選んでください）", "資料.md"]);
    await h.load();
    expect(h.read).toHaveBeenCalledWith("資料.md");
    expect(h.doc.byId("project-excerpt-text")).toMatchObject({ readOnly: true, value: SOURCE });
    h.select("写したい𠮷段落。");
    expect(h.doc.byClass("project-excerpt-preview")!.textContent).toBe("写したい𠮷段落。");
    const radios = h.doc.body.all().filter((element) => element.type === "radio");
    expect(radios.map((radio) => [radio.value, radio.checked, radio.disabled])).toEqual([["static", true, false], ["synced", false, true]]);
    expect(h.doc.body.all().some((element) => element.textContent.includes("部分同期：まだ使えません"))).toBe(true);
    h.doc.dialog()!.fire("cancel");
    await done;
    expect(h.doc.dialog()).toBeUndefined();
    expect(h.surface.applied).toBe(0);
    expect(h.surface.focus).toHaveBeenCalled();
  });

  it("PEX-03 inserts at the cursor held before the dialog, as one edit, with Ctrl+Enter", async () => {
    const h = await excerpt();
    const done = h.run();
    await h.load();
    h.select("写したい𠮷段落。");
    h.enter();
    await done;
    expect(h.surface.text).toBe("# 本稿\n\n書き出しの段落。\n\n写したい𠮷段落。\n\n結びの段落。\n");
    expect(h.surface.applied).toBe(1);
  });

  it("PEX-03 inserts nothing when the manuscript or the document changed while the dialog was open", async () => {
    for (const change of [
      (h: Awaited<ReturnType<typeof excerpt>>) => h.surface.edit(`${TARGET}追記。\n`),
      (h: Awaited<ReturnType<typeof excerpt>>) => h.controller.applyOpenedDocument({ kind: "opened", sessionId: "s2", displayName: "別.md", text: TARGET })
    ]) {
      const h = await excerpt();
      const done = h.run();
      await h.load();
      h.select("写したい𠮷段落。");
      await change(h);
      h.enter();
      await expect(done).rejects.toThrow("原稿が変わったため");
      expect(h.surface.applied).toBe(0);
    }
  });

  it("PEX-03 refuses a range with a Synced Block marker, and the dialog stays open", async () => {
    const h = await excerpt();
    const done = h.run();
    await h.load();
    h.select("二行目。\n\n<!-- maginalia:synced-block");
    expect(h.doc.byClass("project-excerpt-submit")!.disabled).toBe(true);
    h.enter();
    expect(h.doc.byClass("project-excerpt-error")!.textContent).toContain("同期ブロック");
    expect(h.doc.dialog()!.open).toBe(true);
    h.doc.byText("キャンセル").click();
    await done;
    expect(h.surface.applied).toBe(0);
  });
});

describe("module boundary (PEX-04)", () => {
  it("no Electron/Node; shared has no DOM; one registration", () => {
    for (const file of files(__dirname)) {
      const text = readFileSync(file, "utf8");
      expect(text, file).not.toMatch(/from "electron"|from "node:/u);
      if (file.includes(`${path.sep}shared${path.sep}`)) expect(text, file).not.toMatch(/\bdocument\.|\bwindow\./u);
    }
    expect(readFileSync(path.resolve(__dirname, "../../renderer/main.ts"), "utf8").match(/registerProjectExcerpt\(/gu)).toHaveLength(1);
    expect(PROJECT_EXCERPT_COMMANDS[0]).toMatchObject({ id: "maginalia.project.insertExcerpt", when: "editor.hasDocument && project.active" });
  });
});
