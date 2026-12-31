import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { createQuoteExcerpt, serializeQuoteRef, type QuoteRef } from "@maginalia/writing-core";
import { registerQuoteInsertion, type RegisterQuoteInsertionDeps } from "./renderer/register";
import { INLINE_QUOTE_LIMIT, planToggleDisplay } from "./shared/plan";

// The commands and the dialog against a stand-in for the DOM (the Electron smokes cover the real one).
const QUOTE = "思想は時代の子であり、時代は思想の母である。";
const block = serializeQuoteRef({ quoteId: "ann:1", mode: "normal" });

class Fake {
  className = ""; textContent = ""; value = ""; id = ""; type = ""; htmlFor = ""; rows = 0;
  checked = false; readOnly = false; hidden = false; open = false;
  selectionStart = 0; selectionEnd = 0;
  dataset: Record<string, string> = {};
  attributes: Record<string, string> = {};
  children: Fake[] = [];
  parent: Fake | null = null;
  private readonly listeners = new Map<string, ((event: unknown) => void)[]>();
  constructor(readonly tag: string) {}
  setAttribute(name: string, value: string) { this.attributes[name] = value; }
  append(...children: Fake[]) { for (const child of children) { child.parent = this; this.children.push(child); } }
  replaceChildren() { this.children = []; }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter((child) => child !== this); }
  addEventListener(name: string, listener: (event: unknown) => void) { this.listeners.set(name, [...this.listeners.get(name) ?? [], listener]); }
  fire(name: string, event: object = {}) { for (const listener of this.listeners.get(name) ?? []) listener({ preventDefault: () => undefined, ...event }); }
  click() { this.fire("click"); }
  focus() {}
  setSelectionRange(start: number, end: number) { this.selectionStart = start; this.selectionEnd = end; }
  showModal() { this.open = true; }
  close() { this.open = false; }
  all(): Fake[] { return [this, ...this.children.flatMap((child) => child.all())]; }
}

function harness(options: { quote?: string; text?: string; resolveQuote?: RegisterQuoteInsertionDeps["resolveQuote"] } = {}) {
  const body = new Fake("body");
  const doc = {
    body,
    defaultView: null,
    createElement: (tag: string) => new Fake(tag),
    querySelector: (selector: string) => body.all().find((element) => element.className === selector.slice(1)) ?? null
  };
  const commands = new Map<string, (args?: unknown) => Promise<void> | void>();
  const state = { currentText: options.text ?? block };
  const quotation = { annotationId: "ann:1", quote: options.quote ?? QUOTE, title: "本", authors: ["山田太郎"], page: 42 };
  const insert = vi.fn(async () => undefined);
  const applyCommandEdit = vi.fn((target: { replacement: string }) => ({ kind: "applied" as const, target }));
  const focus = vi.fn();
  registerQuoteInsertion({
    document: doc as never,
    commandRegistry: { register: (command: { id: string }, handler: never) => { commands.set(command.id, handler); return () => undefined; } } as never,
    contextMenuRegistry: { register: () => () => undefined } as never,
    shelf: () => ({ selected: () => quotation, insert }),
    writing: {
      getDocumentState: () => ({ currentText: state.currentText }),
      captureInsertionTarget: () => ({ documentId: "d", revision: 1, range: { start: state.currentText.indexOf("<!--"), end: state.currentText.indexOf("<!--") } }),
      applyCommandEdit: applyCommandEdit as never,
      focus
    },
    resolveQuote: options.resolveQuote ?? (async () => quotation)
  });
  const find = (name: string) => body.all().find((element) => element.className.split(" ").includes(name))!;
  const open = () => body.all().find((element) => element.tag === "dialog");
  const select = (start: number, end: number) => { find("quote-part-source").setSelectionRange(start, end); find("quote-part-add").click(); };
  const run = async (id: string) => commands.get(`maginalia.quote.${id}`)!();
  return { body, find, open, select, run, insert, applyCommandEdit, focus, state };
}

describe("the partial insertion dialog (QIN-05)", () => {
  it("shows the quotation read-only, adds and removes ranges, and inserts with Ctrl+Enter", async () => {
    const h = harness();
    const done = h.run("insertSelectedPart");
    expect(h.open()!.open).toBe(true);
    expect(h.find("quote-part-source")).toMatchObject({ readOnly: true, value: QUOTE });
    h.select(0, 2);
    h.select(11, 13);
    expect(h.body.all().filter((element) => element.className === "quote-part-range")).toHaveLength(2);
    expect(h.find("quote-part-preview").textContent).toBe("思想（中略）時代（後略）");
    h.find("quote-part-remove").click();
    expect(h.find("quote-part-preview").textContent).toBe("（前略）時代（後略）");
    h.open()!.fire("keydown", { key: "Enter", ctrlKey: true });
    await done;
    expect(h.open()).toBeUndefined();
    expect(h.focus).toHaveBeenCalled();
    expect(h.insert).toHaveBeenCalledWith("ann:1", { display: "block", excerpt: createQuoteExcerpt(QUOTE, [[11, 13]], { lead: true, tail: true }) });
  });

  it("inserts nothing on Escape or キャンセル, and returns the focus", async () => {
    for (const leave of [(h: ReturnType<typeof harness>) => h.open()!.fire("cancel"), (h: ReturnType<typeof harness>) => h.body.all().find((element) => element.textContent === "キャンセル")!.click()]) {
      const h = harness();
      const done = h.run("insertSelectedPart");
      h.select(0, 2);
      leave(h);
      await done;
      expect(h.open()).toBeUndefined();
      expect(h.insert).not.toHaveBeenCalled();
      expect(h.focus).toHaveBeenCalled();
    }
  });
});

describe("one-click inline insertion and the toggle (QIN-03, QIN-07)", () => {
  it("inserts inline, and toggles the quotation at the cursor in one edit", async () => {
    const h = harness();
    await h.run("insertSelectedInline");
    expect(h.insert).toHaveBeenCalledWith("ann:1", { display: "inline" });
    await h.run("toggleDisplay");
    expect(h.applyCommandEdit).toHaveBeenCalledTimes(1);
    expect(h.applyCommandEdit.mock.calls[0]![0].replacement).toBe(serializeQuoteRef({ quoteId: "ann:1", mode: "normal", display: "inline" }));
  });

  it("puts a long quotation in a paragraph and says why; the toggle can still make it inline", async () => {
    const long = "あ".repeat(INLINE_QUOTE_LIMIT + 1);
    const h = harness({ quote: long });
    await h.run("insertSelectedInline");
    expect(h.insert).toHaveBeenCalledWith("ann:1", {});
    const notice = h.find("quote-insertion-notice");
    expect(notice.attributes.role).toBe("status");
    expect(notice.textContent).toContain(`${INLINE_QUOTE_LIMIT + 1}字`);
    expect(notice.textContent).toContain(`${INLINE_QUOTE_LIMIT}字まで`);
    expect(planToggleDisplay(block, 0)!.replacement).toContain('"display":"inline"');
  });
});

describe("cutting a part out of a quotation in the manuscript (QIN-08)", () => {
  const text = `本文。\n\n${block}\n\n続き。\n`;
  const cut = createQuoteExcerpt(QUOTE, [[0, 5]], { lead: false, tail: true })!;
  const excerptMarker = serializeQuoteRef({ quoteId: "ann:1", mode: "normal", excerpt: cut });

  it("opens with the heading and buttons, and rewrites the marker once on 切り出す", async () => {
    const h = harness({ text });
    const done = h.run("excerptAtCursor");
    await vi.waitFor(() => expect(h.open()).toBeDefined());
    expect(h.find("quote-part-title").textContent).toBe("引用から一部を切り出す");
    expect(h.find("quote-part-insert").textContent).toBe("切り出す");
    expect(h.find("quote-part-whole").textContent).toBe("全文に戻す");
    h.select(0, 5);
    h.find("quote-part-insert").click();
    await done;
    expect(h.applyCommandEdit).toHaveBeenCalledTimes(1);
    expect(h.applyCommandEdit.mock.calls[0]![0].replacement).toBe(excerptMarker);
  });

  it("opens with the earlier range, and 全文に戻す writes the v1 marker", async () => {
    const h = harness({ text: text.replace(block, excerptMarker) });
    const done = h.run("excerptAtCursor");
    await vi.waitFor(() => expect(h.open()).toBeDefined());
    expect(h.find("quote-part-range-text").textContent).toBe("「思想は時代」");
    expect(h.find("quote-part-preview").textContent).toBe("思想は時代（後略）");
    h.find("quote-part-whole").click();
    await done;
    expect(h.applyCommandEdit.mock.calls[0]![0].replacement).toBe(block);
  });

  it("starts empty with a note when the Shelf text changed", async () => {
    const h = harness({ text: text.replace(block, excerptMarker), quote: `${QUOTE}追記` });
    const done = h.run("excerptAtCursor");
    await vi.waitFor(() => expect(h.open()).toBeDefined());
    expect(h.find("quote-part-note").textContent).toContain("本棚の引用文が変わった");
    expect(h.body.all().filter((element) => element.className === "quote-part-range")).toHaveLength(0);
    h.open()!.fire("cancel");
    await done;
    expect(h.applyCommandEdit).not.toHaveBeenCalled();
  });

  it("does not rewrite a manuscript that changed while the dialog was open", async () => {
    const h = harness({ text });
    const done = h.run("excerptAtCursor");
    await vi.waitFor(() => expect(h.open()).toBeDefined());
    h.state.currentText = `${text}追記`;
    h.select(0, 5);
    h.find("quote-part-insert").click();
    await expect(done).rejects.toThrow("原稿が変わった");
    expect(h.applyCommandEdit).not.toHaveBeenCalled();
  });
});

describe("Shelf row buttons (QIN-06)", () => {
  it("only call the two insertion commands", () => {
    const main = readFileSync(path.resolve(__dirname, "../../renderer/main.ts"), "utf8");
    for (const id of ["insertSelectedInline", "insertSelectedPart"]) {
      expect(main.split(`executeShelfCommandAsync("maginalia.quote.${id}"`)).toHaveLength(2);
    }
  });
});
