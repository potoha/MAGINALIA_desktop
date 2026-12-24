/**
 * Keeps the arrangement with the Project: saves changes a second after the last one, applies the Project's layout
 * when it opens, and starts with the default when there is none or the file cannot be used (design 6).
 *
 * A save is captured together with the Project it belongs to, and changes are only captured while the Project on
 * screen is the one whose layout was applied, so a late write never lands in another Project.
 */
import type { ExoDisposer, ExoStorage, ExoStorageLocation } from "@maginalia/exo-protocol";
import { createLayoutFile, layoutSignature, parseLayout, serializeLayout, windowsSignature, type ParsedLayout } from "./format";
import type { MissingPanel } from "./adjust";
import { BUNDLED_LAYOUTS } from "./bundled";
import { DEFAULT_LAYOUT_FILE, LAYOUT_FILE, type DockLayout, type LayoutFile, type WindowEntry } from "./types";

export const SAVE_DELAY_MS = 1000;
/** After a layout is applied the dock still settles (bottom pane limit, resize); that is not a change to save. */
export const SETTLE_MS = 300;

/** How long a panel may take to turn up (Mods load after the screen) before it is called missing. */
export const MISSING_NOTICE_MS = 3000;

const keptAs = (name: string): string => `元のファイルは ${name.replace(/\.json$/u, "")}.broken-日時.json に残しています`;
export const brokenMessage = (name: string): string => `配置のファイルが読めなかったので、既定の配置で開きました。${keptAs(name)}`;
export const tooNewMessage = (name: string): string => `新しい版の MAGINALIA で保存された配置なので、既定の配置で開きました。${keptAs(name)}`;
export const MESSAGE_KEPT = "配置のファイルを使えないため、既定の配置で開きました。このファイルは書き換えません";
export const MESSAGE_NOT_SAVED = "配置を保存できませんでした";
export const missingMessage = (missing: readonly MissingPanel[]): string => `見つからなかったパネル: ${missing.map((panel) => panel.title).join("、")}`;

export interface LayoutDock {
  /** The current arrangement, or null when it cannot be read. */
  capture(): DockLayout | null;
  /** Throws when dockview cannot restore it. */
  apply(dock: DockLayout): { readonly missing: readonly MissingPanel[] };
  /** The bundled 執筆. */
  reset(): void;
  panelIds(): readonly string[];
  onDidChange(listener: () => void): ExoDisposer;
}

/** The panel windows that go with the arrangement. Their changes are reported through the dock's `onDidChange`. */
export interface LayoutWindows {
  capture(): readonly WindowEntry[];
  /** Replaces the windows. A panel already in the dock stays there only. */
  apply(entries: readonly WindowEntry[]): { readonly missing: readonly MissingPanel[] };
}

/** Without child windows the entries are only carried from file to file. */
function carriedWindows(): LayoutWindows {
  let held: readonly WindowEntry[] = [];
  return { capture: () => held, apply(entries) { held = entries; return { missing: [] }; } };
}

export interface LayoutPersistenceDeps {
  readonly windows?: LayoutWindows;
  readonly storage: Pick<ExoStorage, "currentProject" | "onDidChangeProject" | "readFile" | "writeFile" | "quarantineFile">;
  readonly dock: LayoutDock;
  readonly notify: (message: string) => void;
  readonly scale?: () => "medium" | "large";
  /** After a layout was put on screen, with its name known. */
  readonly onDidApply?: () => void;
  readonly setTimer?: (run: () => void, ms: number) => unknown;
  readonly clearTimer?: (timer: unknown) => void;
}

export interface Replaced { readonly applied: boolean; readonly message?: string }
export interface NamedDock { readonly dock: DockLayout; readonly name: string; readonly windows?: readonly WindowEntry[] }

export interface LayoutPersistence {
  /** Loads the layout of what is open now. Resolves when it is applied. */
  start(): Promise<void>;
  /** Writes a waiting change at once. */
  flush(): Promise<void>;
  /** Name of the layout last applied ("" when it has none). Later changes to the arrangement keep it. */
  name(): string;
  /** What is on screen as a layout file, or null when it cannot be read. */
  current(name?: string): LayoutFile | null;
  /**
   * Puts another layout on screen because the person asked, and saves it for what is open. Not applied (and the old
   * arrangement stays) when dockview cannot restore it. `message`: something to tell (panels that are gone).
   */
  replace(next: NamedDock): Promise<Replaced>;
  /** Names what is on screen (it was just saved under that name). */
  rename(name: string): void;
  /** Goes back to the arrangement before the last `replace` or `resetToDefault`; false when there is none. */
  undo(): Promise<Replaced>;
  /** Applies the user's default layout, else the bundled 執筆 (and saves it for what is open). */
  resetToDefault(): Promise<Replaced>;
  dispose(): void;
}

const locationOf = (projectId: string | null): ExoStorageLocation => (projectId === null ? { scope: "app" } : { scope: "project", projectId });

export function createLayoutPersistence(deps: LayoutPersistenceDeps): LayoutPersistence {
  const { storage, dock, notify } = deps;
  const windows = deps.windows ?? carriedWindows();
  const setTimer = deps.setTimer ?? ((run, ms) => setTimeout(run, ms));
  const clearTimer = deps.clearTimer ?? ((timer) => clearTimeout(timer as ReturnType<typeof setTimeout>));

  /** The Project whose layout is on screen; undefined while loading, or when its file must not be overwritten. */
  let active: string | null | undefined;
  let baseline = "";
  /** The dock's size and its arrangement without proportions, when `baseline` was taken. */
  let measured = { size: "", shape: "" };
  let pending: { readonly location: ExoStorageLocation; readonly text: string } | null = null;
  let timer: unknown;
  let generation = 0;
  let disposed = false;
  let writes: Promise<unknown> = Promise.resolve();
  /** A layout applied without some panels: applied again if they turn up before anything was changed. */
  let waiting: { readonly layout: LayoutFile; readonly ids: readonly string[] } | null = null;
  let name = "";
  /** For `undo`. Forgotten when another Project opens. */
  let previous: NamedDock | null = null;
  let loading: Promise<void> = Promise.resolve();

  const signatureOf = (current: DockLayout, proportions = true): string => `${layoutSignature(current, proportions)}\n${windowsSignature(windows.capture())}`;
  const signature = (): string => {
    const current = dock.capture();
    return current === null ? "" : signatureOf(current);
  };
  const measure = (current: DockLayout): typeof measured => ({ size: `${current.grid.width}x${current.grid.height}`, shape: signatureOf(current, false) });
  /** The dock first: what it holds stays out of the windows. */
  const applyBoth = (layout: DockLayout, entries: readonly WindowEntry[]): readonly MissingPanel[] => {
    const first = dock.apply(layout).missing;
    const seen = new Set(first.map((panel) => panel.id));
    return [...first, ...windows.apply(entries).missing.filter((panel) => !seen.has(panel.id))];
  };
  const resetBoth = (): void => {
    dock.reset();
    windows.apply([]);
  };
  /** What is on screen now is what the file says (or what the default gave). */
  const settle = (): void => {
    baseline = signature();
    const current = dock.capture();
    if (current !== null) measured = measure(current);
  };
  const fileText = (current: DockLayout, scope: "project" | "app"): string =>
    serializeLayout(createLayoutFile(current, { name, scope, windows: windows.capture(), scale: deps.scale?.() ?? "medium", panelIds: dock.panelIds() }));

  function flush(): Promise<void> {
    if (timer !== undefined) clearTimer(timer);
    timer = undefined;
    const save = pending;
    pending = null;
    if (save !== null) {
      writes = writes.then(() => storage.writeFile(save.location, LAYOUT_FILE, save.text)).then((ok) => { if (ok === false) notify(MESSAGE_NOT_SAVED); });
    }
    return writes.then(() => undefined);
  }

  function changed(): void {
    if (disposed || active === undefined || storage.currentProject() !== active) return;
    if (waiting !== null && waiting.ids.every((id) => dock.panelIds().includes(id)) && signature() === baseline) {
      const { layout } = waiting;
      const project = active;
      waiting = null;
      // Restoring is not a change to save.
      active = undefined;
      try {
        applyBoth(layout.dock, layout.windows);
        settle();
      } catch (error: unknown) {
        console.warn("natural: the layout could not be restored", error);
        resetBoth();
        settle();
      }
      active = project;
      return;
    }
    const current = dock.capture();
    if (current === null) return;
    const next = signatureOf(current);
    if (next === baseline) return;
    const now = measure(current);
    // A resized window shifts the proportions a little; that is not something the person arranged.
    const resized = baseline !== "" && now.size !== measured.size && now.shape === measured.shape;
    measured = now;
    baseline = next;
    if (resized) return;
    waiting = null;
    pending = { location: locationOf(active), text: fileText(current, active === null ? "app" : "project") };
    if (timer !== undefined) clearTimer(timer);
    timer = setTimer(() => { timer = undefined; void flush(); }, SAVE_DELAY_MS);
  }

  /** Reads and checks one file. A file that cannot be used is set aside; `keep` says it could not be. */
  async function read(location: ExoStorageLocation, name: string): Promise<{ layout?: LayoutFile; keep?: boolean; message?: string }> {
    const result = await storage.readFile(location, name);
    if (result.kind === "missing") return {};
    if (result.kind !== "ok") return { keep: true, message: MESSAGE_KEPT };
    const parsed: ParsedLayout = parseLayout(result.text);
    if (parsed.kind === "ok") return { layout: parsed.layout };
    if (!await storage.quarantineFile(location, name)) return { keep: true, message: MESSAGE_KEPT };
    return { message: parsed.kind === "too-new" ? tooNewMessage(name) : brokenMessage(name) };
  }

  /** Applies a layout; a dockview failure sets the file aside like a broken one. */
  async function tryApply(layout: LayoutFile, location: ExoStorageLocation, name: string, current: () => boolean): Promise<{ applied: boolean; keep?: boolean; message?: string }> {
    try {
      const missing = applyBoth(layout.dock, layout.windows);
      if (missing.length === 0) return { applied: true };
      waiting = { layout, ids: missing.map((panel) => panel.id) };
      setTimer(() => {
        if (!current()) return;
        const known = new Set(dock.panelIds());
        const gone = missing.filter((panel) => !known.has(panel.id));
        if (gone.length > 0) notify(missingMessage(gone));
      }, MISSING_NOTICE_MS);
      return { applied: true };
    } catch (error: unknown) {
      console.warn("natural: the layout could not be restored", error);
      resetBoth();
      const kept = await storage.quarantineFile(location, name);
      if (!current()) return { applied: false };
      return kept ? { applied: false, message: brokenMessage(name) } : { applied: false, keep: true, message: MESSAGE_KEPT };
    }
  }

  /** The user's default, else the bundled 執筆. Returns a message when the default file could not be used. */
  async function applyDefault(current: () => boolean): Promise<string | undefined> {
    const app: ExoStorageLocation = { scope: "app" };
    const fallback = await read(app, DEFAULT_LAYOUT_FILE);
    if (!current()) return undefined;
    if (fallback.layout !== undefined) {
      ({ name } = fallback.layout);
      const result = await tryApply(fallback.layout, app, DEFAULT_LAYOUT_FILE, current);
      if (!result.applied && current()) name = BUNDLED_LAYOUTS.writing.name;
      return result.message;
    }
    name = BUNDLED_LAYOUTS.writing.name;
    resetBoth();
    return fallback.message;
  }

  async function load(projectId: string | null): Promise<void> {
    const mine = ++generation;
    const current = (): boolean => mine === generation && !disposed;
    active = undefined;
    waiting = null;
    previous = null;
    await writes;
    const location = locationOf(projectId);
    const own = await read(location, LAYOUT_FILE);
    if (!current()) return;
    let keep = own.keep === true;
    let message = own.message;
    let applied = false;
    if (own.layout !== undefined) {
      ({ name } = own.layout);
      const result = await tryApply(own.layout, location, LAYOUT_FILE, current);
      if (!current()) return;
      applied = result.applied;
      keep = result.keep === true;
      message = result.message;
    }
    if (!applied) {
      const other = await applyDefault(current);
      if (!current()) return;
      message ??= other;
    }
    if (message !== undefined) notify(message);
    deps.onDidApply?.();
    await new Promise<void>((resolve) => { setTimer(resolve, SETTLE_MS); });
    if (!current()) return;
    settle();
    active = keep ? undefined : projectId;
  }

  const begin = (projectId: string | null): Promise<void> => {
    loading = load(projectId);
    return loading;
  };
  /** Opening a Project comes first; what the person asked for follows. */
  async function settled(): Promise<void> {
    for (let seen: Promise<void> | null = null; seen !== loading;) {
      seen = loading;
      await seen.catch(() => undefined);
    }
  }
  /** Remembers what is on screen for `undo`; returns what puts the change into the file. */
  function replacing(): (done: boolean) => void {
    const before = dock.capture();
    const beforeName = name;
    const beforeWindows = windows.capture();
    const project = active;
    // The steps in between are not changes to save.
    active = undefined;
    waiting = null;
    return (done) => {
      active = project;
      if (!done) { name = beforeName; return; }
      previous = before === null ? null : { dock: before, name: beforeName, windows: beforeWindows };
      baseline = "";
      changed();
      deps.onDidApply?.();
    };
  }
  /** One request after another: a reset reads a file in between, and must not overtake or be overtaken. */
  let turn: Promise<unknown> = Promise.resolve();
  function inTurn(run: () => Promise<Replaced>): Promise<Replaced> {
    const mine = turn.then(run);
    turn = mine.catch(() => undefined);
    return mine;
  }
  async function replaceNow(next: NamedDock): Promise<Replaced> {
    await settled();
    if (disposed) return { applied: false };
    const before = dock.capture();
    const beforeWindows = windows.capture();
    const finish = replacing();
    try {
      const missing = applyBoth(next.dock, next.windows ?? []);
      name = next.name;
      finish(true);
      return { applied: true, ...(missing.length > 0 ? { message: missingMessage(missing) } : {}) };
    } catch (error: unknown) {
      console.warn("natural: the layout could not be restored", error);
      try {
        if (before === null) resetBoth(); else applyBoth(before, beforeWindows);
      } catch {
        resetBoth();
      }
      finish(false);
      return { applied: false };
    }
  }

  const offDock = dock.onDidChange(changed);
  const offProject = storage.onDidChangeProject((projectId) => {
    void flush();
    void begin(projectId).catch((error: unknown) => console.warn("natural: layout", error));
  });

  return {
    start: () => begin(storage.currentProject()),
    flush,
    name: () => name,
    current(as) {
      const current = dock.capture();
      return current === null ? null : createLayoutFile(current, { name: as ?? name, scope: "app", windows: windows.capture(), scale: deps.scale?.() ?? "medium", panelIds: dock.panelIds() });
    },
    replace: (next) => inTurn(() => replaceNow(next)),
    rename(next) {
      name = next;
      baseline = "";
      changed();
      deps.onDidApply?.();
    },
    undo: () => inTurn(async () => (previous === null ? { applied: false } : replaceNow(previous))),
    resetToDefault: () => inTurn(async () => {
      await settled();
      if (disposed) return { applied: false };
      const mine = generation;
      const still = (): boolean => mine === generation && !disposed;
      const finish = replacing();
      const message = await applyDefault(still);
      // Another Project opened meanwhile: its own layout is being applied.
      if (!still()) return { applied: false };
      finish(true);
      return { applied: true, ...(message === undefined ? {} : { message }) };
    }),
    dispose() {
      offDock();
      offProject();
      void flush();
      disposed = true;
    }
  };
}
