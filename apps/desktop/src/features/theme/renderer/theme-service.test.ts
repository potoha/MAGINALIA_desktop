import { describe, expect, it } from "vitest";
import { BUILTIN_THEMES, PAPER_THEME_ID, paperTheme } from "../shared/builtin-themes";
import type { ThemePreloadApi } from "../shared/preload-api";
import { parsePortableTheme, serializePortableTheme, type ThemeDefinition, type ThemesFile } from "../shared/theme-schema";
import { draftFromTheme, draftsEqual, suggestedNewName } from "./theme-category";
import type { AppliedTheme, ThemeEngine } from "./theme-engine";
import { createThemeService, type ThemeNotice } from "./theme-service";

function fakeEngine() {
  const applied: ThemeDefinition[] = [];
  const engine: ThemeEngine = {
    apply(theme) {
      applied.push(theme);
      const result: AppliedTheme = { themeId: theme.id, css: { css: theme.css, removedImports: theme.css.includes("@import") ? 1 : 0, removedUrls: 0, truncated: false } };
      current = result;
      return result;
    },
    current: () => current,
    applyCached: () => false
  };
  let current: AppliedTheme | null = null;
  return { engine, applied };
}

function fakeApi(initial: Partial<ThemesFile> | "corrupt" | "newer" | "throws" = {}) {
  const saved: ThemesFile[] = [];
  let importText: string | null = null;
  const api: ThemePreloadApi = {
    async load() {
      if (initial === "corrupt") return { kind: "ok", file: { version: 1, activeThemeId: PAPER_THEME_ID, themes: [] }, notice: "quarantined" };
      if (initial === "newer") return { kind: "unsupported-version", version: 2 };
      if (initial === "throws") throw new Error("ipc down");
      return { kind: "ok", file: { version: 1, activeThemeId: PAPER_THEME_ID, themes: [], ...initial } };
    },
    async save(file) { saved.push(file); return { kind: "saved" }; },
    async exportTheme() { return { kind: "saved" }; },
    async importTheme() { return importText === null ? { kind: "cancelled" } : { kind: "picked", name: "x", text: importText }; }
  };
  return { api, saved, setImport: (text: string) => { importText = text; } };
}

const night = BUILTIN_THEMES.find((theme) => theme.id === "builtin.night")!;

function setup(initial?: Parameters<typeof fakeApi>[0]) {
  const { engine, applied } = fakeEngine();
  const api = fakeApi(initial);
  const notices: ThemeNotice[] = [];
  let counter = 0;
  const service = createThemeService({ engine, api: api.api, notify: (notice) => notices.push(notice), newId: () => `user.n${++counter}` });
  return { service, applied, notices, ...api };
}

// THM-03, THM-05, THM-07, THM-08, THM-09.
describe("theme service (THM-03, THM-05, THM-08)", () => {
  it("loads, applies the stored active theme and lists built-in then user themes", async () => {
    const mine = { ...night, id: "user.mine", name: "私の夜" };
    const rig = setup({ activeThemeId: "user.mine", themes: [mine] });
    await rig.service.load();
    expect(rig.applied.at(-1)!.id).toBe("user.mine");
    expect(rig.service.list().map((theme) => theme.id)).toEqual([...BUILTIN_THEMES.map((theme) => theme.id), "user.mine"]);
  });

  it("an unknown stored id falls back to the paper theme", async () => {
    const rig = setup({ activeThemeId: "user.gone" });
    await rig.service.load();
    expect(rig.service.activeId()).toBe(PAPER_THEME_ID);
  });

  it("select applies at once and saves the active id", async () => {
    const rig = setup();
    await rig.service.load();
    await rig.service.select("builtin.night");
    expect(rig.applied.at(-1)!.id).toBe("builtin.night");
    expect(rig.saved.at(-1)!.activeThemeId).toBe("builtin.night");
    expect(await rig.service.select("builtin.none")).toMatchObject({ ok: false });
  });

  it("preview applies a draft without saving; preview(null) restores the active theme", async () => {
    const rig = setup();
    await rig.service.load();
    rig.service.preview({ ...draftFromTheme(night), colors: { ...night.colors, accent: "#ff0000" } });
    expect(rig.applied.at(-1)!.colors.accent).toBe("#ff0000");
    expect(rig.saved).toHaveLength(0);
    rig.service.preview(null);
    expect(rig.applied.at(-1)!.id).toBe(PAPER_THEME_ID);
  });

  it("saveAsNew adds a user theme with a unique name, activates and saves it", async () => {
    const rig = setup();
    await rig.service.load();
    const first = await rig.service.saveAsNew({ ...draftFromTheme(night), name: "夜" });
    expect(first).toEqual({ ok: true, themeId: "user.n1" });
    expect(rig.service.get("user.n1")!.name).toBe("夜 (2)");
    expect(rig.saved.at(-1)!.themes.map((theme) => theme.id)).toEqual(["user.n1"]);
    expect(rig.saved.at(-1)!.activeThemeId).toBe("user.n1");
    expect(await rig.service.saveAsNew({ ...draftFromTheme(night), name: "  " })).toMatchObject({ ok: false });
  });

  it("update and remove work only on user themes; removing the active one returns to paper", async () => {
    const rig = setup();
    await rig.service.load();
    expect(await rig.service.update("builtin.night", draftFromTheme(night))).toMatchObject({ ok: false });
    expect(await rig.service.remove("builtin.paper")).toMatchObject({ ok: false });
    await rig.service.saveAsNew({ ...draftFromTheme(night), name: "試し" });
    await rig.service.update("user.n1", { ...draftFromTheme(night), name: "改名" });
    expect(rig.service.get("user.n1")!.name).toBe("改名");
    await rig.service.remove("user.n1");
    expect(rig.service.activeId()).toBe(PAPER_THEME_ID);
    expect(rig.saved.at(-1)!.themes).toEqual([]);
  });

  it("a corrupt file is reported; a newer file makes the service read-only and nothing is saved", async () => {
    const corrupt = setup("corrupt");
    await corrupt.service.load();
    expect(corrupt.notices.some((notice) => notice.message.includes("壊れていた"))).toBe(true);
    const newer = setup("newer");
    await newer.service.load();
    expect(newer.service.readOnly()).toBe(true);
    await newer.service.select("builtin.night");
    expect(newer.saved).toHaveLength(0);
    expect(newer.applied.at(-1)!.id).toBe("builtin.night");
  });

  it("a load failure keeps the paper theme and reports", async () => {
    const rig = setup("throws");
    await rig.service.load();
    expect(rig.applied.at(-1)!.id).toBe(PAPER_THEME_ID);
    expect(rig.notices.at(-1)!.level).toBe("error");
  });

  it("import adds the theme as a user preset; bad files are refused", async () => {
    const rig = setup();
    await rig.service.load();
    expect(await rig.service.importTheme()).toEqual({ ok: true });
    rig.setImport(serializePortableTheme({ ...night, name: "共有された夜" }));
    expect(await rig.service.importTheme()).toMatchObject({ ok: true, themeId: "user.n1" });
    expect(rig.service.active().name).toBe("共有された夜");
    rig.setImport("{}");
    expect(await rig.service.importTheme()).toMatchObject({ ok: false });
  });

  it("warns when the theme CSS had external loads removed", async () => {
    const rig = setup();
    await rig.service.load();
    await rig.service.saveAsNew({ ...draftFromTheme(night), name: "css", css: "@import 'x';" });
    expect(rig.notices.some((notice) => notice.level === "warning")).toBe(true);
  });

  it("an older preload (no api) keeps working on the paper theme without saving", async () => {
    const { engine, applied } = fakeEngine();
    const service = createThemeService({ engine, api: undefined, notify: () => undefined });
    await service.load();
    expect(applied.at(-1)!.id).toBe(PAPER_THEME_ID);
    expect(await service.select("builtin.night")).toMatchObject({ ok: true });
  });
});

describe("theme editor helpers (THM-07)", () => {
  it("draft equality and the suggested name for a bundled base", () => {
    const draft = draftFromTheme(paperTheme());
    expect(draftsEqual(draft, draftFromTheme(paperTheme()))).toBe(true);
    expect(draftsEqual(draft, { ...draft, colors: { ...draft.colors, accent: "#000000" } })).toBe(false);
    expect(suggestedNewName(paperTheme(), draft)).toBe("紙（自作）");
    expect(suggestedNewName(paperTheme(), { ...draft, name: "別名" })).toBe("別名");
    expect(parsePortableTheme(serializePortableTheme(paperTheme())).kind).toBe("ok");
  });
});
