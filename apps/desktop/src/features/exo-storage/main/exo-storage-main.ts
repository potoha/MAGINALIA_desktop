/**
 * Main-process side of the exo file storage (exo protocol 1.2).
 *
 * - Folders are decided here: `<project>/.maginalia/exo/<exoId>/` (the Project root is resolved from the opaque
 *   projectId) and `<userData>/exo/<exoId>/`. The renderer sends a plain file name, never a path.
 * - A window has one open Project at a time, so the root of a Project it has used is remembered: a debounced save
 *   that arrives after the window switched Projects still goes to the Project it was made for.
 * - Writes are atomic. Symlinked folders or files are refused. A file is never deleted; `quarantine` renames it.
 * - Every channel checks the sender; without `isTrustedSender` every request is refused (fail-closed).
 */
import { lstat, readFile, realpath, rename, stat } from "node:fs/promises";
import path from "node:path";
import { KeyedSerialQueue, writeFileAtomic } from "../../../atomic-file";
import {
  EXO_STORAGE_EXPORT_CHANNEL,
  EXO_STORAGE_IMPORT_CHANNEL,
  EXO_STORAGE_QUARANTINE_CHANNEL,
  EXO_STORAGE_READ_CHANNEL,
  EXO_STORAGE_WRITE_CHANNEL,
  MAX_EXO_FILE_BYTES,
  type ExoStorageDone,
  type ExoStorageExportResult,
  type ExoStorageImportResult,
  type ExoStorageReadResult
} from "../shared/ipc-contract";

export interface ExoStorageInvokeEvent {
  readonly sender: object;
}

export interface ExoStorageIpcMainLike {
  handle(channel: string, listener: (event: ExoStorageInvokeEvent, ...args: unknown[]) => unknown): void;
  removeHandler(channel: string): void;
}

/** The parts of Electron's dialog used here; the owner window is looked up from the sender. */
export interface ExoStorageElectronLike {
  readonly dialog: {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Electron's overloads
    showOpenDialog(...args: any[]): Promise<{ canceled: boolean; filePaths: string[] }>;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Electron's overloads
    showSaveDialog(...args: any[]): Promise<{ canceled: boolean; filePath?: string | undefined }>;
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Electron's WebContents
  readonly BrowserWindow: { fromWebContents(sender: any): unknown };
}

export interface RegisterExoStorageMainOptions {
  readonly ipcMain: ExoStorageIpcMainLike;
  readonly getUserDataPath: () => string;
  readonly resolveProjectRoot: (owner: object, projectId: string) => Promise<{ readonly kind: string }>;
  /** The application's `isLiveMainWindowSender`. Without it, every request is refused. */
  readonly isTrustedSender?: (sender: object) => boolean;
  readonly now?: () => Date;
  /** Without it, files cannot be exported or imported. */
  readonly electron?: ExoStorageElectronLike;
}

const EXO_IDS = new Set(["classic", "natural", "simple", "rescue"]);
/** Plain lower-case names only: no separators, no leading dot, no "..", nothing Windows treats specially. */
const FILE_NAME = /^[a-z0-9][a-z0-9-]{0,63}\.json$/u;
const RESERVED = /^(?:con|prn|aux|nul|com\d|lpt\d)\.json$/u;

export const isExoFileName = (value: unknown): value is string =>
  typeof value === "string" && FILE_NAME.test(value) && !RESERVED.test(value);

const USER_FILE_EXTENSION = /^(?:[a-z0-9-]{1,40}\.)?json$/u;
/** A suggestion for the save dialog only: whatever cannot be in a Windows file name becomes "_". */
const suggestedName = (value: string): string =>
  value.replace(/[\u0000-\u001f<>:"/\\|?*]/gu, "_").replace(/^[. ]+|[. ]+$/gu, "").slice(0, 80) || "layout";

const isEnoent = (error: unknown): boolean =>
  typeof error === "object" && error !== null && "code" in error && (error as { code: unknown }).code === "ENOENT";

interface Target {
  readonly file: string;
  /** The folders below the base that must be real directories when they exist. */
  readonly folders: readonly string[];
}

/** "missing": not there yet. Throws for a symlink or a wrong kind of entry. */
async function kindOf(entry: string, expected: "directory" | "file"): Promise<"present" | "missing"> {
  let info;
  try {
    info = await lstat(entry);
  } catch (error: unknown) {
    if (isEnoent(error)) return "missing";
    throw error;
  }
  if (info.isSymbolicLink() || !(expected === "directory" ? info.isDirectory() : info.isFile())) {
    throw new Error("unsafe exo storage entry");
  }
  return "present";
}

export function createExoStorageHandlers(options: Omit<RegisterExoStorageMainOptions, "ipcMain">): {
  readonly read: (event: ExoStorageInvokeEvent, request: unknown) => Promise<ExoStorageReadResult>;
  readonly write: (event: ExoStorageInvokeEvent, request: unknown) => Promise<ExoStorageDone>;
  readonly quarantine: (event: ExoStorageInvokeEvent, request: unknown) => Promise<ExoStorageDone>;
  readonly exportFile: (event: ExoStorageInvokeEvent, request: unknown) => Promise<ExoStorageExportResult>;
  readonly importFile: (event: ExoStorageInvokeEvent, request: unknown) => Promise<ExoStorageImportResult>;
} {
  const queue = new KeyedSerialQueue();
  const roots = new WeakMap<object, Map<string, string>>();
  const now = options.now ?? (() => new Date());

  const trusted = (event: ExoStorageInvokeEvent): boolean => {
    try {
      return options.isTrustedSender?.(event.sender) === true;
    } catch {
      return false;
    }
  };

  async function projectRoot(owner: object, projectId: string): Promise<string | null> {
    let known = roots.get(owner);
    try {
      const resolved = await options.resolveProjectRoot(owner, projectId);
      const root = (resolved as { canonicalRoot?: unknown }).canonicalRoot;
      if (resolved.kind === "resolved" && typeof root === "string") {
        if (known === undefined) roots.set(owner, known = new Map());
        known.set(projectId, root);
        return root;
      }
    } catch {
      // fall through to the remembered root
    }
    const remembered = known?.get(projectId);
    if (remembered === undefined) return null;
    try {
      // Only the very same folder: moved or replaced means unavailable.
      return await realpath(remembered) === remembered && (await lstat(remembered)).isDirectory() ? remembered : null;
    } catch {
      return null;
    }
  }

  type Resolved = Target | "refused" | "no-project";
  async function targetOf(event: ExoStorageInvokeEvent, request: unknown): Promise<Resolved> {
    if (!trusted(event) || typeof request !== "object" || request === null) return "refused";
    const { exoId, location, name } = request as { exoId?: unknown; location?: unknown; name?: unknown };
    if (typeof exoId !== "string" || !EXO_IDS.has(exoId) || !isExoFileName(name)) return "refused";
    if (typeof location !== "object" || location === null) return "refused";
    const { scope, projectId } = location as { scope?: unknown; projectId?: unknown };
    let base: string;
    let segments: readonly string[];
    if (scope === "app") {
      base = options.getUserDataPath();
      segments = ["exo", exoId];
    } else if (scope === "project" && typeof projectId === "string" && projectId.length > 0 && projectId.length <= 512) {
      const root = await projectRoot(event.sender, projectId);
      if (root === null) return "no-project";
      base = root;
      segments = [".maginalia", "exo", exoId];
    } else {
      return "refused";
    }
    const folders = segments.map((_segment, index) => path.join(base, ...segments.slice(0, index + 1)));
    return { file: path.join(folders[folders.length - 1]!, name), folders };
  }

  async function presentFile(target: Target): Promise<boolean> {
    for (const folder of target.folders) if (await kindOf(folder, "directory") === "missing") return false;
    return await kindOf(target.file, "file") === "present";
  }

  function userFile(event: ExoStorageInvokeEvent, request: unknown): { title: string; extension: string; fileName: string; text: string } | null {
    if (!trusted(event) || typeof request !== "object" || request === null) return null;
    const { title, extension, fileName = "", text = "" } = request as Record<string, unknown>;
    if (typeof title !== "string" || title.length > 200 || typeof extension !== "string" || !USER_FILE_EXTENSION.test(extension)) return null;
    if (typeof fileName !== "string" || typeof text !== "string" || Buffer.byteLength(text, "utf8") > MAX_EXO_FILE_BYTES) return null;
    return { title, extension, fileName, text };
  }
  const filters = [{ name: "JSON", extensions: ["json"] }];

  return {
    async exportFile(event, request) {
      const file = userFile(event, request);
      if (file === null || options.electron === undefined) return "failed";
      const { dialog, BrowserWindow } = options.electron;
      try {
        const settings = { title: file.title, defaultPath: `${suggestedName(file.fileName)}.${file.extension}`, filters };
        const owner = BrowserWindow.fromWebContents(event.sender);
        const chosen = await (owner === null || owner === undefined ? dialog.showSaveDialog(settings) : dialog.showSaveDialog(owner, settings));
        if (chosen.canceled || chosen.filePath === undefined || chosen.filePath === "") return "cancelled";
        await writeFileAtomic(chosen.filePath, file.text);
        return "saved";
      } catch {
        return "failed";
      }
    },
    async importFile(event, request) {
      const failed = { kind: "error", message: "ファイルを読み込めませんでした。" } as const;
      const file = userFile(event, request);
      if (file === null || options.electron === undefined) return failed;
      const { dialog, BrowserWindow } = options.electron;
      try {
        const settings = { title: file.title, properties: ["openFile"], filters };
        const owner = BrowserWindow.fromWebContents(event.sender);
        const chosen = await (owner === null || owner === undefined ? dialog.showOpenDialog(settings) : dialog.showOpenDialog(owner, settings));
        const picked = chosen.filePaths[0];
        if (chosen.canceled || picked === undefined) return { kind: "cancelled" };
        if ((await stat(picked)).size > MAX_EXO_FILE_BYTES) return { kind: "error", message: "ファイルが大きすぎます。" };
        return { kind: "ok", text: await readFile(picked, "utf8") };
      } catch {
        return failed;
      }
    },
    async read(event, request) {
      const target = await targetOf(event, request);
      if (target === "no-project") return { kind: "no-project" };
      if (target === "refused") return { kind: "error", message: "画面の保存ファイルの要求が正しくありません。" };
      return queue.run(target.file, async (): Promise<ExoStorageReadResult> => {
        try {
          if (!await presentFile(target)) return { kind: "missing" };
          // Too large to be ours: handed over as unreadable text, so the exo sets it aside like any broken file.
          if ((await lstat(target.file)).size > MAX_EXO_FILE_BYTES) return { kind: "ok", text: "" };
          return { kind: "ok", text: await readFile(target.file, "utf8") };
        } catch {
          return { kind: "error", message: "画面の保存ファイルを読み込めませんでした。" };
        }
      });
    },
    async write(event, request) {
      const target = await targetOf(event, request);
      const text = (request as { text?: unknown } | null)?.text;
      if (typeof target === "string" || typeof text !== "string" || Buffer.byteLength(text, "utf8") > MAX_EXO_FILE_BYTES) return { ok: false };
      return queue.run(target.file, async (): Promise<ExoStorageDone> => {
        try {
          await presentFile(target);
          await writeFileAtomic(target.file, text);
          return { ok: true };
        } catch {
          return { ok: false };
        }
      });
    },
    async quarantine(event, request) {
      const target = await targetOf(event, request);
      if (typeof target === "string") return { ok: false };
      return queue.run(target.file, async (): Promise<ExoStorageDone> => {
        try {
          if (!await presentFile(target)) return { ok: false };
          const stamp = now().toISOString().replace(/[-:]/gu, "").replace(/\.\d{3}Z$/u, "Z");
          const stem = target.file.slice(0, -".json".length);
          for (let attempt = 0; attempt < 100; attempt += 1) {
            const kept = `${stem}.broken-${stamp}${attempt === 0 ? "" : `-${attempt}`}.json`;
            if (await lstat(kept).then(() => true, () => false)) continue;
            await rename(target.file, kept);
            return { ok: true };
          }
          return { ok: false };
        } catch {
          return { ok: false };
        }
      });
    }
  };
}

/** The single call `main.ts` makes. */
export function registerExoStorageMain(options: RegisterExoStorageMainOptions): void {
  const handlers = createExoStorageHandlers(options);
  const channels = [
    [EXO_STORAGE_READ_CHANNEL, handlers.read],
    [EXO_STORAGE_WRITE_CHANNEL, handlers.write],
    [EXO_STORAGE_QUARANTINE_CHANNEL, handlers.quarantine],
    [EXO_STORAGE_EXPORT_CHANNEL, handlers.exportFile],
    [EXO_STORAGE_IMPORT_CHANNEL, handlers.importFile]
  ] as const;
  for (const [channel, handler] of channels) {
    options.ipcMain.removeHandler(channel);
    options.ipcMain.handle(channel, (event, request) => handler(event, request));
  }
}
