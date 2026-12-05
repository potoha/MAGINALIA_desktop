/**
 * Monaco adapter of the EditorThemePort (THM-05). `defineTheme` / `setTheme` are global in Monaco, so the theme
 * reaches every editor without touching the writing surface. Loaded lazily by register.ts so unit tests (node
 * environment) never import Monaco.
 */
import * as monaco from "monaco-editor/esm/vs/editor/editor.api.js";
import type { EditorThemeColors, EditorThemePort } from "./theme-engine";

const THEME_NAME = "maginalia";

export function createMonacoThemePort(): EditorThemePort {
  return {
    apply(colors: EditorThemeColors): void {
      if (colors.useDefault) {
        monaco.editor.setTheme("vs");
        return;
      }
      monaco.editor.defineTheme(THEME_NAME, {
        base: colors.scheme === "dark" ? "vs-dark" : "vs",
        inherit: true,
        rules: [],
        colors: {
          "editor.background": colors.background,
          "editor.foreground": colors.foreground,
          "editor.selectionBackground": colors.selection,
          "editor.inactiveSelectionBackground": colors.selection,
          "editorCursor.foreground": colors.cursor,
          "editor.lineHighlightBackground": colors.lineHighlight,
          "editorLineNumber.foreground": colors.muted,
          "editorGutter.background": colors.background
        }
      });
      monaco.editor.setTheme(THEME_NAME);
    }
  };
}
