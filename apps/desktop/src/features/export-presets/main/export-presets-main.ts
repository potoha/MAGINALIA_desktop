/**
 * Main-process side of the export presets feature (0.2.4, EXP-06 / EXP-07).
 *
 * - The file is `<project>/.maginalia/export-presets.json`. The Project root is resolved here from the projectId
 *   (`documentWorkspaceService.resolveDocumentRoot`); the renderer never sends or receives a path.
 * - Missing file: no presets. Corrupt file: renamed to `export-presets.json.corrupt-<stamp>` and treated as
 *   missing (`notice: "quarantined"`). Nothing is deleted. A file from a newer build is never overwritten.
 * - Writes are atomic (temporary file + rename, the settings panel's `writeFileAtomic`).
 * - Every channel checks the sender; without `isTrustedSender` every request is refused (fail-closed).
 */
import { readFile, rename, stat } from "node:fs/promises";
import path from "node:path";
import { KeyedSerialQueue, writeFileAtomic } from "../../../atomic-file";
import {
  EXPORT_PRESETS_LOAD_CHANNEL,
  EXPORT_PRESETS_SAVE_CHANNEL,
  type ExportPresetsLoadResult,
  type ExportPresetsSaveResult
} from "../shared/ipc-contract";
import {
  EMPTY_EXPORT_PRESETS_FILE,
  EXPORT_PRESETS_RELATIVE_PATH,
  MAX_EXPORT_PRESETS_FILE_BYTES,
  parseExportPresetsFile,
  serializeExportPresetsFile,
  validateExportPresetsFile
} from "../shared/preset-schema";

export interface ExportPresetsInvokeEvent {
  readonly sender: object;
}

export interface ExportPresetsIpcMainLike {
  handle(channel: string, listener: (event: ExportPresetsInvokeEvent, ...args: unknown[]) => unknown): void;
  removeHandler(channel: string): void;
}

export type ResolveExportPresetsProjectRoot = (
  owner: object,
  projectId: string
) => Promise<{ readonly kind: "resolved"; readonly canonicalRoot: string } | { readonly kind: string }>;

function stamp(date: Date): string {
  return date.toISOString().replace(/[-:]/gu, "").replace(/\.\d{3}Z$/u, "Z");
}

/** Error code only: an OS message may contain the path. */
function codeOf(error: unknown): string {
  const code = typeof error === "object" && error !== null && "code" in error ? (error as { code: unknown }).code : undefined;
  return typeof code === "string" && /^[A-Z0-9_]{1,40}$/u.test(code) ? `（${code}）` : "";
}

function isEnoent(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && (error as { code: unknown }).code === "ENOENT";
}

export interface ExportPresetsStore {
  load(): Promise<ExportPresetsLoadResult>;
  save(value: unknown): Promise<ExportPresetsSaveResult>;
}

const EXPORT_PRESETS_FILE_ACCESS = new KeyedSerialQueue();

export function createExportPresetsStore(projectRoot: string, now: () => Date = () => new Date()): ExportPresetsStore {
  const filePath = path.join(projectRoot, ...EXPORT_PRESETS_RELATIVE_PATH.split("/"));

  async function quarantine(): Promise<void> {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const target = `${filePath}.corrupt-${stamp(now())}${attempt === 0 ? "" : `-${attempt}`}`;
      if (await stat(target).then(() => true, () => false)) continue;
      await rename(filePath, target);
      return;
    }
    throw new Error("No free quarantine name for the corrupt export presets file.");
  }

  const store: ExportPresetsStore = {
    async load() {
      let text: string;
      try {
        const info = await stat(filePath);
        if (!info.isFile() || info.size > MAX_EXPORT_PRESETS_FILE_BYTES) {
          await quarantine();
          return { kind: "ok", file: EMPTY_EXPORT_PRESETS_FILE, notice: "quarantined" };
        }
        text = await readFile(filePath, "utf8");
      } catch (error) {
        if (isEnoent(error)) return { kind: "ok", file: EMPTY_EXPORT_PRESETS_FILE };
        return { kind: "error", message: `書き出しプリセットを読み込めませんでした${codeOf(error)}。` };
      }
      const parsed = parseExportPresetsFile(text);
      if (parsed.kind === "unsupported-version") return { kind: "unsupported-version", version: parsed.version };
      if (parsed.kind === "corrupt") {
        try {
          await quarantine();
        } catch (error) {
          return { kind: "error", message: `壊れた書き出しプリセットのファイルを退避できませんでした${codeOf(error)}。` };
        }
        return { kind: "ok", file: EMPTY_EXPORT_PRESETS_FILE, notice: "quarantined" };
      }
      return parsed.dropped > 0 ? { kind: "ok", file: parsed.value, notice: "dropped" } : { kind: "ok", file: parsed.value };
    },
    async save(value) {
      const file = validateExportPresetsFile(value);
      if (file === null) return { kind: "error", message: "書き出しプリセットの内容が正しくないため保存しませんでした。" };
      try {
        const current = parseExportPresetsFile(await readFile(filePath, "utf8"));
        if (current.kind === "unsupported-version") {
          return { kind: "error", message: "新しい版の MAGINALIA が作った書き出しプリセットがあるため、上書きしませんでした。" };
        }
      } catch (error) {
        if (!isEnoent(error)) return { kind: "error", message: `書き出しプリセットを確認できませんでした${codeOf(error)}。` };
      }
      try {
        await writeFileAtomic(filePath, serializeExportPresetsFile(file));
        return { kind: "saved" };
      } catch (error) {
        return { kind: "error", message: `書き出しプリセットを保存できませんでした${codeOf(error)}。` };
      }
    }
  };
  // Review M-7: loads (which may set a corrupt file aside) and saves of one file run one at a time.
  return {
    load: () => EXPORT_PRESETS_FILE_ACCESS.run(filePath, () => store.load()),
    save: (value) => EXPORT_PRESETS_FILE_ACCESS.run(filePath, () => store.save(value))
  };
}

export interface RegisterExportPresetsMainOptions {
  readonly ipcMain: ExportPresetsIpcMainLike;
  readonly resolveProjectRoot: ResolveExportPresetsProjectRoot;
  /** The application's `isLiveMainWindowSender`. Without it, every request is refused. */
  readonly isTrustedSender?: (sender: object) => boolean;
  /** Test seam. */
  readonly createStore?: (projectRoot: string) => ExportPresetsStore;
}

const REFUSED = { kind: "error", message: "書き出しプリセットの要求が正しくありません。" } as const;

function projectIdOf(request: unknown): string | null {
  if (typeof request !== "object" || request === null) return null;
  const projectId = (request as { projectId?: unknown }).projectId;
  return typeof projectId === "string" && projectId.length > 0 && projectId.length <= 512 ? projectId : null;
}

export function createExportPresetsHandlers(options: Omit<RegisterExportPresetsMainOptions, "ipcMain">): {
  readonly load: (event: ExportPresetsInvokeEvent, request: unknown) => Promise<ExportPresetsLoadResult>;
  readonly save: (event: ExportPresetsInvokeEvent, request: unknown) => Promise<ExportPresetsSaveResult>;
} {
  const createStore = options.createStore ?? ((root: string) => createExportPresetsStore(root));
  const trusted = (event: ExportPresetsInvokeEvent): boolean => {
    try {
      return options.isTrustedSender?.(event.sender) === true;
    } catch {
      return false;
    }
  };
  async function rootFor(event: ExportPresetsInvokeEvent, projectId: string): Promise<string | null> {
    try {
      const resolved = await options.resolveProjectRoot(event.sender, projectId);
      if (resolved.kind === "resolved" && typeof (resolved as { canonicalRoot?: unknown }).canonicalRoot === "string") {
        return (resolved as { canonicalRoot: string }).canonicalRoot;
      }
    } catch {
      // an unresolvable project is simply unavailable
    }
    return null;
  }
  return {
    async load(event, request) {
      if (!trusted(event)) return REFUSED;
      const projectId = projectIdOf(request);
      if (projectId === null) return REFUSED;
      const root = await rootFor(event, projectId);
      return root === null ? { kind: "no-project" } : createStore(root).load();
    },
    async save(event, request) {
      if (!trusted(event)) return REFUSED;
      const projectId = projectIdOf(request);
      if (projectId === null) return REFUSED;
      const root = await rootFor(event, projectId);
      return root === null ? { kind: "no-project" } : createStore(root).save((request as { file?: unknown }).file);
    }
  };
}

/** The single call `main.ts` makes. */
export function registerExportPresetsMain(options: RegisterExportPresetsMainOptions): void {
  const handlers = createExportPresetsHandlers(options);
  options.ipcMain.removeHandler(EXPORT_PRESETS_LOAD_CHANNEL);
  options.ipcMain.removeHandler(EXPORT_PRESETS_SAVE_CHANNEL);
  options.ipcMain.handle(EXPORT_PRESETS_LOAD_CHANNEL, (event, request) => handlers.load(event, request));
  options.ipcMain.handle(EXPORT_PRESETS_SAVE_CHANNEL, (event, request) => handlers.save(event, request));
}
