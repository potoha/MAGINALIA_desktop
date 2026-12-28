/**
 * Main-process side of the theme feature (THM-08, THM-09).
 *
 * - `userData/themes/themes.json` holds the active theme id and the user's theme presets. Missing file: the
 *   paper theme and no presets. Corrupt file: renamed to `themes.json.corrupt-<stamp>` and treated as missing
 *   (the renderer is told, `notice: "quarantined"`). A file from a newer build is never overwritten.
 * - Writes are atomic (temporary file + rename, the settings panel's `writeFileAtomic`).
 * - Export / import go through the OS dialogs; the renderer never sends or receives a path. The imported file
 *   is size-checked before and during the read; its content is parsed in the renderer and validated again here
 *   when it is saved as part of themes.json.
 * - Every channel checks the sender (`isTrustedSender`); without it every request is refused (fail-closed).
 *
 * Electron is injected, so this file does not import it.
 */
import { open, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { KeyedSerialQueue, fileQueueKey, renameWithRetry, writeFileAtomic } from "../../../atomic-file";
import {
  THEME_EXPORT_CHANNEL,
  THEME_IMPORT_CHANNEL,
  THEME_LOAD_CHANNEL,
  THEME_SAVE_CHANNEL,
  type ThemeExportResult,
  type ThemeImportResult,
  type ThemeLoadResult,
  type ThemeSaveResult
} from "../shared/ipc-contract";
import {
  MAX_THEME_FILE_BYTES,
  PORTABLE_THEME_EXTENSION,
  THEMES_FILE_VERSION,
  THEMES_RELATIVE_PATH,
  parsePortableTheme,
  parseThemesFile,
  portableThemeFileName,
  serializeThemesFile,
  validateThemesFile
} from "../shared/theme-schema";

export interface ThemeInvokeEvent {
  readonly sender: object;
}

export interface ThemeIpcMainLike {
  handle(channel: string, listener: (event: ThemeInvokeEvent, ...args: unknown[]) => unknown): void;
  removeHandler(channel: string): void;
}

export interface ThemeFileDialogs {
  showOpen(event: ThemeInvokeEvent, options: { title: string; properties: ["openFile"]; filters: { name: string; extensions: string[] }[] }): Promise<{ canceled: boolean; filePaths: readonly string[] }>;
  showSave(event: ThemeInvokeEvent, options: { title: string; defaultPath: string; filters: { name: string; extensions: string[] }[] }): Promise<{ canceled: boolean; filePath?: string | undefined }>;
}

export interface ThemeElectronHost {
  readonly dialog: {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    showOpenDialog(...args: any[]): Promise<{ canceled: boolean; filePaths: string[] }>;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    showSaveDialog(...args: any[]): Promise<{ canceled: boolean; filePath?: string | undefined }>;
  };
  readonly BrowserWindow: {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    fromWebContents(webContents: any): unknown;
  };
}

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

const DEFAULT_FILE = Object.freeze({ version: THEMES_FILE_VERSION, activeThemeId: "builtin.paper", themes: Object.freeze([]) });

export interface ThemeStore {
  load(): Promise<ThemeLoadResult>;
  save(value: unknown): Promise<ThemeSaveResult>;
}

const THEMES_FILE_ACCESS = new KeyedSerialQueue();

export function createThemeStore(userDataPath: string, now: () => Date = () => new Date()): ThemeStore {
  const filePath = path.join(userDataPath, ...THEMES_RELATIVE_PATH.split("/"));

  async function quarantine(): Promise<void> {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const target = `${filePath}.corrupt-${stamp(now())}${attempt === 0 ? "" : `-${attempt}`}`;
      const exists = await stat(target).then(() => true, () => false);
      if (exists) continue;
      await renameWithRetry(filePath, target);
      return;
    }
    throw new Error("No free quarantine name for the corrupt themes file.");
  }

  async function readCurrent(): Promise<ThemeLoadResult> {
    let text: string;
    try {
      const info = await stat(filePath);
      if (!info.isFile() || info.size > MAX_THEME_FILE_BYTES) {
        await quarantine();
        return { kind: "ok", file: DEFAULT_FILE, notice: "quarantined" };
      }
      text = await readFile(filePath, "utf8");
    } catch (error) {
      if (isEnoent(error)) return { kind: "ok", file: DEFAULT_FILE };
      return { kind: "error", message: `テーマの設定を読み込めませんでした${codeOf(error)}。` };
    }
    const parsed = parseThemesFile(text);
    if (parsed.kind === "unsupported-version") return { kind: "unsupported-version", version: parsed.version };
    if (parsed.kind === "corrupt") {
      try {
        await quarantine();
      } catch (error) {
        return { kind: "error", message: `壊れたテーマの設定を退避できませんでした${codeOf(error)}。` };
      }
      return { kind: "ok", file: DEFAULT_FILE, notice: "quarantined" };
    }
    return parsed.dropped > 0 ? { kind: "ok", file: parsed.value, notice: "dropped" } : { kind: "ok", file: parsed.value };
  }

  const store: ThemeStore = {
    load: readCurrent,
    async save(value) {
      const file = validateThemesFile(value);
      if (file === null) return { kind: "error", message: "テーマの設定の内容が正しくないため保存しませんでした。" };
      // Never overwrite a file written by a newer build.
      try {
        const current = parseThemesFile(await readFile(filePath, "utf8"));
        if (current.kind === "unsupported-version") {
          return { kind: "error", message: "新しい版の MAGINALIA が作ったテーマの設定があるため、上書きしませんでした。" };
        }
      } catch (error) {
        if (!isEnoent(error)) return { kind: "error", message: `テーマの設定を確認できませんでした${codeOf(error)}。` };
      }
      try {
        await writeFileAtomic(filePath, serializeThemesFile(file));
        return { kind: "saved" };
      } catch (error) {
        return { kind: "error", message: `テーマの設定を保存できませんでした${codeOf(error)}。` };
      }
    }
  };
  // Review M-7: loads (which may set a corrupt file aside) and saves of one file run one at a time.
  return {
    load: () => THEMES_FILE_ACCESS.run(fileQueueKey(filePath), () => store.load()),
    save: (value) => THEMES_FILE_ACCESS.run(fileQueueKey(filePath), () => store.save(value))
  };
}

const INVALID_REQUEST = { kind: "error", message: "テーマの要求が正しくありません。" } as const;

export function createThemeFileHandlers(dialogs: ThemeFileDialogs) {
  const filters = [{ name: "MAGINALIA テーマ", extensions: ["json"] }];
  return {
    async exportTheme(event: ThemeInvokeEvent, request: unknown): Promise<ThemeExportResult> {
      if (typeof request !== "object" || request === null) return INVALID_REQUEST;
      const { suggestedName, text } = request as Record<string, unknown>;
      if (typeof suggestedName !== "string" || typeof text !== "string" || text.length > MAX_THEME_FILE_BYTES) return INVALID_REQUEST;
      const parsed = parsePortableTheme(text);
      if (parsed.kind !== "ok") return INVALID_REQUEST;
      // The base name is rebuilt here from the theme's own name; the renderer's suggestion is not trusted as a path.
      const result = await dialogs.showSave(event, { title: "テーマを書き出す", defaultPath: portableThemeFileName(parsed.value.name), filters });
      if (result.canceled || typeof result.filePath !== "string" || result.filePath.length === 0) return { kind: "cancelled" };
      try {
        await writeFileAtomic(result.filePath, text);
        return { kind: "saved" };
      } catch (error) {
        return { kind: "error", message: `テーマを書き出せませんでした${codeOf(error)}。` };
      }
    },
    async importTheme(event: ThemeInvokeEvent): Promise<ThemeImportResult> {
      const result = await dialogs.showOpen(event, { title: "テーマを読み込む", properties: ["openFile"], filters });
      const filePath = result.filePaths[0];
      if (result.canceled || typeof filePath !== "string") return { kind: "cancelled" };
      try {
        const info = await stat(filePath);
        if (!info.isFile()) return { kind: "error", message: "選んだ項目はファイルではありません。" };
        if (info.size > MAX_THEME_FILE_BYTES) return { kind: "error", message: "ファイルが大きすぎます。テーマのファイルではない可能性があります。" };
        const handle = await open(filePath, "r");
        try {
          const buffer = Buffer.alloc(MAX_THEME_FILE_BYTES + 1);
          const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
          if (bytesRead > MAX_THEME_FILE_BYTES) return { kind: "error", message: "ファイルが大きすぎます。テーマのファイルではない可能性があります。" };
          const base = path.basename(filePath);
          const name = base.endsWith(PORTABLE_THEME_EXTENSION) ? base.slice(0, -PORTABLE_THEME_EXTENSION.length) : base.replace(/\.json$/iu, "");
          return { kind: "picked", name, text: buffer.subarray(0, bytesRead).toString("utf8") };
        } finally {
          await handle.close();
        }
      } catch (error) {
        return { kind: "error", message: `テーマのファイルを読めませんでした${codeOf(error)}。` };
      }
    }
  };
}

export interface RegisterThemeMainOptions {
  readonly ipcMain: ThemeIpcMainLike;
  readonly getUserDataPath: () => string;
  readonly electron?: ThemeElectronHost;
  /** The application's `isLiveMainWindowSender`. Fail-closed when missing. */
  readonly isTrustedSender?: (sender: object) => boolean;
}

function guarded(
  isTrusted: ((sender: object) => boolean) | undefined,
  handler: (event: ThemeInvokeEvent, ...args: unknown[]) => unknown
): (event: ThemeInvokeEvent, ...args: unknown[]) => unknown {
  return (event, ...args) => {
    let trusted = false;
    try {
      trusted = isTrusted?.(event.sender) === true;
    } catch {
      trusted = false;
    }
    return trusted ? handler(event, ...args) : INVALID_REQUEST;
  };
}

/** Registers the theme channels; returns a disposer that removes them. */
export function registerThemeMain(options: RegisterThemeMainOptions): () => void {
  let store: ThemeStore | undefined;
  const getStore = (): ThemeStore => (store ??= createThemeStore(options.getUserDataPath()));
  const trusted = options.isTrustedSender;
  const channels = [THEME_LOAD_CHANNEL, THEME_SAVE_CHANNEL];
  options.ipcMain.handle(THEME_LOAD_CHANNEL, guarded(trusted, () => getStore().load()));
  options.ipcMain.handle(THEME_SAVE_CHANNEL, guarded(trusted, (_event, value) => getStore().save(value)));
  if (options.electron !== undefined) {
    const host = options.electron;
    const owner = (event: ThemeInvokeEvent): unknown => host.BrowserWindow.fromWebContents(event.sender);
    const files = createThemeFileHandlers({
      showOpen: (event, dialogOptions) => {
        const window = owner(event);
        return window === null || window === undefined ? host.dialog.showOpenDialog(dialogOptions) : host.dialog.showOpenDialog(window, dialogOptions);
      },
      showSave: (event, dialogOptions) => {
        const window = owner(event);
        return window === null || window === undefined ? host.dialog.showSaveDialog(dialogOptions) : host.dialog.showSaveDialog(window, dialogOptions);
      }
    });
    options.ipcMain.handle(THEME_EXPORT_CHANNEL, guarded(trusted, (event, request) => files.exportTheme(event, request)));
    options.ipcMain.handle(THEME_IMPORT_CHANNEL, guarded(trusted, (event) => files.importTheme(event)));
    channels.push(THEME_EXPORT_CHANNEL, THEME_IMPORT_CHANNEL);
  }
  return () => {
    for (const channel of channels) options.ipcMain.removeHandler(channel);
  };
}
