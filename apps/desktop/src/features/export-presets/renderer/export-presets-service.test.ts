import { describe, expect, it, vi } from "vitest";
import { createExportPresentationSettings, DEFAULT_EXPORT_PRESENTATION_SETTINGS, type ExportPresentationSettings } from "../../../export-presentation-settings";
import { EXPORT_SETTING_IDS, registerExportPresentationSettings, type ExportPresentationPatch } from "../../../renderer/export-settings-registration";
import { CommandRegistry } from "../../../renderer/command-registry";
import { SettingsRegistry } from "../../../renderer/settings-registry";
import type { ExportPresetsLoadResult } from "../shared/ipc-contract";
import type { ExportPresetsPreloadApi } from "../shared/preload-api";
import { EMPTY_EXPORT_PRESETS_FILE, type ExportPresetsFile } from "../shared/preset-schema";
import { summarizeExportSettings } from "./export-presets-category";
import { createExportPresetsService } from "./export-presets-service";
import { createRegistryExportSettingsPort } from "./export-settings-port";
import { registerExportPresets } from "./register";

function settingsHarness() {
  let current: ExportPresentationSettings = DEFAULT_EXPORT_PRESENTATION_SETTINGS;
  const registry = new SettingsRegistry();
  registerExportPresentationSettings(registry, {
    get: () => current,
    update: (patch: ExportPresentationPatch) => {
      current = createExportPresentationSettings({ ...current, ...patch, header: { ...current.header, ...patch.header }, margins: { ...current.margins, ...patch.margins } });
    }
  });
  return { registry, current: () => current };
}

function fakeApi(initial: Record<string, ExportPresetsFile | ExportPresetsLoadResult> = {}) {
  const files = new Map<string, ExportPresetsFile>();
  const fixed = new Map<string, ExportPresetsLoadResult>();
  for (const [key, value] of Object.entries(initial)) {
    if ("kind" in value) fixed.set(key, value);
    else files.set(key, value);
  }
  const api: ExportPresetsPreloadApi = {
    load: vi.fn(async (projectId: string) => fixed.get(projectId) ?? { kind: "ok" as const, file: files.get(projectId) ?? EMPTY_EXPORT_PRESETS_FILE }),
    save: vi.fn(async (projectId: string, file: ExportPresetsFile) => {
      if (projectId === "fail") return { kind: "error" as const, message: "保存できませんでした。" };
      files.set(projectId, file);
      return { kind: "saved" as const };
    })
  };
  return { api, files };
}

describe("export settings port", () => {
  it("reads and applies every export setting through the registry (single writer)", () => {
    const { registry, current } = settingsHarness();
    const port = createRegistryExportSettingsPort(registry);
    expect(port.read()).toEqual(DEFAULT_EXPORT_PRESENTATION_SETTINGS);
    const target = createExportPresentationSettings({
      paperSize: "B5", orientation: "landscape", paragraphIndent: false, header: { left: "左", center: "中", right: "右" },
      pageNumber: false, margins: { top: 30, right: 15, bottom: 28, left: 35 }, bodyFont: "biz-ud-mincho", headingFont: "mincho", fontSize: 12, lineHeight: 2.1,
      writingMode: "vertical", columns: 2
    });
    expect(port.apply(target)).toEqual([]);
    expect(current()).toEqual(target);
    expect(port.read()).toEqual(target);
  });
});

describe("export presets service (EXP-06, EXP-07)", () => {
  it("CNT-06: a preset keeps the citation notation", async () => {
    const { registry, current } = settingsHarness();
    const { api, files } = fakeApi();
    const service = createExportPresetsService({ api, settings: createRegistryExportSettingsPort(registry), notify: vi.fn() });
    await service.setProject("p1");
    registry.setValue(EXPORT_SETTING_IDS.citationNotation, "ibid");
    await service.saveCurrentAs("前掲");
    const saved = files.get("p1")!.presets[0]!;
    expect(saved.settings.citationNotation).toBe("ibid");
    registry.setValue(EXPORT_SETTING_IDS.citationNotation, "full");
    service.apply(saved.id);
    expect(current().citationNotation).toBe("ibid");
  });

  it("EXP-06: a preset keeps the note format settings", async () => {
    const { registry, current } = settingsHarness();
    const { api, files } = fakeApi();
    const port = createRegistryExportSettingsPort(registry);
    const service = createExportPresetsService({ api, settings: port, notify: vi.fn() });
    await service.setProject("p1");
    const noteFormat = { noteFormat: true, headNoteShare: 25, footNoteShare: 30, headNoteFontSize: 7, footNoteFontSize: 9, noteRule: false };
    expect(port.apply(createExportPresentationSettings(noteFormat))).toEqual([]);
    expect(current()).toMatchObject(noteFormat);
    await service.saveCurrentAs("注");
    expect(files.get("p1")!.presets[0]!.settings).toMatchObject(noteFormat);
  });

  it("saves the current settings as a preset, applies it later, and keeps it per Project", async () => {
    const { registry, current } = settingsHarness();
    const { api, files } = fakeApi();
    const notify = vi.fn();
    let n = 0;
    const service = createExportPresetsService({ api, settings: createRegistryExportSettingsPort(registry), notify, newId: () => `preset-${++n}` });
    await service.setProject("p1");
    registry.setValue(EXPORT_SETTING_IDS.fontSize, 12);
    registry.setValue(EXPORT_SETTING_IDS.bodyFont, "gothic");
    expect(await service.saveCurrentAs("  卒論  ")).toMatchObject({ ok: true });
    expect(files.get("p1")?.presets).toMatchObject([{ id: "preset-1", name: "卒論", settings: { fontSize: 12, bodyFont: "gothic" } }]);
    expect(await service.saveCurrentAs("卒論")).toMatchObject({ ok: false });

    registry.setValue(EXPORT_SETTING_IDS.fontSize, 9);
    expect(service.apply("preset-1")).toMatchObject({ ok: true });
    expect(current().fontSize).toBe(12);

    await service.setProject("p2");
    expect(service.list()).toEqual([]);
    await service.setProject("p1");
    expect(service.list().map((preset) => preset.name)).toEqual(["卒論"]);
  });

  it("renames, overwrites, sets the default, and deletes (clearing the default)", async () => {
    const { registry } = settingsHarness();
    const { api, files } = fakeApi();
    let n = 0;
    const service = createExportPresetsService({ api, settings: createRegistryExportSettingsPort(registry), notify: vi.fn(), newId: () => `preset-${++n}` });
    await service.setProject("p1");
    await service.saveCurrentAs("A");
    await service.saveCurrentAs("B");
    expect(await service.rename("preset-1", "B")).toMatchObject({ ok: false });
    expect(await service.rename("preset-1", "提出用")).toMatchObject({ ok: true });
    registry.setValue(EXPORT_SETTING_IDS.lineHeight, 2);
    expect(await service.overwrite("preset-1")).toMatchObject({ ok: true });
    expect(files.get("p1")?.presets[0]?.settings.lineHeight).toBe(2);
    expect(await service.setDefault("preset-1")).toMatchObject({ ok: true });
    expect(files.get("p1")?.defaultPresetId).toBe("preset-1");
    expect(await service.remove("preset-1")).toMatchObject({ ok: true });
    expect(files.get("p1")).toMatchObject({ defaultPresetId: null, presets: [{ id: "preset-2" }] });
  });

  it("leaves the list unchanged when saving fails", async () => {
    const { registry } = settingsHarness();
    const { api } = fakeApi();
    const service = createExportPresetsService({ api, settings: createRegistryExportSettingsPort(registry), notify: vi.fn() });
    await service.setProject("fail");
    expect(await service.saveCurrentAs("A")).toEqual({ ok: false, message: "保存できませんでした。" });
    expect(service.list()).toEqual([]);
  });

  it("applies the Project default when the Project is opened, and refuses changes without a project or for newer files", async () => {
    const { registry, current } = settingsHarness();
    const preset = { id: "preset-x", name: "既定", settings: createExportPresentationSettings({ fontSize: 14 }) };
    const { api } = fakeApi({
      p1: { version: 1, defaultPresetId: "preset-x", presets: [preset] },
      newer: { kind: "unsupported-version", version: 3 }
    });
    const notify = vi.fn();
    const service = createExportPresetsService({ api, settings: createRegistryExportSettingsPort(registry), notify });
    expect(await service.saveCurrentAs("A")).toMatchObject({ ok: false, message: expect.stringContaining("プロジェクトが開かれていません") });
    await service.setProject("p1", { applyDefault: true });
    expect(current().fontSize).toBe(14);
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ level: "info", message: expect.stringContaining("既定") }));
    await service.setProject("newer", { applyDefault: true });
    expect(service.availability()).toBe("read-only");
    expect(await service.saveCurrentAs("A")).toMatchObject({ ok: false });
    expect(api.save).not.toHaveBeenCalled();
  });

  it("summarises a preset in one line", () => {
    expect(summarizeExportSettings(DEFAULT_EXPORT_PRESENTATION_SETTINGS)).toBe("A4 縦、横書き、明朝体 10.5pt、行間 1.7、余白 上25・下25・左22・右22mm");
    expect(summarizeExportSettings(createExportPresentationSettings({ margins: { top: 20, right: 20, bottom: 20, left: 20 } }))).toContain("余白 20mm");
  });
});

describe("registerExportPresets (EXP-08)", () => {
  it("registers palette commands, follows the open Project and applies its default once", async () => {
    const { registry, current } = settingsHarness();
    const preset = { id: "preset-x", name: "既定", settings: createExportPresentationSettings({ lineHeight: 2.5 }) };
    const { api, files } = fakeApi({ p1: { version: 1, defaultPresetId: "preset-x", presets: [preset] } });
    const commands = new CommandRegistry();
    let projectId: string | null = null;
    const listeners: Array<() => void> = [];
    const opened: string[] = [];
    const statuses: string[] = [];
    registerExportPresets({
      commandRegistry: commands,
      settingsRegistry: registry,
      api,
      getProjectId: () => projectId,
      subscribeContext: (listener) => { listeners.push(listener); return () => undefined; },
      openSettingsCategory: (category) => { opened.push(category); },
      reportStatus: ({ message }) => { statuses.push(message); }
    });
    expect(commands.list({}).map((command) => command.id)).toEqual(expect.arrayContaining([
      "maginalia.export.openSettings",
      "maginalia.exportPreset.open",
      "maginalia.exportPreset.saveCurrent",
      "maginalia.exportPreset.applyDefault",
      "maginalia.exportPreset.next"
    ]));
    projectId = "p1";
    listeners.forEach((listener) => listener());
    await vi.waitFor(() => expect(current().lineHeight).toBe(2.5));
    registry.setValue(EXPORT_SETTING_IDS.lineHeight, 1.5);
    listeners.forEach((listener) => listener()); // same project: not applied again
    expect(current().lineHeight).toBe(1.5);

    await commands.execute("maginalia.exportPreset.saveCurrent", {});
    expect(files.get("p1")?.presets.map((entry) => entry.name)).toEqual(["既定", "プリセット 2"]);
    await commands.execute("maginalia.exportPreset.applyDefault", {});
    expect(current().lineHeight).toBe(2.5);
    await commands.execute("maginalia.export.openSettings", {});
    await commands.execute("maginalia.exportPreset.open", {});
    expect(opened).toEqual(["書き出し", "export-presets"]);
    expect(statuses.some((message) => message.includes("プリセット 2"))).toBe(true);
  });
});
