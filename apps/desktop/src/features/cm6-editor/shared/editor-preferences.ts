/**
 * Editor preferences (0.2.5). Presentation only: they never edit or save Markdown. Stored synchronously so the
 * renderer can create the chosen engine before the first document opens; the settings panel mirrors them into
 * the user settings file through the registered settings.
 */
export type EditorEngine = "monaco" | "codemirror";

export interface EditorPreferences {
  readonly version: 1;
  readonly engine: EditorEngine;
  readonly livePreview: boolean;
  readonly outlineIndent: boolean;
}

export const EDITOR_PREFERENCES_STORAGE_KEY = "maginalia.editor.preferences.v1";

/** D-EDT-01 (0.2.6, provisional): CodeMirror with live preview is the default; Monaco stays one switch away. */
export const DEFAULT_EDITOR_PREFERENCES: EditorPreferences = Object.freeze({
  version: 1,
  engine: "codemirror",
  livePreview: true,
  outlineIndent: true
});

export function restoreEditorPreferences(value: unknown): EditorPreferences {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return DEFAULT_EDITOR_PREFERENCES;
  const record = value as Record<string, unknown>;
  if (record.version !== 1) return DEFAULT_EDITOR_PREFERENCES;
  return Object.freeze({
    version: 1,
    engine: record.engine === "monaco" || record.engine === "codemirror" ? record.engine : DEFAULT_EDITOR_PREFERENCES.engine,
    livePreview: typeof record.livePreview === "boolean" ? record.livePreview : DEFAULT_EDITOR_PREFERENCES.livePreview,
    outlineIndent: typeof record.outlineIndent === "boolean" ? record.outlineIndent : DEFAULT_EDITOR_PREFERENCES.outlineIndent
  });
}

export interface EditorPreferenceStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface EditorPreferenceStore {
  load(): EditorPreferences;
  save(preferences: EditorPreferences): boolean;
}

export function createEditorPreferenceStore(storage: EditorPreferenceStorage | undefined): EditorPreferenceStore {
  return {
    load(): EditorPreferences {
      try {
        const raw = storage?.getItem(EDITOR_PREFERENCES_STORAGE_KEY) ?? null;
        return restoreEditorPreferences(raw === null ? null : JSON.parse(raw) as unknown);
      } catch {
        return DEFAULT_EDITOR_PREFERENCES;
      }
    },
    save(preferences: EditorPreferences): boolean {
      try {
        if (storage === undefined) return false;
        storage.setItem(EDITOR_PREFERENCES_STORAGE_KEY, JSON.stringify(restoreEditorPreferences(preferences)));
        return true;
      } catch {
        return false;
      }
    }
  };
}
