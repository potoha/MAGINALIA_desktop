/**
 * Main-side file dialogs for keybind.json export / import (U9, SET-15).
 *
 * The renderer never supplies or receives a path: the path comes only from the OS dialog and stays here.
 * - pick: the chosen file is `stat`ed BEFORE it is read and refused when it is not a regular file or is
 *   larger than the limit; the read itself is bounded by the same limit (a file that grows after `stat`
 *   is not read in full). The renderer parser checks the length again, but only after the text crossed IPC.
 * - save: the request is validated here as well (fixed base name, string text within the limit).
 *
 * Electron is injected (`SettingsFileDialogs`), so this file never imports it (boundary-tested).
 */
import { open, stat } from "node:fs/promises";
import path from "node:path";
import {
  SETTINGS_PANEL_KEYBIND_FILE_MAX_BYTES,
  SETTINGS_PANEL_KEYBIND_FILE_NAME,
  type SettingsPanelPickKeybindFileResult,
  type SettingsPanelSaveKeybindFileResult
} from "../shared/ipc-contract";
import { writeFileAtomic } from "./atomic-file";
import type { SettingsInvokeEvent } from "./settings-ipc-handlers";

export interface SettingsOpenDialogOptions {
  readonly title: string;
  readonly properties: readonly ["openFile"];
  readonly filters: readonly { readonly name: string; readonly extensions: readonly string[] }[];
}

export interface SettingsSaveDialogOptions {
  readonly title: string;
  readonly defaultPath: string;
  readonly filters: readonly { readonly name: string; readonly extensions: readonly string[] }[];
}

/** The two OS dialogs, parented to the window that sent the request when there is one. */
export interface SettingsFileDialogs {
  showOpen(event: SettingsInvokeEvent, options: SettingsOpenDialogOptions): Promise<{ readonly canceled: boolean; readonly filePaths: readonly string[] }>;
  showSave(event: SettingsInvokeEvent, options: SettingsSaveDialogOptions): Promise<{ readonly canceled: boolean; readonly filePath?: string | undefined }>;
}

export interface KeybindFileHandlers {
  readonly pick: (event: SettingsInvokeEvent, ...args: readonly unknown[]) => Promise<SettingsPanelPickKeybindFileResult>;
  readonly save: (event: SettingsInvokeEvent, ...args: readonly unknown[]) => Promise<SettingsPanelSaveKeybindFileResult>;
}

const INVALID_REQUEST = { kind: "error", message: "ショートカットのファイル操作の要求が正しくありません。" } as const;
const TOO_LARGE = {
  kind: "error",
  message: `ファイルが大きすぎます（${SETTINGS_PANEL_KEYBIND_FILE_MAX_BYTES / 1024} KiB まで）。キーバインドのファイルではない可能性があります。`
} as const;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/** Only the `{ version, overrides }` shape of keybind.json may be written through this channel. */
function isKeybindFileText(text: string): boolean {
  try {
    const parsed: unknown = JSON.parse(text);
    return isPlainRecord(parsed)
      && Object.keys(parsed).every((key) => key === "version" || key === "overrides")
      && typeof parsed.version === "number"
      && isPlainRecord(parsed.overrides);
  } catch {
    return false;
  }
}

/** Error code only: a message from the OS may contain the path. */
function codeOf(error: unknown): string {
  const code = typeof error === "object" && error !== null && "code" in error ? (error as { code: unknown }).code : undefined;
  return typeof code === "string" && /^[A-Z0-9_]{1,40}$/u.test(code) ? `（${code}）` : "";
}

export function createKeybindFileHandlers(dialogs: SettingsFileDialogs): KeybindFileHandlers {
  async function readBounded(filePath: string): Promise<SettingsPanelPickKeybindFileResult> {
    const notAFile = { kind: "error", message: "選んだ項目はファイルではありません。" } as const;
    try {
      const info = await stat(filePath);
      if (!info.isFile()) return notAFile;
      if (info.size > SETTINGS_PANEL_KEYBIND_FILE_MAX_BYTES) return TOO_LARGE;
    } catch (error: unknown) {
      return { kind: "error", message: `ファイルを開けませんでした。${codeOf(error)}` };
    }
    let handle: Awaited<ReturnType<typeof open>> | undefined;
    try {
      handle = await open(filePath, "r");
      // Re-check on the opened handle: the path may have been swapped after the first `stat`.
      const opened = await handle.stat();
      if (!opened.isFile()) return notAFile;
      if (opened.size > SETTINGS_PANEL_KEYBIND_FILE_MAX_BYTES) return TOO_LARGE;
      // Read until EOF or one byte past the limit (a short read is not the end of the file).
      const buffer = Buffer.alloc(SETTINGS_PANEL_KEYBIND_FILE_MAX_BYTES + 1);
      let total = 0;
      while (total < buffer.length) {
        const { bytesRead } = await handle.read(buffer, total, buffer.length - total, total);
        if (bytesRead === 0) break;
        total += bytesRead;
      }
      if (total > SETTINGS_PANEL_KEYBIND_FILE_MAX_BYTES) return TOO_LARGE;
      return { kind: "picked", name: path.basename(filePath), text: buffer.toString("utf8", 0, total) };
    } catch (error: unknown) {
      return { kind: "error", message: `ファイルを読み込めませんでした。${codeOf(error)}` };
    } finally {
      await handle?.close().catch(() => undefined);
    }
  }

  return {
    pick: async (event, ...args) => {
      if (args.length !== 0) return INVALID_REQUEST;
      let chosen;
      try {
        chosen = await dialogs.showOpen(event, {
          title: "ショートカットを読み込む",
          properties: ["openFile"],
          filters: [
            { name: "キーバインド (JSON)", extensions: ["json"] },
            { name: "すべてのファイル", extensions: ["*"] }
          ]
        });
      } catch {
        return { kind: "error", message: "ファイルを選ぶ画面を開けませんでした。" };
      }
      const filePath = chosen.canceled ? undefined : chosen.filePaths[0];
      if (typeof filePath !== "string" || filePath.length === 0) return { kind: "cancelled" };
      return readBounded(filePath);
    },
    save: async (event, request, ...args) => {
      if (args.length !== 0 || !isPlainRecord(request)) return INVALID_REQUEST;
      const keys = Object.keys(request);
      if (keys.length !== 2 || !keys.includes("suggestedName") || !keys.includes("text")) return INVALID_REQUEST;
      const { suggestedName, text } = request;
      if (suggestedName !== SETTINGS_PANEL_KEYBIND_FILE_NAME || typeof text !== "string") return INVALID_REQUEST;
      if (Buffer.byteLength(text, "utf8") > SETTINGS_PANEL_KEYBIND_FILE_MAX_BYTES || !isKeybindFileText(text)) return INVALID_REQUEST;
      let chosen;
      try {
        chosen = await dialogs.showSave(event, {
          title: "ショートカットを書き出す",
          defaultPath: SETTINGS_PANEL_KEYBIND_FILE_NAME,
          filters: [{ name: "キーバインド (JSON)", extensions: ["json"] }]
        });
      } catch {
        return { kind: "error", message: "保存先を選ぶ画面を開けませんでした。" };
      }
      if (chosen.canceled || typeof chosen.filePath !== "string" || chosen.filePath.length === 0) return { kind: "cancelled" };
      try {
        await writeFileAtomic(chosen.filePath, text);
      } catch (error: unknown) {
        return { kind: "error", message: `ファイルを書き込めませんでした。${codeOf(error)}` };
      }
      return { kind: "saved" };
    }
  };
}
