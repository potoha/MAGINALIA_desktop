/**
 * Composition root of the CodeMirror editor. `createEditorSurface` builds the surface the WritingController owns; `registerCm6Editor` adds the settings ("エディタ" category), the palette
 * commands and the QuoteRef preview wiring. The renderer entry calls each once.
 */
import type { CommandRegistry } from "../../../renderer/command-registry";
import type { SettingsRegistry } from "../../../renderer/settings-registry";
import { CM6_EDITOR_CATEGORY, CM6_EDITOR_COMMANDS, CM6_EDITOR_SETTINGS, CM6_EDITOR_SETTINGS_OWNER } from "../manifest";
import { createEditorPreferenceStore, type EditorPreferenceStore, type EditorPreferences } from "../shared/editor-preferences";
import { CodeMirrorMarkdownSurface } from "./cm6-surface";
import type { QuotePreviewMap, SyncedPreviewMap } from "./live-preview";
import { MediaPreviewResolver } from "./media-preview";
import { QuotePreviewResolver } from "./quote-preview";
import { SyncedPreviewResolver } from "./synced-preview";
import "./cm6-editor.css";

export interface CreateEditorSurfaceDeps {
  readonly host: HTMLElement;
  readonly store?: EditorPreferenceStore;
}

export interface EditorSurfaceHandle {
  readonly surface: CodeMirrorMarkdownSurface;
  readonly store: EditorPreferenceStore;
}

function defaultStorage(): Storage | undefined {
  try { return typeof globalThis.localStorage === "undefined" ? undefined : globalThis.localStorage; } catch { return undefined; }
}

export function createEditorSurface(deps: CreateEditorSurfaceDeps): EditorSurfaceHandle {
  const store = deps.store ?? createEditorPreferenceStore(defaultStorage());
  const initial = store.load();
  const container = deps.host.ownerDocument.createElement("div");
  container.className = "editor-engine";
  deps.host.append(container);
  const surface = new CodeMirrorMarkdownSurface(container, { livePreview: initial.livePreview, outlineIndent: initial.outlineIndent });
  return { surface, store };
}

export interface RegisterCm6EditorDeps {
  readonly commandRegistry: CommandRegistry;
  readonly settingsRegistry: SettingsRegistry;
  readonly handle: EditorSurfaceHandle;
  /** Same Reviewer resolution (and bibliography) as the Preview pane; rejects when the Reviewer cannot answer. Null when the API is unavailable. */
  readonly resolveQuotes: ((text: string) => Promise<QuotePreviewMap>) | null;
  /**
   * Same composition as the Preview pane, as read-only cards for the Synced Block markers of `text`
   * (null when the Project API is unavailable). Rejects when it cannot answer right now.
   */
  readonly resolveSyncedBlocks?: ((text: string) => Promise<SyncedPreviewMap>) | null;
  /** Fires when a child document or the open sessions changed, so the shown children may be stale. */
  readonly subscribeSyncedTrigger?: (listener: () => void) => () => void;
  readonly subscribeText: (listener: () => void) => () => void;
  /** Fires when quotation answers may have changed (Shelf refresh, Refresh References, Private Shelf switch): resolve again. */
  readonly subscribeResolveTrigger?: (listener: () => void) => () => void;
  /** EDT-16: the image file of a reference as a data URL, or null when the open Project cannot show it. */
  readonly resolveMedia?: ((target: string) => Promise<string | null>) | null;
  /** Fires when the open Project changed, so the shown images may be another Project's. */
  readonly subscribeMediaTrigger?: (listener: () => void) => () => void;
  readonly reportStatus: (notice: { level: "info" | "warning" | "error"; message: string }) => void;
}

export interface Cm6EditorRegistration {
  /** ソースコードモード: show the CodeMirror editor as plain Markdown characters. */
  setSourceView(enabled: boolean): void;
  dispose(): void;
}

export function registerCm6Editor(deps: RegisterCm6EditorDeps): Cm6EditorRegistration {
  const { surface, store } = deps.handle;
  const resolver = new QuotePreviewResolver({
    getText: () => surface.getText(),
    resolve: deps.resolveQuotes,
    apply: (map) => surface.setQuotePreview(map)
  });

  const syncedResolver = new SyncedPreviewResolver({
    getText: () => surface.getText(),
    resolve: deps.resolveSyncedBlocks ?? null,
    apply: (map) => surface.setSyncedPreview(map)
  });

  const mediaResolver = new MediaPreviewResolver({
    getText: () => surface.getText(),
    resolve: deps.resolveMedia ?? null,
    apply: (map) => surface.setMediaPreview(map)
  });

  const update = (patch: Partial<Omit<EditorPreferences, "version">>): void => {
    const next = { ...store.load(), ...patch };
    if (!store.save(next)) throw new Error("エディタの設定を保存できませんでした。保存先の空き容量とアクセス権を確認してください。");
    if (patch.livePreview !== undefined) surface.setLivePreview(patch.livePreview);
    if (patch.outlineIndent !== undefined) surface.setOutlineIndent(patch.outlineIndent);
  };

  const disposers: (() => void)[] = [];
  const settings = deps.settingsRegistry;
  disposers.push(settings.register({
    id: CM6_EDITOR_SETTINGS.livePreview,
    title: "ライブプレビュー",
    description: "Markdown の記号（# や * など）を隠して、見たままの形で書きます。カーソルを置いた所だけ記号が見えます。オフにすると記号をそのまま見せます。",
    category: CM6_EDITOR_CATEGORY,
    type: "boolean",
    defaultValue: true,
    scope: "user",
    owner: CM6_EDITOR_SETTINGS_OWNER
  }, {
    getValue: () => store.load().livePreview,
    setValue: (value: boolean) => update({ livePreview: value })
  }));
  disposers.push(settings.register({
    id: CM6_EDITOR_SETTINGS.outlineIndent,
    title: "見出しに合わせた字下げ",
    description: "見出しの階層に合わせて、見出しと本文を字下げして表示します（Python のブロックや数学の論文の節のように）。ファイルの中身は変えません。",
    category: CM6_EDITOR_CATEGORY,
    type: "boolean",
    defaultValue: true,
    scope: "user",
    owner: CM6_EDITOR_SETTINGS_OWNER
  }, {
    getValue: () => store.load().outlineIndent,
    setValue: (value: boolean) => update({ outlineIndent: value })
  }));

  const write = (id: string, value: boolean): void => {
    const result = settings.setValue(id, value);
    if (result.kind !== "updated") deps.reportStatus({ level: "error", message: result.kind === "failed" ? result.message : "エディタの設定を変更できませんでした。" });
  };
  const handlers: Record<string, () => void> = {
    "maginalia.editor.toggleLivePreview": () => write(CM6_EDITOR_SETTINGS.livePreview, !store.load().livePreview),
    "maginalia.editor.toggleOutlineIndent": () => write(CM6_EDITOR_SETTINGS.outlineIndent, !store.load().outlineIndent)
  };
  for (const command of CM6_EDITOR_COMMANDS) {
    disposers.push(deps.commandRegistry.register({
      id: command.id,
      title: command.title,
      description: command.description,
      category: CM6_EDITOR_CATEGORY,
      keywords: command.keywords
    }, handlers[command.id]!));
  }
  disposers.push(deps.subscribeText(() => { resolver.schedule(); syncedResolver.schedule(); mediaResolver.schedule(); }));
  // A swapped document raises no text change; resolve again so it never stays on the bare placeholder.
  disposers.push(surface.onDocumentReplaced(() => { resolver.schedule(true); syncedResolver.schedule(true); mediaResolver.schedule(true); }));
  disposers.push(deps.subscribeMediaTrigger?.(() => mediaResolver.schedule(true)) ?? (() => undefined));
  disposers.push(deps.subscribeSyncedTrigger?.(() => syncedResolver.schedule(true)) ?? (() => undefined));
  disposers.push(deps.subscribeResolveTrigger?.(() => resolver.schedule(true)) ?? (() => undefined));
  resolver.schedule(true);
  syncedResolver.schedule(true);
  mediaResolver.schedule(true);
  return {
    setSourceView(enabled: boolean): void {
      surface.setSourceView(enabled);
    },
    dispose(): void {
      resolver.dispose();
      syncedResolver.dispose();
      mediaResolver.dispose();
      for (const dispose of disposers.splice(0).reverse()) dispose();
    }
  };
}
