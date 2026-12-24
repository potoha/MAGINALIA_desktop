import { describe, expect, it } from "vitest";
import type { CollectorLinkRequest, CollectorLinkResponse, CollectorLinkStatus } from "../collector-link-ipc";
import type { CollectorSaveDestinationIpcResult } from "../collector-save-destination-ipc";
import { createCollectorWizardOpener, registerCollectorCommands, COLLECTOR_OPEN_BROWSER_EXTENSIONS_COMMAND, COLLECTOR_SETUP_COMMAND } from "./collector-commands";
import { createCollectorWizardController, type WizardPanel } from "./collector-wizard";
import { connectionResult, formatContactTime, initialWizardState, saveDestinationMessage, wizardView, type WizardButton, type WizardState, type WizardView } from "./collector-wizard-steps";

const NOW = Date.parse("2026-12-09T03:10:00.000Z");
const READY: CollectorLinkStatus = {
  available: true,
  registration: { chrome: "ours", edge: "ours" },
  extensionVersion: "0.3.0",
  lastContact: null,
  legacyFolderPresent: false,
};

const state = (overrides: Partial<WizardState>): WizardState => ({ ...initialWizardState(), status: READY, ...overrides });
const text = (view: WizardView) => view.blocks.map((block) => block.kind === "paragraph" ? block.text : block.kind === "steps" ? block.items.join("\n") : block.buttons.map((b) => b.label).join(" / ")).join("\n");
const allButtons = (view: WizardView) => [...view.blocks.flatMap((block) => block.kind === "buttons" ? block.buttons : []), ...view.actions];

describe("Collector wizard view (3 steps)", () => {
  it("waits for the status, then explains an unusable start without steps", () => {
    expect(wizardView(initialWizardState()).title).toBe("Collector 連携の設定");
    expect(text(wizardView(initialWizardState()))).toContain("確認しています");
    const dev = wizardView(state({ status: { available: false, reason: "not-installed" } }));
    expect(dev.progress).toBeNull();
    expect(text(dev)).toContain("インストーラーで入れた MAGINALIA");
    expect(dev.actions.map((b) => b.action)).toEqual(["close"]);
  });

  it("numbers the steps 1-3 and has no repair, remove or automatic check", () => {
    const titles = ([1, 2, 3] as const).map((step) => wizardView(state({ step })));
    expect(titles.map((view) => view.progress)).toEqual(["手順 1 / 3", "手順 2 / 3", "手順 3 / 3"]);
    expect(titles.map((view) => view.title)).toEqual(["保存先を確かめる", "拡張機能を読み込む", "つながったか確かめる"]);
    const labels = titles.flatMap((view) => allButtons(view).map((b) => b.label)).join(" ");
    expect(labels).not.toMatch(/修復|解除|登録する/u);
    expect(titles[0]!.actions.map((b) => b.action)).toEqual(["next"]);
    expect(titles[2]!.actions.map((b) => b.action)).toEqual(["back", "close"]);
  });

  it("step 2 follows the chosen browser's own words and offers the folder helpers", () => {
    const chrome = wizardView(state({ step: 2 }));
    expect(text(chrome)).toContain("chrome://extensions");
    expect(text(chrome)).toContain("「デベロッパー モード」");
    expect(text(chrome)).toContain("「パッケージ化されていない拡張機能を読み込む」");
    const edge = wizardView(state({ step: 2, browser: "edge" }));
    expect(text(edge)).toContain("edge://extensions");
    expect(text(edge)).toContain("「展開して読み込み」");
    expect(allButtons(edge).find((b) => b.browser === "edge")?.pressed).toBe(true);
    expect(allButtons(edge).map((b) => b.action)).toEqual(expect.arrayContaining(["open-extensions", "copy-folder", "reveal-folder"]));
    expect(text(chrome)).toContain("拡張機能を先に削除する必要はありません");
    expect(allButtons(chrome).some((b) => b.action === "reveal-legacy")).toBe(false);
    const legacy = wizardView(state({ step: 2, status: { ...READY, legacyFolderPresent: true } }));
    expect(text(legacy)).toContain("以前の版で使っていた Collector のフォルダー");
    expect(allButtons(legacy).some((b) => b.action === "reveal-legacy")).toBe(true);
  });

  it("asks for a reinstall (never a repair) when this installation is not registered", () => {
    const view = wizardView(state({ status: { ...READY, registration: { chrome: "other", edge: "absent" } } }));
    expect(view.blocks[0]).toEqual(expect.objectContaining({ kind: "paragraph", tone: "warning" }));
    expect(text(view)).toContain("インストーラーをもう一度実行");
    expect(text(wizardView(state({ status: { ...READY, registration: { chrome: "absent", edge: "ours" } } })))).not.toContain("インストーラーをもう一度実行");
  });

  it("step 3 reports connected only for a recent contact, and helps otherwise", () => {
    const contact = { contactedAt: "2026-12-09T03:05:00.000Z", extensionVersion: "0.3.0", hostVersion: "0.2.1" };
    expect(connectionResult({ ...READY, lastContact: contact }, NOW)).toBe("connected");
    expect(connectionResult({ ...READY, lastContact: { ...contact, contactedAt: "2026-12-08T03:05:00.000Z" } }, NOW)).toBe("waiting");
    expect(connectionResult({ ...READY, lastContact: null }, NOW)).toBe("waiting");
    const connected = wizardView(state({ step: 3, connection: "connected", status: { ...READY, lastContact: contact } }));
    expect(text(connected)).toContain("つながりました（拡張機能 0.3.0、");
    const waiting = wizardView(state({ step: 3, connection: "waiting", status: { ...READY, lastContact: { ...contact, contactedAt: "2026-12-08T03:05:00.000Z" } } }));
    expect(text(waiting)).toContain("まだ拡張機能からの連絡がありません");
    expect(text(waiting)).toContain("最後に連絡があったのは");
    expect(formatContactTime("not a date")).toBe("not a date");
  });

  it("words every save-destination result", () => {
    for (const kind of ["configured", "already-configured"] as const) {
      expect(saveDestinationMessage({ kind, writesEnabled: true }).message).toContain("確認しました");
      expect(saveDestinationMessage({ kind, writesEnabled: false }).problem).toContain("いまは保存できない");
    }
    for (const kind of ["cancelled", "busy", "not-configured", "cleared", "error"] as const) {
      const result = saveDestinationMessage({ kind } as CollectorSaveDestinationIpcResult);
      expect(result.message ?? result.problem).toBeTruthy();
    }
  });
});

class FakePanel implements WizardPanel {
  public views: WizardView[] = [];
  public focused = 0;
  public disposed = false;
  public render(view: WizardView, focusHeading: boolean): void {
    this.views.push(view);
    if (focusHeading) this.focused += 1;
  }
  public dispose(): void {
    this.disposed = true;
  }
  public get last(): WizardView {
    return this.views.at(-1)!;
  }
}

function setup(statuses: CollectorLinkStatus[] = [READY], configure: CollectorSaveDestinationIpcResult = { kind: "configured", writesEnabled: true }) {
  const requests: CollectorLinkRequest[] = [];
  const panel = new FakePanel();
  let statusIndex = 0;
  const controller = createCollectorWizardController({
    runCollectorLink: async (request): Promise<CollectorLinkResponse> => {
      requests.push(request);
      if (request.intent === "status") return { kind: "status", status: statuses[Math.min(statusIndex++, statuses.length - 1)]! };
      if (request.intent === "openBrowserExtensions") return { kind: "browser-extensions", browser: request.browser ?? "chrome", result: request.browser === "vivaldi" ? "browser-not-found" : "opened" };
      return { kind: "folder", intent: request.intent, result: "done" };
    },
    configureCollectorSaveDestination: async () => configure,
    now: () => NOW,
  }, () => panel);
  return { controller, panel, requests };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const press = (action: WizardButton["action"], extra: Partial<WizardButton> = {}): WizardButton => ({ action, label: action, ...extra });

describe("Collector wizard controller", () => {
  it("reads the status once on open and moves through the steps with the heading focused", async () => {
    const { controller, panel, requests } = setup();
    await flush();
    expect(requests).toEqual([{ intent: "status" }]);
    expect(panel.last.title).toBe("保存先を確かめる");
    await controller.dispatch(press("next"));
    await controller.dispatch(press("next"));
    expect(panel.last.title).toBe("つながったか確かめる");
    await controller.dispatch(press("next"));
    expect(controller.state().step).toBe(3);
    await controller.dispatch(press("back"));
    expect(controller.state().step).toBe(2);
    expect(panel.focused).toBe(5);
    expect(requests).toHaveLength(1); // no polling
  });

  it("shows an error and retries when initial status fails", async () => {
    let fail = true;
    const panel = new FakePanel();
    const controller = createCollectorWizardController({
      runCollectorLink: async () => {
        if (fail) throw new Error("ipc down");
        return { kind: "status", status: READY };
      },
      configureCollectorSaveDestination: async () => ({ kind: "configured", writesEnabled: true }),
      now: () => NOW,
    }, () => panel);
    await flush();
    expect(text(panel.last)).toContain("確認できませんでした");
    expect(allButtons(panel.last).some((b) => b.action === "retry-status")).toBe(true);
    fail = false;
    await controller.dispatch(press("retry-status"));
    expect(panel.last.title).toBe("保存先を確かめる");
  });

  it("runs the save-destination command and the browser / folder helpers, reporting each result", async () => {
    const { controller, panel, requests } = setup();
    await flush();
    await controller.dispatch(press("configure-destination"));
    expect(panel.last.message).toContain("保存先を確認しました");
    await controller.dispatch(press("next"));
    await controller.dispatch(press("choose-browser", { browser: "vivaldi" }));
    await controller.dispatch(press("open-extensions"));
    expect(panel.last.problem).toContain("見つかりませんでした");
    await controller.dispatch(press("choose-browser", { browser: "edge" }));
    await controller.dispatch(press("open-extensions"));
    expect(panel.last.message).toContain("開きました");
    expect(panel.last.problem).toBe("");
    await controller.dispatch(press("copy-folder"));
    expect(panel.last.message).toContain("コピーしました");
    await controller.dispatch(press("reveal-legacy"));
    expect(requests.map((request) => request.intent)).toEqual(["status", "openBrowserExtensions", "openBrowserExtensions", "copyExtensionPath", "revealLegacyFolder"]);
    expect(requests[2]).toEqual({ intent: "openBrowserExtensions", browser: "edge" });
  });

  it("checks the connection only when asked", async () => {
    const contact = { contactedAt: "2026-12-09T03:09:00.000Z", extensionVersion: "0.3.0", hostVersion: "0.2.1" };
    const { controller, panel } = setup([READY, READY, { ...READY, lastContact: contact }]);
    await flush();
    await controller.dispatch(press("next"));
    await controller.dispatch(press("next"));
    await controller.dispatch(press("check-connection"));
    expect(controller.state().connection).toBe("waiting");
    await controller.dispatch(press("check-connection"));
    expect(controller.state().connection).toBe("connected");
    expect(text(panel.last)).toContain("つながりました");
  });

  it("closes once and ignores later events", async () => {
    const { controller, panel, requests } = setup();
    await flush();
    controller.close();
    controller.close();
    await controller.dispatch(press("check-connection"));
    expect(panel.disposed).toBe(true);
    expect(requests).toHaveLength(1);
  });
});

describe("Collector commands", () => {
  it("opens the wizard only when both preload calls exist", () => {
    const opened: unknown[] = [];
    expect(createCollectorWizardOpener({}, (deps) => opened.push(deps))).toBeNull();
    const open = createCollectorWizardOpener({ runCollectorLink: async () => ({ kind: "invalid-request" }), configureCollectorSaveDestination: async () => ({ kind: "cancelled" }) }, (deps) => opened.push(deps));
    open?.();
    expect(opened).toHaveLength(1);
  });

  it("registers setup and open-extensions only (no repair, remove or notice commands)", async () => {
    const handlers = new Map<string, () => unknown>();
    const registry = { register: (spec: { id: string }, handler: () => unknown) => { handlers.set(spec.id, handler); } };
    let opened = 0;
    registerCollectorCommands(registry as never, {
      run: async () => ({ kind: "browser-extensions", browser: "chrome", result: "browser-not-found" }),
      openWizard: () => { opened += 1; },
    });
    expect([...handlers.keys()]).toEqual([COLLECTOR_SETUP_COMMAND, COLLECTOR_OPEN_BROWSER_EXTENSIONS_COMMAND]);
    handlers.get(COLLECTOR_SETUP_COMMAND)!();
    expect(opened).toBe(1);
    await expect(handlers.get(COLLECTOR_OPEN_BROWSER_EXTENSIONS_COMMAND)!()).rejects.toThrow("chrome://extensions");
  });
});
