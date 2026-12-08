import { describe, expect, it } from "vitest";
import type { WritingTextRange } from "../../../renderer/controller";
import { SwitchableWritingSurface, type EditorEngine, type EngineSurface } from "./switchable-surface";

class FakeSurface implements EngineSurface {
  public text = "";
  public selection: WritingTextRange = { start: 0, end: 0 };
  public disposed = false;
  private listeners = new Set<(text: string) => void>();
  public constructor(public readonly engine: EditorEngine) {}
  replaceDocument(text: string): void { this.text = text; }
  getText(): string { return this.text; }
  getSelection(): WritingTextRange { return this.selection; }
  applyEdit(range: WritingTextRange, text: string, selection: WritingTextRange): void {
    const changed = text.length > 0 || range.start !== range.end;
    this.text = this.text.slice(0, range.start) + text + this.text.slice(range.end);
    this.selection = selection;
    if (changed) for (const listener of this.listeners) listener(this.text);
  }
  onTextChange(listener: (text: string) => void): () => void { this.listeners.add(listener); return () => this.listeners.delete(listener); }
  focus(): void {}
  dispose(): void { this.disposed = true; }
}

function fakeHost() {
  const children: { className: string; dataset: Record<string, string>; remove(): void; contains(): boolean }[] = [];
  const host = {
    dataset: {} as Record<string, string>,
    ownerDocument: {
      activeElement: null,
      createElement: () => {
        const child = { className: "", dataset: {} as Record<string, string>, remove: () => children.splice(children.indexOf(child), 1), contains: () => false };
        return child;
      }
    },
    append: (child: typeof children[number]) => { children.push(child); }
  };
  return { host: host as unknown as HTMLElement, children };
}

describe("SwitchableWritingSurface", () => {
  it("carries text and selection over and keeps listeners attached to the new engine", () => {
    const { host, children } = fakeHost();
    const created: FakeSurface[] = [];
    const surface = new SwitchableWritingSurface(host, (engine) => { const next = new FakeSurface(engine); created.push(next); return next; }, "monaco");
    const seen: string[] = [];
    surface.onTextChange((text) => seen.push(text));
    surface.replaceDocument("あいうえお");
    created[0]!.selection = { start: 1, end: 3 };
    const engines: EditorEngine[] = [];
    surface.onEngineChange((engine) => engines.push(engine));

    surface.setEngine("codemirror");
    expect(created[0]!.disposed).toBe(true);
    expect(created[1]!.engine).toBe("codemirror");
    expect(surface.getText()).toBe("あいうえお");
    expect(surface.getSelection()).toEqual({ start: 1, end: 3 });
    expect(children).toHaveLength(1);
    expect(host.dataset.editorEngine).toBe("codemirror");
    expect(engines).toEqual(["codemirror"]);
    expect(seen).toEqual([]);

    surface.applyEdit({ start: 0, end: 0 }, "「", { start: 1, end: 1 });
    expect(seen).toEqual(["「あいうえお"]);
    surface.setEngine("codemirror");
    expect(created).toHaveLength(2);
  });
});
