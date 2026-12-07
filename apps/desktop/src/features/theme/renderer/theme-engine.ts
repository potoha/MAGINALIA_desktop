/**
 * Applies a theme to the renderer document (THM-02, THM-05, THM-06).
 *
 * - The paper theme removes every override: the generated token stylesheet already holds the 0.2.2 values.
 * - Any other theme writes its core colors into `<style id="maginalia-theme-tokens">` and sets
 *   `data-theme-derive="roles"` on <html>, so the role colors follow the core colors.
 * - The theme's user CSS (sanitized) goes into `<style id="maginalia-theme-css">`, after the application styles.
 * - `color-scheme` follows the theme so native controls (scrollbars, date pickers) match.
 * - The editor (Monaco) gets a matching theme through the injected `EditorThemePort`.
 * - A small cache in localStorage lets the next start paint the chosen theme before the themes file is read.
 */
import { PAPER_THEME_ID } from "../shared/builtin-themes";
import { sanitizeThemeCss, type SanitizedThemeCss } from "../shared/theme-css";
import { CORE_COLOR_NAMES, normalizeHexColor, type ThemeDefinition, type ThemeScheme } from "../shared/theme-schema";

export const TOKEN_STYLE_ID = "maginalia-theme-tokens";
export const CSS_STYLE_ID = "maginalia-theme-css";
export const THEME_CACHE_KEY = "maginalia.theme.cache.v1";

export interface EditorThemeColors {
  /** The paper theme keeps the editor's own default theme (the 0.2.2 look). */
  readonly useDefault: boolean;
  readonly scheme: ThemeScheme;
  readonly background: string;
  readonly foreground: string;
  readonly selection: string;
  readonly cursor: string;
  readonly lineHighlight: string;
  readonly muted: string;
}

export interface EditorThemePort {
  apply(colors: EditorThemeColors): void;
}

export interface ThemeCacheStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface AppliedTheme {
  readonly themeId: string;
  readonly css: SanitizedThemeCss;
}

/** `:root { --color-x: ...; }` for a theme's core colors. Values are re-normalized, never copied raw. */
export function coreColorsCss(theme: ThemeDefinition): string {
  const lines = CORE_COLOR_NAMES.map((name) => {
    const value = normalizeHexColor(theme.colors[name]);
    if (value === null) throw new Error(`Theme ${theme.id} has no valid color for ${name}.`);
    return `  --color-${name}: ${value};`;
  });
  return `:root {\n${lines.join("\n")}\n}\n`;
}

function mix(a: string, b: string, weightA: number): string {
  const parse = (hex: string) => [1, 3, 5].map((offset) => Number.parseInt(hex.slice(offset, offset + 2), 16));
  const [x, y] = [parse(a), parse(b)];
  return `#${x.map((value, index) => Math.round(value * weightA + y[index]! * (1 - weightA)).toString(16).padStart(2, "0")).join("")}`;
}

export function editorColorsFor(theme: ThemeDefinition): EditorThemeColors {
  const c = theme.colors;
  return {
    useDefault: theme.id === PAPER_THEME_ID,
    scheme: theme.scheme,
    background: c["surface"]!,
    foreground: c["ink-primary"]!,
    selection: c["selection"]!,
    cursor: c["focus"]!,
    lineHighlight: mix(c["surface-subtle"]!, c["surface"]!, 0.6),
    muted: mix(c["ink-secondary"]!, c["surface"]!, 0.7)
  };
}

function ensureStyle(doc: Document, id: string): HTMLStyleElement {
  const existing = doc.getElementById(id);
  if (existing !== null && existing.tagName.toLowerCase() === "style") return existing as HTMLStyleElement;
  existing?.remove();
  const style = doc.createElement("style");
  style.id = id;
  // After every application stylesheet, so the theme wins at equal specificity.
  doc.head.appendChild(style);
  return style;
}

export interface ThemeEngine {
  apply(theme: ThemeDefinition): AppliedTheme;
  current(): AppliedTheme | null;
  /** Paints the cached theme of the previous run (start-up, before the themes file is read). */
  applyCached(): boolean;
}

export interface ThemeEngineDeps {
  readonly document: Document;
  readonly editor?: EditorThemePort | null;
  readonly storage?: ThemeCacheStorage | null;
}

interface ThemeCache {
  readonly themeId: string;
  readonly scheme: ThemeScheme;
  readonly tokens: string;
  readonly css: string;
  readonly editor: EditorThemeColors;
}

export function createThemeEngine(deps: ThemeEngineDeps): ThemeEngine {
  const doc = deps.document;
  const root = doc.documentElement;
  let applied: AppliedTheme | null = null;

  function paint(themeId: string, scheme: ThemeScheme, tokens: string, css: string, editor: EditorThemeColors): void {
    if (themeId === PAPER_THEME_ID) {
      doc.getElementById(TOKEN_STYLE_ID)?.remove();
      delete root.dataset.themeDerive;
    } else {
      ensureStyle(doc, TOKEN_STYLE_ID).textContent = tokens;
      root.dataset.themeDerive = "roles";
    }
    if (css.trim().length > 0) ensureStyle(doc, CSS_STYLE_ID).textContent = css;
    else doc.getElementById(CSS_STYLE_ID)?.remove();
    // The token style must stay before the user CSS so the user CSS can override tokens.
    const tokenStyle = doc.getElementById(TOKEN_STYLE_ID);
    const cssStyle = doc.getElementById(CSS_STYLE_ID);
    if (tokenStyle && cssStyle && tokenStyle.compareDocumentPosition(cssStyle) & 2 /* PRECEDING */) doc.head.appendChild(cssStyle);
    root.dataset.theme = themeId;
    root.dataset.themeScheme = scheme;
    root.style.colorScheme = scheme;
    try {
      deps.editor?.apply(editor);
    } catch {
      // The editor theme is cosmetic; a failure must not stop the application theme.
    }
  }

  return {
    apply(theme) {
      const css = sanitizeThemeCss(theme.css);
      const tokens = theme.id === PAPER_THEME_ID ? "" : coreColorsCss(theme);
      const editor = editorColorsFor(theme);
      paint(theme.id, theme.scheme, tokens, css.css, editor);
      applied = { themeId: theme.id, css };
      try {
        if (theme.id === PAPER_THEME_ID && css.css.trim().length === 0) deps.storage?.removeItem(THEME_CACHE_KEY);
        else deps.storage?.setItem(THEME_CACHE_KEY, JSON.stringify({ themeId: theme.id, scheme: theme.scheme, tokens, css: css.css, editor } satisfies ThemeCache));
      } catch {
        // Cache only.
      }
      return applied;
    },
    current: () => applied,
    applyCached() {
      let cache: ThemeCache;
      try {
        const raw = deps.storage?.getItem(THEME_CACHE_KEY);
        if (!raw) return false;
        cache = JSON.parse(raw) as ThemeCache;
      } catch {
        return false;
      }
      if (typeof cache?.themeId !== "string" || (cache.scheme !== "light" && cache.scheme !== "dark")
        || typeof cache.tokens !== "string" || typeof cache.css !== "string" || typeof cache.editor !== "object" || cache.editor === null) return false;
      // The cache is our own output, but it lives in shared storage: re-check that the token block is only color declarations.
      if (cache.tokens.length > 0 && !/^:root \{\n(?: {2}--color-[a-z0-9-]+: #[0-9a-f]{6};\n)+\}\n$/u.test(cache.tokens)) return false;
      paint(cache.themeId, cache.scheme, cache.tokens, sanitizeThemeCss(cache.css).css, cache.editor);
      return true;
    }
  };
}
