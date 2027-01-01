import { mkdtemp, readdir, readFile, rm, writeFile, mkdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { BUILTIN_THEMES, PAPER_THEME_ID, paperTheme } from "../shared/builtin-themes";
import { THEME_EXPORT_CHANNEL, THEME_IMPORT_CHANNEL, THEME_LOAD_CHANNEL, THEME_SAVE_CHANNEL } from "../shared/ipc-contract";
import { createThemePreloadApi } from "../shared/preload-api";
import { serializePortableTheme } from "../shared/theme-schema";
import { createThemeFileHandlers, createThemeStore, registerThemeMain, type ThemeInvokeEvent } from "./theme-main";

let dir: string;
beforeEach(async () => { dir = await mkdtemp(path.join(os.tmpdir(), "テーマ-")); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

const themesPath = () => path.join(dir, "themes", "themes.json");
const userTheme = { ...paperTheme(), id: "user.abc", name: "自作の紙" };
const event: ThemeInvokeEvent = { sender: {} };

// THM-03, THM-08, THM-09.
describe("theme store (THM-08)", () => {
  it("missing file: paper theme, no presets; save then load round-trips (non-ASCII userData path)", async () => {
    const store = createThemeStore(dir);
    expect(await store.load()).toEqual({ kind: "ok", file: { version: 1, activeThemeId: PAPER_THEME_ID, themes: [] } });
    expect(await store.save({ version: 1, activeThemeId: "user.abc", themes: [userTheme] })).toEqual({ kind: "saved" });
    const loaded = await store.load();
    expect(loaded).toMatchObject({ kind: "ok", file: { activeThemeId: "user.abc", themes: [{ name: "自作の紙" }] } });
    expect(await readFile(themesPath(), "utf8")).not.toContain(dir);
  });

  it("refuses an invalid value and writes nothing", async () => {
    const store = createThemeStore(dir);
    expect(await store.save({ version: 1, activeThemeId: PAPER_THEME_ID, themes: [{ ...userTheme, id: "../x" }] })).toMatchObject({ kind: "error" });
    expect(await store.save(null)).toMatchObject({ kind: "error" });
    await expect(readFile(themesPath(), "utf8")).rejects.toThrow();
  });

  it("quarantines a corrupt file and starts from defaults", async () => {
    await mkdir(path.dirname(themesPath()), { recursive: true });
    await writeFile(themesPath(), "{ broken", "utf8");
    const store = createThemeStore(dir, () => new Date("2026-12-05T00:00:00Z"));
    expect(await store.load()).toMatchObject({ kind: "ok", notice: "quarantined", file: { themes: [] } });
    expect(await readdir(path.dirname(themesPath()))).toEqual(["themes.json.corrupt-20261205T000000Z"]);
  });

  it("never overwrites a file from a newer build", async () => {
    await mkdir(path.dirname(themesPath()), { recursive: true });
    const newer = JSON.stringify({ version: 2, themes: [] });
    await writeFile(themesPath(), newer, "utf8");
    const store = createThemeStore(dir);
    expect(await store.load()).toEqual({ kind: "unsupported-version", version: 2 });
    expect(await store.save({ version: 1, activeThemeId: PAPER_THEME_ID, themes: [] })).toMatchObject({ kind: "error" });
    expect(await readFile(themesPath(), "utf8")).toBe(newer);
  });
});

describe("theme file dialogs (THM-09)", () => {
  const night = BUILTIN_THEMES.find((theme) => theme.id === "builtin.night")!;

  it("export writes the portable file where the dialog says; the name comes from the theme", async () => {
    const target = path.join(dir, "書き出し.maginalia-theme.json");
    let seenDefault = "";
    const handlers = createThemeFileHandlers({
      showOpen: async () => ({ canceled: true, filePaths: [] }),
      showSave: async (_event, options) => { seenDefault = options.defaultPath; return { canceled: false, filePath: target }; }
    });
    expect(await handlers.exportTheme(event, { suggestedName: "../../evil", text: serializePortableTheme(night) })).toEqual({ kind: "saved" });
    expect(seenDefault).toBe("夜.maginalia-theme.json");
    expect(JSON.parse(await readFile(target, "utf8")).theme.name).toBe("夜");
    expect(await handlers.exportTheme(event, { suggestedName: "x", text: "{}" })).toMatchObject({ kind: "error" });
  });

  it("import returns the text without a path; refuses directories and oversized files", async () => {
    const file = path.join(dir, "共有.maginalia-theme.json");
    await writeFile(file, serializePortableTheme(night), "utf8");
    let pick = file;
    const handlers = createThemeFileHandlers({
      showOpen: async () => ({ canceled: false, filePaths: [pick] }),
      showSave: async () => ({ canceled: true })
    });
    const result = await handlers.importTheme(event);
    expect(result).toMatchObject({ kind: "picked", name: "共有" });
    expect(JSON.stringify(result)).not.toContain(dir);
    pick = dir;
    expect(await handlers.importTheme(event)).toMatchObject({ kind: "error" });
    const big = path.join(dir, "big.json");
    await writeFile(big, "x".repeat(4 * 1024 * 1024 + 10));
    pick = big;
    expect(await handlers.importTheme(event)).toMatchObject({ kind: "error" });
  });
});

describe("registration and preload", () => {
  it("registers four channels behind the sender check (fail-closed) and removes them on dispose", async () => {
    const handlers = new Map<string, (event: ThemeInvokeEvent, ...args: unknown[]) => unknown>();
    const ipcMain = { handle: (channel: string, handler: (event: ThemeInvokeEvent, ...args: unknown[]) => unknown) => handlers.set(channel, handler), removeHandler: (channel: string) => handlers.delete(channel) };
    const electron = { dialog: { showOpenDialog: async () => ({ canceled: true, filePaths: [] }), showSaveDialog: async () => ({ canceled: true }) }, BrowserWindow: { fromWebContents: () => null } };
    const trustedSender = {};
    const dispose = registerThemeMain({ ipcMain, getUserDataPath: () => dir, electron, isTrustedSender: (sender) => sender === trustedSender });
    expect([...handlers.keys()].sort()).toEqual([THEME_EXPORT_CHANNEL, THEME_IMPORT_CHANNEL, THEME_LOAD_CHANNEL, THEME_SAVE_CHANNEL].sort());
    expect(await handlers.get(THEME_LOAD_CHANNEL)!({ sender: {} })).toMatchObject({ kind: "error" });
    expect(await handlers.get(THEME_LOAD_CHANNEL)!({ sender: trustedSender })).toMatchObject({ kind: "ok" });
    expect(await handlers.get(THEME_IMPORT_CHANNEL)!({ sender: trustedSender })).toEqual({ kind: "cancelled" });
    dispose();
    expect(handlers.size).toBe(0);
    const failClosed = new Map<string, (event: ThemeInvokeEvent) => unknown>();
    registerThemeMain({ ipcMain: { handle: (c, h) => failClosed.set(c, h), removeHandler: () => undefined }, getUserDataPath: () => dir });
    expect(await failClosed.get(THEME_SAVE_CHANNEL)!({ sender: trustedSender })).toMatchObject({ kind: "error" });
  });

  it("the preload API forwards only contract fields", async () => {
    const calls: Array<{ channel: string; args: unknown[] }> = [];
    const api = createThemePreloadApi(async (channel, ...args) => { calls.push({ channel, args: [...args] }); return { kind: "cancelled" }; });
    await api.save({ version: 1, activeThemeId: PAPER_THEME_ID, themes: [], extra: 1 } as never);
    await api.exportTheme({ suggestedName: "a", text: "b", path: "/etc" } as never);
    await api.load();
    await api.importTheme();
    expect(calls).toEqual([
      { channel: THEME_SAVE_CHANNEL, args: [{ version: 1, activeThemeId: PAPER_THEME_ID, themes: [] }] },
      { channel: THEME_EXPORT_CHANNEL, args: [{ suggestedName: "a", text: "b" }] },
      { channel: THEME_LOAD_CHANNEL, args: [] },
      { channel: THEME_IMPORT_CHANNEL, args: [] }
    ]);
  });
});
