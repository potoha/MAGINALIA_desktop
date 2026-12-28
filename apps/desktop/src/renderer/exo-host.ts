/**
 * exo host: the core side of the exo protocol (packages/exo-protocol).
 *
 * `createExoHost(deps)` WRAPS objects core already owns (CommandRegistry, ContextKeyService, the view manifest,
 * the palette, the editor surface). It adds no feature: an exo that calls `host.commands.execute(id)` reaches the
 * same handler the palette and the menu reach. Every dependency is injected so the host is unit-testable without a
 * DOM. Design: docs/design/ui-exo-layers.md §4 and docs/design/exo-natural.md §3.
 */
import {
  EXO_PROTOCOL_VERSION,
  ExoUnsupportedError,
  type ExoCommandArgs,
  type ExoCommandDescriptor,
  type ExoCommandListOptions,
  type ExoCommandResult,
  type ExoCommands,
  type ExoContext,
  type ExoDialogDeclaration,
  type ExoDialogResult,
  type ExoDisposer,
  type ExoFileExportResult,
  type ExoFileReadResult,
  type ExoId,
  type ExoPanelSlot,
  type ExoSettingsSection,
  type ExoProtocol,
  type ExoServiceViewId,
  type ExoServiceViewPresenter,
  type ExoSlotId,
  type ExoSlots,
  type ExoStorage,
  type ExoStorageLocation,
  type ExoTheme,
  type ExoThemeInfo,
  type ExoToolkit,
  type ExoUserFileRequest,
  type ExoUiState,
  type ExoWindows
} from "@maginalia/exo-protocol";
import type { ContextKeyService } from "./command-context";
import type { CommandRegistry } from "./command-registry";

/** The minimal Storage surface the host needs (localStorage satisfies it). */
export interface ExoStorageBacking {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** Core's side of the exo file storage (preload `window.maginalia.exoStorage`). */
export interface ExoFileBacking {
  read(request: ExoFileRequest): Promise<ExoFileReadResult>;
  write(request: ExoFileRequest & { readonly text: string }): Promise<{ readonly ok: boolean }>;
  quarantine(request: ExoFileRequest): Promise<{ readonly ok: boolean }>;
  exportFile(request: ExoUserFileRequest & { readonly fileName: string; readonly text: string }): Promise<ExoFileExportResult>;
  importFile(request: ExoUserFileRequest): Promise<ExoFileReadResult | { readonly kind: "cancelled" }>;
}
export interface ExoFileRequest { readonly exoId: ExoId; readonly location: ExoStorageLocation; readonly name: string }

/** The open Project as an opaque id. `onDidChange` may fire more often than the id changes. */
export interface ExoProjectSource {
  readonly current: () => string | null;
  readonly onDidChange: (listener: () => void) => ExoDisposer;
}

/** Delayed saves of the exo, run when core is about to close the window. */
export interface ExoFlushRegistry {
  add(flush: () => Promise<void>): ExoDisposer;
  /** Never rejects, and gives up after `timeoutMs` so an exo cannot hold the window open. */
  run(timeoutMs?: number): Promise<void>;
}

export function createExoFlushRegistry(): ExoFlushRegistry {
  const flushes = new Set<() => Promise<void>>();
  return {
    add(flush) {
      flushes.add(flush);
      return () => { flushes.delete(flush); };
    },
    async run(timeoutMs = 3000) {
      if (flushes.size === 0) return;
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([
        Promise.allSettled([...flushes].map(async (flush) => flush())),
        new Promise<void>((resolve) => { timer = setTimeout(resolve, timeoutMs); })
      ]);
      clearTimeout(timer);
    }
  };
}

export interface ExoHostDeps {
  readonly exoId: ExoId;
  readonly commandRegistry: CommandRegistry;
  readonly contextKeys: ContextKeyService;
  /** Display text of the effective shortcut, or null when unbound. Resolved lazily by the caller. */
  readonly getShortcut: (id: string) => string | null;
  /** Opens the one command palette. Resolved lazily by the caller (the palette is created late). */
  readonly openPalette: () => void;
  /** Hands the document editor a place to live; the returned function gives it back. */
  readonly mountEditor: (host: HTMLElement) => () => void;
  /** Omitted: `mountBackupStatus` puts nothing there. */
  readonly mountBackupStatus?: (host: HTMLElement) => ExoDisposer;
  /** Omitted: `mountServiceView` throws `ExoUnsupportedError`. */
  readonly mountServiceView?: (id: ExoServiceViewId, host: HTMLElement) => ExoDisposer;
  /** Omitted: a presenter is never used. */
  readonly setServiceViewPresenter?: (presenter: ExoServiceViewPresenter) => ExoDisposer;
  /** Omitted: `windows.supported` is false. */
  readonly windows?: ExoWindows;
  /** Views an exo may draw as panels. */
  readonly listPanels: () => readonly ExoPanelSlot[];
  /** Fires when `listPanels()` may have changed. Omit while the list is static. */
  readonly onDidChangePanels?: (listener: () => void) => ExoDisposer;
  /** Where exo-private data lives. A null backing makes `set` return false and `get` return undefined. */
  readonly storage: ExoStorageBacking | null;
  /** Omitted: file reads report an error and writes return false. */
  readonly files?: ExoFileBacking;
  /** Omitted: no Project is ever open. */
  readonly project?: ExoProjectSource;
  /** Omitted: `onFlushRequest` is never called. */
  readonly flushes?: ExoFlushRegistry;
  /** Omitted: `addSettingsSection` does nothing. */
  readonly addSettingsSection?: (section: ExoSettingsSection) => ExoDisposer;
  readonly getTheme: () => ExoThemeInfo;
  readonly onDidChangeTheme: (listener: (theme: ExoThemeInfo) => void) => ExoDisposer;
  /** Yes/no question; the first line is its heading. */
  readonly confirm: (message: string) => boolean | Promise<boolean>;
  /** What an exo's screen shows. Omitted hosts (tests, rescue before wiring) get an empty state. */
  readonly ui?: ExoUiState;
}

const EMPTY_UI: ExoUiState = Object.freeze({
  snapshot: () => ({ documents: [], location: [], canUndo: false, canRedo: false, viewMode: "edit" as const, saveStatus: "", shelfName: "", attentionCount: 0 }),
  panels: () => [],
  panel: () => ({ rows: [], actions: [] }),
  fileDrag: { start: () => undefined, drop: () => null, end: () => undefined },
  documentText: () => null,
  contextBar: () => [],
  contextMenu: () => [],
  onDidChange: () => () => undefined
});

/** Slots this core serves today. Add an id here only together with a real mount point. */
export const EXO_SERVED_SLOTS: readonly ExoSlotId[] = Object.freeze(["panel", "center", "context-menu", "context-bar"] as const);

const NOOP_DISPOSER: ExoDisposer = () => undefined;

// ------------------------------------------------------------------- panels

export interface WorkbenchViewLike {
  readonly id: string;
  readonly title: string;
  readonly defaultRegion: "primary-sidebar" | "secondary-sidebar";
}

/** Maps the workbench view manifest onto protocol panel slots. */
export function panelsFromViews(views: readonly WorkbenchViewLike[]): ExoPanelSlot[] {
  // TODO(N-later): Mod views have no simple registration API in the renderer yet; add them here when they do.
  return views.map((view) => ({
    id: view.id,
    title: view.title,
    defaultRegion: view.defaultRegion === "primary-sidebar" ? "primary" : "secondary"
  }));
}

// ----------------------------------------------------------------- commands

/** Calls `listener` at most once per microtask, however many sources fired. Returns a disposer. */
function coalesceToMicrotask(
  subscribe: (notify: () => void) => ExoDisposer[],
  listener: () => void
): ExoDisposer {
  let scheduled = false;
  let live = true;
  const schedule = (): void => {
    if (scheduled || !live) return;
    scheduled = true;
    queueMicrotask(() => {
      scheduled = false;
      if (live) listener();
    });
  };
  const disposers = subscribe(schedule);
  return () => {
    live = false;
    for (const dispose of disposers) dispose();
  };
}

function createCommands(deps: ExoHostDeps): ExoCommands {
  const { commandRegistry, contextKeys } = deps;
  return {
    list(options?: ExoCommandListOptions): readonly ExoCommandDescriptor[] {
      return commandRegistry.list(contextKeys.snapshot(), options?.includeDisabled === true, options?.includeInternal === true);
    },
    search(query, options) {
      return commandRegistry.search(query, contextKeys.snapshot(), options?.includeInternal === true);
    },
    execute(id: string, args?: ExoCommandArgs): Promise<ExoCommandResult> {
      return commandRegistry.execute(id, contextKeys.snapshot(), args);
    },
    // Enabled state changes with the context, so a function index must redraw on both; the protocol documents
    // context separately, but the registry-only subscription is what `onDidChange` promises. Callers that need
    // enabled state subscribe to `state.context` too.
    onDidChange(listener) {
      return coalesceToMicrotask((notify) => [commandRegistry.onDidChange(notify)], listener);
    },
    keybindingFor(id: string): string | null {
      return deps.getShortcut(id);
    },
    register(descriptor, handler) {
      if (!descriptor.id.startsWith(`${deps.exoId}.`)) {
        throw new Error(`exo ${deps.exoId} may only register "${deps.exoId}.*" commands: ${descriptor.id}`);
      }
      return commandRegistry.register(descriptor, (args) => handler(args));
    }
  };
}

// ------------------------------------------------------------------- state

function createContextKeys(contextKeys: ContextKeyService) {
  return {
    get(key: string) {
      return contextKeys.snapshot()[key];
    },
    snapshot(): ExoContext {
      return contextKeys.snapshot();
    },
    onDidChange(listener: (context: ExoContext) => void): ExoDisposer {
      return contextKeys.onDidChange(listener);
    }
  };
}

// ------------------------------------------------------------------- slots

function createSlots(deps: ExoHostDeps): ExoSlots {
  return {
    supported: EXO_SERVED_SLOTS,
    panels: () => deps.listPanels(),
    onDidChangePanels: (listener) => deps.onDidChangePanels?.(listener) ?? NOOP_DISPOSER
  };
}

// ----------------------------------------------------------------- toolkit

function createToolkit(deps: ExoHostDeps): ExoToolkit {
  return {
    mountEditor: (host) => deps.mountEditor(host),
    mountBackupStatus: (host) => deps.mountBackupStatus?.(host) ?? NOOP_DISPOSER,
    mountPreview: () => { throw new ExoUnsupportedError("toolkit.mountPreview"); },
    mountServiceView: (id, host) => {
      if (deps.mountServiceView === undefined) throw new ExoUnsupportedError("toolkit.mountServiceView");
      return deps.mountServiceView(id, host);
    },
    setServiceViewPresenter: (presenter) => deps.setServiceViewPresenter?.(presenter) ?? NOOP_DISPOSER,
    openPalette: () => deps.openPalette(),
    addSettingsSection: (section) => deps.addSettingsSection?.(section) ?? NOOP_DISPOSER,
    async showDialog(declaration: ExoDialogDeclaration): Promise<ExoDialogResult> {
      if (declaration.kind !== "confirm") {
        throw new ExoUnsupportedError("toolkit.showDialog");
      }
      // The title leads the message so the question still says what is being asked.
      const message = declaration.title.trim().length > 0 ? `${declaration.title}\n\n${declaration.message}` : declaration.message;
      let confirmed = false;
      try {
        confirmed = await deps.confirm(message) === true;
      } catch {
        confirmed = false;
      }
      return { kind: "confirm", confirmed };
    }
  };
}

// ----------------------------------------------------------------- storage

export const EXO_STORAGE_PREFIX = "maginalia.exo.";

/** Key layout: `maginalia.exo.<exoId>.storage.v1.<key>`. Values are JSON. Never throws. */
export function createExoStorage(exoId: ExoId, backing: ExoStorageBacking | null, files?: ExoFileBacking, project?: ExoProjectSource, flushes?: ExoFlushRegistry): ExoStorage {
  const fullKey = (key: string): string => `${EXO_STORAGE_PREFIX}${exoId}.storage.v1.${key}`;
  return {
    get<T = unknown>(key: string): T | undefined {
      if (backing === null) return undefined;
      try {
        const raw = backing.getItem(fullKey(key));
        return raw === null ? undefined : (JSON.parse(raw) as T);
      } catch {
        return undefined;
      }
    },
    set(key: string, value: unknown): boolean {
      if (backing === null) return false;
      try {
        const serialized = JSON.stringify(value);
        // JSON.stringify(undefined) is undefined: there is nothing to store.
        if (serialized === undefined) return false;
        backing.setItem(fullKey(key), serialized);
        return true;
      } catch {
        return false;
      }
    },
    remove(key: string): void {
      try { backing?.removeItem(fullKey(key)); } catch { /* best effort */ }
    },
    currentProject: () => project?.current() ?? null,
    onDidChangeProject(listener) {
      if (project === undefined) return NOOP_DISPOSER;
      let last = project.current();
      return project.onDidChange(() => {
        const next = project.current();
        if (next === last) return;
        last = next;
        listener(next);
      });
    },
    async readFile(location, name) {
      const failed: ExoFileReadResult = { kind: "error", message: "画面の保存ファイルを読み込めませんでした。" };
      try { return await files?.read({ exoId, location, name }) ?? failed; } catch { return failed; }
    },
    async writeFile(location, name, text) {
      try { return (await files?.write({ exoId, location, name, text }))?.ok === true; } catch { return false; }
    },
    async quarantineFile(location, name) {
      try { return (await files?.quarantine({ exoId, location, name }))?.ok === true; } catch { return false; }
    },
    onFlushRequest: (flush) => flushes?.add(flush) ?? NOOP_DISPOSER,
    async exportFile(request) {
      try { return await files?.exportFile(request) ?? "failed"; } catch { return "failed"; }
    },
    async importFile(request) {
      const failed: ExoFileReadResult = { kind: "error", message: "ファイルを読み込めませんでした。" };
      try { return await files?.importFile(request) ?? failed; } catch { return failed; }
    }
  };
}

// ----------------------------------------------------------------- windows

/** Without the preload API: every asynchronous call rejects with `ExoUnsupportedError("windows.<name>")`. */
export function createUnsupportedWindows(): ExoWindows {
  const reject = (name: string): Promise<never> => Promise.reject(new ExoUnsupportedError(`windows.${name}`));
  return {
    supported: false,
    open: () => reject("open"),
    close: () => reject("close"),
    focus: () => reject("focus"),
    clampBounds: () => reject("clampBounds"),
    onDidClose: () => NOOP_DISPOSER,
    onDidChangeBounds: () => NOOP_DISPOSER,
    adopt: () => NOOP_DISPOSER,
    setTitleBar: () => undefined
  };
}

// ------------------------------------------------------------------- theme

function createTheme(deps: ExoHostDeps): ExoTheme {
  return {
    get: () => deps.getTheme(),
    onDidChange: (listener) => deps.onDidChangeTheme(listener)
  };
}

/** Honest theme source: the theme engine writes `data-theme` and `data-theme-scheme` on the document element. */
export function readThemeFromElement(root: { readonly dataset: DOMStringMap }): ExoThemeInfo {
  const id = root.dataset.theme;
  return { id: id !== undefined && id.length > 0 ? id : "paper", scheme: root.dataset.themeScheme === "dark" ? "dark" : "light" };
}

/** Observes those two attributes (the theme engine is the only writer). Requires a DOM; not unit-tested. */
export function createDocumentThemeSource(doc: Document): Pick<ExoHostDeps, "getTheme" | "onDidChangeTheme"> {
  const root = doc.documentElement;
  return {
    getTheme: () => readThemeFromElement(root),
    onDidChangeTheme(listener) {
      let last = JSON.stringify(readThemeFromElement(root));
      const observer = new MutationObserver(() => {
        const info = readThemeFromElement(root);
        const key = JSON.stringify(info);
        if (key === last) return;
        last = key;
        try { listener(info); } catch { /* one exo cannot break the theme */ }
      });
      observer.observe(root, { attributes: true, attributeFilter: ["data-theme", "data-theme-scheme"] });
      return () => observer.disconnect();
    }
  };
}

// -------------------------------------------------------------------- host

export function createExoHost(deps: ExoHostDeps): ExoProtocol {
  return Object.freeze({
    version: EXO_PROTOCOL_VERSION,
    exoId: deps.exoId,
    commands: createCommands(deps),
    state: { context: createContextKeys(deps.contextKeys), ui: deps.ui ?? EMPTY_UI },
    slots: createSlots(deps),
    toolkit: createToolkit(deps),
    storage: createExoStorage(deps.exoId, deps.storage, deps.files, deps.project, deps.flushes),
    theme: createTheme(deps),
    windows: deps.windows ?? createUnsupportedWindows()
  });
}

// ------------------------------------------------------------ editor mounting

/** The few Node members `moveEditorInto` needs, so tests can use a hand-written fake. */
export interface MovableNode {
  readonly parentNode: MovableParent | null;
  readonly nextSibling: MovableNode | null;
}
export interface MovableParent {
  insertBefore(node: never, reference: never): unknown;
  appendChild(node: never): unknown;
}
export interface HostNode {
  appendChild(node: never): unknown;
}

/**
 * Moves the classic editor section into `host` and returns the function that puts it back at its original
 * parent and position. The position is remembered BEFORE the move. `onMoved` runs after each move (main uses it to
 * make the editor re-measure). Restoring twice is a no-op; if the original parent is gone the editor stays put.
 */
export function moveEditorInto<E extends MovableNode>(
  editorEl: E,
  host: HostNode,
  onMoved: () => void = () => undefined
): () => void {
  const originalParent = editorEl.parentNode;
  const originalNext = editorEl.nextSibling;
  host.appendChild(editorEl as never);
  onMoved();
  let restored = false;
  return () => {
    if (restored) return;
    restored = true;
    if (originalParent === null) return;
    // The remembered sibling may have moved elsewhere in the meantime; fall back to appending.
    if (originalNext !== null && originalNext.parentNode === originalParent) {
      originalParent.insertBefore(editorEl as never, originalNext as never);
    } else {
      originalParent.appendChild(editorEl as never);
    }
    onMoved();
  };
}
