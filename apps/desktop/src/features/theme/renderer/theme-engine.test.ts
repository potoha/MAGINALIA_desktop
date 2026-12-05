import { describe, expect, it } from "vitest";
import { BUILTIN_THEMES, paperTheme } from "../shared/builtin-themes";
import { CSS_STYLE_ID, THEME_CACHE_KEY, TOKEN_STYLE_ID, coreColorsCss, createThemeEngine, type EditorThemeColors } from "./theme-engine";
import { MemoryStorage, createFakeDocument } from "./theme-test-support";

const night = BUILTIN_THEMES.find((theme) => theme.id === "builtin.night")!;

describe("theme engine (THM-02, THM-05)", () => {
  it("a derived theme writes core colors, sets the derive attribute, scheme and editor colors", () => {
    const { doc, head, root } = createFakeDocument();
    const editor: EditorThemeColors[] = [];
    const engine = createThemeEngine({ document: doc, editor: { apply: (colors) => editor.push(colors) }, storage: null });
    engine.apply(night);
    const tokens = head.children.find((child) => child.id === TOKEN_STYLE_ID)!;
    expect(tokens.textContent).toContain("--color-surface: #1d2126;");
    expect(root.dataset.themeDerive).toBe("roles");
    expect(root.dataset.theme).toBe("builtin.night");
    expect(root.style.colorScheme).toBe("dark");
    expect(editor.at(-1)).toMatchObject({ useDefault: false, scheme: "dark", background: "#1d2126" });
  });

  it("the paper theme removes every override and keeps the editor default (zero visual change)", () => {
    const { doc, head, root } = createFakeDocument();
    const editor: EditorThemeColors[] = [];
    const engine = createThemeEngine({ document: doc, editor: { apply: (colors) => editor.push(colors) }, storage: null });
    engine.apply(night);
    engine.apply(paperTheme());
    expect(head.children).toHaveLength(0);
    expect(root.dataset.themeDerive).toBeUndefined();
    expect(root.style.colorScheme).toBe("light");
    expect(editor.at(-1)!.useDefault).toBe(true);
  });

  it("user CSS is sanitized and placed after the token style", () => {
    const { doc, head } = createFakeDocument();
    const engine = createThemeEngine({ document: doc, storage: null });
    engine.apply({ ...night, id: "user.x", css: "@import 'https://x';\n.a{color:red}" });
    expect(head.children.map((child) => child.id)).toEqual([TOKEN_STYLE_ID, CSS_STYLE_ID]);
    expect(head.children[1]!.textContent).not.toContain("https");
    expect(engine.current()?.css.removedImports).toBe(1);
  });

  it("caches the applied theme and repaints it on the next start; the paper theme clears the cache", () => {
    const storage = new MemoryStorage();
    const first = createFakeDocument();
    createThemeEngine({ document: first.doc, storage }).apply(night);
    expect(storage.getItem(THEME_CACHE_KEY)).not.toBeNull();
    const second = createFakeDocument();
    expect(createThemeEngine({ document: second.doc, storage }).applyCached()).toBe(true);
    expect(second.root.dataset.theme).toBe("builtin.night");
    createThemeEngine({ document: second.doc, storage }).apply(paperTheme());
    expect(storage.getItem(THEME_CACHE_KEY)).toBeNull();
  });

  it("ignores a tampered cache", () => {
    const storage = new MemoryStorage();
    storage.setItem(THEME_CACHE_KEY, JSON.stringify({ themeId: "x", scheme: "dark", tokens: "body{background:url(https://x)}", css: "", editor: {} }));
    const { doc, root } = createFakeDocument();
    expect(createThemeEngine({ document: doc, storage }).applyCached()).toBe(false);
    expect(root.dataset.theme).toBeUndefined();
    storage.setItem(THEME_CACHE_KEY, "{");
    expect(createThemeEngine({ document: doc, storage }).applyCached()).toBe(false);
  });

  it("an editor failure does not stop the theme", () => {
    const { doc, root } = createFakeDocument();
    createThemeEngine({ document: doc, storage: null, editor: { apply: () => { throw new Error("boom"); } } }).apply(night);
    expect(root.dataset.theme).toBe("builtin.night");
  });

  it("coreColorsCss refuses a theme with a bad color", () => {
    expect(() => coreColorsCss({ ...night, colors: { ...night.colors, surface: "red" } })).toThrow();
  });
});
