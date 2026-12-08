/**
 * State of the open Project's export presets (0.2.4, EXP-06 / EXP-07). Pure over its ports: the preload API and
 * the registry-backed settings port. Every change is saved before the in-memory state moves on, so a failed save
 * leaves both the file and the list as they were.
 */
import {
  EMPTY_EXPORT_PRESETS_FILE,
  MAX_EXPORT_PRESETS,
  newExportPresetId,
  normalizePresetName,
  type ExportPreset,
  type ExportPresetsFile
} from "../shared/preset-schema";
import type { ExportPresetsPreloadApi } from "../shared/preload-api";
import type { ExportSettingsPort } from "./export-settings-port";

export type ExportPresetsAvailability = "no-project" | "loading" | "ready" | "read-only" | "error";

export type ExportPresetsResult = { readonly ok: true; readonly message: string } | { readonly ok: false; readonly message: string };

export interface ExportPresetsNotice {
  readonly level: "info" | "warning" | "error";
  readonly message: string;
}

export interface ExportPresetsService {
  availability(): ExportPresetsAvailability;
  list(): readonly ExportPreset[];
  defaultPresetId(): string | null;
  /** Load the presets of `projectId` (null: no project). Applies the Project default when `applyDefault`. */
  setProject(projectId: string | null, options?: { readonly applyDefault?: boolean }): Promise<void>;
  saveCurrentAs(name: string): Promise<ExportPresetsResult>;
  overwrite(id: string): Promise<ExportPresetsResult>;
  rename(id: string, name: string): Promise<ExportPresetsResult>;
  remove(id: string): Promise<ExportPresetsResult>;
  setDefault(id: string | null): Promise<ExportPresetsResult>;
  apply(id: string): ExportPresetsResult;
  subscribe(listener: () => void): () => void;
}

export interface ExportPresetsServiceDeps {
  readonly api: ExportPresetsPreloadApi | undefined;
  readonly settings: ExportSettingsPort;
  readonly notify: (notice: ExportPresetsNotice) => void;
  readonly newId?: () => string;
}

export function suggestPresetName(existing: readonly ExportPreset[]): string {
  const names = new Set(existing.map((preset) => preset.name));
  for (let index = existing.length + 1; ; index += 1) {
    const candidate = `プリセット ${index}`;
    if (!names.has(candidate)) return candidate;
  }
}

export function createExportPresetsService(deps: ExportPresetsServiceDeps): ExportPresetsService {
  let projectId: string | null = null;
  let state: ExportPresetsAvailability = "no-project";
  let file: ExportPresetsFile = EMPTY_EXPORT_PRESETS_FILE;
  let generation = 0;
  const listeners = new Set<() => void>();
  const changed = (): void => { for (const listener of [...listeners]) listener(); };
  const newId = deps.newId ?? (() => newExportPresetId());

  const unavailable = (): ExportPresetsResult | null => {
    if (state === "no-project") return { ok: false, message: "プロジェクトが開かれていません。書き出しプリセットはプロジェクトごとに保存します。" };
    if (state === "loading") return { ok: false, message: "書き出しプリセットを読み込み中です。" };
    if (state === "read-only") return { ok: false, message: "新しい版の MAGINALIA が作った書き出しプリセットのため、変更できません。" };
    if (state === "error") return { ok: false, message: "書き出しプリセットを読み込めなかったため、変更できません。" };
    return null;
  };

  async function commit(next: ExportPresetsFile, message: string): Promise<ExportPresetsResult> {
    const blocked = unavailable();
    if (blocked !== null) return blocked;
    if (deps.api === undefined || projectId === null) return { ok: false, message: "書き出しプリセットを保存できません。" };
    const target = projectId;
    const result = await deps.api.save(target, next);
    if (result.kind !== "saved") {
      return { ok: false, message: result.kind === "error" ? result.message : "プロジェクトが開かれていません。" };
    }
    if (projectId === target) {
      file = next;
      changed();
    }
    return { ok: true, message };
  }

  function find(id: string): ExportPreset | undefined {
    return file.presets.find((preset) => preset.id === id);
  }

  function applyPreset(preset: ExportPreset): ExportPresetsResult {
    const failures = deps.settings.apply(preset.settings);
    return failures.length === 0
      ? { ok: true, message: `書き出しプリセット「${preset.name}」を適用しました。` }
      : { ok: false, message: `書き出しプリセット「${preset.name}」の一部を適用できませんでした: ${failures[0]}` };
  }

  return {
    availability: () => state,
    list: () => file.presets,
    defaultPresetId: () => file.defaultPresetId,
    async setProject(nextProjectId, options = {}) {
      generation += 1;
      const mine = generation;
      projectId = nextProjectId;
      file = EMPTY_EXPORT_PRESETS_FILE;
      if (nextProjectId === null || deps.api === undefined) {
        state = "no-project";
        changed();
        return;
      }
      state = "loading";
      changed();
      let result;
      try {
        result = await deps.api.load(nextProjectId);
      } catch {
        result = { kind: "error", message: "書き出しプリセットを読み込めませんでした。" } as const;
      }
      if (mine !== generation) return;
      if (result.kind === "ok") {
        file = result.file;
        state = "ready";
        if (result.notice === "quarantined") {
          deps.notify({ level: "warning", message: "書き出しプリセットのファイルが壊れていたため、別名で退避して空の状態から始めます。" });
        } else if (result.notice === "dropped") {
          deps.notify({ level: "warning", message: "書き出しプリセットの一部を読み込めなかったため、読み込めたものだけを表示します。" });
        }
        const preset = file.defaultPresetId === null ? undefined : find(file.defaultPresetId);
        if (options.applyDefault === true && preset !== undefined) {
          const applied = applyPreset(preset);
          deps.notify({
            level: applied.ok ? "info" : "error",
            message: applied.ok ? `このプロジェクトの既定の書き出しプリセット「${preset.name}」を適用しました。` : applied.message
          });
        }
      } else if (result.kind === "unsupported-version") {
        state = "read-only";
        deps.notify({ level: "warning", message: "新しい版の MAGINALIA が作った書き出しプリセットのため、読み取りもしません。" });
      } else if (result.kind === "no-project") {
        state = "no-project";
      } else {
        state = "error";
        deps.notify({ level: "error", message: result.message });
      }
      changed();
    },
    async saveCurrentAs(name) {
      const normalized = normalizePresetName(name) ?? suggestPresetName(file.presets);
      if (file.presets.length >= MAX_EXPORT_PRESETS) return { ok: false, message: `書き出しプリセットは ${MAX_EXPORT_PRESETS} 件までです。` };
      if (file.presets.some((preset) => preset.name === normalized)) {
        return { ok: false, message: `「${normalized}」という名前のプリセットがすでにあります。上書きするときは「現在の設定で上書き」を使います。` };
      }
      const preset: ExportPreset = Object.freeze({ id: newId(), name: normalized, settings: deps.settings.read() });
      return commit({ ...file, presets: Object.freeze([...file.presets, preset]) }, `現在の書き出し設定を「${normalized}」として保存しました。`);
    },
    async overwrite(id) {
      const preset = find(id);
      if (preset === undefined) return { ok: false, message: "そのプリセットは見つかりません。" };
      const next = Object.freeze({ ...preset, settings: deps.settings.read() });
      return commit({ ...file, presets: Object.freeze(file.presets.map((entry) => entry.id === id ? next : entry)) }, `「${preset.name}」を現在の書き出し設定で上書きしました。`);
    },
    async rename(id, name) {
      const preset = find(id);
      const normalized = normalizePresetName(name);
      if (preset === undefined) return { ok: false, message: "そのプリセットは見つかりません。" };
      if (normalized === null) return { ok: false, message: "プリセットの名前を入力してください。" };
      if (file.presets.some((entry) => entry.id !== id && entry.name === normalized)) {
        return { ok: false, message: `「${normalized}」という名前のプリセットがすでにあります。` };
      }
      const next = Object.freeze({ ...preset, name: normalized });
      return commit({ ...file, presets: Object.freeze(file.presets.map((entry) => entry.id === id ? next : entry)) }, `プリセットの名前を「${normalized}」に変えました。`);
    },
    async remove(id) {
      const preset = find(id);
      if (preset === undefined) return { ok: false, message: "そのプリセットは見つかりません。" };
      return commit({
        ...file,
        defaultPresetId: file.defaultPresetId === id ? null : file.defaultPresetId,
        presets: Object.freeze(file.presets.filter((entry) => entry.id !== id))
      }, `プリセット「${preset.name}」を削除しました。`);
    },
    async setDefault(id) {
      if (id !== null && find(id) === undefined) return { ok: false, message: "そのプリセットは見つかりません。" };
      const name = id === null ? null : find(id)!.name;
      return commit({ ...file, defaultPresetId: id }, name === null
        ? "このプロジェクトの既定の書き出しプリセットを解除しました。"
        : `「${name}」をこのプロジェクトの既定にしました。次にプロジェクトを開いたときに適用します。`);
    },
    apply(id) {
      const blocked = state === "ready" ? null : unavailable();
      if (blocked !== null) return blocked;
      const preset = find(id);
      return preset === undefined ? { ok: false, message: "そのプリセットは見つかりません。" } : applyPreset(preset);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    }
  };
}
