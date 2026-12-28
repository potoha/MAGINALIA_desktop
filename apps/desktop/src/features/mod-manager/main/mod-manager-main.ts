/**
 * Main-process side of the MOD manager (0.2.17): list, turn on/off, install from a folder or ZIP, remove
 * (to the OS trash), and run formatting hooks for the renderer's export. The renderer never sends or
 * receives a path. Every channel checks the sender; without `isTrustedSender` every request is refused.
 *
 * Safety (D-MOD-01, PO decision 2026-12-08): a MOD runs in a separate utility process but with
 * the user's own rights, so installing shows a warning with the declared permissions and needs a yes.
 * Editor text and export hooks are refused unless the manifest declares them (mod-host.ts).
 */
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rm } from "node:fs/promises";
import { KeyedSerialQueue, fileQueueKey, renameWithRetry, writeFileAtomic } from "../../../atomic-file";
import * as path from "node:path";
import { isValidModId, type ModHostSnapshot, type ModManifest, type ModStatus, type ModTransformRun } from "../../../mod-host";
import {
  MOD_MANAGER_INSTALL_CHANNEL,
  MOD_MANAGER_LIST_CHANNEL,
  MOD_MANAGER_REMOVE_CHANNEL,
  MOD_MANAGER_RUN_TRANSFORMS_CHANNEL,
  MOD_MANAGER_SET_ENABLED_CHANNEL,
  type ModInstallSource,
  type ModManagerActionResult,
  type ModManagerListResult,
  type ModTransformsResult
} from "../shared/ipc-contract";
import { MOD_PERMISSION_LABELS, isModTransformStage, type ModTransformStage } from "../shared/mod-contract";
import { stageFolder, stageZip, type StagedPackage } from "./mod-package";

export const MOD_STATE_FILE = "mods-state.json";
/** mod-state.json read-modify-writes run one at a time per file (review M-4/M-7). */
const MOD_STATE_WRITES = new KeyedSerialQueue();
const MAX_TRANSFORM_INPUT_BYTES = 16 * 1024 * 1024;
const REFUSED: ModManagerActionResult = Object.freeze({ kind: "error", message: "MOD の操作の要求が正しくありません。" });

function normalizePathForCompare(value: string): string {
  const resolved = path.resolve(value);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

export interface ModManagerHost {
  readonly modsDirectory: string;
  snapshot(): ModHostSnapshot;
  reload(): Promise<ModHostSnapshot>;
  stopMod?(modId: string): Promise<void>;
  runTransforms(stage: ModTransformStage, input: unknown): Promise<ModTransformRun>;
}

export interface ModManagerInvokeEvent {
  readonly sender: object;
}

export interface ModManagerIpcMainLike {
  handle(channel: string, listener: (event: ModManagerInvokeEvent, ...args: unknown[]) => unknown): void;
  removeHandler(channel: string): void;
}

export interface ModInstallConfirmation {
  readonly manifest: ModManifest;
  /** The version already installed under the same id, or null for a new MOD. */
  readonly replacing: string | null;
}

/** OS-facing parts, injected so tests need no Electron. */
export interface ModManagerUi {
  pickPackage(event: ModManagerInvokeEvent, source: ModInstallSource): Promise<string | null>;
  confirmInstall(event: ModManagerInvokeEvent, confirmation: ModInstallConfirmation): Promise<boolean>;
  confirmRemove(event: ModManagerInvokeEvent, mod: ModStatus): Promise<boolean>;
  /** Move a directory to the OS trash (recoverable). */
  trash(directoryPath: string): Promise<void>;
}

export interface ModManagerOptions {
  readonly userDataPath: string;
  readonly host: ModManagerHost;
  readonly ui: ModManagerUi;
  readonly isTrustedSender?: (sender: object) => boolean;
}

interface ModStateFile {
  readonly schemaVersion: 1;
  readonly disabled: readonly string[];
}

/** userData/mods-state.json: which MODs the user turned off. Missing file: all on. Unreadable: throws. */
export function createModStateStore(userDataPath: string) {
  const file = path.join(path.resolve(userDataPath), MOD_STATE_FILE);
  const read = async (): Promise<ReadonlySet<string>> => {
    let raw: string;
    try {
      raw = await readFile(file, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return new Set();
      throw error;
    }
    const parsed = JSON.parse(raw) as Partial<ModStateFile>;
    if (parsed === null || typeof parsed !== "object" || parsed.schemaVersion !== 1 || !Array.isArray(parsed.disabled)
      || !parsed.disabled.every((id) => isValidModId(id))) {
      throw new Error(`${MOD_STATE_FILE} is not a valid MOD state file.`);
    }
    return new Set(parsed.disabled);
  };
  const write = async (disabled: ReadonlySet<string>): Promise<void> => {
    const state: ModStateFile = { schemaVersion: 1, disabled: [...disabled].sort() };
    await writeFileAtomic(file, `${JSON.stringify(state, null, 2)}\n`);
  };
  // One read-modify-write at a time per state file, so quick toggles never lose an update (review M-4/M-7).
  const update = (change: (disabled: Set<string>) => boolean): Promise<void> =>
    MOD_STATE_WRITES.run(fileQueueKey(file), async () => {
      const disabled = new Set(await read());
      if (change(disabled)) await write(disabled);
    });
  return {
    file,
    readDisabled: read,
    setEnabled(modId: string, enabled: boolean): Promise<void> {
      return update((disabled) => {
        if (enabled) disabled.delete(modId);
        else disabled.add(modId);
        return true;
      });
    },
    forget(modId: string): Promise<void> {
      return update((disabled) => disabled.delete(modId));
    }
  };
}

export type ModStateStore = ReturnType<typeof createModStateStore>;

/** The install confirmation text (Japanese UI). Exported for tests and the real-machine notes. */
export function describeInstallConfirmation(confirmation: ModInstallConfirmation): { readonly message: string; readonly detail: string } {
  const { manifest, replacing } = confirmation;
  const permissions = manifest.permissions ?? [];
  const lines = [
    replacing === null
      ? `「${manifest.name}」${manifest.version} を導入します。`
      : `「${manifest.name}」を ${replacing} から ${manifest.version} に入れ替えます（古い方はごみ箱へ移します）。`,
    "",
    "MOD はプログラムです。MAGINALIA とは別の処理として動きますが、あなたのパソコンの中のファイルを読んだり、",
    "ネットにつないだりできます。作った人を信頼できる MOD だけを導入してください。",
    "",
    permissions.length === 0
      ? "この MOD が MAGINALIA に求める権限: なし（コマンドの追加だけ）"
      : `この MOD が MAGINALIA に求める権限:\n${permissions.map((permission) => `・${MOD_PERMISSION_LABELS[permission]}`).join("\n")}`
  ];
  if (manifest.description !== undefined) lines.push("", `説明: ${manifest.description}`);
  return { message: replacing === null ? "MOD を導入しますか？" : "MOD を更新しますか？", detail: lines.join("\n") };
}

function modsOf(snapshot: ModHostSnapshot): readonly ModStatus[] {
  return snapshot.mods;
}

function field(request: unknown, name: string): unknown {
  return typeof request === "object" && request !== null ? (request as Record<string, unknown>)[name] : undefined;
}

export function createModManagerHandlers(options: ModManagerOptions & { readonly state: ModStateStore }) {
  const { host, ui, state } = options;
  const userData = path.resolve(options.userDataPath);
  const stagingRoot = path.join(userData, "mod-install-staging");
  let busy = false;

  const exclusive = async (run: () => Promise<ModManagerActionResult>): Promise<ModManagerActionResult> => {
    if (busy) return { kind: "error", message: "MOD の別の操作が終わるまで待ってください。" };
    busy = true;
    try {
      return await run();
    } finally {
      busy = false;
    }
  };

  const findMod = (modId: string): ModStatus | undefined => host.snapshot().mods.find((mod) => mod.id === modId);

  return {
    async list(): Promise<ModManagerListResult> {
      const snapshot = host.snapshot();
      return { kind: "ok", mods: modsOf(snapshot), ...(snapshot.error === undefined ? {} : { error: snapshot.error }) };
    },

    setEnabled(request: unknown): Promise<ModManagerActionResult> {
      const modId = field(request, "modId");
      const enabled = field(request, "enabled");
      if (!isValidModId(modId) || typeof enabled !== "boolean") return Promise.resolve(REFUSED);
      return exclusive(async () => {
        const mod = findMod(modId);
        if (mod === undefined) return { kind: "error", message: "その MOD は見つかりません。" };
        try {
          await state.setEnabled(modId, enabled);
        } catch {
          return { kind: "error", message: "MOD の有効・無効の設定を保存できませんでした。" };
        }
        const snapshot = await host.reload();
        const after = snapshot.mods.find((entry) => entry.id === modId);
        const name = mod.name ?? modId;
        const message = !enabled
          ? `「${name}」を無効にしました。`
          : after?.state === "active"
          ? `「${name}」を有効にしました。`
          : `「${name}」を有効にしましたが、起動できませんでした: ${after?.error ?? "原因不明"}`;
        return { kind: "done", message, mods: modsOf(snapshot) };
      });
    },

    install(event: ModManagerInvokeEvent, request: unknown): Promise<ModManagerActionResult> {
      const source = field(request, "source");
      if (source !== "folder" && source !== "zip") return Promise.resolve(REFUSED);
      return exclusive(async () => {
        const picked = await ui.pickPackage(event, source);
        if (picked === null) return { kind: "cancelled" };
        await mkdir(stagingRoot, { recursive: true });
        const staging = path.join(stagingRoot, `install-${process.pid}-${randomUUID()}`);
        try {
          const staged: StagedPackage = source === "folder" ? await stageFolder(picked, staging) : await stageZip(picked, staging);
          if (staged.kind === "invalid") return { kind: "error", message: staged.message };
          const manifest = staged.manifest;
          const existing = findMod(manifest.id);
          const target = path.join(host.modsDirectory, manifest.id);
          const normalizedPicked = normalizePathForCompare(picked);
          const normalizedTarget = normalizePathForCompare(target);
          const normalizedModsDir = normalizePathForCompare(host.modsDirectory);
          if (normalizedPicked === normalizedTarget || normalizedPicked.startsWith(`${normalizedModsDir}${path.sep}`)) {
            return { kind: "error", message: "すでに Mods フォルダの中にある MOD は導入し直せません。再読み込みを使ってください。" };
          }
          const confirmed = await ui.confirmInstall(event, { manifest, replacing: existing?.version ?? null });
          if (!confirmed) return { kind: "cancelled" };
          await mkdir(host.modsDirectory, { recursive: true });
          // A folder with the same name but no valid MOD in it (for example a broken copy) is replaced too.
          const previous = existing !== undefined
            ? path.join(host.modsDirectory, existing.directoryName)
            : host.snapshot().mods.some((mod) => mod.directoryName === manifest.id) ? target : undefined;
          // Stop the running MOD worker before replacing its directory so Windows releases file handles.
          if (previous !== undefined) await host.stopMod?.(manifest.id).catch(() => undefined);
          // Review M-4: the old folder is first set aside in the staging folder (a rename, so nothing is
          // copied or deleted), and goes to the trash only after the new MOD is in place. If placing the
          // new MOD fails, the old folder is put back, so "the Mods folder is unchanged" stays true. If the
          // trash refuses it afterwards, it stays in the staging folder rather than being deleted.
          let setAside: string | undefined;
          if (previous !== undefined) {
            setAside = `${staging}-previous`;
            await renameWithRetry(previous, setAside);
          }
          try {
            await renameWithRetry(staging, target);
          } catch (error) {
            if (setAside !== undefined && previous !== undefined) await renameWithRetry(setAside, previous).catch(() => undefined);
            throw error;
          }
          if (setAside !== undefined) {
            const aside = setAside;
            await ui.trash(aside).catch(() => undefined);
          }
          const snapshot = await host.reload();
          const after = snapshot.mods.find((mod) => mod.id === manifest.id);
          const message = after?.state === "active"
            ? `「${manifest.name}」${manifest.version} を導入しました。`
            : after?.state === "disabled"
            ? `「${manifest.name}」${manifest.version} を導入しました（無効のままです）。`
            : `「${manifest.name}」を導入しましたが、起動できませんでした: ${after?.error ?? "原因不明"}`;
          return { kind: "done", message, mods: modsOf(snapshot) };
        } catch {
          return { kind: "error", message: "MOD を導入できませんでした。Mods フォルダは変わっていません。" };
        } finally {
          await rm(staging, { recursive: true, force: true }).catch(() => undefined);
        }
      });
    },

    remove(event: ModManagerInvokeEvent, request: unknown): Promise<ModManagerActionResult> {
      const modId = field(request, "modId");
      if (!isValidModId(modId)) return Promise.resolve(REFUSED);
      return exclusive(async () => {
        const mod = findMod(modId);
        if (mod === undefined) return { kind: "error", message: "その MOD は見つかりません。" };
        const confirmed = await ui.confirmRemove(event, mod);
        if (!confirmed) return { kind: "cancelled" };
        await host.stopMod?.(modId).catch(() => undefined);
        const directory = path.join(host.modsDirectory, mod.directoryName);
        try {
          await ui.trash(directory);
        } catch {
          return { kind: "error", message: "MOD をごみ箱へ移せませんでした。" };
        }
        await state.forget(modId).catch(() => undefined);
        const snapshot = await host.reload();
        return { kind: "done", message: `「${mod.name ?? modId}」をごみ箱へ移しました。`, mods: modsOf(snapshot) };
      });
    },

    async runTransforms(request: unknown): Promise<ModTransformsResult> {
      const stage = field(request, "stage");
      const input = field(request, "input");
      if (!isModTransformStage(stage) || typeof input !== "object" || input === null) {
        return { kind: "error", message: "The MOD hook request was invalid." };
      }
      let size = 0;
      try {
        size = JSON.stringify(input).length;
      } catch {
        return { kind: "error", message: "The MOD hook request was invalid." };
      }
      if (size > MAX_TRANSFORM_INPUT_BYTES) return { kind: "error", message: "The document is too large for MOD hooks." };
      const run = await host.runTransforms(stage, input);
      return {
        kind: "ok",
        output: run.output,
        applied: run.applied,
        failures: run.failures.map((failure) => ({ modId: failure.modId, message: failure.message }))
      };
    }
  };
}

export interface ModManagerElectronHost {
  readonly dialog: {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    showOpenDialog(...args: any[]): Promise<{ canceled: boolean; filePaths: string[] }>;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    showMessageBox(...args: any[]): Promise<{ response: number }>;
  };
  readonly BrowserWindow: {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    fromWebContents(webContents: any): unknown;
  };
  readonly shell: { trashItem(path: string): Promise<void> };
}

export function electronModManagerUi(electron: ModManagerElectronHost): ModManagerUi {
  const ownerOf = (event: ModManagerInvokeEvent): unknown => electron.BrowserWindow.fromWebContents(event.sender) ?? undefined;
  const open = (event: ModManagerInvokeEvent, options: unknown) => {
    const owner = ownerOf(event);
    return owner === undefined ? electron.dialog.showOpenDialog(options) : electron.dialog.showOpenDialog(owner, options);
  };
  const box = (event: ModManagerInvokeEvent, options: unknown) => {
    const owner = ownerOf(event);
    return owner === undefined ? electron.dialog.showMessageBox(options) : electron.dialog.showMessageBox(owner, options);
  };
  return {
    async pickPackage(event, source) {
      const result = await open(event, source === "folder"
        ? { title: "導入する MOD のフォルダを選ぶ", properties: ["openDirectory"] }
        : { title: "導入する MOD の ZIP を選ぶ", properties: ["openFile"], filters: [{ name: "MOD（ZIP）", extensions: ["zip"] }] });
      return result.canceled || result.filePaths.length !== 1 ? null : result.filePaths[0]!;
    },
    async confirmInstall(event, confirmation) {
      const text = describeInstallConfirmation(confirmation);
      const result = await box(event, {
        type: "warning",
        title: "MOD の導入",
        message: text.message,
        detail: text.detail,
        buttons: [confirmation.replacing === null ? "導入する" : "更新する", "やめる"],
        defaultId: 1,
        cancelId: 1,
        noLink: true
      });
      return result.response === 0;
    },
    async confirmRemove(event, mod) {
      const result = await box(event, {
        type: "question",
        title: "MOD の削除",
        message: `「${mod.name ?? mod.directoryName}」を削除しますか？`,
        detail: "MOD のフォルダをごみ箱へ移します。ごみ箱から戻せば元に戻ります。MOD が保存したデータ（mod-data）は残します。",
        buttons: ["ごみ箱へ移す", "やめる"],
        defaultId: 1,
        cancelId: 1,
        noLink: true
      });
      return result.response === 0;
    },
    trash: (directoryPath) => electron.shell.trashItem(directoryPath)
  };
}

export interface RegisterModManagerMainOptions extends ModManagerOptions {
  readonly ipcMain: ModManagerIpcMainLike;
  readonly state: ModStateStore;
}

/** The single call main.ts makes. Returns a disposer. */
export function registerModManagerMain(options: RegisterModManagerMainOptions): () => void {
  const handlers = createModManagerHandlers(options);
  const trusted = (event: ModManagerInvokeEvent): boolean => options.isTrustedSender?.(event.sender) === true;
  const refusedList: ModManagerListResult = { kind: "error", message: "MOD の一覧を読めませんでした。" };
  options.ipcMain.handle(MOD_MANAGER_LIST_CHANNEL, (event) => trusted(event) ? handlers.list() : refusedList);
  options.ipcMain.handle(MOD_MANAGER_SET_ENABLED_CHANNEL, (event, request) => trusted(event) ? handlers.setEnabled(request) : REFUSED);
  options.ipcMain.handle(MOD_MANAGER_INSTALL_CHANNEL, (event, request) => trusted(event) ? handlers.install(event, request) : REFUSED);
  options.ipcMain.handle(MOD_MANAGER_REMOVE_CHANNEL, (event, request) => trusted(event) ? handlers.remove(event, request) : REFUSED);
  options.ipcMain.handle(MOD_MANAGER_RUN_TRANSFORMS_CHANNEL, (event, request) => trusted(event)
    ? handlers.runTransforms(request)
    : { kind: "error", message: "The MOD hook request was refused." });
  return () => {
    for (const channel of [MOD_MANAGER_LIST_CHANNEL, MOD_MANAGER_SET_ENABLED_CHANNEL, MOD_MANAGER_INSTALL_CHANNEL, MOD_MANAGER_REMOVE_CHANNEL, MOD_MANAGER_RUN_TRANSFORMS_CHANNEL]) {
      options.ipcMain.removeHandler(channel);
    }
  };
}
