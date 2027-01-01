import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { KEYBIND_FILE_MAX_CHARS, KEYBIND_FILE_NAME } from "../renderer/keybind-io/keybind-file";
import {
  SETTINGS_PANEL_KEYBIND_FILE_MAX_BYTES,
  SETTINGS_PANEL_KEYBIND_FILE_NAME,
  SETTINGS_PANEL_PICK_KEYBIND_FILE_CHANNEL,
  SETTINGS_PANEL_SAVE_KEYBIND_FILE_CHANNEL
} from "../shared/ipc-contract";
import { createKeybindFileHandlers, type SettingsFileDialogs } from "./keybind-file-handlers";
import { registerSettingsPanelMain } from "./register-main";

const event = { sender: {} };

let base: string;
beforeEach(async () => {
  base = await mkdtemp(path.join(tmpdir(), "maginalia-keybind-"));
});
afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});

function dialogs(options: { open?: string | null; save?: string | null; openThrows?: boolean; saveThrows?: boolean }): SettingsFileDialogs & { openCalls: unknown[]; saveCalls: unknown[] } {
  const openCalls: unknown[] = [];
  const saveCalls: unknown[] = [];
  return {
    openCalls,
    saveCalls,
    showOpen: async (_event, opts) => {
      openCalls.push(opts);
      if (options.openThrows === true) throw new Error("dialog failed");
      return options.open === undefined || options.open === null ? { canceled: true, filePaths: [] } : { canceled: false, filePaths: [options.open] };
    },
    showSave: async (_event, opts) => {
      saveCalls.push(opts);
      if (options.saveThrows === true) throw new Error("dialog failed");
      return options.save === undefined || options.save === null ? { canceled: true } : { canceled: false, filePath: options.save };
    }
  };
}

// SET-15.
describe("keybind file contract constants", () => {
  it("matches the renderer parser's name and limit", () => {
    expect(SETTINGS_PANEL_KEYBIND_FILE_NAME).toBe(KEYBIND_FILE_NAME);
    expect(SETTINGS_PANEL_KEYBIND_FILE_MAX_BYTES).toBe(KEYBIND_FILE_MAX_CHARS);
  });
});

describe("keybind file pick", () => {
  it("returns the base name and the text, never a path (Japanese file name and content)", async () => {
    const file = path.join(base, "キーバインド設定.json");
    const text = JSON.stringify({ version: 1, overrides: { "maginalia.document.save": "Mod+Shift+S" } });
    await writeFile(file, text, "utf8");
    const result = await createKeybindFileHandlers(dialogs({ open: file })).pick(event);
    expect(result).toEqual({ kind: "picked", name: "キーバインド設定.json", text });
    expect(JSON.stringify(result)).not.toContain(base);
  });

  it("reports cancel, a failing dialog and bad arguments without reading anything", async () => {
    expect(await createKeybindFileHandlers(dialogs({})).pick(event)).toEqual({ kind: "cancelled" });
    expect((await createKeybindFileHandlers(dialogs({ openThrows: true })).pick(event)).kind).toBe("error");
    const fake = dialogs({ open: path.join(base, "x.json") });
    expect((await createKeybindFileHandlers(fake).pick(event, "extra")).kind).toBe("error");
    expect(fake.openCalls).toHaveLength(0);
  });

  it("refuses a file larger than the limit at stat time, and a directory, without returning text", async () => {
    const big = path.join(base, "big.json");
    await writeFile(big, "x".repeat(SETTINGS_PANEL_KEYBIND_FILE_MAX_BYTES + 1), "utf8");
    const result = await createKeybindFileHandlers(dialogs({ open: big })).pick(event);
    expect(result.kind).toBe("error");
    expect(JSON.stringify(result)).not.toContain("xxxx");
    const folder = path.join(base, "folder.json");
    await mkdir(folder);
    expect((await createKeybindFileHandlers(dialogs({ open: folder })).pick(event)).kind).toBe("error");
  });

  it("accepts a file of exactly the limit and reports a missing file without leaking the path", async () => {
    const exact = path.join(base, "exact.json");
    await writeFile(exact, "y".repeat(SETTINGS_PANEL_KEYBIND_FILE_MAX_BYTES), "utf8");
    const picked = await createKeybindFileHandlers(dialogs({ open: exact })).pick(event);
    expect(picked.kind).toBe("picked");
    const missing = await createKeybindFileHandlers(dialogs({ open: path.join(base, "none.json") })).pick(event);
    expect(missing.kind).toBe("error");
    expect(JSON.stringify(missing)).not.toContain(base);
  });
});

describe("keybind file save", () => {
  const request = { suggestedName: "keybind.json", text: "{\"version\":1,\"overrides\":{}}\n" };

  it("writes the text only to the path chosen in the dialog, atomically", async () => {
    const target = path.join(base, "書き出し", "keybind.json");
    await mkdir(path.dirname(target));
    const fake = dialogs({ save: target });
    expect(await createKeybindFileHandlers(fake).save(event, request)).toEqual({ kind: "saved" });
    expect(await readFile(target, "utf8")).toBe(request.text);
    expect((await readdir(path.dirname(target))).filter((name) => name.endsWith(".tmp"))).toEqual([]);
    expect(fake.saveCalls[0]).toMatchObject({ defaultPath: "keybind.json" });
  });

  it("reports cancel and dialog failure, and writes nothing", async () => {
    expect(await createKeybindFileHandlers(dialogs({})).save(event, request)).toEqual({ kind: "cancelled" });
    expect((await createKeybindFileHandlers(dialogs({ saveThrows: true })).save(event, request)).kind).toBe("error");
  });

  it("validates the request: fixed name, string text within the limit, exact keys", async () => {
    const target = path.join(base, "keybind.json");
    const fake = dialogs({ save: target });
    const handlers = createKeybindFileHandlers(fake);
    for (const bad of [
      null,
      "text",
      { suggestedName: "other.json", text: "{}" },
      { suggestedName: "keybind.json", text: 3 },
      { suggestedName: "keybind.json", text: "x".repeat(SETTINGS_PANEL_KEYBIND_FILE_MAX_BYTES + 1) },
      { suggestedName: "keybind.json", text: "{}", path: path.join(base, "evil.json") },
      { suggestedName: "keybind.json", text: "not json" },
      { suggestedName: "keybind.json", text: "[]" },
      { suggestedName: "keybind.json", text: "{\"version\":1}" },
      { suggestedName: "keybind.json", text: "{\"version\":1,\"overrides\":[]}" },
      { suggestedName: "keybind.json", text: "{\"version\":1,\"overrides\":{},\"extra\":1}" },
      // Few characters but more than the limit in UTF-8 bytes.
      {
        suggestedName: "keybind.json",
        text: JSON.stringify({ version: 1, overrides: { "maginalia.x": "あ".repeat(SETTINGS_PANEL_KEYBIND_FILE_MAX_BYTES / 3 + 10) } })
      },
      { suggestedName: "keybind.json" }
    ]) {
      expect((await handlers.save(event, bad)).kind, JSON.stringify(bad)?.slice(0, 40)).toBe("error");
    }
    expect((await handlers.save(event, request, "extra")).kind).toBe("error");
    expect(fake.saveCalls).toHaveLength(0);
    await expect(readFile(target, "utf8")).rejects.toThrow();
  });

  it("reports a write failure without the path", async () => {
    // A file where the save path needs a folder makes the write fail for real.
    await writeFile(path.join(base, "blocker"), "x");
    const blocked = await createKeybindFileHandlers(dialogs({ save: path.join(base, "blocker", "keybind.json") })).save(event, request);
    expect(blocked.kind).toBe("error");
    expect(JSON.stringify(blocked)).not.toContain(base);
  });
});

describe("registerSettingsPanelMain with Electron", () => {
  it("registers the file dialog channels only when Electron is given, uses the sender's window as parent, and disposes", async () => {
    const registered = new Map<string, (event: { sender: object }, ...args: unknown[]) => unknown>();
    const removed: string[] = [];
    const ipcMain = {
      handle: (channel: string, listener: (event: { sender: object }, ...args: unknown[]) => unknown) => void registered.set(channel, listener),
      removeHandler: (channel: string) => void removed.push(channel)
    };
    const ownerWindow = { name: "window" };
    const opens: unknown[][] = [];
    const file = path.join(base, "k.json");
    await writeFile(file, "{}", "utf8");
    const dispose = registerSettingsPanelMain({
      ipcMain,
      getUserDataPath: () => base,
      resolveProjectRoot: async () => ({ kind: "unavailable" }),
      isTrustedSender: () => true,
      electron: {
        dialog: {
          showOpenDialog: async (...args: unknown[]) => { opens.push(args); return { canceled: false, filePaths: [file] }; },
          showSaveDialog: async () => ({ canceled: true })
        },
        BrowserWindow: { fromWebContents: (sender: unknown) => (sender === event.sender ? ownerWindow : null) }
      }
    });
    expect(registered.has(SETTINGS_PANEL_PICK_KEYBIND_FILE_CHANNEL)).toBe(true);
    expect(registered.has(SETTINGS_PANEL_SAVE_KEYBIND_FILE_CHANNEL)).toBe(true);
    expect(await registered.get(SETTINGS_PANEL_PICK_KEYBIND_FILE_CHANNEL)!(event)).toMatchObject({ kind: "picked", name: "k.json" });
    expect(opens[0]![0]).toBe(ownerWindow);
    // A sender without a window gets a dialog without a parent.
    await registered.get(SETTINGS_PANEL_PICK_KEYBIND_FILE_CHANNEL)!({ sender: {} });
    expect(opens[1]).toHaveLength(1);
    dispose();
    expect(removed).toHaveLength(registered.size);
    expect(removed).toContain(SETTINGS_PANEL_SAVE_KEYBIND_FILE_CHANNEL);
  });

  describe("sender verification (fail-closed)", () => {
    async function register(isTrustedSender: ((sender: object) => boolean) | undefined) {
      const registered = new Map<string, (event: { sender: object }, ...args: unknown[]) => unknown>();
      const dialogCalls: unknown[] = [];
      registerSettingsPanelMain({
        ipcMain: { handle: (channel, listener) => void registered.set(channel, listener), removeHandler: () => undefined },
        getUserDataPath: () => base,
        resolveProjectRoot: async () => ({ kind: "unavailable" }),
        ...(isTrustedSender === undefined ? {} : { isTrustedSender }),
        electron: {
          dialog: {
            showOpenDialog: async (...args: unknown[]) => { dialogCalls.push(args); return { canceled: true, filePaths: [] }; },
            showSaveDialog: async (...args: unknown[]) => { dialogCalls.push(args); return { canceled: true }; }
          },
          BrowserWindow: { fromWebContents: () => null }
        }
      });
      return { registered, dialogCalls };
    }
    it("refuses every channel with INVALID_REQUEST when no verifier is injected, and touches nothing", async () => {
      const { registered, dialogCalls } = await register(undefined);
      expect(registered.size).toBe(6);
      for (const handler of registered.values()) {
        expect(await handler(event, { scope: "user" })).toMatchObject({ kind: "error" });
      }
      expect(dialogCalls).toHaveLength(0);
      expect(await readdir(base)).toEqual([]);
    });

    it("refuses an untrusted sender, and a verifier that throws, on every channel; a trusted sender passes", async () => {
      const untrusted = await register(() => false);
      const throwing = await register(() => { throw new Error("boom"); });
      for (const rig of [untrusted, throwing]) {
        for (const handler of rig.registered.values()) {
          expect(await handler(event, { scope: "user" })).toMatchObject({ kind: "error" });
        }
        expect(rig.dialogCalls).toHaveLength(0);
      }
      const trustedOnly = event.sender;
      const mixed = await register((sender) => sender === trustedOnly);
      const pick = mixed.registered.get(SETTINGS_PANEL_PICK_KEYBIND_FILE_CHANNEL)!;
      expect(await pick({ sender: {} })).toMatchObject({ kind: "error" });
      expect(await pick(event)).toEqual({ kind: "cancelled" });
    });
  });
});
