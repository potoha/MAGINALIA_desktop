/**
 * exo protocol: the only surface an exo (the swappable UI layer) may use to reach core.
 * Types and a version number only; this package imports nothing and touches no DOM
 * object at runtime (DOM types appear only in signatures).
 *
 * Versioning: "major.minor". Adding to the protocol raises minor; breaking it raises major.
 * An exo declares the range it accepts (for example "^1.0"); a mismatch falls back to rescue.
 *
 * Design: docs/design/ui-exo-layers.md §4 and docs/design/exo-natural.md §3.
 */

export const EXO_PROTOCOL_VERSION = "1.8";

/** The exo that ship with the app. Installed exo (userData/exo/<id>) are out of scope for 1.0. */
export const EXO_IDS = ["classic", "natural", "simple", "rescue"] as const;
export type ExoId = typeof EXO_IDS[number];
/** The exo a person can choose as their screen. `rescue` is reached only by failure or the rescue key. */
export const SELECTABLE_EXO_IDS = ["natural", "simple", "classic"] as const;
export type SelectableExoId = typeof SELECTABLE_EXO_IDS[number];

export type ExoDisposer = () => void;

// ---------------------------------------------------------------- commands

/** Structural copy of the core command descriptor. Core may carry more fields; exo may rely on these only. */
export interface ExoCommandDescriptor {
  readonly id: string;
  readonly title: string;
  readonly description?: string;
  readonly category?: string;
  readonly keywords?: readonly string[];
  /** Context-key expression; evaluated by core. */
  readonly when?: string;
  /** Internal commands are executable but omitted from discovery surfaces unless asked for. */
  readonly visibility?: "public" | "internal";
}

export interface ExoCommandTextRange {
  /** UTF-16 offset with an exclusive end. */
  readonly start: number;
  readonly end: number;
}

export interface ExoCommandSearchResult {
  readonly descriptor: ExoCommandDescriptor;
  readonly relevance: number;
  readonly titleMatches: readonly ExoCommandTextRange[];
  readonly categoryMatches: readonly ExoCommandTextRange[];
  readonly descriptionMatches: readonly ExoCommandTextRange[];
}

/** Bounded, opaque scalar arguments (never paths). Core validates them. */
export type ExoCommandArgs = Readonly<Record<string, string>>;

export type ExoCommandResult =
  | { readonly kind: "executed" }
  | { readonly kind: "disabled" }
  | { readonly kind: "missing" }
  | { readonly kind: "failed"; readonly error: Error };

export interface ExoCommandListOptions {
  /** Include commands whose `when` is currently false. Default false. */
  readonly includeDisabled?: boolean;
  /** Include `visibility: "internal"` commands. Default false. */
  readonly includeInternal?: boolean;
}

export interface ExoCommands {
  list(options?: ExoCommandListOptions): readonly ExoCommandDescriptor[];
  search(query: string, options?: Pick<ExoCommandListOptions, "includeInternal">): readonly ExoCommandSearchResult[];
  /** An exo never implements a feature itself: a button calls this. */
  execute(id: string, args?: ExoCommandArgs): Promise<ExoCommandResult>;
  /** Fires when commands are registered or removed (Mods). The context is reported through `state.context`. */
  onDidChange(listener: () => void): ExoDisposer;
  /** Display text of the effective shortcut (for example "Ctrl+S"), or null when unbound. */
  keybindingFor(id: string): string | null;
  /**
   * 1.1: an exo adds commands for its own screen (ids must start with "<exoId>."), so the palette and the shortcuts
   * reach them like any other command. The disposer removes them when the exo is taken down.
   */
  register(descriptor: ExoCommandDescriptor, handler: (args?: ExoCommandArgs) => void | Promise<void>): ExoDisposer;
}

// ------------------------------------------------------------------- state

export type ExoContextValue = boolean | string;
export type ExoContext = Readonly<Record<string, ExoContextValue>>;

export interface ExoContextKeys {
  get(key: string): ExoContextValue | undefined;
  snapshot(): ExoContext;
  /** Calls the listener with the current snapshot once, then on every change. */
  onDidChange(listener: (context: ExoContext) => void): ExoDisposer;
}

/** Read-only state. Anything that changes state does so by calling a command. */
export interface ExoState {
  readonly context: ExoContextKeys;
  /** 1.1: what an exo's screen shows. */
  readonly ui: ExoUiState;
}

// ---------------------------------------------------------------- ui state (1.1)

export interface ExoDocumentTab {
  readonly id: string;
  readonly title: string;
  readonly dirty: boolean;
  readonly active: boolean;
}

/** A command an exo can offer as a button or menu item. */
export interface ExoAction {
  readonly label: string;
  readonly command: string;
  readonly args?: ExoCommandArgs;
  readonly group?: string;
  /**
   * 1.6: the command asks for a name. An exo that draws `ExoFileTree.naming` adds `{ inline: "true" }` to the args and
   * the name is typed in the list; without it core asks in a dialog.
   */
  readonly asksName?: boolean;
}

/** 1.5: a piece of the status line that can be pressed. Core writes the words; an exo only draws them. */
export interface ExoStatusPart {
  readonly label: string;
  /** Tooltip. */
  readonly title?: string;
  /** Out of date: shown weaker. */
  readonly dim?: boolean;
  readonly action: ExoAction;
}

export interface ExoUiSnapshot {
  readonly documents: readonly ExoDocumentTab[];
  /** Workdesk › Project › document; a step with a command can be pressed. */
  readonly location: readonly { readonly label: string; readonly action?: ExoAction }[];
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly viewMode: "edit" | "source" | "preview" | "print";
  readonly saveStatus: string;
  readonly shelfName: string;
  /** Quotations that could not be resolved. */
  readonly attentionCount: number;
  /** The manuscript counter as one line of text; undefined without a document. */
  readonly manuscriptCount?: string;
  /** 1.5: the same in pressable parts: characters and 原稿用紙, pages, the Project. */
  readonly manuscriptCountParts?: readonly ExoStatusPart[];
  /** 1.4: the last problem or result core reported outside the save state ("" when none). */
  readonly notice?: string;
}

export interface ExoPanelRow {
  readonly id: string;
  readonly label: string;
  readonly detail?: string;
  /** Indent level (outline). */
  readonly depth?: number;
  readonly current?: boolean;
  readonly action?: ExoAction;
  /** 1.4: actions on this row (right click). `select` runs first, so that they act on it. */
  readonly menu?: readonly ExoAction[];
  readonly select?: ExoAction;
  /** 1.6: what this row is in `ExoPanelContent.tree`; absent on rows that are not files (registered Projects). */
  readonly file?: ExoFileRow;
  /** 1.6: the section (`ExoFileTree.sections`) this row stands under. */
  readonly section?: string;
}

/** 1.6: a file or folder. The row's `label` carries an open/closed mark; `name` does not. */
export interface ExoFileRow {
  readonly name: string;
  readonly kind: "folder" | "markdown" | "image" | "file";
  /** Project-relative, for the tooltip. */
  readonly path: string;
  /** Folders only. */
  readonly expanded?: boolean;
  /** What the file commands act on. */
  readonly selected: boolean;
  /** The document being edited. */
  readonly active: boolean;
  /** In words, to show. */
  readonly documentType?: string;
}

/** 1.6: a name being typed in the list. `commit` and `cancel` are commands; `commit` is run with `{ name }`. */
export interface ExoNaming {
  readonly mode: "rename" | "new-folder";
  /** The row being renamed, or the folder the new one goes into (null: the top). */
  readonly rowId: string | null;
  readonly label: string;
  readonly value: string;
  readonly commit: string;
  readonly cancel: string;
}

/** 1.6: what makes a list of rows a file tree. An exo that does not draw it can ignore it: `rows` is complete. */
export interface ExoFileTree {
  readonly label: string;
  /** Where the list is. `back` is there only when there is somewhere to go back to. */
  readonly location: { readonly label: string; readonly back?: ExoAction };
  readonly showAll: { readonly checked: boolean; readonly title: string; readonly action: ExoAction };
  /** Headings that fold; empty when the list is one piece. */
  readonly sections: readonly { readonly id: string; readonly label: string; readonly expanded: boolean; readonly toggle: ExoAction }[];
  readonly naming?: ExoNaming;
  /** Command run with `{ entryId, key }` for the keys in `keys`, pressed on a row. */
  readonly keyCommand: string;
  readonly keys: readonly string[];
}

/** 1.7: a setting shown in a panel. A change runs `action` with `{ value }` added; core validates and saves it. */
export interface ExoPanelField {
  readonly id: string;
  readonly label: string;
  readonly description?: string;
  readonly kind: "switch" | "select" | "number" | "text";
  /** A switch is "true" or "false". */
  readonly value: string;
  readonly options?: readonly { readonly value: string; readonly label: string }[];
  readonly min?: number;
  readonly max?: number;
  readonly step?: number;
  readonly action: ExoAction;
}

export interface ExoPanelContent {
  /** One line shown above the rows (empty state, note). */
  readonly message?: string;
  readonly rows: readonly ExoPanelRow[];
  readonly actions: readonly ExoAction[];
  /** 1.7: settings, in order, between the rows and the actions. */
  readonly fields?: readonly ExoPanelField[];
  /** A search box that runs this command with `{ query }`. */
  readonly search?: { readonly label: string; readonly command: string; readonly value: string };
  /** 1.6: the rows are files and folders. */
  readonly tree?: ExoFileTree;
}

/** 1.6: dragging rows of the file tree. Core fills the drag, so a document can also be dropped into the manuscript. */
export interface ExoFileDrag {
  /** On dragstart. */
  start(rowId: string, data: DataTransfer): void;
  /** What dropping on this folder (null: the top) would do, or null when it cannot be dropped there. */
  drop(folderId: string | null, data: DataTransfer): ExoAction | null;
  end(): void;
}

export interface ExoPanelInfo {
  /** Same ids as the panel slots, plus core views without a sidebar (outline, preflight, ...). */
  readonly id: string;
  readonly title: string;
}

export interface ExoUiState {
  snapshot(): ExoUiSnapshot;
  /** Panels that have content to draw, in display order (Mods add their views). */
  panels(): readonly ExoPanelInfo[];
  panel(id: string): ExoPanelContent;
  /** 1.6. */
  readonly fileDrag: ExoFileDrag;
  /** Source text of an open document (read only), for a pane that is not the focused one. */
  documentText(id: string): string | null;
  /** Actions for the floating context bar over the focused document (slot "context-bar"). */
  contextBar(): readonly ExoAction[];
  /** Actions of the right-click menu for what the caret or selection is on. */
  contextMenu(): readonly ExoAction[];
  /** Fires (coalesced) when anything above may have changed. */
  onDidChange(listener: () => void): ExoDisposer;
}

// ------------------------------------------------------------------- slots

/** Where a feature or Mod asked to be shown. An exo draws it where it likes; an undrawn slot stays reachable from the palette. */
export const EXO_SLOT_IDS = ["panel", "toolbar", "context-menu", "status", "center", "dialog", "context-bar"] as const;
export type ExoSlotId = typeof EXO_SLOT_IDS[number];

export interface ExoPanelSlot {
  /** View id, shared with core and Mod views (for example "library" or "mod.<modId>.<viewId>"). */
  readonly id: string;
  readonly title: string;
  /** Where core would put it by default. An exo may place it anywhere. */
  readonly defaultRegion: "primary" | "secondary";
}

export interface ExoSlots {
  /** Slots this protocol version can describe. */
  readonly supported: readonly ExoSlotId[];
  panels(): readonly ExoPanelSlot[];
  onDidChangePanels(listener: () => void): ExoDisposer;
}

// ----------------------------------------------------------------- toolkit

/** 1.3: "export" (export settings), "settings" and "mods" were added. */
export type ExoServiceViewId = "reviewer" | "export" | "settings" | "mods";

/** 1.3: an exo that shows core's service views its own way (natural: in their own windows). */
export interface ExoServiceViewPresenter {
  /** False: core shows the view as it does without a presenter. */
  open(view: ExoServiceViewId): Promise<boolean>;
  close(view: ExoServiceViewId): Promise<void>;
}

export type ExoDialogDeclaration =
  | {
    readonly kind: "confirm";
    readonly title: string;
    readonly message: string;
    readonly confirmLabel?: string;
    readonly cancelLabel?: string;
  };

export type ExoDialogResult = { readonly kind: "confirm"; readonly confirmed: boolean };

/** 1.2: a section the exo adds to core's settings panel while it is active. */
export interface ExoSettingsSection {
  readonly id: string;
  /** Shown in the list on the left and as the heading. */
  readonly label: string;
  /** Called each time the settings panel is made; the disposer when it goes away. */
  mount(host: HTMLElement): ExoDisposer;
}

/** Thrown (or used as a rejection) by a toolkit entry this core cannot serve yet. */
export class ExoUnsupportedError extends Error {
  public readonly feature: string;
  public constructor(feature: string) {
    super(`exo protocol: ${feature} is not supported by this core.`);
    this.name = "ExoUnsupportedError";
    this.feature = feature;
  }
}

export interface ExoToolkit {
  /** Hands the document editor (and its tabs state) a place to live. The returned disposer gives the editor back to core. */
  mountEditor(host: HTMLElement): ExoDisposer;
  /** Document preview / typeset view. Unsupported entries throw `ExoUnsupportedError`. */
  mountPreview(host: HTMLElement): ExoDisposer;
  /** 1.3: served. The content is made in `host.ownerDocument`, so `host` may be in a child window. */
  mountServiceView(id: ExoServiceViewId, host: HTMLElement): ExoDisposer;
  /** 1.3: the commands that open a service view go to the presenter until the disposer is called. */
  setServiceViewPresenter(presenter: ExoServiceViewPresenter): ExoDisposer;
  /** The one command palette every exo can reach. */
  openPalette(): void;
  showDialog(declaration: ExoDialogDeclaration): Promise<ExoDialogResult>;
  /** 1.8: hands core's backup status (cloud, words, send setting) a place in the exo's status line. */
  mountBackupStatus?(host: HTMLElement): ExoDisposer;
  /** 1.2: shown the next time the settings are opened. */
  addSettingsSection(section: ExoSettingsSection): ExoDisposer;
}

// ----------------------------------------------------------------- storage

/** 1.2: where an exo's files live. Core turns this into a folder; an exo never names a path. */
export type ExoStorageScope = "project" | "app";

/** `projectId` is the opaque id from `currentProject()`, so a late write still goes to the Project it was made for. */
export type ExoStorageLocation =
  | { readonly scope: "project"; readonly projectId: string }
  | { readonly scope: "app" };

export type ExoFileReadResult =
  | { readonly kind: "ok"; readonly text: string }
  | { readonly kind: "missing" }
  | { readonly kind: "no-project" }
  | { readonly kind: "error"; readonly message: string };

/** 1.2: a file the person picks in the system dialog. `extension` has no leading dot and ends with "json". */
export interface ExoUserFileRequest {
  readonly title: string;
  readonly extension: string;
}
export type ExoFileExportResult = "saved" | "cancelled" | "failed";

/** A small key-value store private to one exo. Values are JSON. Core decides where it lives. */
export interface ExoStorage {
  get<T = unknown>(key: string): T | undefined;
  /** Returns false when the value could not be stored. Never throws. */
  set(key: string, value: unknown): boolean;
  remove(key: string): void;
  /** 1.2: opaque id of the open Project, or null (Workdesk home or nothing open). */
  currentProject(): string | null;
  /** 1.2: fires when `currentProject()` changed. */
  onDidChangeProject(listener: (projectId: string | null) => void): ExoDisposer;
  /**
   * 1.2: text files private to this exo, in the Project (`scope: "project"`) or in the application's data.
   * `name` is a plain file name ("layout.json": lower case, digits, "-", ending ".json"). None of these throws.
   */
  readFile(location: ExoStorageLocation, name: string): Promise<ExoFileReadResult>;
  /** False when the file could not be written. */
  writeFile(location: ExoStorageLocation, name: string, text: string): Promise<boolean>;
  /** Renames a file that cannot be used to `<name>.broken-<date>.json`, keeping it. False when it could not. */
  quarantineFile(location: ExoStorageLocation, name: string): Promise<boolean>;
  /**
   * 1.2: core calls this and waits (for a few seconds at most) before the window closes or the app quits, so a
   * delayed save is not lost. A failure does not keep the window open.
   */
  onFlushRequest(flush: () => Promise<void>): ExoDisposer;
  /** 1.2: writes text to a file the person picks. The exo never learns where. */
  exportFile(request: ExoUserFileRequest & { readonly fileName: string; readonly text: string }): Promise<ExoFileExportResult>;
  /** 1.2: reads a file the person picks. */
  importFile(request: ExoUserFileRequest): Promise<ExoFileReadResult | { readonly kind: "cancelled" }>;
}

// ------------------------------------------------------------------- theme

export interface ExoThemeInfo {
  readonly id: string;
  readonly scheme: "light" | "dark";
}

/** Theme colors reach an exo as CSS variables; this only reports which theme is active. */
export interface ExoTheme {
  get(): ExoThemeInfo;
  onDidChange(listener: (theme: ExoThemeInfo) => void): ExoDisposer;
}

// ----------------------------------------------------------------- windows

export interface ExoWindowBounds {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * Child windows of the exo (served since 1.3). When `supported` is false every asynchronous method rejects with
 * `ExoUnsupportedError` and the others do nothing.
 */
export interface ExoWindows {
  readonly supported: boolean;
  /** `url` is the exo's own "exo/<exoId>/window.html", optionally with a query. An open id is focused. */
  open(request: { readonly id: string; readonly url: string; readonly bounds?: ExoWindowBounds }): Promise<void>;
  close(id: string): Promise<void>;
  /** "main" is the main window. */
  focus(id: string): Promise<void>;
  clampBounds(bounds: ExoWindowBounds): Promise<ExoWindowBounds>;
  /** Not called when core takes the children down with the main window (close, reload). */
  onDidClose(listener: (id: string) => void): ExoDisposer;
  /** 1.3: a child was moved or resized. */
  onDidChangeBounds(listener: (id: string, bounds: ExoWindowBounds) => void): ExoDisposer;
  /** 1.3: gives a child document core's styles, theme attributes and shortcuts. `close` closes that child. */
  adopt(doc: Document, options: { close(): void }): ExoDisposer;
  /** 1.3: colors of the window controls when the main window has no OS title bar (`#rrggbb`). */
  setTitleBar(colors: { readonly color: string; readonly symbolColor: string; readonly height?: number }): void;
}

// ---------------------------------------------------------------- protocol

export interface ExoProtocol {
  readonly version: string;
  /** The exo this protocol object was built for. Storage is namespaced by it. */
  readonly exoId: ExoId;
  readonly commands: ExoCommands;
  readonly state: ExoState;
  readonly slots: ExoSlots;
  readonly toolkit: ExoToolkit;
  readonly storage: ExoStorage;
  readonly theme: ExoTheme;
  readonly windows: ExoWindows;
}

/** What an exo returns from `activate` so core can take it down (switching, rescue). */
export type ExoDeactivate = () => void;

export interface ExoModule {
  /** Draw the whole screen into `root`. A thrown error (or rejection) sends core to rescue. */
  activate(exo: ExoProtocol, root: HTMLElement): void | ExoDeactivate | Promise<void | ExoDeactivate>;
}

// ----------------------------------------------------------------- version

export interface ExoProtocolVersion {
  readonly major: number;
  readonly minor: number;
}

export function parseExoProtocolVersion(value: string): ExoProtocolVersion | null {
  const match = /^(\d{1,4})\.(\d{1,4})$/u.exec(value.trim());
  return match === null ? null : { major: Number(match[1]), minor: Number(match[2]) };
}

/**
 * Does `version` satisfy `range`? Supported ranges: "1.0" (exactly that), "^1.0" (same major, minor at least 0).
 * Anything else (including an unparsable range or version) is incompatible, so rescue takes over.
 */
export function isExoProtocolCompatible(range: string, version: string = EXO_PROTOCOL_VERSION): boolean {
  const actual = parseExoProtocolVersion(version);
  if (actual === null) return false;
  const trimmed = range.trim();
  const caret = trimmed.startsWith("^");
  const wanted = parseExoProtocolVersion(caret ? trimmed.slice(1) : trimmed);
  if (wanted === null) return false;
  if (caret) return actual.major === wanted.major && actual.minor >= wanted.minor;
  return actual.major === wanted.major && actual.minor === wanted.minor;
}

export function isSelectableExoId(value: unknown): value is SelectableExoId {
  return typeof value === "string" && (SELECTABLE_EXO_IDS as readonly string[]).includes(value);
}
