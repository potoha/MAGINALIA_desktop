import { describe, expect, it } from "vitest";
import type { ConfirmDialogRequest, ConfirmDialogResult } from "../commands/confirm-dialog";
import { MemoryStorage, STORAGE_KEY, createShortcutsDocument } from "../shortcuts/test-support";
import { KeybindingService } from "../../../../renderer/keybinding-service";
import { createSettingsPanelKeybindingService } from "../keybinding-service-factory";
import { createKeybindIo, type KeybindIoNotice, type KeybindPersistConfirmation } from "./keybind-io";
import {
  LEGACY_KEYBINDINGS_STORAGE_KEY,
  LEGACY_PROMPT_MARKER_KEY,
  detectLegacyKeybindings,
  runLegacyKeybindingPrompt,
  type LegacyKeybindingDetection
} from "./legacy-keybindings";

const SAVE = "maginalia.document.save";
const BOLD = "maginalia.editor.toggleBold";
const ALPHA = "maginalia.test.alpha";

function legacyJson(overrides: Record<string, string | null>, version = 1): string {
  return JSON.stringify({ version, overrides });
}

// SET-16.
describe("legacy keybinding detection (SET-16): the 0.2.0 localStorage format", () => {
  it("reads the same key and format as KeybindingService (shared test constant)", () => {
    expect(LEGACY_KEYBINDINGS_STORAGE_KEY).toBe(STORAGE_KEY);
  });

  it("finds string overrides, normalizes them and counts unbound (null) entries without carrying them", () => {
    const storage = new MemoryStorage();
    storage.setItem(LEGACY_KEYBINDINGS_STORAGE_KEY, legacyJson({ [ALPHA]: "ctrl+alt+k", [BOLD]: null }));
    const detection = detectLegacyKeybindings(storage, "windows");
    expect(detection).toMatchObject({ kind: "found", unbound: 1, entries: [{ commandId: ALPHA, binding: "Mod+Alt+K" }] });
  });

  it.each([
    ["no key", null, "none"],
    ["empty overrides", legacyJson({}), "none"],
    ["not JSON", "{oops", "unreadable"],
    ["wrong version", legacyJson({ [ALPHA]: "Mod+K" }, 2), "unreadable"],
    ["array overrides", JSON.stringify({ version: 1, overrides: [] }), "unreadable"]
  ])("%s -> %s", (_label, stored, kind) => {
    const storage = new MemoryStorage();
    if (stored !== null) storage.setItem(LEGACY_KEYBINDINGS_STORAGE_KEY, stored);
    expect(detectLegacyKeybindings(storage, "windows").kind).toBe(kind);
  });

  it("a missing or throwing storage never throws", () => {
    expect(detectLegacyKeybindings(null, "windows")).toEqual({ kind: "none" });
    expect(detectLegacyKeybindings(undefined, "windows")).toEqual({ kind: "none" });
    const throwing = { getItem: () => { throw new Error("blocked"); } };
    expect(detectLegacyKeybindings(throwing, "windows")).toEqual({ kind: "unreadable" });
  });

  it("does not modify the storage", () => {
    const storage = new MemoryStorage();
    storage.setItem(LEGACY_KEYBINDINGS_STORAGE_KEY, legacyJson({ [ALPHA]: "Mod+K" }));
    const before = new Map(storage.values);
    detectLegacyKeybindings(storage, "windows");
    expect(storage.values).toEqual(before);
  });
});

function setup(options: {
  legacy?: Record<string, string | null>;
  answer?: ConfirmDialogResult;
  approve?: "all" | "none";
  markerStorage?: MemoryStorage | null;
  confirmPersisted?: () => Promise<KeybindPersistConfirmation>;
} = {}) {
  const rig = createShortcutsDocument();
  const detectionStorage = new MemoryStorage();
  if (options.legacy !== undefined) detectionStorage.setItem(LEGACY_KEYBINDINGS_STORAGE_KEY, legacyJson(options.legacy));
  const detection: LegacyKeybindingDetection = detectLegacyKeybindings(detectionStorage, "windows");
  const markerStorage = options.markerStorage === undefined ? detectionStorage : options.markerStorage;
  const notices: KeybindIoNotice[] = [];
  const confirms: ConfirmDialogRequest[] = [];
  const reviews: number[] = [];
  let answer: ConfirmDialogResult = options.answer ?? "confirmed";
  let approve: "all" | "none" = options.approve ?? "all";
  let dialogOpen = false;
  let reviewOpen = false;
  const bindingsAtQuestion: Array<Record<string, string | null>> = [];
  const bindings = () => Object.fromEntries(rig.keybindings.listBindings({}, true).map((entry) => [entry.commandId, entry.keybinding]));
  const keybindIo = createKeybindIo({
    keybindings: rig.keybindings,
    filePort: { pickKeybindFile: async () => null, saveKeybindFile: async () => "cancelled" },
    reviewDialog: {
      review: async (request) => {
        reviews.push(request.plan.items.length);
        return approve === "none" ? null : request.plan.items.map((item) => item.commandId);
      }
    },
    notify: (notice) => notices.push(notice),
    platform: "windows",
    ...(options.confirmPersisted === undefined ? {} : { confirmPersisted: options.confirmPersisted })
  });
  const run = () => runLegacyKeybindingPrompt({
    detection,
    markerStorage,
    keybindIo,
    reviewDialog: { isOpen: () => reviewOpen },
    confirmDialog: {
      confirm: async (request) => {
        confirms.push(request);
        bindingsAtQuestion.push(bindings());
        return answer;
      },
      isOpen: () => dialogOpen
    },
    notify: (notice) => notices.push(notice)
  });
  return {
    rig, run, notices, confirms, reviews, bindings, markerStorage, bindingsAtQuestion,
    setAnswer: (next: ConfirmDialogResult) => { answer = next; },
    setApprove: (next: "all" | "none") => { approve = next; },
    setDialogOpen: (next: boolean) => { dialogOpen = next; },
    setReviewOpen: (next: boolean) => { reviewOpen = next; },
    keybindIo
  };
}

const marker = (storage: MemoryStorage | null): unknown => {
  const raw = storage?.values.get(LEGACY_PROMPT_MARKER_KEY);
  return raw === undefined ? undefined : JSON.parse(raw);
};

describe("legacy keybinding hand-over prompt (SET-16)", () => {
  it("asks first and applies nothing automatically", async () => {
    const t = setup({ legacy: { [ALPHA]: "Ctrl+Alt+K" } });
    const before = t.bindings();
    await t.run();
    expect(t.confirms).toHaveLength(1);
    expect(t.bindingsAtQuestion[0]).toEqual(before);
    expect(t.confirms[0]!.confirmLabel).toBe("読み込む");
    expect(t.confirms[0]!.cancelLabel).toBe("読み込まない");
    expect(t.confirms[0]!.message).toContain("1 件");
  });

  it("読み込む goes through the same review and applies what was approved; then it is never asked again", async () => {
    const t = setup({ legacy: { [ALPHA]: "Ctrl+Alt+K", [SAVE]: "Ctrl+B" } });
    const result = await t.run();
    expect(result).toEqual({ kind: "loaded", applied: 2, rejected: 0, markerSaved: true });
    expect(t.reviews).toEqual([2]);
    expect(t.bindings()[ALPHA]).toBe("Mod+Alt+K");
    expect(t.bindings()[SAVE]).toBe("Mod+B");
    expect(t.bindings()[BOLD]).toBeNull();
    expect(marker(t.markerStorage)).toEqual({ version: 1, decision: "loaded" });
    await expect(t.run()).resolves.toEqual({ kind: "already-decided" });
    expect(t.confirms).toHaveLength(1);
  });

  it("読み込まない (the explicit button) keeps the defaults and is never asked again", async () => {
    const t = setup({ legacy: { [ALPHA]: "Ctrl+Alt+K" }, answer: "cancelled" });
    const before = t.bindings();
    await expect(t.run()).resolves.toEqual({ kind: "declined", markerSaved: true });
    expect(t.reviews).toEqual([]);
    expect(t.bindings()).toEqual(before);
    expect(marker(t.markerStorage)).toEqual({ version: 1, decision: "declined" });
    await expect(t.run()).resolves.toEqual({ kind: "already-decided" });
    expect(t.confirms).toHaveLength(1);
  });

  it("Esc / dispose (dismissed) is NOT a decision: no marker, asked again next time (R2)", async () => {
    const t = setup({ legacy: { [ALPHA]: "Ctrl+Alt+K" }, answer: "dismissed" });
    const before = t.bindings();
    await expect(t.run()).resolves.toEqual({ kind: "deferred", reason: "dismissed" });
    expect(t.bindings()).toEqual(before);
    expect(t.markerStorage!.values.has(LEGACY_PROMPT_MARKER_KEY)).toBe(false);
    t.setAnswer("confirmed");
    await expect(t.run()).resolves.toMatchObject({ kind: "loaded", applied: 1 });
  });

  it("cancelling the difference screen after 読み込む is deferred, not declined: no marker, asked again (R2)", async () => {
    const t = setup({ legacy: { [ALPHA]: "Ctrl+Alt+K" }, approve: "none" });
    const before = t.bindings();
    await expect(t.run()).resolves.toEqual({ kind: "deferred", reason: "review-cancelled" });
    expect(t.bindings()).toEqual(before);
    expect(t.markerStorage!.values.has(LEGACY_PROMPT_MARKER_KEY)).toBe(false);
    t.setApprove("all");
    await expect(t.run()).resolves.toMatchObject({ kind: "loaded" });
  });

  it("nothing applied at the review (every chord refused) is deferred, no marker (R2)", async () => {
    const t = setup({ legacy: { [ALPHA]: "Ctrl+M" } });
    await expect(t.run()).resolves.toEqual({ kind: "deferred", reason: "nothing-applied" });
    expect(t.markerStorage!.values.has(LEGACY_PROMPT_MARKER_KEY)).toBe(false);
  });

  it("nothing to ask when there is no legacy data (no marker either)", async () => {
    const t = setup();
    await expect(t.run()).resolves.toEqual({ kind: "none" });
    expect(t.confirms).toEqual([]);
    expect(t.markerStorage!.values.has(LEGACY_PROMPT_MARKER_KEY)).toBe(false);
  });

  it("legacy data that equals the current bindings is not asked about and is recorded", async () => {
    const t = setup({ legacy: { [ALPHA]: "Ctrl+Alt+K" } });
    t.rig.keybindings.setBinding(ALPHA, "Mod+Alt+K");
    await expect(t.run()).resolves.toEqual({ kind: "no-differences", markerSaved: true });
    expect(t.confirms).toEqual([]);
    expect(marker(t.markerStorage)).toEqual({ version: 1, decision: "no-differences" });
  });

  it("only unbound legacy entries: nothing to carry over, no question", async () => {
    const t = setup({ legacy: { [BOLD]: null } });
    await expect(t.run()).resolves.toMatchObject({ kind: "no-differences" });
    expect(t.confirms).toEqual([]);
  });

  it("mentions unbound legacy entries as not carried over", async () => {
    const t = setup({ legacy: { [ALPHA]: "Ctrl+Alt+K", [BOLD]: null } });
    await t.run();
    expect(t.confirms[0]!.message).toContain("解除していたコマンド 1 件は引き継がれません");
  });

  it("does not decide anything while another dialog is open (the question is deferred)", async () => {
    const t = setup({ legacy: { [ALPHA]: "Ctrl+Alt+K" } });
    t.setDialogOpen(true);
    await expect(t.run()).resolves.toEqual({ kind: "deferred", reason: "dialog-open" });
    expect(t.confirms).toEqual([]);
    expect(t.notices.at(-1)).toMatchObject({ level: "info" });
    expect(t.markerStorage!.values.has(LEGACY_PROMPT_MARKER_KEY)).toBe(false);
    t.setDialogOpen(false);
    await expect(t.run()).resolves.toMatchObject({ kind: "loaded" });
  });

  it("does not ask while the review dialog is open, and says so (R6)", async () => {
    const t = setup({ legacy: { [ALPHA]: "Ctrl+Alt+K" } });
    t.setReviewOpen(true);
    await expect(t.run()).resolves.toEqual({ kind: "deferred", reason: "busy" });
    expect(t.confirms).toEqual([]);
    expect(t.notices.at(-1)).toMatchObject({ level: "info" });
    expect(t.markerStorage!.values.has(LEGACY_PROMPT_MARKER_KEY)).toBe(false);
  });

  it("does not ask while an export / import is running, and says so (R6)", async () => {
    const t = setup({ legacy: { [ALPHA]: "Ctrl+Alt+K" } });
    const busyIo = { ...t.keybindIo, isBusy: () => true };
    const result = await runLegacyKeybindingPrompt({
      detection: detectLegacyKeybindings(t.markerStorage, "windows"),
      markerStorage: t.markerStorage,
      keybindIo: busyIo,
      reviewDialog: { isOpen: () => false },
      confirmDialog: { confirm: async () => "confirmed", isOpen: () => false },
      notify: (notice) => t.notices.push(notice)
    });
    expect(result).toEqual({ kind: "deferred", reason: "busy" });
    expect(t.notices.at(-1)).toMatchObject({ level: "info" });
    expect(t.markerStorage!.values.has(LEGACY_PROMPT_MARKER_KEY)).toBe(false);
  });

  it("a flow that started while the question was open is deferred with a notice, not recorded (R6)", async () => {
    const t = setup({ legacy: { [ALPHA]: "Ctrl+Alt+K" } });
    const racing = { ...t.keybindIo, reviewAndApply: async () => ({ kind: "busy" } as const) };
    const result = await runLegacyKeybindingPrompt({
      detection: detectLegacyKeybindings(t.markerStorage, "windows"),
      markerStorage: t.markerStorage,
      keybindIo: racing,
      reviewDialog: { isOpen: () => false },
      confirmDialog: { confirm: async () => "confirmed", isOpen: () => false },
      notify: (notice) => t.notices.push(notice)
    });
    expect(result).toEqual({ kind: "deferred", reason: "busy" });
    expect(t.notices.at(-1)).toMatchObject({ level: "info" });
    expect(t.markerStorage!.values.has(LEGACY_PROMPT_MARKER_KEY)).toBe(false);
  });

  it("when the new bindings cannot be confirmed as saved: warning, marker stays unset, asked again (R1)", async () => {
    let ok = false;
    const t = setup({ legacy: { [ALPHA]: "Ctrl+Alt+K" }, confirmPersisted: async () => (ok ? { ok: true } : { ok: false, reason: "保存に失敗しました" }) });
    await expect(t.run()).resolves.toEqual({ kind: "deferred", reason: "not-persisted" });
    expect(t.markerStorage!.values.has(LEGACY_PROMPT_MARKER_KEY)).toBe(false);
    expect(t.notices.some((notice) => notice.level === "warning" && notice.message.includes("保存を確認できませんでした"))).toBe(true);
    expect(t.notices.some((notice) => notice.level === "info" && notice.message.includes("適用しました"))).toBe(false);
    ok = true;
    t.rig.keybindings.setBinding(ALPHA, null);
    await expect(t.run()).resolves.toEqual({ kind: "loaded", applied: 1, rejected: 0, markerSaved: true });
    expect(marker(t.markerStorage)).toEqual({ version: 1, decision: "loaded" });
  });

  it("without a place to remember the answer it does not ask", async () => {
    const t = setup({ legacy: { [ALPHA]: "Ctrl+Alt+K" }, markerStorage: null });
    await expect(t.run()).resolves.toEqual({ kind: "deferred", reason: "marker-unavailable" });
    expect(t.confirms).toEqual([]);
  });

  it("a marker that cannot be written is reported, and the result says so", async () => {
    const t = setup({ legacy: { [ALPHA]: "Ctrl+Alt+K" }, answer: "cancelled" });
    t.markerStorage!.failWrites = true;
    await expect(t.run()).resolves.toEqual({ kind: "declined", markerSaved: false });
    expect(t.notices.at(-1)).toMatchObject({ level: "warning" });
  });

  it("an unreadable legacy value is ignored without a question", async () => {
    const storage = new MemoryStorage();
    storage.setItem(LEGACY_KEYBINDINGS_STORAGE_KEY, "{oops");
    const rig = createShortcutsDocument();
    const result = await runLegacyKeybindingPrompt({
      detection: detectLegacyKeybindings(storage, "windows"),
      markerStorage: storage,
      keybindIo: createKeybindIo({
        keybindings: rig.keybindings,
        filePort: { pickKeybindFile: async () => null, saveKeybindFile: async () => "cancelled" },
        reviewDialog: { review: async () => null },
        notify: () => undefined,
        platform: "windows"
      }),
      reviewDialog: { isOpen: () => false },
      confirmDialog: { confirm: async () => "confirmed", isOpen: () => false },
      notify: () => undefined
    });
    expect(result).toEqual({ kind: "none" });
  });
});

describe("legacy detection against the real KeybindingService storage (R5)", () => {
  const registryOf = () => createShortcutsDocument().commands;

  it("reads exactly what a real KeybindingService wrote, null (unbound) included", () => {
    const storage = new MemoryStorage();
    const service = new KeybindingService(registryOf(), { platform: "windows", storage });
    expect(service.setBinding(ALPHA, "Mod+Alt+K").kind).toBe("updated");
    expect(service.setBinding(BOLD, null).kind).toBe("updated");
    expect(storage.values.has(STORAGE_KEY)).toBe(true);
    const detection = detectLegacyKeybindings(storage, "windows");
    expect(detection).toMatchObject({ kind: "found", unbound: 1, entries: [{ commandId: ALPHA, binding: "Mod+Alt+K" }], ignored: [] });
  });

  it("a service with storage: null never reads or writes the legacy key (not even through localStorage)", () => {
    const calls: string[] = [];
    const fake = {
      getItem: (key: string) => { calls.push(`get:${key}`); return legacyJson({ [ALPHA]: "Ctrl+Alt+K" }); },
      setItem: (key: string) => { calls.push(`set:${key}`); }
    };
    const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    Object.defineProperty(globalThis, "localStorage", { value: fake, configurable: true });
    try {
      const service = new KeybindingService(registryOf(), { platform: "windows", storage: null });
      expect(service.getBinding(ALPHA)).toBeNull();
      expect(service.setBinding(SAVE, "Mod+Shift+S").kind).toBe("updated");
      expect(calls).toEqual([]);
      // Contrast: a service without the storage option reads localStorage, which is why U9 must not build one.
      const legacyService = new KeybindingService(registryOf(), { platform: "windows" });
      expect(legacyService.getBinding(ALPHA)).toBe("Mod+Alt+K");
      expect(calls).toContain(`get:${STORAGE_KEY}`);
    } finally {
      if (original === undefined) delete (globalThis as { localStorage?: unknown }).localStorage;
      else Object.defineProperty(globalThis, "localStorage", original);
    }
  });

  it("a service built on the storage that holds the legacy key applies it silently, so the prompt records no-differences and asks nothing (the premise U9 must avoid)", async () => {
    const storage = new MemoryStorage();
    storage.setItem(LEGACY_KEYBINDINGS_STORAGE_KEY, legacyJson({ [ALPHA]: "Ctrl+Alt+K" }));
    const detection = detectLegacyKeybindings(storage, "windows");
    const rig = createShortcutsDocument({ storage });
    expect(rig.keybindings.getBinding(ALPHA)).toBe("Mod+Alt+K");
    const confirms: ConfirmDialogRequest[] = [];
    const keybindIo = createKeybindIo({
      keybindings: rig.keybindings,
      filePort: { pickKeybindFile: async () => null, saveKeybindFile: async () => "cancelled" },
      reviewDialog: { review: async () => null },
      notify: () => undefined,
      platform: "windows"
    });
    const result = await runLegacyKeybindingPrompt({
      detection,
      markerStorage: storage,
      keybindIo,
      reviewDialog: { isOpen: () => false },
      confirmDialog: { confirm: async (request) => { confirms.push(request); return "confirmed"; }, isOpen: () => false },
      notify: () => undefined
    });
    expect(result).toEqual({ kind: "no-differences", markerSaved: true });
    expect(confirms).toEqual([]);
  });

  it("with a storage: null service the same legacy data does produce the question", async () => {
    const legacyStorage = new MemoryStorage();
    legacyStorage.setItem(LEGACY_KEYBINDINGS_STORAGE_KEY, legacyJson({ [ALPHA]: "Ctrl+Alt+K" }));
    const detection = detectLegacyKeybindings(legacyStorage, "windows");
    const rig = createShortcutsDocument({ storage: null });
    const confirms: ConfirmDialogRequest[] = [];
    const result = await runLegacyKeybindingPrompt({
      detection,
      markerStorage: legacyStorage,
      keybindIo: createKeybindIo({
        keybindings: rig.keybindings,
        filePort: { pickKeybindFile: async () => null, saveKeybindFile: async () => "cancelled" },
        reviewDialog: { review: async () => null },
        notify: () => undefined,
        platform: "windows"
      }),
      reviewDialog: { isOpen: () => false },
      confirmDialog: { confirm: async (request) => { confirms.push(request); return "cancelled"; }, isOpen: () => false },
      notify: () => undefined
    });
    expect(confirms).toHaveLength(1);
    expect(result).toEqual({ kind: "declined", markerSaved: true });
  });
});

describe("legacy detection with a known-command check (R8a)", () => {
  it("an unknown command does not take a chord from a known one", () => {
    const storage = new MemoryStorage();
    storage.setItem(LEGACY_KEYBINDINGS_STORAGE_KEY, legacyJson({ "maginalia.a.removed": "Mod+Alt+K", [ALPHA]: "Mod+Alt+K" }));
    const detection = detectLegacyKeybindings(storage, "windows", { isKnownCommand: (id) => id === ALPHA });
    expect(detection).toMatchObject({ kind: "found", entries: [{ commandId: ALPHA, binding: "Mod+Alt+K" }] });
  });
});

describe("createSettingsPanelKeybindingService (C1)", () => {
  it("builds a KeybindingService that neither reads nor writes any storage", () => {
    const calls: string[] = [];
    const fake = {
      getItem: (key: string) => { calls.push(`get:${key}`); return legacyJson({ [ALPHA]: "Ctrl+Alt+K" }); },
      setItem: (key: string) => { calls.push(`set:${key}`); }
    };
    const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    Object.defineProperty(globalThis, "localStorage", { value: fake, configurable: true });
    try {
      const service = createSettingsPanelKeybindingService(createShortcutsDocument().commands, { platform: "windows" });
      expect(service).toBeInstanceOf(KeybindingService);
      expect(service.getBinding(ALPHA)).toBeNull();
      expect(service.setBinding(SAVE, "Mod+Shift+S").kind).toBe("updated");
      expect(calls).toEqual([]);
    } finally {
      if (original === undefined) delete (globalThis as { localStorage?: unknown }).localStorage;
      else Object.defineProperty(globalThis, "localStorage", original);
    }
  });
});
